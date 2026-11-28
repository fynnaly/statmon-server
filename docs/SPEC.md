# SPEC: Portal App (Kontrol Panel Server Termux)

> Turunan teknis dari `docs/PLAN.md`. Status: **draft v0.1** (belum ada kode).
> Target lingkungan: Android + **Termux** + **proot-distro**, device **sudah root**.

---

## Arsitektur Ringkas
- **Backend:**
  - FastAPI (Python 3.13 + Uvicorn)
  - SQLite3 & PTY via stdlib Python
- **Frontend:**
  - Vanilla JS (SPA murni tanpa build step)
  - xterm.js
- **Tipografi:**
  - Lexend: download sekali ke `static/fonts/`, pakai `@font-face`
- **Tidak pakai:**
  - Modul native C/C++ yang butuh kompilasi (`node-gyp`, `make`, `clang` jangan; maksimalkan stdlib Python)
  - 
---

## 1. Scope

**Termasuk:** panel web untuk mendeteksi app, menjalankan/menghentikan app, console real-time,
log terpusat, statistik historis ≥1 tahun, alert, dan riwayat deployment, semuanya dari browser,
tanpa SSH manual.

**Tidak termasuk (non-goal):**

- Bukan CI/CD penuh (tidak build image, tidak orkestrasi multi-node).
- Bukan multi-tenant SaaS (1 instalasi = 1 device/server).
- Bukan manajemen device Android lain dari jarak jauh.
- Bukan pengganti `systemd` (Android tidak punya systemd).

---

## 1a. Arah UI (keputusan)

- Shell: gaya konsol developer infrastruktur dengan garis 1px tajam, sudut 8px/6px/4px, mode ganda Gelap dan Terang yang terverifikasi WCAG AA, daftar app mendukung tampilan Tabel maupun Kartu, dan konsol dibuka sebagai drawer penuh (`sketches/007-console`).
- Login, overview, pengguna, buat pengguna, buat app, logs, alerts, deploy, konsol, dan gallery
  state ada di mockup yang sama.
- Form buat app memakai dua kolom: isian di kiri, ringkasan folder/tmux/port dan pratinjau manifest
  di kanan. Di bawah 900px kolom kanan turun ke bawah form.
- Isian wajib ditandai bintang merah `*` sesudah label, bukan kata "wajib". Atribut `required` dan
  `aria-required` ikut dipasang.
- Ikon app opsional. Pemilih ikon memakai Material Symbols yang sama; kosong berarti lingkaran
  status. Warna ikon mengikuti kondisi app (hijau jalan, merah berhenti atau gagal).
- Animasi hover hanya aktif di perangkat berkursor presisi. Di layar sentuh tidak ada efek hover.
- Deploy menampilkan status Tailscale: tailnet, URL `tailscale serve`, URL preview per app, uji
  koneksi, dan riwayat rilis dengan rollback.
- Statistik punya dua cakupan. Overview dan halaman `#stats` memakai data gabungan seluruh app dan
  sistem. Halaman `#app-stats` memakai satu app yang dipilih eksplisit. Kartu app punya tautan ke
  halaman app tersebut.
- Grafik memakai SVG lokal dan legenda berisi angka terakhir. Tidak ada library grafik eksternal.
- Setiap layar wajib punya state kosong / loading / error / 403. Acuannya gallery di `#states`.

## 2. Arsitektur

```
Browser (xterm.js + SPA)
        │  HTTP (REST)          │  WebSocket
        ▼                       ▼
┌──────────────────────────────────────────────┐
│ Panel Server (Python + FastAPI)     :8080    │
│  ├─ Registry App   (scan folder + manifest)  │
│  ├─ Metrics        (baca /proc, rollup DB)   │
│  ├─ Log Hub        (tail + rotate + index)   │
│  ├─ Console Bridge (PTY ⇄ WebSocket)         │
│  └─ Alert Engine   (rule → notifikasi)       │
└───────────────┬──────────────────────────────┘
                │ spawn / tmux / PTY (root)
                ▼
┌──────────────────────────────────────────────┐
│ proot-distro (Debian/Ubuntu), app pengguna   │
│  /root/apps/<slug>/  ← manifest.json         │
└──────────────────────────────────────────────┘
```

