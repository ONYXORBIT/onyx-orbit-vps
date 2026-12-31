#!/usr/bin/env bash
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
cd "$(dirname "$(readlink -f "$0")")"
if [ -f /etc/systemd/system/onyx-orbit.service ]; then echo "Already installed. Use: bash update.sh"; exit 1; fi
read -rp "Domain (already pointing to this server): " DOMAIN
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "Invalid domain."; exit 1; }
apt-get update
apt-get install -y docker.io nodejs caddy curl
systemctl enable --now docker
mkdir -p /opt/onyx-orbit
cp -r ./*.js ./*.sh ./package.json ./public ./lib ./tools /opt/onyx-orbit/
docker build -t orbit-tools /opt/onyx-orbit/tools
docker pull node:22-alpine
cat > /etc/systemd/system/onyx-orbit.service <<UNIT
[Unit]
After=docker.service
Requires=docker.service
[Service]
WorkingDirectory=/opt/onyx-orbit
Environment=HOST=127.0.0.1
ExecStart=/usr/bin/node server.js
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
if [ -f /etc/caddy/Caddyfile ]; then cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-orbit; fi
printf '%s {\n  reverse_proxy 127.0.0.1:3000 {\n    flush_interval -1\n  }\n}\n' "$DOMAIN" > /etc/caddy/Caddyfile
systemctl daemon-reload
echo "Create your admin account:"
(cd /opt/onyx-orbit && node make-user.js)
systemctl enable --now onyx-orbit
systemctl restart caddy
echo "Open https://$DOMAIN"
