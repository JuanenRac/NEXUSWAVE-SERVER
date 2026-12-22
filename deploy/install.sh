#!/usr/bin/env bash
# NEXUSWAVE - first installation on a Linux machine with systemd, from the packages of a release.
# Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
#
#   sudo ./deploy/install.sh --server nexuswave-server-X.Y.Z.tgz [--studio nexuswave-studio-X.Y.Z.tgz]
#   ./deploy/install.sh --plan --server ...      prints what would be done and changes nothing
#
# Check the packages first (sha256sum -c SHA256SUMS): this script installs what it is given.
set -euo pipefail

prefix=/opt/nexuswave
plan=0
server=""
studio=""
while [ $# -gt 0 ]; do
  case "$1" in
    --plan) plan=1 ;;
    --server) server="${2:-}"; shift ;;
    --studio) studio="${2:-}"; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

version_of() {
  local name
  name="$(basename "$2")"
  [[ "$name" =~ ^nexuswave-$1-([0-9]+\.[0-9]+\.[0-9]+)\.tgz$ ]] || { echo "the $1 package is named nexuswave-$1-X.Y.Z.tgz" >&2; exit 2; }
  echo "${BASH_REMATCH[1]}"
}

[ -n "$server" ] || { echo "--server is needed" >&2; exit 2; }
server_version="$(version_of server "$server")"
studio_version=""
if [ -n "$studio" ]; then studio_version="$(version_of studio "$studio")"; fi

run() {
  if [ "$plan" = 1 ]; then echo "+ $*"; else "$@"; fi
}

if [ "$plan" = 0 ]; then
  [ "$(id -u)" = 0 ] || { echo "run it as root" >&2; exit 1; }
  command -v node >/dev/null || { echo "Node.js 22 or later is needed in /usr/bin/node" >&2; exit 1; }
  [ -f "$server" ] || { echo "no file $server" >&2; exit 1; }
  if [ -n "$studio" ]; then [ -f "$studio" ] || { echo "no file $studio" >&2; exit 1; }; fi
fi
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ "$plan" = 1 ] || ! id nexuswave >/dev/null 2>&1; then
  run useradd --system --user-group --no-create-home --shell /usr/sbin/nologin nexuswave
fi

install_release() { # component package version
  local folder="$prefix/$1/releases/$3"
  run install -d -m 0755 "$folder"
  run tar -xzf "$2" -C "$folder" --no-same-owner
  run ln -sfn "$folder" "$prefix/$1/current"
}

install_release server "$server" "$server_version"
run npm ci --omit=dev --ignore-scripts --no-audit --no-fund --prefix "$prefix/server/releases/$server_version"
if [ -n "$studio" ]; then install_release studio "$studio" "$studio_version"; fi

run install -d -m 0750 -g nexuswave "$prefix/etc"
run install -d -m 0755 "$prefix/maintenance"
run install -d -m 0700 "$prefix/maintenance/state"
# A package from before the helper existed has none: the server runs and updating stays unavailable.
helper="$prefix/server/releases/$server_version/dist/maintenance.mjs"

# The settings are written once; a second run keeps them. Updating starts switched off.
if [ "$plan" = 1 ] || [ ! -e "$prefix/etc/server.env" ]; then
  run install -m 0640 -g nexuswave /dev/null "$prefix/etc/server.env"
  if [ "$plan" = 0 ]; then
    printf '%s\n' NEXUSWAVE_HOST=127.0.0.1 NEXUSWAVE_PORT=18090 NEXUSWAVE_ADMIN_TOKEN= NEXUSWAVE_UPDATE= >"$prefix/etc/server.env"
  fi
fi
if [ "$plan" = 1 ] || [ ! -e "$prefix/etc/maintenance.env" ]; then
  run install -m 0600 /dev/null "$prefix/etc/maintenance.env"
  if [ "$plan" = 0 ]; then
    printf '%s\n' NEXUSWAVE_PORT=18090 NEXUSWAVE_MAINT_GITHUB= NEXUSWAVE_MAINT_PACKAGE= NEXUSWAVE_UPDATE_PUBLIC_KEY= >"$prefix/etc/maintenance.env"
  fi
fi

run install -m 0644 "$here/nexuswave-server.service" /etc/systemd/system/nexuswave-server.service
run install -m 0644 "$here/nexuswave-maintenance.service" /etc/systemd/system/nexuswave-maintenance.service
run systemctl daemon-reload
run systemctl enable --now nexuswave-server.service
if [ "$plan" = 1 ] || [ -f "$helper" ]; then
  run install -m 0644 "$helper" "$prefix/maintenance/maintenance.mjs"
  run systemctl enable --now nexuswave-maintenance.service
else
  echo "this server package carries no maintenance helper: updating is not available until a newer one is installed"
fi
echo "done; settings in $prefix/etc"
