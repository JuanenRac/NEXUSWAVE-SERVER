# NEXUSWAVE-SERVER - tests/system/Dockerfile. Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
# The stand-in of the upgrade rehearsal (tests/upgrade/Dockerfile) with what the system settings use and an SSH server.
FROM nexuswave-standin
# The package of unattended-upgrades switches itself on; the stand-in starts with it off, as the test expects.
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends nftables openssh-server python3 unattended-upgrades \
 && rm -f /etc/apt/apt.conf.d/20auto-upgrades
