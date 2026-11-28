#!/usr/bin/env python3
"""Statmon v3 - read-only server monitor + auth cookie (scrypt). Stdlib only.

v3 menambah auth cookie di atas v2 yang sudah jalan: login/logout, session
cookie bertanda tangan, device fingerprint, tabel auth_sessions + auth_log.
snapshot(), /api/stats, /api/history, /api/events, /api/battery, governor
preset, Supabase mirror, dan caching TTL tidak diubah.
"""
import base64
import hashlib
import hmac
import json, os, re, secrets, sqlite3, subprocess, threading, time
import urllib.parse
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE = Path(__file__).parent
DB = BASE / "stats.db"
PORT = 8787
COLLECT_EVERY = 60  # seconds -> 43200 pts / 30d (downsampled to ~1440 di API)
HISTORY_KEEP = 30 * 24 * 3600  # 30 hari, auto-delete di db_insert
HISTORY_MAX_HOURS = 30 * 24
APP_START_TS = int(time.time())

GOV_TOKEN_FILE = BASE / ".gov-token"

def get_gov_token():
    try:
        t = GOV_TOKEN_FILE.read_text().strip()
        if t:
            return t
    except Exception:
        pass
    t = secrets.token_urlsafe(16)
    try:
        GOV_TOKEN_FILE.write_text(t)
        GOV_TOKEN_FILE.chmod(0o600)
    except Exception:
        pass
    return t

# =====================================================================
# --- v3 AUTH: cookie session (scrypt) + tracking login/device ---------
# =====================================================================
AUTH_FILE = BASE / ".statmon-auth.json"
AUTH_COOKIE = "__Host-statmon"       # prefix __Host- hanya sah bila Secure
AUTH_COOKIE_PLAIN = "statmon"        # fallback http (tailscale polos) — browser
                                     # membuang cookie __Host- tanpa Secure
AUTH_USERNAME = "zaq"
DEFAULT_PASSWORD = "Muhamad104"      # dipakai SEKALI saat file auth belum ada
SESSION_TTL = 30 * 24 * 3600         # 30 hari (Max-Age cookie)
AUTH_LOG_KEEP = 90 * 24 * 3600       # log login disimpan 90 hari
FAIL_WINDOW = 600                    # 10 menit
FAIL_MAX = 12                        # maks gagal per IP per window (anti brute-force)

_auth_cache = {"cfg": None}
_auth_lock = threading.Lock()
_last_auth_prune = 0.0
HTTPS_ON = {"on": False}  # True bila proses berjalan di host Termux (akses via HTTPS tailscale serve)


def _https_on():
    """Di dalam PRoot uname -o = GNU/Linux; di host Termux = Android.

    Jalannya via tailscale serve (HTTPS) hanya saat proses hidup di host,
    jadi deteksi ini cukup: di PRoot cookie tetap polos (browser Tailscale
    tanpa TLS), di host cookie Secure.
    """
    try:
        return (subprocess.run(["uname", "-o"], capture_output=True,
                               text=True, timeout=3).stdout or "").strip() == "Android"
    except Exception:
        return False


def _device_from_ua(ua):
    """Fingerprint pendek: 'Android phone' / 'Windows desktop' / 'iOS phone'."""
    try:
        u = (ua or "").lower()
        if "android" in u:
            osn = "Android"
        elif any(k in u for k in ("iphone", "ipad", "ipod", "ios")):
            osn = "iOS"
        elif "windows" in u:
            osn = "Windows"
        elif "mac os" in u or "macintosh" in u or "darwin" in u:
            osn = "Mac"
        elif "linux" in u:
            osn = "Linux"
        else:
            osn = "Unknown"
        form = "phone" if any(k in u for k in ("mobile", "android", "iphone", "ipod")) else "desktop"
        return f"{osn} {form}"
    except Exception:
        return "Unknown desktop"


def _new_token():
    return secrets.token_urlsafe(32)


def _mk_secret():
    """Secret HMAC untuk menandai token cookie (32 byte acak)."""
    return secrets.token_urlsafe(32)


def _hash_password(pw, salt=None, n=16384, r=8, p=1, dklen=32):
    """scrypt -> 'scrypt$N$r$p$salt_b64$hash_b64'."""
    salt = salt if salt is not None else os.urandom(16)
    h = hashlib.scrypt(str(pw).encode(), salt=salt, n=n, r=r, p=p, dklen=dklen)
    return "scrypt${}${}${}${}${}".format(n, r, p, base64.b64encode(salt).decode(),
                                          base64.b64encode(h).decode())


def _verify_password(pw, hashed):
    try:
        algo, s_n, s_r, s_p, s_salt, s_hash = str(hashed).split("$")
        if algo != "scrypt":
            return False
        salt = base64.b64decode(s_salt)
        expect = base64.b64decode(s_hash)
        got = hashlib.scrypt(str(pw).encode(), salt=salt, n=int(s_n), r=int(s_r),
                             p=int(s_p), dklen=len(expect))
        return hmac.compare_digest(got, expect)
    except Exception:
        return False


def _auth_cfg():
    """Load .statmon-auth.json; generate SEKALI bila belum ada.

    Bila file sudah ada, JANGAN regenerate (secret tetap -> session lama
    tidak invalid terus).
    """
    with _auth_lock:
        if _auth_cache["cfg"]:
            return _auth_cache["cfg"]
        d = None
        try:
            if AUTH_FILE.exists():
                d = json.loads(AUTH_FILE.read_text())
        except Exception:
            d = None
        if not (isinstance(d, dict) and d.get("username")
                and d.get("password_hash") and d.get("secret")):
            d = {"username": AUTH_USERNAME,
                 "password_hash": _hash_password(DEFAULT_PASSWORD),
                 "secret": _mk_secret(),
                 "session_ttl": SESSION_TTL,
                 "created_at": int(time.time())}
            try:
                AUTH_FILE.write_text(json.dumps(d, indent=2))
                AUTH_FILE.chmod(0o600)
            except Exception:
                pass
        _auth_cache["cfg"] = d
        return d


def _sign_token(tok):
    sec = (_auth_cfg().get("secret") or "").encode()
    return hmac.new(sec, str(tok).encode(), hashlib.sha256).hexdigest()[:32]


def _issue_cookie(session_token):
    """Nilai cookie = token.sig; sig = HMAC(secret) -> tolak cepat tanpa query DB."""
    return f"{session_token}.{_sign_token(session_token)}"


def _parse_cookie(headers):
    """Token mentah dari header Cookie (__Host-statmon atau statmon).'' -> '' bila tak ada."""
    try:
        raw = headers.get("Cookie") or ""
        for part in raw.split(";"):
            k, _, v = part.strip().partition("=")
            if k in (AUTH_COOKIE, AUTH_COOKIE_PLAIN) and v:
                return urllib.parse.unquote(v.strip())
    except Exception:
        pass
    return ""


def _auth_of(headers):
    """{ok,user,token} bila cookie valid & sesi belum kedaluwarsa, else None."""
    raw = _parse_cookie(headers)
    if not raw:
        return None
    tok, _, sig = raw.partition(".")
    if not tok or not sig:
        return None
    try:
        if not hmac.compare_digest(sig, _sign_token(tok)):
            return None
    except Exception:
        return None
    try:
        c = sqlite3.connect(DB)
        row = c.execute("SELECT username, expires_at FROM auth_sessions WHERE token=?",
                        (tok,)).fetchone()
        c.close()
    except Exception:
        return None
    if not row:
        return None
    try:
        if int(row[1] or 0) < int(time.time()):
            return None
    except Exception:
        return None
    return {"ok": True, "user": row[0] or AUTH_USERNAME, "token": tok}


def _session_create(username, ua, ip, ttl=None):
    tok = _new_token()
    now = int(time.time())
    try:
        ttl = int(ttl or _auth_cfg().get("session_ttl") or SESSION_TTL)
    except Exception:
        ttl = SESSION_TTL
    try:
        c = sqlite3.connect(DB)
        c.execute("INSERT OR REPLACE INTO auth_sessions"
                  "(token,username,ua,ip,device,created_at,expires_at) VALUES(?,?,?,?,?,?,?)",
                  (tok, username, (ua or "")[:300], ip, _device_from_ua(ua), now, now + ttl))
        c.commit(); c.close()
    except Exception:
        return None
    return tok


def _session_delete(token):
    try:
        c = sqlite3.connect(DB)
        c.execute("DELETE FROM auth_sessions WHERE token=?", (token,))
        n = c.total_changes
        c.commit(); c.close()
        return int(n or 0)
    except Exception:
        return 0


def _sessions_active():
    try:
        now = int(time.time())
        c = sqlite3.connect(DB)
        rows = c.execute("SELECT token,username,ip,device,created_at,expires_at "
                         "FROM auth_sessions WHERE expires_at > ? "
                         "ORDER BY created_at DESC LIMIT 100", (now,)).fetchall()
        c.close()
        return [{"token": r[0], "username": r[1], "ip": r[2], "device": r[3],
                 "created_at": r[4], "expires_at": r[5],
                 "expires_in_h": round((r[5] - now) / 3600, 1)} for r in rows]
    except Exception:
        return []


def _log_login(ts, username, ip, ua, device, ok, reason, token):
    """1 baris auth_log per percobaan login (+ prune log tua)."""
    try:
        c = sqlite3.connect(DB)
        c.execute("INSERT INTO auth_log(ts,username,ip,ua,device,ok,reason,token) "
                  "VALUES(?,?,?,?,?,?,?,?)",
                  (int(ts), username, ip, (ua or "")[:300], device,
                   1 if ok else 0, (reason or "")[:200], token))
        c.execute("DELETE FROM auth_log WHERE ts < ?", (int(time.time()) - AUTH_LOG_KEEP,))
        c.commit(); c.close()
    except Exception:
        pass


def _auth_events(hours=720, limit=300):
    try:
        c = sqlite3.connect(DB)
        rows = c.execute("SELECT ts,username,ip,ua,device,ok,reason,token FROM auth_log "
                         "WHERE ts > ? ORDER BY ts DESC LIMIT ?",
                         (int(time.time()) - int(hours) * 3600, limit)).fetchall()
        c.close()
        return [{"ts": r[0], "username": r[1], "ip": r[2], "ua": r[3], "device": r[4],
                 "ok": bool(r[5]), "reason": r[6], "token": r[7]} for r in rows]
    except Exception:
        return []


def _auth_log_clear():
    try:
        c = sqlite3.connect(DB)
        c.execute("DELETE FROM auth_log")
        n = c.total_changes
        c.commit(); c.close()
        return int(n or 0)
    except Exception:
        return 0


def _auth_prune():
    """Buang sesi kedaluwarsa (grace 7 hari) + log login tua."""
    global _last_auth_prune
    try:
        now = int(time.time())
        _last_auth_prune = time.time()
        c = sqlite3.connect(DB)
        c.execute("DELETE FROM auth_sessions WHERE expires_at < ?", (now - 7 * 86400,))
        c.execute("DELETE FROM auth_log WHERE ts < ?", (now - AUTH_LOG_KEEP,))
        c.commit(); c.close()
    except Exception:
        pass


def _recent_fail_count(ip):
    try:
        c = sqlite3.connect(DB)
        n = c.execute("SELECT COUNT(*) FROM auth_log WHERE ip=? AND ok=0 AND ts > ?",
                      (ip, int(time.time()) - FAIL_WINDOW)).fetchone()[0]
        c.close()
        return int(n or 0)
    except Exception:
        return 0


GOV_PRESETS = {
    "battery": {"label": "Battery", "gov": "powersave", "max0": 2001000, "max4": 1500000,
                 "desc": "powersave — freq dikunci rendah, paling adem irit"},
    "balance": {"label": "Balance", "gov": "schedplus", "max0": 2001000, "max4": 1500000,
                "desc": "bawaan MTK, full 2001 / 1500 MHz — harian"},
    "responsif": {"label": "Responsif", "gov": "ondemand", "max0": 2001000, "max4": 1500000,
                  "desc": "ondemand full — naik cepat pas disentuh"},
    "performance": {"label": "Performance", "gov": "performance", "max0": 2001000, "max4": 1500000,
                    "desc": "kunci max terus — kencang tapi PANAS, buat Gradle bentar aja"},
}

