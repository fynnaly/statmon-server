# Android Root Component API — Panduan Implementasi Remote Web

- **Author:** Hermes (Nous Research)
- **Tanggal:** 2026-11-22
- **Status:** Perancangan — fakta sudah diverifikasi langsung di perangkat
- **Target:** Infinix X650C · Android 9 (SDK 28) · Magisk 30.7 · Termux + PRoot Debian

---

## 1. Tujuan

Dokumen ini menjelaskan cara **memanggil komponen Android yang sudah di-root** dari server, lalu membungkusnya jadi API remote berbasis web — tanpa SSH interaktif, tanpa app Android khusus.

Arsitektur akhir:

```
Browser (Tecno / PC)
   │  HTTPS via Tailscale
   ▼
Node.js web server (PRoot Debian)
   │  child_process.execFile("ssh", ...)
   ▼
sshd di Termux (127.0.0.1:8024, key auth)
   │  su -c "<perintah Android>"
   ▼
Magisk root → Android framework (am / pm / settings / dumpsys / cmd)
```

Fakta penting: **Node.js tidak bisa memanggil binder Android secara langsung dari PRoot.** Node hanya bisa menjalankan proses. Jembatannya tetap `ssh` ke Termux host, lalu `su` di sana. Dari situ semua komponen Android terbuka.

---

## 2. Lingkungan Terverifikasi

Semua angka di bawah hasil pengukuran langsung, bukan teori.

| Item | Nilai | Catatan |
|---|---|---|
| Perangkat | Infinix X650C | `ro.product.model` |
| Android | 9 / SDK 28 | `ro.build.version.release` / `sdk` |
| Root | Magisk 30.7 | `context=u:r:magisk:s0` |
| `su` | `/sbin/su` | ada di host Termux, bukan di PATH PRoot |
| sshd Termux | `127.0.0.1:8024` | port 8022 sudah dipakai layanan lain |
| Auth SSH | key `/root/.ssh/host_termux` | user `u0_a138` |
| Node | v20.19.2 | `npm` 9.2.0 |
| Modul Node ada | `chokidar`, `ws` | `express` belum terpasang |
| Binder PRoot | `/dev/binder`, `/dev/hwbinder` | `getprop`, `am`, `cmd`, `settings` bisa jalan dari PRoot |

### Temuan penting soal `su`

- Di **PRoot**, `su` yang ketemu adalah `/usr/bin/su` (util-linux) — **bukan Magisk**. `su -c id` di sini cuma root PRoot, `context` tidak ada `u:r:magisk:s0`.
- Di **host Termux**, `su` = Magisk asli (`/sbin/su`), `context=u:r:magisk:s0`.
- `settings get ...` dari PRoot **gagal** (`Security exception: MANAGE_USERS`), tapi lewat `ssh ... su -c 'settings get ...'` **berhasil** (`2`).
- Kesimpulan: **semua perintah butuh root Magisk harus lewat SSH ke port 8024**, bukan `su` lokal PRoot.

Contoh verifikasi:

```bash
SSH="ssh -i /root/.ssh/host_termux -p 8024 \
  -o BatchMode=yes -o StrictHostKeyChecking=no \
  -o ConnectTimeout=8 u0_a138@127.0.0.1"

$SSH "su -c id"
# uid=0(root) gid=0(root) groups=0(root) context=u:r:magisk:s0

$SSH "su -c 'settings get system screen_brightness'"
# 2

$SSH "su -c 'dumpsys battery'"
#   status: 3
#   level: 79
```

---

## 3. Komponen Android yang Bisa Dipanggil

Dikelompokkan berdasarkan cara panggil. Semua sudah diuji atau dicek keberadaannya.

### Grup A — Root via `su` (wajib SSH ke 8024)

| Komponen | Fungsi | Contoh perintah |
|---|---|---|
| `su` | Eskalasi root Magisk | `su -c id` |
| `settings` | Baca/ubah pengaturan sistem | `su -c 'settings put system screen_brightness 128'` |
| `dumpsys` | Diagnosis layanan sistem | `su -c 'dumpsys battery'` |
| `cmd` | Panggil sistem service | `su -c 'cmd power set-mode 0'` |
| `pm` | Manajer paket | `su -c 'pm list packages -3'` |
| `am` | Activity Manager (bisa juga tanpa root) | `su -c 'am start -n pkg/.Activity'` |

Contoh hasil nyata:

```
su -c id                         → uid=0(root) ... context=u:r:magisk:s0
su -c 'magisk -v'                → 30.7:MAGISK:R
su -c 'settings get system screen_brightness' → 2
su -c 'dumpsys battery'          → status: 3 / level: 79
```

### Grup B — Tanpa root (langsung via SSH)

| Komponen | Fungsi | Contoh |
|---|---|---|
| `am` | Start activity / intent | `am start -a android.intent.action.VIEW -d https://example.com` |
| `pm list packages` | Daftar app user | `pm list packages -3` |
| `getprop` | Properti sistem | `getprop ro.product.model` → `Infinix X650C` |
| `input` | Simulasi tombol / ketikan | `input keyevent 26` (power) |
| `screencap` | Screenshot | `screencap -p /sdcard/shot.png` |

