#!/usr/bin/env bash
# NEXUSWAVE - backup and restore of the settings and data of an installed machine: /opt/nexuswave/etc (settings, tokens,
# certificate and its key) and /var/lib/nexuswave (nodes, accounts, audit, alarms). Programs are not kept: the installer puts
# them back. The archive holds secrets and is not encrypted: it is readable by root only. It has the layout of
# `nexuswave-tools backup`, which can read it too.
# Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
#
#   backup.sh [create]               one backup now; the newest NEXUSWAVE_BACKUP_KEEP (14) are kept
#   backup.sh list
#   backup.sh verify FILE            reads all of it and checks what it holds
#   backup.sh restore FILE [--apply] without --apply only says what it would do
#
# A restore does not delete: the folders that were there are renamed to NAME.before-restore-TIME beside them.
# NEXUSWAVE_BACKUP_DIR and NEXUSWAVE_BACKUP_KEEP are in /opt/nexuswave/etc/backup.env.
set -euo pipefail
umask 077

folders=(opt/nexuswave/etc var/lib/nexuswave)
services=(nexuswave-monitoring nexuswave-web nexuswave-maintenance nexuswave-server)
die() { echo "BACKUP=FAIL $1" >&2; exit 1; }

# A setting of the environment, else of backup.env, else the default. The file is read, never run.
setting() { # name default
  local value="${!1:-}"
  if [ -z "$value" ] && [ -r /opt/nexuswave/etc/backup.env ]; then value="$(sed -n "s/^$1=//p" /opt/nexuswave/etc/backup.env | tail -n 1)"; fi
  echo "${value:-$2}"
}
folder="$(setting NEXUSWAVE_BACKUP_DIR /var/backups/nexuswave)"
keep="$(setting NEXUSWAVE_BACKUP_KEEP 14)"
[[ "$folder" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "NEXUSWAVE_BACKUP_DIR is not a full path"
case "$folder/" in /opt/nexuswave/* | /var/lib/nexuswave/*) die "the backups cannot be kept inside what is backed up" ;; esac
[[ "$keep" =~ ^[1-9][0-9]{0,3}$ ]] || die "NEXUSWAVE_BACKUP_KEEP is a number from 1 to 9999"

work=""
leave() { if [ -n "$work" ]; then rm -rf -- "$work"; fi; }
trap leave EXIT

# Every entry is a plain file or a folder below the two folders; the whole archive is unpacked once to see that it reads.
verify() { # file
  local file="$1" name
  [ -f "$file" ] || die "no file $file"
  tar -tzf "$file" >"$work/names" 2>/dev/null || die "$file cannot be read"
  [ "$(head -n 1 "$work/names")" = backup.json ] || die "$file is not a NEXUSWAVE backup"
  while IFS= read -r name; do
    name="${name%/}"
    case "/$name/" in *"/../"* | *"/./"* | *"//"*) die "$file holds a path that is not allowed: $name" ;; esac
    case "$name" in
      backup.json | opt/nexuswave/etc | opt/nexuswave/etc/* | var/lib/nexuswave | var/lib/nexuswave/*) ;;
      *) die "$file holds a path that is not allowed: $name" ;;
    esac
  done <"$work/names"
  tar -tvzf "$file" >"$work/long"
  if grep -qv '^[-d]' "$work/long"; then die "$file holds a link or a special file"; fi
  mkdir "$work/content"
  tar -xzf "$file" -C "$work/content" --same-permissions --same-owner 2>/dev/null || die "$file cannot be unpacked"
  grep -q '"schema":"nexuswave-backup/1"' "$work/content/backup.json" || die "$file is a backup of an unknown kind"
}

create() {
  local present=() name json="" stamp file status=0
  for name in "${folders[@]}"; do
    [ ! -L "/$name" ] || die "/$name is a link: it is not followed"
    if [ -d "/$name" ]; then present+=("$name"); json="$json${json:+,}\"$name\""; fi
  done
  [ ${#present[@]} -gt 0 ] || die "there is nothing to keep: NEXUSWAVE is not installed"
  install -d -m 0700 "$folder"
  work="$(mktemp -d "$folder/.work.XXXXXX")"
  stamp="$(date -u +%Y%m%d-%H%M%S)"
  file="$folder/nexuswave-backup-$stamp.tar.gz"
  [ ! -e "$file" ] || die "$file is there already"
  printf '{"schema":"nexuswave-backup/1","folders":[%s]}' "$json" >"$work/backup.json"
  # 1: a file changed while it was read (the server is running); it is taken again.
  for _ in 1 2 3; do
    status=0
    tar -czf "$work/archive" --format=pax -C "$work" backup.json -C / "${present[@]}" || status=$?
    [ "$status" != 0 ] || break
  done
  [ "$status" = 0 ] || die "tar ended with $status"
  verify "$work/archive"
  mv "$work/archive" "$file"
  # The oldest beyond the number to keep are removed; only files with the name this script gives.
  find "$folder" -maxdepth 1 -type f -name 'nexuswave-backup-????????-??????.tar.gz' | sort -r | tail -n "+$((keep + 1))" |
    while IFS= read -r name; do rm -f -- "$name"; done
  echo "BACKUP=PASS $file"
}

answers() {
  local port
  port="$(sed -n 's/^NEXUSWAVE_PORT=//p' /opt/nexuswave/etc/server.env | tail -n 1)"
  for _ in $(seq 1 30); do
    if (exec 3<>"/dev/tcp/127.0.0.1/${port:-18190}" && printf 'GET /healthz HTTP/1.0\r\n\r\n' >&3 && head -n 1 <&3 | grep -q ' 200 ') 2>/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}

restore() { # file apply
  local file="$1" apply="$2" name stamp active=() moved=()
  work="$(mktemp -d)"
  verify "$file"
  echo "restore of $file:"
  grep -v '/$' "$work/names" | grep -vx backup.json | sed 's|^|  /|'
  if [ "$apply" = 0 ]; then echo "plan only: nothing was changed. Add --apply to do it."; return; fi
  [ "$(id -u)" = 0 ] || die "run it as root"
  [ -d /opt/nexuswave ] || die "install NEXUSWAVE first: there is no /opt/nexuswave"
  for name in "${services[@]}"; do
    if systemctl is-active --quiet "$name"; then active+=("$name"); fi
  done
  [ ${#active[@]} -eq 0 ] || systemctl stop "${active[@]}"
  stamp="$(date -u +%Y%m%d-%H%M%S)-$$"
  for name in "${folders[@]}"; do
    [ -d "$work/content/$name" ] || continue
    [ ! -L "/$name" ] || die "/$name is a link: nothing is written through it"
    # Copied beside the destination first, so that the change of names is all that is left to do.
    mkdir -p "$(dirname "/$name")"
    cp -a "$work/content/$name" "/$name.restoring-$stamp"
    if [ -e "/$name" ]; then mv -T "/$name" "/$name.before-restore-$stamp"; fi
    mv -T "/$name.restoring-$stamp" "/$name"
    moved+=("$name")
  done
  systemctl daemon-reload
  [ ${#active[@]} -eq 0 ] || systemctl start "${active[@]}" || true
  if [[ " ${active[*]-} " == *" nexuswave-server "* ]] && ! answers; then
    echo "the server does not answer with what was restored: putting back what was there" >&2
    systemctl stop "${active[@]}"
    for name in "${moved[@]}"; do
      mv -T "/$name" "/$name.failed-restore-$stamp"
      if [ -e "/$name.before-restore-$stamp" ]; then mv -T "/$name.before-restore-$stamp" "/$name"; fi
    done
    systemctl start "${active[@]}"
    die "the restore was undone"
  fi
  echo "BACKUP=PASS restored; what was there is in *.before-restore-$stamp"
}

case "${1:-create}" in
  create)
    [ $# -le 1 ] || die "create takes no argument"
    create ;;
  list) find "$folder" -maxdepth 1 -type f -name 'nexuswave-backup-*.tar.gz' 2>/dev/null | sort ;;
  verify)
    [ $# = 2 ] || die "verify takes a file"
    work="$(mktemp -d)"
    verify "$2"
    echo "BACKUP=PASS $2 can be restored" ;;
  restore)
    if [ $# = 2 ]; then restore "$2" 0
    elif [ $# = 3 ] && [ "$3" = --apply ]; then restore "$2" 1
    else die "restore takes a file and, to do it, --apply"; fi ;;
  *) die "create, list, verify FILE or restore FILE [--apply]" ;;
esac
