#!/usr/bin/env bash
# NEXUSWAVE - installation on a Linux machine with systemd, from the packages of a release. It can share the machine with
# other software: everything is under /opt/nexuswave and its own units, ports and service users.
# Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
#
#   ./deploy/install.sh --plan --server nexuswave-server-X.Y.Z.tgz [--studio nexuswave-studio-X.Y.Z.tgz]
#   sudo ./deploy/install.sh --server ... [--studio ...]
#
#   --plan             checks the machine and prints what would be done; changes nothing
#   --lan              HTTPS answers the network, not only this machine
#   --https-port N     18543        --api-port N   18190 (the server itself, on this machine only)
#   --name NAME        one more name or address for the certificate (may be repeated)
#   --cert F --key F   a certificate of yours instead of a self-signed one
#   --node PATH        the node program to run with, 22 or later, its npm beside it (default /usr/bin/node)
#   --read-token       also make a read token, for programs that cannot sign in
#   --public-key HEX   the public key update packages must be signed with (updating stays switched off)
#
# A second run keeps the settings and the certificate. It never touches the firewall or the settings of other software.
set -euo pipefail
umask 022

prefix=/opt/nexuswave
units=/etc/systemd/system
plan=0
server=""
studio=""
api_port=18190
https_port=18543
web_host=127.0.0.1
names=()
cert=""
key=""
with_read_token=0
node=""
public_key=""
asked=() # options that only count on a first installation
usage() { echo "$1" >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --plan) plan=1 ;;
    --lan) web_host=0.0.0.0; asked+=("--lan") ;;
    --read-token) with_read_token=1; asked+=("--read-token") ;;
    --server | --studio | --api-port | --https-port | --name | --cert | --key | --public-key | --node)
      [ $# -ge 2 ] || usage "$1 needs a value"
      case "$1" in
        --server) server="$2" ;;
        --studio) studio="$2" ;;
        --api-port) api_port="$2"; asked+=("--api-port") ;;
        --https-port) https_port="$2"; asked+=("--https-port") ;;
        --name) names+=("$2") ;;
        --cert) cert="$2" ;;
        --key) key="$2" ;;
        --node) node="$2" ;;
        --public-key) public_key="$2"; asked+=("--public-key") ;;
      esac
      shift ;;
    *) usage "unknown argument: $1" ;;
  esac
  shift
done

version_of() {
  local name
  name="$(basename "$2")"
  [[ "$name" =~ ^nexuswave-$1-([0-9]+\.[0-9]+\.[0-9]+)\.tgz$ ]] || usage "the $1 package is named nexuswave-$1-X.Y.Z.tgz"
  echo "${BASH_REMATCH[1]}"
}

[ -n "$server" ] || usage "--server is needed"
server_version="$(version_of server "$server")"
studio_version=""
if [ -n "$studio" ]; then studio_version="$(version_of studio "$studio")"; fi
for port in "$api_port" "$https_port"; do
  { [[ "$port" =~ ^[1-9][0-9]{3,4}$ ]] && [ "$port" -ge 1024 ] && [ "$port" -le 65535 ]; } || usage "a port is a number from 1024 to 65535"
done
# Ports other software of the same machine listens on (HYDRA-UMC, A.R.M.O.R., SYNWAVE, a web server or a broker): a free port
# now is not enough, since that software may be stopped while this runs.
for port in "$api_port" "$https_port"; do
  case "$port" in
    1883 | 3000 | 4840 | 5000 | 8000 | 8081 | 809[0-9] | 810[0-9] | 811[0-6] | 8443 | 8470 | 8471 | 8883 | 1808[0-9] | 18090 | 18443 | 18444 | 18883 | 50090 | 50114)
      usage "port $port belongs to other software of the machine" ;;
  esac
