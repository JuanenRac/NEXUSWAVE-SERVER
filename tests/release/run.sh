#!/usr/bin/env bash
# NEXUSWAVE-SERVER - tests/release/run.sh. Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
# Installs the latest published releases with the one command on a clean stand-in of the compute module (arm64 Debian
# trixie with systemd) and, when there is an earlier version with an installer, updates an installation of it. The older
# packages are built from their tags and signed with a key of the run, since only the latest release keeps its files.
# Usage: run.sh <new work folder>. Needs gh (GH_TOKEN), git, node, npm and docker.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mkdir -p "$1" && cd "$1" && pwd)"
owner="${GITHUB_REPOSITORY_OWNER:-JuanenRac}"

latest="$(gh release view -R "$owner/NEXUSWAVE-SERVER" --json tagName --jq .tagName)"
git clone --quiet "https://github.com/$owner/NEXUSWAVE-SERVER" "$work/server"
older=""
for tag in $(git -C "$work/server" tag --sort=-v:refname); do
  [ "$tag" != "$latest" ] && [ "$(printf '%s\n%s\n' "$tag" "$latest" | sort -V | head -n 1)" = "$tag" ] || continue
  if git -C "$work/server" cat-file -e "$tag:deploy/install.sh" 2>/dev/null; then older="$tag"; break; fi
done
echo "latest release: $latest; older version with an installer: ${older:-none}"

mkdir -p "$work/older/packages" "$work/older/installer"
cases="clean"
if [ -n "$older" ]; then
  cases="clean upgrade"
  git -C "$work/server" checkout --quiet "$older"
  cp -r "$work/server/deploy" "$work/older/installer/"
  cp "$work/server/tools/sign_package.mjs" "$work/older/"
  git clone --quiet --depth 1 --branch "$older" "https://github.com/$owner/NEXUSWAVE-STUDIO" "$work/studio"
  for part in server studio; do
    (cd "$work/$part" && npm ci --ignore-scripts --no-audit --no-fund && npm run build)
    if [ "$part" = server ]; then content=(dist package.json package-lock.json LICENSE); else content=(dist LICENSE); fi
    tar -C "$work/$part" -czf "$work/older/packages/nexuswave-$part-${older#v}.tgz" "${content[@]}"
  done
fi

docker build --tag nexuswave-release "$repo/tests/release"
for case in $cases; do
  echo "##### $case"
  docker run --detach --name cm --hostname cm5 --privileged --cgroupns=host \
    --volume /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock \
    --volume "$repo:/work:ro" --volume "$work/older:/older:ro" nexuswave-release
  docker exec --env GITHUB_TOKEN="$GH_TOKEN" cm bash /work/tests/release/inside.sh "$case"
  docker rm --force cm > /dev/null
done
