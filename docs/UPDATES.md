# Updates

The server and Studio can be updated from the Studio console, from the GitHub releases of their repositories or from a file. Both ways are **off** until they are switched on. It has not been run on a real machine: the tests use temporary folders, throwaway keys and a made-up release.

## Who does what

* **NEXUSWAVE-SERVER** checks the administrator token and passes the request on. It cannot write over itself.
* **The maintenance helper** (`dist/maintenance.mjs`, a service that runs as root) verifies and installs. It listens on a local socket that only root and the group of the server can open, never on the network.

## What is checked before anything is installed

The size limit; the SHA-256 in the signature file; the Ed25519 signature of `nexuswave-pkg/1|<component>|<version>|<sha256>` with the public key set on the machine; only plain files with expected names inside the package (no links, no names that leave the folder); for the server, the version in its `package.json`; and a version newer than the one running. Without a key on the machine every package is refused, and there is no setting that lets an unsigned one in.

Installing is a second step: check or upload gives a plan, and applying it asks for the name of the component again. One installation at a time, at most one every five minutes. The new version goes beside the old one and a link is moved; if the server is not well after the restart, the link is moved back. A run cut by a power loss is undone when the helper starts. The previous version is kept for going back by hand.

When the dependencies of the server changed, installing runs `npm ci`, which needs the npm registry.

## First installation

On a Linux machine with systemd and Node.js 22 or later in `/usr/bin/node`, with the packages of a release checked against their `SHA256SUMS`:

```
./deploy/install.sh --plan --server nexuswave-server-X.Y.Z.tgz --studio nexuswave-studio-X.Y.Z.tgz
sudo ./deploy/install.sh --server nexuswave-server-X.Y.Z.tgz --studio nexuswave-studio-X.Y.Z.tgz
```

The first line only says what would be done. Serving Studio is left to you: point nginx at `/opt/nexuswave/studio/current/dist`, with the file of NEXUSWAVE-STUDIO (`nginx/default.conf.template`) as the model.

## Signing a release

On your computer, with a key that is never copied into a repository:

```
node tools/sign_package.mjs --new-key /path/outside/nexuswave-release.pem
node tools/sign_package.mjs --key /path/outside/nexuswave-release.pem nexuswave-server-X.Y.Z.tgz
```

The first line is run once and prints the public key for the machine. The second writes `nexuswave-server-X.Y.Z.tgz.sig.json`; attach it to the GitHub release beside the package, or upload both files in Studio. A release without that file is not installed.

## Switching it on

In `/opt/nexuswave/etc/server.env`:

```
NEXUSWAVE_ADMIN_TOKEN=<24 characters or more, different from the other tokens>
NEXUSWAVE_UPDATE=1
```

In `/opt/nexuswave/etc/maintenance.env`:

```
NEXUSWAVE_UPDATE_PUBLIC_KEY=<64 hexadecimal digits>
NEXUSWAVE_MAINT_GITHUB=1
NEXUSWAVE_MAINT_PACKAGE=1
```

Then `sudo systemctl restart nexuswave-maintenance nexuswave-server`. The token travels in clear over HTTP: use Studio from the machine itself or behind HTTPS.

| Setting of the helper | Default | Meaning |
|---|---|---|
| `NEXUSWAVE_MAINT_GITHUB` | off | `1` lets it download releases |
| `NEXUSWAVE_MAINT_PACKAGE` | off | `1` lets it take an uploaded file |
| `NEXUSWAVE_UPDATE_PUBLIC_KEY` | empty | the key packages must be signed with |
| `NEXUSWAVE_MAINT_REPO_OWNER` | `JuanenRac` | the GitHub account of the releases |
| `NEXUSWAVE_MAINT_ROOT` | `/opt/nexuswave` | where the programs are installed |
| `NEXUSWAVE_MAINT_SOCKET` | `/run/nexuswave-maintenance/helper.sock` | the local socket (the server reads it too) |
| `NEXUSWAVE_MAINT_HEALTH_URL` | `http://127.0.0.1:<NEXUSWAVE_PORT>/healthz` | change it when the server listens on another address |

## Trying it without a machine

`NEXUSWAVE_UPDATE_SIMULATE=1` with an administrator token: the same engine works over a temporary folder with a made-up release, and Studio says the values are simulated. Nothing real is touched.

## Not there yet

The helper does not update itself (install it again with the script). The administrator is whoever has the token or an account with the administrator role; a technician account may look and check but not install ([ACCOUNTS.md](ACCOUNTS.md)).
