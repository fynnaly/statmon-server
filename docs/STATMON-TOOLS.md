# STATMON TOOLS — Cara Pemanggilan CPU, Baterai, dan Tools Lain

> Catatan teknis buat pengganti Statmon. Status: **rujukan implementasi**.
> Turunan dari `PLAN.md`, `SPEC.md`, `DESIGN_FULL.md`, `AUDIT-SPEC.md`, `AUDIT-DESIGN.md`,
> dan hasil uji langsung di Infinix X650C · Android 9 · PRoot Debian 13 · Magisk 30.7.
> Pola lama sudah teruji; ini tinggal di-`pull` dan disesuaikan.

---

## 1. Fakta keras lingkungan (jangan dinegosiasi ulang)

| Hal | Nilai |
|---|---|
| Distro | Debian 13 trixie, `aarch64`, PRoot 6.17.0 |
| User | `root` = root **palsu** proot, bukan UID 0 kernel |
| Python | 3.13.5 · stdlib `sqlite3`, `hashlib.scrypt`, `pty` tersedia |
| Node | v20.19.2 · **tidak ada `node:sqlite`** |
| SSH ke host | port **8024**, user `u0_a138`, key `/root/.ssh/host_termux` |
| Port baru | `8080` bebas; `443/8443/10000` dipakai service lama, jangan ditimpa |
| Supervisor | PM2 ada; `systemd`/`runit`/`s6` **tidak ada** |
| Baterai | AccuBattery cap ~80%, 78% saat colok = normal |

Konsekuensi penting:

- `bind()` port < 1024 dari dalam PRoot → `Permission denied`.
- `settings`, `dumpsys`, `pm`, `am` **tidak ada** di PATH PRoot → wajib lewat SSH.
- Binary `termux-*` **JANGAN** dipanggil dengan `su -c` (PATH shell Magisk beda).
- `/proc/stat`, `/proc/uptime`, `/proc/loadavg` di PRoot adalah file statis → delta CPU/uptime bisa beku.

---

## 2. Aturan cepat: baca langsung atau lewat SSH?

| Metrik | Sumber | Grup | Catatan |
|---|---|---|---|
| CPU | `ps -eo %cpu,...` | PRoot | `/proc/stat` tidak dipakai sebagai acuan utama |
| RAM | `/proc/meminfo` | PRoot | `MemTotal`, `MemAvailable`, `SwapTotal` langsung kebaca |
| Disk | `df -k` / `statvfs` | PRoot | Dedupe baris dengan `(total, used)` yang sama |
| Jaringan | `/proc/net/dev` | PRoot | rx/tx per interface |
| Proses | `ps -eo pid,comm,%cpu,%mem,rss` | PRoot | Filter artefak diri (lihat §6) |
| Port / uptime | `ss -ltnp` + `ps -o etime=` | PRoot | Bukan `pgrep -f` polos |
| Baterai | `termux-battery-status` | **C** | SSH 8024, **tanpa `su`** |
| Suhu baterai | `termux-battery-status` → `temperature` | **C** | Alternatif: `dumpsys battery` (A) |
| Governor | `scaling_governor` per policy | **A** | `su -c`, baca/tulis |
| Brightness | `settings get/put system screen_brightness` | **A** | `su -c` |
| Daftar app | `pm list packages -3` | **A** | `su -c` |
| Model Android | `getprop ro.product.model` | **B** | **tanpa `su`**, satu prop per call |
| Layar / input | `input`, `screencap` | **B** | tanpa `su` |
| Tailscale | socket `/var/run/tailscale/tailscaled.sock` | PRoot | `tailscale serve status` |

---

## 3. Jembatan SSH — pola wajib

```python
import subprocess, json

SSH = [
    "ssh", "-i", "/root/.ssh/host_termux", "-p", "8024",
    "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=no",
    "-o", "ConnectTimeout=8", "u0_a138@127.0.0.1",
]

# Whitelist: web TIDAK boleh mengirim perintah bebas.
# Flag `su` eksplisit per entri — jangan ditebak dari nama perintah.
CMD = {
    "battery":       {"su": False, "cmd": "termux-battery-status"},
    "wakelock":      {"su": False, "cmd": "termux-wake-lock"},
    "model":         {"su": False, "cmd": "getprop ro.product.model"},
    "battery_dump":  {"su": True,  "cmd": "dumpsys battery"},
    "brightness_get":{"su": True,  "cmd": "settings get system screen_brightness"},
    "brightness_set":{"su": True,  "cmd": lambda v: f"settings put system screen_brightness {int(v)}"},
    "packages":      {"su": True,  "cmd": "pm list packages -3"},
    "governor_get":  {"su": True,  "cmd": "cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor"},
}

def android_call(name, arg=None):
    entry = CMD[name]                       # KeyError kalau tak terdaftar
    cmd = entry["cmd"](arg) if callable(entry["cmd"]) else entry["cmd"]
    remote = f"su -c {json.dumps(cmd)}" if entry["su"] else cmd
    out = subprocess.run(
        SSH + [remote], capture_output=True, text=True, timeout=15
    ).stdout.strip()
    return out
```

