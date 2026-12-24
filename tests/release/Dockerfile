# NEXUSWAVE-SERVER - tests/release/Dockerfile. Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
# Debian trixie with systemd and the Node.js 20 of the system, as a compute module that runs other software has it: the
# one command has to bring its own Node.js 22.
FROM debian:trixie
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ca-certificates curl dbus hostname iproute2 jq nodejs openssl procps python3 systemd systemd-sysv xz-utils \
 && rm -rf /var/lib/apt/lists/*
# A console and kernel modules are the host's business: without this the container reports them as failed.
RUN systemctl mask getty@tty1.service systemd-modules-load.service
STOPSIGNAL SIGRTMIN+3
# systemd leaves the mounts of a container private, and then a service never sees its credentials (LoadCredential=).
CMD ["/bin/sh", "-c", "mount --make-rshared / && exec /sbin/init"]
