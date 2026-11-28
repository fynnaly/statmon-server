# BUILD-PLAN.md — Rencana Implementasi Portal App

> Diturunkan dari `SPEC.md`, `DESIGN_FULL.md`, dan `AUDIT-DESIGN.md`.
> Stack: **Python 3.13 + FastAPI + Uvicorn + SQLite3 stdlib**.
> Urutan: **backend selesai sebelum frontend disentuh**.

---

## Checklist Progress

> Centang satu per satu sesuai urutan. Step boleh dilewat hanya kalau ada keputusan eksplisit.

### Fase F0 — Fondasi
- [x] Step 1 — Scaffold struktur folder backend
- [x] Step 2 — Database layer + migrasi skema
- [x] Step 3 — Config layer
- [x] Step 4 — Auth backend (login, logout, session, rate limit)
- [x] Step 5 — Setup wizard (guard admin pertama)
- [x] Step 6 — User management API
- [x] Step 7 — Health endpoint + main.py
- [x] Step 8 — Script supervisor (start-portal.sh + watchdog.sh)

### Fase F1 — Registry App + Console
- [x] Step 9 — Registry App backend (scan + manifest watcher)
- [x] Step 10 — App control (start / stop / restart via tmux)
- [x] Step 11 — Console WebSocket (PTY bridge)
- [x] Step 12 — Event bus WebSocket (/ws/events)

### Fase F2 — Logs + Metrik
- [x] Step 13 — Metrics collector (/proc + per-app)
- [x] Step 14 — Battery + Android bridge via SSH 8024
- [x] Step 15 — Log hub (tail, index, rotasi, purge)

### Fase F3 — Alerts + Rollup
- [x] Step 16 — Alert engine (crash, resource, dedup)
- [x] Step 17 — Metrics rollup (raw → hour → day)

### Fase F4 — Deployment
- [x] Step 18 — Deployment API (git pull + rollback + history)
- [x] Step 19 — Reverse proxy preview (/p/<slug>/)

### Fase F5 — Frontend + Hardening
- [x] Step 20 — Frontend SPA skeleton (routing + layout)
- [x] Step 21 — Halaman-halaman frontend
- [x] Step 22 — xterm.js console di browser
- [x] Step 23 — Audit trail endpoint + halaman
- [x] Step 24 — Hardening (header keamanan, test rate limit, wake-lock)
- [x] Step 25 — Script instalasi Termux

---

## Audit Dokumen

### Yang sudah solid
- **Stack resmi sudah final**: Python 3.13 + FastAPI + Uvicorn + SQLite3 stdlib. Tidak ada ambiguitas.
- **Model data lengkap**: 9 tabel di `DESIGN_FULL.md` sudah cukup detail untuk langsung di-scaffold.
- **API surface sudah terdefinisi**: semua endpoint REST dan 2 channel WebSocket sudah ada.
- **Arsitektur sudah jelas**: panel hanya baca + sinyal, app jalan detached via tmux.
- **Risiko sudah diidentifikasi dan diatasi**: PTY vs pipe, Ctrl+C, Magisk via SSH 8024, port Tailscale 8444.

### Yang perlu diperhatikan saat implementasi
- **Setup wizard** (M9 0.1): harus jalan sebelum ada user apapun. Kalau dilewat, panel tidak boleh bisa diakses sama sekali.
- **`watchdog.sh`**: harus berjalan di luar PRoot (di Termux host), karena kalau PRoot mati, script di dalamnya juga mati.
- **WebSocket console**: sesi PTY harus per-slug, multi-viewer dengan locking tulis. Ini bagian paling rawan race condition.
- **Rollup metrik (M2.3)**: jangan diimplementasi di fase pertama. Simpan raw dulu, rollup bisa jalan sebagai background task.
- **Inkonsistensi kecil antara SPEC dan DESIGN_FULL**: SPEC menyebut `app_id` di tabel `metrics`, DESIGN_FULL konsisten dengan `app_id TEXT FK → apps.slug`. Pakai versi DESIGN_FULL (slug sebagai FK).