done
[ "$api_port" != "$https_port" ] || usage "--api-port and --https-port must differ"
for name in ${names[@]+"${names[@]}"}; do [[ "$name" =~ ^[A-Za-z0-9.:-]+$ ]] || usage "not a name or an address: $name"; done
if [ -n "$cert$key" ] && { [ -z "$cert" ] || [ -z "$key" ]; }; then usage "--cert and --key go together"; fi
[ -z "$public_key" ] || [[ "$public_key" =~ ^[0-9a-fA-F]{64}$ ]] || usage "--public-key is 64 hexadecimal digits"
# A second run without --node keeps the node the units already use.
if [ -z "$node" ] && [ -r "$units/nexuswave-server.service" ]; then
  node="$(sed -n 's/^ExecStart=\([^ ]*\) .*/\1/p' "$units/nexuswave-server.service" | tail -n 1)"
fi
node="${node:-/usr/bin/node}"
# The services cannot see the home folders.
{ [[ "$node" =~ ^/[A-Za-z0-9._/+-]+$ ]] && [[ ! "$node" =~ ^/(home|root)/ ]]; } || usage "--node is the full path of a node program outside /home and /root"
node_dir="$(dirname "$node")"
npm="$node_dir/npm"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# A setting of a file written by an earlier run; empty when there is none or it cannot be read.
setting() { if [ -r "$1" ]; then sed -n "s/^$2=//p" "$1" | tail -n 1; fi; }
# On a second run the files already there decide.
first_run=1
if [ -e "$prefix/etc/server.env" ]; then
  first_run=0
  found="$(setting "$prefix/etc/server.env" NEXUSWAVE_PORT)"
  api_port="${found:-$api_port}"
fi
if [ -e "$prefix/etc/web.env" ]; then
  found="$(setting "$prefix/etc/web.env" NEXUSWAVE_WEB_PORT)"
  https_port="${found:-$https_port}"
fi

# --- checks: they only read. A plan shows them all; an installation stops on a failed one before it changes anything. ---
failed=0
ok() { echo "  ok    $1"; }
warn() { echo "  warn  $1"; }
fail() { echo "  FAIL  $1"; failed=1; }

check_port() { # port unit
  if ! command -v ss >/dev/null 2>&1; then warn "ss is not there: port $1 was not checked"; return; fi
  if [ -z "$(ss -ltnH "sport = :$1" 2>/dev/null)" ]; then ok "port $1 is free"
  elif systemctl is-active --quiet "$2" 2>/dev/null; then ok "port $1 is held by $2"
  else fail "port $1 is taken by another program"; fi
}

check_package() { # file
  local file="$1" sums
  if [ ! -f "$file" ]; then fail "no file $file"; return; fi
  sums="$(dirname "$file")/SHA256SUMS"
  if [ ! -f "$sums" ]; then warn "no SHA256SUMS beside $(basename "$file"): its bytes are not checked"
  elif [ "$(sed -n "s/^\([0-9a-f]\{64\}\)  $(basename "$file")\$/\1/p" "$sums")" = "$(sha256sum "$file" | cut -d ' ' -f 1)" ]; then
    ok "$(basename "$file") matches SHA256SUMS"
  else fail "$(basename "$file") does not match SHA256SUMS"; fi
}

echo "checks:"
if [ "$(uname -m)" = aarch64 ]; then ok "arm64"; else warn "this machine is $(uname -m), not arm64"; fi
if command -v systemctl >/dev/null 2>&1; then ok "systemd"; else fail "systemctl is not there"; fi
if [ -x "$node" ] && [ "$("$node" -p 'process.versions.node.split(".")[0]')" -ge 22 ]; then
  ok "Node.js $("$node" -v) in $node"
else fail "Node.js 22 or later is needed in $node (--node PATH)"; fi
if [ -x "$npm" ]; then ok "npm beside it (the dependencies are fetched from the npm registry)"; else fail "npm is needed in $node_dir"; fi
if [ -z "$cert" ] && [ ! -e "$prefix/etc/tls/server.crt" ]; then
  if command -v openssl >/dev/null 2>&1; then ok "openssl"; else fail "openssl is needed to make the certificate"; fi
fi
check_package "$server"
if [ -f "$server" ]; then
  if tar -tzf "$server" | grep -x "dist/web.mjs" >/dev/null; then ok "the server package carries the HTTPS front"
  else fail "this server package has no dist/web.mjs: it is older than this installer"; fi
