#!/usr/bin/env bash
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
command -v unzip >/dev/null || { apt-get update; apt-get install -y unzip; }
cd "$(dirname "$(readlink -f "$0")")"
if [ -f /etc/systemd/system/onyx-orbit.service ]; then echo "Already installed. Use: bash update.sh"; exit 1; fi
read -rp "Domain (already pointing to this server): " DOMAIN
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "Invalid domain."; exit 1; }
busy() { ss -Hltn "sport = :$1" | grep -q .; }
WEB=caddy
if command -v nginx >/dev/null; then
  WEB=nginx
  if nginx -T 2>/dev/null | grep -E "server_name[^;]*[[:space:]]${DOMAIN//./\\.}([[:space:];])" >/dev/null; then echo "nginx already uses $DOMAIN. Pick another subdomain."; exit 1; fi
elif busy 80 || busy 443; then echo "Another web server uses port 80/443. Nothing was changed."; exit 1; fi
PORT=3000; while busy $PORT; do PORT=$((PORT+1)); done
apt-get update
apt-get install -y curl iptables
command -v docker >/dev/null || apt-get install -y docker.io
command -v node >/dev/null || apt-get install -y nodejs
command -v npm >/dev/null || apt-get install -y npm
if [ $WEB = caddy ]; then apt-get install -y caddy; else apt-get install -y certbot python3-certbot-nginx; fi
systemctl enable --now docker
mkdir -p /opt/onyx-orbit
cp -r ./*.js ./*.sh ./package.json ./public ./lib ./tools /opt/onyx-orbit/
(cd /opt/onyx-orbit && npm install --omit=dev)
docker build -t orbit-tools /opt/onyx-orbit/tools
docker pull node:22-alpine
cat > /etc/systemd/system/onyx-orbit.service <<UNIT
[Unit]
After=docker.service
Requires=docker.service
[Service]
WorkingDirectory=/opt/onyx-orbit
Environment=HOST=127.0.0.1
Environment=PORT=$PORT
ExecStart=$(command -v node) server.js
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
bash /opt/onyx-orbit/harden.sh
echo "Create your admin account:"
(cd /opt/onyx-orbit && node make-user.js)
systemctl enable --now onyx-orbit
if [ $WEB = caddy ]; then
  if [ -f /etc/caddy/Caddyfile ]; then cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-orbit; fi
  printf '%s {\n  reverse_proxy 127.0.0.1:%s {\n    flush_interval -1\n  }\n}\n' "$DOMAIN" "$PORT" > /etc/caddy/Caddyfile
  systemctl restart caddy
else
  CONF=/etc/nginx/conf.d/onyx-orbit.conf
  PROXY="client_max_body_size 1024m; location / { proxy_pass http://127.0.0.1:$PORT; proxy_http_version 1.1; proxy_buffering off; proxy_read_timeout 1h; proxy_set_header Host \$host; proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for; proxy_set_header X-Forwarded-Proto \$scheme; }"
  apply() { nginx -t && systemctl reload nginx || { rm -f $CONF; echo "nginx rejected the new file; it was removed."; exit 1; }; }
  echo "server { listen 80; server_name $DOMAIN; $PROXY }" > $CONF; apply
  if certbot certonly --nginx -d "$DOMAIN" --deploy-hook "systemctl reload nginx"; then
    L=/etc/letsencrypt/live/$DOMAIN
    echo "server { listen 80; server_name $DOMAIN; return 301 https://\$host\$request_uri; }
server { listen 443 ssl; server_name $DOMAIN; ssl_certificate $L/fullchain.pem; ssl_certificate_key $L/privkey.pem; $PROXY }" > $CONF; apply
  else echo "WARNING: no HTTPS certificate. Run certbot before logging in."; fi
fi
echo "Open https://$DOMAIN"
