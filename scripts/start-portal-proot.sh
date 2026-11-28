#!/usr/bin/env bash
# Adaptasi PRoot: jalankan Portal App langsung di dalam Debian PRoot.
# Tidak memanggil `proot-distro login` bertingkat.
set -euo pipefail

PROJECT_DIR="${PORTAL_DIR:-/root/statmon-server}"
LOCK_FILE="${PORTAL_LOCK:-/root/portal-app.lock}"
LOG_FILE="${PORTAL_LOG:-/root/portal-app.log}"
PORT="${PORT:-8080}"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi

# 127.0.0.1:8080 = 0100007F:1F90 di /proc/net/tcp
HEX_PORT=$(printf '%04X' "$PORT")
if awk -v hp="0100007F:${HEX_PORT}" '$2 == hp && $4 == "0A" { found=1 } END { exit !found }' /proc/net/tcp 2>/dev/null; then
  exit 0
fi

cd "$PROJECT_DIR"
set -a
if [ -f .env ]; then
  # shellcheck disable=SC1091
  source .env
fi
set +a
setsid nohup .venv/bin/uvicorn backend.main:app \
  --host "${HOST:-127.0.0.1}" --port "${PORT:-8080}" \
  >>"$LOG_FILE" 2>&1 < /dev/null &

echo "Portal App start (PID $!), log: $LOG_FILE"