---

## Rencana Implementasi

### Fase F0 — Fondasi

---

#### Step 1: Scaffold struktur folder backend

Buat struktur direktori proyek:

```
portal-app/
├── backend/
│   ├── main.py                  ← entry point FastAPI
│   ├── config.py                ← settings dari env/file
│   ├── database.py              ← koneksi SQLite + migration runner
│   ├── migrations/
│   │   └── 001_init.sql
│   ├── models/                  ← Pydantic schemas
│   ├── routers/                 ← endpoint per modul
│   ├── services/                ← logika bisnis
│   └── requirements.txt
├── frontend/
│   ├── index.html
│   └── static/
│       ├── fonts/
│       ├── css/
│       └── js/
└── scripts/
    ├── start-portal.sh
    └── watchdog.sh
```

---

#### Step 2: Database layer + migrasi skema

Buat `database.py` dengan migration runner sederhana: cek versi skema di tabel `settings`,
jalankan SQL baru kalau versi lebih rendah. Buat `migrations/001_init.sql` yang membuat semua
9 tabel sesuai `DESIGN_FULL.md` §3:

- `users`, `sessions`, `apps`, `metrics`, `log_index`, `log_files`
- `alerts`, `deployments`, `audit`, `settings`

---

#### Step 3: Config layer

`config.py` membaca variabel berikut dari environment dengan fallback ke default:

| Variabel | Default |
|---|---|
| `APPS_ROOT` | `/root/apps` |
| `DB_PATH` | `/root/portal.db` |
| `PORT` | `8080` |
| `SECRET_KEY` | (wajib diisi, error kalau kosong) |

---

#### Step 4: Auth backend (M0.3 + M9)

Buat `routers/auth.py` dan `services/auth.py`:

- `POST /api/auth/login` — verifikasi `hashlib.scrypt` (n=2^14, r=8, p=1, salt 16 byte)
- `POST /api/auth/logout` — isi `revoked_at` di tabel `sessions`
- `GET /api/auth/me` — kembalikan `{user, role, permissions}`
- `PATCH /api/auth/password` — ganti password sendiri
- Session cookie HTTP-only: simpan `token_hash` (SHA-256 dari token) di tabel `sessions`
- Dependency `get_current_user()` yang di-inject ke semua route yang butuh auth
- Rate limit: 5 login gagal berturut-turut → delay 60 detik (counter di memori + SQLite)

---

#### Step 5: Setup wizard (M9.1)

Tambah middleware yang mengecek apakah ada admin aktif di tabel `users`. Kalau belum ada:

- Semua request (kecuali `GET /api/health` dan `POST /api/setup`) dikembalikan 503 dengan
  body `{"setup_required": true}`.
- `POST /api/setup` hanya aktif kalau tabel `users` benar-benar kosong. Setelah admin pertama
  dibuat, endpoint ini dinonaktifkan permanen.

---

#### Step 6: User management API (M9.2–9.8)

Buat `routers/users.py`, semua di-guard role `admin` kecuali yang dicatat:

- `GET /api/users` — daftar user dengan filter `role`, `q`, `status`
- `POST /api/users` — buat akun baru
- `PATCH /api/users/:id` — ubah role, nama, status
- `POST /api/users/:id/deactivate` — soft delete + cabut semua sesi aktif
- `POST /api/users/:id/activate`
- `POST /api/users/:id/reset-password` — generate password sementara, set `must_change_password=1`
- `GET /api/users/me/sessions` — (user sendiri, semua role)
- `DELETE /api/users/me/sessions/:sid` — cabut sesi sendiri (semua role)

Constraint yang ditegakkan di aplikasi (bukan trigger DB):
- Minimal 1 baris `role='admin'` dan `is_active=1` harus selalu ada.
- Admin tidak bisa hapus atau demosi dirinya sendiri.
- Username tidak bisa diubah setelah dibuat.

