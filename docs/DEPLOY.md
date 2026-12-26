# Installing on a machine

`deploy/install.sh` puts NEXUSWAVE-SERVER and NEXUSWAVE-STUDIO on a Linux machine with systemd, also one that already runs other software. It has been tried on a throwaway x86_64 machine of GitHub Actions (the `Install check` workflow), **not on real arm64 hardware**. The `Compute module install rehearsal` workflow of SYNWAVE-OS also installs it beside SYNWAVE on an arm64 runner, in a Debian trixie container.

## What it needs

* Node.js 22 or later with its `npm`: `/usr/bin/node`, or another one given with `--node PATH` (outside `/home` and `/root`); a second run keeps it. `openssl`, `tar`.
* Access to the npm registry: the dependencies of the server are fetched at installation.
* For `--monitoring`: Python 3.11 or later in `/usr/bin/python3`, and `nexuswave-monitoring-X.Y.Z.tgz` of a release of NEXUSWAVE-MONITORING with its signature.
* The files of a release: `nexuswave-server-X.Y.Z.tgz`, `nexuswave-deploy-X.Y.Z.tgz` (the installer), `nexuswave-studio-X.Y.Z.tgz`, the signature of each package (`.tgz.sig.json`) and the `SHA256SUMS` of each repository.
* The public key the packages are signed with (64 hexadecimal digits), taken from a place you trust, not from the download itself.

The archive of the installer is signed too (`nexuswave-deploy-X.Y.Z.tgz.sig.json`, component `deploy`). `deploy/update.py` runs it as root, so it checks that signature with `openssl` first and stops without it; the only unsigned one it takes is the one of the release 0.0.8, known by its SHA-256. By hand: check it the same way before unpacking it.

**The releases 0.0.2 are not signed.** The installer refuses them, as it refuses every package without a valid signature; there is no option to skip the check.

## One command

On the machine (needs `git`, `python3`, `openssl` and the network). It installs, or updates what is installed, with the latest published releases; without Node.js 22 it brings its own into `/opt/nexuswave` and leaves the one of the system alone.

```
d=$(mktemp -d) && git clone -q --depth 1 https://github.com/JuanenRac/NEXUSWAVE-SERVER.git "$d" && sudo python3 "$d/deploy/update.py" --lan --apply
```

The downloads go to `/var/cache/nexuswave-install` (as root) or `/var/tmp/nexuswave-install-<user number>`; a folder that is a link, belongs to another user or that others may write in is refused, because what is there is run afterwards (`--allow-shared-work` takes it anyway, off by default).

Without `--apply` it only prints the plan. `--lan` opens HTTPS (port 18543) to the network on a first installation. After the change it checks the services, the ports, HTTPS with the certificate of the machine and Studio, and ends with `CHECK=PASS` or `CHECK=FAIL`. With the same file:

```
sudo python3 "$d/deploy/update.py" --rollback --apply   # back to the version before
sudo python3 "$d/deploy/update.py" --check              # only check, changes nothing
```

### Web page of the monitoring service (off unless asked for)

```bash
sudo python3 "$d/deploy/update.py" --monitoring-web --apply      # on
sudo python3 "$d/deploy/update.py" --no-monitoring-web --apply   # off
```

It needs NEXUSWAVE-MONITORING installed by the command above (a signed release). The page listens on port 18195, always over HTTPS, where Studio listens: this machine only, or the network after `--lan` (from another computer with a tunnel otherwise: `ssh -L 18195:127.0.0.1:18195 user@machine`). It has a self-signed certificate of its own, with the names of the one of Studio; the browser asks once. The certificate and its key are in `/opt/nexuswave/etc/monitoring-web`, readable by root only, and systemd hands the service a copy; to use yours, replace `server.crt` and `server.key` there and run the command again. Sign in with the account of NEXUSWAVE-SERVER. A key that only reads is made for when the server does not answer (and for a version of the service without accounts): `sudo sed -n 's/^NEXUSWAVE_MONITORING_READ_TOKEN=//p' /opt/nexuswave/etc/monitoring-web/keys.env`. It stays on across updates; `--check` looks at it. The firewall of `system.sh` does not cover this port.

