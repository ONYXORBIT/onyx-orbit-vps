#!/usr/bin/env bash
# Hard disk limit for one local server. Usage: sudo bash quota.sh SERVER_ID SIZE_MB | sudo bash quota.sh SERVER_ID off
# Run "off" before deleting the server. Try on a test server first.
set -euo pipefail
id="${1:?server id}"; size="${2:?size in MB or off}"; [[ $id =~ ^[a-f0-9]+$ ]] || exit 1
data=/opt/onyx-orbit/data; dir=$data/servers/$id; img=$data/quota/$id.img
docker stop "orbit-$id" >/dev/null 2>&1 || true
mkdir -p "$data/quota"
if [ "$size" = off ]; then
  mountpoint -q "$dir" || { echo "No limit on this server."; exit 1; }
  new=$(mktemp -d "$dir.XXXX"); cp -a "$dir/." "$new/"; chown --reference="$dir" "$new"; chmod --reference="$dir" "$new"
  umount "$dir"; sed -i "\|^$img |d" /etc/fstab; rmdir "$dir"; mv "$new" "$dir"; mv "$img" "$img.old"; echo "Limit removed."; exit 0
fi
[[ $size =~ ^[0-9]+$ ]] && [ -d "$dir" ] && ! mountpoint -q "$dir" && [ ! -e "$img" ] || { echo "Bad size, missing server, or already limited."; exit 1; }
used=$(du -sm "$dir" | cut -f1); (( size > used + used / 10 + 32 )) || { echo "Too small: ${used} MB used."; exit 1; }
fallocate -l "${size}M" "$img"; mkfs.ext4 -q -F -m 0 "$img"
tmp=$(mktemp -d); mount -o loop "$img" "$tmp"; rmdir "$tmp/lost+found"
cp -a "$dir/." "$tmp/"; chown --reference="$dir" "$tmp"; chmod --reference="$dir" "$tmp"
diff -rq --no-dereference "$dir" "$tmp"; umount "$tmp"; rmdir "$tmp"
mv "$dir" "$dir.before-quota"; mkdir "$dir"
echo "$img $dir ext4 loop,nofail 0 0" >> /etc/fstab; mount "$dir"
echo "Limit set. Original files kept in $dir.before-quota"