fi
if [ -n "$studio" ]; then check_package "$studio"; else warn "no --studio: only the API is served"; fi
if [ -n "$cert" ]; then
  if [ -f "$cert" ] && [ -f "$key" ]; then ok "the certificate and its key are there"; else fail "no file $cert or $key"; fi
fi
if id nexuswave >/dev/null 2>&1; then
  if [ "$(id -u nexuswave)" -lt 1000 ]; then ok "the service user nexuswave is there"; else fail "a person's account is called nexuswave"; fi
fi
check_port "$api_port" nexuswave-server.service
check_port "$https_port" nexuswave-web.service
if [ "$first_run" = 0 ]; then
  ok "installed already: the settings in $prefix/etc are kept"
  [ ${#asked[@]} -eq 0 ] || warn "not applied to the settings already there: ${asked[*]}"
fi
current="$(readlink "$prefix/server/current" 2>/dev/null || true)"
[ -z "$current" ] || echo "  note  server $(basename "$current") -> $server_version"
# The certificate always names this machine; --name adds more.
sans="DNS:localhost,IP:127.0.0.1"
for name in "$(hostname)" "$(hostname).local" $(hostname -I 2>/dev/null || true) ${names[@]+"${names[@]}"}; do
  if [[ "$name" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ || "$name" == *:* ]]; then sans="$sans,IP:$name"; else sans="$sans,DNS:$name"; fi
done

if [ "$plan" = 0 ]; then
  [ "$failed" = 0 ] || { echo "nothing was changed" >&2; exit 1; }
  [ "$(id -u)" = 0 ] || { echo "run it as root" >&2; exit 1; }
fi

run() {
  if [ "$plan" = 1 ]; then echo "  + $*"; else "$@"; fi
}

write_once() { # file mode line...
  local file="$1" mode="$2"
  shift 2
  if [ -e "$file" ]; then echo "  keeps $file"; return; fi
  if [ "$plan" = 1 ]; then
    echo "  + write $file (mode $mode):"
    printf '        %s\n' "$@"
  else
    install -m "$mode" -g nexuswave /dev/null "$file"
    printf '%s\n' "$@" >"$file"
  fi
}

echo "steps:"
if ! id nexuswave >/dev/null 2>&1; then
  run useradd --system --user-group --no-create-home --shell /usr/sbin/nologin nexuswave
fi

install_release() { # component package version
  local folder="$prefix/$1/releases/$3"
  run install -d -m 0755 "$folder"
  run tar -xzf "$2" -C "$folder" --no-same-owner
  run ln -sfn "$folder" "$prefix/$1/current"
}

install_release server "$server" "$server_version"
run env "PATH=$node_dir:$PATH" "$npm" ci --omit=dev --ignore-scripts --no-audit --no-fund --prefix "$prefix/server/releases/$server_version"
if [ -n "$studio" ]; then install_release studio "$studio" "$studio_version"; fi

run install -d -m 0750 -g nexuswave "$prefix/etc"
run install -d -m 0700 "$prefix/etc/tls"
run install -d -m 0755 "$prefix/maintenance" "$prefix/web"
run install -d -m 0700 "$prefix/maintenance/state"

# The settings are written once. Updating starts switched off. The tokens are made on this machine and only written to
# server.env; they are never printed.
secret() {
  if [ "$plan" = 1 ]; then echo "<48 random hexadecimal digits, made at installation>"
  else od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; fi
}
read_token=""
if [ "$with_read_token" = 1 ]; then read_token="$(secret)"; fi
admin_token="$(secret)"
write_once "$prefix/etc/server.env" 0640 NEXUSWAVE_HOST=127.0.0.1 "NEXUSWAVE_PORT=$api_port" "NEXUSWAVE_READ_TOKEN=$read_token" "NEXUSWAVE_ADMIN_TOKEN=$admin_token" NEXUSWAVE_UPDATE= NEXUSWAVE_RESTART= \
  NEXUSWAVE_REQUIRE_LOGIN=1 NEXUSWAVE_TRUSTED_PROXY=127.0.0.2
write_once "$prefix/etc/maintenance.env" 0600 "NEXUSWAVE_PORT=$api_port" NEXUSWAVE_MAINT_GITHUB= NEXUSWAVE_MAINT_PACKAGE= "NEXUSWAVE_UPDATE_PUBLIC_KEY=$public_key"
write_once "$prefix/etc/web.env" 0640 "NEXUSWAVE_WEB_HOST=$web_host" "NEXUSWAVE_WEB_PORT=$https_port" "NEXUSWAVE_WEB_UPSTREAM=http://127.0.0.1:$api_port" \
  "NEXUSWAVE_WEB_ROOT=$prefix/studio/current/dist" NEXUSWAVE_WEB_SOURCE=127.0.0.2

if [ -n "$cert" ]; then
  run install -m 0644 "$cert" "$prefix/etc/tls/server.crt"
  run install -m 0600 "$key" "$prefix/etc/tls/server.key"
elif [ -e "$prefix/etc/tls/server.crt" ]; then
  echo "  keeps $prefix/etc/tls/server.crt"
else
  # Self-signed, for this machine only; it cannot sign other certificates.
  run openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 825 -subj "/CN=$(hostname)" \
    -addext "subjectAltName=$sans" -addext "basicConstraints=critical,CA:FALSE" -addext "extendedKeyUsage=serverAuth" \
    -keyout "$prefix/etc/tls/server.key" -out "$prefix/etc/tls/server.crt"
  run chmod 0600 "$prefix/etc/tls/server.key"
fi

release="$prefix/server/releases/$server_version"
run install -m 0644 "$release/dist/web.mjs" "$prefix/web/web.mjs"
# The units are written with the node chosen above.
render() { sed -e "s|^ExecStart=/usr/bin/node |ExecStart=$node |" -e "s|^Environment=PATH=|Environment=PATH=$node_dir:|" "$1"; }
for unit in nexuswave-server nexuswave-web nexuswave-maintenance; do
  if [ "$plan" = 1 ]; then
    echo "  + write $units/$unit.service:"
    render "$here/$unit.service" | sed -n '/^\[Unit\]/,$p' | sed 's/^/        /'
  else
    render "$here/$unit.service" >"$units/$unit.service"
    chmod 0644 "$units/$unit.service"
  fi
done
run systemctl daemon-reload
# A package from before the helper existed has none: the server runs and updating stays unavailable.
services=(nexuswave-server.service nexuswave-web.service)
if [ "$plan" = 1 ] || [ -f "$release/dist/maintenance.mjs" ]; then
  run install -m 0644 "$release/dist/maintenance.mjs" "$prefix/maintenance/maintenance.mjs"
  services+=(nexuswave-maintenance.service)
else
  echo "this server package carries no maintenance helper: updating is not available until a newer one is installed"
fi
run systemctl enable "${services[@]}"
run systemctl restart "${services[@]}"

if [ "$plan" = 1 ]; then
  echo "firewall: not touched; open TCP $https_port yourself if the machine has one and --lan is used"
  if [ "$failed" = 1 ]; then echo "plan only: nothing was changed. An installation would stop at the failed checks."
  else echo "plan only: nothing was changed."; fi
  exit 0
fi

answers=0
for _ in $(seq 1 30); do
  if NODE_TLS_REJECT_UNAUTHORIZED=0 "$node" -e 'fetch(process.argv[1]).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' \
    "https://127.0.0.1:$https_port/healthz" 2>/dev/null; then answers=1; break; fi
  sleep 1
done
[ "$answers" = 1 ] || { echo "installed, but https://127.0.0.1:$https_port/healthz does not answer: see journalctl -u nexuswave-server -u nexuswave-web" >&2; exit 1; }
echo "done: https://$(hostname):$https_port (settings in $prefix/etc; sign in is required: create the first account with the administrator token of server.env)"
openssl x509 -in "$prefix/etc/tls/server.crt" -noout -fingerprint -sha256 2>/dev/null || true