---

#### Step 7: Health endpoint + main.py

`GET /api/health` mengembalikan `{"status": "ok", "version": "0.1.0"}`.

`main.py`:
1. Baca config.
2. Jalankan migration runner.
3. Cek setup wizard (apakah ada admin aktif).
4. Daftarkan semua router.
5. Jalankan background tasks (metrics poller, log tailer, alert engine).

---

#### Step 8: Script supervisor

**`scripts/start-portal.sh`** (dijalankan dari Termux host, bukan dari dalam PRoot):
- `flock` untuk single instance (cegah double-run).
- Cek apakah port 8080 sudah listen di `/proc/net/tcp`.
- Kalau belum listen: `setsid nohup proot-distro login debian -- uvicorn backend.main:app --host 127.0.0.1 --port 8080 &`

**`scripts/watchdog.sh`** (dijalankan dari Termux host):
- Loop dengan `sleep 30`.
- Cek port 8080.
- Kalau tidak listen: panggil `start-portal.sh`.

> Watchdog harus berjalan di Termux host, bukan di dalam PRoot. Kalau PRoot mati,
> watchdog di dalam PRoot ikut mati dan tidak bisa me-restart apa pun.

---

### Fase F1 — Registry App + Console

---

#### Step 9: Registry App backend (M1)

Buat `services/registry.py` yang menjalankan `watchdog` polling setiap 2 detik pada `APPS_ROOT`.
Polling (bukan inotify) karena inotify sering drop di PRoot.

Saat folder baru ditemukan atau manifest berubah:
- Validasi `manifest.json` via JSON Schema.
- Update tabel `apps` (insert atau update).
- Manifest invalid → status `broken`, push alert.

Buat `routers/apps.py`:

- `GET /api/apps` — daftar app dengan filter `status`, `q`
- `POST /api/apps` — buat folder + `manifest.json` (admin only)
- `GET /api/apps/:slug` — detail app
- `PATCH /api/apps/:slug/manifest` — validasi schema + tulis ke disk (admin only)
- `DELETE /api/apps/:slug` — pindah folder ke `trash/`, bukan `rm -rf` (admin only)

---

#### Step 10: App control (M1.5–1.6)

Buat `services/process.py`:

- **start**: `tmux new-session -d -s portal-<slug> <entry>` dengan env dari manifest
- **stop**: `tmux send-keys -t portal-<slug> '' Enter` lalu `tmux kill-session -t portal-<slug>`
- **restart**: stop + start
- **status detection**: cek keberadaan tmux session `portal-<slug>` via `tmux has-session`
- Background poller tiap 5 detik: kalau tmux session hilang tanpa stop command → status `crashed`,
  push event ke `/ws/events`

Endpoint:
- `POST /api/apps/:slug/start`
- `POST /api/apps/:slug/stop`
- `POST /api/apps/:slug/restart`

Semua aksi dicatat di tabel `audit`.

---

#### Step 11: Console WebSocket (M3)

Buat `routers/console.py` dengan endpoint `WS /ws/console/:slug`:

1. Saat koneksi pertama untuk slug tertentu: buka PTY via `os.forkpty()`, attach ke tmux session
   (`tmux attach-session -t portal-<slug>`).
2. Read loop async dari PTY master → kirim `{t:"out", d:"..."}` ke semua viewer yang terkoneksi.
3. Terima dari WS:
   - `{t:"in", d:"..."}` → tulis ke PTY master (hanya 1 writer aktif, yang lain read-only)
   - `{t:"resize", c:<cols>, r:<rows>}` → `fcntl.ioctl(TIOCSWINSZ)` + `os.kill(pid, SIGWINCH)`
   - `{t:"signal", s:"SIGTERM"|"SIGKILL"}` → kill process group
4. Ring buffer 2000 baris di memori per slug untuk scrollback saat reconnect.
5. Idle timeout: tutup PTY kalau tidak ada WS client selama 10 menit.

