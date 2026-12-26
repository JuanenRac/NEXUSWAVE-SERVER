#!/usr/bin/env python3
# NEXUSWAVE - installs or updates with the latest published releases, checks the result and goes back.
# Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
"""One command for a Linux machine with systemd (the compute module):

    sudo python3 deploy/update.py --lan --apply        # install, or update what is installed
    sudo python3 deploy/update.py --rollback --apply   # back to the version before
    sudo python3 deploy/update.py --check              # only look at what is installed (changes nothing)
    sudo python3 deploy/update.py --screen-http --apply      # also: plain HTTP on the local network for the screen
    sudo python3 deploy/update.py --no-screen-http --apply   # and off again
    sudo python3 deploy/update.py --monitoring-web --apply   # also: the web page of NEXUSWAVE-MONITORING, over HTTPS
    sudo python3 deploy/update.py --no-monitoring-web --apply

Without --apply it downloads and prints the plan and changes nothing on the machine. It takes the server, its installer and
Studio from their latest releases, not from the main branch, and NEXUSWAVE-MONITORING when its release is signed and the
installer can run it. Without Node.js 22 on the machine it brings its own into /opt/nexuswave (checked against
SHASUMS256.txt); the one of the system is left alone. The installer of the release does the work: it verifies each
signature with the key below and puts the previous version back when the new one does not answer. After --apply the
checks run by themselves. Nothing here can make the equipment transmit.

--screen-http is off unless asked for. NEXUSWAVE-HMI-LOCAL speaks plain HTTP only: it adds a small service on port 18544
that answers only addresses of the local network and only the routes the screen uses (screen-http.mjs beside this file),
and makes a read token if there is none. That token, and the password of whoever signs in on the screen, cross the network
in clear. It stays on across updates until --no-screen-http.

--monitoring-web is off unless asked for and needs NEXUSWAVE-MONITORING installed. It turns on the web page of that service
on port 18195, always over HTTPS, reachable from where Studio is (this machine only, or the network after --lan). The page
gets a certificate of its own, so the key of Studio stays where it is; systemd hands the service a copy of it, and the files
stay readable by root only. A key that only reads is made for when the server does not answer (and for a version of the
service without accounts). It stays on across updates until --no-monitoring-web.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import secrets
import shutil
import socket
import ssl
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

OWNER = "JuanenRac"
# The public key of the signed NEXUSWAVE releases.
PUBLIC_KEY = "a777a12723994e0d2f83a29465e18007fc63d88770dbc5220d1c3d52654f7da6"
# Archives of the installer published before they were signed, by their SHA-256: nothing else is taken unsigned.
UNSIGNED_INSTALLERS = {"d7742eab27fe4905445922376c26a6577d2bc3f61c7215d6e105cf1e9971aa30"}  # 0.0.8
NODE_BASE = "https://nodejs.org/dist/latest-v22.x"
PREFIX = Path("/opt/nexuswave")
UNITS = Path("/etc/systemd/system")
API_PORT = 18190
HTTPS_PORT = 18543
SCREEN_PORT = 18544
SCREEN_UNIT = "nexuswave-screen-http.service"
MONITORING_PORT = 18195
MONITORING_UNIT = "nexuswave-monitoring.service"
MONITORING_WEB = PREFIX / "etc" / "monitoring-web"
MONITORING_DROP_IN = UNITS / (MONITORING_UNIT + ".d") / "web.conf"
MONITORING_KEY = "NEXUSWAVE_MONITORING_READ_TOKEN"
HERE = Path(__file__).resolve().parent


class Stop(Exception):
    pass


def say(text: str) -> None:
    print(f"[nexuswave] {text}", flush=True)


def fetch(url: str) -> bytes:
    headers = {"User-Agent": "nexuswave-update"}
    token = os.environ.get("GITHUB_TOKEN")
    if token and url.startswith("https://api.github.com/"):
        headers["Authorization"] = f"Bearer {token}"
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120) as answer:
            return answer.read()
    except (urllib.error.URLError, OSError) as error:
        raise Stop(f"cannot download {url}: {error}") from error


def latest(repository: str) -> tuple[str, dict[str, str]]:
    """(version, {asset name: address}) of the latest release."""
    data = json.loads(fetch(f"https://api.github.com/repos/{OWNER}/{repository}/releases/latest"))
    tag = str(data["tag_name"])
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag):
        raise Stop(f"{repository}: unexpected tag {tag!r}")
    return tag[1:], {asset["name"]: asset["browser_download_url"] for asset in data["assets"]}


def download(url: str, target: Path) -> None:
    part = target.with_name(target.name + ".part")
    part.write_bytes(fetch(url))
    part.replace(target)


def check_work_folder(work: Path, shared: bool = False) -> None:
    """What is downloaded here is run afterwards: a folder that somebody else owns or may write in is refused, or what
    was checked could be swapped before it runs. shared takes it anyway."""
    if shared or not hasattr(os, "getuid"):
        return
    found = os.lstat(work)
    if not stat.S_ISDIR(found.st_mode) or found.st_uid != os.getuid() or found.st_mode & 0o022:
        raise Stop(f"{work} is a link, belongs to another user or others may write in it: give another folder with --work "
                   "(--allow-shared-work takes it anyway)")


def get_release(work: Path, repository: str, names: list[str]) -> tuple[str, Path]:
    """The named files of the latest release, in a folder of their own (every repository calls its sums SHA256SUMS)."""
    version, assets = latest(repository)
    folder = work / f"{repository.lower()}-{version}"
    folder.mkdir(parents=True, exist_ok=True)
    for name in (name.format(version=version) for name in names):
        if name not in assets:
            raise Stop(f"the release {version} of {repository} has no {name}")
        download(assets[name], folder / name)
    say(f"{repository} {version} downloaded")
    return version, folder


def package_names(component: str) -> list[str]:
    name = f"nexuswave-{component}-{{version}}.tgz"
    return [name, name + ".sig.json", "SHA256SUMS"]


def signature_holds(message: bytes, signature: bytes, public_key: str) -> bool:
    """Ed25519 with openssl, which the installer needs anyway; the key is the 32 bytes in hexadecimal."""
    with tempfile.TemporaryDirectory() as folder:
        key, text, sig = (Path(folder) / name for name in ("key.der", "message", "signature"))
        key.write_bytes(bytes.fromhex("302a300506032b6570032100" + public_key))
        text.write_bytes(message)
        sig.write_bytes(signature)
        command = ["openssl", "pkeyutl", "-verify", "-pubin", "-inkey", str(key), "-keyform", "DER", "-rawin",
                   "-in", str(text), "-sigfile", str(sig)]
        try:
            return subprocess.run(command, capture_output=True, check=False).returncode == 0
        except OSError as error:
            raise Stop(f"openssl is needed to check the signature of the installer: {error}") from error


def check_installer(archive: Path, signature: Path | None, version: str, public_key: str = PUBLIC_KEY) -> None:
    """The installer runs as root: its archive is taken only with the signature of the releases."""
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if signature is None:
        if digest in UNSIGNED_INSTALLERS:
            say(f"{archive.name} was published before installers were signed; it is the known one")
            return
        raise Stop(f"{archive.name} is not signed: it is not run")
    try:
        data = json.loads(signature.read_text(encoding="utf-8"))
        given = (data["component"], data["version"], data["sha256"])
        value = bytes.fromhex(data["signature"])
    except (ValueError, KeyError, TypeError) as error:
        raise Stop(f"{signature.name} is not a signature file") from error
    message = f"nexuswave-pkg/1|deploy|{version}|{digest}".encode("ascii")
    if given != ("deploy", version, digest) or not signature_holds(message, value, public_key):
        raise Stop(f"the signature of {archive.name} does not hold: it is not run")
    say(f"{archive.name} is signed with the key of the releases")


def get_server(work: Path) -> tuple[Path, Path]:
    """(the server package, the installer of the same release)."""
    version, folder = get_release(work, "NEXUSWAVE-SERVER", package_names("server") + ["nexuswave-deploy-{version}.tgz"])
    archive = folder / f"nexuswave-deploy-{version}.tgz"
    sums = (folder / "SHA256SUMS").read_text(encoding="ascii")
    if f"{hashlib.sha256(archive.read_bytes()).hexdigest()}  {archive.name}" not in sums.splitlines():
        raise Stop(f"{archive.name} does not match SHA256SUMS")
    signed = f"{archive.name}.sig.json"
    _, assets = latest("NEXUSWAVE-SERVER")
    signature = None
    if signed in assets:
        signature = folder / signed
        download(assets[signed], signature)
    check_installer(archive, signature, version)
    installer = folder / "installer"
    shutil.rmtree(installer, ignore_errors=True)
    with tarfile.open(archive) as tar:
        tar.extractall(installer, filter="data")
    return folder / f"nexuswave-server-{version}.tgz", installer / "deploy" / "install.sh"


def node_major(program: str) -> int:
    try:
        done = subprocess.run([program, "--version"], capture_output=True, text=True, check=False)
    except OSError:
        return 0
    match = re.match(r"v([0-9]+)\.", done.stdout)
    return int(match.group(1)) if match else 0


def get_node(work: Path, into: Path) -> Path:
    """The latest official Node.js 22 for this processor, unpacked under `into`; returns its node program."""
    machine = {"aarch64": "arm64", "x86_64": "x64"}.get(platform.machine())
    if machine is None:
        raise Stop(f"no Node.js for {platform.machine()}")
    sums = fetch(f"{NODE_BASE}/SHASUMS256.txt").decode("ascii")
    match = re.search(rf"^([0-9a-f]{{64}})  (node-v22\.[0-9.]+-linux-{machine})\.tar\.xz$", sums, flags=re.MULTILINE)
    if match is None:
        raise Stop("SHASUMS256.txt of Node.js 22 names no archive for this machine")
    digest, name = match.groups()
    target = into / name
    if not (target / "bin" / "node").is_file():
        archive = work / f"{name}.tar.xz"
        if not archive.is_file() or hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
            say(f"downloading {archive.name}")
            download(f"{NODE_BASE}/{archive.name}", archive)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
            raise Stop(f"{archive.name} does not match SHASUMS256.txt")
        into.mkdir(parents=True, exist_ok=True)
        with tarfile.open(archive) as tar:
            tar.extractall(into, filter="data")
    return target / "bin" / "node"


def node_arguments(work: Path, apply: bool) -> list[str]:
    """Nothing when the installer finds a usable node by itself, else --node with one of NEXUSWAVE alone."""
    if (UNITS / "nexuswave-server.service").is_file() or node_major("/usr/bin/node") >= 22:
        return []
    # A plan unpacks it beside the downloads, so that nothing of the machine changes.
    return ["--node", str(get_node(work, PREFIX / "runtime" if apply else work / "runtime"))]


# ---------------------------------------------------------------- plain HTTP for the screen
def systemctl(*arguments: str) -> None:
    if subprocess.run(["systemctl", *arguments], check=False).returncode != 0:
        raise Stop(f"systemctl {' '.join(arguments)} failed")


def with_read_token(text: str) -> str | None:
    """server.env with a read token made here; None when it already has one."""
    if re.search(r"^NEXUSWAVE_READ_TOKEN=.+$", text, flags=re.MULTILINE):
        return None
    line = f"NEXUSWAVE_READ_TOKEN={secrets.token_hex(12)}"
    text, found = re.subn(r"^NEXUSWAVE_READ_TOKEN=$", line, text, flags=re.MULTILINE)
    return text if found else text + ("" if text.endswith("\n") else "\n") + line + "\n"


def server_node() -> str:
    found = re.search(r"^ExecStart=(\S+)", read(UNITS / "nexuswave-server.service"), flags=re.MULTILINE)
    if found is None:
        raise Stop("NEXUSWAVE is not installed here")
    return found.group(1)


def screen_on() -> None:
    """Installs or renews the screen service. The port is asked for before anything is written."""
    node = server_node()
    if not (UNITS / SCREEN_UNIT).is_file():
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind(("0.0.0.0", SCREEN_PORT))
            except OSError as error:
                raise Stop(f"port {SCREEN_PORT} is not free ({error.strerror})") from error
    os.umask(0o022)
    env = PREFIX / "etc" / "server.env"
    text = with_read_token(env.read_text(encoding="utf-8"))
    if text is not None:
        env.write_text(text, encoding="utf-8")  # the file keeps its owner and mode
        systemctl("restart", "nexuswave-server.service")
        say("a read token was made for the screen (not printed)")
    (PREFIX / "screen").mkdir(mode=0o755, exist_ok=True)
    shutil.copyfile(HERE / "screen-http.mjs", PREFIX / "screen" / "screen-http.mjs")
    (PREFIX / "screen" / "screen-http.mjs").chmod(0o644)
    api = setting("server.env", "NEXUSWAVE_PORT", str(API_PORT))
    (PREFIX / "etc" / "screen.env").write_text(
        f"NEXUSWAVE_SCREEN_PORT={SCREEN_PORT}\nNEXUSWAVE_SCREEN_UPSTREAM=http://127.0.0.1:{api}\n", encoding="utf-8")
    unit = (HERE / SCREEN_UNIT).read_text(encoding="utf-8").replace("ExecStart=/usr/bin/node ", f"ExecStart={node} ")
    (UNITS / SCREEN_UNIT).write_text(unit, encoding="utf-8")
    systemctl("daemon-reload")
    systemctl("enable", SCREEN_UNIT)
    systemctl("restart", SCREEN_UNIT)
    # A restarted service needs a moment to listen, and the server behind it too.
    for _ in range(30):
        if answer(f"http://127.0.0.1:{SCREEN_PORT}/healthz")[0] == 200:
            break
        time.sleep(1)


def screen_off() -> None:
    """Removes the screen service; the read token stays, other programs may use it."""
    if not (UNITS / SCREEN_UNIT).is_file():
        say("plain HTTP for the screen is not installed")
        return
    systemctl("disable", "--now", SCREEN_UNIT)
    for path in (UNITS / SCREEN_UNIT, PREFIX / "etc" / "screen.env", PREFIX / "screen" / "screen-http.mjs"):
        path.unlink(missing_ok=True)
    systemctl("daemon-reload")
    say("plain HTTP for the screen is off")


def screen_step(wanted: bool | None, apply: bool) -> None:
    """True: on; False: off; None: an installed one is renewed, nothing else."""
    installed = (UNITS / SCREEN_UNIT).is_file()
    if wanted is None and not installed:
        return
    if not apply:
        say(f"plain HTTP for the screen on port {SCREEN_PORT} would be {'removed' if wanted is False else 'installed or renewed'}")
        return
    if wanted is False:
        screen_off()
        return
    screen_on()
    say(f"WARNING: plain HTTP on port {SCREEN_PORT} for the screen, local network only. The read token and the passwords typed "
        "on the screen travel in clear; use a trusted network. Off again: --no-screen-http --apply")
    say("on the screen: the address of this machine, port 18544, and the read token, shown by: "
        "sudo sed -n 's/^NEXUSWAVE_READ_TOKEN=//p' /opt/nexuswave/etc/server.env")


# ---------------------------------------------------------------- the web page of the monitoring service
def monitoring_names(certificate: Path) -> str:
    """The names of the certificate of this machine, as openssl takes them, so that the page is known by the same ones."""
    done = subprocess.run(["openssl", "x509", "-in", str(certificate), "-noout", "-ext", "subjectAltName"],
                          capture_output=True, text=True, check=False)
    names = [item.strip().replace("IP Address:", "IP:") for line in done.stdout.splitlines()[1:] for item in line.split(",")]
    names = [name for name in names if re.fullmatch(r"(DNS|IP):[A-Za-z0-9.:-]+", name)]
    return ",".join(names) or "DNS:localhost,IP:127.0.0.1"


def monitoring_certificate() -> None:
    """A certificate and key for this page alone, made once and then kept."""
    certificate, key = MONITORING_WEB / "server.crt", MONITORING_WEB / "server.key"
    if certificate.is_file() and key.is_file():
        return
    names = monitoring_names(PREFIX / "etc" / "tls" / "server.crt")
    done = subprocess.run(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes",
                           "-days", "825", "-subj", f"/CN={socket.gethostname()[:64]}", "-addext", f"subjectAltName={names}",
                           "-addext", "basicConstraints=critical,CA:FALSE", "-addext", "extendedKeyUsage=serverAuth",
                           "-keyout", str(key), "-out", str(certificate)], capture_output=True, text=True, check=False)
    if done.returncode != 0:
        raise Stop(f"openssl could not make the certificate: {done.stderr.strip()[-200:]}")
    certificate.chmod(0o644)
    key.chmod(0o600)


def monitoring_web_on() -> None:
    """Installs or renews the web page. The port is asked for before anything is written."""
    if not running("monitoring") or not (UNITS / MONITORING_UNIT).is_file():
        raise Stop("NEXUSWAVE-MONITORING is not installed here (it needs a signed release): its web page cannot be turned on")
    host = setting("web.env", "NEXUSWAVE_WEB_HOST", "127.0.0.1")
    if not MONITORING_DROP_IN.is_file():
        try:
            # A name in web.env is turned into its address: the port is tried there and nowhere else.
            family, kind, _, _, address = socket.getaddrinfo(host, MONITORING_PORT, type=socket.SOCK_STREAM)[0]
            with socket.socket(family, kind) as probe:
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                probe.bind(address)
        except OSError as error:
            raise Stop(f"port {MONITORING_PORT} is not free on {host} ({error.strerror})") from error
    os.umask(0o022)
    MONITORING_WEB.mkdir(mode=0o755, exist_ok=True)
    monitoring_certificate()
    keys = MONITORING_WEB / "keys.env"
    if not keys.is_file():
        with open(os.open(keys, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as handle:
            handle.write(f"{MONITORING_KEY}={os.urandom(12).hex()}\n")
    credentials = f"/run/credentials/{MONITORING_UNIT}"
    settings = {"enabled": True, "host": host, "port": MONITORING_PORT,
                "cert_file": f"{credentials}/tls.crt", "key_file": f"{credentials}/tls.key", "allow_plaintext": False}
    (MONITORING_WEB / "web.json").write_text(json.dumps(settings, indent=2) + "\n", encoding="utf-8")
    folder = MONITORING_WEB.as_posix()
    MONITORING_DROP_IN.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
    MONITORING_DROP_IN.write_text(
        "# Written by deploy/update.py --monitoring-web.\n[Service]\n"
        f"Environment=NEXUSWAVE_MONITORING_WEB_CONFIG={folder}/web.json\n"
        f"EnvironmentFile={folder}/keys.env\n"
        f"LoadCredential=tls.crt:{folder}/server.crt\n"
        f"LoadCredential=tls.key:{folder}/server.key\n", encoding="utf-8")
    systemctl("daemon-reload")
    systemctl("restart", MONITORING_UNIT)
    for _ in range(30):
        if answer(f"https://127.0.0.1:{MONITORING_PORT}/", unchecked())[0] == 200:
            break
        time.sleep(1)


def monitoring_web_off() -> None:
    """The service goes on without the page; its certificate and key stay for the next time."""
    if not MONITORING_DROP_IN.is_file():
        say("the web page of the monitoring service is off")
        return
    MONITORING_DROP_IN.unlink()
    (MONITORING_WEB / "web.json").unlink(missing_ok=True)
    systemctl("daemon-reload")
    if (UNITS / MONITORING_UNIT).is_file():
        systemctl("restart", MONITORING_UNIT)
    say("the web page of the monitoring service is off")


def monitoring_web_step(wanted: bool | None, apply: bool) -> None:
    """True: on; False: off; None: an installed one is renewed, nothing else."""
    if wanted is None and not MONITORING_DROP_IN.is_file():
        return
    if not apply:
        say(f"the web page of the monitoring service on port {MONITORING_PORT} would be "
            f"{'removed' if wanted is False else 'installed or renewed'}")
        return
    if wanted is False:
        monitoring_web_off()
        return
    monitoring_web_on()
    host = setting("web.env", "NEXUSWAVE_WEB_HOST", "127.0.0.1")
    where = "on this machine only" if host.startswith("127.") else "on the network"
    say(f"web page of the monitoring service: https://this machine:{MONITORING_PORT} ({where}); its certificate is its own")
    if (PREFIX / "monitoring" / "current" / "src" / "nexuswave_monitoring" / "accounts.py").is_file():
        say("sign in with the account of NEXUSWAVE-SERVER; a key that only reads serves while the server does not answer")
    else:
        say("this version of the service has no accounts: the page asks for a key that only reads")
    say(f"the key is shown by: sudo sed -n 's/^{MONITORING_KEY}=//p' {(MONITORING_WEB / 'keys.env').as_posix()}")


# ---------------------------------------------------------------- checks
def unchecked() -> ssl.SSLContext:
    """For a certificate that is compared with its file instead."""
    context = ssl.create_default_context()
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    return context


def answer(url: str, context: ssl.SSLContext | None = None) -> tuple[int, bytes]:
    try:
        with urllib.request.urlopen(url, timeout=5, context=context) as response:
            return response.status, response.read(200_000)
    except urllib.error.HTTPError as error:
        return error.code, b""
    except (OSError, ValueError):
        return 0, b""


def certificate_der(pem: str) -> bytes | None:
    found = re.search(r"-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----", pem, flags=re.DOTALL)
    try:
        return ssl.PEM_cert_to_DER_cert(found.group(0)) if found else None
    except ValueError:
        return None


def read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except OSError:
        return ""


def setting(name: str, key: str, default: str) -> str:
    found = re.search(rf"^{key}=(.*)$", read(PREFIX / "etc" / name), flags=re.MULTILINE)
    return found.group(1).strip() if found and found.group(1).strip() else default


def running(component: str) -> str:
    link = PREFIX / component / "current"
    return Path(os.readlink(link)).name if link.is_symlink() else ""


def checks() -> list[tuple[bool, str]]:
    results: list[tuple[bool, str]] = []

    def add(good: bool, text: str) -> None:
        results.append((good, text))

    server = running("server")
    if not server:
        return [(False, f"NEXUSWAVE is not installed here ({PREFIX}/server/current)")]
    add(True, "installed: " + ", ".join(f"{name} {running(name)}" for name in ("server", "studio", "monitoring") if running(name)))
    for name in ("server", "web", "maintenance", "monitoring", "screen-http"):
        if (UNITS / f"nexuswave-{name}.service").is_file():
            state = subprocess.run(["systemctl", "is-active", f"nexuswave-{name}.service"], capture_output=True, text=True, check=False)
            add(state.stdout.strip() == "active", f"service nexuswave-{name}: {state.stdout.strip() or 'unknown'}")
    api = int(setting("server.env", "NEXUSWAVE_PORT", str(API_PORT)))
    port = int(setting("web.env", "NEXUSWAVE_WEB_PORT", str(HTTPS_PORT)))
    host = setting("web.env", "NEXUSWAVE_WEB_HOST", "127.0.0.1")
    local = "127.0.0.1" if host == "0.0.0.0" else host
    status, _ = answer(f"http://127.0.0.1:{api}/healthz")
    add(status == 200, f"server on 127.0.0.1:{api}: {status or 'no answer'}")
    context = ssl.create_default_context()
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE  # the certificate is compared with the file below
    base = f"https://{local}:{port}"
    status, _ = answer(f"{base}/healthz", context)
    add(status == 200, f"HTTPS on {host}:{port}: {status or 'no answer'}")
    try:
        served = certificate_der(ssl.get_server_certificate((local, port), timeout=5))
    except (OSError, ValueError):
        served = None
    add(served is not None and served == certificate_der(read(PREFIX / "etc" / "tls" / "server.crt")),
        "HTTPS presents the certificate of this machine")
    if running("studio"):
        status, body = answer(f"{base}/", context)
        add(status == 200 and b"<!doctype html" in body.lower(), f"Studio answers: {status or 'no answer'}")
    status, _ = answer(f"{base}/api/v1/nodes", context)
    add(status == 401, f"reading without signing in is refused: {status or 'no answer'}")
    if (UNITS / SCREEN_UNIT).is_file():
        status, _ = answer(f"http://127.0.0.1:{SCREEN_PORT}/healthz")
        add(status == 200, f"plain HTTP for the screen on port {SCREEN_PORT} (ON, in clear): {status or 'no answer'}")
        status, _ = answer(f"http://127.0.0.1:{SCREEN_PORT}/api/v1/users")
        add(status == 404, f"routes the screen does not use are not offered there: {status or 'no answer'}")
    if MONITORING_DROP_IN.is_file():
        address = "127.0.0.1" if host == "0.0.0.0" else host
        page = f"https://{address}:{MONITORING_PORT}"
        status, _ = answer(f"{page}/", unchecked())
        add(status == 200, f"web page of the monitoring service on port {MONITORING_PORT} (ON): {status or 'no answer'}")
        try:
            shown = certificate_der(ssl.get_server_certificate((address, MONITORING_PORT), timeout=5))
        except (OSError, ValueError):
            shown = None
        add(shown is not None and shown == certificate_der(read(MONITORING_WEB / "server.crt")),
            "the page presents its own certificate")
        status, _ = answer(f"{page}/api/status", unchecked())
        add(status == 401, f"the page gives no reading without signing in: {status or 'no answer'}")
    if host.startswith("127."):
        add(True, "note: HTTPS listens on this machine only (--lan on the first installation opens it to the network)")
    return results


def check_and_report() -> bool:
    results = checks()
    for good, text in results:
        say(f"{'ok  ' if good else 'FAIL'} {text}")
    failed = sum(1 for good, _ in results if not good)
    say(f"CHECK=FAIL ({failed})" if failed else "CHECK=PASS")
    return failed == 0


def rollback(installer: Path, apply: bool) -> int:
    """Every component that has a version to go back to; it is an error when none has."""
    done = 0
    for component in ("server", "studio", "monitoring"):
        if running(component):
            command = ["bash", str(installer), "--rollback", component] + (["--apply"] if apply else [])
            done += subprocess.run(command, check=False).returncode == 0
    if not done:
        say("there is no version to go back to")
        return 1
    return 0


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Install or update NEXUSWAVE from the latest releases. Without --apply nothing is changed.")
    p.add_argument("--apply", action="store_true", help="do it (needs root)")
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--rollback", action="store_true", help="go back to the version that ran before")
    mode.add_argument("--check", action="store_true", help="only check what is installed")
    p.add_argument("--lan", action="store_true", help="HTTPS answers the network (first installation)")
    p.add_argument("--name", action="append", default=[], help="one more name or address for the certificate (first installation)")
    screen = p.add_mutually_exclusive_group()
    screen.add_argument("--screen-http", dest="screen", action="store_true", default=None,
                        help="plain HTTP on the local network for the screen (off unless asked for)")
    screen.add_argument("--no-screen-http", dest="screen", action="store_false", help="turn it off")
    page = p.add_mutually_exclusive_group()
    page.add_argument("--monitoring-web", dest="page", action="store_true", default=None,
                      help="the web page of the monitoring service over HTTPS, port 18195 (off unless asked for)")
    page.add_argument("--no-monitoring-web", dest="page", action="store_false", help="turn it off")
    p.add_argument("--work", help="folder for the downloads")
    p.add_argument("--allow-shared-work", action="store_true",
                   help="use a download folder that another user owns or may write in (off unless asked for)")
    return p


def main(arguments: list[str] | None = None) -> int:
    options = parser().parse_args(arguments)
    try:
        root = hasattr(os, "geteuid") and os.geteuid() == 0
        if (options.apply or options.check) and not root:
            raise Stop("--apply and --check need root: run it with sudo")
        if options.check:
            return 0 if check_and_report() else 1
        # Not under /home or /root: the installer refuses a node program there.
        work = Path(options.work or ("/var/cache/nexuswave-install" if root else f"/var/tmp/nexuswave-install-{os.getuid()}"))
        work.mkdir(parents=True, exist_ok=True, mode=0o755)
        check_work_folder(work, options.allow_shared_work)
        os.umask(0o022)
        server, installer = get_server(work)
        if options.rollback:
            code = rollback(installer, options.apply)
            if code == 0 and options.apply:
                return 0 if check_and_report() else 1
            return code
        _, studio = get_release(work, "NEXUSWAVE-STUDIO", package_names("studio"))
        command = ["bash", str(installer), "--public-key", PUBLIC_KEY, "--server", str(server),
                   "--studio", str(next(studio.glob("nexuswave-studio-*.tgz")))]
        if "--monitoring)" in installer.read_text(encoding="utf-8"):
            version, assets = latest("NEXUSWAVE-MONITORING")
            if f"nexuswave-monitoring-{version}.tgz.sig.json" in assets:
                _, monitoring = get_release(work, "NEXUSWAVE-MONITORING", package_names("monitoring"))
                command += ["--monitoring", str(monitoring / f"nexuswave-monitoring-{version}.tgz")]
            else:
                say(f"NEXUSWAVE-MONITORING {version} is not signed: it is not installed")
        else:
            say("the installer of this release does not run NEXUSWAVE-MONITORING: it is not installed")
        command += node_arguments(work, options.apply)
        if not (PREFIX / "etc" / "server.env").exists():
            command += ["--lan"] if options.lan else []
            command += [item for name in options.name for item in ("--name", name)]
        code = subprocess.run(command + (["--apply"] if options.apply else []), check=False).returncode
        if code != 0:
            return code
        screen_step(options.screen, options.apply)
        monitoring_web_step(options.page, options.apply)
        if not options.apply:
            return 0
        return 0 if check_and_report() else 1
    except (Stop, OSError, tarfile.TarError) as error:
        print(f"[nexuswave] ERROR: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