def set_gov_preset(name):
    """Tulis governor + max freq via 1x SSH root. Return dict ok/err.

    Catatan MTK: PPM (userlimit_cpu_freq) yang pegang max final —
    tulis scaling_max_freq via sysfs sering dibalikin ke 2001/1500.
    Jadi preset main di governor (powersave/performance ngunci beneran),
    plus selalu clear PPM userlimit dulu biar tidak ada kunci nyangkut.
    """
    p = GOV_PRESETS.get(name)
    if not p:
        return {"ok": False, "error": "preset tidak dikenal"}
    cmd = (
        "su -c '"
        "echo \"-1 -1 -1 -1\" > /proc/ppm/policy/userlimit_cpu_freq 2>/dev/null; "
        f"echo {p['gov']} > /sys/devices/system/cpu/cpufreq/policy0/scaling_governor; "
        f"echo {p['gov']} > /sys/devices/system/cpu/cpufreq/policy4/scaling_governor; "
        f"echo {p['max0']} > /sys/devices/system/cpu/cpufreq/policy0/scaling_max_freq 2>/dev/null; "
        f"echo {p['max4']} > /sys/devices/system/cpu/cpufreq/policy4/scaling_max_freq 2>/dev/null; "
        "echo OK;"
        "cat /sys/devices/system/cpu/cpufreq/policy0/scaling_governor'"
    )
    try:
        r = subprocess.run(_HOST_SSH + [cmd], capture_output=True,
                           text=True, timeout=15)
        out = (r.stdout or "").strip()
        if "OK" not in out:
            return {"ok": False, "error": (r.stderr or out or "ssh gagal")[:200]}
        # invalidate host cache biar /api/stats langsung segar
        try:
            with _cache_lock:
                for k in [k for k in _cache if k.startswith("_host_root_cached")]:
                    _cache.pop(k, None)
        except Exception:
            pass
        try:
            log_event("sys", f"gov -> {name} ({p['gov']})")
        except Exception:
            pass
        return {"ok": True, "preset": name, "gov": p["gov"]}
    except Exception as e:
        return {"ok": False, "error": str(e)[:200]}

_prev_cpu = None
_cpu_ema = None  # EMA biar lonjakan 1-titik ga bikin chart berantakan
# Nilai CPU dipakai bareng oleh request & sampler background. Sampling di
# request-path men-fork `ps` (0.3-0.9s) tiap poll; dengan sampler, request
# tinggal baca nilai terakhir. server CPU jadi ~0ms.
_cpu_latest = {"v": 0.0, "t": 0}


def cpu_pct_cached():
    """Nilai CPU terakhir dari sampler background (non-blocking, ~0ms)."""
    return _cpu_latest["v"]


def _cpu_sampler():
    while True:
        try:
            _cpu_latest["v"] = read_cpu_pct()
            _cpu_latest["t"] = int(time.time())
        except Exception:
            pass
        time.sleep(5)

# ---- cache lambat: termux-battery 2.8s + svc 1.5s + tailscale 0.6s bikin /api/stats 4.2s ----
_cache = {}
_cache_lock = threading.Lock()

def cached(ttl):
    def deco(fn):
        def wrap(*a, **k):
            key = fn.__name__ + "|" + str(a) + "|" + str(sorted(k.items()))
            now = time.time()
            with _cache_lock:
                e = _cache.get(key)
                if e and now - e[0] < ttl:
                    return e[1]
            v = fn(*a, **k)
            with _cache_lock:
                _cache[key] = (now, v)
            return v
        return wrap
    return deco

def read_cpu_ps():
    """Fallback: sum ps %cpu / core count (PRoot freezes /proc/stat)."""
    try:
        n = os.cpu_count() or 8
        out = subprocess.run("ps -eo pcpu --no-headers", shell=True,
            capture_output=True, text=True, timeout=5).stdout
        total = sum(float(x) for x in out.split() if x.replace(".", "", 1).isdigit())
        return round(total / n, 1)
    except Exception:
        return 0.0

def read_cpu_pct():
    global _prev_cpu
    try:
        p = Path("/proc/stat").read_text().splitlines()[0].split()
        vals = list(map(int, p[1:8]))
        idle = vals[3] + vals[4]
        total = sum(vals)
        if _prev_cpu is None:
            _prev_cpu = (idle, total)
            return smooth_cpu(read_cpu_ps())
        pi, pt = _prev_cpu
        _prev_cpu = (idle, total)
        di, dt = idle - pi, total - pt
        if dt <= 0:
            return smooth_cpu(read_cpu_ps())  # PRoot binds /proc/stat to a static file
        return smooth_cpu(round((1 - di / dt) * 100, 1))
    except Exception:
        return smooth_cpu(read_cpu_ps())


def smooth_cpu(raw):
    """EMA alpha 0.35 + clamp lonjakan: 1 titik yg lompat >35 dari EMA dipotong setengah jalan."""
    global _cpu_ema
    try:
        raw = max(0.0, min(float(raw), 100.0 * (os.cpu_count() or 8)))
    except Exception:
        return round(_cpu_ema or 0.0, 1)
    raw = min(raw, 100.0)
    if _cpu_ema is None:
        _cpu_ema = raw
        return round(raw, 1)
    if abs(raw - _cpu_ema) > 35:
        # lonjakan 1-titik: tarik ke tengah biar chart ga patah
        raw = _cpu_ema + (raw - _cpu_ema) * 0.5
    _cpu_ema = round(_cpu_ema * 0.65 + raw * 0.35, 1)
    return _cpu_ema

def read_mem():
    try:
        m = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            k, v = line.split(":", 1)
            m[k.strip()] = int(v.strip().split()[0])  # kB
        total = m.get("MemTotal", 0)
        avail = m.get("MemAvailable", m.get("MemFree", 0))
        used = total - avail
        st, sf = m.get("SwapTotal", 0), m.get("SwapFree", 0)
        return {
            "mem_total_mb": round(total / 1024, 0),
            "mem_used_mb": round(used / 1024, 0),
            "mem_pct": round(used / total * 100, 1) if total else 0,
            "mem_avail_mb": round(avail / 1024, 0),
            "swap_total_mb": round(st / 1024, 0),
            "swap_used_mb": round((st - sf) / 1024, 0),
        }
    except Exception:
        return {"mem_total_mb": 0, "mem_used_mb": 0, "mem_pct": 0, "mem_avail_mb": 0, "swap_total_mb": 0, "swap_used_mb": 0}

def read_disk():
    try:
        st = os.statvfs("/")
        total = st.f_blocks * st.f_frsize
        free = st.f_bavail * st.f_frsize
        used = total - free
        gb = 1024 ** 3
        return {"disk_total_gb": round(total / gb, 1), "disk_used_gb": round(used / gb, 1),
                "disk_pct": round(used / total * 100, 1) if total else 0}
    except Exception:
        return {"disk_total_gb": 0, "disk_used_gb": 0, "disk_pct": 0}

def read_load():
    try:
        return Path("/proc/loadavg").read_text().split()[:3]
    except Exception:
        return ["-", "-", "-"]

def read_net():
    rx = tx = 0
    try:
        for line in Path("/proc/net/dev").read_text().splitlines()[2:]:
            parts = line.split()
            if len(parts) >= 10 and ":" in parts[0] and parts[0].strip(":") != "lo":
                rx += int(parts[1]); tx += int(parts[9])
    except Exception:
        pass
    return {"rx_bytes": rx, "tx_bytes": tx}

def run(cmd, timeout=4):
    try:
        return subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=timeout).stdout.strip()
    except Exception:
        return ""

def top_procs(n=10):
    # top 10 proses berubah lambat; cache 10s cukup untuk polling per 5s
    return _top_procs_cached(n)
@cached(10)
def _top_procs_cached(n=10):
    out = run(f"ps -eo comm,pcpu,pmem,etime --sort=-pcpu | head -{n + 1}")
    rows = []
    skip = {"ps", "head", "tail", "awk", "sh", "bash", "grep", "curl", "COMMAND"}
    for line in out.splitlines()[1:]:
        p = line.split(None, 3)
        if len(p) == 4 and p[0] not in skip:
            rows.append({"cmd": p[0][:28], "cpu": p[1], "mem": p[2], "time": p[3]})
    return rows[:n]

def port_uptime(port):
    """Elapsed time of the process listening on TCP port, or '-'."""
    try:
        out = subprocess.run(f"ss -ltnp 2>/dev/null | grep ':{port}\\b'",
            shell=True, capture_output=True, text=True, timeout=4).stdout
        m = re.search(r"pid=(\d+)", out)
        if not m:
            return "-"
        e = subprocess.run(f"ps -p {m.group(1)} -o etime=", shell=True,
            capture_output=True, text=True, timeout=4).stdout.strip()
        return e or "-"
    except Exception:
        return "-"


def proc_uptime(pattern):
    """Elapsed time string of oldest matching process, or '-'."""
    try:
        out = subprocess.run(f"pgrep -f '{pattern}'", shell=True,
            capture_output=True, text=True, timeout=4).stdout.strip().split()
        if not out:
            return "-"
        best = "-"
        for pid in out[:5]:
            e = subprocess.run(f"ps -p {pid} -o etime=", shell=True,
                capture_output=True, text=True, timeout=4).stdout.strip()
            if e and (best == "-" or len(e) >= len(best)):
                best = e
        return best
    except Exception:
        return "-"

def svc_status():
    return _svc_status_cached()

@cached(45)  # jauh > siklus warmer (20s + waktu eksekusi) biar tak pernah cold-miss
def _svc_status_cached():
    h = run("curl -s -m 4 http://127.0.0.1:20128/api/health")
    nine = "on" if '"ok":true' in h else ("off" if h == "" else "unknown")
    hm = run("curl -s -m 4 http://127.0.0.1:20129/api/health")
    nine_m = "on" if '"ok":true' in hm else ("off" if hm == "" else "unknown")
    hl = run("curl -s -m 4 http://127.0.0.1:8088/v1/models")
    llm = "on" if 'object' in hl else ("off" if hl == "" else "unknown")
    # PENTING: pola pgrep dibungkus bracket ([h]ermes...) supaya shell pembungkus
    # `run()` (yang cmdline-nya memuat pola itu) tidak ikut ke-match sendiri —
    # tanpa bracket, pgrep selalu ketemu dirinya sendiri dan hermes selalu "on".
    hermes = "on" if run("pgrep -f '[h]ermes gateway [r]un'") else "off"
    tg = "on" if run("pgrep -f '[t]elegram-bot.*main\\.py'") else "off"
    ide = "on" if run("ss -ltnp 2>/dev/null | grep ':8788\\b'") else "off"
    oc = run("pgrep -c -x opencode")
    try:
        oc_n = int(oc.strip()) if oc.strip() else 0
    except Exception:
        oc_n = 0
    return {"nine_router": nine, "nine_up": proc_uptime("[9]router --tray") if nine == "on" else "-",
            "nine_modif": nine_m, "nine_modif_up": port_uptime(20129) if nine_m == "on" else "-",
            "llm": llm, "llm_up": port_uptime(8088) if llm == "on" else "-",
            "hermes": hermes, "hermes_up": proc_uptime("[h]ermes gateway [r]un") if hermes == "on" else "-",
            "tg_bot": tg, "tg_bot_up": proc_uptime("[t]elegram-bot.*main\\.py") if tg == "on" else "-",
            "ide": ide, "ide_up": port_uptime(8788) if ide == "on" else "-",
            "opencode_n": oc_n, "opencode": "on" if oc_n > 0 else "off",
            "opencode_up": proc_uptime("opencode") if oc_n > 0 else "-"}

WATCHDOG_LOG = Path("/data/data/com.termux/files/home/watchdog.log")

def watchdog_status():
    try:
        # Deteksi basi dari SISI DALAM PRoot (statmon jalan di dalam, jadi akurat):
        # loop persistent writer-nya /proc/<pid>/cwd == "/" dan cmdline memuat
        # watchdog-inside.sh. Kalau tidak ada = loop benar-benar mati, dan pesannya
        # harus "loop mati", bukan "log basi" (dulu bikin ambigu).
        alive = False
        try:
            for ent in Path("/proc").iterdir():
                if not ent.name.isdigit():
                    continue
                cmd = (ent / "cmdline").read_bytes().replace(b"\0", b" ").decode("utf-8", "replace")
                if "watchdog-inside.sh" not in cmd:
                    continue
                cwd = os.readlink(str(ent / "cwd")) if (ent / "cwd").exists() else ""
                if cwd != "/":  # hanya loop writer sebenarnya (detached), bukan nesting
                    continue
                alive = True
                break
        except Exception:
            alive = False
        if not WATCHDOG_LOG.exists():
            return {"active": False, "last_run": None, "last_action": None,
                    "loop_alive": alive, "note": "belum ada — trial belum mulai"}
        mt = WATCHDOG_LOG.stat().st_mtime
        age_min = int((time.time() - mt) / 60)
        tail = WATCHDOG_LOG.read_text()[-600:].strip().splitlines()
        last = tail[-1][:160] if tail else ""
        active = age_min <= 30
        if not alive:
            note = f"loop MATI — log basi {age_min} mnt"
        else:
            note = "ok" if active else f"log basi ({age_min} mnt)"
        return {"active": active, "last_run": f"{age_min} mnt lalu",
                "last_action": last, "loop_alive": alive, "note": note}
    except Exception as e:
        return {"active": False, "last_run": None, "last_action": None, "note": f"err: {e}"}

