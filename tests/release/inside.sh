#!/usr/bin/env bash
# NEXUSWAVE-SERVER - tests/release/inside.sh. Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
# Runs as root in the stand-in of the compute module with the published releases: "inside.sh clean" or "inside.sh upgrade".
set -euo pipefail
url=https://localhost:18543
ca=/opt/nexuswave/etc/tls/server.crt
password="rehearsal-$(cat /etc/machine-id)"
update="python3 /work/deploy/update.py"

step() { printf '\n=== %s\n' "$*"; }
die() { echo "FAILED: $*" >&2; exit 1; }
is() { [ "$1" = "$2" ] || die "$3: got '$1', expected '$2'"; }
running() { basename "$(readlink /opt/nexuswave/server/current)"; }
call() { curl -fsS --retry 30 --retry-delay 1 --retry-connrefused --cacert "$ca" "$@"; }
sign_in() { call -H 'content-type: application/json' -d "{\"name\":\"rehearsal\",\"password\":\"$password\"}" "$url/api/v1/login" | jq -er .token > /dev/null; }
first_account() {
  call -H "authorization: Bearer $(sed -n 's/^NEXUSWAVE_ADMIN_TOKEN=//p' /opt/nexuswave/etc/server.env)" -H 'content-type: application/json' \
    -d "{\"name\":\"rehearsal\",\"role\":\"admin\",\"password\":\"$password\"}" "$url/api/v1/users" > /dev/null
}
kept() { sha256sum /opt/nexuswave/etc/server.env /opt/nexuswave/etc/web.env "$ca" /opt/nexuswave/etc/tls/server.key; }

for _ in $(seq 1 60); do
  case "$(systemctl is-system-running 2>/dev/null || true)" in running | degraded) break ;; esac
  sleep 1
done

if [ "${1:-}" = clean ]; then
  step "the plan changes nothing"
  $update --lan
  [ ! -e /opt/nexuswave ] || die "a plan wrote something"

  step "one command installs the latest releases"
  $update --lan --apply
  $update --check
  first_account
  sign_in
  kept > /root/kept

  step "the same command again keeps everything"
  $update --lan --apply
  sign_in
  [ "$(kept)" = "$(cat /root/kept)" ] || die "a second run changed settings or certificates"

  step "no version to go back to yet: said, nothing changed"
  if $update --rollback --apply; then die "a way back without a previous version"; fi
  $update --check
  /usr/bin/node -v | grep -q '^v20\.' || die "the Node.js of the system changed"

  step "plain HTTP for the screen: off until asked for"
  screen=http://127.0.0.1:18544
  code() { curl -s -o /dev/null -w '%{http_code}' "$@" || true; }
  is "$(code $screen/healthz)" 000 "the screen port before asking"
  $update --screen-http
  is "$(code $screen/healthz)" 000 "the screen port after a plan"
  $update --screen-http --apply | tee /root/screen.log
  token="$(sed -n 's/^NEXUSWAVE_READ_TOKEN=//p' /opt/nexuswave/etc/server.env)"
  [ -n "$token" ] || die "no read token was made"
  if grep -qF "$token" /root/screen.log; then die "the read token was printed"; fi
  bearer="authorization: Bearer $token"
  for path in info chain nodes alarms; do is "$(code -H "$bearer" $screen/api/v1/$path)" 200 "screen reads $path"; done
  is "$(code $screen/api/v1/chain)" 401 "reading without the token"
  for path in /api/v1/users /api/v1/audit /api/v1/backup / /api/v1/chain/../users; do
    is "$(code --path-as-is -H "$bearer" "$screen$path")" 404 "route not used by the screen: $path"
  done
  is "$(code -H "$bearer" -H 'origin: http://example.net' $screen/api/v1/chain)" 403 "a web page"
  session="$(curl -fsS -H 'content-type: application/json' -d "{\"name\":\"rehearsal\",\"password\":\"$password\"}" $screen/api/v1/login | jq -er .token)"
  is "$(code -H "authorization: Bearer $session" $screen/api/v1/commands)" 200 "orders of a signed in person"
  # An address that is not of a local network, put on the loopback interface for this check only.
  ip addr add 203.0.113.5/32 dev lo
  is "$(code --interface 203.0.113.5 -H "$bearer" http://203.0.113.5:18544/api/v1/chain)" 403 "an address outside the local network"
  ip addr del 203.0.113.5/32 dev lo
  $update --lan --apply
  is "$(code -H "$bearer" $screen/api/v1/chain)" 200 "the screen service stays across an update"
  $update --no-screen-http --apply
  is "$(code $screen/healthz)" 000 "the screen port after turning it off"
  sign_in
  echo "REHEARSAL=PASS (clean installation of the published releases, plain HTTP for the screen)"
  exit 0
fi

step "an older installation, made with the installer of its time"
apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq npm > /dev/null
base=https://nodejs.org/dist/latest-v22.x
file="$(curl -fsS "$base/SHASUMS256.txt" | grep -o 'node-v22\.[0-9.]*-linux-arm64\.tar\.xz')"
mkdir -p /opt/node22
curl -fsSL "$base/$file" | tar -xJ -C /opt/node22 --strip-components=1 --no-same-owner
node=/opt/node22/bin/node
mkdir /root/older
cp /older/packages/*.tgz /root/older/
public="$("$node" /older/sign_package.mjs --new-key /root/key.pem | cut -d = -f 2)"
for package in /root/older/*.tgz; do "$node" /older/sign_package.mjs --key /root/key.pem "$package" > /dev/null; done
rm /root/key.pem
bash /older/installer/deploy/install.sh --apply --lan --node "$node" --public-key "$public" \
  --server "$(echo /root/older/nexuswave-server-*.tgz)" --studio "$(echo /root/older/nexuswave-studio-*.tgz)"
old="$(running)"
# A machine in use was installed with the key of the releases; this one was made with a key of the run.
sed -i '/^NEXUSWAVE_UPDATE_PUBLIC_KEY=/d' /opt/nexuswave/etc/maintenance.env
first_account
sign_in
kept > /root/kept
cp /opt/nexuswave/etc/server.env /root/server.env.older

step "one command updates it to the latest releases"
$update --apply
new="$(running)"
[ "$new" != "$old" ] || die "the version did not change from $old"
sign_in
# The update may bring a part the older installation did not have, and with it its tokens: what was set stays.
while IFS= read -r line; do
  case "$line" in *=) ;; *) grep -qxF -- "$line" /opt/nexuswave/etc/server.env || die "a setting of server.env changed" ;; esac
done < /root/server.env.older
[ "$(kept | grep -v server.env)" = "$(grep -v server.env /root/kept)" ] || die "settings or the certificate changed"
kept > /root/kept

step "back to the version before, and forward again"
$update --rollback --apply
is "$(running)" "$old" "version after the way back"
sign_in
$update --apply
is "$(running)" "$new" "version after updating again"
sign_in
[ "$(kept)" = "$(cat /root/kept)" ] || die "settings or the certificate changed"
echo "REHEARSAL=PASS (update $old -> $new, way back and again)"