Prinsip: **panel tidak pernah jadi middleman data app**. Panel hanya membaca (file, `/proc`, log)
dan mengirim sinyal (start/stop/PTY). Kalau panel mati, app tetap jalan.

---

## 2a. Jembatan Root Android

> Fakta diverifikasi langsung di perangkat: Infinix X650C · Android 9 · Magisk 30.7.
> Referensi lengkap: `docs/Android-Root-Component-API.md`.

Panel Server berjalan di dalam **PRoot Debian**. Dari PRoot, `su` yang tersedia adalah
`/usr/bin/su` (util-linux) — bukan Magisk. Perintah Android yang butuh root Magisk
(seperti `settings`, `dumpsys`, `cmd`) akan gagal jika dipanggil langsung.

**Solusi yang terverifikasi:** semua perintah root Android harus melalui SSH ke host Termux.

```
Panel Server (PRoot)
  │  child_process.execFile("ssh", [...args, "su -c '<perintah>'"])
  ▼
sshd Termux  127.0.0.1:8024  (key auth, user u0_a138)
  │  su -c → Magisk root  context=u:r:magisk:s0
  ▼
Android framework  (am / pm / settings / dumpsys / cmd)
```

### Empat kelompok akses Android

| Grup | Cara akses | Contoh |
|---|---|---|
| **A — Root Magisk** | SSH 8024 → `su -c` | `settings`, `dumpsys`, `cmd`, `pm` |
| **B — ADB tanpa root** | SSH 8024 langsung | `am start`, `getprop`, `input`, `screencap` |
| **C — Termux API** | SSH 8024, binary `termux-*` | `termux-battery-status`, `termux-wake-lock` |
| **D — Shizuku** | Belum diverifikasi | Alternatif `su` berbasis ADB (fase lanjutan) |

### Pola aman pemanggilan (wajib `execFile`, bukan `exec`)

```js
// Node.js — JANGAN pakai exec("ssh ... " + userInput)
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

const SSH_ARGS = [
  '-i', '/root/.ssh/host_termux',
  '-p', '8024',
  '-o', 'BatchMode=yes',
  '-o', 'StrictHostKeyChecking=no',
  '-o', 'ConnectTimeout=8',
  'u0_a138@127.0.0.1'
];

// Whitelist — web TIDAK boleh kirim perintah bebas
const CMD = {
  battery:        "dumpsys battery",
  brightness_get: "settings get system screen_brightness",
  brightness_set: (v) => `settings put system screen_brightness ${parseInt(v, 10)}`,
  packages:       "pm list packages -3",
};

async function androidCall(name, arg) {
  const entry = CMD[name];
  if (!entry) throw new Error('perintah tidak diizinkan');
  const cmd = typeof entry === 'function' ? entry(arg) : entry;
  const remote = name.startsWith('brightness_set')
    ? `su -c ${JSON.stringify(cmd)}`   // butuh root Magisk
    : `su -c ${JSON.stringify(cmd)}`;
  const { stdout } = await run('ssh', [...SSH_ARGS, remote], { timeout: 15000 });
  return stdout.trim();
}
```

Alasan `execFile`: argumen tidak lewat shell → menghindari command injection.
`JSON.stringify(cmd)` memberi quoting aman untuk sisi remote.

### Sumber metrik sistem (M2)

| Metrik | Sumber | Grup |
|---|---|---|
| CPU (sistem) | `/proc/stat` | Dibaca langsung di PRoot |
| RAM (sistem) | `/proc/meminfo` | Dibaca langsung di PRoot |
| CPU/RAM per app | `/proc/<pid>/stat`, `/proc/<pid>/status` | Dibaca langsung di PRoot |
| Disk | `statvfs` / `df` | Dibaca langsung di PRoot |
| Baterai (level, suhu, status) | `termux-battery-status` → JSON | Grup C, SSH 8024 |
| Suhu alternatif | `dumpsys battery` | Grup A, SSH 8024, `su -c` |
| Uptime | `/proc/uptime` | Dibaca langsung di PRoot |
| Network (rx/tx) | `/proc/net/dev` | Dibaca langsung di PRoot |