_HOST_SSH = ["ssh", "-i", "/root/.ssh/host_termux", "-o", "BatchMode=yes",
             "-o", "StrictHostKeyChecking=no", "-o", "ConnectTimeout=5",
             "-p", "8022", "u0_a138@127.0.0.1"]

_HOST_ROOT_SCRIPT = (
    "su -c 'echo BEG;"
    "echo -n G:; cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor;"
    "for i in 0 1 2 3 4 5 6 7; do echo -n C$i:; cat /sys/devices/system/cpu/cpu$i/cpufreq/scaling_cur_freq;"
    "echo -n M$i:; cat /sys/devices/system/cpu/cpu$i/cpufreq/scaling_max_freq; done;"
    "echo -n ZT:; cat /sys/block/zram0/disksize;"
    "echo -n ZU:; cat /sys/block/zram0/mem_used_total;"
    "cat /proc/swaps;"
    "echo -n SW:; cat /proc/sys/vm/swappiness;"
    "for z in /sys/class/thermal/thermal_zone*/temp; do echo -n T:; cat $z 2>/dev/null; done;"
    "echo -n MV:; magisk -v 2>/dev/null; echo;"
    "echo -n BC:; cat /sys/class/power_supply/battery/capacity 2>/dev/null; echo;"
    "echo -n BF:; cat /sys/class/power_supply/battery/charge_full 2>/dev/null; echo;"
    "echo -n BCC:; cat /sys/class/power_supply/battery/charge_counter 2>/dev/null; echo;"
    "echo -n BCY:; cat /sys/class/power_supply/battery/cycle_count 2>/dev/null; echo;"
    "echo -n BCI:; cat /sys/class/power_supply/battery/current_now 2>/dev/null; echo;"
    "echo -n BCA:; cat /sys/class/power_supply/battery/current_avg 2>/dev/null; echo;"
    "echo -n BV:; cat /sys/class/power_supply/battery/voltage_now 2>/dev/null; echo;"
    "echo -n BT:; cat /sys/class/power_supply/battery/temp 2>/dev/null; echo;"
    "echo -n BH:; cat /sys/class/power_supply/battery/health 2>/dev/null; echo;"
    "echo -n BS:; cat /sys/class/power_supply/battery/status 2>/dev/null; echo;"
    "echo -n BTE:; cat /sys/class/power_supply/battery/technology 2>/dev/null; echo;"
    "echo -n BA:; cat /sys/class/power_supply/ac/online 2>/dev/null; echo;"
    "echo -n BU:; cat /sys/class/power_supply/usb/online 2>/dev/null; echo;"
    "echo END'"
)


def host_root_info():
    return _host_root_cached()


@cached(60)
def _host_root_cached():
    """Bacaan root via 1x SSH host (fail-closed: gagal = available False).

    Satu koneksi untuk semua (freq 8 core + gov + zram + swaps + swappiness
    + thermal + magisk) agar tidak ada handshake per metrik. Cache 60 detik
    mengikuti pola tailscale_info. Tidak pernah memicu health bad — frontend
    menampilkan '-' bila unreachable.
    """
    try:
        out = subprocess.run(_HOST_SSH + [_HOST_ROOT_SCRIPT], capture_output=True,
                             text=True, timeout=12).stdout.strip()
        if "BEG" not in out:
            return {"available": False}
        gov, cur, mx = None, {}, {}
        zt = zu = sw = None
        swaps_raw = []
        temps = []
        mv = None
        # --- baterai detail via sysfs (charge_full, cycle, arus, dsb) ---
        bc = bf = bcc = bcy = bci = bca = bv = bt = None
        bh = bs = bte = ba = bu = None
        for line in out.splitlines():
            line = line.strip()
            if line.startswith("G:"):
                gov = line[2:].strip() or None
            elif re.match(r"^C[0-7]:", line):
                try:
                    cur[int(line[1])] = int(line[3:].strip()) // 1000
                except Exception:
                    pass
            elif re.match(r"^M[0-7]:", line):
                try:
                    mx[int(line[1])] = int(line[3:].strip()) // 1000
                except Exception:
                    pass
            elif line.startswith("ZT:"):
                try:
                    zt = int(line[3:].strip()) // (1024 * 1024)
                except Exception:
                    pass
            elif line.startswith("ZU:"):
                try:
                    zu = int(line[3:].strip()) // (1024 * 1024)
                except Exception:
                    pass
            elif line.startswith("SW:"):
                try:
                    sw = int(line[3:].strip())
                except Exception:
                    pass
            elif line.startswith("T:"):
                try:
                    t = int(line[2:].strip())
                    if 0 < t < 150000:
                        temps.append(round(t / 1000, 1))
                except Exception:
                    pass
            elif line.startswith("MV:"):
                mv = line[3:].strip() or None
            # --- baterai sysfs: BC BF BCC BCY BCI BCA BV BT BH BS BTE BA BU ---
            elif line.startswith("BC:") and not line.startswith("BCY:") and not line.startswith("BCC:") and not line.startswith("BCA:"):
                try:
                    bc = int(line[3:].strip())
                except Exception:
                    pass
            elif line.startswith("BF:"):
                try:
                    bf = int(line[3:].strip())
                except Exception:
                    pass
            elif line.startswith("BCC:"):
                try:
                    bcc = int(line[4:].strip())
                except Exception:
                    pass
            elif line.startswith("BCY:"):
                try:
                    bcy = int(line[4:].strip())
                except Exception:
                    pass
            elif line.startswith("BCI:"):
                try:
                    bci = int(line[4:].strip())
                except Exception:
                    pass
            elif line.startswith("BCA:"):
                try:
                    bca = int(line[4:].strip())
                except Exception:
                    pass
            elif line.startswith("BV:"):
                try:
                    bv = int(line[3:].strip())
                except Exception:
                    pass
            elif line.startswith("BT:") and not line.startswith("BTE:"):
                try:
                    bt = int(line[3:].strip())
                except Exception:
                    pass
            elif line.startswith("BH:"):
                bh = line[3:].strip() or None
            elif line.startswith("BS:"):
                bs = line[3:].strip() or None
            elif line.startswith("BTE:"):
                bte = line[4:].strip() or None
            elif line.startswith("BA:"):
                try:
                    ba = int(line[3:].strip())
                except Exception:
                    pass
            elif line.startswith("BU:"):
                try:
                    bu = int(line[3:].strip())
                except Exception:
                    pass
            elif line.startswith("/dev/block/zram0") or line.startswith("/data/swapfile"):
                swaps_raw.append(line)
        if gov is None and not cur:
            return {"available": False}
        z_used = z_total = f_used = f_total = None
        for ln in swaps_raw:
            p = ln.split()
            try:
                if ln.startswith("/dev/block/zram0") and len(p) >= 4:
                    z_total, z_used = int(p[2]) // 1024, int(p[3]) // 1024
                elif ln.startswith("/data/swapfile") and len(p) >= 4:
                    f_total, f_used = int(p[2]) // 1024, int(p[3]) // 1024
            except Exception:
                pass
        return {"available": True, "gov": gov,
                "cpu_cur_mhz": [cur.get(i) for i in range(8)],
                "cpu_max_mhz": [mx.get(i) for i in range(8)],
                "swap": {"zram_total_mb": z_total if z_total is not None else zt,
                         "zram_used_mb": z_used if z_used is not None else zu,
                         "file_total_mb": f_total, "file_used_mb": f_used},
                "swappiness": sw,
                "thermal_max_c": max(temps) if temps else None,
                "magisk": mv,
                "batt_sys": {"capacity_pct": bc, "charge_full_uah": bf,
                             "charge_counter_uah": bcc, "cycle_count": bcy,
                             "current_now_ua": bci, "current_avg_ua": bca,
                             "voltage_now_uv": bv, "temp_deci_c": bt,
                             "health": bh, "status": bs, "technology": bte,
                             "ac_online": ba, "usb_online": bu}}
    except Exception:
        return {"available": False}

def tailscale_info():
    return _tailscale_info_cached()

@cached(60)
def _tailscale_info_cached():
    ip = run("tailscale --socket=/var/run/tailscale/tailscaled.sock ip -4 2>/dev/null") or "100.124.150.64"
    pub = run("curl -s -m 5 ifconfig.me")
    return {"tailscale_ip": ip.strip(), "public_ip": pub.strip()}


def tunnel_info():
    return _tunnel_info_cached()


def _tun_read(state_path, probe_path="/login"):
    """Baca URL quick tunnel dari state.json + status on/off dengan debounce 2x."""
    import json as _j
    from pathlib import Path as _P
    url = None
    try:
        st = _P(state_path)
        if st.exists():
            d = _j.loads(st.read_text())
            url = (d.get("tunnelUrl") or d.get("url") or "").strip().rstrip("/") or None
    except Exception:
        url = None
    if not url:
        return None, "off"
    try:
        code = run(f"curl -s -m 10 -o /dev/null -w '%{{http_code}}' '{url}{probe_path}'", timeout=14)
        if code.strip() not in ("200", "302"):
            time.sleep(2)
            code2 = run(f"curl -s -m 10 -o /dev/null -w '%{{http_code}}' '{url}{probe_path}'", timeout=14)
            if code2.strip() in ("200", "302"):
                code = code2
        return url, ("on" if code.strip() in ("200", "302") else "off")
    except Exception:
        return url, "off"


def _tun_debounce(key, url, raw):
    """Flip on<->off butuh 2 hasil mentah sama beruntun (tahan flapping Cloudflare)."""
    global _tun_deb_all
    try:
        _tun_deb_all
    except NameError:
        _tun_deb_all = {}
    st = _tun_deb_all.setdefault(key, {"stable": "on", "pending": None, "n": 0})
    if raw == st["stable"]:
        st.update(pending=None, n=0)
        return st["stable"]
    if st["pending"] == raw:
        st["n"] += 1
    else:
        st.update(pending=raw, n=1)
    if st["n"] >= 2:
        st.update(stable=raw, pending=None, n=0)
    return st["stable"]


@cached(60)
def _tunnel_info_cached():
    """URL publik 9router (:20128), 9router-modif (:20129), dan Local LLM (:8088)."""
    out = {}
    for pre, state_path, probe_path in (("nine", "/root/.9router/tunnel/state.json", "/login"),
                                        ("modif", "/root/.9router-modif/tunnel/state.json", "/login"),
                                        ("llm", "/root/.llama_tunnel/state.json", "/v1/models")):
        url, raw = _tun_read(state_path, probe_path)
        out[pre + "_public"] = url
        out[pre + "_public_status"] = (_tun_debounce(pre, url, raw) if url else "off")
    return out


@cached(600)
def _device_info_cached():
    """Static-ish: model/brand/android/build/soc/kernel/arch. getprop 1 arg per call."""
    def gp(prop):
        return run(f"getprop {prop}") or None
    import platform as _pf
    return {"model": gp("ro.product.model"), "brand": gp("ro.product.brand"),
            "device": gp("ro.product.device"), "android": gp("ro.build.version.release"),
            "build": gp("ro.build.display.id"), "soc": gp("ro.soc.model") or gp("ro.board.platform"),
            "kernel": run("uname -r"), "arch": _pf.machine() or "aarch64",
            "hostname": run("uname -n") or "localhost"}


def device_info():
    return _device_info_cached()


def runtime_info():
    """Fast per-tick: host uptime real (bukan PRoot bind), statmon uptime, py/node versions."""
    out = {}
    try:
        # host uptime: /proc/uptime di PRoot statis (124.08) -> fallback elapsed realtime
        raw = Path("/proc/uptime").read_text().split()
        out["host_up_s"] = int(float(raw[0]))
    except Exception:
        out["host_up_s"] = None
    try:
        out["host_up_str"] = run("uptime -p 2>/dev/null") or None
    except Exception:
        out["host_up_str"] = None
    out["statmon_up_s"] = int(time.time()) - APP_START_TS
    out["python"] = run("python3 --version 2>&1") or "Python 3.13"
    out["node"] = run("node --version 2>&1") or None
    out["cores"] = os.cpu_count() or 8
    try:
        ci = Path("/proc/cpuinfo").read_text()
        m = re.search(r"Hardware\s*:\s*(.+)", ci)
        out["chip"] = m.group(1).strip() if m else None
    except Exception:
        out["chip"] = None
    return out


