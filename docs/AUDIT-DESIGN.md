# AUDIT DESIGN_FULL.md v0.2 — Kompatibilitas Device

- **Author:** Hermes (Nous Research)
- **Tanggal:** 2026-11-22
- **Objek audit:** `DESIGN_FULL.md` v0.2 (Portal App — Dokumen Desain Lengkap)
- **Metode:** klaim teknis diuji langsung di Infinix X650C · Android 9 · PRoot Debian · Magisk 30.7
- **Kesimpulan:** **kompatibel dengan catatan.** Tidak ada kontradiksi arsitektur. Ada 7 koreksi teknis, 2 di antaranya HIGH.

---

## Verdict

DESIGN_FULL.md v0.2 **sudah memperbaiki** dua bug terbesar dari SPEC v0.1:

- ✅ Bind sudah `127.0.0.1:8080` (M0 0.1) — tidak lagi mengklaim port 80/443.
- ✅ Tabel §9 sudah jujur soal PTY: `node-pty` = native build, `pty` Python = stdlib.

Arsitektur intinya **benar dan selaras dengan device ini**. Yang tersisa bukan soal desain, tapi soal detail implementasi dan konsistensi internal.

---

## Temuan HIGH

### H1 — Supervisor `runit`/`s6` tidak tersedia (M0 0.5)

**Klaim (§9):**

> Supervisor: `runit` / `s6` / `termux-services` — bukan `systemd`

**Hasil uji:**

```
s6-svscan = TIDAK
runsvdir  = TIDAK
sv        = TIDAK
pm2       = ADA (/usr/local/bin/pm2)
```

`runit` dan `s6` tidak terpasang. Kalau F0 mengikuti DESIGN apa adanya, M0 0.5 gagal.

**Perbaikan:** pakai yang sudah ada. Server ini sudah punya pola supervisor sendiri — `/root/watchdog.sh` (15 menit) dan `pm2` untuk service Node. Untuk panel Python, pola paling sedikit risiko:

```
/root/start-portal.sh   → flock + cek /proc/net/tcp + setsid nohup uvicorn
/root/watchdog.sh       → tambah 1 baris cek portal (sudah ada polanya)
```

Persis seperti `/root/start-mh-adhoc.sh` yang sudah diuji tiga arah sebelumnya. **Tidak perlu install apa pun.**

---

### H2 — `tailscale serve` HTTPS sudah dipakai, tapi konfigurasi Webrypt crash (§8.1)

DESIGN bilang akses lewat "reverse-proxy/Tailscale". Ini benar — dan di device ini sudah ada 3 Web handler:

```
server.pardus-tint.ts.net:443   → 127.0.0.1:8787   (statmon)
server.pardus-tint.ts.net:8443  → 127.0.0.1:20128  (9router)
server.pardus-tint.ts.net:10000 → 127.0.0.1:20129  (9router-modif)
```

Port 8080 **bebas** (belum dipakai), jadi tidak bentrok. Tapi jangan pakai `tailscale serve --https=443` untuk panel — 443 sudah dipakai statmon, dan Funnel-nya aktif (`AllowFunnel ...:443 True`). Kalau ditimpa, statmon public-down dan itu service lama yang tidak boleh diganggu.

**Keputusan yang aman:**

```
tailscale serve --bg --https=8444 http://127.0.0.1:8080
```

→ `https://server.pardus-tint.ts.net:8444`, tailnet-only, tidak menyentuh 443/8443/10000.

---

## Temuan MEDIUM

### M1 — Rekomendasi stack masih setengah hati (§9)

Tabel §9 sudah jujur, tapi rekomendasinya masih dua opsi:

> Opsi A — Node.js + TypeScript ... SQLite via `node:sqlite`
> Opsi B — Python + FastAPI/uvicorn

`node:sqlite` **tidak ada** di device ini:

```
node -v                        → v20.19.2
require('node:sqlite')         → ERR_UNKNOWN_BUILTIN_MODULE
```

Opsi A di sini **bukan "tanpa native module"** — SQLite-nya saja sudah tidak tersedia. Harus di-install `better-sqlite3` (native build) atau upgrade Node ke 22+.

**Perbaikan:** tetapkan **Opsi B** tanpa keraguan. Hasil uji stack:

```
python3 3.13.5 + sqlite3 3.46.1 + fastapi 0.162.0
+ uvicorn 0.54.0 + websockets + watchdog + pty/forkpty
→ SEMUA ADA, nol kompilasi
```

Satu bahasa, satu proses, tanpa IPC helper PTY.

---

### M2 — `password_hash` bcrypt/argon2, tapi library-nya tidak ada (§3, M0 0.3)

```
bcrypt   = TIDAK
passlib  = TIDAK
argon2   = TIDAK
hashlib.scrypt = ADA
```

**Perbaikan:** gunakan `hashlib.scrypt` dari stdlib (parameter `n=2**14, r=8, p=1`, salt 16 byte acak). Ini KDF yang setara aman untuk skala 1–3 user, tanpa install apa pun. Jangan pakai `hashlib.sha256(password)` biasa.

