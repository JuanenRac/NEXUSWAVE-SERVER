#!/usr/bin/env bash
# NEXUSWAVE-SERVER - tests/upgrade/run.sh. Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
# Upgrade from the latest published release to this checkout, on arm64 Debian trixie with systemd in a container.
# The previous installation is made with the installer and the packages of the latest releases.
# Usage: run.sh <new work folder>. Needs gh (GH_TOKEN), git, jq, node, npm and docker.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mkdir -p "$1" && cd "$1" && pwd)"
owner="${GITHUB_REPOSITORY_OWNER:-JuanenRac}"
branch="${BRANCH:-main}"
mkdir "$work/download" "$work/packages"
mkdir "$work/packages/previous" "$work/packages/current" "$work/packages/broken"

# The published packages, checked against the checksums of their release.
for name in SERVER STUDIO; do
  tag="$(gh release view -R "$owner/NEXUSWAVE-$name" --json tagName --jq .tagName)"
  echo "previous NEXUSWAVE-$name: $tag"
  folder="$work/download/$name"
  mkdir "$folder"
  gh release download "$tag" -R "$owner/NEXUSWAVE-$name" -p '*.tgz' -p SHA256SUMS -D "$folder"
  (cd "$folder" && sha256sum -c --ignore-missing SHA256SUMS)
  cp "$folder"/nexuswave-"${name,,}"-*.tgz "$work/packages/previous/"
done
mkdir "$work/previous-installer"
tar -xzf "$work"/download/SERVER/nexuswave-deploy-*.tgz -C "$work/previous-installer"

url="https://github.com/$owner/NEXUSWAVE-STUDIO"
ref=main
if git ls-remote --exit-code --heads "$url" "refs/heads/$branch" > /dev/null; then ref="$branch"; fi
git clone --quiet --depth 1 --branch "$ref" "$url" "$work/studio"
echo "NEXUSWAVE-STUDIO $ref $(git -C "$work/studio" rev-parse --short HEAD)"
# A copy of this checkout, so that the version can be raised without touching it.
mkdir "$work/server"
(cd "$repo" && git archive HEAD) | tar -x -C "$work/server"

# A release raises the version. Until it does, main carries the published number, so the build gets the next one.
for part in server studio; do
  source="$work/$part"
  published="$(basename "$work"/packages/previous/nexuswave-"$part"-*.tgz .tgz)"
  published="${published#nexuswave-"$part"-}"
  version="$(jq -r .version "$source/package.json")"
  if [ "$(printf '%s\n%s\n' "$version" "$published" | sort -V | tail -n 1)" = "$published" ]; then
    next="${published%.*}.$((${published##*.} + 1))"
    echo "$part: main says $version, $published is published: built as $next"
    (cd "$source" && npm version "$next" --no-git-tag-version --allow-same-version > /dev/null)
    version="$next"
  fi
  (cd "$source" && npm ci --ignore-scripts --no-audit --no-fund && npm run build)
  if [ "$part" = server ]; then content=(dist package.json package-lock.json LICENSE); else content=(dist LICENSE); fi
  tar -C "$source" -czf "$work/packages/current/nexuswave-$part-$version.tgz" "${content[@]}"
done

# A newer server that stops at once, for an upgrade that has to be undone.
version="$(jq -r .version "$work/server/package.json")"
broken="${version%.*}.$((${version##*.} + 1))"
echo 'process.exit(1);' > "$work/server/dist/server.mjs"
tar -C "$work/server" -czf "$work/packages/broken/nexuswave-server-$broken.tgz" dist package.json package-lock.json LICENSE
cp "$repo/tools/sign_package.mjs" "$work/packages/"

docker build --tag nexuswave-standin "$repo/tests/upgrade"
docker run --detach --name upgrade --hostname cm5 --privileged --cgroupns=host \
  --volume /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock \
  --volume "$repo:/work:ro" --volume "$work/previous-installer:/previous-installer:ro" \
  --volume "$work/packages:/packages:ro" nexuswave-standin
docker exec upgrade bash /work/tests/upgrade/inside.sh
