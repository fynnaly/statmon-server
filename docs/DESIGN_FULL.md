# Portal App: Dokumen Desain Lengkap

> Tanggal: 22 November 2026, revisi 26 November 2026
> Status: draft v0.7 (Night watch, blue-slate + Logs/Alerts/Deploy + statistik + sumbu dan tooltip chart)
> Repo belum di-scaffold. Referensi mockup aktif: `sketches/006-signal/index.html`.

---

## Daftar Isi

1. [Ringkasan Produk](#1-ringkasan-produk)
2. [Arsitektur Sistem](#2-arsitektur-sistem)
3. [Model Data](#3-model-data)
4. [Skema manifest.json](#4-skema-manifestjson)
5. [Permukaan API](#5-permukaan-api)
6. [Modul Fungsional](#6-modul-fungsional)
7. [Desain UI](#7-desain-ui)
8. [Keamanan dan Role](#8-keamanan-dan-role)
9. [Keputusan Stack](#9-keputusan-stack)
10. [Risiko dan Mitigasi](#10-risiko-dan-mitigasi)
11. [Roadmap Fase](#11-roadmap-fase)

---

## 1. Ringkasan Produk

Portal App adalah panel kontrol server yang berjalan di dalam Android lewat Termux + proot-distro (Debian), dengan akses root Magisk.

| Dimensi | Nilai |
|---|---|
| Pengguna | 1 admin, maksimal 2 operator atau viewer |
| Platform target | HP Android 6 inci, kadang laptop |
| Konteks pemakaian | Sesi singkat, sering malam, cek status atau hentikan proses |
| Akses | Browser via Tailscale (port 8444), tanpa SSH manual |
| Deployment | Satu instalasi = satu device |

Dua prinsip yang tidak bisa dilanggar oleh implementasi mana pun:

- Panel tidak pernah jadi middleman data app. Panel hanya membaca (file, `/proc`, log) dan mengirim sinyal (start/stop/PTY). Kalau panel mati, app tetap jalan.
- App dijalankan detached via tmux. Proses app tidak punya parent panel.

---

## 2. Arsitektur Sistem

```
Browser (SPA Vanilla JS + xterm.js)
  |__ HTTP REST ───────────────────► Panel Server :8080
  |__ WS /ws/console/:slug ───────► PTY Bridge
  |__ WS /ws/events ──────────────► Event Bus
```

```
Panel Server (Python + FastAPI + Uvicorn)
  Bind: 127.0.0.1:8080
  |__ Registry   (watchdog polling 2s, scan apps_root)
  |__ Auth       (hashlib.scrypt, session cookie, role)
  |__ Metrics    (baca /proc, rollup SQLite)
  |__ Log Hub    (tail + rotate + index)
  |__ Console    (PTY via os.forkpty, bridge ke WS)
  |__ Alert      (rule-based, dedup, push)
      |
      | spawn/tmux/PTY (root)
      v
proot-distro Debian
  /root/apps/<slug>/
    manifest.json  <── dibaca panel
    index.js / main.py / ...
    logs/*.log     <── di-tail panel
```

Alur konsol end-to-end:

```
Browser xterm.js
  | {t:"in", d:"ls\r"}
  v
Console Bridge
  | tulis ke PTY master fd
  v
tmux session portal-<slug>
  | shell (bash) terima input
  v
Output keluar dari PTY
  | panel baca, kemas {t:"out", d:"..."}
  v
Browser xterm.js render
```

---

## 3. Model Data

SQLite, dibuat otomatis saat panel pertama dijalankan. Semua nama kolom `snake_case`.

### Relasi antar tabel

```
users ──┬── sessions (N)
        ├── audit    (N, sebagai actor_id)
        └── [terhubung ke apps lewat aksi, tidak ada FK langsung]

apps ───┬── metrics     (N, app_id = apps.slug)
        ├── log_index   (N)
        ├── log_files   (N)
        ├── alerts      (N, nullable)
        └── deployments (N)

settings ── standalone (key-value global)
```

### `users`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `username` | TEXT UNIQUE NOT NULL | Tidak bisa diubah setelah dibuat |
| `name` | TEXT NOT NULL | Nama tampil |
| `email` | TEXT | Untuk reset password |
| `role` | TEXT | `'admin'` / `'operator'` / `'viewer'` |
| `password_hash` | TEXT NOT NULL | `hashlib.scrypt`, n=2^14, r=8, p=1, salt 16B |
| `is_active` | INTEGER DEFAULT 1 | 0 = nonaktif (soft delete) |
| `must_change_password` | INTEGER DEFAULT 0 | 1 = wajib ganti saat login pertama |
| `created_at` | TEXT ISO8601 | |
| `last_login_at` | TEXT ISO8601 | |

Constraint: minimal 1 baris dengan `role='admin'` dan `is_active=1` harus selalu ada. Ditegakkan di aplikasi, bukan via trigger DB.

### `sessions`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `user_id` | INTEGER FK users.id | |
| `token_hash` | TEXT UNIQUE | SHA-256 dari token cookie |
| `ip` | TEXT | |
| `ua` | TEXT | User-Agent |
| `created_at` | TEXT ISO8601 | |
| `expires_at` | TEXT ISO8601 | Default +30 hari |
| `revoked_at` | TEXT ISO8601 | NULL = masih aktif |

### `apps`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `slug` | TEXT PK | Regex `^[a-z0-9][a-z0-9-]{1,31}$` |
| `path` | TEXT NOT NULL | Absolute path folder app |
| `name` | TEXT | Dari manifest |
| `desc` | TEXT | |
| `author` | TEXT | |
| `version` | TEXT | |
| `manifest_json` | TEXT | JSON lengkap manifest saat ini |
| `status` | TEXT | `'running'` / `'stopped'` / `'crashed'` / `'broken'` |
| `created_at` | TEXT ISO8601 | |

### `metrics`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `app_id` | TEXT FK apps.slug | NULL = metrik sistem |
| `bucket` | TEXT | `'raw'` / `'hour'` / `'day'` |
| `ts` | INTEGER | UNIX epoch detik |
| `cpu_avg` | REAL | % CPU rata-rata |
| `cpu_max` | REAL | % CPU puncak |
| `mem_avg` | REAL | RSS MB rata-rata |
| `mem_max` | REAL | RSS MB puncak |
| `disk` | REAL | MB terpakai (snapshot) |
| `net_rx` | REAL | Byte diterima |
| `net_tx` | REAL | Byte dikirim |

Retensi: `raw` 7 hari, `hour` 90 hari, `day` 400 hari. Total estimasi < 50 MB.

### `log_index`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `app_id` | TEXT FK apps.slug | NULL = log panel atau sistem |
| `level` | TEXT | `'debug'` / `'info'` / `'warn'` / `'error'` |
| `ts` | INTEGER | UNIX epoch |
| `source` | TEXT | Nama app atau `'panel'` |
| `msg` | TEXT | Baris singkat untuk pencarian |
| `file_id` | INTEGER FK log_files.id | |
| `byte_offset` | INTEGER | Posisi di file fisik |

Retensi: 90 hari.

### `log_files`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `app_id` | TEXT FK apps.slug | |
| `date` | TEXT | YYYY-MM-DD |
| `path` | TEXT | Path `.log` atau `.log.gz` |
| `bytes` | INTEGER | |
| `compressed` | INTEGER DEFAULT 0 | 1 = sudah gz |

Retensi file: 30 hari. Index tetap 90 hari.

### `alerts`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `kind` | TEXT | Contoh: `app.crash`, `disk.high`, `net.down` |
| `severity` | TEXT | `'info'` / `'warning'` / `'critical'` |
| `app_id` | TEXT FK apps.slug | NULL = alert sistem |
| `msg` | TEXT | |
| `first_seen` | TEXT ISO8601 | |
| `last_seen` | TEXT ISO8601 | |
| `count` | INTEGER DEFAULT 1 | Dedup counter |
| `acked_at` | TEXT ISO8601 | NULL = belum di-acknowledge |

### `deployments`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `app_id` | TEXT FK apps.slug | |
| `action` | TEXT | `'start'` / `'stop'` / `'restart'` / `'deploy'` / `'rollback'` |
| `ref` | TEXT | Git commit hash atau tag |
| `status` | TEXT | `'running'` / `'success'` / `'failed'` |
| `started_at` | TEXT ISO8601 | |
| `finished_at` | TEXT ISO8601 | |
| `log_path` | TEXT | Path file log deployment |

### `audit`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `ts` | TEXT ISO8601 | |
| `actor_id` | INTEGER FK users.id | |
| `action` | TEXT | Contoh: `app.stop`, `user.deactivate` |
| `target` | TEXT | Slug app atau username |
| `ip` | TEXT | |
| `detail` | TEXT | JSON tambahan |

### `settings`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `key` | TEXT PK | Contoh: `apps_root`, `disk_threshold`, `log_retention_days` |
| `value` | TEXT | |

---

## 4. Skema manifest.json

Satu folder di `apps_root` yang punya `manifest.json` = satu app.

```json
{
  "schema": 1,
  "slug": "absen-app",
  "name": "Absen App",
  "description": "Aplikasi absensi siswa",
  "author": "Ghif",
  "version": "1.2.0",
  "runtime": {
    "type": "node",
    "entry": "index.js",
    "cwd": ".",
    "env": {
      "PORT": "3001",
      "NODE_ENV": "production"
    }
  },
  "port": 3001,
  "preview": {
    "url": "http://127.0.0.1:3001",
    "healthcheck": "/"
  },
  "logs": {
    "dir": "logs",
    "pattern": "*.log"
  },
  "depends_on": [],
  "tags": ["sekolah"],
  "icon": "badge"
}
```

| Field | Aturan validasi |
|---|---|
| `slug` | Regex `^[a-z0-9][a-z0-9-]{1,31}$`, unik, tidak bisa diubah setelah dibuat |
| `port` | Integer 1024-65535, belum dipakai app lain |
| `runtime.type` | `node` / `python` / `bash` / `custom` |
| `runtime.entry` | File harus ada di folder app |
| `env` key | `[A-Z_][A-Z0-9_]*` |
| `icon` | Opsional, salah satu Material Symbols yang disediakan panel. Kosong berarti lingkaran status |

Manifest invalid menyebabkan status app berubah ke `broken` dan alert dibuat.

---

## 5. Permukaan API

### REST

```
GET    /api/health

POST   /api/auth/login
POST   /api/auth/logout
GET    /api/auth/me
PATCH  /api/auth/password

GET    /api/users                      ?role=&q=&status=
POST   /api/users
PATCH  /api/users/:id
POST   /api/users/:id/deactivate
POST   /api/users/:id/activate
POST   /api/users/:id/reset-password
GET    /api/users/me/sessions
DELETE /api/users/me/sessions/:sid

GET    /api/apps                       ?status=&q=
POST   /api/apps
GET    /api/apps/:slug
PATCH  /api/apps/:slug/manifest
DELETE /api/apps/:slug
POST   /api/apps/:slug/start
POST   /api/apps/:slug/stop
POST   /api/apps/:slug/restart
GET    /api/apps/:slug/stats           ?range=1h|24h|30d|1y&bucket=auto

GET    /api/logs                       ?app=&level=&from=&to=&q=&cursor=

GET    /api/alerts                     ?severity=&acked=
PATCH  /api/alerts/:id

GET    /api/system
GET    /api/system/battery
POST   /api/system/android-action

GET    /api/deployments                ?app=&limit=
POST   /api/apps/:slug/deploy
POST   /api/apps/:slug/rollback

GET    /api/audit                      ?actor=&from=&action=
```

### WebSocket

```
/ws/console/:slug
  Client → Server:
    { t: "in",     d: "<string>" }
    { t: "resize", c: <cols>, r: <rows> }
    { t: "signal", s: "SIGTERM" | "SIGKILL" }
  Server → Client:
    { t: "out",   d: "<string>" }
    { t: "exit",  code: <number> }
    { t: "error", msg: "<string>" }

/ws/events
  Server → Client:
    { e: "app.status",   slug, status }
    { e: "metrics.tick", slug?, cpu, mem, disk }
    { e: "log.line",     slug?, level, msg, ts }
    { e: "alert.new",    id, kind, severity, msg }
```

---

## 6. Modul Fungsional

### M0 Fondasi

| # | Fitur | Kriteria terima |
|---|---|---|
| 0.1 | Panel jalan di PRoot, bind `127.0.0.1:8080` | `curl /api/health` → 200 |
| 0.2 | SPA + routing + layout rail | Render di HP dan laptop |
| 0.3 | Auth multi-user: scrypt + session cookie + role | Tanpa login tidak bisa akses API |
| 0.4 | SQLite + migrasi skema otomatis | DB terbentuk saat start |
| 0.5 | Supervisor: `start-portal.sh` + `watchdog.sh` | Panel restart otomatis setelah crash |

### M1 Registry App

| # | Fitur | Kriteria terima |
|---|---|---|
| 1.1 | Auto-scan `apps_root`, polling 2 detik | App baru muncul < 3 detik tanpa reload |
| 1.2 | Form buat app: generate folder + manifest | Submit → app langsung terdaftar |
| 1.3 | Edit manifest dari UI dengan validasi schema | Field invalid ditolak dengan pesan jelas |
| 1.4 | Arsip app: pindah ke `trash/`, bukan `rm -rf` | Konfirmasi dulu, ada undo lewat trash |
| 1.5 | Start / stop / restart app | Status berubah real-time di UI |
| 1.6 | Status: `running / stopped / crashed / broken` | Proses mati tak terduga → `crashed` |

### M2 Statistik

| # | Fitur | Prioritas |
|---|---|---|
| 2.1 | Metrik sistem: CPU, RAM, disk, suhu, battery, uptime | MVP |
| 2.2 | Metrik per app: CPU, RAM (RSS), disk, uptime, restart count | MVP |
| 2.3 | Jaringan masuk dan keluar, sistem dan per app (`net_rx`/`net_tx`) | MVP |
| 2.4 | Rollup: raw 7 hari → hour 90 hari → day 400 hari | P1 |
| 2.5 | Deteksi lonjakan via z-score atau ambang | P1 |
| 2.6 | Total DB metrik < 50 MB setelah 1 tahun | P1 |

UI: overview dan `#stats` menampilkan angka gabungan seluruh app dan sistem. `#app-stats`
menampilkan metrik satu app yang dipilih eksplisit, termasuk jaringan masuk/keluar dan sampel
terakhir. Keduanya memakai grafik SVG lokal.

Sumber metrik: `/proc/*` dibaca langsung dari PRoot (CPU, RAM, disk, net, uptime). Battery dan suhu via SSH 8024 ke Termux host.

### M3 Console

| # | Fitur | Kriteria terima |
|---|---|---|
| 3.1 | Terminal per app di browser (xterm.js + WS) | `ls` menampilkan warna dan output benar |
| 3.2 | Input sinkron dua arah dengan PTY | Ketik di web = muncul di `tmux attach` |
| 3.3 | Ctrl+C = byte `0x03` ke PTY | Proses foreground berhenti, shell tetap hidup |
| 3.4 | Force stop: SIGTERM lalu SIGKILL ke process group | App bandel tetap mati |
| 3.5 | Resize terminal (SIGWINCH) | `nano` dan `htop` tidak berantakan |
| 3.6 | Scrollback ring buffer 2000 baris | Reconnect tetap lihat output terakhir |
| 3.7 | Multi-viewer: baca bersama, tulis eksklusif | 2 tab tidak saling tabrak |
| 3.8 | Idle timeout | Sesi mati otomatis setelah 10 menit idle |

### M4 Logs

| # | Fitur | Kriteria terima |
|---|---|---|
| 4.1 | Tail log per app via WebSocket | Baris baru muncul < 1 detik |
| 4.2 | Agregasi semua log (app + panel + sistem) | Satu halaman, bisa difilter |
| 4.3 | Filter: app, level, rentang waktu, teks | Kombinasi filter konsisten |
| 4.4 | Rotasi harian + kompresi gz | File > 50 MB ter-rotate otomatis |
| 4.5 | Index ringan: level, ts, app, offset | Pencarian 30 hari < 1 detik |
| 4.6 | Retensi dan purge otomatis | Log > N hari dihapus terjadwal |

### M5 Alerts (P1)

| # | Fitur | Kriteria terima |
|---|---|---|
| 5.1 | Alert internal: crash, manifest invalid, panel error | Muncul di halaman Alerts |
| 5.2 | Alert resource: disk > 90%, RAM > 90%, suhu tinggi | Threshold bisa diatur |
| 5.3 | Alert konektivitas: internet mati, port tidak reachable | Terdeteksi <= 1 menit |
| 5.4 | Dedup + counter (count, first_seen, last_seen) | 1 masalah = 1 baris |
| 5.5 | Acknowledge / mute / snooze | Hilang dari badge setelah ack |
| 5.6 | Notifikasi keluar opsional (Telegram/webhook) | Terkirim saat severity >= warning |

### M6 Deployment (P1/P2)

| # | Fitur | Kriteria terima |
|---|---|---|
| 6.1 | Overview: versi aktif, commit, uptime, port | Sesuai manifest dan proses |
| 6.2 | History: daftar start/stop/deploy + durasi | Urut waktu, bisa difilter |
| 6.3 | Preview: buka app lewat reverse-proxy `/p/<slug>/` | Asset dan WS app tetap jalan |
| 6.4 | Deploy: `git pull` + restart + rollback otomatis | Gagal → balik ke versi lama |

### M7 Navigasi

Struktur rail dari file konfigurasi (agar mudah ditambah tanpa ubah kode):

```
Panel
  Overview
  Pengguna
  Buat pengguna

Deployment  (P1)
  Overview
  History
  Preview   (P2)
  Deploy

Logs
  Semua
  Server
  App
  Error
  Access

Alerts
  Aktif
  Riwayat
  Rules

Apps
  Daftar
  Buat baru
  Unregistered

Console
  Per app (drawer)

Sistem
  Resources
  Storage
  Network
  Battery
```

Tujuan yang belum dibangun ditandai `belum` dan tidak bisa diklik.

### M8 Keamanan

| # | Fitur | Kriteria terima |
|---|---|---|
| 8.1 | Bind `127.0.0.1:8080`, akses via `tailscale serve --https=8444` | Port 443 tidak ditimpa (milik statmon) |
| 8.2 | Rate limit login + lockout | 5 gagal → delay 60 detik |
| 8.3 | Whitelist perintah di console | `rm -rf /` butuh konfirmasi |
| 8.4 | Audit trail: siapa jalankan apa | Tercatat di tabel `audit` |
| 8.5 | Wake-lock + whitelist doze (root) | Panel tidak dibunuh Android saat idle |

### M9 Pengguna dan Role

| # | Fitur | Kriteria terima |
|---|---|---|
| 9.1 | Setup wizard admin pertama | Instalasi baru wajib buat admin sebelum pakai |
| 9.2 | Admin buat / ubah / nonaktifkan akun | Nonaktif tidak bisa login, sesi langsung dicabut |
| 9.3 | 3 role: admin, operator, viewer | Matriks izin ditegakkan di server |
| 9.4 | Reset password | Password sementara wajib diganti saat login pertama |
| 9.5 | Tidak ada registrasi publik | Tidak ada endpoint daftar mandiri |
| 9.6 | Minimal 1 admin aktif | Admin tidak bisa demosi atau hapus dirinya sendiri |
| 9.7 | Daftar sesi aktif + cabut sesi | Bisa logout device lain |
| 9.8 | Audit per user (actor_id) | Setiap aksi tulis tercatat |

---

## 7. Desain UI

### 7.1 Watak

Panel ini adalah alat ukur, bukan aplikasi konsumen. Orang yang membukanya sedang mengerjakan sesuatu, bukan menjelajah.

Tiga hal yang menentukan keputusan visual:

- **Status harus terbaca sebelum pengguna mencarinya.** Warna status (hijau, kuning, merah) ada di kartu, di rail, di topbar. Kalau harus membaca label untuk tahu apakah sesuatu jalan atau tidak, desainnya gagal.
- **Aksi berbahaya harus terasa berbahaya sebelum diklik.** Tombol hapus, nonaktifkan, force kill warna merah dengan border yang lebih gelap. Modal konfirmasi menyebut nama target secara eksplisit.
- **Kepadatan data lebih penting dari kelegaan.** Panel ini dibuka di layar 6 inci dalam sesi singkat. Spasi berlebih memaksa scroll tanpa alasan.

### 7.2 Palet

Arah aktif: **Night watch, blue-slate** (lihat `../DESIGN.md` untuk versi kanonik).

| Token | Hex | Peran |
|---|---|---|
| `--bg` | `#0d1418` | Latar halaman |
| `--surf` | `#141d22` | Panel, kartu, rail |
| `--surf-2` | `#1b262c` | Kontrol, baris tabel hover |
| `--surf-3` | `#243239` | Header tabel, hover kedua |
| `--term` | `#0a1013` | Latar konsol |
| `--line` | `#2c3b43` | Pemisah 1px |
| `--line2` | `#62787f` | Border kontrol |
| `--text` | `#e6e4dc` | Teks utama |
| `--muted` | `#a8b4b7` | Teks sekunder |
| `--dim` | `#8a989c` | Teks tersier, placeholder |
| `--accent` | `#7db3e8` | Aksi utama, item aktif, signal rule, informasi |
| `--accent-ink` | `#08131d` | Teks di atas accent |
| `--ok` | `#7fbf9e` | Status jalan atau sehat |
| `--warn` | `#e2b35e` | Peringatan |
| `--crit` | `#e07f74` | Berhenti, gagal, aksi destruktif |
| `--chart-cpu` | `#7db3e8` | Seri CPU di grafik |
| `--chart-ram` | `#a99ae3` | Seri RAM di grafik |
| `--chart-rx` | `#6cc6c8` | Seri jaringan masuk |
| `--chart-tx` | `#d893b8` | Seri jaringan keluar |

Rasio kontras terukur (WCAG AA butuh 4.5:1 untuk teks normal):

| Pasangan | Rasio |
|---|---|
| `--text` / `--bg` | 14.59 |
| `--text` / `--surf` | 13.43 |
| `--muted` / `--surf` | 8.04 |
| `--accent` / `--surf` | 7.72 |
| `--accent-ink` / `--accent` | 8.46 |
| `--ok` / `--surf` | 8.02 |
| `--warn` / `--surf` | 8.83 |
| `--crit` / `--surf` | 6.07 |
| `--dim` / `--surf-2` | 5.18 |
| `--text` / `--term` | 15.04 |
| `--dim` / `--surf-3` | 4.43 (dihindari) |

`--dim` tidak dipakai di atas `--surf-3`. `--accent` tidak untuk warning; warning memakai `--warn`. Hijau, kuning, dan merah hanya semantik status. Grafik memakai token `--chart-*`. Level log: debug `--dim`, info `--accent`, warn `--warn`, error `--crit`. Merah berongga menandai app berhenti, merah penuh menandai app gagal.

### 7.3 Tipografi

**Lexend 400/500/600** untuk seluruh antarmuka. Font di-bundle di `static/fonts/` via `@font-face`, tidak lewat CDN, agar panel bisa diakses offline.

Mono (`ui-monospace`, `Cascadia Mono`, `Consolas`) hanya di tiga tempat: isi konsol, baris log mentah, JSON manifest. Alasannya konkret: kolom karakter harus sejajar dan escape sequence butuh lebar tetap. Pakai mono di luar tiga konteks itu = membuatnya lebih susah dibaca tanpa alasan.

Angka KPI dan kolom yang nilainya berubah: `font-variant-numeric: tabular-nums`. Tanpa ini, angka akan bergeser saat update dan terasa tidak stabil.

Tidak ada label huruf kapital semua dengan letter-spacing lebar. Itu bukan hirarki, itu kebiasaan lama yang mengorbankan keterbacaan.

### 7.4 Spasi dan Bentuk

Spasi berbasis grid 4px. Deviasi dari kelipatan 4 hanya kalau ada alasan struktural yang jelas.

| Elemen | Nilai |
|---|---|
| Radius panel dan kartu | 16px |
| Radius kontrol (tombol, input, chip) | 10px |
| Radius tag kecil | 6px |
| Radius tombol ikon | 8px |
| Pemisah | Garis `1px var(--line)` |
| Bayangan | Hanya console drawer (satu-satunya lapisan yang benar-benar mengambang) |
| Padding panel | 16px |
| Jarak antar bagian | 24px |
| Tap target minimal | 44px |

Radius mengikuti permintaan pemilik produk: 16px untuk panel, 10px untuk kontrol, 6px untuk tag, 8px untuk tombol ikon. Sudut membulat membuat panel gelap terasa lebih lembut di layar malam, sementara garis 1px dan tanpa bayangan menjaga ketegasannya. Tabel dan konsol ikut membulat karena keduanya panel, bukan lembar cetak.

Bayangan dibatasi satu tempat: console drawer. Di antarmuka padat, kalau semua elemen punya bayangan, mata tidak tahu apa yang penting.

### 7.5 Signal Rule

Garis aksen 2px yang menandai tepat satu hal aktif per layar: item navigasi aktif, tab aktif, panel yang sedang terbuka.

Fungsinya posisional, bukan dekoratif. Di antarmuka dengan banyak item serupa, penanda ini memberi anchor "kamu di sini" tanpa membutuhkan highlight area besar yang memakan ruang.

`--accent` hanya untuk aksi utama, item aktif, informasi, dan signal rule. Warning memakai `--warn`. Kalau aksen dipakai untuk keduanya, penanda kehilangan maknanya.

### 7.6 State Layar

Setiap layar wajib punya empat state. Tanpa keempat state ini, layar belum selesai.

| State | Yang ditampilkan |
|---|---|
| **Kosong** | Ilustrasi ringkas + satu kalimat konteks + satu CTA jelas. Bukan blank putih, bukan teks "Belum ada data." |
| **Memuat** | Skeleton placeholder sesuai bentuk konten yang akan muncul. Bukan spinner penuh layar. |
| **Gagal** | Pesan error spesifik (bukan "terjadi kesalahan"), sumber masalah kalau diketahui, tombol coba lagi. |
| **403** | Pesan izin yang jelas, bukan 404. Viewer yang buka konsol harus tahu kenapa, dan tahu harus minta apa ke siapa. |

State "memuat" pakai skeleton, bukan spinner, karena skeleton mempertahankan tata letak halaman sehingga konten yang akhirnya muncul tidak terasa seperti lompatan.

### 7.7 Komponen

**Topbar** (tinggi 56px, sticky):
- Kiri: burger (mobile), wordmark `portal`, info host
- Tengah: search
- Kanan: avatar + nama + role, tombol keluar
- Di bawah 980px: host disembunyikan, burger muncul
- Di bawah 640px: search disembunyikan

**Rail navigasi** (lebar 236px di desktop):
- Di desktop: selalu terlihat, sticky
- Di mobile (<900px): drawer tersembunyi di kiri, muncul via burger, overlay dengan transition 160ms
- Item aktif: `border-left: 2px solid var(--accent)`, background `--surf-2`
- Semua item yang tampil adalah tujuan nyata. Tidak ada item `belum` yang tidak bisa diklik.
- Daftar app di bawah sebagai shortcut ke konsol masing-masing, lengkap dengan ikon atau lingkaran status

**Kartu App** (grid 3 kolom di desktop, 2 di tablet, 1 di HP):
- Ikon app opsional atau lingkaran status di kiri nama
- Sparkline CPU 10 titik terakhir
- Metrik ringkas: cpu dan ram
- Status teks: "jalan, 6 hari" / "berhenti, dihentikan 2 hari lalu"
- Tombol `Buka konsol` dan tautan `Statistik` selalu terlihat, bukan muncul saat hover
- App gagal dipindah ke band "Perlu perhatian" agar hierarki jelas

**KPI dan statistik**:
- KPI overview: 4 kolom di desktop, 2x2 di tablet, 1 kolom di HP. Angka besar dengan unit kecil dan footnote di bawah.
- `#stats`: kartu CPU, RAM, jaringan masuk, jaringan keluar, grafik jaringan, beban per app, dan ringkasan angka. Rentang 1 jam sampai 1 tahun mengubah sampel.
- `#app-stats`: pemilih app, identitas app, empat kartu metrik, grafik CPU/RAM, grafik jaringan, detail proses, dan tabel sampel.
- Grafik SVG lokal dengan legenda berisi angka terakhir. Sumbu waktu menampilkan jam, hari, atau minggu sesuai sortir. Arah sortir: Jam, Hari, Mingguan. Tooltip muncul saat hover di perangkat berkursor dan saat tap di layar sentuh, berisi waktu dan nilai tiap seri. Tidak ada library grafik eksternal.

**Console drawer** (lebar `min(660px, 100%)`, slide dari kanan):
- Header: nama app, status dot + teks, tombol tutup
- Toolbar: Hentikan, Kirim Ctrl+C, Bersihkan
- Area terminal: `font-size 12.5px`, background `--term` (sedikit lebih gelap dari `--bg`)
- Input bar bawah: prompt `$` memakai `--accent`, input mono
- Box-shadow `-20px 0 50px rgba(0,0,0,.5)` sebagai satu-satunya bayangan di panel
- Di mobile (<640px): melebar ke 100% layar

**Form buat app** (2 kolom):
- Kiri: semua input (Identitas, Runtime, Preview + Log, Dependensi)
- Kanan: ringkasan "Yang akan dibuat" (folder path, tmux session, port, status) + pratinjau manifest yang update live
- Di bawah 900px: kolom kanan turun ke bawah form
- Manifest ditampilkan via `<details>`, bisa disalin
- Setelah submit berhasil: tampilkan "done state" dengan ringkasan dan tombol ke overview atau konsol

**Modal konfirmasi** (centered, max 440px):
- Muncul untuk aksi destruktif: nonaktifkan akun, force kill, hapus app
- Selalu menyebut nama target secara eksplisit (kartu dengan nama dan email, atau nama app)
- Tombol konfirmasi warna `--crit` untuk aksi destruktif
- Tidak ada modal untuk aksi yang mudah di-undo

**Toast** (pojok kanan atas):
- Auto-dismiss 3 detik
- Hanya untuk umpan balik aksi sukses ("Akun dibuat", "App dihentikan")
- Tidak untuk error (error ditampilkan inline atau di halaman)

### 7.8 Perilaku Interaksi

**Focus management**: saat drawer konsol dibuka, fokus pindah ke input konsol. Saat ditutup, fokus kembali ke trigger button. Tanpa ini, pengguna keyboard tersesat.

**Form validation**: inline, per field, saat blur atau submit. Pesan error di bawah field, warna `--crit`, teks spesifik ("Slug sudah dipakai" bukan "Input tidak valid"). Isian wajib memakai bintang merah `*` sesudah label dan atribut `required` + `aria-required`.

**Hover**: hanya aktif di perangkat berkursor presisi lewat `@media (hover: hover) and (pointer: fine)`. Di layar sentuh tidak ada efek hover; umpan balik memakai `:active` dan `:focus-visible`.

**Ikon app**: opsional. Kosong berarti lingkaran status. Warna ikon mengikuti kondisi app (hijau jalan, merah berongga berhenti, merah penuh gagal), bukan pilihan bebas pengguna.

**Optimistic update**: untuk start/stop/restart, status kartu berubah langsung ke "memuat" sebelum konfirmasi dari server. Kalau server gagal, status dikembalikan dan error ditampilkan.

**Reconnect WebSocket**: kalau `/ws/events` atau `/ws/console` putus, coba ulang dengan exponential backoff (1s, 2s, 4s, max 30s). Topbar menampilkan indikator `--warn` saat WS tidak tersambung.

**Keyboard**: semua aksi bisa dilakukan lewat keyboard. Tab order mengikuti urutan visual. Escape menutup drawer dan modal.

### 7.9 Aturan yang Tidak Bisa Dilanggar

- Tidak ada gradient, glow, glassmorphism, atau bayangan dekoratif.
- Tidak ada label huruf kapital semua dengan letter-spacing.
- Tidak ada em dash di teks antarmuka.
- Tidak ada animasi scroll reveal atau parallax.
- Transisi state (hover, fokus, buka tutup) maksimal 180ms. Lebih dari itu terasa lambat di konteks monitoring.
- Navigasi hanya memuat tujuan yang sudah ada. Yang belum dibangun ditandai `belum` dan tidak bisa diklik.
- Angka di mockup diberi label "data contoh" yang selalu terlihat.
- Setiap kontrol punya perilaku nyata, atau tidak dipamerkan sebagai kontrol.

---

## 8. Keamanan dan Role

### Matriks izin

| Aksi | admin | operator | viewer |
|---|:---:|:---:|:---:|
| Lihat overview, statistik, log | ya | ya | ya |
| Buka console | ya | ya | tidak |
| Start / stop / restart app | ya | ya | tidak |
| Deploy dan rollback | ya | ya | tidak |
| Buat / hapus app, ubah manifest | ya | tidak | tidak |
| Kelola pengguna dan role | ya | tidak | tidak |
| Ubah pengaturan sistem | ya | tidak | tidak |
| Kontrol hardware Android | ya | ya | tidak |
| Lihat audit trail | ya | tidak | tidak |

Izin ditegakkan di server pada setiap request, bukan hanya disembunyikan di UI.

### Alur auth

1. `POST /api/auth/login`: verifikasi `hashlib.scrypt` → buat session UUID → set HTTP-only cookie `sid`.
2. Setiap request: baca cookie → cari di tabel `sessions` → cek `revoked_at IS NULL` dan `expires_at > now()`.
3. Logout atau admin nonaktifkan akun: isi `revoked_at` → semua sesi terkait langsung tidak valid.
4. Rate limit: 5 gagal berturut-turut → delay 60 detik.
5. Setup wizard: `POST /api/setup` hanya aktif kalau tabel `users` kosong.

---

## 9. Keputusan Stack

Hasil pengujian langsung di Infinix X650C (PRoot Debian, Android 9, Magisk 30.7):

```
python3 3.13.5 + sqlite3 3.46.1 + fastapi 0.162.0 + uvicorn 0.54.0
+ websockets + watchdog + pty/forkpty (stdlib) + hashlib.scrypt (stdlib)
=> semua tersedia, 0 kompilasi native
```

Node v20.19.2 di device tidak punya `node:sqlite` (fitur Node 22+). `better-sqlite3` dan `node-pty` butuh native build. Node dieliminasi.

**Stack resmi: Python 3.13 + FastAPI + Uvicorn.**

| Kebutuhan | Solusi | Alasan |
|---|---|---|
| Web framework | FastAPI + Starlette | Async, validasi Pydantic, schema otomatis |
| Server ASGI | Uvicorn | HTTP dan WS dalam satu proses |
| Database | `sqlite3` stdlib | Nol dependensi, transaksional, cukup untuk 1-3 user |
| Folder watcher | `watchdog` polling 2s | Polling lebih andal dari inotify di PRoot |
| Konsol PTY | `pty` + `os.forkpty` stdlib | PTY Unix asli tanpa native addon |
| Password KDF | `hashlib.scrypt` stdlib | n=2^14, r=8, p=1, salt 16B. Setara aman untuk skala ini |
| Android bridge | `subprocess.run(["ssh", ...])` | `shell=False` mencegah injection, timeout 15s |

**Supervisor**: tidak ada `runit` atau `s6` di device. Pakai dua script:
- `/root/start-portal.sh`: `flock` (single instance) + cek port 8080 di `/proc/net/tcp` + `setsid nohup uvicorn`.
- `/root/watchdog.sh`: loop `sleep 30`, cek port, panggil start-portal kalau mati.

Keduanya dijalankan dari Termux host, bukan dari dalam PRoot. Kalau PRoot mati, script di dalamnya juga mati.

**Akses remote**: `tailscale serve --bg --https=8444 http://127.0.0.1:8080`. Port 8444 tailnet-only. Port 443 tidak disentuh karena sudah dipakai `statmon` dengan Funnel aktif.

**Aturan wajib untuk Android bridge** (semua kode yang panggil SSH 8024):
1. Selalu `subprocess.run(list)`, tidak pernah `shell=True`.
2. Whitelist perintah. Web tidak boleh kirim perintah bebas.
3. Path allowlist: hanya `/root` dan `/home`, blok `..` dan symlink keluar.
4. Timeout maksimal 15 detik per panggilan.
5. Setiap panggilan dicatat di tabel `audit`.

---

## 10. Risiko dan Mitigasi

| Masalah | Akar masalah | Solusi |
|---|---|---|
| Input web tidak sinkron dengan terminal | Pakai pipe, bukan PTY: child tidak mode tty, tidak ada echo | Pakai PTY asli via `pty`/`os.forkpty`. Satu sumber kebenaran = 1 tmux session. Web dan `tmux attach` lihat hal yang sama |
| Ctrl+C tidak bekerja di web | SIGINT butuh terminal untuk dikirim ke foreground process group | Kirim byte `0x03` ke PTY. Force kill = `kill -TERM/-KILL` ke pgid |
| Log 1 tahun membengkak | Simpan mentah | Rollup + kompresi gz + index (lihat §3) |
| Android mematikan proses | Doze / low-memory killer | `termux-wake-lock`, whitelist doze via root, supervisor restart |
| Panel mati, app ikut mati | Panel jadi parent proses | App dijalankan di tmux, detached dari panel |
| `su` di PRoot bukan Magisk | PRoot punya `/usr/bin/su` util-linux sendiri | Semua perintah root Android lewat SSH ke host Termux:8024 |
| `settings`/`dumpsys` gagal dari PRoot | Security exception | SSH 8024 → `su -c 'settings ...'` (terverifikasi berhasil) |
| Port 443 bentrok | Sudah dipakai statmon dengan Funnel aktif | Pakai port 8444 untuk Tailscale serve |
| Supervisor `runit`/`s6` tidak ada | PRoot minimal | `start-portal.sh` + `watchdog.sh` di Termux host |
| Race condition multi-viewer konsol | Dua tab kirim ke PTY bersamaan | asyncio lock per slug: writer eksklusif, viewer lain read-only |

---

## 11. Roadmap Fase

| Fase | Isi | Hasil |
|---|---|---|
| F0 | Scaffold + auth + setup wizard + SQLite + supervisor | Panel bisa dibuka, admin dibuat, login per role jalan |
| F1 | M1 Registry + M3 Console | Bisa kelola dan kontrol app tanpa SSH |
| F2 | M4 Logs + M2 metrik 24 jam | Bisa pantau dan debug |
| F3 | M5 Alerts + M2 rollup 1 tahun | Bisa deteksi lonjakan |
| F4 | M6 Deployment + preview proxy | Siklus deploy dari web |
| F5 | M8 hardening + script install Termux | Siap dipakai harian |

Dependensi antar fase: F0 → F1 → F2 → F3 → F4 → F5. F3 bisa jalan paralel dengan F4.

---

## Matriks Ketersediaan Modul

| Modul | Rencana | Kode | Status |
|---|:---:|:---:|---|
| M0 Fondasi | ada | tidak | belum |
| M1 Registry App | ada | tidak | belum |
| M2 Statistik | ada | tidak | belum |
| M3 Console | ada | tidak | belum |
| M4 Logs | ada | tidak | belum |
| M5 Alerts | ada | tidak | belum |
| M6 Deployment | ada | tidak | belum |
| M7 Navigasi | ada | tidak | belum |
| M8 Keamanan | ada | tidak | belum |
| M9 Pengguna dan Role | ada | tidak | belum |

Yang tersedia sekarang: 0 fitur kode. Repo berisi dokumen dan mockup UI di `sketches/005-kendali/index.html`.
