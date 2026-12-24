#!/usr/bin/env bash
# NEXUSWAVE-SERVER - tests/system/run.sh. Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
# Monitoring service and its web page, scheduled backup with restore, firewall and automatic updates, on arm64 Debian trixie with systemd in a
# container, seen from a second one. It is not the board.
# Usage: run.sh <new work folder>. Needs git, node, npm, python3 and docker.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mkdir -p "$1" && cd "$1" && pwd)"
owner="${GITHUB_REPOSITORY_OWNER:-JuanenRac}"
branch="${BRANCH:-main}"
server=172.31.251.10
client=172.31.251.20
step() { printf '\n=== %s\n' "$*"; }
die() { echo "FAILED: $*" >&2; exit 1; }
on() { docker exec cm "$@"; }
part() { on bash /work/tests/system/inside.sh "$1"; }
system() { on /opt/nexuswave/tools/system.sh "$@"; }

for name in MONITORING TOOLS; do
  url="https://github.com/$owner/NEXUSWAVE-$name"
  ref=main
  if git ls-remote --exit-code --heads "$url" "refs/heads/$branch" >/dev/null; then ref="$branch"; fi
  git clone --quiet --depth 1 --branch "$ref" "$url" "$work/$name"
  echo "NEXUSWAVE-$name $ref $(git -C "$work/$name" rev-parse --short HEAD)"
done

mkdir -p "$work/packages/current" "$work/packages/next" "$work/packages/broken"
(cd "$repo" && npm ci --ignore-scripts --no-audit --no-fund && npm run build)
version="$(node -p "require('$repo/package.json').version")"
tar -C "$repo" -czf "$work/packages/current/nexuswave-server-$version.tgz" dist package.json package-lock.json LICENSE
cp "$work/packages/current/"*.tgz "$work/packages/next/"
cp "$work/packages/current/"*.tgz "$work/packages/broken/"
python3 "$work/MONITORING/tools/make_package.py" "$work/packages/current"
# A newer monitoring, and a newer one that stops at once.
raise() { python3 -c 'import json, sys
path = sys.argv[1]
data = json.load(open(path, encoding="utf-8"))
major, minor, patch = data["version"].split(".")
data["version"] = f"{major}.{minor}.{int(patch) + 1}"
json.dump(data, open(path, "w", encoding="utf-8"))' "$work/MONITORING/nexuswave.project.json"; }
raise
python3 "$work/MONITORING/tools/make_package.py" "$work/packages/next"
raise
echo 'raise SystemExit(1)' >"$work/MONITORING/src/nexuswave_monitoring/__main__.py"
python3 "$work/MONITORING/tools/make_package.py" "$work/packages/broken"
cp "$repo/tools/sign_package.mjs" "$work/packages/"

docker build --tag nexuswave-standin "$repo/tests/upgrade"
docker build --tag nexuswave-system "$repo/tests/system"
docker network create --subnet 172.31.251.0/24 lab >/dev/null
docker run --detach --name cm --hostname cm5 --network lab --ip "$server" --privileged --cgroupns=host \
  --volume /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock \
  --volume "$repo:/work:ro" --volume "$work/packages:/packages:ro" --volume "$work/TOOLS:/tools-repo:ro" nexuswave-system >/dev/null
docker run --detach --name client --network lab --ip "$client" nexuswave-system sleep infinity >/dev/null

# What the second machine gets: the HTTPS port of NEXUSWAVE, the greeting of SSH and a port of other software.
studio() { docker exec client curl -ks --max-time 5 -o /dev/null "https://$server:18543/healthz"; }
ssh_greets() { [ "$(docker exec client timeout 5 bash -c "exec 3<>/dev/tcp/$server/22; head -c 4 <&3")" = SSH- ]; }
other() { docker exec client curl -s --max-time 5 -o /dev/null "http://$server:9999/"; }
open_to_all() {
  studio || die "Studio does not answer the second machine ($1)"
  ssh_greets || die "SSH does not answer the second machine ($1)"
  other || die "other software does not answer the second machine ($1)"
}
closed_studio() {
  if studio; then die "Studio answers the second machine ($1)"; fi
  ssh_greets || die "SSH was cut ($1)"
  other || die "other software was cut ($1)"
}

part install
part monitoring
part web
part backup
part versions
part updates

step "firewall: off until asked for, never SSH"
on systemd-run --unit=neighbour python3 -m http.server 9999
sleep 2
open_to_all "as installed"
system firewall on --allow-from 192.0.2.0/24
open_to_all "after a plan"
if on env SSH_CONNECTION="$client 50000 $server 18543" /opt/nexuswave/tools/system.sh firewall on --allow-from 192.0.2.0/24 --apply; then
  die "a rule was made for the port SSH comes in by"
fi
if system firewall on --apply; then die "rules without saying who may come in"; fi
if system firewall on --allow-from 'any; drop' --apply; then die "a made up address was taken"; fi
open_to_all "after refused commands"
system firewall on --allow-from 192.0.2.0/24 --apply
closed_studio "not the allowed network"
system firewall on --allow-from 172.31.251.0/24 --apply
open_to_all "the allowed network"
system firewall on --allow-from 192.0.2.0/24 --apply

step "a restart of the machine keeps the firewall, the services and SSH"
docker restart cm >/dev/null
for _ in $(seq 1 60); do
  case "$(on systemctl is-system-running 2>/dev/null || true)" in running | degraded) break ;; esac
  sleep 1
done
for unit in nexuswave-server nexuswave-web nexuswave-monitoring nexuswave-firewall ssh; do
  for _ in $(seq 1 60); do on systemctl is-active --quiet "$unit" && break; sleep 1; done
  on systemctl is-active --quiet "$unit" || die "$unit is not active after the restart"
done
on systemd-run --unit=neighbour python3 -m http.server 9999
sleep 2
closed_studio "after a restart"
system firewall off --apply
open_to_all "firewall off"
on bash -c '! nft list ruleset | grep -q nexuswave' || die "rules left"
echo "REHEARSAL=PASS (monitoring service, backup and restore, firewall, updates)"