**Kenapa begini:**

- `subprocess.run([...])` / `execFile` → argumen tidak lewat shell → aman dari command injection.
- `json.dumps(cmd)` meng-quote perintah remote dengan benar.
- `getprop` **satu properti per pemanggilan**; lebih dari satu bisa error "Max 2 arguments".
- Satu SSH call bisa bawa beberapa perintah sekaligus. Jangan buat koneksi baru per metrik
  (handshake ~0.6 s).

Versi Node (kalau dipakai): `promisify(execFile)("ssh", [...SSH_ARGS, remote])`,
bukan `exec("ssh ... " + input)`.

---

## 4. Baterai — resep lengkap

### 4.1 Ambil data

```bash
ssh -i /root/.ssh/host_termux -p 8024 u0_a138@127.0.0.1 "termux-battery-status"
```

Contoh hasil nyata di device ini:

```json
{
  "present": true,
  "technology": "Li-ion",
  "health": "GOOD",
  "plugged": "PLUGGED_AC",
  "status": "NOT_CHARGING",
  "temperature": 31.0,
  "voltage": 4118,
  "current": -1500,
  "current_average": 0,
  "percentage": 78,
  "level": 78,
  "scale": 100,
  "charge_counter": 2297880
}
```

### 4.2 Pemetaan field

| Field Statmon | Sumber |
|---|---|
| `level` / `pct` | `percentage` (atau `level/scale*100`) |
| `status` | `status` (`NOT_CHARGING`, `CHARGING`, `DISCHARGING`, `FULL`) |
| `plugged` | `plugged` (`PLUGGED_AC`, `PLUGGED_USB`, `UNPLUGGED`) |
| `temperature` | `temperature` (°C) |
| `voltage_v` | `voltage / 1000` |
| `current_ma` | `current / 1000` |
| `charge_counter` | `charge_counter` (µAh) |
| `charging` | `status == "CHARGING"` |

Daya: `watt ≈ abs(voltage_v * current_ma) / 1000`.
Tanda `current` negatif = sedang discharge di implementation ini.

### 4.3 Gabungkan sysfs host (opsional, lebih lengkap)

```bash
ssh ... "su -c 'cat /sys/class/power_supply/battery/cycle_count'"
ssh ... "su -c 'cat /sys/class/power_supply/battery/energy_full_design'"
```

Dari PRoot langsung `/sys/class/power_supply` **permission denied** — jadi tetap lewat `su`.

### 4.4 Aturan UI

- Cap 80%: jangan dianggap kosong headroom; `smax` grafik baterai = 80.
- Event `baterai penuh (limit 80%)` **sekali per sesi** di ≥80, re-arm di <75.
- Cache baterai ~30 s. Termux API bisa memakan ~2.8–6.5 s.

---

## 5. CPU — pipeline yang benar

1. **Jangan sampling CPU di request path.** `/api/stats` yang ikut memanggil `ps`
   bisa menambah 0.25–0.9 s per permintaan (dan dua kali kalau dipanggil dua tempat).
2. Jalankan **satu sampler thread** tiap 5 s:

```python
_cpu_latest = {"v": 0.0, "t": 0.0}

def cpu_sampler():
    while True:
        raw = read_cpu_ps()          # sum %cpu / jumlah core
        _cpu_latest["v"] = smooth_cpu(raw)
        _cpu_latest["t"] = time.time()
        time.sleep(5)
```

3. `snapshot()` cukup baca `_cpu_latest["v"]` → ~0 ms.
4. Haluskan dua lapis:

```python
def smooth_cpu(raw, ema=0.35):
    prev = getattr(smooth_cpu, "_prev", raw)
    v = ema * raw + (1 - ema) * prev
    if abs(raw - v) > 35:            # lonjakan ekstrem dipotong setengah
        v = (raw + prev) / 2
    smooth_cpu._prev = v
    return max(0.0, min(100.0, v))
```

