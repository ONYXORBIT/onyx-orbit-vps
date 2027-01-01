#!/usr/bin/env bash
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
for c in curl jq docker iptables; do command -v $c >/dev/null || { apt-get update; apt-get install -y curl jq docker.io iptables; break; }; done
systemctl enable --now docker
umask 077
printf 'PANEL=%q\n' "$1" > /etc/onyx-node.env
key=$(curl -fsS -H "Authorization: Bearer $2" -d "{\"name\":\"$(hostname)\"}" "$1/node/join" | grep -o 'orbn_[a-f0-9]*' || true)
if [ -n "$key" ]; then printf 'Authorization: Bearer %s\n' "$key" > /etc/onyx-node.header
elif [ ! -s /etc/onyx-node.header ]; then echo "This command expired. Make a new one."; exit 1; fi
cat > /usr/local/bin/onyx-node <<'AGENT'
#!/usr/bin/env bash
. /etc/onyx-node.env
mem() { awk -v k="$1:" '$1==k{printf "%.0f", $2*1024}' /proc/meminfo; }
states='{}' logs='{}' ack='{}' results='{}' fin='{}'
box() {
  timeout 300 docker run --rm -i --network none --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --memory 256m -v "$dir:/d" -v "$bk:/b" -w /d alpine:3.20 sh -c "$1" sh "${@:2}"
}
blob() {
  local t url="$PANEL/node/blob?id=$2" rc=0
  t=$(mktemp /var/lib/onyx-node/.blob.XXXXXX) || return 1
  case $1 in
    put) curl -fsS -m 3600 -H @/etc/onyx-node.header -o "$t" "$url" && box 'mkdir -p "$(dirname "./$1")" && cat > "./$1" && echo Uploaded.' "$3" < "$t" || rc=1 ;;
    get) box '[ -f "./$1" ] && cat -- "./$1"' "$3" > "$t" && curl -fsS -m 3600 -H @/etc/onyx-node.header -X POST -T "$t" "$url" >/dev/null && echo Ready. || rc=1 ;;
    export) box 'tar czf - .' "" > "$t" && curl -fsS -m 3600 -H @/etc/onyx-node.header -X POST -T "$t" "$url" >/dev/null && echo Exported. || rc=1 ;;
    import) curl -fsS -m 3600 -H @/etc/onyx-node.header -o "$t" "$url" && box 'cat > /b/.import && tar tzf /b/.import >/dev/null && find . -mindepth 1 -delete && tar xzf /b/.import && rm /b/.import && echo Imported.' "" < "$t" || rc=1 ;;
  esac
  rm -f "$t"; return $rc
}
files() {
  local o n op path out ok f=/var/lib/onyx-node/.$id.res
  bk=/var/lib/onyx-node/.backups/$id
  while read -r o; do
    n=$(jq -r .n <<<"$o"); op=$(jq -r .op <<<"$o"); path=$(jq -r .path <<<"$o")
    [ "$n" -gt "$(jq -r '.n // 0' "$f" 2>/dev/null || echo 0)" ] || continue
    mkdir -p "$dir" "$bk"; chown 1000:1000 "$dir" "$bk"
    ok=true
    case $op in
      list) out=$(box 'ls -1Ap -- "./$1" | head -n 500' "$path" 2>&1) || ok=false ;;
      read) out=$(box '[ -f "./$1" ] && [ "$(wc -c < "./$1")" -le 20000 ] && cat -- "./$1" || { echo "Not a file, or too large."; exit 1; }' "$path" 2>&1) || ok=false ;;
      save) out=$(jq -j .text <<<"$o" | box 'cat > "./$1" && echo Saved.' "$path" 2>&1) || ok=false ;;
      remove) out=$(box 'rm -rf -- "./$1" && echo Removed.' "$path" 2>&1) || ok=false ;;
      mkdir) out=$(box 'mkdir -- "./$1" && echo Created.' "$path" 2>&1) || ok=false ;;
      move) out=$(box '[ ! -e "./$2" ] && mv -- "./$1" "./$2" && echo Moved. || { echo "Could not move. Does the target exist?"; exit 1; }' "$path" "$(jq -r .text <<<"$o")" 2>&1) || ok=false ;;
      extract) out=$(box 'cd "$(dirname "./$1")" && f=$(basename "$1") && case $f in *.zip) unzip -o -q "./$f";; *.tar|*.tar.gz|*.tgz) tar xf "./$f";; *) echo "Not a zip or tar file."; exit 1;; esac && echo Extracted.' "$path" 2>&1) || ok=false ;;
      put|get|export|import) out=$(blob "$op" "$(jq -r .text <<<"$o")" "$path" 2>&1) || ok=false ;;
      backup) out=$(box 'f=$(date +%Y%m%d-%H%M%S).tar.gz; tar czf "/b/$f" . && echo "$f" && ls -1 /b | sort -r | tail -n +6 | while read x; do rm "/b/$x"; done' "" 2>&1) || ok=false ;;
      backups) out=$(box 'ls -1 /b' "" 2>&1) || ok=false ;;
      restore) out=$(box 'tar tzf "/b/$1" >/dev/null && find . -mindepth 1 -delete && tar xzf "/b/$1" && echo Restored.' "$path" 2>&1) || ok=false ;;
      *) out=Unknown; ok=false ;;
    esac
    jq -nc --argjson n "$n" --argjson ok "$ok" --arg out "$out" '{n:$n,ok:$ok,out:$out}' > "$f"
  done < <(jq -c '.ops[]?' <<<"$s")
  [ -s "$f" ] || return 0
  results=$(jq -c --arg i "$id" --slurpfile r "$f" '.[$i]=$r[0]' <<<"$results")
  fin=$(jq -c --arg i "$id" --slurpfile r "$f" '.[$i]=$r[0].n' <<<"$fin")
}
apply() {
  local s=$1 id want rev name dir have st args env cmd
  id=$(jq -r .id <<<"$s"); want=$(jq -r .want <<<"$s"); rev=$(jq -r .rev <<<"$s")
  [[ $id =~ ^[a-f0-9]+$ ]] || return 0
  name=onyx-$id; dir=/var/lib/onyx-node/$id
  read -r have st < <(docker inspect -f '{{index .Config.Labels "rev"}} {{.State.Status}}' $name 2>/dev/null) || true
  if [ "$want" = deleted ]; then docker rm -f $name >/dev/null 2>&1; rm -rf "$dir"; st=deleted
  elif [ "$want" = stopped ]; then [ "$st" = running ] && docker stop $name >/dev/null; st=stopped
  elif [ "$have" != "$rev" ]; then
    mkdir -p "$dir"; chown 1000:1000 "$dir"; docker rm -f $name >/dev/null 2>&1
    while read -r f; do
      [[ $f =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]] || continue
      [ -e "$dir/$f" ] || [ -L "$dir/$f" ] || { jq -j --arg f "$f" '.seed[$f]' <<<"$s" | setpriv --reuid=1000 --regid=1000 --clear-groups tee "$dir/$f" >/dev/null; }
    done < <(jq -r '.seed | keys[]' <<<"$s")
    mapfile -t env < <(jq -r '.env[] | "-e", .' <<<"$s")
    mapfile -d '' -t cmd < <(jq -j '.cmd[] | . + "\u0000"' <<<"$s")
    mapfile -t args < <(jq -r '"--memory", "\(.memory)m", "--cpus", "\(.cpus)", "-p", "\(.port):\(.inner)", if .udp then "-p", "\(.port):\(.inner)/udp" else empty end, "-v", "/var/lib/onyx-node/\(.id):\(.dir)", "-w", .dir, "\(.image)"' <<<"$s")
    local image=${args[-1]}; unset 'args[-1]'
    if docker run -d -i --init --name $name --label rev=$rev --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --pids-limit 1000 "${args[@]}" "${env[@]}" "$image" "${cmd[@]}" >/dev/null; then st=running; else st=failed; fi
  fi
  local seq=/var/lib/onyx-node/.$id.seq last n line out
  mkdir -p /var/lib/onyx-node
  last=$(cat "$seq" 2>/dev/null || echo 0)
  if [ "$st" = running ]; then
    while read -r n line; do
      [[ $n =~ ^[0-9]+$ ]] && (( n > last )) || continue
      printf '%s\n' "$line" | timeout -s KILL 1 docker attach --sig-proxy=false $name >/dev/null 2>&1
      last=$n; echo $n > "$seq"
    done < <(jq -r '.cmds[]? | "\(.n) \(.text)"' <<<"$s")
  fi
  ack=$(jq -c --arg i "$id" --arg v "$last" '.[$i]=$v' <<<"$ack")
  out=$(docker logs --tail 60 $name 2>&1 | sed 's/\x1b\[[0-9;?]*[A-Za-z]//g' | tail -c 4000)
  if [ "$st" = deleted ]; then rm -rf "$seq" /var/lib/onyx-node/.$id.res /var/lib/onyx-node/.backups/$id; out=; else files; fi
  logs=$(jq -c --arg i "$id" --arg v "$out" '.[$i]=$v' <<<"$logs")
  states=$(jq -c --arg i "$id" --arg v "${st:-failed}" '.[$i]=$v' <<<"$states")
}
while true; do
  iptables -C DOCKER-USER -d 169.254.169.254 -j DROP 2>/dev/null || iptables -I DOCKER-USER -d 169.254.169.254 -j DROP
  read -r total free < <(df -B1 --output=size,avail / | tail -1)
  body="{\"arch\":\"$(uname -m)\",\"kernel\":\"$(uname -r)\",\"agent\":\"1.0\",\"load\":$(cut -d' ' -f1 /proc/loadavg),\"cpus\":$(nproc),\"memTotal\":$(mem MemTotal),\"memFree\":$(mem MemAvailable),\"diskTotal\":$total,\"diskFree\":$free}"
  reply=$(printf '%s\n%s\n%s\n%s\n%s\n%s' "$body" "$states" "$logs" "$ack" "$results" "$fin" | jq -cs '.[0] + {servers: .[1], logs: .[2], ack: .[3], results: .[4], done: .[5]}' | curl -fsS -m 10 -H @/etc/onyx-node.header --data-binary @- "$PANEL/node/heartbeat" || true)
  states='{}' logs='{}' ack='{}' results='{}' fin='{}'
  while read -r s; do apply "$s"; done < <(jq -c '.servers[]?' <<<"$reply")
  sleep 1
done
AGENT
chmod 700 /usr/local/bin/onyx-node
printf '[Unit]\nAfter=network-online.target\n[Service]\nExecStart=/usr/local/bin/onyx-node\nRestart=always\n[Install]\nWantedBy=multi-user.target\n' > /etc/systemd/system/onyx-node.service
systemctl daemon-reload
systemctl enable onyx-node
systemctl restart onyx-node
echo "Connected. The node will appear online in the panel."
