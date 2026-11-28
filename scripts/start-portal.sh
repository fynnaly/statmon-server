#!/data/data/com.termux/files/usr/bin/bash
# Start Portal App inside proot-distro Debian with flock single-instance lock.
# Dijalankan dari Termux host.

set -euo pipefail

PROJECT_DIR="${PORTAL_DIR:-$HOME/portal-app}"
LOCK_FILE="${TMPDIR:-/data/data/com.termux/files/usr/tmp}/portal-app.lock"
LOG_FILE="$HOME/portal-app.log"
PORT="${PORT:-8080}"

mkdir -p "$(dirname "$LOCK_FILE")"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi

# Cek apakah 127.0.0.1:8080 (hex 0100007F:1F90) sudah listen di /proc/net/tcp
HEX_PORT=$(printf '%04X' "$PORT")
if awk -v hp="0100007F:${HEX_PORT}" '$2 == hp && $4 == "0A" { found=1 } END { exit !found }' /proc/net/tcp 2>/dev/null; then
  exit 0
fi

# Aktifkan wake-lock agar Android tidak mematikan proses panel
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

setsid nohup proot-distro login debian -- bash -lc \
  "cd '${PROJECT_DIR}' && [ -f .env ] && set -a && source .env && set +a; exec uvicorn backend.main:app --host 127.0.0.1 --port '${PORT}'" \
  >>"$LOG_FILE" 2>&1 < /dev/null &