### Plain HTTP for the screen (off unless asked for)

NEXUSWAVE-HMI-LOCAL speaks plain HTTP only. To let it connect:

```
sudo python3 "$d/deploy/update.py" --screen-http --apply      # on
sudo python3 "$d/deploy/update.py" --no-screen-http --apply   # off
```

It adds the service `nexuswave-screen-http` on port 18544. It answers only addresses of the local network, only the routes the screen uses (the reads of its pages, signing in and out, acknowledging an alarm and orders to a node; no accounts, no Studio) and refuses requests sent by web pages. If there is no read token it makes one. **The read token and the password of whoever signs in on the screen travel in clear**: use it only on a trusted network and turn it off when it is not needed. The firewall of `system.sh` does not cover this port. It stays on across updates. On the screen give the address of the machine, port 18544 and the read token (`sudo sed -n 's/^NEXUSWAVE_READ_TOKEN=//p' /opt/nexuswave/etc/server.env`).

NEXUSWAVE-MONITORING is added when its release is signed and the installer of the server release can run it. The steps below do the same by hand.

### Pairing by QR and discovery (off unless switched on)

An administrator switches them in Studio ([PAIRING.md](PAIRING.md)). Discovery listens on UDP port 18545 while it is on and answers only addresses of the local network. An installation made before the server unit received the certificate needs the installer run once more, so that the QR carries its fingerprint.

## Steps

```
tar -xzf nexuswave-deploy-X.Y.Z.tgz
./deploy/install.sh --lan --public-key HEX --server nexuswave-server-X.Y.Z.tgz --studio nexuswave-studio-X.Y.Z.tgz
sudo ./deploy/install.sh --apply --lan --public-key HEX --server nexuswave-server-X.Y.Z.tgz --studio nexuswave-studio-X.Y.Z.tgz
```

Without `--apply` (or with `--plan`) the installer checks the machine (versions, free ports, hashes, signatures, the service user) and prints every command, setting and unit; it changes nothing. Both repositories write a file called `SHA256SUMS`: keep each package in the folder with its own, or join the lines of both in one file.

| Option | Meaning |
|---|---|
| `--lan` | HTTPS answers the network. Without it, only the machine itself |
| `--https-port`, `--api-port` | 18543 and 18190; ports of other software of the machine are refused |
| `--name NAME` | one more name or address in the certificate |
| `--cert FILE --key FILE` | a certificate of yours |
| `--node PATH` | the node program to run with |
| `--read-token` | also make a read token |
| `--monitoring FILE` | also run NEXUSWAVE-MONITORING as a service (see below) |
| `--no-backup` | install the daily backup without switching it on |
| `--apply` | do it; without it nothing is changed |
| `--rollback server`, `studio` or `monitoring` | go back to the version that ran before (with `--apply`) |
| `--public-key HEX` | the key the packages are signed with; needed on the first installation, then the one kept in `maintenance.env` is used, and another one is refused |

A second run keeps the settings and the certificate; options that write settings are reported as not applied.

## Upgrading and going back

A newer package is installed the same way; `--public-key` is not needed again. Each version is unpacked in its own folder and the `current` link is renamed over the old one, so it is never missing. If the server or the HTTPS front do not answer afterwards, the installer puts the previous version back; on a first installation it removes the link and stops the services (the unpacked files stay).

```
sudo ./deploy/install.sh --rollback server           # says what it would do
sudo ./deploy/install.sh --rollback server --apply
```

It goes to the version recorded by the last upgrade, of the installer or of the update helper, and can be run again to return. Settings, accounts and data are not touched: take a backup first (below).

## Monitoring service

With `--monitoring` the installer unpacks the package in `/opt/nexuswave/monitoring` and runs it as `nexuswave-monitoring.service`, which reads the audio chain of the server and sends it the alarms. It makes the ingest token and the read token in `server.env` if there are none, and gives the service those two only, in `/opt/nexuswave/etc/monitoring.env` (root only, written again from `server.env` on every run). The events are kept in `/var/lib/nexuswave/monitoring`. A later run without `--monitoring` leaves the service as it is. Telemetry that nodes publish to a broker is not fed to it. It is not updated from Studio: run the installer with the newer package.