Metrik `/proc` tidak butuh root dan tidak butuh SSH — dibaca panel langsung dari PRoot.
Hanya baterai dan suhu yang perlu jalur SSH 8024.

---

## 3. Konsep inti: App & `manifest.json`

Satu folder di `apps_root` yang punya `manifest.json` = satu app. Tanpa manifest → diabaikan
(tapi muncul di "Unregistered" agar bisa didaftarkan lewat form).

```json
{
  "schema": 1,
  "slug": "absen-app",
  "name": "Absen App",
  "description": "Aplikasi absensi siswa",
  "author": "Ghif",
  "version": "1.2.0",
  "runtime": { "type": "node", "entry": "index.js", "cwd": ".", "env": { "PORT": "3001" } },
  "port": 3001,
  "preview": { "url": "http://127.0.0.1:3001", "healthcheck": "/" },
  "logs": { "dir": "logs", "pattern": "*.log" },
  "depends_on": [],
  "tags": ["sekolah"],
  "icon": "badge"
}
```

Aturan:

- `slug` wajib unik, regex `^[a-z0-9][a-z0-9-]{1,31}$`, dipakai sebagai nama tmux session (`portal-<slug>`).
- `icon` opsional. Nilai dari daftar Material Symbols yang disediakan panel (`badge`, `point_of_sale`, `database`, `chat`, `public`, `inventory_2`, `school`, `analytics`, `api`, `settings`). Kosong atau tidak ada berarti UI memakai lingkaran status: hijau saat jalan, merah berongga saat berhenti, merah penuh saat gagal.
- File di-*watch*; perubahan manifest → reload tanpa restart panel.
- `name`/`description`/`author` boleh berubah kapan saja (PLAN §1: "nama app bisa berganti").
- Validasi via JSON Schema; manifest invalid → status `broken`, tampil di Alerts.

---

## 4. Breakdown fitur

Prioritas: **MVP** (harus ada), **P1** (setelah MVP jalan), **P2** (nice to have).

### M0: Fondasi (MVP)
| # | Fitur | Kriteria terima |
|---|---|---|
| 0.1 | Panel server jalan di Termux, bind `127.0.0.1:8080` | `curl /api/health` → 200 |
| 0.2 | SPA + routing + layout rail (drawer di HP) | halaman render di HP & desktop |
| 0.3 | Auth multi-user (`hashlib.scrypt` stdlib + session cookie + role) | tanpa login tidak bisa akses API |
| 0.4 | SQLite + migrasi skema | DB terbentuk otomatis saat start |
| 0.5 | Service supervisor via `start-portal.sh` + `/root/watchdog.sh` | panel hidup lagi otomatis setelah crash/reboot |

### M1: Registry App (MVP)
| # | Fitur | Kriteria terima |
|---|---|---|
| 1.1 | Auto-scan `apps_root` → deteksi folder + manifest | app baru muncul < 3 dtk tanpa reload |
| 1.2 | Form buat app → generate folder + `manifest.json` (PLAN §2) | submit → app langsung terdaftar |
| 1.3 | Edit manifest dari UI (validasi schema) | field invalid ditolak dengan pesan jelas |
| 1.4 | Hapus/arsip app (folder dipindah, bukan `rm -rf`) | konfirmasi + masuk `trash/` |
| 1.5 | Start / stop / restart app | status berubah real-time di UI |
| 1.6 | Status app: `running / stopped / crashed / broken` | deteksi proses mati tak terduga → `crashed` |
| 1.7 | Ikon app opsional dari daftar Material Symbols | ikon dan lingkaran status ikut warna kondisi app |

