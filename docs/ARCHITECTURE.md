# ARCHITECTURE.md — Rancangan Struktur & Step-by-Step untuk Agent

> Dokumen ini melengkapi `docs/BUILD-PLAN.md` dan `docs/SPEC.md` dengan arsitektur **3-layer + Native ES Modules** agar proyek mudah dikelola, mudah dikembangkan, dan ramah bagi AI Coding Agent.
> Stack resmi: **Python 3.13 + FastAPI + Uvicorn + SQLite3 stdlib** (backend) dan **Vanilla JS + Native ES Modules + xterm.js** (frontend, nol build step).

---

## 1. Prinsip Desain "Agent-Friendly"

1. **Pisahkan `infra/` (OS/Hardware) dari `services/` (Logika Bisnis):**
   Lingkungan pengembangan (Windows/Linux standar) tidak memiliki `proot`, `tmux`, atau Magisk `ssh 8024`. Dengan mengisolasi pemanggilan OS (`subprocess`, `/proc`, `os.forkpty()`, SSH) ke `backend/infra/`, seluruh logika bisnis di `services/` bisa diuji otomatis memakai *mock* di `pytest`.
2. **Satu File = Satu Tanggung Jawab (< 250–300 Baris):**
   Hindari file monolitik. Di frontend, gunakan **Native ES Modules** (`<script type="module">`) sehingga tetap nol build step tetapi terpecah per halaman dan komponen. Agent cukup membaca dan mengedit satu file kecil per tugas.
3. **Fondasi Bersama Dibangun di Awal (`core/events.py`, `core/audit.py`):**
   Event bus internal dan helper audit dibuat di Tahap 0 agar modul Registry, Process Control, Metrics, Logs, dan Alerts bisa langsung menggunakannya tanpa refactor ulang.
4. **Contract-First & Self-Verifiable:**
   Setiap tahap memiliki target verifikasi (`pytest` atau `curl`) yang wajib lulus sebelum lanjut ke tahap berikutnya.

---

## 2. Struktur Folder Proyek

