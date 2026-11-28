# ADAPTASI-PROOT.md — Catatan Adaptasi Device

> Branch: `feat/adaptasi-proot` (dari `dev`). Lokasi: `/root/statmon-server`.

## Lingkungan

- Infinix X650C · Android 9 · PRoot Debian 13 trixie · `aarch64`
- Python 3.13.5, pip 25.1.1
- Bind: `127.0.0.1:8080` (port 443/8443/10000 dipakai service lama)
- Jembatan Android: SSH `127.0.0.1:8024` (grup A/B/C sesuai `docs/STATMON-TOOLS.md`)

## Yang diubah

1. `.env` (mode `600`) dibuat dari `.env.example`:
   - `APPS_ROOT=/root/apps`
   - `DB_PATH=/root/statmon-server/portal.db`
   - `HOST=127.0.0.1`, `PORT=8080`
   - `SECRET_KEY` generated lokal (tidak pernah dicetak/disimpan di chat)
2. `scripts/start-portal-proot.sh` — adaptasi `start-portal.sh`:
   - tidak memanggil `proot-distro login debian` bertingkat
   - `flock` + cek `127.0.0.1:8080` lewat `/proc/net/tcp`
   - `setsid nohup .venv/bin/uvicorn ...` dengan log `/root/portal-app.log`
3. Supervisor server: `/root/start-portal.sh` → script di atas.

## Verifikasi

- `python -m venv .venv && pip install -i https://pypi.org/simple -e . && pip install pytest`
- `.venv/bin/pytest -q` → **59 passed**
- `bash /root/start-portal.sh`
- `curl http://127.0.0.1:8080/api/health` → `{"status":"ok","ok":true,"version":"0.1.0"}`
- `curl http://127.0.0.1:8080/api/setup` → `{"setup_required":true}`

## Catatan

- Setup wizard **selesai**: admin pertama `admin` dibuat lewat browser vault. Endpoint `/api/setup` sekarang `{"setup_required":false}` dan terkunci permanen. Kredensial tersimpan di vault Hermes dengan label **Portal App** (origin `http://127.0.0.1:8080`).
- Akses Tailnet aktif: `tailscale serve --bg --https=8444 http://127.0.0.1:8080` →
  `https://server.pardus-tint.ts.net:8444` (tailnet only, **bukan Funnel**). 443/8443/10000 tidak disentuh.
- `ruff` gagal diunduh karena timeout jaringan; tidak dipakai untuk verifikasi di sini.