### M2: Statistik (MVP untuk 24 jam, P1 untuk 1 tahun)
| # | Fitur | Kriteria terima |
|---|---|---|
| 2.1 | Metrik sistem: CPU, RAM, disk, suhu, battery, uptime | grafik 1 jam terisi |
| 2.2 | Metrik per app: CPU, RAM (RSS), disk, uptime, restart count | angka cocok dengan `ps`/`top` |
| 2.3 | Rollup: raw 7 hari → hourly 90 hari → daily 400 hari | query `range=1y` < 300 ms |
| 2.4 | Deteksi lonjakan (spike) sederhana (z-score / ambang) | muncul penanda di grafik |
| 2.5 | Ukuran data terkendali | total DB metrik < 50 MB setelah 1 tahun |

UI statistik:

- Home dashboard dan `#stats` menampilkan CPU, RAM, disk, dan jaringan masuk/keluar gabungan.
- `#stats` punya rentang 1 jam, 24 jam, 30 hari, dan 1 tahun. Mengubah rentang mengubah sampel yang digambar.
- Sortir chart memakai tiga pilihan: Jam, Hari, Mingguan. Sumbu waktu mengikuti pilihan ini.
- Tooltip chart menampilkan waktu sampel dan nilai tiap seri. Muncul saat hover di perangkat berkursor dan saat tap di layar sentuh.
- `#app-stats` menampilkan CPU, RAM, jaringan masuk/keluar, uptime, jumlah restart, dan sampel terakhir untuk satu app.
- App berhenti atau gagal menampilkan sampel nol, bukan data palsu.

Sumber metrik per jenis (detail teknis lihat §2a):

| Metrik | Jalur pengambilan |
|---|---|
| CPU, RAM, disk, net, uptime | `/proc/*` — langsung dari PRoot, tanpa SSH |
| Baterai (level, suhu, status) | `termux-battery-status` via SSH 8024 (Grup C) |
| Suhu alternatif | `su -c 'dumpsys battery'` via SSH 8024 (Grup A) |

### M3: Console (MVP), inti "tanpa SSH"
| # | Fitur | Kriteria terima |
|---|---|---|
| 3.1 | Terminal per app di browser (xterm.js + WS) | `ls` menampilkan warna & output benar |
| 3.2 | Input sinkron dua arah dengan PTY | ketik di web = muncul di `tmux attach` |
| 3.3 | Ctrl+C = kirim byte `0x03` ke PTY (bukan "kill") | proses foreground berhenti, shell tetap hidup |
| 3.4 | Force stop (SIGTERM → SIGKILL ke process group) | app bandel tetap mati |
| 3.5 | Resize terminal (SIGWINCH) | `nano`/`htop` tidak berantakan |
| 3.6 | Riwayat scrollback (ring buffer 2000 baris) | reconnect tetap lihat output terakhir |
| 3.7 | Multi-viewer (baca bersama, tulis eksklusif) | 2 tab tidak saling tabrak |
| 3.8 | Idle timeout + batas sesi | sesi mati otomatis setelah idle |

### M4: Logs (MVP)
| # | Fitur | Kriteria terima |
|---|---|---|
| 4.1 | Tail log per app (WebSocket) | baris baru muncul < 1 dtk |
| 4.2 | Agregasi "semua log" (app + panel + sistem) | satu halaman, bisa difilter |
| 4.3 | Filter: app, level, rentang waktu, pencarian teks | kombinasi filter konsisten |
| 4.4 | Rotasi harian + kompresi (gz) | file > 50 MB ter-rotate otomatis |
| 4.5 | Index ringan (level, ts, app, offset) → file mentah | pencarian 30 hari < 1 dtk |
| 4.6 | Retensi & purge otomatis | log > N hari dihapus terjadwal |

UI logs memakai satu daftar padat dengan chip level, pencarian teks, filter app, empty state, dan
tombol muat bertahap. Filter hanya berlaku pada baris yang sudah dimuat; hitungan baris dan error
selalu terlihat.