@cached(300)
@cached(600)
def _opencode_version():
    """opencode --version = boot node CLI = 8.6s. Proberare (10 min), never per-request."""
    try:
        out = subprocess.run(["opencode", "--version"], capture_output=True,
                             text=True, timeout=12).stdout.strip()
        if out:
            return out.splitlines()[0].strip()
    except Exception:
        pass
    return "off"


@cached(60)
def _versions_cached():
    ts_out = run("tailscale --socket=/var/run/tailscale/tailscaled.sock version 2>/dev/null")
    return {"tailscale": ts_out.splitlines()[0] if ts_out else "1.102.4",
            "opencode": _opencode_version(),
            "nine_router": "0.5.95",
            "statmon": "v3-auth"}


def versions_info():
    try:
        return _versions_cached()
    except Exception:
        return {}


def disk_detail():
    """Semua mount penting, bukan cuma /. Byte absolut biar % ga asal. Dedupe by total."""
    out = []
    seen = set()
    try:
        for line in run("df -B1 / /data /data/data 2>/dev/null").splitlines()[1:]:
            p = line.split()
            if len(p) >= 6:
                try:
                    total, used, avail = int(p[1]), int(p[2]), int(p[3])
                    key = (total, used)
                    if key in seen:
                        continue
                    seen.add(key)
                    out.append({"mount": p[5], "total_gb": round(total / 1024**3, 1),
                                "used_gb": round(used / 1024**3, 1), "avail_gb": round(avail / 1024**3, 1),
                                "pct": int(p[4].rstrip("%")) if "%" in p[4] else 0})
                except Exception:
                    pass
    except Exception:
        pass
    return out[:3]

def health_of(s):
    """Level ok/warn/bad + alasan singkat. Dipakai status bar."""
    lvl = 0  # 0 ok, 1 warn, 2 bad
    reasons = []
    cpu = s.get("cpu_pct", 0) or 0
    mem = s.get("mem_pct", 0) or 0
    disk = s.get("disk_pct", 0) or 0
    b = s.get("battery", {}) or {}
    pct = b.get("pct")
    sv = s.get("services", {}) or {}
    if cpu >= 90:
        lvl = 2; reasons.append(f"CPU {cpu}% kritis")
    elif cpu >= 70:
        lvl = max(lvl, 1); reasons.append(f"CPU {cpu}% tinggi")
    if mem >= 90:
        lvl = 2; reasons.append(f"RAM {mem}% kritis")
    elif mem >= 75:
        lvl = max(lvl, 1); reasons.append(f"RAM {mem}% tinggi")
    if disk >= 92:
        lvl = 2; reasons.append(f"disk {disk}% penuh")
    elif disk >= 80:
        lvl = max(lvl, 1); reasons.append(f"disk {disk}% sesak")
    if pct is not None:
        if pct <= 15:
            lvl = 2; reasons.append(f"baterai {pct}% rendah")
        elif pct <= 30:
            lvl = max(lvl, 1); reasons.append(f"baterai {pct}% menipis")
    for key, label in (("nine_router", "9router"), ("nine_modif", "9router-modif"), ("hermes", "hermes")):
        if sv.get(key) == "off":
            lvl = 2; reasons.append(f"{label} mati")
    # pantauan publik 9router: down = warn saja (lokal tetap acuan utama)
    ni = s.get("net_info", {}) or {}
    if ni.get("nine_public") and ni.get("nine_public_status") == "off":
        lvl = max(lvl, 1); reasons.append("9router publik mati")
    if ni.get("modif_public") and ni.get("modif_public_status") == "off":
        lvl = max(lvl, 1); reasons.append("9router-modif publik mati")
    if ni.get("llm_public") and ni.get("llm_public_status") == "off":
        lvl = max(lvl, 1); reasons.append("llm publik mati")
    # provider nyata: router hidup tapi upstream mati (403/410/429) -> bad
    pr = s.get("provider", {}) or {}
    if pr.get("modif_probe", {}).get("status") == "off":
        lvl = max(lvl, 1); reasons.append("provider opencode (modif) mati")
    if pr.get("nine_probe", {}).get("status") == "off":
        lvl = max(lvl, 1); reasons.append("provider opencode (9router) mati")
    # watchdog mati = sistem berjalan TANPA penjaga — harus kelihatan di status bar,
    # bukan cuma di kartu Layanan (dulu sempat hijau padahal watchdog sudah 2 hari mati).
    wd = s.get("watchdog", {}) or {}
    if wd and not wd.get("active"):
        lvl = max(lvl, 1)
        reasons.append("watchdog mati" if wd.get("loop_alive") else "watchdog mati (loop mati)")
    # bacaan root host: hanya warn, tidak pernah bad (fail-closed)
    h = s.get("host", {}) or {}
    if h.get("available"):
        try:
            th = h.get("thermal_max_c")
            if th is not None:
                if th >= 75:
                    lvl = 2; reasons.append(f"suhu soc {th}°C kritis")
                elif th >= 68:
                    lvl = max(lvl, 1); reasons.append(f"suhu soc {th}°C tinggi")
            mx = h.get("cpu_max_mhz") or []
            if len(mx) == 8 and all(isinstance(v, (int, float)) for v in mx):
                if mx[0] < 2001 or mx[4] < 1500:
                    lvl = max(lvl, 1); reasons.append("cpu ditahan (max turun)")
            sw = h.get("swap") or {}
            if sw.get("file_total_mb") is None:
                lvl = max(lvl, 1); reasons.append("swapfile lepas")
        except Exception:
            pass
    if not reasons:
        reasons = ["semua normal"]
    return {"level": ("ok" if lvl == 0 else "warn" if lvl == 1 else "bad"),
            "reasons": reasons}

def snapshot():
    s = {"ts": int(time.time())}
    # paralel: yg lambat (battery/svc/tailscale) jalan bareng, bukan antre
    with ThreadPoolExecutor(max_workers=10) as ex:
        f_cpu = ex.submit(cpu_pct_cached)
        f_mem = ex.submit(read_mem)
        f_disk = ex.submit(read_disk)
        f_load = ex.submit(read_load)
        f_net = ex.submit(read_net)
        f_svc = ex.submit(svc_status)
        f_ni = ex.submit(tailscale_info)
        f_tun = ex.submit(tunnel_info)
        f_prov = ex.submit(provider_probe)
        f_pr = ex.submit(top_procs)
        f_bat = ex.submit(read_battery)
        f_wd = ex.submit(watchdog_status)
        f_host = ex.submit(host_root_info)
        f_dev = ex.submit(device_info)
        f_rt = ex.submit(runtime_info)
        f_ver = ex.submit(versions_info)
        f_dd = ex.submit(disk_detail)
        s["cpu_pct"] = f_cpu.result()
        s.update(f_mem.result())
        s.update(f_disk.result())
        l1, l5, l15 = f_load.result()
        s["load"] = {"l1": l1, "l5": l5, "l15": l15}
        s.update(f_net.result())
        s["services"] = f_svc.result()
        s["net_info"] = f_ni.result()
        try:
            s["net_info"].update(f_tun.result())
        except Exception:
            pass
        try:
            s["provider"] = f_prov.result()
        except Exception:
            s["provider"] = {}
        s["procs"] = f_pr.result()
        s["battery"] = f_bat.result()
        s["watchdog"] = f_wd.result()
        try:
            s["host"] = f_host.result()
        except Exception:
            s["host"] = {"available": False}
        try:
            s["device"] = f_dev.result()
        except Exception:
            s["device"] = {}
        try:
            s["runtime"] = f_rt.result()
        except Exception:
            s["runtime"] = {}
        try:
            s["versions"] = f_ver.result()
        except Exception:
            s["versions"] = {}
        try:
            s["disks"] = f_dd.result()
        except Exception:
            s["disks"] = []
    s["health"] = health_of(s)
    return s

def read_battery():
    """Via termux-api binary (host), callable from PRoot."""
    return _read_battery_cached()

@cached(120)
def _read_battery_cached():
    bs = {}
    try:
        bs = (host_root_info() or {}).get("batt_sys") or {}
    except Exception:
        bs = {}
    try:
        out = subprocess.run("/data/data/com.termux/files/usr/bin/termux-battery-status",
            shell=False, capture_output=True, text=True, timeout=10).stdout.strip()
        if not out:
            return {"pct": None, "note": "termux-api empty"}
        j = json.loads(out)
        pct = j.get("percentage")
        # state detail: charging / discharging / full / not-charging + plugged
        st, pl = (j.get("status") or ""), (j.get("plugged") or "")
        cur = j.get("current") or 0
        try:
            cur_ma = int(cur) // 1000
        except Exception:
            cur_ma = None
        base = {"pct": pct, "level": j.get("level"), "scale": j.get("scale"),
                "status": st, "plugged": pl, "temp_c": j.get("temperature"),
                "health": j.get("health"), "technology": j.get("technology"),
                "present": j.get("present"), "voltage_mv": j.get("voltage"),
                "voltage_v": round((j.get("voltage") or 0) / 1000, 2) if j.get("voltage") else None,
                "current_ua": j.get("current"), "current_ma": cur_ma,
                "current_avg_ua": j.get("current_average"),
                "charge_counter": j.get("charge_counter"),
                "charging": st in ("CHARGING", "FULL") or pl not in ("", "UNPLUGGED", None)}
        # gabung sysfs host biar /api/stats langsung lengkap (watt, cycle, kapasitas)
        try:
            base["batt_sys"] = bs
            base["watt_now"] = batt_watt_of(base, bs)
            base["power_state"] = batt_power_state_of(base)
        except Exception:
            pass
        return base
    except Exception as e:
        # fallback: termux-api timeout tapi sysfs ada -> tetap tampil, jangan blank
        try:
            if bs:
                v_uv = bs.get("voltage_now_uv")
                return {"pct": bs.get("capacity_pct"), "level": bs.get("capacity_pct"),
                        "scale": 100, "status": bs.get("status") or "UNKNOWN",
                        "plugged": ("PLUGGED_USB" if bs.get("usb_online") == 1 else
                                    "PLUGGED_AC" if bs.get("ac_online") == 1 else "UNPLUGGED"),
                        "temp_c": round((bs.get("temp_deci_c") or 0) / 10, 1) if bs.get("temp_deci_c") is not None else None,
                        "health": (bs.get("health") or "").upper() or None,
                        "technology": bs.get("technology"), "present": True,
                        "voltage_mv": round(v_uv / 1000) if v_uv is not None else None,
                        "voltage_v": round(v_uv / 1_000_000, 2) if v_uv is not None else None,
                        "current_ua": bs.get("current_now_ua"), "current_ma": None,
                        "current_avg_ua": bs.get("current_avg_ua"),
                        "charge_counter": bs.get("charge_counter_uah"),
                        "charging": (bs.get("status") or "") in ("Charging", "Full"),
                        "batt_sys": bs, "note": f"termux-api lambat, pakai sysfs: {e}",
                        "watt_now": None, "power_state": "-"}
        except Exception:
            pass
        return {"pct": None, "note": f"no termux-api: {e}"}


def batt_watt_of(b, bs):
    """Daya sesaat (W): V * A. Positif = ngecas, negatif = kepakai."""
    try:
        v_mv = b.get("voltage_mv")
        i_ua = None
        # sysfs lebih segar: current_now (kemarin 300uA idle, termux -900000uA)
        if isinstance(bs, dict) and bs.get("current_now_ua") not in (None, 0):
            i_ua = bs.get("current_now_ua")
        elif b.get("current_ua") not in (None, 0):
            i_ua = b.get("current_ua")
        if v_mv is None or i_ua is None:
            return None
        return round((float(v_mv) / 1000) * (float(i_ua) / 1_000_000), 3)
    except Exception:
        return None


def batt_power_state_of(b):
    """Label gampang: ngecas / penuh / ditahan limiter / standby / kepakai."""
    try:
        st, pl = (b.get("status") or "").upper(), (b.get("plugged") or "").upper()
        pct = b.get("pct")
        w = b.get("watt_now")
        if st == "FULL" or (pct is not None and pct >= 100):
            return "penuh"
        if st == "CHARGING" or (w is not None and w > 0.3 and "UNPLUGGED" not in pl):
            return "ngecas"
        if pct is not None and pct >= 74 and "NOT_CHARGING" in st and "USB" in pl:
            return "ditahan limiter 80%"
        if "UNPLUGGED" in pl or pl == "":
            return "kepakai (lepas cas)"
        if w is not None and abs(w) < 0.3:
            return "standby"
        return (st or "-").lower().replace("_", " ")
    except Exception:
        return "-"


