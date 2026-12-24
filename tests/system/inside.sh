#!/usr/bin/env bash
# NEXUSWAVE-SERVER - tests/system/inside.sh. Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
# Runs as root in the stand-in of the compute module; run.sh calls one part at a time and looks from a second machine in
# between. Every key, password and certificate is made here for this run.
set -euo pipefail
node=/opt/node22/bin/node
url=https://localhost:18543
ca=/opt/nexuswave/etc/tls/server.crt
password="rehearsal-$(cat /etc/machine-id)"
tools=/opt/nexuswave/tools

step() { printf '\n=== %s\n' "$*"; }
die() { echo "FAILED: $*" >&2; exit 1; }
is() { [ "$1" = "$2" ] || die "$3: got '$1', expected '$2'"; }
has() { grep -qF -- "$2" <<<"$1" || die "$3: no '$2' in: $1"; }
active() {
  for _ in $(seq 1 30); do systemctl is-active --quiet "$1" && return 0; sleep 1; done
  die "$1 is not active"
}
call() { curl -fsS --retry 30 --retry-delay 1 --retry-connrefused --cacert "$ca" "$@"; }
admin() { sed -n 's/^NEXUSWAVE_ADMIN_TOKEN=//p' /opt/nexuswave/etc/server.env; }
get() { call -H "authorization: Bearer $(admin)" "$url/api/v1/$1"; }
# Alarms are read with the read token: the administrator token is for the administration.
alarms() { call -H "authorization: Bearer $(sed -n 's/^NEXUSWAVE_READ_TOKEN=//p' /opt/nexuswave/etc/server.env)" "$url/api/v1/alarms"; }
accounts() { get users | jq -c '[.users[].name] | sort'; }
add_account() {
  call -H "authorization: Bearer $(admin)" -H 'content-type: application/json' \
    -d "{\"name\":\"$1\",\"role\":\"admin\",\"password\":\"$password\"}" "$url/api/v1/users" >/dev/null
}
running() { basename "$(readlink "/opt/nexuswave/$1/current")"; }
install() { # folder of packages, more options
  local args=(--node "$node" --public-key "$(cat /root/public)") file
  for file in /root/"$1"/*.tgz; do
    case "$(basename "$file")" in
      nexuswave-server-*) args+=(--server "$file") ;;
      nexuswave-monitoring-*) args+=(--monitoring "$file") ;;
    esac
  done
  bash /work/deploy/install.sh --apply "${args[@]}" "${@:2}"
}
backups() { find /var/backups/nexuswave -maxdepth 1 -name 'nexuswave-backup-*.tar.gz' | sort; }

part_install() {
  for _ in $(seq 1 60); do
    case "$(systemctl is-system-running 2>/dev/null || true)" in running | degraded) break ;; esac
    sleep 1
  done
  step "packages signed with a key of this run"
  "$node" /packages/sign_package.mjs --new-key /root/key.pem | cut -d = -f 2 >/root/public
  for kind in current next broken; do
    mkdir "/root/$kind"
    cp /packages/"$kind"/*.tgz "/root/$kind/"
    for package in /root/"$kind"/*.tgz; do "$node" /packages/sign_package.mjs --key /root/key.pem "$package" >/dev/null; done
  done
  rm /root/key.pem

  step "installation with monitoring"
  install current --lan --name localhost
  for unit in nexuswave-server nexuswave-web nexuswave-monitoring nexuswave-backup.timer ssh; do active "$unit"; done
  is "$(systemctl is-enabled nexuswave-backup.timer)" enabled "the daily backup"
  is "$(stat -c '%a %U' /opt/nexuswave/etc/monitoring.env)" "600 root" "settings of the monitoring"
  if grep -q ADMIN_TOKEN /opt/nexuswave/etc/monitoring.env; then die "the monitoring was given the administrator token"; fi

  step "nothing of the system was switched on"
  is "$("$tools/system.sh" status)" "$(printf 'firewall: off\nautomatic updates: off')" "status after installing"
  if nft list ruleset | grep -q nexuswave; then die "rules after installing"; fi
}

part_monitoring() {
  step "monitoring raises an alarm from the chain of the server, marked as simulated"
  # Simulated nodes appear in the chain and then stop being there: the service has to say their data was lost.
  echo NEXUSWAVE_SIMULATE_CHAIN=1 >>/opt/nexuswave/etc/server.env
  systemctl restart nexuswave-server
  sleep 6
  sed -i '/^NEXUSWAVE_SIMULATE_CHAIN=/d' /opt/nexuswave/etc/server.env
  systemctl restart nexuswave-server
  local lost=""
  for _ in $(seq 1 60); do
    # The front answers 502 while the server is starting.
    if lost="$(alarms 2>/dev/null | jq -c '[.active[] | select(.code == "telemetry_lost")]')" && [ -n "$lost" ] && [ "$(jq length <<<"$lost")" -ge 2 ]; then break; fi
    sleep 1
  done
  has "$lost" audio-dsp-sim "the alarm of the monitoring"
  has "$lost" "[simulated]" "the mark of a simulated reading"
  [ -s /var/lib/nexuswave/monitoring/events.jsonl ] || die "no events were kept"
}

# The step of deploy/update.py alone, without downloading anything: on, off or renew.
page() {
  PYTHONDONTWRITEBYTECODE=1 python3 -c 'import sys; sys.path.insert(0, "/work/deploy"); import update
update.monitoring_web_step({"on": True, "off": False, "renew": None}[sys.argv[1]], True)' "$1"
}

part_web() {
  step "the web page of the monitoring: off until asked for"
  local web=https://localhost:18195 etc=/opt/nexuswave/etc/monitoring-web studio key code session
  code() { curl -sk -o /dev/null -w '%{http_code}' "$@" || true; }
  is "$(code $web/)" 000 "the page before asking"
  page renew
  is "$(code $web/)" 000 "the page after an update that did not ask for it"
  studio="$(sha256sum /opt/nexuswave/etc/tls/server.key /opt/nexuswave/etc/tls/server.crt)"
  page on
  active nexuswave-monitoring
  is "$(curl -fsS --retry 20 --retry-delay 1 --retry-connrefused --cacert $etc/server.crt -o /dev/null -w '%{http_code}' $web/)" 200 "the page with its own certificate"
  is "$(code $web/api/status)" 401 "readings without signing in"
  is "$(stat -c '%a %U' $etc/server.key)" "600 root" "the key of the page"
  is "$(stat -c '%a %U' $etc/keys.env)" "600 root" "the read key"
  is "$(sha256sum /opt/nexuswave/etc/tls/server.key /opt/nexuswave/etc/tls/server.crt)" "$studio" "the certificate of Studio"
  key="$(sed -n 's/^NEXUSWAVE_MONITORING_READ_TOKEN=//p' $etc/keys.env)"
  # The key only serves while the server does not answer.
  add_account watcher
  session="$(curl -fsS --cacert $etc/server.crt -H 'content-type: application/json' -d "{\"name\":\"watcher\",\"password\":\"$password\"}" $web/api/signin | jq -er .token)"
  is "$(code -H "authorization: Bearer $session" $web/api/status)" 200 "readings of a signed in person"
  is "$(code -H "authorization: Bearer $key" $web/api/status)" 401 "the read key while the server answers"
  systemctl stop nexuswave-server
  sleep 7
  is "$(code -H "authorization: Bearer $key" $web/api/status)" 200 "the read key while the server is down"
  systemctl start nexuswave-server
  call "$url/healthz" >/dev/null
  local checked
  checked="$(python3 /work/deploy/update.py --check)" || die "the check failed: $checked"
  has "$checked" "web page of the monitoring service on port 18195 (ON): 200" "the check"

  step "a second run of the installer keeps the page; turned off, the service goes on"
  bash /work/deploy/install.sh --apply --server /root/current/nexuswave-server-*.tgz --monitoring /root/current/nexuswave-monitoring-*.tgz
  active nexuswave-monitoring
  is "$(curl -s --retry 20 --retry-delay 1 --retry-connrefused --cacert $etc/server.crt -o /dev/null -w '%{http_code}' $web/)" 200 "the page after a second run"
  page off
  active nexuswave-monitoring
  is "$(code $web/)" 000 "the page turned off"
}

part_backup() {
  step "scheduled backup and a restore that is checked"
  add_account before
  systemctl start nexuswave-backup.service
  local file
  file="$(backups | tail -n 1)"
  [ -n "$file" ] || die "no backup was made"
  is "$(stat -c '%a %U' "$file")" "600 root" "the backup"
  is "$(stat -c %a /var/backups/nexuswave)" 700 "the folder of the backups"
  "$tools/backup.sh" verify "$file"
  PYTHONPATH=/tools-repo/src PYTHONDONTWRITEBYTECODE=1 python3 -m nexuswave_tools backup restore "$file" | grep -F var/lib/nexuswave/monitoring
  add_account later
  is "$(accounts)" '["before","later"]' "accounts before the restore"
  has "$("$tools/backup.sh" restore "$file")" "plan only" "a restore without --apply"
  is "$(accounts)" '["before","later"]' "accounts after a plan"
  "$tools/backup.sh" restore "$file" --apply
  for unit in nexuswave-server nexuswave-web nexuswave-monitoring; do active "$unit"; done
  call "$url/healthz" >/dev/null
  is "$(accounts)" '["before"]' "accounts after the restore"
  is "$(find /var/lib -maxdepth 1 -name 'nexuswave.before-restore-*' | wc -l)" 1 "what was there is kept"

  step "a backup that holds something else is refused"
  local bad=/root/bad
  mkdir -p "$bad/opt/nexuswave/etc"
  printf '{"schema":"nexuswave-backup/1","folders":[]}' >"$bad/backup.json"
  ln -s /etc/passwd "$bad/opt/nexuswave/etc/link"
  tar -czf /root/link.tar.gz -C "$bad" backup.json opt/nexuswave/etc
  if "$tools/backup.sh" restore /root/link.tar.gz --apply; then die "a link was restored"; fi
  tar -czf /root/outside.tar.gz -C "$bad" backup.json -C / etc/hostname
  if "$tools/backup.sh" restore /root/outside.tar.gz --apply; then die "a file outside the folders was restored"; fi

  step "only the newest are kept"
  for _ in 1 2 3; do sleep 1; NEXUSWAVE_BACKUP_KEEP=2 "$tools/backup.sh" create; done
  is "$(backups | wc -l)" 2 "number of backups"
}

part_versions() {
  step "a second run without --monitoring leaves it running; upgrade, way back and a broken one"
  local old new
  old="$(running monitoring)"
  bash /work/deploy/install.sh --apply --server /root/current/nexuswave-server-*.tgz
  active nexuswave-monitoring
  is "$(running monitoring)" "$old" "monitoring after a run without it"
  install next
  new="$(running monitoring)"
  [ "$new" != "$old" ] || die "the monitoring was not upgraded"
  bash /work/deploy/install.sh --rollback monitoring --apply
  active nexuswave-monitoring
  is "$(running monitoring)" "$old" "monitoring after the way back"
  if install broken; then die "a monitoring that stops was accepted"; fi
  active nexuswave-monitoring
  is "$(running monitoring)" "$old" "monitoring after a broken upgrade"
  is "$("$tools/system.sh" status)" "$(printf 'firewall: off\nautomatic updates: off')" "status after upgrades"
}

part_updates() {
  step "automatic updates: asked for, and taken back"
  "$tools/system.sh" updates on
  [ ! -e /etc/apt/apt.conf.d/52nexuswave-updates ] || die "a plan wrote the setting"
  "$tools/system.sh" updates on --apply
  has "$("$tools/system.sh" status)" "automatic updates: on (by NEXUSWAVE)" "status"
  is "$(apt-config dump Unattended-Upgrade::Automatic-Reboot | cut -d ' ' -f 2)" '"false";' "no restart by itself"
  # The timer of Debian may be fetching right now.
  for _ in $(seq 1 120); do systemctl is-active --quiet apt-daily.service apt-daily-upgrade.service || break; sleep 1; done
  apt-get update -qq
  unattended-upgrade --dry-run
  "$tools/system.sh" updates off --apply
  has "$("$tools/system.sh" status)" "automatic updates: off" "status"
}

"part_$1"