### M5: Alerts (P1)
| # | Fitur | Kriteria terima |
|---|---|---|
| 5.1 | Alert internal: app crash, manifest invalid, panel error | muncul di halaman Alerts |
| 5.2 | Alert resource: disk > 90%, RAM > 90%, suhu tinggi | threshold bisa diatur |
| 5.3 | Alert konektivitas: internet mati, port tidak reachable | terdeteksi ≤ 1 menit |
| 5.4 | Dedup + counter (`count`, `first_seen`, `last_seen`) | 1 masalah = 1 baris |
| 5.5 | Acknowledge / mute / snooze | hilang dari badge setelah ack |
| 5.6 | Notifikasi keluar (opsional: Telegram/webhook) | terkirim saat severity ≥ warning |

UI alerts memakai satu baris per masalah, filter severity, tombol tandai dibaca per baris, dan aksi
tandai semua. Jumlah belum dibaca tampil di rail dan overview.

### M6: Deployment (P1/P2)
| # | Fitur | Kriteria terima |
|---|---|---|
| 6.1 | Overview: versi aktif, commit, uptime, port | sesuai isi manifest + proses |
| 6.2 | History: daftar start/stop/deploy + durasi | urut waktu, bisa difilter |
| 6.3 | Preview: buka app lewat reverse-proxy `/p/<slug>/` | asset & websocket app tetap jalan |
| 6.4 | Deploy: `git pull` + restart + rollback versi sebelumnya | gagal → otomatis balik ke versi lama |
| 6.5 | Panel Tailscale: tailnet, URL serve 8444, uji koneksi, salin URL preview | URL `https://server.pardus-tint.ts.net:8444` bisa disalin dan diuji |

UI deploy menampilkan langkah berurutan (tarik kode, dependensi, restart tmux, healthcheck), hasil
sukses atau gagal, riwayat rilis, dan aksi rollback. Tailscale ditampilkan sebagai bagian dari alur
karena akses remote dan preview memakai jalur yang sama.

### M7: Navigasi / Shell UI (MVP)
Rail berkategori (PLAN §Fitur 3), dari file konfigurasi agar mudah ditambah. Semua tujuan yang
tampil di mockup sudah dibangun; tidak ada item `belum` yang bisa diklik:

```
Deployment   → Overview · History · Preview · Deploy
Logs         → Semua · Server · App · Error · Access
Alerts       → Aktif · Riwayat · Rules
Apps         → Daftar · Buat Baru · Unregistered
Console      → Per app
Sistem       → Resources · Storage · Network · Battery · Statistik · Statistik app
```

### M8: Keamanan & Operasional (MVP)
| # | Fitur | Kriteria terima |
|---|---|---|
| 8.1 | Bind `127.0.0.1:8080` + akses via `tailscale serve --https=8444` | port 443 tidak ditimpa (milik statmon), tailnet-only |
| 8.2 | Rate limit login + lockout | 5 gagal → delay |
| 8.3 | Whitelist perintah berbahaya di console (opsional, bisa dimatikan) | `rm -rf /` butuh konfirmasi |
| 8.4 | Audit trail: siapa menjalankan apa | tercatat di tabel `audit` |
| 8.5 | Wake-lock + whitelist doze (root) | panel tidak dibunuh Android saat idle |

### M9: Pengguna & Role (MVP)

| # | Fitur | Kriteria terima |
|---|---|---|
| 9.1 | Bootstrap admin pertama (setup wizard) | instalasi baru wajib buat admin sebelum panel bisa dipakai |
| 9.2 | Admin buat / ubah / nonaktifkan akun | akun nonaktif tidak bisa login, sesi aktifnya langsung dicabut; username tidak bisa diubah setelah dibuat |
| 9.3 | 3 role: `admin`, `operator`, `viewer` | matriks izin di §4a ditegakkan **di server**, bukan cuma disembunyikan di UI |
| 9.4 | Reset password (admin generate, atau user ganti sendiri) | password sementara wajib diganti saat login pertama |
| 9.5 | Tidak ada registrasi publik | tidak ada endpoint daftar mandiri |
| 9.6 | Pengamanan akun | minimal 1 admin aktif harus ada; admin tidak bisa hapus/demosi dirinya sendiri |
| 9.7 | Daftar sesi aktif + cabut sesi | bisa logout device lain |
| 9.8 | Audit per user (`actor_id`) | setiap aksi tulis tercatat siapa pelakunya |