def batt_health_of(b, bs):
    """Ringkasan: sehat/rusak + alasan. Akurasi naik kalau sysfs ada."""
    try:
        h = str((b.get("health") or (bs or {}).get("health") or "")).upper()
        cyc = (bs or {}).get("cycle_count")
        full = (bs or {}).get("charge_full_uah")
        t = b.get("temp_c")
        notes = []
        lvl = "sehat"
        if h and h not in ("GOOD",):
            lvl = "rusak?"
            notes.append("sensor lapor " + h.lower())
        if isinstance(cyc, int) and cyc >= 800:
            lvl = "aus" if lvl == "sehat" else lvl
            notes.append(f"siklus {cyc}x (Li-ion umumnya aus >500-800x)")
        if isinstance(full, int) and full < 2500000:
            notes.append(f"kapasitas penuh {full//1000}mAh (di bawah spek umum 3000-5000mAh)")
        if t is not None and t >= 42:
            lvl = "panas!" if lvl == "sehat" else lvl
            notes.append(f"suhu {t}°C (panas mempercepat aus)")
        return {"level": lvl if notes or h == "GOOD" else ("-" if not h else lvl),
                "sensor": h or "-", "notes": notes}
    except Exception:
        return {"level": "-", "sensor": "-", "notes": []}


def batt_full_analysis(hours=168):
    """Analisis baterai lengkap buat halaman Baterai: live + histori + estimasi.

    Jujur soal batas: kapasitas desain ga ada di sysfs (charge_full_design
    tidak ada), jadi 'umur/kesehatan %' dihitung dari tren pemakaian +
    cycle_count, bukan dari (full/design) yang presisi.
    """
    try:
        now = int(time.time())
        c = sqlite3.connect(DB)
        rows = c.execute("SELECT ts,batt,batt_temp FROM m WHERE ts > ? ORDER BY ts",
            (now - hours * 3600,)).fetchall()
        c.close()
    except Exception:
        rows = []
    b = read_battery() or {}
    bs = (b.get("batt_sys") or {}) if isinstance(b, dict) else {}
    try:
        bs2 = (host_root_info() or {}).get("batt_sys") or {}
        if not bs and bs2:
            bs = bs2
    except Exception:
        pass
    pcts = [(r[0], r[1]) for r in rows if r[1] is not None]
    temps = [float(r[2]) for r in rows if r[2] is not None]
    vals = [p[1] for p in pcts]
    # --- laju pakai/cas (%/jam) dari regresi 6 jam terakhir ---
    rate_per_h = None
    eta_txt = "-"
    try:
        tail = pcts[-360:] if len(pcts) > 60 else pcts
        if len(tail) >= 10:
            xs = [(t - tail[0][0]) / 3600 for t, _ in tail]
            ys = [float(v) for _, v in tail]
            r = _linreg(xs, ys)
            if r:
                rate_per_h = round(r[0], 2)
                cur = float(vals[-1]) if vals else (b.get("pct") or 0)
                if rate_per_h < -0.05:
                    hrs = cur / abs(rate_per_h)
                    eta_txt = f"habis ~{hrs:.1f} jam ({int(hrs)}j {int((hrs%1)*60)}mnt)"
                elif rate_per_h > 0.05:
                    hrs = (100 - cur) / rate_per_h
                    eta_txt = f"penuh ~{hrs:.1f} jam"
                else:
                    eta_txt = "stabil (ditahan/di titik)"
    except Exception:
        pass
    # --- suhu: ringkasan + status ---
    t_cur = b.get("temp_c")
    t_stat = {"min": None, "avg": None, "max": None, "status": "-"}
    try:
        if temps:
            t_stat.update(min=round(min(temps), 1), avg=round(sum(temps) / len(temps), 1),
                          max=round(max(temps), 1))
        t = t_cur if t_cur is not None else t_stat["max"]
        if t is None:
            t_stat["status"] = "-"
        elif t >= 42:
            t_stat["status"] = "panas — cabut beban / dinginkan"
        elif t >= 38:
            t_stat["status"] = "hangat — wajar pas kerja"
        else:
            t_stat["status"] = "adem — aman"
    except Exception:
        pass
    # --- umur & kapasitas: apa adanya dari sysfs ---
    full_uah = bs.get("charge_full_uah")
    cnt_uah = bs.get("charge_counter_uah")
    cyc = bs.get("cycle_count")
    cap_now_mah = round(full_uah / 1000) if isinstance(full_uah, int) else None
    # desain tidak ada di sysfs HP ini -> kesehatan % TIDAK bisa presisi,
    # kasih estimasi kasar dari cycle_count (Li-ion ~20% aus di 500-800 siklus)
    health_est = None
    try:
        if isinstance(cyc, int) and cyc >= 0:
            health_est = max(60, round(100 - (cyc / 800) * 20, 1))
    except Exception:
        pass
    # sisa mAh kira-kira dari % sekarang x kapasitas penuh
    remain_mah = None
    try:
        if cap_now_mah and b.get("pct") is not None:
            remain_mah = int(cap_now_mah * float(b["pct"]) / 100)
    except Exception:
        pass
    h = batt_health_of(b, bs)
    # --- regresi visual: titik per jam (max 168) buat chart ringan ---
    reg = []
    try:
        bucket = {}
        for ts, v in pcts:
            k = (ts // 3600) * 3600
            bucket.setdefault(k, []).append(float(v))
        for k in sorted(bucket):
            vv = bucket[k]
            reg.append({"ts": k, "pct": round(sum(vv) / len(vv), 1)})
        reg = reg[-168:]
    except Exception:
        pass
    return {"live": b, "sys": bs,
            "health_detail": h,
            "capacity": {"full_mah": cap_now_mah, "remain_mah": remain_mah,
                         "charge_counter_uah": cnt_uah, "design_mah": None,
                         "design_note": "sysfs HP ini tidak menyediakan kapasitas desain — % kesehatan di bawah ini estimasi dari cycle_count, bukan full/design",
                         "health_est_pct": health_est, "cycle_count": cyc},
            "usage": {"rate_per_h": rate_per_h, "eta": eta_txt,
                      "points": len(pcts), "hours": hours},
            "temp_stat": t_stat,
            "history": reg,
            "history_full": [{"ts": t, "pct": v} for t, v in pcts[-1440:]],
            "timing_note": "live baca termux-api ~3 dtk + sysfs SSH ~1 dtk; histori dari SQLite lokal"}

# ---- sqlite history ----
def db_init():
    c = sqlite3.connect(DB)
    c.execute("""CREATE TABLE IF NOT EXISTS m(
      ts INTEGER PRIMARY KEY, cpu REAL, mem_used REAL, mem_total REAL,
      swap_used REAL, disk_pct REAL, rx INTEGER, tx INTEGER,
      batt INTEGER, batt_temp REAL)""")
    c.execute("""CREATE TABLE IF NOT EXISTS events(
      ts INTEGER, kind TEXT, msg TEXT)""")
    try:
        c.execute("CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts)")
    except Exception:
        pass
    # --- v3: sesi login + log login/device ---
    c.execute("""CREATE TABLE IF NOT EXISTS auth_sessions(
      token TEXT PRIMARY KEY, username TEXT, ua TEXT, ip TEXT, device TEXT,
      created_at INTEGER, expires_at INTEGER)""")
    c.execute("""CREATE TABLE IF NOT EXISTS auth_log(
      ts INTEGER, username TEXT, ip TEXT, ua TEXT, device TEXT,
      ok INTEGER, reason TEXT, token TEXT)""")
    for stmt in ("CREATE INDEX IF NOT EXISTS idx_auth_sess_exp ON auth_sessions(expires_at)",
                 "CREATE INDEX IF NOT EXISTS idx_auth_log_ts ON auth_log(ts)",
                 "CREATE INDEX IF NOT EXISTS idx_auth_log_ip ON auth_log(ip, ts)"):
        try:
            c.execute(stmt)
        except Exception:
            pass
    # migrate old table without batt cols
    try:
        cols = [r[1] for r in c.execute("PRAGMA table_info(m)").fetchall()]
        if "batt" not in cols:
            c.execute("ALTER TABLE m ADD COLUMN batt INTEGER")
        if "batt_temp" not in cols:
            c.execute("ALTER TABLE m ADD COLUMN batt_temp REAL")
    except Exception:
        pass
    c.commit(); c.close()

def db_insert(s):
    try:
        c = sqlite3.connect(DB)
        c.execute("INSERT OR REPLACE INTO m VALUES(?,?,?,?,?,?,?,?,?,?)",
            (s["ts"], s["cpu_pct"], s["mem_used_mb"], s["mem_total_mb"],
             s["swap_used_mb"], s["disk_pct"], s["rx_bytes"], s["tx_bytes"],
             s.get("battery", {}).get("pct"), s.get("battery", {}).get("temp_c")))
        c.execute("DELETE FROM m WHERE ts < ?", (int(time.time()) - HISTORY_KEEP - 600,))
        c.commit(); c.close()
    except Exception:
        pass

def despike_cpu(vals):
    """Rapikan lonjakan 1-titik pada data history lama: ganti tengah dgn rata2 tetangga bila lompat >25 dari keduanya."""
    out = list(vals)
    for i in range(1, len(out) - 1):
        try:
            a, b, c = float(out[i - 1] or 0), float(out[i] or 0), float(out[i + 1] or 0)
        except Exception:
            continue
        if abs(b - a) > 25 and abs(b - c) > 25:
            out[i] = round((a + c) / 2, 1)
    return out


def _linreg(xs, ys):
    """Regresi linier sederhana -> (slope, intercept), None bila tak valid."""
    try:
        n = len(xs)
        if n < 3:
            return None
        mx = sum(xs) / n
        my = sum(ys) / n
        den = sum((x - mx) ** 2 for x in xs)
        if not den:
            return None
        slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / den
        return slope, my - slope * mx
    except Exception:
        return None


def _forecast_series(vals, steps=12):
    """Proyeksi N titik ke depan dari tren linier 120 titik terakhir."""
    try:
        clean = [float(v) for v in vals if v is not None]
        if len(clean) < 10:
            return [], 0.0
        tail = clean[-120:]
        r = _linreg(list(range(len(tail))), tail)
        if not r:
            return [], 0.0
        slope, icept = r
        n = len(tail)
        return [round(icept + slope * (n + i), 1) for i in range(steps)], slope
    except Exception:
        return [], 0.0


def db_history(hours=24, compare=False):
    try:
        now = int(time.time())
        c = sqlite3.connect(DB)
        rows = c.execute("SELECT ts,cpu,mem_used,swap_used,disk_pct,mem_total,batt,batt_temp FROM m WHERE ts > ? ORDER BY ts",
            (now - hours * 3600,)).fetchall()
        # downsample agar chart tetap enteng: 24j penuh, 7d ~10 mnt/pt, 30d ~30 mnt/pt
        MAX_PTS = 1440
        if len(rows) > MAX_PTS:
            step = len(rows) // MAX_PTS + 1
            rows = rows[::step]
        cpu_raw = [r[1] for r in rows]
        cpu_fix = despike_cpu(cpu_raw)
        pts = [{"ts": r[0], "cpu": cpu_fix[i], "mem": r[2], "swap": r[3], "disk": r[4]} for i, r in enumerate(rows)]
        mem_total = next((r[5] for r in reversed(rows) if r[5]), 3775)
        try:
            mem_total_f = float(mem_total) or 3775.0
        except Exception:
            mem_total_f = 3775.0
        batt = [{"ts": r[0], "pct": r[6], "temp": r[7]} for r in rows if r[6] is not None]
        out = {"points": pts, "mem_total_mb": mem_total, "batt": batt}
        # --- ringkasan per kategori (min/rata/max + tren) ---
        try:
            mem_pct = [round(float(r[2]) / mem_total_f * 100, 1) if r[2] is not None else None for r in rows]
            batt_pct = [r[6] for r in rows if r[6] is not None]
            temp_v = [r[7] for r in rows if r[7] is not None]

            def _summ(vals):
                v = [float(x) for x in vals if x is not None]
                if not v:
                    return {"min": None, "avg": None, "max": None, "trend": "datar"}
                lo, hi = min(v), max(v)
                avg = round(sum(v) / len(v), 1)
                tail = v[-30:] if len(v) >= 30 else v
                r = _linreg(list(range(len(tail))), tail)
                slope = r[0] if r else 0.0
                span = (hi - lo) or 1.0
                drift = slope * len(tail) / span
                trend = "naik" if drift > 0.05 else ("turun" if drift < -0.05 else "datar")
                return {"min": round(lo, 1), "avg": avg, "max": round(hi, 1), "trend": trend, "slope": round(slope, 4)}

            out["summary"] = {
                "cpu": _summ(cpu_fix),
                "ram": _summ(mem_pct),
                "batt": _summ(batt_pct),
                "temp": _summ(temp_v),
            }
        except Exception:
            out["summary"] = {}
        # --- perkiraan 12 titik ke depan + arah ---
        try:
            span = (rows[-1][0] - rows[0][0]) / max(len(rows) - 1, 1) if len(rows) > 1 else 3600
            fut_ts = [int(rows[-1][0] + span * (i + 1)) for i in range(12)] if rows else []
            mem_pct_full = [round(float(r[2]) / mem_total_f * 100, 1) if r[2] is not None else None for r in rows]
            fc_cpu, sl_cpu = _forecast_series(cpu_fix)
            fc_ram, sl_ram = _forecast_series(mem_pct_full)
            fc_batt, sl_batt = _forecast_series([r[6] for r in rows if r[6] is not None])
            fc_temp, sl_temp = _forecast_series([r[7] for r in rows if r[7] is not None])

            def _dir(slope, vals):
                v = [float(x) for x in vals if x is not None]
                if len(v) < 10:
                    return "belum cukup data"
                span_r = (max(v) - min(v)) or 1.0
                drift = slope * min(len(v), 120) / span_r
                if drift > 0.05:
                    return "naik"
                if drift < -0.05:
                    return "turun"
                return "datar"

            out["forecast"] = {
                "future_ts": fut_ts,
                "cpu": fc_cpu, "cpu_dir": _dir(sl_cpu, cpu_fix),
                "ram": fc_ram, "ram_dir": _dir(sl_ram, mem_pct_full),
                "batt": fc_batt, "batt_dir": _dir(sl_batt, [r[6] for r in rows if r[6] is not None]),
                "temp": fc_temp, "temp_dir": _dir(sl_temp, [r[7] for r in rows if r[7] is not None]),
            }
        except Exception:
            out["forecast"] = {}
        # --- perbandingan minggu lalu (periode sama, geser 7 hari) ---
        if compare:
            try:
                w = 7 * 86400
                prows = c.execute("SELECT ts,cpu,mem_used,batt,batt_temp FROM m WHERE ts > ? AND ts <= ? ORDER BY ts",
                    (now - hours * 3600 - w, now - w)).fetchall()
                if len(prows) > MAX_PTS:
                    pst = len(prows) // MAX_PTS + 1
                    prows = prows[::pst]
                pcpu = despike_cpu([r[1] for r in prows])
                pram = [round(float(r[2]) / mem_total_f * 100, 1) if r[2] is not None else None for r in prows]
                pbatt = [r[3] for r in prows]
                ptemp = [r[4] for r in prows]
                out["prev"] = {"cpu": pcpu, "ram": pram, "batt": pbatt, "temp": ptemp,
                               "count": len(prows)}
            except Exception:
                out["prev"] = {"cpu": [], "ram": [], "batt": [], "temp": [], "count": 0}
        c.close()
        return out
    except Exception:
        return {"points": [], "mem_total_mb": 3775, "batt": []}

def db_events(hours=24, limit=50, kind=None):
    try:
        c = sqlite3.connect(DB)
        q = "SELECT ts,kind,msg FROM events WHERE ts > ?"
        args = [int(time.time()) - hours * 3600]
        if kind:
            q += " AND kind = ?"
            args.append(kind)
        q += " ORDER BY ts DESC LIMIT ?"
        args.append(limit)
        rows = c.execute(q, args).fetchall()
        c.close()
        return [{"ts": r[0], "kind": r[1], "msg": r[2]} for r in rows]
    except Exception:
        return []

def provider_probe():
    """Cek nyata ke combo provider: POST /v1/chat/completions.

    Health endpoint router cuma bilang proses hidup — upstream bisa tetap mati
    (403 FreeTier, 410 deprecated, 429 rate-limit). Cuma request beneran yang
    menangkap itu. 2 kegagalan berturut -> 'off' (dengan 1 success buat reset).
    """
    global _prov_state
    try:
        _prov_state
    except NameError:
        _prov_state = {}
    import sqlite3 as _sq
    out = {}
    targets = (("nine", 20128, "/root/.9router/db/data.sqlite"),
               ("modif", 20129, "/root/9router-modif/data/db/data.sqlite"))
    for pre, port, db in targets:
        key = None
        try:
            con = _sq.connect(db)
            row = con.execute("SELECT key FROM apiKeys WHERE isActive=1 ORDER BY createdAt LIMIT 1").fetchone()
            key = row[0] if row else None
            con.close()
        except Exception:
            key = None
        if not key:
            out[pre + "_probe"] = {"status": "off", "detail": "tidak ada api key"}
            continue
        st = _prov_state.setdefault(pre, {"fail": 0, "detail": "", "model": "", "status": "unknown"})
        # cooldown: jangan probe tiap 5 detik, 5 menit cukup
        if time.time() - st.get("last", 0) < 300:
            out[pre + "_probe"] = {"status": st["status"], "detail": st["detail"], "model": st["model"]}
            continue
        st["last"] = time.time()
        # ponytail: model fregateway, bukan opencode — probe 5-menit jangan bakar kuota OpenCode (485rb token/hari)
        body = json.dumps({"model": "fregateway", "messages": [{"role": "user", "content": "ping"}],
                           "max_tokens": 16}).encode()
        try:
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/v1/chat/completions", data=body,
                headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=45) as r:
                d = json.loads(r.read().decode())
            if d.get("choices"):
                st.update(fail=0, status="on", detail="", model=d.get("model") or "")
            else:
                st["fail"] += 1
                st.update(detail=json.dumps(d.get("error", {}))[:120])
                if st["fail"] >= 2:
                    st["status"] = "off"
        except urllib.error.HTTPError as e:
            st["fail"] += 1
            try:
                det = e.read().decode()[:150]
            except Exception:
                det = str(e)
            st.update(detail=f"HTTP{e.code} {det}"[:150])
            if st["fail"] >= 2:
                st["status"] = "off"
        except Exception as e:
            st["fail"] += 1
            st.update(detail=str(e)[:150])
            if st["fail"] >= 2:
                st["status"] = "off"
        out[pre + "_probe"] = {"status": st["status"], "detail": st["detail"], "model": st["model"]}
    return out


