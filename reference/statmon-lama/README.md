# Referensi: Statmon lama

Folder ini adalah **salinan read-only** dari panel Statmon lama yang masih jalan di server:

- Lokasi asli: `/root/statmon`
- Service: `http://127.0.0.1:8787` (Tailscale `https://server.pardus-tint.ts.net:8787`)
- Status saat salinan dibuat: sehat (`/api/health` → 200)

## Isi

- `index.html` — UI dashboard (Chart.js, tema gelap/terang, sidebar, kartu metrik)
- `login.html` — halaman login cookie-based
- `app.py` — backend stdlib `http.server` (referensi endpoint: `/api/stats`, `/api/history`, `/api/events`, `/api/battery`, `/api/gov`)
- `vendor/` — CSS/JS/font lokal (zero CDN)

## Tujuan

Dipakai **hanya sebagai referensi UI dan kontrak endpoint** untuk pengembangan Portal App di repo ini.
Jangan dijalankan dari folder ini dan jangan dianggap sebagai kode produksi — source of truth tetap `/root/statmon` di server.

Tidak ada perubahan pada service lama.