```text
portal-app/
├── AGENT.md                        # Peta utama untuk agent (aturan, perintah test/run, status fase)
├── DESIGN.md                       # Token warna, tipografi, aturan UI
├── pyproject.toml                  # Daftar dependensi, konfigurasi ruff (linter) & pytest
├── .env.example                    # Template env (APPS_ROOT, DB_PATH, PORT, SECRET_KEY)
│
├── docs/                           # Sumber kebenaran (SPEC, DESIGN_FULL, BUILD-PLAN, ARCHITECTURE)
├── sketches/                       # Acuan visual (007-console)
│
├── backend/
│   ├── __init__.py
│   ├── main.py                     # Entry point FastAPI: lifespan, middleware, mount router & static
│   │
│   ├── core/                       # Fondasi lintas modul (stabil, jarang berubah)
│   │   ├── config.py               # Env loader & validasi settings (SECRET_KEY, APPS_ROOT, dll)
│   │   ├── database.py             # Koneksi SQLite (WAL mode) + migration runner
│   │   ├── security.py             # scrypt hash, SHA-256 session token, rate limiter, auth deps
│   │   ├── events.py               # Async pub/sub event bus internal (jembatan ke /ws/events)
│   │   └── audit.py                # Helper tulis log ke tabel audit
│   │
│   ├── migrations/                 # Skema SQL berurutan (001_init.sql, 002_xxx.sql, ...)
│   │   └── 001_init.sql
│   │
│   ├── infra/                      # Adapter ke OS/Android (mudah di-mock saat unit test)
│   │   ├── tmux.py                 # Wrapper start/stop/has-session/list-panes (shell=False)
│   │   ├── pty_bridge.py           # os.forkpty(), resize TIOCSWINSZ, ring buffer 2000 baris
│   │   ├── proc_reader.py          # Parser /proc/stat, /proc/meminfo, /proc/net/dev, /proc/<pid>
│   │   └── android_ssh.py          # Whitelist SSH ke 127.0.0.1:8024 (termux-battery, su -c)
│   │
│   ├── models/                     # Pydantic schemas (request/response contract per domain)
│   │   ├── auth.py
│   │   ├── user.py
│   │   ├── app.py
│   │   ├── metrics.py
│   │   ├── log.py
│   │   ├── alert.py
│   │   └── deploy.py
│   │
│   ├── services/                   # Logika bisnis murni (tidak tahu detail HTTP/WS)
│   │   ├── auth_service.py
│   │   ├── user_service.py
│   │   ├── registry_service.py     # Scan APPS_ROOT + validasi JSON Schema manifest.json
│   │   ├── process_service.py      # Start/stop/restart + crash detection poller
│   │   ├── metrics_service.py      # Collector 10s + rollup (raw -> hour -> day)
│   │   ├── log_service.py          # Tailer, parser level, rotasi harian, gzip, purge
│   │   ├── alert_service.py        # Subscriber events, rule evaluation, dedup
│   │   └── deploy_service.py       # Git pull, auto-rollback, history
│   │
│   └── routers/                    # Tipis: validasi input, auth guard, panggil service
│       ├── health.py               # GET /api/health
│       ├── setup.py                # POST /api/setup + guard middleware
│       ├── auth.py                 # /api/auth/*
│       ├── users.py                # /api/users/*
│       ├── apps.py                 # /api/apps/* (M1)
│       ├── system.py               # /api/system/* & /api/apps/{slug}/stats (M2)
│       ├── logs.py                 # /api/logs (M4)
│       ├── alerts.py               # /api/alerts/* (M5)
│       ├── deployments.py          # /api/deployments & /api/apps/{slug}/deploy|rollback (M6)
│       ├── proxy.py                # /p/{slug}/{path} reverse proxy preview (M6.3)
│       ├── audit.py                # /api/audit (admin only)
│       └── ws.py                   # /ws/events & /ws/console/{slug}
│
├── frontend/                       # Vanilla JS + Native ES Modules (nol build step)
│   ├── index.html                  # Shell utama SPA
│   └── static/
│       ├── fonts/                  # lexend-latin.woff2 & material-symbols-outlined.ttf
│       ├── vendor/                 # xterm.js & xterm.css (lokal/offline)
│       ├── css/
│       │   ├── tokens.css          # CSS custom properties Gelap/Terang dari DESIGN.md
│       │   ├── base.css            # Reset, tipografi Lexend, layout rail/topbar/bottom-nav
│       │   └── components.css      # Tabel, kartu, strip metrik, drawer konsol, states
│       └── js/
│           ├── main.js             # Bootstrap app, init theme, cek /api/auth/me
│           ├── router.js           # Hash router (#/overview, #/apps, #/logs, dst.)
│           ├── api.js              # Fetch wrapper (handle 401 -> login, 503 -> setup, error)
│           ├── ws.js               # Client /ws/events + auto-reconnect
│           ├── components/         # Komponen UI reusable (svg-chart, console-drawer, state-view)
│           └── pages/              # 1 file per layar (login, setup, overview, apps, logs, ...)
│
├── tests/                          # Cerminan struktur backend/
│   ├── conftest.py                 # Fixture DB temp, TestClient, mock infra
│   ├── test_auth_setup.py
│   ├── test_users.py
│   ├── test_registry_process.py
│   ├── test_metrics_alerts.py
│   ├── test_logs.py
│   └── test_deployments.py
│
└── scripts/                        # Dijalankan di Termux host & PRoot
    ├── install.sh
    ├── start-portal.sh             # flock + setsid nohup proot-distro ... uvicorn
    └── watchdog.sh                 # Loop 30s di Termux host
```

---

## 3. Rancangan Step-by-Step dari Awal

Urutan eksekusi: **Fondasi + Keamanan -> Sistem & Real-time -> Observability -> Deploy -> Frontend -> Hardening**.

### Tahap 0 — Fondasi & Harness Agent
> Tujuan: Menyiapkan kerangka, database, dan alat uji agar setiap kode baru bisa langsung dites otomatis.

1. **Scaffold Project & Tooling**
   - Buat struktur folder di atas dan `pyproject.toml` (dependencies: `fastapi`, `uvicorn[standard]`, `httpx`, `jsonschema`; dev-dependencies: `pytest`, `ruff`).
   - Perbarui bagian `## Perintah` di `AGENT.md` dengan command baku (`uvicorn backend.main:app --reload`, `pytest`, `ruff check .`).
2. **Core Config & Database (`core/config.py`, `core/database.py`, `migrations/001_init.sql`)**
   - Baca `APPS_ROOT`, `DB_PATH`, `PORT`, `SECRET_KEY`.
   - Aktifkan SQLite `PRAGMA journal_mode=WAL;` dan `PRAGMA foreign_keys=ON;`.
   - Buat `001_init.sql` untuk semua tabel (`users`, `sessions`, `apps`, `metrics`, `log_index`, `log_files`, `alerts`, `deployments`, `audit`, `settings`).
3. **Core Event Bus & Audit (`core/events.py`, `core/audit.py`)**
   - Pub/sub async sederhana di memori (`publish(event_type, payload)` & `subscribe()`).
   - Helper `record_audit(db, actor_id, action, target, detail)`.
