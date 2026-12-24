#!/usr/bin/env bash
# NEXUSWAVE - settings of the system that the installer never applies by itself: a firewall for the port of NEXUSWAVE and
# the automatic updates of Debian. Both are off until asked for. Without --apply only the plan is printed.
# Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
#
#   system.sh status
#   sudo system.sh firewall on --allow-from 192.168.1.0/24 [--allow-from ...] --apply
#   sudo system.sh firewall off --apply
#   sudo system.sh updates on|off --apply
#
# The firewall lives in a table of its own and only turns away who is not listed from the HTTPS port of NEXUSWAVE. Everything
# else, SSH included, is left as it is.
set -euo pipefail
umask 022

etc=/opt/nexuswave/etc
rules=$etc/firewall.nft
unit=/etc/systemd/system/nexuswave-firewall.service
updates=/etc/apt/apt.conf.d/52nexuswave-updates
die() { echo "SYSTEM=FAIL $1" >&2; exit 1; }
usage() { die "status | firewall on --allow-from NETWORK [--apply] | firewall off [--apply] | updates on|off [--apply]"; }

apply=0
allowed=()
words=()
while [ $# -gt 0 ]; do
  case "$1" in
    --apply) apply=1 ;;
    --allow-from)
      [ $# -ge 2 ] || die "--allow-from needs a value"
      allowed+=("$2")
      shift ;;
    -*) die "unknown argument: $1" ;;
    *) words+=("$1") ;;
  esac
  shift