```
sudo ./deploy/install.sh --apply --server nexuswave-server-X.Y.Z.tgz --monitoring nexuswave-monitoring-X.Y.Z.tgz
```

## Backup and restore of the machine

A timer of systemd (`nexuswave-backup.timer`, once a day, switched on by the first installation) writes `/opt/nexuswave/etc` and `/var/lib/nexuswave` to `/var/backups/nexuswave`, and the newest 14 are kept. The archives hold tokens, password digests and the key of the certificate, are **not encrypted** and are readable by root only. They stay on the same machine: copy them elsewhere to survive a failed disk. The folder and the number to keep are in `/opt/nexuswave/etc/backup.env`.

```
sudo /opt/nexuswave/tools/backup.sh                       # one now
sudo /opt/nexuswave/tools/backup.sh list
sudo /opt/nexuswave/tools/backup.sh verify FILE
sudo /opt/nexuswave/tools/backup.sh restore FILE          # says what it would do
sudo /opt/nexuswave/tools/backup.sh restore FILE --apply
```

A restore checks the whole archive first, stops the services, renames the folders that are there to `NAME.before-restore-TIME` (nothing is deleted; remove them by hand when no longer wanted), puts the copy in place and starts the services again. If the server does not answer, what was there is put back. To restore on a new machine, install first. `systemctl disable --now nexuswave-backup.timer` switches the daily backup off, and it stays off.

## Firewall and updates of the system

Both are **off** until asked for, and the installer never touches them. Without `--apply` only the plan is printed.

```
sudo /opt/nexuswave/tools/system.sh status
sudo /opt/nexuswave/tools/system.sh firewall on --allow-from 192.168.1.0/24 --apply
sudo /opt/nexuswave/tools/system.sh firewall off --apply
sudo /opt/nexuswave/tools/system.sh updates on --apply     # needs: apt install unattended-upgrades
sudo /opt/nexuswave/tools/system.sh updates off --apply
```

The firewall needs `nftables`. It lives in a table of its own and only turns away, from the HTTPS port of NEXUSWAVE, the addresses that are not listed with `--allow-from` (the machine itself always gets in). Every other port, SSH included, is left as it is, and no rule is made if SSH uses that port. It is loaded again at every start. The automatic updates are those of Debian (`unattended-upgrades`), once a day, and never restart the machine; `off` removes only what NEXUSWAVE wrote, and `status` says if the machine has them on by its own settings.

The service, the backup, the restore, the firewall and the updates are tried by the `System settings rehearsal` workflow on an arm64 runner, in a Debian trixie container, seen from a second one; **not on the board**.

## What ends up where

| Path | Content |
|---|---|
| `/opt/nexuswave/server`, `/opt/nexuswave/studio` | the versions and the `current` link |
| `/opt/nexuswave/web`, `/opt/nexuswave/maintenance` | the HTTPS front and the update helper |
| `/opt/nexuswave/etc` | `server.env`, `web.env`, `maintenance.env`, `tls/` |
| `/var/lib/nexuswave` | nodes, accounts and the audit log ([ACCOUNTS.md](ACCOUNTS.md)) |
| `/opt/nexuswave/monitoring`, `/opt/nexuswave/tools` | the monitoring service; `backup.sh` and `system.sh` |
| `/var/backups/nexuswave` | the backups (root only) |

| Service | Runs as | Listens on |
|---|---|---|
| `nexuswave-server` | the system user `nexuswave` | `127.0.0.1:18190` |
| `nexuswave-web` | a temporary user of systemd | TCP 18543, HTTPS only |
| `nexuswave-maintenance` | root | a local socket |
| `nexuswave-monitoring` | the system user `nexuswave` | nothing: it only calls the server |

Port 80 and 443 are not used, the installer makes no firewall rule and no configuration of other software is touched.

## Certificate, sign in and tokens