4. **Health Endpoint & Test Harness (`main.py`, `routers/health.py`, `tests/conftest.py`)**
   - Pasang `GET /api/health` -> `{"status": "ok", "version": "0.1.0"}`.
   - **Verifikasi Agent:** Jalankan `pytest` untuk test health check dan migrasi DB pada database sementara.

---

### Tahap 1 — Gatekeeper (Auth, Setup Wizard, & Users)
> Tujuan: Mengunci seluruh API sebelum fitur sensitif (`tmux`, PTY, deploy) dibangun.

5. **Security & Auth (`core/security.py`, `services/auth_service.py`, `routers/auth.py`)**
   - `hashlib.scrypt` (`n=16384, r=8, p=1`, salt 16 byte), session token HTTP-only (simpan SHA-256 `token_hash` di tabel `sessions`), rate limiter (5 gagal -> blokir 60 detik).
   - Dependency `get_current_user()` & `require_role("admin" | "operator")`.
6. **Setup Wizard Guard (`routers/setup.py` + middleware di `main.py`)**
   - Jika tabel `users` kosong (belum ada admin aktif), semua endpoint selain `/api/health` dan `POST /api/setup` wajib membalas `503 {"setup_required": true}`.
   - Setelah admin pertama dibuat lewat `POST /api/setup`, endpoint tersebut otomatis terkunci.
7. **User Management & Audit API (`routers/users.py`, `routers/audit.py`)**
   - CRUD user (admin only), soft deactivate + revoke semua sesi, reset password sementara (`must_change_password=1`).
   - Aturan wajib: admin aktif minimal 1, tidak bisa demosi atau menghapus diri sendiri.
   - **Verifikasi Agent:** `pytest tests/test_auth_setup.py tests/test_users.py`.

---

### Tahap 2 — Jembatan Sistem & Kontrol App (M1)
> Tujuan: Panel bisa mendeteksi folder app dan mengontrol proses via `tmux`.

8. **Infrastructure Wrappers (`backend/infra/`)**
   - `tmux.py`: `start_session`, `stop_session`, `has_session`, `get_pane_pid` (wajib `subprocess.run(..., shell=False)`).
   - `proc_reader.py`: baca `/proc/stat`, `/proc/meminfo`, `/proc/net/dev`, `/proc/uptime`, `/proc/<pid>/stat`.
   - `android_ssh.py`: whitelist command ke `127.0.0.1:8024` (`termux-battery-status`, `dumpsys battery`, `settings`, `termux-wake-lock`) dengan timeout 15s.
9. **App Registry (`services/registry_service.py`, `routers/apps.py`)**
   - Polling folder `APPS_ROOT` setiap 2 detik (bukan `inotify` karena rawan drop di PRoot).
   - Validasi `manifest.json` dengan JSON Schema; jika invalid, tandai status `broken` dan `emit("alert.new", ...)`.
   - `DELETE /api/apps/{slug}` memindahkan folder ke `trash/`, bukan `rm -rf`.
10. **Process Control (`services/process_service.py`, `routers/apps.py`)**
    - `start`, `stop`, `restart` via `infra/tmux.py`, catat di `audit`.
    - Background loop 5 detik: cek `tmux has-session`; jika mati tanpa perintah stop -> set status `crashed` dan `emit("app.status", ...)`.
    - **Verifikasi Agent:** `pytest tests/test_registry_process.py` dengan mem-mock `infra/tmux.py`.

---

### Tahap 3 — Jalur Real-Time (WebSocket M3 & M7)
> Tujuan: Infrastruktur komunikasi 2 arah sebelum membangun UI konsol dan dashboard live.

11. **Event Bus WebSocket (`routers/ws.py` -> `/ws/events`)**
    - Client terautentikasi subscribe ke `core/events.py` dan menerima push `app.status`, `metrics.tick`, `log.line`, `alert.new`.
12. **Console PTY Bridge (`infra/pty_bridge.py`, `routers/ws.py` -> `/ws/console/{slug}`)**
    - `os.forkpty()` attach ke `tmux attach-session -t portal-{slug}`.
    - `asyncio.Lock` per slug untuk menjamin hanya 1 writer aktif (`{t:"in"}`); viewer lain otomatis read-only.
    - Tangani `{t:"resize"}` (`TIOCSWINSZ` + `SIGWINCH`), `{t:"signal"}`, ring buffer 2000 baris, dan idle timeout 10 menit.
    - **Verifikasi Agent:** Test unit lock multi-viewer + ring buffer; test koneksi WS via `TestClient.websocket_connect`.

