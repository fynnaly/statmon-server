# AGENT.md

## Proyek
Portal App: panel kontrol server untuk Android (Termux + proot-distro, device root).
Dokumen sumber: `docs/PLAN.md` (visi produk), `docs/SPEC.md` (spesifikasi teknis), `docs/DESIGN_FULL.md` (arsitektur & perancangan lengkap), `docs/ARCHITECTURE.md` (struktur folder & urutan agent), `docs/STATMON-TOOLS.md` (fakta PRoot, CPU `ps`, SSH 8024, cache/warmer), `DESIGN.md` (arah UI), `docs/Android-Root-Component-API.md` (jembatan hardware root).

## Status
Seluruh 19 Step (`docs/ARCHITECTURE.md` Tahap 0–6) dan 25 item checklist `docs/BUILD-PLAN.md` telah diimplementasikan (backend FastAPI + SQLite + PTY/tmux/SSH8024, frontend Vanilla JS ES Modules + font lokal, hardening headers, dan script Termux). Stack resmi: Python 3.13 + FastAPI + Uvicorn + SQLite3 stdlib (nol build native). Lihat peta arsitektur di `docs/ARCHITECTURE.md`.

## Aturan kerja
- Semua fitur baru harus punya nomor modul (M0-M9) yang jelas di `docs/SPEC.md`.
- UI baru wajib ikut `DESIGN.md`; mockup acuan tunggal ada di `sketches/007-console/index.html`.
- Ubah spec dulu, baru kode. Spec adalah sumber kebenaran.
- Panel bersifat read-only terhadap app pengguna: baca file, `/proc`, log; kirim sinyal untuk start/stop.
  Jangan pernah mengubah isi folder app kecuali lewat fitur M1 (registry) atau M6 (deploy).
- App pengguna harus tetap jalan walau panel mati → proses dijalankan detached (tmux/supervisor).
- Console wajib lewat PTY asli, bukan pipe. Ctrl+C = byte `0x03`, bukan kill.
- Port panel default `127.0.0.1:8080`; jangan bind ke `0.0.0.0` tanpa alasan eksplisit.

## Konvensi
- Bahasa dokumen: Indonesia. Bahasa kode/identifier: Inggris.
- Slug app: `^[a-z0-9][a-z0-9-]{1,31}$`, dipakai sebagai nama tmux session `portal-<slug>`.
- Nama tabel & kolom DB: `snake_case`.
- Endpoint REST: `/api/<resource>`; event real-time: `/ws/<channel>`.

## Perintah
- Buat venv & install dev deps: `python -m venv .venv && pip install -e ".[dev]"`
- Jalankan server dev: `uvicorn backend.main:app --host 127.0.0.1 --port 8080 --reload`
- Jalankan unit test: `pytest`
- Cek lint & format: `ruff check .`

## Skills:
Semua skill berada di `.agents/skills`, untuk global di `.agents/skills/README.md`.
- `branch-release-workflow` (`.agents/skills/branch-release-workflow/SKILL.md`): wajib diikuti untuk pemisahan branch `master` (produksi), `dev` (uji coba), dan branch fitur (`* -> dev -> master`).