Locking tulis: gunakan asyncio lock per slug. Client pertama yang kirim `{t:"in"}` jadi
writer eksklusif; client lain hanya terima `{t:"out"}`.

---

#### Step 12: Event bus WebSocket (M7 partial)

`WS /ws/events` — push notifikasi real-time ke semua client yang terkoneksi.

Event yang di-push:

| Event | Trigger |
|---|---|
| `{e:"app.status", slug, status}` | Status app berubah |
| `{e:"metrics.tick", slug?, cpu, mem, disk}` | Tiap tick metrics collector |
| `{e:"log.line", slug?, level, msg, ts}` | Baris log baru |
| `{e:"alert.new", id, kind, severity, msg}` | Alert baru dibuat |

Ini backbone untuk frontend agar tidak perlu polling REST.

---

### Fase F2 — Logs + Metrik

---

#### Step 13: Metrics collector (M2.1 + M2.2)

Buat `services/metrics.py` sebagai asyncio periodic task (interval 10 detik):

| Metrik | Sumber |
|---|---|
| CPU sistem | `/proc/stat` |
| RAM sistem | `/proc/meminfo` |
| Network rx/tx | `/proc/net/dev` |
| Uptime | `/proc/uptime` |
| Disk | `os.statvfs(APPS_ROOT)` |
| CPU + RAM per app | `/proc/<pid>/stat` + `/proc/<pid>/status` |

PID per app dicari dari nama tmux session (`portal-<slug>`): jalankan
`tmux list-panes -t portal-<slug> -F "#{pane_pid}"`.

Simpan ke tabel `metrics` dengan bucket `raw`. Endpoint:

- `GET /api/system` — snapshot terkini (cpu, ram, disk, net, uptime)
- `GET /api/apps/:slug/stats` — histori dengan filter `range` dan `bucket`

---

#### Step 14: Battery + Android bridge via SSH 8024 (M2.1 partial)

Buat `services/android_bridge.py` dengan whitelist call:

```python
CMD_WHITELIST = {
    "battery":        "termux-battery-status",
    "battery_alt":    "su -c 'dumpsys battery'",
    "brightness_get": "su -c 'settings get system screen_brightness'",
    "brightness_set": lambda v: f"su -c 'settings put system screen_brightness {int(v)}'",
}
```

Semua dipanggil via `subprocess.run(["ssh", ...args..., cmd], ...)` dengan `shell=False`
dan timeout 15 detik.

Endpoint:
- `GET /api/system/battery`
- `POST /api/system/android-action` (admin + operator; body: `{action, arg}`)

Setiap panggilan dicatat di tabel `audit`.

---

#### Step 15: Log hub (M4)

Buat `services/log_hub.py`:

- Tail log file per app berdasarkan `manifest.logs.dir` + `manifest.logs.pattern`.
- Parse setiap baris: ekstrak level (`info`/`warn`/`error`/`debug`), timestamp, pesan.
- Simpan ke tabel `log_index` (level, ts, msg, file_id, byte_offset).
- Rotasi harian: rename file lama `app.log` → `app.2026-11-22.log`, buat file baru.
- Kompresi: kalau ukuran > 50 MB, kompres ke `.log.gz` via `gzip`.
- Background purge: hapus entri `log_index` > 90 hari, file fisik > 30 hari.

Endpoint:
- `GET /api/logs` — filter `app`, `level`, `from`, `to`, `q`, `cursor` (cursor pagination)

Push baris baru via event bus `{e:"log.line"}`.

---

### Fase F3 — Alerts + Rollup

---

#### Step 16: Alert engine (M5)

Buat `services/alert_engine.py` sebagai subscriber event internal:

Trigger alert:
- App crash (tmux session hilang tanpa stop command)
- Manifest invalid (parsing gagal)
- Disk > threshold (default 90%)
- RAM > threshold (default 90%)
- Suhu tinggi (dari battery bridge)
- Port tidak reachable (healthcheck manifest gagal)