---

### Tahap 4 — Observability (Metrics, Logs, Alerts, Rollup)
> Tujuan: Mengumpulkan data historis dan mendeteksi anomali secara otomatis.

13. **Metrics Collector & Battery (`services/metrics_service.py`, `routers/system.py`)**
    - Task periodik 10 detik: kumpulkan metrik host + per-app PID, simpan bucket `raw` ke tabel `metrics`, lalu `emit("metrics.tick")`.
    - Endpoint `GET /api/system`, `GET /api/system/battery`, `GET /api/apps/{slug}/stats`.
14. **Log Hub (`services/log_service.py`, `routers/logs.py`)**
    - Tail file log sesuai `manifest.logs`, ekstrak level (`info`/`warn`/`error`/`debug`), simpan offset ke `log_index`, push baris baru ke event bus.
    - Rotasi harian + kompresi `gzip` (> 50 MB) + purge otomatis (`log_index` > 90 hari, file > 30 hari).
    - Endpoint `GET /api/logs` dengan cursor pagination.
15. **Alert Engine & Metrics Rollup (`services/alert_service.py`, `routers/alerts.py`)**
    - Alert engine subscribe ke `core/events.py`: tangkap `crashed`, `manifest invalid`, Disk/RAM > 90%, suhu baterai tinggi, healthcheck gagal. Terapkan dedup `(kind, app_id)` jika `acked_at IS NULL`.
    - Rollup task tiap jam: agregasi `raw` (> 7 hari) -> `hour`, dan `hour` (> 90 hari) -> `day`.
    - **Verifikasi Agent:** `pytest tests/test_metrics_alerts.py tests/test_logs.py`.

---

### Tahap 5 — Deployment & Preview (M6)
> Tujuan: Update kode app dan preview port lokal app lewat satu panel.

16. **Deployment API & Reverse Proxy (`services/deploy_service.py`, `routers/deployments.py`, `routers/proxy.py`)**
    - `POST /api/apps/{slug}/deploy`: `git pull` + restart; jika gagal, auto-rollback ke commit sebelumnya dan simpan riwayat di tabel `deployments`.
    - `GET /p/{slug}/{path:path}`: reverse proxy HTTP & WebSocket ke `manifest.preview.url` memakai `httpx.AsyncClient`.
    - **Verifikasi Agent:** `pytest tests/test_deployments.py`.

---

### Tahap 6 — Frontend SPA & Skrip Termux
> Tujuan: Antarmuka sesuai `DESIGN.md` & `sketches/007-console/index.html` serta automasi di Android.

17. **Frontend Foundation (`frontend/index.html`, `css/`, `js/main.js`, `js/router.js`, `js/api.js`, `js/ws.js`)**
    - Token warna Gelap/Terang dari `DESIGN.md` ke `tokens.css` dan font lokal (`lexend-latin.woff2`, `material-symbols-outlined.ttf`).
    - Shell responsif (desktop rail `228px`, tablet off-canvas, ponsel bottom nav 4 item) + komponen reusable `state-view.js` (loading, empty, error, 403).
18. **Halaman Frontend Bertahap (`frontend/static/js/pages/`)**
    - Urutan: `setup.js` & `login.js` -> `overview.js` & `apps.js` (mode Tabel/Kartu) -> `console-drawer.js` (xterm.js lokal) -> `stats.js` & `app-stats.js` (SVG chart lokal) -> `logs.js` -> `alerts.js` -> `users.js` & `audit.js` -> `deploy.js` (Tailscale & rollback).
19. **Hardening & Skrip Termux (`scripts/`)**
    - Middleware security headers (`X-Content-Type-Options`, `X-Frame-Options`, `CSP`).
    - `scripts/install.sh`, `scripts/start-portal.sh` (`flock` + `setsid`), dan `scripts/watchdog.sh` (berjalan di **Termux host**, bukan di dalam PRoot).

---

## 4. Aturan Kerja untuk Agent Saat Eksekusi

- **Satu Step = Satu Scope:** Kerjakan maksimal 1–2 step per sesi, lalu jalankan `pytest` + `ruff check .` sebelum lanjut.
- **Jangan Ubah Kontrak Diam-Diam:** Sesuai `AGENT.md`, ubah `docs/SPEC.md` dulu jika ada perubahan endpoint atau skema DB.
- **Update Checklist:** Setiap selesai 1 tahap, centang checklist di `docs/BUILD-PLAN.md` dan perbarui status di `AGENT.md` agar sesi agent berikutnya langsung tahu progres terakhir.
