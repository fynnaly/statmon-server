use axum::{
    extract::State,
    http::StatusCode,
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::process::Command;
use tower_http::services::ServeDir;

#[derive(Clone)]
struct Config {
    host: String,
    port: u16,
    db_path: PathBuf,
    frontend_dir: PathBuf,
    apps_root: PathBuf,
    termux_home: PathBuf,
    android_ssh_key: String,
    android_ssh_port: u16,
    android_ssh_target: String,
}

impl Config {
    fn from_env() -> Self {
        let host = env::var("HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
        let port = env::var("PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(8080);
        let db_path = PathBuf::from(
            env::var("RUST_DB_PATH")
                .or_else(|_| env::var("DB_PATH"))
                .unwrap_or_else(|_| "/root/statmon-rust.db".to_string()),
        );
        let frontend_dir = PathBuf::from(
            env::var("FRONTEND_DIR").unwrap_or_else(|_| "./frontend".to_string()),
        );
        let apps_root = PathBuf::from(
            env::var("APPS_ROOT").unwrap_or_else(|_| "/srv/agy-workspaces".to_string()),
        );
        let termux_home = PathBuf::from(
            env::var("TERMUX_HOME")
                .unwrap_or_else(|_| "/data/data/com.termux/files/home".to_string()),
        );
        let android_ssh_key = env::var("ANDROID_SSH_KEY")
            .unwrap_or_else(|_| "/root/.ssh/id_ed25519_termux".to_string());
        let android_ssh_port = env::var("ANDROID_SSH_PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(8022);
        let android_ssh_target = env::var("ANDROID_SSH_TARGET")
            .unwrap_or_else(|_| "u0_a138@127.0.0.1".to_string());

        Self {
            host,
            port,
            db_path,
            frontend_dir,
            apps_root,
            termux_home,
            android_ssh_key,
            android_ssh_port,
            android_ssh_target,
        }
    }
}

#[derive(Clone)]
struct AppState {
    cfg: Config,
    db: Arc<Mutex<Connection>>,
    started_at: Instant,
}

#[derive(Debug, Serialize, PartialEq)]
struct MemStats {
    total_mb: f64,
    available_mb: f64,
    used_mb: f64,
    used_pct: f64,
    swap_total_mb: f64,
    swap_used_mb: f64,
}

#[derive(Debug, Serialize, PartialEq)]
struct NetIface {
    rx_bytes: u64,
    tx_bytes: u64,
}

#[derive(Debug, Serialize, PartialEq)]
struct WifiInfo {
    ssid: Option<String>,
    rssi_dbm: Option<i32>,
    link_speed_mbps: Option<i32>,
    frequency_mhz: Option<i32>,
}

fn init_sqlite(path: &Path) -> rusqlite::Result<Connection> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = fs::create_dir_all(parent);
        }
    }
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         CREATE TABLE IF NOT EXISTS health_pings (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             ts INTEGER NOT NULL DEFAULT (strftime('%s','now')),
             note TEXT NOT NULL
         );",
    )?;
    conn.execute(
        "INSERT INTO health_pings(note) VALUES (?1)",
        ["startup"],
    )?;
    Ok(conn)
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn parse_meminfo(text: &str) -> MemStats {
    let mut map: HashMap<&str, u64> = HashMap::new();
    for line in text.lines() {
        if let Some((k, rest)) = line.split_once(':') {
            if let Some(val_str) = rest.split_whitespace().next() {
                if let Ok(val) = val_str.parse::<u64>() {
                    map.insert(k.trim(), val);
                }
            }
        }
    }
    let total_kb = *map.get("MemTotal").unwrap_or(&0);
    let avail_kb = *map
        .get("MemAvailable")
        .or_else(|| map.get("MemFree"))
        .unwrap_or(&0);
    let used_kb = total_kb.saturating_sub(avail_kb);
    let swap_total_kb = *map.get("SwapTotal").unwrap_or(&0);
    let swap_free_kb = *map.get("SwapFree").unwrap_or(&0);
    let swap_used_kb = swap_total_kb.saturating_sub(swap_free_kb);
    let used_pct = if total_kb > 0 {
        round2((used_kb as f64 / total_kb as f64) * 100.0)
    } else {
        0.0
    };

    MemStats {
        total_mb: round2(total_kb as f64 / 1024.0),
        available_mb: round2(avail_kb as f64 / 1024.0),
        used_mb: round2(used_kb as f64 / 1024.0),
        used_pct,
        swap_total_mb: round2(swap_total_kb as f64 / 1024.0),
        swap_used_mb: round2(swap_used_kb as f64 / 1024.0),
    }
}

fn parse_net_dev(text: &str) -> HashMap<String, NetIface> {
    let mut out = HashMap::new();
    for line in text.lines().skip(2) {
        if let Some((iface, rest)) = line.split_once(':') {
            let cols: Vec<&str> = rest.split_whitespace().collect();
            if cols.len() >= 9 {
                if let (Ok(rx), Ok(tx)) = (cols[0].parse::<u64>(), cols[8].parse::<u64>()) {
                    out.insert(
                        iface.trim().to_string(),
                        NetIface {
                            rx_bytes: rx,
                            tx_bytes: tx,
                        },
                    );
                }
            }
        }
    }
    out
}

/// Parses `mWifiInfo` line while intentionally dropping BSSID and MAC PII.
fn parse_wifi_info(line: &str) -> WifiInfo {
    let extract = |key: &str| -> Option<String> {
        let idx = line.find(key)?;
        let rest = &line[idx + key.len()..];
        let val = rest.split(',').next()?.trim();
        if val.is_empty() {
            None
        } else {
            Some(val.to_string())
        }
    };

    let ssid = extract("SSID:");
    let rssi_dbm = extract("RSSI:").and_then(|s| s.parse::<i32>().ok());
    let link_speed_mbps = extract("Link speed:")
        .and_then(|s| s.trim_end_matches("Mbps").trim().parse::<i32>().ok());
    let frequency_mhz = extract("Frequency:")
        .and_then(|s| s.trim_end_matches("MHz").trim().parse::<i32>().ok());

    WifiInfo {
        ssid,
        rssi_dbm,
        link_speed_mbps,
        frequency_mhz,
    }
}

async fn run_cmd(program: &str, args: &[&str], timeout_secs: u64) -> Result<String, String> {
    let fut = Command::new(program).args(args).output();
    let output = tokio::time::timeout(Duration::from_secs(timeout_secs), fut)
        .await
        .map_err(|_| format!("timeout menjalankan {program}"))?
        .map_err(|e| format!("gagal menjalankan {program}: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("{program} exit code {:?}", output.status.code())
        } else {
            stderr
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

async fn health_handler(State(state): State<AppState>) -> impl IntoResponse {
    let db_count: Result<i64, String> = {
        let guard = state.db.lock().map_err(|e| e.to_string());
        match guard {
            Ok(conn) => conn
                .query_row("SELECT COUNT(*) FROM health_pings", [], |r| r.get(0))
                .map_err(|e| e.to_string()),
            Err(e) => Err(e),
        }
    };

    match db_count {
        Ok(pings) => (
            StatusCode::OK,
            Json(json!({
                "ok": true,
                "runtime": "rust",
                "version": env!("CARGO_PKG_VERSION"),
                "arch": std::env::consts::ARCH,
                "os": std::env::consts::OS,
                "uptime_sec": state.started_at.elapsed().as_secs(),
                "db_ok": true,
                "db_pings": pings,
                "ssh_port": state.cfg.android_ssh_port,
                "apps_root": state.cfg.apps_root,
            })),
        ),
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

async fn system_handler() -> impl IntoResponse {
    let mem = fs::read_to_string("/proc/meminfo")
        .map(|s| parse_meminfo(&s))
        .ok();
    let net = fs::read_to_string("/proc/net/dev")
        .map(|s| parse_net_dev(&s))
        .unwrap_or_default();

    let disk = run_cmd("df", &["-k", "/"], 5).await.ok().and_then(|out| {
        let line = out.lines().nth(1)?;
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 6 {
            return None;
        }
        let total_kb: u64 = cols[1].parse().ok()?;
        let used_kb: u64 = cols[2].parse().ok()?;
        let avail_kb: u64 = cols[3].parse().ok()?;
        Some(json!({
            "fs": cols[0],
            "mount": cols[5],
            "total_mb": round2(total_kb as f64 / 1024.0),
            "used_mb": round2(used_kb as f64 / 1024.0),
            "avail_mb": round2(avail_kb as f64 / 1024.0),
            "used_pct": if total_kb > 0 { round2(used_kb as f64 / total_kb as f64 * 100.0) } else { 0.0 }
        }))
    });

    let top_procs: Vec<Value> = run_cmd("ps", &["-eo", "pid,comm,%cpu,rss", "--sort=-rss"], 5)
        .await
        .ok()
        .map(|out| {
            out.lines()
                .skip(1)
                .take(10)
                .filter_map(|line| {
                    let cols: Vec<&str> = line.split_whitespace().collect();
                    if cols.len() < 4 {
                        return None;
                    }
                    let pid: i32 = cols[0].parse().ok()?;
                    let cpu: f64 = cols[2].parse().ok()?;
                    let rss_kb: u64 = cols[3].parse().ok()?;
                    Some(json!({
                        "pid": pid,
                        "comm": cols[1],
                        "cpu_pct": cpu,
                        "rss_mb": round2(rss_kb as f64 / 1024.0),
                    }))
                })
                .collect()
        })
        .unwrap_or_default();

    Json(json!({
        "runtime": "rust",
        "memory": mem,
        "disk": disk,
        "network": {
            "wlan0": net.get("wlan0"),
            "interfaces": net.keys().collect::<Vec<_>>(),
        },
        "top_processes": top_procs,
    }))
}

async fn android_info_handler(State(state): State<AppState>) -> impl IntoResponse {
    // Single batched SSH + su call per ARSITEKTUR.md recommendation (no BSSID/MAC/PII).
    let remote_script = concat!(
        "su -c '",
        "echo BATT_CAP=$(cat /sys/class/power_supply/battery/capacity 2>/dev/null); ",
        "echo BATT_STATUS=$(cat /sys/class/power_supply/battery/status 2>/dev/null); ",
        "echo BATT_TEMP=$(cat /sys/class/power_supply/battery/temp 2>/dev/null); ",
        "echo BATT_VOLT=$(cat /sys/class/power_supply/battery/voltage_now 2>/dev/null); ",
        "echo AC_ONLINE=$(cat /sys/class/power_supply/ac/online 2>/dev/null); ",
        "echo MAGISK_VER=$(magisk -v 2>/dev/null); ",
        "echo SELINUX=$(getenforce 2>/dev/null); ",
        "echo KERNEL_REAL=$(uname -r 2>/dev/null); ",
        "echo GESTURE_XOS=$(settings get global os_navigationbar_gesture 2>/dev/null); ",
        "echo PKGS_TOTAL=$(pm list packages 2>/dev/null | wc -l); ",
        "echo PKGS_USER=$(pm list packages -3 2>/dev/null | wc -l); ",
        "echo PKGS_DISABLED=$(pm list packages -d 2>/dev/null | wc -l); ",
        "for z in /sys/class/thermal/thermal_zone*; do ",
        "  t=$(cat \"$z/type\" 2>/dev/null); ",
        "  if [ \"$t\" = \"mtktscpu\" ] || [ \"$t\" = \"mtktsbattery\" ]; then ",
        "    echo TEMP_${t}=$(cat \"$z/temp\" 2>/dev/null); ",
        "  fi; ",
        "done; ",
        "echo WIFI_LINE=$(dumpsys wifi 2>/dev/null | grep -m1 mWifiInfo)",
        "'"
    );

    let port_str = state.cfg.android_ssh_port.to_string();
    let args = [
        "-i",
        &state.cfg.android_ssh_key,
        "-p",
        &port_str,
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=5",
        "-o",
        "StrictHostKeyChecking=accept-new",
        &state.cfg.android_ssh_target,
        remote_script,
    ];

    match run_cmd("ssh", &args, 10).await {
        Ok(stdout) => {
            let mut kv: HashMap<String, String> = HashMap::new();
            for line in stdout.lines() {
                if let Some((k, v)) = line.split_once('=') {
                    kv.insert(k.trim().to_string(), v.trim().to_string());
                }
            }

            let batt_temp_c = kv
                .get("BATT_TEMP")
                .and_then(|s| s.parse::<f64>().ok())
                .map(|v| round2(v / 10.0));
            let batt_volt_v = kv
                .get("BATT_VOLT")
                .and_then(|s| s.parse::<f64>().ok())
                .map(|v| round2(v / 1_000_000.0));
            let cpu_temp_c = kv
                .get("TEMP_mtktscpu")
                .and_then(|s| s.parse::<f64>().ok())
                .filter(|&v| v > -100_000.0)
                .map(|v| round2(v / 1000.0));
            let wifi = kv.get("WIFI_LINE").map(|l| parse_wifi_info(l));

            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "battery": {
                        "capacity_pct": kv.get("BATT_CAP").and_then(|s| s.parse::<i32>().ok()),
                        "status": kv.get("BATT_STATUS"),
                        "temp_c": batt_temp_c,
                        "voltage_v": batt_volt_v,
                        "ac_online": kv.get("AC_ONLINE").map(|s| s == "1"),
                    },
                    "thermal": {
                        "cpu_c": cpu_temp_c,
                    },
                    "root": {
                        "magisk": kv.get("MAGISK_VER"),
                        "selinux": kv.get("SELINUX"),
                        "kernel_real": kv.get("KERNEL_REAL"),
                    },
                    "wifi": wifi,
                    "gesture": {
                        "xos_nav_gesture": kv.get("GESTURE_XOS"),
                    },
                    "packages": {
                        "total": kv.get("PKGS_TOTAL").and_then(|s| s.parse::<u32>().ok()),
                        "third_party": kv.get("PKGS_USER").and_then(|s| s.parse::<u32>().ok()),
                        "disabled": kv.get("PKGS_DISABLED").and_then(|s| s.parse::<u32>().ok()),
                    }
                })),
            )
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({
                "ok": false,
                "error": err,
                "hint": "Pastikan ANDROID_SSH_PORT dan ANDROID_SSH_KEY di .env sesuai server."
            })),
        ),
    }
}

async fn termux_ls_handler(State(state): State<AppState>) -> impl IntoResponse {
    // Metadata-only directory listing; secret files are flagged and never read here.
    let secret_names = [".ssh", ".termux_authinfo", ".bash_history"];
    match fs::read_dir(&state.cfg.termux_home) {
        Ok(entries) => {
            let mut items: Vec<Value> = entries
                .filter_map(|e| e.ok())
                .map(|entry| {
                    let name = entry.file_name().to_string_lossy().to_string();
                    let meta = entry.metadata().ok();
                    let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
                    let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
                    let sensitive = secret_names.contains(&name.as_str());
                    json!({
                        "name": name,
                        "kind": if is_dir { "dir" } else { "file" },
                        "size_bytes": size,
                        "sensitive": sensitive,
                    })
                })
                .collect();
            items.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "path": state.cfg.termux_home,
                    "entries": items,
                })),
            )
        }
        Err(err) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": err.to_string() })),
        ),
    }
}

