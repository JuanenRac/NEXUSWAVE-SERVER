#!/usr/bin/env bash
# NEXUSWAVE - installation on a Linux machine with systemd, from the signed packages of a release. It can share the machine with
# other software: everything is under /opt/nexuswave and its own units, ports and service users.
# Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
#
#   ./deploy/install.sh --public-key HEX --server nexuswave-server-X.Y.Z.tgz [--studio nexuswave-studio-X.Y.Z.tgz]
#                       [--monitoring nexuswave-monitoring-X.Y.Z.tgz]
#   sudo ./deploy/install.sh --apply --public-key HEX --server ... [--studio ...]
#   sudo ./deploy/install.sh --rollback server|studio|monitoring [--apply]
#
# Without --apply nothing is changed: the machine is checked and what would be done is printed (--plan says the same).
# Every package needs its signature beside it (PACKAGE.tgz.sig.json); an unsigned package is refused.
#
#   --apply            does it
#   --rollback C       goes back to the version of the server, Studio or monitoring that ran before the last change
#   --monitoring FILE  also runs NEXUSWAVE-MONITORING as a service (needs python3 3.11 or later)
#   --no-backup        the daily backup is installed but not switched on
#   --public-key HEX   the public key the packages are signed with; needed on the first installation, then the one kept is used
#   --lan              HTTPS answers the network, not only this machine
#   --https-port N     18543        --api-port N   18190 (the server itself, on this machine only)
#   --name NAME        one more name or address for the certificate (may be repeated)
#   --cert F --key F   a certificate of yours instead of a self-signed one
#   --node PATH        the node program to run with, 22 or later, its npm beside it (default /usr/bin/node)
#   --read-token       also make a read token, for programs that cannot sign in
#
# A second run keeps the settings and the certificate. It never touches the firewall, the updates of the system or the settings
# of other software; system.sh does the first two, only when asked.
# If an installation fails after it changed a version, the version that ran before is put back.
set -euo pipefail
umask 022

prefix=/opt/nexuswave
units=/etc/systemd/system
plan=0
apply=0
rollback=""
server=""
studio=""
monitoring=""
with_backup=1
api_port=18190
https_port=18543
web_host=127.0.0.1
names=()
cert=""
key=""
with_read_token=0
node=""
public_key=""
asked=() # options that only count on a first installation
usage() { echo "$1" >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --plan) plan=1 ;;
    --apply) apply=1 ;;
    --lan) web_host=0.0.0.0; asked+=("--lan") ;;
    --read-token) with_read_token=1; asked+=("--read-token") ;;
    --no-backup) with_backup=0 ;;
    --server | --studio | --monitoring | --api-port | --https-port | --name | --cert | --key | --public-key | --node | --rollback)
      [ $# -ge 2 ] || usage "$1 needs a value"
      case "$1" in
        --server) server="$2" ;;
        --studio) studio="$2" ;;
        --monitoring) monitoring="$2" ;;
        --api-port) api_port="$2"; asked+=("--api-port") ;;
        --https-port) https_port="$2"; asked+=("--https-port") ;;
        --name) names+=("$2") ;;
        --cert) cert="$2" ;;
        --key) key="$2" ;;
        --node) node="$2" ;;
        --public-key) public_key="$2" ;;
        --rollback) rollback="$2" ;;
      esac
      shift ;;
    *) usage "unknown argument: $1" ;;
  esac
  shift
done
[ "$plan$apply" != 11 ] || usage "--plan and --apply do not go together"
[ "$apply" = 1 ] || plan=1

version_of() {
  local name
  name="$(basename "$2")"
  [[ "$name" =~ ^nexuswave-$1-([0-9]+\.[0-9]+\.[0-9]+)\.tgz$ ]] || usage "the $1 package is named nexuswave-$1-X.Y.Z.tgz"
  echo "${BASH_REMATCH[1]}"
}

server_version=""
studio_version=""
monitoring_version=""
if [ -n "$rollback" ]; then
  [[ "$rollback" =~ ^(server|studio|monitoring)$ ]] || usage "--rollback takes server, studio or monitoring"
  [ -z "$server$studio$monitoring" ] || usage "--rollback takes no package"