Dedup logic: cek apakah `(kind, app_id)` sudah ada di tabel `alerts` dengan
`acked_at IS NULL`. Kalau ada: increment `count`, update `last_seen`. Kalau tidak: insert baru.

Endpoint:
- `GET /api/alerts` — filter `severity`, `acked`
- `PATCH /api/alerts/:id` — ack / mute / snooze

Push `{e:"alert.new"}` via event bus saat alert baru dibuat.

---

#### Step 17: Metrics rollup (M2.3)

Background task yang berjalan tiap jam:

1. Ambil semua `raw` yang lebih dari 7 hari, aggregate ke bucket `hour`
   (rata-rata dan max per jam).
2. Ambil semua `hour` yang lebih dari 90 hari, aggregate ke bucket `day`.
3. Hapus entri `raw` > 7 hari dan `hour` > 90 hari setelah rollup selesai.

Target: query `range=1y` selesai < 300 ms, total DB metrik < 50 MB setelah 1 tahun.

---

### Fase F4 — Deployment

---

#### Step 18: Deployment API (M6.1–6.2 + 6.4)

Buat `routers/deployments.py`:

- `GET /api/deployments` — riwayat dengan filter `app`, `limit`
- `POST /api/apps/:slug/deploy` — `git pull` di folder app + restart + tulis log ke file
  + update tabel `deployments`. Kalau gagal: rollback otomatis ke commit sebelumnya.
- `POST /api/apps/:slug/rollback` — checkout commit sebelumnya dari history

Semua aksi deploy dicatat di tabel `deployments` dan tabel `audit`.

---

#### Step 19: Reverse proxy preview (M6.3)

Tambah route `GET /p/{slug}/{path:path}` di FastAPI yang mem-proxy request ke
`manifest.preview.url` milik app menggunakan `httpx.AsyncClient`.

- Handle WebSocket upgrade untuk app yang punya WS.
- Kalau app tidak `running` atau `healthcheck` gagal, kembalikan halaman error yang jelas.

---

### Fase F5 — Frontend + Hardening

---

#### Step 20: Frontend SPA skeleton

`frontend/index.html` dengan:

- Hash-based routing sederhana (`#/apps`, `#/logs`, dst.)
- Layout: topbar 56px + rail navigasi 236px + konten utama
- Semua CSS token warna dari `DESIGN.md` sebagai CSS custom properties
- Font Lexend di-bundle di `static/fonts/` via `@font-face`
- Setiap layar wajib punya 4 state: kosong, memuat, gagal, 403

---

#### Step 21: Halaman-halaman frontend

Urutan berdasarkan dependensi dan nilai:

1. Setup wizard
2. Login
3. Dashboard overview (KPI strip + status app + ringkasan statistik gabungan + strip Tailscale)
4. Apps list (tabel + kartu, filter status, ikon atau lingkaran status)
5. App detail + console drawer (xterm.js)
6. Statistik gabungan (CPU, RAM, disk, jaringan masuk/keluar, rentang 1 jam sampai 1 tahun)
7. Statistik per app (CPU, RAM, jaringan, uptime, restart, sampel terakhir)
8. Logs (daftar padat + chip level + filter app + pencarian + muat bertahap)
9. Alerts (daftar + filter severity + tandai dibaca + tandai semua)
10. Users (daftar + buat + edit)
11. Deploy (form + langkah + riwayat + rollback + panel Tailscale)
12. System resources (grafik CPU, RAM, disk, battery)

Aturan UI yang berlaku di semua halaman:

- Isian wajib memakai bintang merah `*` dan atribut `required` + `aria-required`.
- Ikon app opsional; kosong berarti lingkaran status dengan warna kondisi.
- Statistik gabungan dipakai di overview dan `#stats`. Statistik app hanya untuk satu app yang dipilih eksplisit.
- Grafik memakai SVG lokal, bukan library grafik eksternal. Sortir Jam, Hari, Mingguan mengubah sumbu waktu. Tooltip menampilkan waktu dan nilai sampel.
- Hover hanya di `@media (hover: hover) and (pointer: fine)`. Umpan balik sentuh lewat `:active`.
- Setiap kontrol yang tampil harus punya perilaku nyata.

