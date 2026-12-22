# Installing on a machine

`deploy/install.sh` puts NEXUSWAVE-SERVER and NEXUSWAVE-STUDIO on a Linux machine with systemd, also one that already runs other software. It has been tried on a throwaway x86_64 machine of GitHub Actions (the `Install check` workflow), **not on real arm64 hardware**. The `Compute module install rehearsal` workflow of SYNWAVE-OS also installs it beside SYNWAVE on an arm64 runner, in a Debian trixie container.

## What it needs

* Node.js 22 or later with its `npm`: `/usr/bin/node`, or another one given with `--node PATH` (outside `/home` and `/root`); a second run keeps it. `openssl`, `tar`.
* Access to the npm registry: the dependencies of the server are fetched at installation.
* The files of a release: `nexuswave-server-X.Y.Z.tgz`, `nexuswave-deploy-X.Y.Z.tgz` (the installer), `nexuswave-studio-X.Y.Z.tgz` and the `SHA256SUMS` of each repository.

## Steps

```
tar -xzf nexuswave-deploy-X.Y.Z.tgz
./deploy/install.sh --plan --lan --server nexuswave-server-X.Y.Z.tgz --studio nexuswave-studio-X.Y.Z.tgz
sudo ./deploy/install.sh --lan --server nexuswave-server-X.Y.Z.tgz --studio nexuswave-studio-X.Y.Z.tgz
```

`--plan` checks the machine (versions, free ports, hashes, the service user) and prints every command, setting and unit; it changes nothing. Both repositories write a file called `SHA256SUMS`: keep each package in the folder with its own, or join the lines of both in one file.

| Option | Meaning |
|---|---|
| `--lan` | HTTPS answers the network. Without it, only the machine itself |
| `--https-port`, `--api-port` | 18543 and 18190; ports of other software of the machine are refused |
| `--name NAME` | one more name or address in the certificate |
| `--cert FILE --key FILE` | a certificate of yours |
| `--node PATH` | the node program to run with |
| `--read-token` | also make a read token |
| `--public-key HEX` | the key update packages must be signed with |

A second run keeps the settings and the certificate; options that write settings are reported as not applied.

## What ends up where

| Path | Content |
|---|---|
| `/opt/nexuswave/server`, `/opt/nexuswave/studio` | the versions and the `current` link |
| `/opt/nexuswave/web`, `/opt/nexuswave/maintenance` | the HTTPS front and the update helper |
| `/opt/nexuswave/etc` | `server.env`, `web.env`, `maintenance.env`, `tls/` |
| `/var/lib/nexuswave` | nodes, accounts and the audit log ([ACCOUNTS.md](ACCOUNTS.md)) |

| Service | Runs as | Listens on |
|---|---|---|
| `nexuswave-server` | the system user `nexuswave` | `127.0.0.1:18190` |
| `nexuswave-web` | a temporary user of systemd | TCP 18543, HTTPS only |
| `nexuswave-maintenance` | root | a local socket |

Port 80 and 443 are not used, no firewall rule is made and no configuration of other software is touched.

## Certificate, sign in and tokens

The certificate is self-signed for this machine (825 days); the installer prints its SHA-256 fingerprint, to compare with what the browser shows before accepting it. Reading needs a signed in account (`NEXUSWAVE_REQUIRE_LOGIN=1`). The administrator token is made on the machine at installation and never printed: `sudo grep ADMIN_TOKEN /opt/nexuswave/etc/server.env`; with it, create the first account in Studio ([ACCOUNTS.md](ACCOUNTS.md)). A program that cannot sign in needs a read token: `--read-token`, or `NEXUSWAVE_READ_TOKEN` in `server.env`; whoever has it reads without an account. Programs on the same machine use `http://127.0.0.1:18190`; others use `https://<machine>:18543` and must trust the certificate.

No `Strict-Transport-Security` header is sent: it would apply to every port of the host name, and other programs of the machine may answer in plain HTTP.

The HTTPS front tells the server the address of each client (`NEXUSWAVE_TRUSTED_PROXY`), so failed attempts are counted and audited per client.

## Removing it

```
sudo systemctl disable --now nexuswave-web nexuswave-maintenance nexuswave-server
sudo rm /etc/systemd/system/nexuswave-{web,maintenance,server}.service
sudo systemctl daemon-reload
```

`/opt/nexuswave` and `/var/lib/nexuswave` keep the programs, settings and data.

## Packaging and signing a release

1. Run the `Package build (manual)` workflow on main, in NEXUSWAVE-SERVER and in NEXUSWAVE-STUDIO.
2. On the computer that holds the private key (outside every repository), for each of the two:

```
node tools/release_sign.mjs --component server --run RUN_ID --key FILE --out dist/release-X.Y.Z
node tools/release_sign.mjs --component studio --run RUN_ID --key FILE --out ../NEXUSWAVE-STUDIO/dist/release-X.Y.Z
```

It downloads the build, checks its attestation and hashes, and signs the package.
3. Attach every file it lists, the `.sig.json` among them, to the GitHub release. Without that file a release cannot be installed from Studio.

The public key for `--public-key`: `node tools/sign_package.mjs --key FILE --public`.
