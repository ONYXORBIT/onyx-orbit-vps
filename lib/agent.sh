#!/usr/bin/env bash
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
command -v curl >/dev/null || { apt-get update; apt-get install -y curl; }
umask 077
printf 'PANEL=%q\n' "$1" > /etc/onyx-node.env
key=$(curl -fsS -H "Authorization: Bearer $2" -d "{\"name\":\"$(hostname)\"}" "$1/node/join" | grep -o 'orbn_[a-f0-9]*' || true)
if [ -n "$key" ]; then printf 'Authorization: Bearer %s\n' "$key" > /etc/onyx-node.header
elif [ ! -s /etc/onyx-node.header ]; then echo "This command expired. Make a new one."; exit 1; fi
cat > /usr/local/bin/onyx-node <<'AGENT'
#!/usr/bin/env bash
. /etc/onyx-node.env
mem() { awk -v k="$1:" '$1==k{printf "%.0f", $2*1024}' /proc/meminfo; }
while true; do
  read -r total free < <(df -B1 --output=size,avail / | tail -1)
  curl -fsS -m 10 -H @/etc/onyx-node.header -d "{\"arch\":\"$(uname -m)\",\"kernel\":\"$(uname -r)\",\"agent\":\"1.0\",\"load\":$(cut -d' ' -f1 /proc/loadavg),\"cpus\":$(nproc),\"memTotal\":$(mem MemTotal),\"memFree\":$(mem MemAvailable),\"diskTotal\":$total,\"diskFree\":$free}" "$PANEL/node/heartbeat" >/dev/null || true
  sleep 10
done
AGENT
chmod 700 /usr/local/bin/onyx-node
printf '[Unit]\nAfter=network-online.target\n[Service]\nExecStart=/usr/local/bin/onyx-node\nRestart=always\n[Install]\nWantedBy=multi-user.target\n' > /etc/systemd/system/onyx-node.service
systemctl daemon-reload
systemctl enable onyx-node
systemctl restart onyx-node
echo "Connected. The node will appear online in the panel."