else
  [ -n "$server" ] || usage "--server is needed"
  server_version="$(version_of server "$server")"
  if [ -n "$studio" ]; then studio_version="$(version_of studio "$studio")"; fi
  if [ -n "$monitoring" ]; then monitoring_version="$(version_of monitoring "$monitoring")"; fi
fi
for port in "$api_port" "$https_port"; do
  { [[ "$port" =~ ^[1-9][0-9]{3,4}$ ]] && [ "$port" -ge 1024 ] && [ "$port" -le 65535 ]; } || usage "a port is a number from 1024 to 65535"
done
# Ports other software of the same machine listens on (HYDRA-UMC, A.R.M.O.R., SYNWAVE, a web server or a broker): a free port
# now is not enough, since that software may be stopped while this runs.
for port in "$api_port" "$https_port"; do
  case "$port" in
    1883 | 3000 | 4840 | 5000 | 8000 | 8081 | 809[0-9] | 810[0-9] | 811[0-6] | 8443 | 8470 | 8471 | 8883 | 1808[0-9] | 18090 | 18443 | 18444 | 18883 | 50090 | 50114)
      usage "port $port belongs to other software of the machine" ;;
  esac
done
[ "$api_port" != "$https_port" ] || usage "--api-port and --https-port must differ"
for name in ${names[@]+"${names[@]}"}; do [[ "$name" =~ ^[A-Za-z0-9.:-]+$ ]] || usage "not a name or an address: $name"; done
if [ -n "$cert$key" ] && { [ -z "$cert" ] || [ -z "$key" ]; }; then usage "--cert and --key go together"; fi
[ -z "$public_key" ] || [[ "$public_key" =~ ^[0-9a-fA-F]{64}$ ]] || usage "--public-key is 64 hexadecimal digits"
public_key="${public_key,,}"
# A second run without --node keeps the node the units already use.
if [ -z "$node" ] && [ -r "$units/nexuswave-server.service" ]; then
  node="$(sed -n 's/^ExecStart=\([^ ]*\) .*/\1/p' "$units/nexuswave-server.service" | tail -n 1)"
fi
node="${node:-/usr/bin/node}"
# The services cannot see the home folders.
{ [[ "$node" =~ ^/[A-Za-z0-9._/+-]+$ ]] && [[ ! "$node" =~ ^/(home|root)/ ]]; } || usage "--node is the full path of a node program outside /home and /root"
node_dir="$(dirname "$node")"
npm="$node_dir/npm"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# A setting of a file written by an earlier run; empty when there is none or it cannot be read.
setting() { if [ -r "$1" ]; then sed -n "s/^$2=//p" "$1" | tail -n 1; fi; }
# On a second run the files already there decide.
first_run=1
if [ -e "$prefix/etc/server.env" ]; then
  first_run=0
  found="$(setting "$prefix/etc/server.env" NEXUSWAVE_PORT)"
  api_port="${found:-$api_port}"
fi
if [ -e "$prefix/etc/web.env" ]; then
  found="$(setting "$prefix/etc/web.env" NEXUSWAVE_WEB_PORT)"
  https_port="${found:-$https_port}"
fi

# The version the "current" link of a component points to; empty when there is none.
running() {
  local target
  target="$(readlink "$prefix/$1/current" 2>/dev/null || true)"
  [ -z "$target" ] || basename "$target"
}

# --- changing versions, and putting them back when something fails ------------------------------------------------------------

stage=""      # a folder of this run, readable by root only: checked packages and the files that are replaced
journal=()    # "component|target the link had before" (empty: there was no link)
replaced=()   # "file|copy of what was there before" (empty: there was no file)
started=0     # the units were enabled or restarted by this run
finished=0

# A new link is made beside the old one and renamed over it, so "current" is never missing and never half made.
point() { # component target
  local link="$prefix/$1/current"
  if [ -e "$link" ] && [ ! -L "$link" ]; then echo "$link is not a link: nothing was done with it" >&2; return 1; fi
  ln -sfn "$2" "$link.next" && mv -T "$link.next" "$link"
}

switch_to() { # component folder
  journal+=("$1|$(readlink "$prefix/$1/current" 2>/dev/null || true)")
  point "$1" "$2"
}

keep_copy() { # file
  local copy=""
  if [ -f "$1" ]; then
    copy="$stage/old.${#replaced[@]}"
    cp -p "$1" "$copy"
  fi
  replaced+=("$1|$copy")
}