def log_event(kind, msg):
    try:
        c = sqlite3.connect(DB)
        c.execute("INSERT INTO events VALUES(?,?,?)", (int(time.time()), kind, msg[:300]))
        c.execute("DELETE FROM events WHERE ts < ?", (int(time.time()) - HISTORY_KEEP - 600,))
        c.commit(); c.close()
    except Exception:
        pass

_prev_svc = {}
_down_ts = {}

def _dur(sec):
    sec = int(sec)
    if sec < 60: return f"{sec}s"
    if sec < 3600: return f"{sec//60}m {sec%60}s"
    return f"{sec//3600}j {(sec%3600)//60}m"

def watch_services(s):
    """Deteksi perubahan layanan on<->off, catat ke events."""
    global _prev_svc
    try:
        sv = s.get("services", {})
        # opencode itu CLI opsional, bukan service: tampil di dashboard saja,
        # jangan tulis event on/off (probe versi 5-menitan memicu false alarm).
        cur = {k: sv.get(k) for k in ("nine_router", "nine_modif", "hermes")}
        # pantauan publik 9router (dari net_info, bukan services)
        ni = s.get("net_info", {}) or {}
        if ni.get("nine_public"):
            cur["nine_public"] = ni.get("nine_public_status", "off")
        if ni.get("modif_public"):
            cur["modif_public"] = ni.get("modif_public_status", "off")
        if ni.get("llm_public"):
            cur["llm_public"] = ni.get("llm_public_status", "off")
        # provider nyata (probe chat, bukan health endpoint)
        pr = s.get("provider", {}) or {}
        for k, lab in (("nine_probe", "provider 9router"), ("modif_probe", "provider 9router-modif")):
            st = (pr.get(k) or {}).get("status")
            if st:
                cur[k] = st
        if _prev_svc:
            for k, v in cur.items():
                pv = _prev_svc.get(k)
                if pv and pv != v:
                    label = {"nine_router": "9router", "nine_modif": "9router-modif", "llm": "local llm", "hermes": "hermes", "opencode": "opencode", "nine_public": "9router publik", "modif_public": "9router-modif publik", "llm_public": "local llm publik", "nine_probe": "provider 9router", "modif_probe": "provider 9router-modif"}.get(k, k)
                    if v == "off":
                        log_event("svc", f"{label} mati")
                        _down_ts[k] = time.time()
                    elif v == "on":
                        dt = _down_ts.pop(k, None)
                        dur = f" ({_dur(time.time() - dt)})" if dt else ""
                        log_event("svc", f"{label} hidup lagi{dur}")
        _prev_svc = cur
        # baterai full 80% (sekali per sesi naik ke 80)
        b = (s.get("battery", {}) or {}).get("pct")
        if b is not None:
            was = getattr(watch_services, "_batt_full", False)
            if b >= 80 and not was:
                log_event("batt", "baterai penuh (limit 80%)")
                watch_services._batt_full = True
            elif b is not None and b < 75:
                watch_services._batt_full = False
    except Exception:
        pass

WD_LOG = "/data/data/com.termux/files/home/watchdog.log"

def watch_events(s):
    """Event pelengkap: RAM/swap, disk, WiFi, reboot HP, aksi watchdog.

    Deteksi perubahan langka (crossing threshold), bukan sampling — events
    jadi riwayat insiden yang lengkap tanpa spam baris sehat.
    """
    try:
        # --- RAM & swap ---
        avail = s.get("mem_avail_mb", 0)
        crit = getattr(watch_events, "_crit", False)
        if avail and not crit and avail < 300:
            log_event("mem", f"RAM kritis (avail {int(avail)}MB)")
            watch_events._crit = True
        elif crit and avail > 600:
            log_event("mem", f"RAM pulih (avail {int(avail)}MB)")
            watch_events._crit = False
        st = s.get("swap_total_mb", 0)
        lt = getattr(watch_events, "_swap_tot", None)
        if lt is not None and st and st != lt:
            log_event("mem", f"swap total {int(lt)} -> {int(st)} MB")
        watch_events._swap_tot = st
        sw_pct = round(s.get("swap_used_mb", 0) / st * 100) if st else 0
        hi = getattr(watch_events, "_sw_hi", False)
        if not hi and sw_pct >= 85:
            log_event("mem", f"swap hampir penuh ({sw_pct}%)")
            watch_events._sw_hi = True
        elif hi and sw_pct < 70:
            log_event("mem", f"swap lega lagi ({sw_pct}%)")
            watch_events._sw_hi = False

        # --- disk ---
        d = s.get("disk_pct", 0)
        dhi = getattr(watch_events, "_dhi", False)
        if d and not dhi and d >= 85:
            log_event("disk", f"disk hampir penuh ({d}%)")
            watch_events._dhi = True
        elif dhi and d < 80:
            log_event("disk", f"disk lega lagi ({d}%)")
            watch_events._dhi = False

        # --- reboot HP (uptime mundur) ---
        try:
            up = float(Path("/proc/uptime").read_text().split()[0])
            prev = getattr(watch_events, "_up", None)
            if prev is not None and up < prev - 5:
                log_event("sys", f"HP reboot (uptime sebelumnya {int(prev)}dtk)")
            watch_events._up = up
        except Exception:
            pass

        # --- WiFi wlan0 ---
        try:
            w = Path("/sys/class/net/wlan0/operstate").read_text().strip()
            if w in ("up", "down"):
                pw = getattr(watch_events, "_wifi", None)
                if pw is not None and pw != w:
                    log_event("net", "WiFi putus (wlan0 down)" if w == "down" else "WiFi nyambung lagi")
                watch_events._wifi = w
        except Exception:
            pass

        # --- mirror aksi watchdog dari watchdog.log ---
        try:
            sz = os.path.getsize(WD_LOG)
            off = getattr(watch_events, "_wd_off", None)
            if off is None:
                off = sz          # mulai dari EOF: jangan flood riwayat lama
                watch_events._wd_off = sz
            elif sz < off:
                off = 0           # file dipotong: baca dari awal
            if sz > off:
                with open(WD_LOG, "rb") as f:
                    f.seek(off)
                    chunk = f.read()
                watch_events._wd_off = sz
                for line in chunk.decode("utf-8", "replace").splitlines():
                    if re.search(r"MATI|GAGAL|MACET|restart OK|basi|putus|respawn", line):
                        msg = re.sub(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} ", "", line).strip()
                        log_event("wd", msg[:200])
        except Exception:
            pass
    except Exception:
        pass