#### §4a Matriks izin

| Aksi | admin | operator | viewer |
|---|---|---|---|
| Lihat overview, statistik, log | ✅ | ✅ | ✅ |
| Buka console | ✅ | ✅ | ❌ |
| Start / stop / restart app | ✅ | ✅ | ❌ |
| Deploy & rollback | ✅ | ✅ | ❌ |
| Buat / hapus app, ubah manifest | ✅ | ❌ | ❌ |
| Kelola pengguna & role | ✅ | ❌ | ❌ |
| Ubah pengaturan sistem | ✅ | ❌ | ❌ |
| Kontrol hardware Android (brightness, wakelock) | ✅ | ✅ | ❌ |
| Lihat audit trail | ✅ | ❌ | ❌ |

Catatan: `viewer` tetap boleh melihat log, tapi isi console dan perintah yang dijalankan `operator`
tetap tercatat di audit, log tidak boleh jadi jalan pintas untuk aksi destruktif.

---

## 5. Matriks ketersediaan fitur

| Modul | Rencana | Kode | Status |
|---|---|---|---|
| M0 Fondasi | ✅ | ❌ | belum |
| M1 Registry App | ✅ | ❌ | belum |
| M2 Statistik | ✅ | ❌ | belum |
| M3 Console | ✅ | ❌ | belum |
| M4 Logs | ✅ | ❌ | belum |
| M5 Alerts | ✅ | ❌ | belum |
| M6 Deployment | ✅ | ❌ | belum |
| M7 Navigasi / Shell | ✅ | ❌ | belum |
| M8 Keamanan | ⚠️ implisit | ❌ | belum (tidak dibahas di PLAN) |
| M9 Pengguna & Role | ✅ (revisi) | ❌ | belum |

**Yang benar-benar tersedia sekarang: 0 fitur.** Repo belum berisi kode aplikasi. Yang ada baru
dokumen (`docs/PLAN.md`, `docs/SPEC.md`, `DESIGN.md`, `AGENT.md`) dan mockup UI di
`sketches/005-kendali/`.

---

## 6. Permukaan API

**REST**

```
GET    /api/health
POST   /api/auth/login | /api/auth/logout
GET    /api/auth/me                  (user + role + izin efektif)
PATCH  /api/auth/password            (ganti password sendiri)
GET    /api/users                    ?role=&q=&status=
POST   /api/users                    (admin only)
PATCH  /api/users/:id                (role, nama, status aktif)
POST   /api/users/:id/deactivate     (soft delete: is_active=0, sesi dicabut)
POST   /api/users/:id/activate
POST   /api/users/:id/reset-password (menghasilkan password sementara)
GET    /api/users/me/sessions
DELETE /api/users/me/sessions/:sid
GET    /api/apps                     ?status=&q=
POST   /api/apps                     (buat folder + manifest)
GET    /api/apps/:slug
PATCH  /api/apps/:slug/manifest
DELETE /api/apps/:slug
POST   /api/apps/:slug/start|stop|restart
GET    /api/apps/:slug/stats         ?range=1h|24h|30d|1y&bucket=auto
GET    /api/logs                     ?app=&level=&from=&to=&q=&cursor=
GET    /api/alerts  PATCH /api/alerts/:id
# Sistem & Hardware
GET    /api/system                   (cpu, ram, disk, battery, temp, net)
GET    /api/system/battery           (detail via termux-battery-status)
POST   /api/system/android-action    (admin, operator) execute whitelist cmd via SSH 8024

# Deployment
GET    /api/deployments              ?app=
GET    /api/audit                    ?actor=&from=
```