async fn api_index_handler() -> impl IntoResponse {
    Json(json!({
        "service": "statmon-rust",
        "endpoints": [
            "/api/health",
            "/api/system",
            "/api/android/info",
            "/api/termux/ls"
        ]
    }))
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    let cfg = Config::from_env();

    let conn = init_sqlite(&cfg.db_path).expect("gagal menginisialisasi SQLite");
    let state = AppState {
        cfg: cfg.clone(),
        db: Arc::new(Mutex::new(conn)),
        started_at: Instant::now(),
    };

    let mut app = Router::new()
        .route("/api/health", get(health_handler))
        .route("/api/system", get(system_handler))
        .route("/api/android/info", get(android_info_handler))
        .route("/api/termux/ls", get(termux_ls_handler))
        .with_state(state);

    if cfg.frontend_dir.is_dir() {
        app = app.fallback_service(ServeDir::new(&cfg.frontend_dir));
    } else {
        app = app.route("/", get(api_index_handler));
    }

    let addr = format!("{}:{}", cfg.host, cfg.port);
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("gagal bind alamat server");
    println!(
        "statmon-rust listening on http://{} (arch={}, ssh_port={})",
        addr,
        std::env::consts::ARCH,
        cfg.android_ssh_port
    );

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("server error");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_meminfo() {
        let sample = "MemTotal:        3870000 kB\nMemFree:          200000 kB\nMemAvailable:    1600000 kB\nSwapTotal:      10300000 kB\nSwapFree:        9300000 kB\n";
        let stats = parse_meminfo(sample);
        assert_eq!(stats.total_mb, round2(3870000.0 / 1024.0));
        assert_eq!(stats.available_mb, round2(1600000.0 / 1024.0));
        assert_eq!(stats.swap_used_mb, round2(1000000.0 / 1024.0));
        assert!(stats.used_pct > 50.0 && stats.used_pct < 65.0);
    }

    #[test]
    fn test_parse_net_dev() {
        let sample = "Inter-|   Receive\n face |bytes packets\n  lo: 100 1 0 0 0 0 0 0 100 1\n  wlan0: 4096 10 0 0 0 0 0 0 8192 20\n";
        let net = parse_net_dev(sample);
        assert_eq!(
            net.get("wlan0"),
            Some(&NetIface {
                rx_bytes: 4096,
                tx_bytes: 8192
            })
        );
    }

    #[test]
    fn test_parse_wifi_info_drops_bssid_and_mac() {
        let line = "mWifiInfo SSID: ADVAN START-62E11B, BSSID: aa:bb:cc:dd:ee:ff, MAC: 11:22:33:44:55:66, Supplicant state: COMPLETED, RSSI: -13, Link speed: 65Mbps, Frequency: 2437MHz, Net ID: 0";
        let info = parse_wifi_info(line);
        let serialized = serde_json::to_string(&info).unwrap();
        assert_eq!(info.ssid.as_deref(), Some("ADVAN START-62E11B"));
        assert_eq!(info.rssi_dbm, Some(-13));
        assert_eq!(info.link_speed_mbps, Some(65));
        assert_eq!(info.frequency_mhz, Some(2437));
        assert!(!serialized.contains("aa:bb:cc"));
        assert!(!serialized.contains("11:22:33"));
    }

    #[test]
    fn test_sqlite_in_memory() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)", [])
            .unwrap();
        conn.execute("INSERT INTO t (v) VALUES (?1)", ["ok"])
            .unwrap();
        let val: String = conn
            .query_row("SELECT v FROM t LIMIT 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(val, "ok");
    }
}