The certificate is self-signed for this machine (825 days); the installer prints its SHA-256 fingerprint, to compare with what the browser shows before accepting it. Reading needs a signed in account (`NEXUSWAVE_REQUIRE_LOGIN=1`). The administrator token is made on the machine at installation and never printed: `sudo grep ADMIN_TOKEN /opt/nexuswave/etc/server.env`; with it, create the first account in Studio ([ACCOUNTS.md](ACCOUNTS.md)). A program that cannot sign in needs a read token: `--read-token`, or `NEXUSWAVE_READ_TOKEN` in `server.env`; whoever has it reads without an account. Programs on the same machine use `http://127.0.0.1:18190`; others use `https://<machine>:18543` and must trust the certificate.

No `Strict-Transport-Security` header is sent: it would apply to every port of the host name, and other programs of the machine may answer in plain HTTP.

The HTTPS front tells the server the address of each client (`NEXUSWAVE_TRUSTED_PROXY`), so failed attempts are counted and audited per client.

## MQTT broker

The installer does not install or configure a broker. A first installation writes the MQTT settings to `server.env`, empty. To connect, fill them in ([ENVIRONMENT.md](ENVIRONMENT.md)) and restart `nexuswave-server`. Keep the password and the authority in files the service can read, outside `/home` and `/root`:

```
sudo install -m 0640 -g nexuswave /dev/null /opt/nexuswave/etc/mqtt.password   # then write the password, one line
sudo install -m 0640 -g nexuswave ca.crt /opt/nexuswave/etc/mqtt-ca.crt
```

```
NEXUSWAVE_MQTT_URL=mqtts://broker.example:8883
NEXUSWAVE_MQTT_USERNAME=nexuswave-server
NEXUSWAVE_MQTT_PASSWORD_FILE=/opt/nexuswave/etc/mqtt.password
NEXUSWAVE_MQTT_CA_FILE=/opt/nexuswave/etc/mqtt-ca.crt
```

On the broker, turn anonymous access off and give each account only its topics. An example access list of Mosquitto, where each node signs in with its node id (on NEXUSWAVE-NODE-RDS, `mqtt user <node_id>`). NEXUSWAVE-TEST runs it with a real broker: the server links with its account and a node cannot publish in the name of another; orders have not been tried through it.

```
user nexuswave-server
topic read nexuswave/#
topic write nexuswave/+/node/command/#

pattern readwrite nexuswave/%u/#
```

A server whose settings hold an `mqtt://` address of another computer without `NEXUSWAVE_MQTT_ALLOW_PLAINTEXT=1` does not start, so an upgrade of such a machine is undone: change the address to `mqtts://`, or set the switch, first.

## Removing it

```
sudo /opt/nexuswave/tools/system.sh firewall off --apply
sudo /opt/nexuswave/tools/system.sh updates off --apply
sudo systemctl disable --now nexuswave-backup.timer nexuswave-web nexuswave-maintenance nexuswave-server
sudo systemctl disable --now nexuswave-monitoring            # if it was installed
sudo python3 deploy/update.py --no-screen-http --apply      # if the screen service was installed
sudo rm /etc/systemd/system/nexuswave-{web,maintenance,server}.service /etc/systemd/system/nexuswave-backup.{service,timer}
sudo rm -f /etc/systemd/system/nexuswave-monitoring.service
sudo systemctl daemon-reload
```

`/opt/nexuswave`, `/var/lib/nexuswave` and `/var/backups/nexuswave` keep the programs, settings and data.

## Packaging and signing a release

1. Run the `Package build (manual)` workflow on main, in NEXUSWAVE-SERVER and in NEXUSWAVE-STUDIO.
2. On the computer that holds the private key (outside every repository), for each of the two:

```
node tools/release_sign.mjs --component server --run RUN_ID --key FILE --out dist/release-X.Y.Z
node tools/release_sign.mjs --component studio --run RUN_ID --key FILE --out ../NEXUSWAVE-STUDIO/dist/release-X.Y.Z
```

It downloads the build, checks its attestation and hashes, and signs the package and, for the server, the archive of the installer.
3. Attach every file it lists, the `.sig.json` among them, to the GitHub release. Without that file a release cannot be installed from Studio.

The public key for `--public-key`: `node tools/sign_package.mjs --key FILE --public`.