**WebSocket**

```
/ws/console/:slug   → {t:"in",d} {t:"out",d} {t:"resize",c,r} {t:"signal",s} {t:"exit",code}
/ws/events          → app.status, metrics.tick, log.line, alert.new
```

---

## 7. Model data (SQLite)

| Tabel | Isi |
|---|---|
| `users` | id, username, name, email, role, password_hash (hashlib.scrypt), is_active, must_change_password, created_at, last_login_at |
| `sessions` | id, user_id, token_hash, ip, ua, created_at, expires_at, revoked_at |
| `apps` | slug, path, name, desc, author, version, manifest_json, status, created_at |
| `metrics` | app_id, bucket (raw/hour/day), ts, cpu_avg/max, mem_avg/max, disk, net_rx/tx |
| `log_index` | app_id, level, ts, source, msg, file_id, byte_offset |
| `log_files` | app_id, date, path, bytes, compressed |
| `alerts` | kind, severity, app_id, msg, first_seen, last_seen, count, acked_at |
| `deployments` | app_id, action, ref, status, started_at, finished_at, log_path |
| `audit` | ts, actor_id, action, target, ip, detail |
| `settings` | key, value (threshold, retensi, apps_root) |

Retensi default: `metrics` raw 7d → hour 90d → day 400d; `log_index` 90d; `log_files` 30d (gz).

---

## 8. Keputusan stack (final hasil audit hardware)

Root **tidak mengubah pilihan bahasa**, root hanya menambah hak: bind port <1024, baca `/proc`
semua proses, `iptables/nft`, `mount --bind`, dan supervisor tanpa systemd. Pilihan bahasa
ditentukan oleh **PTY + WebSocket + SQLite + ketersediaan modul di device target**, bukan oleh root.

### Hasil uji kompatibilitas device (Infinix X650C / PRoot Debian)

```
python3 3.13.5 + sqlite3 3.46.1 + fastapi 0.162.0 + uvicorn 0.54.0
+ websockets + watchdog + pty/forkpty (stdlib) + hashlib.scrypt (stdlib)
→ SEMUA ADA, siap pakai, 0 kompilasi native
```

Sebaliknya, pada Node.js:
- Node v20.19.2 di device tidak memiliki built-in `node:sqlite` (fitur Node 22+).
- Menggunakan `better-sqlite3` atau `node-pty` membutuhkan native build (`node-gyp`, `make`, `clang`) yang rentan gagal di Termux/PRoot.

**Keputusan stack resmi: Opsi B (Python 3.13 + FastAPI + Uvicorn)**.
Satu bahasa, satu proses, tanpa build native, tanpa IPC helper PTY terpisah.

| Komponen | Pilihan | Alasan |
|---|---|---|
| Runtime | Python 3.13 | Stdlib lengkap (`pty`, `os.forkpty`, `sqlite3`, `hashlib.scrypt`) |
| Web framework | FastAPI 0.162.0 + Starlette | Asinkron, performa tinggi, schema otomatis |
| Server ASGI | Uvicorn 0.54.0 | Mendukung HTTP & WebSocket terintegrasi |
| Database | `sqlite3` (stdlib 3.46.1) | Nol dependensi, stabil, aman untuk rollup |
| Folder watcher | `watchdog` (mode polling) | Polling interval 2s (karena inotify sering drop di PRoot) |
| Konsol PTY | `pty` / `os.forkpty` (stdlib) | PTY Unix asli tanpa native addon pihak ketiga |
| Password hash | `hashlib.scrypt` (stdlib) | Parameter `n=2**14, r=8, p=1`, salt 16-byte acak |
| Panggil Android | `subprocess.run(["ssh", ...])` | Aman dari command injection, timeout 15s |

### Supervisor & Auto-restart (M0 0.5)