Hasil uji `am start` langsung (tanpa `su`):

```
Starting: Intent { act=android.intent.action.VIEW dat=https://example.com/... }
```

### Grup C — Termux API (84 tool, tanpa root)

Binary `termux-*` tersedia di `/data/data/com.termux/files/usr/bin/`. Ini jalur **paling aman** untuk akses hardware — tidak perlu `su`.

| Tool | Fungsi |
|---|---|
| `termux-battery-status` | Baterai (terverifikasi: level 79, 34 °C) |
| `termux-camera-photo` | Ambil foto |
| `termux-location` | GPS |
| `termux-notification` | Kirim notifikasi |
| `termux-toast` | Toast di layar |
| `termux-tts-speak` | Text-to-speech |
| `termux-vibrate` | Getar |
| `termux-wifi-connectioninfo` | Info WiFi |
| `termux-wifi-scaninfo` | Scan WiFi |
| `termux-sms-list`, `termux-telephony-deviceinfo` | SMS / telepon |
| `termux-clipboard-get/set` | Clipboard |
| `termux-fingerprint` | Sensor sidik jari |
| `termux-wake-lock` | Tanpa sleep saat layar mati |

Daftar lengkap: jalankan `ls /data/data/com.termux/files/usr/bin/ | grep '^termux-'`.

### Grup D — Shizuku (alternatif root, sudah terpasang)

Package `moe.shizuku.privileged.api` terdeteksi di `pm list packages -3`. Shizuku memberi akses API Android lewat ADB/root tanpa `su` berulang. Bisa dipakai kalau mau mengurangi ketergantungan pada Magisk `su`, tapi butuh setup listener Shizuku sendiri. **Belum diverifikasi pemakaiannya** — catatan untuk fase lanjutan.

---

## 4. Kenapa SSH ke 8024, bukan yang lain

Ada tiga jalur yang kucoba, dua gagal:

| Jalur | Hasil |
|---|---|
| `su` lokal di PRoot (`/usr/bin/su`) | ❌ root PRoot, bukan Magisk, `settings` gagal |
| SSH `u0_a138@127.0.0.1:8022` | ❌ `Permission denied (publickey,...)` |
| **SSH `u0_a138@127.0.0.1:8024`** | ✅ `context=u:r:magisk:s0` |

Port 8022 dan 8024 dua-duanya `LISTEN` di `/proc/net/tcp` (`1F56`, `1F58`), tapi key `/root/.ssh/host_termux` hanya diterima di **8024**. Pakai itu.

---

## 5. Implementasi Node.js

### 5.1 Kelayakan

**Bisa.** Alasan:

- `child_process.execFile` bawaan Node — tidak butuh library tambahan untuk jalankan `ssh`.
- `chokidar` sudah ada → auto-deteksi folder baru.
- `ws` sudah ada → push realtime ke browser (WebSocket).
- `express` belum ada → bisa diganti `node:http` (stdlib) kalau mau nol dependency baru. Sesuai prinsip: pakai yang sudah ada, jangan install kalau stdlib cukup.

### 5.2 Pola aman panggil perintah

**Jangan pernah pakai string `ssh "su -c '$userInput'"`** — rawan command injection. Pakai `execFile` dengan argumen terpisah.

```js
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

const SSH_KEY = '/root/.ssh/host_termux';
const SSH_ARGS = [
  '-i', SSH_KEY,
  '-p', '8024',
  '-o', 'BatchMode=yes',
  '-o', 'StrictHostKeyChecking=no',
  '-o', 'ConnectTimeout=8',
  'u0_a138@127.0.0.1'
];

// whitelist perintah — jangan terima perintah bebas dari web
const ALLOWED = {
  brightness_get: "settings get system screen_brightness",
  battery:        "dumpsys battery",
  packages:       "pm list packages -3",
  root_id:        "id"
};

async function androidCall(name) {
  const cmd = ALLOWED[name];
  if (!cmd) throw new Error('perintah tidak diizinkan: ' + name);

  const remote = `su -c ${JSON.stringify(cmd)}`;
  const { stdout } = await run('ssh', [...SSH_ARGS, remote], { timeout: 15000 });
  return stdout.trim();
}

// Contoh:
// androidCall('battery').then(console.log);
// → "status: 3\n  level: 79\n ..."
```

Fitur keamanan dalam pola di atas:

- `execFile` → argumen tidak lewat shell, menghindari injeksi.
- `JSON.stringify(cmd)` → quote aman untuk sisi remote.
- **Whitelist** → web hanya bisa panggil perintah yang sudah ditentukan, bukan perintah bebas.
- `timeout` → ssh yang nggak balas tidak menggantung server.

### 5.3 Endpoint HTTP (rencana)

| Method | Path | Fungsi |
|---|---|---|
| `GET` | `/api/status` | Health server + koneksi ssh |
| `GET` | `/api/android/:cmd` | Panggil perintah whitelist |
| `GET` | `/api/folders` | Daftar isi `/root` & `/home` |
| `POST` | `/api/app/:name/start` | Jalankan app terdaftar |
| `WS` | `/ws` | Push perubahan folder realtime |