5. Data historis juga di-`despike`: titik tengah yang lonjakt >25 dari kedua tetangga
   diganti rata-rata tetangganya.

---

## 6. Proses — filter artefak diri

Contoh `ps` nyata di PRoot:

```
%CPU   PID COMMAND
35.7 14518 proot
16.6   764 pgrep
13.3 15231 hermes
```

`proot` dan `pgrep` adalah artefak pemeriksaan itu sendiri. Buang:
`ps`, `pgrep`, `head`, `tail`, `bash`, `grep`, `curl`, `proot`, dan baris `defunct`.

```python
SKIP = {"ps", "pgrep", "head", "tail", "bash", "grep", "curl", "proot", "awk"}
```

Cache daftar proses ~10 s. Tanpa itu, setiap polling 5 s memunculkan
`curl` health probe sebagai proses teratas.

---

## 7. Cache, concurrency, dan warmer

Angka nyata sebelum dioptimasi: `/api/stats` 3.9–9.0 s (baterai 6.5 s +
svc 3.9 s + tunnel 2.4 s + tailscale 0.85 s).

Aturan:

- `ThreadPoolExecutor(max_workers=10)` untuk fan-out `snapshot()`. Jangan serial.
- TTL cache per sumber: CPU/RAM/disk **tidak di-cache**, baterai ~30 s,
  services ~45 s, tailscale/public IP ~60 s.
- **TTL harus lebih besar dari interval warmer + durasi call-nya.**
  Svc 15 s di bawah warmer 20 s masih spike; 45 s aman.
- Background warmer harus memanggil **semua** sumber yang di-cache.
  Sumber yang lupa dimasukkan akan tetap dingin di request pertama.
- Setelah `pm2 restart statmon`, tunggu 20–30 s sebelum probe pertama.

Uji plasma:

```bash
for i in $(seq 1 10); do curl -s -o /dev/null -w '%{time_total}\n' http://127.0.0.1:8787/api/stats; done
```

Harus **flat**, bukan cuma rata-rata turun.

---

## 8. Service, port, dan watchdog

### 8.1 Health service

```bash
curl -s -m 4 http://127.0.0.1:20128/api/health   # 9router
curl -s -m 4 http://127.0.0.1:20129/api/health   # 9router-modif
curl -s -m 4 http://127.0.0.1:8088/v1/models     # llama-server
```

Uptime pakai **port**, bukan `pgrep -f`:

```python
# ss -ltnp → pid=(1234) → ps -o etime= -p 1234
```

Alasan: worker PM2 hanya bernama `next-server (v16...)`, dan `pgrep -f`
polos ikut mencocokkan wrapper shell Hermes sendiri. Kalau terpaksa regex,
pakai bracket: `[9]router`, `[c]loudflared`, `[h]ermes`.

### 8.2 Watchdog

- Loop: `bash /root/watchdog-inside.sh`, cwd `/`, tiap ~15 menit.
- Log: `/data/data/com.termux/files/home/watchdog.log`.
- Aktif = mtime < 30 menit, tapi **log basi belum tentu loop mati** —
  writer bisa menulis ke inode lama setelah `mv` saat rotasi. Cek `/proc/<pid>/cwd`.
- Jangan pakai `bc` di Termux; pakai `awk`.

### 8.3 Tailscale

```bash
tailscale --socket=/var/run/tailscale/tailscaled.sock status
tailscale --socket=/var/run/tailscale/tailscaled.sock serve status
```

Self `100.124.150.64` = `server.pardus-tint.ts.net`.
Baris `(Funnel on)` berarti service terbuka ke internet publik, bukan tailnet-only.

---

## 9. Governor (write path, token-gated)

Baca:

```bash
ssh ... "su -c 'cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor'"
# → schedplus
```

Preset: `battery`, `balance`, `responsif`, `performance`.

Urutan aman menulis:

1. Clear PPM userlimit dulu: `echo "-1 -1 -1 -1" > /proc/ppm/policy/userlimit_cpu_freq`
   (juga `userlimit_max_cpu_freq` jika ada).
2. Set governor per `policy0` / `policy4`.
3. Set `scaling_max_freq` sebagai best-effort.
4. Verifikasi ulang `scaling_cur_freq` setelahnya.