def sb_cfg():
    """Baca kredensial Supabase dari /root/statmon/.supabase.env (jangan commit!)."""
    cfg = {}
    try:
        for line in (BASE / ".supabase.env").read_text().splitlines():
            line = line.strip()
            if line and "=" in line and not line.startswith("#"):
                k, v = line.split("=", 1)
                cfg[k.strip()] = v.strip().strip("'\"")
    except Exception:
        pass
    url = cfg.get("SUPABASE_URL", "")
    key = cfg.get("SUPABASE_KEY", "")
    if url and key:
        return {"url": url.rstrip("/"), "key": key}
    return None


def sb_push(table, rows):
    """Mirror 1 batch ke Supabase PostgREST. Gagal = skip diam (SQLite tetap sumber utama)."""
    if not rows:
        return False
    cfg = sb_cfg()
    if not cfg:
        return False
    try:
        import urllib.request
        req = urllib.request.Request(
            cfg["url"] + "/rest/v1/" + table,
            data=json.dumps(rows).encode(),
            headers={"apikey": cfg["key"], "Authorization": "Bearer " + cfg["key"],
                     "Content-Type": "application/json", "Prefer": "resolution=merge-duplicates"},
            method="POST")
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status in (200, 201, 204)
    except Exception:
        return False


def sb_cleanup(days=7):
    """Auto-delete data Supabase > N hari. Dipanggil collector tiap jam."""
    cfg = sb_cfg()
    if not cfg:
        return
    try:
        import urllib.request
        cutoff = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - days * 86400))
        for table in ("statmon_points", "statmon_events"):
            req = urllib.request.Request(
                cfg["url"] + f"/rest/v1/{table}?ts=lt.{cutoff}",
                headers={"apikey": cfg["key"], "Authorization": "Bearer " + cfg["key"]},
                method="DELETE")
            try:
                urllib.request.urlopen(req, timeout=10).close()
            except Exception:
                pass
    except Exception:
        pass


_sb_last_cleanup = 0


def sb_mirror(s):
    """Mirror snapshot per-menit ke Supabase (points + events penting). Non-blocking best-effort."""
    global _sb_last_cleanup
    if not sb_cfg():
        return
    try:
        b = s.get("battery", {}) or {}
        pt = {"ts": s["ts"], "cpu": s.get("cpu_pct"), "mem_used": s.get("mem_used_mb"),
              "mem_total": s.get("mem_total_mb"), "swap_used": s.get("swap_used_mb"),
              "disk_pct": s.get("disk_pct"), "rx": s.get("rx_bytes"), "tx": s.get("tx_bytes"),
              "batt": b.get("pct"), "batt_temp": b.get("temp_c")}
        threading.Thread(target=sb_push, args=("statmon_points", [pt]), daemon=True).start()
        now = time.time()
        if now - _sb_last_cleanup > 3600:
            _sb_last_cleanup = now
            threading.Thread(target=sb_cleanup, args=(7,), daemon=True).start()
    except Exception:
        pass


def collector():
    db_init()
    log_event("sys", "statmon mulai (v3-auth)")
    while True:
        try:
            read_cpu_pct()  # prime delta
            time.sleep(1)
            s = snapshot()
            db_insert(s)
            watch_services(s)
            watch_events(s)
            sb_mirror(s)  # best-effort, skip bila .supabase.env belum ada
            if time.time() - _last_auth_prune > 3600:  # sesi kedaluwarsa + log tua
                _auth_prune()
        except Exception:
            pass
        time.sleep(COLLECT_EVERY - 1)

def _safe_kill_service(port=None, patterns=None):
    if port:
        try:
            out = subprocess.run(f"ss -ltnp 2>/dev/null | grep ':{port}\\b'", shell=True, capture_output=True, text=True, timeout=3).stdout
            for pid_str in re.findall(r"pid=(\d+)", out):
                pid = int(pid_str)
                if pid > 1:
                    subprocess.run(f"kill -9 {pid} 2>/dev/null", shell=True)
        except Exception:
            pass
    if patterns:
        for pat in patterns:
            subprocess.run(f"pkill -9 -f '{pat}' 2>/dev/null", shell=True)