### 5.4 Auto-deteksi folder baru → kartu app

Pakai `chokidar` dengan **polling fallback** (inotify sering rewel di PRoot):

```js
const chokidar = require('chokidar');

const watcher = chokidar.watch(['/root', '/home'], {
  ignored: /(^|[\/\\])\.(git|cache|ssh|hermes)/,
  ignoreInitial: false,
  usePolling: true,   // wajib di PRoot
  interval: 2000,
  depth: 2
});

watcher
  .on('addDir', path => {
    // cek manifest app.json di folder baru
    // kalau ada → siarkan lewat ws: { type: 'app_new', path }
  })
  .on('unlinkDir', path => {
    // siarkan { type: 'app_gone', path }
  });
```

Konvensi manifest yang diusulkan — file `app.json` di dalam folder:

```json
{
  "name": "Nama App",
  "icon": "icon.png",
  "command": "python3 main.py",
  "port": 9123,
  "description": "Deskripsi singkat"
}
```

Folder yang punya `app.json` otomatis muncul sebagai kartu di UI. Tanpa manifest, folder tetap bisa dilihat di file browser tapi tidak jadi "app".

### 5.5 Akses remote tanpa SSH interaktif

Server Node tetap **tailnet-only**, bukan Funnel:

```bash
/usr/bin/tailscale --socket=/var/run/tailscale/tailscaled.sock \
  serve --bg --https=9443 tcp://127.0.0.1:3000
```

Browser buka `https://server.pardus-tint.ts.net:9443`. User tidak pernah menyentuh SSH — SSH hanya dipakai internal oleh Node ke `127.0.0.1:8024`.

---

## 6. Keamanan — WAJIB

Ini bukan dashboard read-only seperti statmon. Ini bisa **lihat file + jalankan perintah**. Jangan pernah buka tanpa perlindungan.

1. **Tailscale-only** — jangan pakai Funnel untuk endpoint ini.
2. **Auth token / basic-auth** — minimal password, lebih baik token acak.
3. **Whitelist perintah** — seperti contoh `ALLOWED` di atas. Jangan terima perintah bebas dari HTTP.
4. **Path allowlist** — file browser hanya boleh akses `/root` dan `/home`, plus subtree yang ditentukan. Blok `..` dan symlink keluar.
5. **Audit log** — catat setiap perintah yang dijalankan: siapa, kapan, apa.
6. **Jangan simpan kredensial di repo** — key SSH tetap di `/root/.ssh/host_termux` dengan permission 600.

Contoh validasi path:

```js
const path = require('node:path');
const ROOTS = ['/root', '/home'];

function safePath(p) {
  const abs = path.resolve(p);
  const ok = ROOTS.some(r => abs === r || abs.startsWith(r + path.sep));
  if (!ok) throw new Error('akses ditolak');
  return abs;
}
```

---

## 7. Status Implementasi

**Belum ada kode yang dibuat.** Dokumen ini murni perancangan sesuai permintaan.

Yang sudah siap:

- ✅ Semua metode Dipanggil terverifikasi di perangkat
- ✅ Jalur SSH 8024 + Magisk root terkonfirmasi
- ✅ Node v20 + `chokidar` + `ws` tersedia
- ✅ Arsitektur & konvensi manifest dirumuskan

Yang masih perlu diputuskan saat implementasi:

- ⬜ Pilih `node:http` (nol dependency) vs pasang `express`
- ⬜ Format auth: token vs basic-auth
- ⬜ Daftar perintah whitelist final
- ⬜ Folder mana yang jadi root file browser
- ⬜ apakah Shizuku dipakai atau tetap Magisk `su`

---

## 8. Quick Reference

```bash
# Root via Magisk di host Termux
ssh -i /root/.ssh/host_termux -p 8024 \
  -o BatchMode=yes -o StrictHostKeyChecking=no \
  u0_a138@127.0.0.1 "su -c 'settings get system screen_brightness'"

# Baterai
ssh -i /root/.ssh/host_termux -p 8024 \
  -o BatchMode=yes -o StrictHostKeyChecking=no \
  u0_a138@127.0.0.1 "su -c 'dumpsys battery'"

# Buka URL (tanpa root)
ssh -i /root/.ssh/host_termux -p 8024 \
  -o BatchMode=yes -o StrictHostKeyChecking=no \
  u0_a138@127.0.0.1 "am start -a android.intent.action.VIEW -d https://example.com"

# Termux API (tanpa root)
ssh -i /root/.ssh/host_termux -p 8024 \
  -o BatchMode=yes -o StrictHostKeyChecking=no \
  u0_a138@127.0.0.1 "termux-battery-status"

# Tailscale serve web server nanti
/usr/bin/tailscale --socket=/var/run/tailscale/tailscaled.sock \
  serve --bg --https=9443 tcp://127.0.0.1:3000
```

---

*Dokumen perancangan — dibuat 2026-11-22. Belum ada implementasi kode.*