**Jangan** menulis angka indeks ke file PPM — CPU bisa macet di frekuensi rendah
sampai `-1` dikembalikan.

Token: `/root/statmon/.gov-token` (mode 600), bandingkan dengan
`hmac.compare_digest`. Simpan token di `localStorage` frontend, bukan di URL.

---

## 10. Kontrak API yang sebaiknya dipertahankan

| Endpoint | Isi minimum |
|---|---|
| `GET /api/health` | `{"ok": true}` < 2 s |
| `GET /api/stats` | `cpu_pct`, `mem`, `disks[]`, `services`, `battery`, `health{level,reasons}`, `device`, `runtime`, `versions`, `net_info` |
| `GET /api/history?hours=720` | `{points:[{ts,cpu,mem,swap,disk}], batt:[{ts,pct,temp}], mem_total_mb}` |
| `GET /api/events?hours=24&kind=<k>&limit=<n>` | list event; `kind`: `svc`, `sys`, `batt`, `mem`, `disk`, `net`, `gov`, `wd`; `limit` default 50, cap 1000 |
| `GET /api/battery` | detail baterai + watt + state |
| `GET /api/gov` / `POST /api/gov` | list preset / terapkan preset |
| `POST /api/service` | `start` / `kill` / `restart` |
| `POST /api/tunnel` | `start` / `kill` |
| `GET /api/supabase-status` | status mirror opsional |
| `/login`, `/api/login`, `/api/logout` | cookie `__Host-statmon`, HttpOnly, SameSite Lax, 30 h |

Retensi lokal: 30 hari. Tabel metrik bernama **`m`** (bukan `history`).
Supabase mirror opsional dan **best-effort**; SQLite tetap source of truth.

Detail deteksi event wajib **threshold-crossing**, bukan sampling tiap tick:

```python
state = getattr(watch_events, "_x", False)
if avail < 300 and not state:
    log_event("mem", "RAM kritis"); watch_events._x = True
elif avail > 600 and state:
    log_event("mem", "RAM pulih"); watch_events._x = False
```

---

## 11. Anti-pattern (sudah pernah bikin error)

- `su -c termux-battery-status` → `not found`. Grup C tanpa `su`.
- `pkill -f "polos"` → ikut membunuh wrapper Hermes. Pakai bracket atau `/proc`.
- `pgrep -f` tanpa bracket → service selalu terbaca `on`.
- `HTTPServer` single-threaded → satu `/api/stats` lambat memblokir semua request.
  Pakai `ThreadingHTTPServer`.
- `mv` saat rotasi log → fd lama tetap menulis ke inode terhapus; gunakan `cat > file`.
- `shell=True` dengan string dari web → command injection.
- `node:sqlite` → tidak ada di Node 20. Pakai Python `sqlite3`.
- Font CDN / `@import` Google Fonts → zero request luar; vendor lokal saja.
- `df` tanpa dedupe → `/`, `/data`, `/data/data` dilaporkan tiga kali.
- `id` di PRoot = 0 tapi kernel tetap menolak bind port rendah.

---

## 12. Checklist verifikasi sebelum lapor "jalan"

```bash
# 1. backend langsung, tanpa auth
cd /root/statmon && python3 -c 'import app,json; s=app.snapshot(); print(json.dumps({k:s[k] for k in ("services","health")},indent=1))'

# 2. health HTTP
curl -m 5 http://127.0.0.1:8787/api/health

# 3. baterai
ssh -i /root/.ssh/host_termux -p 8024 u0_a138@127.0.0.1 "termux-battery-status"

# 4. CPU sampler hidup, bukan 0.0
curl -s http://127.0.0.1:8787/api/stats | grep -o '"cpu_pct"[^,]*'

# 5. tailnet
tailscale --socket=/var/run/tailscale/tailscaled.sock status

# 6. restart PM2 (bukan kill manual)
pm2 restart statmon --update-env
```

Kalau `/api/stats` mengembalikan `needs_login`, itu **bukan** endpoint rusak —
ambil cookie dulu atau panggil `snapshot()` langsung seperti langkah 1.

---

## 13. Ringkasan satu kalimat

> Baca `/proc` dan `ps` langsung dari PRoot; baterai/suhu/governor lewat SSH 8024
> dengan flag `su` eksplisit per perintah; sampling CPU di background thread;
> fan-out dengan TTL cache yang dipanaskan warmer; dan jangan pernah
> mempercayai `pgrep -f` polos di server ini.