Device **tidak memiliki `runit` maupun `s6`**. Panel menggunakan pola supervisor yang sudah ada dan teruji di host:
1. **/root/start-portal.sh**: script wrapper dengan `flock` (single instance) + cek listen port 8080 di `/proc/net/tcp` + `setsid nohup uvicorn ... &`.
2. **/root/watchdog.sh**: cron/loop berkala yang memastikan bila proses mati, `start-portal.sh` dipanggil kembali.

### Akses Jaringan (M8 8.1)

- Bind internal: `127.0.0.1:8080`.
- Akses remote: `tailscale serve --bg --https=8444 http://127.0.0.1:8080`.
- **PENTING**: Port 443 tidak boleh dipakai karena sedang digunakan oleh `statmon` dengan status Funnel aktif. Akses Tailnet resmi panel adalah port **8444** (`https://server.pardus-tint.ts.net:8444`).

### Aturan keamanan panggilan Android (wajib)

Berlaku untuk semua kode yang memanggil perintah Android via SSH:

1. **Selalu `subprocess.run(list)`** dengan argumen terpisah; jangan pernah `shell=True`.
2. **Whitelist perintah** — web tidak boleh mengirim perintah bebas ke endpoint Android.
3. **Path allowlist** — file browser hanya boleh akses `/root` dan `/home`; blok `..` dan symlink keluar.
4. **Timeout** — setiap panggilan SSH diberi batas waktu (maks 15 detik).
5. **Audit** — setiap perintah yang dijalankan dicatat di tabel `audit` (siapa, kapan, perintah apa).

---

## 9. Risiko & mitigasi (menjawab masalah di PLAN & temuan audit)

| Masalah | Akar masalah | Solusi |
|---|---|---|
| Input web tidak sinkron dengan terminal | pakai *pipe*, bukan *PTY* → child tidak mode tty, tidak ada echo/line-buffering | pakai **PTY asli** via stdlib `pty`/`os.forkpty`; satu sumber kebenaran = 1 tmux session, web & `tmux attach` lihat hal sama |
| Ctrl+C tidak jalan di web | SIGINT butuh terminal untuk mengirim ke *foreground process group* | kirim byte `0x03` ke PTY → line discipline yang mengirim SIGINT. Force = `kill -TERM/-KILL` ke pgid |
| Log 1 tahun bengkak | simpan mentah | rollup + kompresi + index (lihat §7) |
| Android mematikan proses | Doze / low-memory killer | `termux-wake-lock`, whitelist doze via root, supervisor restart |
| Panel mati → app mati | panel jadi parent proses | app dijalankan di tmux/supervisor, **detached** dari panel |
| `su` di PRoot bukan Magisk | PRoot punya `/usr/bin/su` util-linux sendiri | semua perintah root Android wajib lewat SSH ke host Termux:8024 (lihat §2a) |
| `settings`/`dumpsys` gagal dari PRoot | Security exception: MANAGE_USERS | SSH 8024 → `su -c 'settings ...'` → berhasil (terverifikasi) |
| `runit`/`s6` tidak terpasang di device | environment PRoot minimal | gunakan `/root/start-portal.sh` (`flock` + `setsid nohup`) + `/root/watchdog.sh` (H1) |
| Port Tailscale 443 bentrok dengan statmon | 443 sudah melayani statmon dengan Funnel aktif | bind Tailscale HTTPS ke port 8444 (tailnet-only) (H2) |

---

## 10. Roadmap

| Fase | Isi | Hasil |
|---|---|---|
| F0 | Scaffold + auth multi-user + setup admin pertama + SQLite + supervisor | panel bisa dibuka, admin dibuat, login per role jalan |
| F1 | M1 Registry + M3 Console | bisa kelola & kontrol app tanpa SSH |
| F2 | M4 Logs + M2 metrik 24 jam | bisa pantau & debug |
| F3 | M5 Alerts + M2 rollup 1 tahun | bisa deteksi lonjakan |
| F4 | M6 Deployment + preview proxy | siklus deploy dari web |
| F5 | M8 hardening + packaging (script install Termux) | siap dipakai harian |
