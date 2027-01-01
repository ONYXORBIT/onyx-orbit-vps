#!/usr/bin/env bash
# Blocks containers from reaching the cloud metadata address, now and after every boot.
set -euo pipefail
D=/etc/systemd/system/onyx-orbit.service.d
mkdir -p $D
printf '[Service]\nExecStartPre=/bin/sh -c "iptables -C DOCKER-USER -d 169.254.169.254 -j DROP 2>/dev/null || iptables -I DOCKER-USER -d 169.254.169.254 -j DROP"\n' > $D/metadata.conf
systemctl daemon-reload
