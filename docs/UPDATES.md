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

See [DEPLOY.md](DEPLOY.md).

## Signing a release

On your computer, with a key that is never copied into a repository:

```
node tools/sign_package.mjs --new-key /path/outside/nexuswave-release.pem
node tools/sign_package.mjs --key /path/outside/nexuswave-release.pem nexuswave-server-X.Y.Z.tgz
```

The first line is run once and prints the public key for the machine. The second writes `nexuswave-server-X.Y.Z.tgz.sig.json` (for a release, [DEPLOY.md](DEPLOY.md) has the step that does it); attach it to the GitHub release beside the package, or upload both files in Studio. A release without that file is not installed.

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

Then `sudo systemctl restart nexuswave-maintenance nexuswave-server`. The token travels in clear over HTTP: use Studio from the machine itself or over the HTTPS front of the installer.

| Setting of the helper | Default | Meaning |
|---|---|---|
| `NEXUSWAVE_MAINT_GITHUB` | off | `1` lets it download releases |
| `NEXUSWAVE_MAINT_PACKAGE` | off | `1` lets it take an uploaded file |
| `NEXUSWAVE_UPDATE_PUBLIC_KEY` | empty | the key packages must be signed with |
| `NEXUSWAVE_MAINT_SELF_UPDATE` | off | `1` lets it take its own new version after a server job, see below |
| `NEXUSWAVE_MAINT_SYSTEM` | off | `1` lets it list and upgrade the packages of Debian, see below |
| `NEXUSWAVE_MAINT_REPO_OWNER` | `JuanenRac` | the GitHub account of the releases |
| `NEXUSWAVE_MAINT_ROOT` | `/opt/nexuswave` | where the programs are installed |
| `NEXUSWAVE_MAINT_SOCKET` | `/run/nexuswave-maintenance/helper.sock` | the local socket (the server reads it too) |
| `NEXUSWAVE_MAINT_HEALTH_URL` | `http://127.0.0.1:<NEXUSWAVE_PORT>/healthz` | change it when the server listens on another address |

## Packages of the operating system

With `NEXUSWAVE_MAINT_SYSTEM=1` in `maintenance.env` (and updating switched on in the server) the Debian packages of the machine can be seen and upgraded. A check (`apt-get update` and a dry run) lists what would change and gives the list a digest; an upgrade carries that digest and `confirm: "system"`, makes the list again and installs only when it is the same (`apt-get upgrade --with-new-pkgs`). No package is removed, a new release of the distribution is refused, the machine is never restarted (`reboot_required` says when it should be) and settings files changed by a person are kept. Each call of apt runs as a transient unit of its own (`systemd-run`), since the helper may not write to the system. A service that apt upgrades may be restarted by its own package. In the simulator one made-up package waits. Tried with a stand-in for apt only, not on a board.

## Trying it without a machine

`NEXUSWAVE_UPDATE_SIMULATE=1` with an administrator token: the same engine works over a temporary folder with a made-up release, and Studio says the values are simulated. Nothing real is touched.

## Not there yet

The helper does not update itself (install it again with the script). The administrator is whoever has the token or an account with the administrator role; a technician account may look and check but not install ([ACCOUNTS.md](ACCOUNTS.md)).

## The helper updates itself

The helper is a file of its own (`/opt/nexuswave/maintenance/maintenance.mjs`), so installing a server package does not change the helper that runs; the installer does. With `NEXUSWAVE_MAINT_SELF_UPDATE=1`, after an update or a way back of the server ends well, the helper takes the `dist/maintenance.mjs` of the version that now runs, only when that file says it can be tried and starts when tried. The one before is kept as `maintenance.mjs.previous`, and the service starts the new one 30 seconds later. An older helper that cannot be tried is left out, so a way back keeps the newer helper. A change of the unit file still needs the installer. Tried with temporary folders, not on a board.