done
area="${words[0]:-}"
action="${words[1]:-}"
[ ${#words[@]} -le 2 ] || usage

need_root() { [ "$(id -u)" = 0 ] || die "--apply needs root"; }

web_port() {
  local port=""
  if [ -r "$etc/web.env" ]; then port="$(sed -n 's/^NEXUSWAVE_WEB_PORT=//p' "$etc/web.env" | tail -n 1)"; fi
  port="${port:-18543}"
  [[ "$port" =~ ^[0-9]{4,5}$ ]] || die "NEXUSWAVE_WEB_PORT in $etc/web.env is not a port"
  echo "$port"
}

# Every port SSH may be using: 22, the settings of sshd, what it listens on and the connection this runs from.
ssh_ports() {
  echo 22
  if command -v sshd >/dev/null 2>&1; then sshd -T 2>/dev/null | sed -n 's/^port //p' || true; fi
  ss -ltnpH 2>/dev/null | sed -n '/"sshd\|"systemd".*ssh/s/^[^ ]* *[^ ]* *[^ ]* *[^ ]*:\([0-9]*\) .*/\1/p' || true
  if [ -n "${SSH_CONNECTION:-}" ]; then echo "${SSH_CONNECTION##* }"; fi
}

# One rule per address family: who is not listed is turned away from the port.
ruleset() { # port
  local address v4="" v6=""
  for address in "${allowed[@]}"; do
    [[ "$address" =~ ^[0-9a-fA-F.:]+(/[0-9]{1,3})?$ ]] || die "$address is not an address or a network (192.168.1.0/24)"
    if [[ "$address" == *:* ]]; then v6="$v6${v6:+, }$address"; else v4="$v4${v4:+, }$address"; fi
  done
  echo "# Written by NEXUSWAVE (system.sh)."
  echo "table inet nexuswave"
  echo "delete table inet nexuswave"
  echo "table inet nexuswave {"
  echo "    chain input {"
  echo "        type filter hook input priority filter; policy accept;"
  echo "        iifname \"lo\" accept"
  [ -z "$v4" ] || v4=" ip saddr != { $v4 }"
  [ -z "$v6" ] || v6=" ip6 saddr != { $v6 }"
  echo "        meta nfproto ipv4$v4 tcp dport $1 drop"
  echo "        meta nfproto ipv6$v6 tcp dport $1 drop"
  echo "    }"
  echo "}"
}

firewall_on() {
  local port text nft
  [ ${#allowed[@]} -gt 0 ] || die "--allow-from names who may open Studio, for example --allow-from 192.168.1.0/24"
  port="$(web_port)"
  local used
  used="$(ssh_ports)"
  if grep -qx "$port" <<<"$used"; then die "port $port is used by SSH: no rule is made for it"; fi
  text="$(ruleset "$port")"
  echo "rules (table inet nexuswave; other tables and ports are not touched):"
  printf '%s\n' "$text" | sed 's/^/  /'
  echo "kept in $rules and loaded at every start; way back: system.sh firewall off --apply"
  if [ "$apply" = 0 ]; then echo "plan only: nothing was changed. Add --apply to do it."; return; fi
  need_root
  nft="$(command -v nft)" || die "nftables is needed: apt install nftables"
  [ -d "$etc" ] || die "NEXUSWAVE is not installed here"
  printf '%s\n' "$text" >"$rules.next"
  "$nft" -c -f "$rules.next" || { rm -f "$rules.next"; die "nft refuses the rules: check the addresses"; }
  mv "$rules.next" "$rules"
  printf '%s\n' "# Written by NEXUSWAVE (system.sh)." "[Unit]" "Description=NEXUSWAVE firewall" "After=nftables.service" "" \
    "[Service]" "Type=oneshot" "RemainAfterExit=yes" "ExecStart=$nft -f $rules" "ExecStop=-$nft delete table inet nexuswave" "" \
    "[Install]" "WantedBy=multi-user.target" >"$unit"
  systemctl daemon-reload
  systemctl enable nexuswave-firewall.service
  systemctl restart nexuswave-firewall.service
  echo "SYSTEM=PASS the firewall is on"
}

firewall_off() {
  echo "remove the table inet nexuswave, its service and its file; other tables are not touched"
  if [ "$apply" = 0 ]; then echo "plan only: nothing was changed. Add --apply to do it."; return; fi
  need_root
  if [ -e "$unit" ]; then systemctl disable --now nexuswave-firewall.service; fi
  if command -v nft >/dev/null 2>&1; then nft delete table inet nexuswave 2>/dev/null || true; fi
  rm -f "$unit" "$rules"
  systemctl daemon-reload
  echo "SYSTEM=PASS the firewall is off"
}

# What apt would do, whoever wrote the setting.
updates_state() {
  command -v apt-config >/dev/null 2>&1 || { echo "not a Debian system"; return; }
  local value
  value="$(apt-config dump APT::Periodic::Unattended-Upgrade | sed -n 's/.* "\(.*\)";$/\1/p')"
  if [ "${value:-0}" = 0 ]; then echo off
  elif [ -e "$updates" ]; then echo "on (by NEXUSWAVE)"
  else echo "on (by the settings of the machine)"; fi
}

updates_on() {
  echo "write $updates: Debian installs its updates once a day with unattended-upgrades, and never restarts the machine"
  echo "way back: system.sh updates off --apply"
  if [ "$apply" = 0 ]; then echo "plan only: nothing was changed. Add --apply to do it."; return; fi
  need_root
  command -v unattended-upgrade >/dev/null 2>&1 || die "unattended-upgrades is needed: apt install unattended-upgrades"
  printf '%s\n' '// Written by NEXUSWAVE (system.sh).' 'APT::Periodic::Update-Package-Lists "1";' 'APT::Periodic::Unattended-Upgrade "1";' \
    'Unattended-Upgrade::Automatic-Reboot "false";' >"$updates"
  systemctl enable --now apt-daily.timer apt-daily-upgrade.timer
  echo "SYSTEM=PASS automatic updates: $(updates_state)"
}

updates_off() {
  echo "remove $updates; settings written by others are not touched"
  if [ "$apply" = 0 ]; then echo "plan only: nothing was changed. Add --apply to do it."; return; fi
  need_root
  rm -f "$updates"
  echo "SYSTEM=PASS automatic updates: $(updates_state)"
}

case "$area $action" in
  "status ")
    if [ -e "$rules" ]; then echo "firewall: on"; else echo "firewall: off"; fi
    echo "automatic updates: $(updates_state)" ;;
  "firewall on") firewall_on ;;
  "firewall off") firewall_off ;;
  "updates on") updates_on ;;
  "updates off") updates_off ;;
  *) usage ;;
esac
