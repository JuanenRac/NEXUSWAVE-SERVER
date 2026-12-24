# NEXUSWAVE-SERVER - tests/upgrade/Dockerfile. Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
# Debian trixie with systemd and the current Node.js 22 in /opt/node22: a stand-in of the compute module for the upgrade rehearsal.
FROM debian:trixie
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ca-certificates curl dbus hostname iproute2 jq openssl procps systemd systemd-sysv xz-utils \
 && rm -rf /var/lib/apt/lists/*
RUN set -eu; cd /tmp; base=https://nodejs.org/dist/latest-v22.x; \
    curl -fsSLO "$base/SHASUMS256.txt"; \
    file="$(sed -n 's/^[0-9a-f]*  \(node-v22\.[0-9.]*-linux-arm64\.tar\.xz\)$/\1/p' SHASUMS256.txt)"; \
    curl -fsSLO "$base/$file"; \
    grep "  $file\$" SHASUMS256.txt | sha256sum -c -; \
    mkdir /opt/node22; tar -xJf "$file" -C /opt/node22 --strip-components=1 --no-same-owner; \
    rm "$file" SHASUMS256.txt
# A console and kernel modules are the host's business: without this the container reports them as failed.
RUN systemctl mask getty@tty1.service systemd-modules-load.service
STOPSIGNAL SIGRTMIN+3
# systemd leaves the mounts of a container private, and then a service never sees its credentials (LoadCredential=).
CMD ["/bin/sh", "-c", "mount --make-rshared / && exec /sbin/init"]
