#!/usr/bin/env bash
set -euo pipefail
APP="${ORBIT_APP:-/opt/onyx-orbit}"
APP="$(readlink -f "${APP:?}")"
URL="${ORBIT_URL:-http://127.0.0.1:3000/settings}"
P=$(sed -n 's/^Environment=PORT=//p' /etc/systemd/system/onyx-orbit.service 2>/dev/null || true)
URL="${ORBIT_URL:-http://127.0.0.1:${P:-3000}/settings}"
SRC="$(dirname "$(readlink -f "$0")")"
[ "${APP:?}" != "/" ] && [ -f "${APP:?}/server.js" ] || { echo "No installation in $APP. Use install.sh."; exit 1; }
[ "$SRC" != "$APP" ] || { echo "Run this from the new version folder."; exit 1; }
BACK="${APP:?}-backups/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACK/code" "$BACK/data"
chmod 700 "${APP:?}-backups"
(cd "${APP:?}" && for f in *.js *.sh package.json public lib tools node_modules; do if [ -e "$f" ]; then cp -a "$f" "$BACK/code/"; fi; done)
echo "Saved the current version to $BACK"
command -v unzip >/dev/null || { apt-get update; apt-get install -y unzip; }
if [ -z "${ORBIT_SKIP_DOCKER:-}" ]; then docker build -t orbit-tools "$SRC/tools"; fi

if [ ! -d "$SRC/node_modules" ]; then
  command -v npm >/dev/null || apt-get install -y npm
  (cd "$SRC" && npm install --omit=dev)
fi

remove_code() { rm -rf "${APP:?}/public" "${APP:?}/lib" "${APP:?}/tools" "${APP:?}/node_modules"; rm -f "${APP:?}"/*.js "${APP:?}"/*.sh; }

systemctl stop onyx-orbit
for f in "${APP:?}"/data/*.json "${APP:?}"/data/orbit.db*; do if [ -f "$f" ]; then cp -a "$f" "$BACK/data/"; fi; done
remove_code
cp -a "$SRC"/*.js "$SRC"/*.sh "$SRC/package.json" "$SRC/public" "$SRC/lib" "$SRC/tools" "$SRC/node_modules" "${APP:?}/"
if [ -z "${ORBIT_SKIP_DOCKER:-}" ]; then bash "$APP/harden.sh"; fi
systemctl start onyx-orbit || true
for _ in $(seq 1 "${ORBIT_WAIT:-30}"); do
  sleep 1
  if curl -fsS --noproxy 127.0.0.1,localhost "$URL" > /dev/null 2>&1; then echo "Update finished."; exit 0; fi
done
echo "The new version did not start. Rolling back..."
systemctl stop onyx-orbit || true
remove_code
cp -a "$BACK/code/." "${APP:?}/"
if compgen -G "$BACK/data/*" > /dev/null; then rm -f "${APP:?}"/data/orbit.db*; cp -a "$BACK"/data/. "${APP:?}/data/"; fi
if [ ! -d "$BACK/code/lib" ] && [ -d "${APP:?}/data/servers" ]; then
  chown -R 1000:1000 "${APP:?}/data/servers"
  chmod 755 "${APP:?}/data/servers"/* 2>/dev/null || true
fi
systemctl start onyx-orbit
echo "Rolled back to the previous version."
exit 1