---

#### Step 22: xterm.js console di browser

- Pasang xterm.js dari `static/js/` (bundle lokal, bukan CDN agar bisa offline).
- Sambungkan ke `WS /ws/console/:slug`.
- Handle resize via `ResizeObserver` → kirim `{t:"resize", c, r}`.
- Tampilkan ring buffer scrollback saat pertama konek.
- Tombol force stop kirim `{t:"signal", s:"SIGKILL"}`.

---

#### Step 23: Audit trail endpoint + halaman

- `GET /api/audit` dengan filter `actor`, `from`, `action` — admin only
- Halaman audit di frontend: tabel kronologis dengan filter, hanya muncul di navigasi
  kalau role `admin`

---

#### Step 24: Hardening

- Pastikan semua route punya dependency auth yang benar (tidak ada endpoint yang lupa guard).
- Tambah header keamanan via middleware FastAPI: `X-Content-Type-Options`, `X-Frame-Options`,
  `Content-Security-Policy`.
- Test manual rate limit login (5 gagal → delay 60 detik).
- Pasang wake-lock via `android_bridge.py` (panggil `termux-wake-lock` via SSH 8024).

---

#### Step 25: Script instalasi Termux

`scripts/install.sh` yang bisa dijalankan dari Termux host:

1. Pastikan `openssh` terpasang di Termux.
2. Generate SSH key pair untuk bridge ke port 8024 (`~/.ssh/host_termux`).
3. Tambah public key ke `~/.ssh/authorized_keys`.
4. Install dependensi Python di PRoot Debian: `fastapi uvicorn watchdog httpx`.
5. Daftarkan `watchdog.sh` di `~/.bashrc` agar jalan saat Termux dibuka.
6. Cetak langkah manual: setup `tailscale serve --https=8444`.

---

## Ringkasan Urutan

| Step | Modul | Fase | Dependensi |
|---|---|---|---|
| 1 | Scaffold folder | F0 | — |
| 2 | Database + migrasi | F0 | Step 1 |
| 3 | Config layer | F0 | Step 1 |
| 4 | Auth backend | F0 | Step 2, 3 |
| 5 | Setup wizard | F0 | Step 4 |
| 6 | User management API | F0 | Step 4, 5 |
| 7 | Health + main.py | F0 | Step 2–6 |
| 8 | Script supervisor | F0 | Step 7 |
| 9 | Registry App backend | F1 | Step 7 |
| 10 | App control (tmux) | F1 | Step 9 |
| 11 | Console WebSocket (PTY) | F1 | Step 10, 12 |
| 12 | Event bus WebSocket | F1 | Step 7 |
| 13 | Metrics collector | F2 | Step 10, 12 |
| 14 | Battery + Android bridge | F2 | Step 7 |
| 15 | Log hub | F2 | Step 9, 12 |
| 16 | Alert engine | F3 | Step 10, 13, 15 |
| 17 | Metrics rollup | F3 | Step 13 |
| 18 | Deployment API | F4 | Step 10 |
| 19 | Reverse proxy preview | F4 | Step 18 |
| 20 | Frontend SPA skeleton | F5 | Step 7 (API siap) |
| 21 | Halaman frontend | F5 | Step 20 |
| 22 | xterm.js console | F5 | Step 11, 21 |
| 23 | Audit trail | F5 | Step 6, 21 |
| 24 | Hardening | F5 | Step 20–23 |
| 25 | Script instalasi Termux | F5 | Step 24 |

Backend selesai di Step 1–19. Di akhir Step 12, semua endpoint inti sudah bisa diuji via
`curl` atau REST client tanpa frontend.