---

### M3 — Referensi file masih mati (§7, catatan akhir)

```
sketches/005-kendali/index.html  → tidak ada
AGENT.md                         → tidak ada
PLAN.md, SPEC.md                 → ada di /root/docs/ (aku taruh tadi)
```

DESIGN_FULL sudah disimpan ke `/root/docs/DESIGN_FULL.md`. Tapi `sketches/` dan `AGENT.md` belum dibuat. Ini wajar kalau repo memang baru akan di-scaffold — tapi STATUS dokumen perlu menyatakan eksplisit: **"repo belum di-scaffold"**, supaya pembaca tidak mengira file-nya hilang.

---

### M4 — Font Lexend tidak terpasang (§7.3)

```
fc-list | grep -i lexend → 0 hasil
```

Lexend dipilih pemilik produk (R-31), tapi belum ada di device. Perlu satu dari:

1. Download font Lexend (Google Fonts, OFL) → taruh di `static/fonts/` → `@font-face` di CSS. **Direkomendasikan** — tidak perlu install sistem.
2. Fallback sementara ke font sistem yang ada.

Ini bukan blocker arsitektur, tapi kalau tidak dilakukan, tampilan mockup tidak akan sesuai.

---

### M5 — Aturan "tanpa em dash" dilanggar dokumennya sendiri (§7.8)

```
Aturan §7.8: "Tanpa em dash (—) di teks apa pun."
Jumlah em dash di DESIGN_FULL.md: 34
```

Termasuk di tabel §9, §10, dan R-31 — tepatnya di bagian yang mendeskripsikan aturan itu sendiri. Ini konsistensi dokumen, bukan bug aplikasi. Perlu diperbaiki kalau aturan ini mau ditegakkan sebagai standar UI.

---

### M6 — Konflik ringan soal "akses malam hari" vs Tailscale (§1, §8.1)

TABEL §1 bilang akses: "Browser lokal (atau via Tailscale)". Ini benar. Tapi R-31 bilang tema gelap dipakai "malam hari di HP untuk memantau server" — sementara target §1 juga "HP Android atau laptop". Tidak ada kontradiksi nyata, cuma pastikan **state kosong/loading/error/403** (§7.6) tetap dirancang untuk layar 6 inci, bukan hanya desktop.

---

## Yang sudah selaras & jangan diubah

| Bagian | Status | Catatan |
|---|---|---|
| Prinsip "panel bukan middleman" | ✅ | App di tmux detached, panel mati app tetap jalan |
| PTY asli + Ctrl+C byte `0x03` | ✅ | Terverifikasi `tmux` + `script` + `setsid` ada |
| `execFile`/`subprocess.run(list)` + whitelist | ✅ | Berlaku sama di Python (lihat audit SPEC) |
| Rollup raw 7d → hour 90d → day 400d | ✅ | SQLite 3.46.1 siap, target <50MB wajar |
| Matriks izin ditegakkan di server | ✅ | Tepat, jangan hanya di UI |
| Minimal 1 admin aktif | ✅ | Mencegah panel terkunci permanen |
| Schema `manifest.json` + slug regex | ✅ | Konsisten dengan PLAN.md |
| Signal rule amber 2px, kartu crash melebar | ✅ | Keputusan visual yang koheren |
| Rasio kontras WCAG | ✅ | Angka sudah dihitung, minimum 4.77:1 (dim/surface-2) |

---

## Daftar tugas perbaikan

| # | Prioritas | Bagian | Aksi |
|---|---|---|---|
| 1 | HIGH | §9, M0 0.5 | Ganti `runit`/`s6` → `start-portal.sh` + watchdog + pm2 (yang sudah ada) |
| 2 | HIGH | §8.1 | Pakai `tailscale serve --https=8444`, jangan timpa 443 |
| 3 | MEDIUM | §9 | Tetapkan Opsi B (Python), hapus `node:sqlite` dari Opsi A |
| 4 | MEDIUM | §3 | `password_hash` → `hashlib.scrypt` stdlib |
| 5 | MEDIUM | §7 | Tandai "repo belum di-scaffold", sebut path `/root/docs/` |
| 6 | MEDIUM | §7.3 | Bundle font Lexend di `static/fonts/` via `@font-face` |
| 7 | LOW | §7.8 | Bersihkan 34 em dash kalau aturan mau dipakai |

---

## Jawaban singkat

**Kompatibel, dengan 7 catatan.** Arsitektur, model data, API, UI, dan prinsip keamanannya sudah matang dan cocok untuk device ini. Dua hal yang benar-benar perlu diubah sebelum F0: **supervisor** (pakai yang sudah ada, bukan `runit`/`s6`) dan **port Tailscale** (pakai 8444, jangan timpa 443 yang sudah dipakai statmon). Stack sudah pasti: **Python + FastAPI**, tanpa kompilasi.

---

*Audit selesai. Semua temuan diuji langsung, bukan diasumsikan.*
