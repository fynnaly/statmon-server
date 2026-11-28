#!/data/data/com.termux/files/usr/bin/bash
# Watchdog loop di Termux host untuk menjaga Portal App tetap hidup.
# Wajib jalan di Termux host (bukan di dalam PRoot).

set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
START_SCRIPT="${SCRIPT_DIR}/start-portal.sh"
LOCK_FILE="${TMPDIR:-/data/data/com.termux/files/usr/tmp}/portal-watchdog.lock"
PORT="${PORT:-8080}"
INTERVAL="${WATCHDOG_INTERVAL:-30}"
HEX_PORT=$(printf '%04X' "$PORT")

mkdir -p "$(dirname "$LOCK_FILE")"
exec 8>"$LOCK_FILE"
if ! flock -n 8; then
  exit 0
fi

while true; do
  if ! awk -v hp="0100007F:${HEX_PORT}" '$2 == hp && $4 == "0A" { found=1 } END { exit !found }' /proc/net/tcp 2>/dev/null; then
    bash "$START_SCRIPT" || true
  fi
  sleep "$INTERVAL"
done
