#!/data/data/com.termux/files/usr/bin/bash
# Installer Portal App untuk Termux host + proot-distro Debian.

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SSH_DIR="$HOME/.ssh"
HOST_KEY="$SSH_DIR/host_termux"

echo "[1/5] Memasang paket Termux host (openssh, tmux)..."
pkg update -y && pkg install -y openssh tmux

echo "[2/5] Menyiapkan SSH key bridge ke port 8024..."
mkdir -p "$SSH_DIR"
chmod 700 "$SSH_DIR"
if [ ! -f "$HOST_KEY" ]; then
  ssh-keygen -t ed25519 -N "" -f "$HOST_KEY"
fi
touch "$SSH_DIR/authorized_keys"
chmod 600 "$SSH_DIR/authorized_keys"
grep -qxF "$(cat "${HOST_KEY}.pub")" "$SSH_DIR/authorized_keys" || cat "${HOST_KEY}.pub" >> "$SSH_DIR/authorized_keys"

echo "[3/5] Menyalin key ke PRoot Debian dan menginstal dependensi Python..."
proot-distro login debian -- bash -lc "
  mkdir -p /root/.ssh /root/apps && chmod 700 /root/.ssh
  cp '${HOST_KEY}' /root/.ssh/host_termux && chmod 600 /root/.ssh/host_termux
  apt-get update && apt-get install -y tmux git python3 python3-pip
  pip3 install --break-system-packages fastapi 'uvicorn[standard]' httpx watchdog jsonschema
"

echo "[4/5] Menyiapkan .env jika belum ada..."
if [ ! -f "${PROJECT_DIR}/.env" ]; then
  SECRET=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
  sed "s|ganti-dengan-secret-key-acak-minimal-32-karakter|${SECRET}|" "${PROJECT_DIR}/.env.example" > "${PROJECT_DIR}/.env"
  chmod 600 "${PROJECT_DIR}/.env"
fi

echo "[5/5] Mendaftarkan watchdog di ~/.bashrc..."
chmod +x "${PROJECT_DIR}/scripts/start-portal.sh" "${PROJECT_DIR}/scripts/watchdog.sh"
BASHRC_LINE="nohup bash '${PROJECT_DIR}/scripts/watchdog.sh' >/dev/null 2>&1 &"
grep -qxF "$BASHRC_LINE" "$HOME/.bashrc" 2>/dev/null || echo "$BASHRC_LINE" >> "$HOME/.bashrc"

echo ""
echo "Instalasi selesai. Langkah manual Tailscale (port 8444, jangan timpa 443):"
echo "  tailscale serve --bg --https=8444 http://127.0.0.1:8080"
echo "Jalankan panel sekarang dengan:"
echo "  bash '${PROJECT_DIR}/scripts/start-portal.sh'"
