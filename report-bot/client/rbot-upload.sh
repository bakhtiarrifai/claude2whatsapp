#!/usr/bin/env bash
# Upload a report bundle to report-bot.  rbot-upload.sh <report-name> <bundle-folder> [bundle-id]
# Env: RBOT_SERVER (default report-server, an ssh host alias), RBOT_SEND_NOW=1 to send immediately instead of waiting for the timer.
# On the server itself (no ssh), it copies locally.
set -euo pipefail
report=$1 src=$2 id=${3:-$(date +%F_%H%M%S)} server=${RBOT_SERVER:-report-server}
[[ $report =~ ^[a-z0-9][a-z0-9-]{1,40}$ ]] || { echo "bad report name" >&2; exit 2; }
[[ $id =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$ ]] || { echo "bad bundle id" >&2; exit 2; }
src=$(cd "$src" && pwd)
[ -f "$src/manifest.json" ] || { echo "manifest.json not found in $src" >&2; exit 2; }
tmp="report-bot/outbox/$report/.upload-$id" dst="report-bot/outbox/$report/$id"
finish="[ ! -e '$dst' ] && mv -T '$tmp' '$dst' && python3 report-bot/bin/rbot validate '$dst' && touch '$dst/READY' || { echo 'DITOLAK: id bundle sudah ada atau bundle tidak valid' >&2; rm -rf '$tmp'; exit 1; }"
if [ "$server" = local ]; then
  cd ~ && mkdir -p "$tmp" && chmod 700 "report-bot/outbox/$report" && cp -p "$src"/* "$tmp"/ && eval "$finish"
  [ "${RBOT_SEND_NOW:-}" = 1 ] && python3 report-bot/bin/rbot send "$dst"
else
  ssh "$server" "mkdir -p '$tmp' && chmod 700 report-bot/outbox/$report"
  scp -q "$src"/* "$server:$tmp/"
  ssh "$server" "$finish"
  [ "${RBOT_SEND_NOW:-}" = 1 ] && ssh "$server" "python3 report-bot/bin/rbot send '$dst'"
fi
echo "READY: $dst (dispatcher sends within ~2 min)"