restore_journal() {
  local entry component previous file copy index
  echo "the change failed: putting back what ran before" >&2
  for ((index = ${#journal[@]} - 1; index >= 0; index--)); do
    entry="${journal[index]}"
    component="${entry%%|*}"
    previous="${entry#*|}"
    if [ -n "$previous" ]; then
      point "$component" "$previous" || true
    elif [ -L "$prefix/$component/current" ]; then
      # There was no version before: only the link goes, the unpacked release stays.
      rm -f "$prefix/$component/current"
    fi
  done
  for entry in ${replaced[@]+"${replaced[@]}"}; do
    file="${entry%%|*}"
    copy="${entry#*|}"
    if [ -n "$copy" ]; then cp -p "$copy" "$file" || true; fi
  done
  if [ "$started" = 1 ]; then
    systemctl daemon-reload || true
    if [ -L "$prefix/server/current" ]; then
      systemctl restart nexuswave-server.service nexuswave-web.service || true
      if [ -L "$prefix/monitoring/current" ]; then systemctl restart nexuswave-monitoring.service || true
      elif [ -e "$units/nexuswave-monitoring.service" ]; then systemctl disable --now nexuswave-monitoring.service || true; fi
      if [ -f "$prefix/maintenance/maintenance.mjs" ]; then systemctl restart nexuswave-maintenance.service || true; fi
    else
      systemctl disable --now nexuswave-server.service nexuswave-web.service nexuswave-maintenance.service || true
      if [ -e "$units/nexuswave-monitoring.service" ]; then systemctl disable --now nexuswave-monitoring.service || true; fi
    fi
  fi
}

leave() {
  local status=$?
  trap - EXIT
  if [ "$finished" = 0 ] && [ ${#journal[@]} -gt 0 ]; then restore_journal; fi
  if [ -n "$stage" ] && [ -d "$stage" ]; then
    rm -f "$stage"/*
    rmdir "$stage" || true
  fi
  exit "$status"
}
trap leave EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# True when the server and the HTTPS front in front of it both answer.
answers() {
  local url
  for url in "http://127.0.0.1:$api_port/healthz" "https://127.0.0.1:$https_port/healthz"; do
    local up=0
    for _ in $(seq 1 30); do
      if NODE_TLS_REJECT_UNAUTHORIZED=0 "$node" -e 'fetch(process.argv[1]).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' \
        "$url" 2>/dev/null; then up=1; break; fi
      sleep 1
    done
    [ "$up" = 1 ] || { echo "$url does not answer: see journalctl -u nexuswave-server -u nexuswave-web" >&2; return 1; }
  done
}

# The monitoring service is still running a moment after its start. Shorter than RestartSec of its unit: one that stopped is
# waiting to be started again, not active.
monitoring_runs() {
  sleep 3
  systemctl is-active --quiet nexuswave-monitoring.service && return 0
  echo "the monitoring service does not stay up: see journalctl -u nexuswave-monitoring" >&2
  return 1
}

# The version that ran before, for --rollback and for the maintenance helper.
previous_file="$prefix/maintenance/state/previous.json"
previous_of() { # component
  "$node" -e 'try { const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]; if (/^[0-9]+\.[0-9]+\.[0-9]+$/.test(v)) console.log(v); } catch {}' \
    "$previous_file" "$1"
}
remember() { # component version
  "$node" -e 'const fs = require("fs"); const [file, component, version] = process.argv.slice(1); let all = {};
    try { all = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
    all[component] = version; fs.writeFileSync(file + ".tmp", JSON.stringify(all), { mode: 0o600 }); fs.renameSync(file + ".tmp", file);' \
    "$previous_file" "$1" "$2"
}

# --- going back ---------------------------------------------------------------------------------------------------------------

if [ -n "$rollback" ]; then
  if [ "$(id -u)" != 0 ]; then echo "run it as root: what ran before is only readable by root" >&2; exit 1; fi
  current="$(running "$rollback")"
  target="$(previous_of "$rollback")"
  folder="$prefix/$rollback/releases/$target"
  if [ -z "$current" ] || [ -z "$target" ] || [ "$target" = "$current" ] || [ ! -d "$folder" ]; then
    echo "there is no version of the $rollback to go back to" >&2
    exit 1
  fi
  echo "$rollback: $current -> $target"
  if [ "$apply" = 0 ]; then echo "plan only: nothing was changed. Add --apply to do it."; exit 0; fi
  stage="$(mktemp -d)"
  if [ "$rollback" = server ]; then
    if [ -f "$folder/dist/web.mjs" ]; then keep_copy "$prefix/web/web.mjs"; fi
    if [ -f "$folder/dist/maintenance.mjs" ]; then keep_copy "$prefix/maintenance/maintenance.mjs"; fi
  fi
  switch_to "$rollback" "$folder"
  if [ "$rollback" = server ]; then
    if [ -f "$folder/dist/web.mjs" ]; then install -m 0644 "$folder/dist/web.mjs" "$prefix/web/web.mjs"; fi
    if [ -f "$folder/dist/maintenance.mjs" ]; then install -m 0644 "$folder/dist/maintenance.mjs" "$prefix/maintenance/maintenance.mjs"; fi
    started=1
    systemctl restart nexuswave-server.service nexuswave-web.service
    if [ -f "$prefix/maintenance/maintenance.mjs" ]; then systemctl restart nexuswave-maintenance.service; fi
  fi
  if [ "$rollback" = monitoring ]; then
    started=1
    systemctl restart nexuswave-monitoring.service
    monitoring_runs
  fi
  answers
  remember "$rollback" "$current"
  finished=1
  echo "done: the $rollback runs $target; --rollback $rollback goes to $current again"
  exit 0
fi

# --- checks: they only read. A plan shows them all; an installation stops on a failed one before it changes anything. ---
failed=0
ok() { echo "  ok    $1"; }
warn() { echo "  warn  $1"; }
fail() { echo "  FAIL  $1"; failed=1; }

check_port() { # port unit
  if ! command -v ss >/dev/null 2>&1; then warn "ss is not there: port $1 was not checked"; return; fi
  if [ -z "$(ss -ltnH "sport = :$1" 2>/dev/null)" ]; then ok "port $1 is free"
  elif systemctl is-active --quiet "$2" 2>/dev/null; then ok "port $1 is held by $2"
  else fail "port $1 is taken by another program"; fi
}

check_package() { # file
  local file="$1" sums
  if [ ! -f "$file" ]; then fail "no file $file"; return; fi
  sums="$(dirname "$file")/SHA256SUMS"
  if [ ! -f "$sums" ]; then warn "no SHA256SUMS beside $(basename "$file")"
  elif [ "$(sed -n "s/^\([0-9a-f]\{64\}\)  $(basename "$file")\$/\1/p" "$sums")" = "$(sha256sum "$file" | cut -d ' ' -f 1)" ]; then
    ok "$(basename "$file") matches SHA256SUMS"
  else fail "$(basename "$file") does not match SHA256SUMS"; fi
}

# Ed25519 over "nexuswave-pkg/1|component|version|sha256", as the maintenance helper checks it.
verify_js='
const fs = require("fs"), crypto = require("crypto");
const [file, signatureFile, component, version, hex] = process.argv.slice(1);
let good = false;
try {
  const data = JSON.parse(fs.readFileSync(signatureFile, "utf8"));
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const key = crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(hex, "hex").toString("base64url") }, format: "jwk" });
  good = data.schema === "nexuswave-update/1" && data.component === component && data.version === version && data.sha256 === sha256
    && /^[0-9a-f]{128}$/.test(data.signature)
    && crypto.verify(null, Buffer.from("nexuswave-pkg/1|" + component + "|" + version + "|" + sha256), key, Buffer.from(data.signature, "hex"));
} catch {}
process.exit(good ? 0 : 1);'

check_signature() { # component version file
  local name
  name="$(basename "$3")"
  if [ ! -f "$3" ]; then return; fi
  if [ ! -f "$3.sig.json" ]; then
    fail "no $name.sig.json: an unsigned package is refused (the releases 0.0.2 are not signed and cannot be installed)"
  elif [ -z "$trusted_key" ]; then
    if [ "$first_run" = 0 ] && [ "$(id -u)" != 0 ]; then warn "signature of $name not checked: the kept key is only readable by root"
    else fail "--public-key is needed to check the signature of $name"; fi
  elif [ ! -x "$node" ]; then fail "signature of $name not checked: there is no node"
  elif "$node" -e "$verify_js" "$3" "$3.sig.json" "$1" "$2" "$trusted_key"; then ok "$name is signed with the key of this machine"
  else fail "the signature of $name does not hold"; fi
}

# What is checked is what is unpacked: an installation works on a copy only root can write.
if [ "$apply" = 1 ]; then
  stage="$(mktemp -d)"
  for variable in server studio monitoring; do
    file="${!variable}"
    if [ -n "$file" ] && [ -f "$file" ]; then
      cp "$file" "$stage/"
      for beside in "$file.sig.json" "$(dirname "$file")/SHA256SUMS"; do
        if [ -f "$beside" ]; then
          if [ "$(basename "$beside")" = SHA256SUMS ]; then cp "$beside" "$stage/SHA256SUMS.$variable"
          else cp "$beside" "$stage/"; fi
        fi
      done
    fi
  done
fi

echo "checks:"
if [ "$(uname -m)" = aarch64 ]; then ok "arm64"; else warn "this machine is $(uname -m), not arm64"; fi
if command -v systemctl >/dev/null 2>&1; then ok "systemd"; else fail "systemctl is not there"; fi
if [ -x "$node" ] && [ "$("$node" -p 'process.versions.node.split(".")[0]')" -ge 22 ]; then
  ok "Node.js $("$node" -v) in $node"
else fail "Node.js 22 or later is needed in $node (--node PATH)"; fi
if [ -x "$npm" ]; then ok "npm beside it (the dependencies are fetched from the npm registry)"; else fail "npm is needed in $node_dir"; fi
if [ -z "$cert" ] && [ ! -e "$prefix/etc/tls/server.crt" ]; then
  if command -v openssl >/dev/null 2>&1; then ok "openssl"; else fail "openssl is needed to make the certificate"; fi
fi

# The key kept by an earlier installation wins: another one on the command line is refused, not taken.
kept_key="$(setting "$prefix/etc/maintenance.env" NEXUSWAVE_UPDATE_PUBLIC_KEY)"
kept_key="${kept_key,,}"
if [ -n "$kept_key" ] && [ -n "$public_key" ] && [ "$kept_key" != "$public_key" ]; then
  fail "--public-key differs from the key kept in $prefix/etc/maintenance.env"
fi
trusted_key="${kept_key:-$public_key}"
for variable in server studio monitoring; do
  file="${!variable}"
  [ -n "$file" ] || continue
  version_name="${variable}_version"
  if [ "$apply" = 1 ] && [ -f "$file" ]; then
    # SHA256SUMS of the two repositories have the same name: each is compared beside its own package.
    file="$stage/$(basename "$file")"
    if [ -f "$stage/SHA256SUMS.$variable" ]; then cp "$stage/SHA256SUMS.$variable" "$stage/SHA256SUMS"; else rm -f "$stage/SHA256SUMS"; fi
    printf -v "$variable" '%s' "$file"
  fi
  check_package "$file"
  check_signature "$variable" "${!version_name}" "$file"
done
if [ -f "$server" ]; then
  if tar -tzf "$server" | grep -x "dist/web.mjs" >/dev/null; then ok "the server package carries the HTTPS front"
  else fail "this server package has no dist/web.mjs: it is older than this installer"; fi
fi
[ -n "$studio" ] || warn "no --studio: only the API is served"
if [ -n "$monitoring" ]; then
  if [ -x /usr/bin/python3 ] && /usr/bin/python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))'; then ok "python3 3.11 or later"
  else fail "python3 3.11 or later is needed in /usr/bin/python3 for the monitoring service"; fi
  if [ -f "$monitoring" ]; then
    if tar -tzf "$monitoring" | grep -x "src/nexuswave_monitoring/__main__.py" >/dev/null; then ok "the monitoring package carries the service"
    else fail "this monitoring package has no src/nexuswave_monitoring"; fi
  fi
elif [ -z "$(running monitoring)" ]; then
  warn "no --monitoring: the monitoring service is not installed"
fi
if [ -n "$cert" ]; then
  if [ -f "$cert" ] && [ -f "$key" ]; then ok "the certificate and its key are there"; else fail "no file $cert or $key"; fi
fi
if id nexuswave >/dev/null 2>&1; then
  if [ "$(id -u nexuswave)" -lt 1000 ]; then ok "the service user nexuswave is there"; else fail "a person's account is called nexuswave"; fi
fi
check_port "$api_port" nexuswave-server.service
check_port "$https_port" nexuswave-web.service
if [ "$first_run" = 0 ]; then
  ok "installed already: the settings in $prefix/etc are kept"
  [ ${#asked[@]} -eq 0 ] || warn "not applied to the settings already there: ${asked[*]}"
fi
for component in server studio monitoring; do
  version_name="${component}_version"
  now="$(running "$component")"
  if [ -n "$now" ] && [ -n "${!version_name}" ]; then echo "  note  $component $now -> ${!version_name}"; fi
done
# The certificate always names this machine; --name adds more.
sans="DNS:localhost,IP:127.0.0.1"
for name in "$(hostname)" "$(hostname).local" $(hostname -I 2>/dev/null || true) ${names[@]+"${names[@]}"}; do
  if [[ "$name" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ || "$name" == *:* ]]; then sans="$sans,IP:$name"; else sans="$sans,DNS:$name"; fi
done

if [ "$apply" = 1 ]; then
  [ "$failed" = 0 ] || { echo "nothing was changed" >&2; exit 1; }
  [ "$(id -u)" = 0 ] || { echo "run it as root" >&2; exit 1; }
fi

run() {
  if [ "$plan" = 1 ]; then echo "  + $*"; else "$@"; fi
}

write_once() { # file mode line...
  local file="$1" mode="$2"
  shift 2
  if [ -e "$file" ]; then echo "  keeps $file"; return; fi
  if [ "$plan" = 1 ]; then
    echo "  + write $file (mode $mode):"
    printf '        %s\n' "$@"
  else
    install -m "$mode" -g nexuswave /dev/null "$file"
    printf '%s\n' "$@" >"$file"
  fi
}

echo "steps:"
if ! id nexuswave >/dev/null 2>&1; then
  run useradd --system --user-group --no-create-home --shell /usr/sbin/nologin nexuswave
fi

# The files are unpacked beside the version that runs; the link moves afterwards. The running version is never written over.
unpack_release() { # component package version
  local folder="$prefix/$1/releases/$3"
  if [ "$(running "$1")" = "$3" ] && [ -d "$folder" ]; then echo "  keeps $folder (the version that runs)"; return; fi
  run install -d -m 0755 "$folder"
  run tar -xzf "$2" -C "$folder" --no-same-owner
  if [ "$1" = server ]; then
    run env "PATH=$node_dir:$PATH" "$npm" ci --omit=dev --ignore-scripts --no-audit --no-fund --prefix "$folder"
  fi
}

before_server="$(running server)"
before_studio="$(running studio)"
before_monitoring="$(running monitoring)"
unpack_release server "$server" "$server_version"
if [ -n "$studio" ]; then unpack_release studio "$studio" "$studio_version"; fi
if [ -n "$monitoring" ]; then unpack_release monitoring "$monitoring" "$monitoring_version"; fi

run install -d -m 0750 -g nexuswave "$prefix/etc"
run install -d -m 0700 "$prefix/etc/tls"
run install -d -m 0755 "$prefix/maintenance" "$prefix/web" "$prefix/tools"
run install -d -m 0700 "$prefix/maintenance/state"

# The settings are written once. Updating and MQTT start switched off. The tokens are made on this machine and only written to
# server.env; they are never printed.
secret() {
  if [ "$plan" = 1 ]; then echo "<48 random hexadecimal digits, made at installation>"
  else od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; fi
}
read_token=""
if [ "$with_read_token" = 1 ]; then read_token="$(secret)"; fi
admin_token="$(secret)"
write_once "$prefix/etc/server.env" 0640 NEXUSWAVE_HOST=127.0.0.1 "NEXUSWAVE_PORT=$api_port" "NEXUSWAVE_READ_TOKEN=$read_token" "NEXUSWAVE_ADMIN_TOKEN=$admin_token" NEXUSWAVE_UPDATE= NEXUSWAVE_RESTART= \
  NEXUSWAVE_REQUIRE_LOGIN=1 NEXUSWAVE_TRUSTED_PROXY=127.0.0.2 \
  NEXUSWAVE_MQTT_URL= NEXUSWAVE_MQTT_USERNAME= NEXUSWAVE_MQTT_PASSWORD_FILE= NEXUSWAVE_MQTT_CA_FILE= NEXUSWAVE_MQTT_ALLOW_PLAINTEXT=
write_once "$prefix/etc/maintenance.env" 0600 "NEXUSWAVE_PORT=$api_port" NEXUSWAVE_MAINT_GITHUB= NEXUSWAVE_MAINT_PACKAGE= NEXUSWAVE_MAINT_SELF_UPDATE= NEXUSWAVE_MAINT_SYSTEM= "NEXUSWAVE_UPDATE_PUBLIC_KEY=$trusted_key"
# A machine installed without a key gets the one the packages were just checked with.
if [ "$apply" = 1 ] && [ -z "$(setting "$prefix/etc/maintenance.env" NEXUSWAVE_UPDATE_PUBLIC_KEY)" ]; then
  sed -i '/^NEXUSWAVE_UPDATE_PUBLIC_KEY=/d' "$prefix/etc/maintenance.env"
  echo "NEXUSWAVE_UPDATE_PUBLIC_KEY=$trusted_key" >>"$prefix/etc/maintenance.env"
fi
write_once "$prefix/etc/web.env" 0640 "NEXUSWAVE_WEB_HOST=$web_host" "NEXUSWAVE_WEB_PORT=$https_port" "NEXUSWAVE_WEB_UPSTREAM=http://127.0.0.1:$api_port" \
  "NEXUSWAVE_WEB_ROOT=$prefix/studio/current/dist" NEXUSWAVE_WEB_SOURCE=127.0.0.2

write_once "$prefix/etc/backup.env" 0600 NEXUSWAVE_BACKUP_DIR=/var/backups/nexuswave NEXUSWAVE_BACKUP_KEEP=14

# The monitoring service signs its messages with the ingest token and reads with the read token: the ones missing are made
# here. It gets those two only, in a file of its own that is written again from server.env on every run.
if [ -n "$monitoring" ] || [ -n "$(running monitoring)" ]; then
  for name in NEXUSWAVE_INGEST_TOKEN NEXUSWAVE_READ_TOKEN; do
    if [ "$plan" = 1 ]; then
      echo "  + make $name in $prefix/etc/server.env if it has none"
    elif [ -z "$(setting "$prefix/etc/server.env" "$name")" ]; then
      keep_copy "$prefix/etc/server.env"
      sed -i "/^$name=/d" "$prefix/etc/server.env"
      echo "$name=$(secret)" >>"$prefix/etc/server.env"
    fi
  done
  if [ "$plan" = 1 ]; then
    echo "  + write $prefix/etc/monitoring.env (mode 0600) with those two tokens and the address of the server"
  else
    keep_copy "$prefix/etc/monitoring.env"
    install -m 0600 /dev/null "$prefix/etc/monitoring.env"
    {
      echo "NEXUSWAVE_MONITORING_SERVER=http://127.0.0.1:$api_port"
      echo "NEXUSWAVE_INGEST_TOKEN=$(setting "$prefix/etc/server.env" NEXUSWAVE_INGEST_TOKEN)"
      echo "NEXUSWAVE_READ_TOKEN=$(setting "$prefix/etc/server.env" NEXUSWAVE_READ_TOKEN)"
    } >"$prefix/etc/monitoring.env"
  fi
fi

if [ -n "$cert" ]; then
  run install -m 0644 "$cert" "$prefix/etc/tls/server.crt"
  run install -m 0600 "$key" "$prefix/etc/tls/server.key"
elif [ -e "$prefix/etc/tls/server.crt" ]; then
  echo "  keeps $prefix/etc/tls/server.crt"
else
  # Self-signed, for this machine only; it cannot sign other certificates.
  run openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 825 -subj "/CN=$(hostname)" \
    -addext "subjectAltName=$sans" -addext "basicConstraints=critical,CA:FALSE" -addext "extendedKeyUsage=serverAuth" \
    -keyout "$prefix/etc/tls/server.key" -out "$prefix/etc/tls/server.crt"
  run chmod 0600 "$prefix/etc/tls/server.key"
fi

release="$prefix/server/releases/$server_version"
if [ "$apply" = 1 ]; then
  keep_copy "$prefix/web/web.mjs"
  keep_copy "$prefix/maintenance/maintenance.mjs"
  for unit in nexuswave-server nexuswave-web nexuswave-maintenance nexuswave-monitoring nexuswave-backup; do keep_copy "$units/$unit.service"; done
fi
for component in server studio monitoring; do
  version_name="${component}_version"
  [ -n "${!version_name}" ] || continue
  folder="$prefix/$component/releases/${!version_name}"
  if [ "$plan" = 1 ]; then echo "  + switch $prefix/$component/current to $folder (renamed over the old link)"
  else switch_to "$component" "$folder"; fi
done
run install -m 0644 "$release/dist/web.mjs" "$prefix/web/web.mjs"
# The units are written with the node chosen above.
render() { sed -e "s|^ExecStart=/usr/bin/node |ExecStart=$node |" -e "s|^Environment=PATH=|Environment=PATH=$node_dir:|" "$1"; }
new_timer=1
[ ! -e "$units/nexuswave-backup.timer" ] || new_timer=0
with_monitoring=0
if [ -n "$monitoring" ] || [ -n "$before_monitoring" ]; then with_monitoring=1; fi
run install -m 0755 "$here/backup.sh" "$prefix/tools/backup.sh"
run install -m 0755 "$here/system.sh" "$prefix/tools/system.sh"
to_write=(nexuswave-server.service nexuswave-web.service nexuswave-maintenance.service nexuswave-backup.service nexuswave-backup.timer)
[ "$with_monitoring" = 0 ] || to_write+=(nexuswave-monitoring.service)
for unit in "${to_write[@]}"; do
  if [ "$plan" = 1 ]; then
    echo "  + write $units/$unit:"
    render "$here/$unit" | sed -n '/^\[Unit\]/,$p' | sed 's/^/        /'
  else
    render "$here/$unit" >"$units/$unit"
    chmod 0644 "$units/$unit"
  fi
done
run systemctl daemon-reload
# A package from before the helper existed has none: the server runs and updating stays unavailable.
services=(nexuswave-server.service nexuswave-web.service)
if [ "$plan" = 1 ] || [ -f "$release/dist/maintenance.mjs" ]; then
  run install -m 0644 "$release/dist/maintenance.mjs" "$prefix/maintenance/maintenance.mjs"
  services+=(nexuswave-maintenance.service)
else
  echo "this server package carries no maintenance helper: updating is not available until a newer one is installed"
fi
if [ "$with_monitoring" = 1 ]; then services+=(nexuswave-monitoring.service); fi
if [ "$apply" = 1 ]; then started=1; fi
run systemctl enable "${services[@]}"
run systemctl restart "${services[@]}"
# Switched on only the first time: a timer the owner switched off stays off.
if [ "$new_timer" = 1 ] && [ "$with_backup" = 1 ]; then run systemctl enable --now nexuswave-backup.timer; fi

if [ "$plan" = 1 ]; then
  echo "firewall and updates of the system: not touched; see $prefix/tools/system.sh. Open TCP $https_port yourself if the machine has a firewall and --lan is used"
  if [ "$failed" = 1 ]; then echo "plan only: nothing was changed. An installation would stop at the failed checks."
  else echo "plan only: nothing was changed. Add --apply to do it."; fi
  exit 0
fi

answers || exit 1
if [ "$with_monitoring" = 1 ]; then monitoring_runs || exit 1; fi
if [ -n "$before_server" ] && [ "$before_server" != "$server_version" ]; then remember server "$before_server"; fi
if [ -n "$studio" ] && [ -n "$before_studio" ] && [ "$before_studio" != "$studio_version" ]; then remember studio "$before_studio"; fi
if [ -n "$monitoring" ] && [ -n "$before_monitoring" ] && [ "$before_monitoring" != "$monitoring_version" ]; then remember monitoring "$before_monitoring"; fi
finished=1
echo "done: https://$(hostname):$https_port (settings in $prefix/etc; sign in is required: create the first account with the administrator token of server.env)"
openssl x509 -in "$prefix/etc/tls/server.crt" -noout -fingerprint -sha256 2>/dev/null || true