def _handle_service_action(d):
    svc = str(d.get("service") or "").strip()
    action = str(d.get("action") or "").strip().lower()
    
    svc_config = {
        "9router": {
            "port": 20128,
            "patterns": ["node /usr/local/bin/9router", "next-server.*16\\.4\\.2"],
            "start": "nohup bash /root/start-9router.sh >/root/Temp/start-9router-action.log 2>&1 &"
        },
        "9router-modif": {
            "port": 20129,
            "patterns": ["custom-server.js.*20129", "next-server.*16\\.4\\.1"],
            "start": "nohup bash /root/start-9router-modif.sh >/root/Temp/start-9router-modif-action.log 2>&1 &"
        },
        "local-llm": {
            "port": 8088,
            "patterns": ["[l]lama-server"],
            "start": "nohup bash /root/start-llama-server.sh >/root/Temp/start-llama-server-action.log 2>&1 &"
        },
        "hermes-agent": {
            "port": 9119,
            "patterns": ["[h]ermes gateway [r]un"],
            "start": "nohup bash /root/start-hermes-gateway.sh >/root/Temp/start-hermes-gateway-action.log 2>&1 &"
        },
        "telegram-bot": {
            "port": None,
            "patterns": ["[t]elegram-bot.*main\\.py"],
            "start": "nohup bash /root/start-telegram-bot.sh >/root/Temp/start-telegram-bot-action.log 2>&1 &"
        },
        "mini-ide": {
            "port": 8788,
            "patterns": ["[i]de/app\\.py"],
            "start": "nohup bash /root/start-ide.sh >/root/Temp/start-ide-action.log 2>&1 &"
        }
    }
    
    cfg = svc_config.get(svc)
    if not cfg:
        return {"ok": False, "error": f"Layanan '{svc}' tidak dikenal"}

    try:
        if action in ("stop", "kill"):
            _safe_kill_service(cfg.get("port"), cfg.get("patterns"))
            with _cache_lock:
                for k in [k for k in list(_cache.keys()) if any(x in k for x in ("_svc_status", "snapshot", "services", "health"))]:
                    _cache.pop(k, None)
            return {"ok": True, "service": svc, "action": action, "msg": f"{svc} dimatikan paksa"}
        elif action == "start":
            subprocess.Popen(cfg["start"], shell=True, start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            time.sleep(1)
            with _cache_lock:
                for k in [k for k in list(_cache.keys()) if any(x in k for x in ("_svc_status", "snapshot", "services", "health"))]:
                    _cache.pop(k, None)
            return {"ok": True, "service": svc, "action": action, "msg": f"{svc} sedang dinyalakan"}
        elif action == "restart":
            _safe_kill_service(cfg.get("port"), cfg.get("patterns"))
            time.sleep(1.5)
            subprocess.Popen(cfg["start"], shell=True, start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            time.sleep(1)
            with _cache_lock:
                for k in [k for k in list(_cache.keys()) if any(x in k for x in ("_svc_status", "snapshot", "services", "health"))]:
                    _cache.pop(k, None)
            return {"ok": True, "service": svc, "action": action, "msg": f"{svc} berhasil direstart"}
    except Exception as e:
        return {"ok": False, "error": str(e)}
        
    return {"ok": False, "error": f"Aksi '{action}' tidak valid"}

def _handle_tunnel_action(d):
    tun = str(d.get("tunnel") or "").strip().lower()
    action = str(d.get("action") or "").strip().lower()
    
    tunnel_map = {
        "9router-modif": {
            "kill": "pkill -9 -f '[c]loudflared.*20129' 2>/dev/null || true; rm -f /root/.9router-modif/tunnel/state.json",
            "start": "/root/start-9router-modif-tunnel.sh",
            "name": "9router-modif"
        },
        "modif": {
            "kill": "pkill -9 -f '[c]loudflared.*20129' 2>/dev/null || true; rm -f /root/.9router-modif/tunnel/state.json",
            "start": "/root/start-9router-modif-tunnel.sh",
            "name": "9router-modif"
        },
        "local-llm": {
            "kill": "pkill -9 -f '[c]loudflared.*8088' 2>/dev/null || true; rm -f /root/.llama_tunnel/state.json",
            "start": "/root/start-llama-tunnel.sh",
            "name": "Local LLM"
        },
        "llm": {
            "kill": "pkill -9 -f '[c]loudflared.*8088' 2>/dev/null || true; rm -f /root/.llama_tunnel/state.json",
            "start": "/root/start-llama-tunnel.sh",
            "name": "Local LLM"
        },
        "9router": {
            "kill": "pkill -9 -f '[c]loudflared.*20128' 2>/dev/null || true; rm -f /root/.9router/tunnel/state.json",
            "start": "/root/start-9router-tunnel.sh",
            "name": "9router"
        },
        "nine": {
            "kill": "pkill -9 -f '[c]loudflared.*20128' 2>/dev/null || true; rm -f /root/.9router/tunnel/state.json",
            "start": "/root/start-9router-tunnel.sh",
            "name": "9router"
        }
    }
    
    cfg = tunnel_map.get(tun)
    if not cfg:
        return {"ok": False, "error": f"Tunnel '{tun}' tidak dikenal"}

    try:
        if action in ("stop", "kill"):
            subprocess.run(cfg["kill"], shell=True)
            with _cache_lock:
                for k in [k for k in list(_cache.keys()) if any(x in k for x in ("_tunnel_info", "snapshot", "net_info", "health"))]:
                    _cache.pop(k, None)
            return {"ok": True, "tunnel": tun, "action": action, "msg": f"Tunnel {cfg['name']} dimatikan"}
        elif action in ("start", "restart"):
            subprocess.run(cfg["kill"], shell=True)
            time.sleep(0.5)
            subprocess.Popen(["bash", cfg["start"]], start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            with _cache_lock:
                for k in [k for k in list(_cache.keys()) if any(x in k for x in ("_tunnel_info", "snapshot", "net_info", "health"))]:
                    _cache.pop(k, None)
            return {"ok": True, "tunnel": tun, "action": action, "msg": f"Quick tunnel {cfg['name']} sedang dibuat..."}
    except Exception as e:
        return {"ok": False, "error": str(e)}

    return {"ok": False, "error": f"Aksi '{action}' tidak valid"}

class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass
    def _handle_login(self):
        """POST /api/login {username,password} -> Set-Cookie + 1 baris auth_log."""
        ip = self._client_ip()
        ua = self.headers.get("User-Agent") or "-"
        dev = _device_from_ua(ua)
        cfg = _auth_cfg()
        try:
            ln = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(ln).decode() if ln else "{}"
            d = json.loads(body or "{}")
        except Exception:
            d = {}
        user = str(d.get("username") or "").strip()
        pw = str(d.get("password") or "")
        if not user or not pw:
            self._send(json.dumps({"ok": False, "error": "username dan password wajib"}), code=400)
            return
        if not hmac.compare_digest(user, cfg.get("username") or AUTH_USERNAME):
            _log_login(time.time(), user, ip, ua, dev, False, "username tidak cocok", "")
            time.sleep(0.5)  # ganti biaya scrypt saat username salah
            self._send(json.dumps({"ok": False, "error": "username atau password salah"}), code=401)
            return
        if _recent_fail_count(ip) >= FAIL_MAX:
            _log_login(time.time(), user, ip, ua, dev, False, "terlalu banyak percobaan gagal", "")
            self._send(json.dumps({"ok": False, "error": "terlalu banyak percobaan gagal — tunggu 10 menit"}), code=429)
            return
        if not _verify_password(pw, cfg.get("password_hash") or ""):
            _log_login(time.time(), user, ip, ua, dev, False, "password salah", "")
            self._send(json.dumps({"ok": False, "error": "username atau password salah"}), code=401)
            return
        tok = _session_create(user, ua, ip)
        if not tok:
            _log_login(time.time(), user, ip, ua, dev, False, "gagal buat sesi", "")
            self._send(json.dumps({"ok": False, "error": "gagal membuat sesi"}), code=500)
            return
        try:
            ttl = int(cfg.get("session_ttl") or SESSION_TTL)
        except Exception:
            ttl = SESSION_TTL
        val = _issue_cookie(tok)
        secure = HTTPS_ON.get("on")
        # __Host- prefix menuntut Secure + Domain bebas + Path=/; tanpa HTTPS
        # (Tailscale polos) browser membuangnya -> kirim juga nama polos.
        cookies = []
        for cn in (AUTH_COOKIE, AUTH_COOKIE_PLAIN):
            cookies.append(("Set-Cookie",
                            f"{cn}={val}; Path=/; HttpOnly; SameSite=Lax; Max-Age={ttl}"
                            + ("; Secure" if secure else "")))
        _log_login(time.time(), user, ip, ua, dev, True, "login berhasil", tok)
        self._send(json.dumps({"ok": True, "redirect": "/"}), extra=cookies)
    def _send(self, body, ctype="application/json", code=200, extra=None):
        b = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        if extra:
            for k, v in (extra.items() if isinstance(extra, dict) else extra):
                self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(b)
        except Exception:
            pass
    def _client_ip(self):
        for h in ("X-Forwarded-For", "X-Real-IP"):
            try:
                v = (self.headers.get(h) or "").split(",")[0].strip()
                if v:
                    return v
            except Exception:
                pass
        try:
            return self.client_address[0] or "-"
        except Exception:
            return "-"

    def _accept_json(self):
        acc = (self.headers.get("Accept") or "").lower()
        return ("application/json" in acc
                or "text/json" in acc
                or "text/html" not in acc)

    def _auth_gate_browser(self):
        """Middleware auth di AWAL do_GET/do_POST.

        None = putuskan (401/302 sudah dikirim). True = lanjut route.
        Kebijakan: /login + /api/login + /api/health + /vendor/* TERBUKA;
        sisa butuh sesi cookie Hunter valid. HTML -> 302 /login,
        fetch JSON -> 401 {ok:false,needs_login:true,...}.
        """
        p = urllib.parse.urlparse(self.path or "/").path
        PUBLIC = ("/login", "/api/login", "/api/health")
        p = p.rstrip("/") if p not in ("/", "") else p.rstrip("/")
        if p in PUBLIC or p.startswith("/vendor/"):
            return True
        a = _auth_of(self.headers)
        if a:
            return True
        if self._accept_json():
            self._send(json.dumps({"ok": False, "needs_login": True,
                                   "error": "unauthorized", "redirect": "/login"}), code=401)
            return None
        self.send_response(302)
        self.send_header("Location", "/login")
        self.send_header("Content-Length", "0")
        self.end_headers()
        return None

    def _handle_logout(self, d):
        """Cabut sesi: body {token} (revoke admin) atau cookie sendiri.

        self-logout: tanpa body -> pakai cookie sendiri (tak perlu auth header,
        cookie-nya sendiri adalah bukti). Admin revoke: body berisi token lain
        -> WAJIB punya sesi valid (caller terautentikasi), cegah anonim cabut sesi orang.
        """
        raw = _parse_cookie(self.headers)
        body_tok = (d.get("token") or "").strip() if isinstance(d, dict) else ""
        if body_tok:
            caller = _auth_of(self.headers)
            if not caller:
                self._send(json.dumps({"ok": False, "needs_login": True,
                                       "error": "unauthorized", "redirect": "/login"}), code=401)
                return
            tok = body_tok
            deleted = _session_delete(tok)
            a = self.headers.get("User-Agent") or "-"
            _log_login(int(time.time()), caller.get("user") or AUTH_USERNAME,
                       self._client_ip(), a, _device_from_ua(a), True, f"revoke {tok[:8]}", tok)
            self._send(json.dumps({"ok": True, "deleted": deleted}))
            return
        # self-logout: token dari cookie sendiri
        if not raw:
            self._send(json.dumps({"ok": False, "needs_login": True,
                                   "error": "unauthorized", "redirect": "/login"}), code=401)
            return
        tok = raw.partition(".")[0]
        if not tok:
            self._send(json.dumps({"ok": False, "needs_login": True,
                                   "error": "unauthorized", "redirect": "/login"}), code=401)
            return
        deleted = _session_delete(tok)
        a = self.headers.get("User-Agent") or "-"
        _log_login(int(time.time()), AUTH_USERNAME, self._client_ip(), a, _device_from_ua(a),
                   True, "logout", tok)
        extra = [(f"Set-Cookie", f"{cn}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
                 for cn in (AUTH_COOKIE, AUTH_COOKIE_PLAIN)]
        self._send(json.dumps({"ok": True, "deleted": deleted}), extra=extra)

    def do_GET(self):
        return self._route_auth("GET")
    def do_POST(self):
        return self._route_auth("POST")
    def do_DELETE(self):
        """DELETE /api/auth-log -> hapus semua log login (admin, butuh sesi)."""
        p = urllib.parse.urlparse(self.path or "/").path.rstrip("/") or "/"
        if p in ("/api/auth-log", "/api/auth-log/clear"):
            if not _auth_of(self.headers):
                self._send(json.dumps({"ok": False, "needs_login": True,
                                       "error": "unauthorized", "redirect": "/login"}), code=401)
                return
            self._send(json.dumps({"ok": True, "deleted": _auth_log_clear()}))
            return
        self._send(json.dumps({"error": "not found"}), code=404)

    def _route_auth(self, method):
        if method == "GET":
            return self._do_GET_v3()
        return self._do_POST_v3()

    def _do_GET_v3(self):
        if self.path == "/login" or self.path.startswith("/login?"):
            try:
                body = (BASE / "login.html").read_bytes()
            except Exception:
                body = b"<h1>login.html belum ada</h1>"
            self._send(body, "text/html; charset=utf-8")
            return
        g = self._auth_gate_browser()
        if g is None:
            return
        if self.path == "/" or self.path.startswith("/?"):
            self._send((BASE / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif self.path.startswith("/vendor/"):
            fp = (BASE / self.path.lstrip("/")).resolve()
            if BASE not in fp.parents or not fp.is_file():
                self._send(json.dumps({"error": "not found"}), code=404)
                return
            ctype = "application/octet-stream"
            if fp.suffix == ".js":
                ctype = "application/javascript"
            elif fp.suffix == ".css":
                ctype = "text/css"
            self._send(fp.read_bytes(), ctype)
        elif self.path == "/api/stats":
            self._send(json.dumps(snapshot()))
        elif self.path.startswith("/api/history"):
            m = re.search(r"hours=(\d+)", self.path)
            h = min(int(m.group(1)) if m else 24, HISTORY_MAX_HOURS)
            cmp = "compare=1" in self.path or "compare=true" in self.path
            self._send(json.dumps(db_history(h, compare=cmp)))
        elif self.path.startswith("/api/events"):
            m = re.search(r"hours=(\d+)", self.path)
            h = min(int(m.group(1)) if m else 24, HISTORY_MAX_HOURS)
            mk = re.search(r"kind=([a-z_]+)", self.path)
            ml = re.search(r"limit=(\d+)", self.path)
            lim = min(int(ml.group(1)) if ml else 50, 1000)
            self._send(json.dumps({"events": db_events(h, limit=lim,
                kind=mk.group(1) if mk else None)}))
        elif self.path == "/api/supabase-status":
            cfg = sb_cfg()
            self._send(json.dumps({"configured": bool(cfg),
                "url": (cfg["url"][:40] + "…") if cfg else None}))
        elif self.path.startswith("/api/battery"):
            m = re.search(r"hours=(\d+)", self.path)
            h = min(int(m.group(1)) if m else 168, HISTORY_MAX_HOURS)
            self._send(json.dumps(batt_full_analysis(h)))
        elif self.path == "/baterai" or self.path.startswith("/baterai?") or self.path == "/battery":
            self._send((BASE / "baterai.html").read_bytes(), "text/html; charset=utf-8")
        elif self.path == "/api/health":
            self._send(json.dumps({"ok": True}))
        elif self.path == "/api/me":
            a = _auth_of(self.headers)
            if a:
                self._send(json.dumps({"ok": True, "username": a["user"]}))
            else:
                self._send(json.dumps({"ok": False, "needs_login": True,
                                       "error": "unauthorized", "redirect": "/login"}), code=401)
        elif self.path.startswith("/api/auth-log"):
            try:
                m = re.search(r"hours=(\d+)", self.path)
                h = min(int(m.group(1)) if m else 720, HISTORY_MAX_HOURS)
            except Exception:
                h = 720
            self._send(json.dumps({"events": _auth_events(h),
                                   "sessions": _sessions_active()}))
        elif self.path == "/api/gov":
            self._send(json.dumps({
                "token": get_gov_token(),
                "presets": {k: {"label": v["label"], "desc": v["desc"], "gov": v["gov"]} for k, v in GOV_PRESETS.items()}
            }))
        else:
            self._send(json.dumps({"error": "not found"}), code=404)
    def _do_POST_v3(self):
        if self.path == "/api/login":
            self._handle_login()
            return
        if self.path == "/api/logout":
            try:
                ln = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(ln).decode() if ln else "{}"
                d = json.loads(body or "{}")
            except Exception:
                d = {}
            self._handle_logout(d)
            return
        if self.path == "/api/auth-log/clear" or self.path.startswith("/api/auth-log/clear?"):
            # POST /api/auth-log/clear  (dan DELETE /api/auth-log lewat do_DELETE).
            if not _auth_of(self.headers):
                try:
                    ln = int(self.headers.get("Content-Length") or 0)
                    if ln:
                        self.rfile.read(ln)
                except Exception:
                    pass
                self._send(json.dumps({"ok": False, "needs_login": True,
                                       "error": "unauthorized", "redirect": "/login"}), code=401)
                return
            try:
                ln = int(self.headers.get("Content-Length") or 0)
                if ln:
                    self.rfile.read(ln)
            except Exception:
                pass
            n = _auth_log_clear()
            self._send(json.dumps({"ok": True, "deleted": n}))
            return
        g = self._auth_gate_browser()
        if g is None:
            return
        if self.path == "/api/gov":
            try:
                ln = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(ln).decode() if ln else "{}"
                d = json.loads(body or "{}")
            except Exception:
                self._send(json.dumps({"ok": False, "error": "body rusak"}), code=400)
                return
            tok = (d.get("token") or "")
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            if not tok:
                tok = self.headers.get("X-Auth-Token", "") or q.get("token", [""])[0]
            auth_user = _auth_of(self.headers)
            has_valid_tok = bool(tok and hmac.compare_digest(tok, get_gov_token()))
            if not auth_user and not has_valid_tok:
                self._send(json.dumps({"ok": False, "error": "token salah"}), code=401)
                return
            r = set_gov_preset((d.get("preset") or "").strip())
            self._send(json.dumps(r), code=200 if r.get("ok") else 500)
            return
        if self.path == "/api/service":
            try:
                ln = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(ln).decode() if ln else "{}"
                d = json.loads(body or "{}")
            except Exception:
                self._send(json.dumps({"ok": False, "error": "body rusak"}), code=400)
                return
            r = _handle_service_action(d)
            self._send(json.dumps(r), code=200 if r.get("ok") else 500)
            return
        if self.path == "/api/tunnel":
            try:
                ln = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(ln).decode() if ln else "{}"
                d = json.loads(body or "{}")
            except Exception:
                self._send(json.dumps({"ok": False, "error": "body rusak"}), code=400)
                return
            r = _handle_tunnel_action(d)
            self._send(json.dumps(r), code=200 if r.get("ok") else 500)
            return
        self._send(json.dumps({"error": "not found"}), code=404)

if __name__ == "__main__":
    db_init()
    threading.Thread(target=collector, daemon=True).start()

    # === WARMER: pre- isi TTL-cache sumber lambat (battery termux 2.8-6s, svc 3s,
    # tunnel 2.4s) di background. Tanpa ini, poll HP per-5s nanggung sendiri
    # biaya cold-miss (ukur 29/10: snapshot cold 9.1s, kedua 4.9s) — dengan
    # warmer, /api/stats dilayani instan dari cache ter-priming.
    def _warm_slow_sources():
        """Warm TTL-cache sumber lambat. Satu per thread supaya 1 sumber lambat
        (opencode 8.6s) tidak menahan sumber lain."""
        sourced = [svc_status, tailscale_info, tunnel_info, read_battery,
                   watchdog_status, host_root_info, device_info, versions_info,
                   runtime_info, disk_detail, provider_probe]

        def loop(fn):
            while True:
                try:
                    fn()
                except Exception:
                    pass
                time.sleep(20)

        for fn in sourced:
            threading.Thread(target=loop, args=(fn,), daemon=True).start()
        # warm/opencode sekali di awal (TTL 10 menit)
        threading.Thread(target=_opencode_version, daemon=True).start()
        while True:
            time.sleep(3600)
    threading.Thread(target=_warm_slow_sources, daemon=True).start()

    # prime cpu delta so first /api/stats is real
    read_cpu_pct(); time.sleep(1); read_cpu_pct()
    # sampler CPU: request path tak lagi fork `ps`
    _cpu_latest["v"] = read_cpu_pct(); _cpu_latest["t"] = int(time.time())
    threading.Thread(target=_cpu_sampler, daemon=True).start()
    HTTPS_ON["on"] = _https_on()
    cfg = _auth_cfg()  # generate .statmon-auth.json SEKALI bila belum ada
    ThreadingHTTPServer.allow_reuse_address = True
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), H)
    print(f"statmon v3 on 0.0.0.0:{PORT} auth-file={AUTH_FILE}", flush=True)
    srv.serve_forever()
