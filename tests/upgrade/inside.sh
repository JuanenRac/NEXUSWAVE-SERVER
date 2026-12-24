#!/usr/bin/env bash
# NEXUSWAVE-SERVER - tests/upgrade/inside.sh. Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
# Runs as root in the stand-in of the compute module: previous release with data, copy, upgrade, way back, restore and
# upgrade again. Every key, password and certificate is made here for this run.
set -euo pipefail
node=/opt/node22/bin/node
url=https://localhost:18543
ca=/opt/nexuswave/etc/tls/server.crt
password="rehearsal-$(cat /etc/machine-id)"

step() { printf '\n=== %s\n' "$*"; }
die() { echo "FAILED: $*" >&2; exit 1; }
is() { [ "$1" = "$2" ] || die "$3: got '$1', expected '$2'"; }

for _ in $(seq 1 60); do
  case "$(systemctl is-system-running 2>/dev/null || true)" in running | degraded) break ;; esac
  sleep 1
done

step "packages signed with a key of this run"
public="$("$node" /packages/sign_package.mjs --new-key /root/key.pem | cut -d = -f 2)"
for kind in previous current broken; do
  mkdir "/root/$kind"
  cp /packages/"$kind"/*.tgz "/root/$kind/"
  for package in /root/"$kind"/*.tgz; do "$node" /packages/sign_package.mjs --key /root/key.pem "$package" > /dev/null; done
done
rm /root/key.pem
version_of() { local file; file="$(basename "$(echo /root/"$1"/nexuswave-server-*.tgz)" .tgz)"; echo "${file#nexuswave-server-}"; }
old="$(version_of previous)"
new="$(version_of current)"
echo "upgrade $old -> $new"

install() { # installer folder, packages, more options
  local args=(--node "$node" --public-key "$public" --server "$(echo /root/"$2"/nexuswave-server-*.tgz)")
  if compgen -G "/root/$2/nexuswave-studio-*.tgz" > /dev/null; then args+=(--studio "$(echo /root/"$2"/nexuswave-studio-*.tgz)"); fi
  bash "$1/install.sh" --apply "${args[@]}" "${@:3}"
}
call() { curl -fsS --retry 30 --retry-delay 1 --retry-connrefused --cacert "$ca" "$@"; }
get() { call -H "authorization: Bearer $session" "$url/api/v1/$1"; }
send() { # method, path, JSON body
  call -X "$1" -H "authorization: Bearer $session" -H 'content-type: application/json' -d "$3" "$url/api/v1/$2"
}
sign_in() { # user
  session="$(call -H 'content-type: application/json' -d "{\"name\":\"$1\",\"password\":\"$password\"}" "$url/api/v1/login" | jq -er .token)"
}
accounts() { get users | jq -c '[.users[].name] | sort'; }
schedule_revision() { get automation/schedule | jq -er .revision; }
source_name() { get automation/schedule | jq -er '.sources[0].name'; }
name_source() { send PUT automation/schedule "$(get automation/schedule | jq -c --arg n "$1" '.sources[0].name = $n')" > /dev/null; }
# One line for each account made, as the audit tells it.
written() { get 'audit?limit=1000' | jq -r '.entries[] | select(.action | startswith("user add")) | .at + " " + (.target // "")'; }
lost_lines() { comm -23 <(sort "$1") <(written | sort); }
kept() { sha256sum /opt/nexuswave/etc/server.env /opt/nexuswave/etc/web.env "$ca" /opt/nexuswave/etc/tls/server.key; }
# What has to be there after every change of version.
check() { # expected version, expected source name, moment
  for unit in nexuswave-server nexuswave-web nexuswave-maintenance; do
    for _ in $(seq 1 30); do systemctl is-active --quiet "$unit" && break; sleep 1; done
    systemctl is-active --quiet "$unit" || die "$unit is not active $3"
  done
  call "$url/healthz" > /dev/null
  sign_in rehearsal
  is "$(get info | jq -r .version)" "$1" "version $3"
  is "$(source_name)" "$2" "name in the schedule $3"
  call "$url/" | grep -qi '<!doctype html>' || die "Studio is not served $3"
  [ -z "$(lost_lines /root/audit-old)" ] || die "lines of the audit are gone $3: $(lost_lines /root/audit-old)"
  [ "$(kept)" = "$(cat /root/kept)" ] || die "settings or the certificate changed $3"
}

step "the previous release, installed with its own installer"
install /previous-installer/deploy previous --name localhost
# The schedule of the automation is one of the things kept on disk; it is off by default.
sed -i '/^NEXUSWAVE_SIMULATE_AUTOMATION=/d' /opt/nexuswave/etc/server.env
echo NEXUSWAVE_SIMULATE_AUTOMATION=1 >> /opt/nexuswave/etc/server.env
systemctl restart nexuswave-server

step "accounts and a schedule on the previous release"
session="$(sed -n 's/^NEXUSWAVE_ADMIN_TOKEN=//p' /opt/nexuswave/etc/server.env)"
send POST users "{\"name\":\"rehearsal\",\"role\":\"admin\",\"password\":\"$password\"}" > /dev/null
sign_in rehearsal
send POST users "{\"name\":\"operator1\",\"role\":\"operator\",\"password\":\"$password\"}" > /dev/null
name_source BEFORE
is "$(source_name)" BEFORE "the name just written"
written > /root/audit-old
[ -s /root/audit-old ] || die "the accounts are not in the audit"
kept > /root/kept
check "$old" BEFORE "after the first installation"

step "copy before the upgrade"
send POST backup "{\"passphrase\":\"$password\"}" > /root/backup.json
jq -e . /root/backup.json > /dev/null

step "an upgrade whose server stops at once is undone"
if install /work/deploy broken; then die "a broken upgrade was accepted"; fi
check "$old" BEFORE "after a failed upgrade"

step "upgrade to this checkout"
install /work/deploy current
check "$new" BEFORE "after the upgrade"
is "$(accounts)" '["operator1","rehearsal"]' "accounts after the upgrade"
sign_in operator1
sign_in rehearsal
name_source AFTER
send POST users "{\"name\":\"later\",\"role\":\"operator\",\"password\":\"$password\"}" > /dev/null
written > /root/audit-new

step "way back with the previous programs; what was written since stays"
bash /work/deploy/install.sh --rollback server --apply
bash /work/deploy/install.sh --rollback studio --apply
check "$old" AFTER "after the way back"
is "$(accounts)" '["later","operator1","rehearsal"]' "accounts after the way back"
[ -z "$(lost_lines /root/audit-new)" ] || die "the previous version lost lines of the audit: $(lost_lines /root/audit-new)"

step "restore the copy taken before the upgrade"
send POST restore "$(jq -c --arg p "$password" '{passphrase: $p, confirm: "restore", backup: .}' /root/backup.json)" > /dev/null
check "$old" BEFORE "after the restore"
is "$(accounts)" '["operator1","rehearsal"]' "accounts after the restore"

step "upgrade again"
install /work/deploy current
check "$new" BEFORE "after the second upgrade"
is "$(accounts)" '["operator1","rehearsal"]' "accounts after the second upgrade"

journalctl -u nexuswave-server -u nexuswave-web -u nexuswave-maintenance --no-pager | tail -n 30
echo "REHEARSAL=PASS (upgrade from the published release, copy, way back, restore)"
