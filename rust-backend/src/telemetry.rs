use crate::{
    auth::{AuthUser, Role},
    db::now_unix,
    ssh_bridge::{run_local, run_ssh},
    AppState,
};
use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, fs};

pub fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

#[derive(Debug, Serialize, PartialEq)]
pub struct MemStats {
    pub total_mb: f64,
    pub available_mb: f64,
    pub used_mb: f64,
    pub used_pct: f64,
    pub swap_total_mb: f64,
    pub swap_used_mb: f64,
    pub swap_free_mb: f64,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
pub struct NetIface {
    pub rx_bytes: u64,
    pub tx_bytes: u64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct WifiInfo {
    pub enabled: Option<bool>,
    pub ssid: Option<String>,
    pub rssi_dbm: Option<i32>,
    pub link_speed_mbps: Option<i32>,
    pub frequency_mhz: Option<i32>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct ThermalReading {
    pub zone: String,
    pub sensor_type: String,
    pub temp_c: f64,
}

#[derive(Default)]
pub struct TelemetryCache {
    pub prev_wlan0: Option<(i64, NetIface)>,
    pub ema_cpu: Option<f64>,
    pub disk_breakdown: Option<(i64, Value)>,
}

pub fn parse_meminfo(text: &str) -> MemStats {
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
        swap_free_mb: round2(swap_free_kb as f64 / 1024.0),
    }
}

pub fn parse_net_dev(text: &str) -> HashMap<String, NetIface> {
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

/// Parses `dumpsys wifi` output while intentionally stripping BSSID & MAC address PII.
pub fn parse_wifi_info(dumpsys_text: &str) -> WifiInfo {
    let enabled = dumpsys_text
        .lines()
        .find(|l| l.contains("Wi-Fi is "))
        .map(|l| l.contains("Wi-Fi is enabled"));

    let wifi_line = dumpsys_text
        .lines()
        .find(|l| l.contains("mWifiInfo"))
        .unwrap_or("");

    let extract = |key: &str| -> Option<String> {
        let idx = wifi_line.find(key)?;
        let rest = &wifi_line[idx + key.len()..];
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
        enabled,
        ssid,
        rssi_dbm,
        link_speed_mbps,
        frequency_mhz,
    }
}

/// Parses lines `zone|type|raw_temp`, skipping inactive sensors (`-127000`).
pub fn parse_thermal_zones(text: &str) -> Vec<ThermalReading> {
    let mut out = Vec::new();
    for line in text.lines() {
        let parts: Vec<&str> = line.split('|').collect();
        if parts.len() != 3 {
            continue;
        }
        let zone = parts[0].trim();
        let sensor_type = parts[1].trim();
        let Ok(raw) = parts[2].trim().parse::<i64>() else {
            continue;
        };
        if raw <= -100_000 || sensor_type.is_empty() {
            continue;
        }
        out.push(ThermalReading {
            zone: zone.to_string(),
            sensor_type: sensor_type.to_string(),
            temp_c: round2(raw as f64 / 1000.0),
        });
    }
    out
}

/// Masks email address for non-superadmin or default privacy view (`ab***@gmail.com`).
pub fn mask_email(email: &str) -> String {
    let trimmed = email.trim();
    if let Some((local, domain)) = trimmed.split_once('@') {
        let prefix: String = local.chars().take(2).collect();
        format!("{prefix}***@{domain}")
    } else {
        let prefix: String = trimmed.chars().take(2).collect();
        format!("{prefix}***")
    }
}

pub fn parse_google_accounts(dumpsys_account: &str, unmask: bool) -> (Vec<String>, Vec<String>) {
    let mut google_accounts = Vec::new();
    let mut authenticators = Vec::new();

    for line in dumpsys_account.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("Account {") && trimmed.contains("type=com.google}") {
            if let Some(after_name) = trimmed.strip_prefix("Account {name=") {
                if let Some((email, _)) = after_name.split_once(", type=") {
                    let display = if unmask {
                        email.trim().to_string()
                    } else {
                        mask_email(email)
                    };
                    google_accounts.push(display);
                }
            }
        } else if trimmed.contains("AuthenticatorDescription {type=") {
            if let Some(start) = trimmed.find("AuthenticatorDescription {type=") {
                let rest = &trimmed[start + "AuthenticatorDescription {type=".len()..];
                if let Some((auth_type, _)) = rest.split_once('}') {
                    if !authenticators.contains(&auth_type.to_string()) {
                        authenticators.push(auth_type.to_string());
                    }
                }
            }
        }
    }

    (google_accounts, authenticators)
}

fn parse_kv_lines(stdout: &str) -> HashMap<String, String> {
    let mut kv = HashMap::new();
    for line in stdout.lines() {
        if let Some((k, v)) = line.split_once('=') {
            kv.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    kv
}

fn read_os_pretty_name() -> Option<String> {
    let text = fs::read_to_string("/etc/os-release").ok()?;
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("PRETTY_NAME=") {
            return Some(rest.trim_matches('"').to_string());
        }
    }
    None
}

fn read_cpu_model() -> Option<String> {
    let text = fs::read_to_string("/proc/cpuinfo").ok()?;
    for line in text.lines() {
        if line.starts_with("Hardware") || line.starts_with("model name") {
            if let Some((_, val)) = line.split_once(':') {
                return Some(val.trim().to_string());
            }
        }
    }
    None
}

fn read_khz_as_mhz(path: &str) -> Option<f64> {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| s.trim().parse::<f64>().ok())
        .map(|khz| round2(khz / 1000.0))
}

pub async fn health_handler(State(state): State<AppState>) -> impl IntoResponse {
    let users_count = state
        .db
        .lock()
        .ok()
        .and_then(|c| crate::auth::count_users(&c).ok())
        .unwrap_or(-1);

    Json(json!({
        "ok": users_count >= 0,
        "service": "statmon-rust",
        "version": env!("CARGO_PKG_VERSION"),
        "arch": std::env::consts::ARCH,
        "os": std::env::consts::OS,
        "uptime_sec": state.started_at.elapsed().as_secs(),
        "setup_required": users_count == 0,
        "ssh_port": state.cfg.android_ssh_port,
        "apps_root": state.cfg.apps_root,
    }))
}

pub async fn system_handler(
    State(state): State<AppState>,
    _user: AuthUser,
) -> impl IntoResponse {
    let mem = fs::read_to_string("/proc/meminfo")
        .map(|s| parse_meminfo(&s))
        .ok();
    let net = fs::read_to_string("/proc/net/dev")
        .map(|s| parse_net_dev(&s))
        .unwrap_or_default();
    let loadavg = fs::read_to_string("/proc/loadavg")
        .ok()
        .map(|s| s.trim().to_string());
    let uptime_sec = fs::read_to_string("/proc/uptime")
        .ok()
        .and_then(|s| s.split_whitespace().next()?.parse::<f64>().ok())
        .map(|v| v as u64);

    // Calculate wlan0 RX/TX delta speed + smooth PRoot CPU% from ps
    let now = now_unix();
    let wlan0_speed = {
        let mut cache = state.telemetry_cache.lock().unwrap();
        let speed = if let (Some(cur), Some((prev_ts, prev))) = (net.get("wlan0"), cache.prev_wlan0) {
            let dt = (now - prev_ts).max(1) as f64;
            Some(json!({
                "rx_kbps": round2(cur.rx_bytes.saturating_sub(prev.rx_bytes) as f64 / dt / 1024.0),
                "tx_kbps": round2(cur.tx_bytes.saturating_sub(prev.tx_bytes) as f64 / dt / 1024.0),
            }))
        } else {
            None
        };
        if let Some(&cur) = net.get("wlan0") {
            cache.prev_wlan0 = Some((now, cur));
        }
        speed
    };

    let skip = ["ps", "pgrep", "head", "tail", "bash", "grep", "curl", "proot", "awk"];
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(8) as f64;

    let (top_procs, cpu_usage_pct) =
        match run_local("ps", &["-eo", "pid,comm,%cpu,rss", "--sort=-rss"], 5).await {
            Ok(out) => {
                let mut total_cpu = 0.0;
                let mut rows = Vec::new();
                for line in out.lines().skip(1) {
                    let cols: Vec<&str> = line.split_whitespace().collect();
                    if cols.len() < 4 {
                        continue;
                    }
                    let (Ok(pid), Ok(cpu), Ok(rss_kb)) = (
                        cols[0].parse::<i32>(),
                        cols[2].parse::<f64>(),
                        cols[3].parse::<u64>(),
                    ) else {
                        continue;
                    };
                    let comm = cols[1];
                    if !skip.contains(&comm) {
                        total_cpu += cpu;
                    }
                    if rows.len() < 15 {
                        rows.push(json!({
                            "pid": pid,
                            "comm": comm,
                            "cpu_pct": cpu,
                            "rss_mb": round2(rss_kb as f64 / 1024.0),
                        }));
                    }
                }
                let raw = (total_cpu / cores).clamp(0.0, 100.0);
                let mut cache = state.telemetry_cache.lock().unwrap();
                let smoothed = match cache.ema_cpu {
                    Some(prev) => round2(0.35 * raw + 0.65 * prev),
                    None => round2(raw),
                };
                cache.ema_cpu = Some(smoothed);
                (rows, smoothed)
            }
            Err(_) => (Vec::new(), 0.0),
        };

    let disk = run_local("df", &["-kT", "/"], 5).await.ok().and_then(|out| {
        let line = out.lines().nth(1)?;
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 7 {
            return None;
        }
        let total_kb: u64 = cols[2].parse().ok()?;
        let used_kb: u64 = cols[3].parse().ok()?;
        let avail_kb: u64 = cols[4].parse().ok()?;
        Some(json!({
            "fs": cols[0],
            "fstype": cols[1],
            "mount": cols[6],
            "total_mb": round2(total_kb as f64 / 1024.0),
            "used_mb": round2(used_kb as f64 / 1024.0),
            "avail_mb": round2(avail_kb as f64 / 1024.0),
            "used_pct": if total_kb > 0 { round2(used_kb as f64 / total_kb as f64 * 100.0) } else { 0.0 }
        }))
    });

    let pm2 = run_local("pm2", &["jlist"], 5)
        .await
        .ok()
        .and_then(|out| serde_json::from_str::<Vec<Value>>(&out).ok())
        .map(|arr| {
            arr.into_iter()
                .map(|p| {
                    json!({
                        "pm_id": p["pm_id"],
                        "name": p["name"],
                        "status": p["pm2_env"]["status"],
                        "restarts": p["pm2_env"]["restart_time"],
                        "cpu": p["monit"]["cpu"],
                        "memory_mb": p["monit"]["memory"].as_f64().map(|b| round2(b / 1024.0 / 1024.0)),
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let tailscale_ip = run_local("tailscale", &["ip", "-4"], 3)
        .await
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let tailscale_funnel = run_local("tailscale", &["funnel", "status"], 3)
        .await
        .ok()
        .map(|s| s.trim().to_string());

    Json(json!({
        "ok": true,
        "os": read_os_pretty_name(),
        "kernel_proot": run_local("uname", &["-r"], 2).await.ok().map(|s| s.trim().to_string()),
        "uptime_sec": uptime_sec,
        "cpu": {
            "model": read_cpu_model(),
            "cores": cores as usize,
            "usage_pct": cpu_usage_pct,
            "loadavg": loadavg,
            "policy0_cur_mhz": read_khz_as_mhz("/sys/devices/system/cpu/cpufreq/policy0/scaling_cur_freq"),
            "policy4_cur_mhz": read_khz_as_mhz("/sys/devices/system/cpu/cpufreq/policy4/scaling_cur_freq"),
        },
        "memory": mem,
        "disk": disk,
        "network": {
            "wlan0": net.get("wlan0"),
            "wlan0_speed": wlan0_speed,
            "tailscale_ip": tailscale_ip,
            "tailscale_funnel": tailscale_funnel,
        },
        "pm2": pm2,
        "top_processes": top_procs,
    }))
}

pub async fn android_battery_handler(
    State(state): State<AppState>,
    _user: AuthUser,
) -> impl IntoResponse {
    let script = concat!(
        "B=/sys/class/power_supply/battery; ",
        "echo CAPACITY=$(cat $B/capacity 2>/dev/null); ",
        "echo STATUS=$(cat $B/status 2>/dev/null); ",
        "echo HEALTH=$(cat $B/health 2>/dev/null); ",
        "echo TEMP=$(cat $B/temp 2>/dev/null); ",
        "echo VOLT=$(cat $B/voltage_now 2>/dev/null); ",
        "echo CURRENT=$(cat $B/current_now 2>/dev/null); ",
        "echo CYCLE=$(cat $B/cycle_count 2>/dev/null); ",
        "echo CHARGE_FULL=$(cat $B/charge_full 2>/dev/null); ",
        "echo CHARGE_COUNTER=$(cat $B/charge_counter 2>/dev/null); ",
        "echo TECH=$(cat $B/technology 2>/dev/null); ",
        "echo AC_ONLINE=$(cat /sys/class/power_supply/ac/online 2>/dev/null); ",
        "echo USB_ONLINE=$(cat /sys/class/power_supply/usb/online 2>/dev/null); ",
        "echo ACC_BIN=$([ -x /sbin/acc ] && echo present || echo missing)"
    );

    match run_ssh(&state.cfg, script, true, 10).await {
        Ok(out) => {
            let kv = parse_kv_lines(&out);
            let ac_online = kv.get("AC_ONLINE").map(|s| s == "1").unwrap_or(false);
            let status = kv.get("STATUS").cloned().unwrap_or_default();
            let cap_note = if ac_online && status == "Discharging" {
                Some("Charger terpasang — dibatasi ~80% oleh ACC (normal untuk server 24/7)")
            } else {
                None
            };
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "capacity_pct": kv.get("CAPACITY").and_then(|s| s.parse::<i32>().ok()),
                    "status": status,
                    "health": kv.get("HEALTH"),
                    "temp_c": kv.get("TEMP").and_then(|s| s.parse::<f64>().ok()).map(|v| round2(v / 10.0)),
                    "voltage_v": kv.get("VOLT").and_then(|s| s.parse::<f64>().ok()).map(|v| round2(v / 1_000_000.0)),
                    "current_raw": kv.get("CURRENT").and_then(|s| s.parse::<i64>().ok()),
                    "cycle_count": kv.get("CYCLE").and_then(|s| s.parse::<u32>().ok()),
                    "charge_full_mah": kv.get("CHARGE_FULL").and_then(|s| s.parse::<f64>().ok()).map(|v| round2(v / 1000.0)),
                    "charge_counter_mah": kv.get("CHARGE_COUNTER").and_then(|s| s.parse::<f64>().ok()).map(|v| round2(v / 1000.0)),
                    "technology": kv.get("TECH"),
                    "ac_online": ac_online,
                    "usb_online": kv.get("USB_ONLINE").map(|s| s == "1").unwrap_or(false),
                    "acc_status": kv.get("ACC_BIN"),
                    "note": cap_note,
                })),
            )
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

pub async fn android_cpu_handler(
    State(state): State<AppState>,
    _user: AuthUser,
) -> impl IntoResponse {
    let script = concat!(
        "for p in 0 4; do ",
        "  D=/sys/devices/system/cpu/cpufreq/policy$p; ",
        "  echo P${p}_CUR=$(cat $D/scaling_cur_freq 2>/dev/null); ",
        "  echo P${p}_MIN=$(cat $D/scaling_min_freq 2>/dev/null); ",
        "  echo P${p}_MAX=$(cat $D/scaling_max_freq 2>/dev/null); ",
        "  echo P${p}_HWMIN=$(cat $D/cpuinfo_min_freq 2>/dev/null); ",
        "  echo P${p}_HWMAX=$(cat $D/cpuinfo_max_freq 2>/dev/null); ",
        "  echo P${p}_GOV=$(cat $D/scaling_governor 2>/dev/null); ",
        "done; ",
        "echo GOV_LIST=$(cat /sys/devices/system/cpu/cpufreq/policy0/scaling_available_governors 2>/dev/null)"
    );

    match run_ssh(&state.cfg, script, true, 10).await {
        Ok(out) => {
            let kv = parse_kv_lines(&out);
            let mhz = |k: &str| {
                kv.get(k)
                    .and_then(|s| s.parse::<f64>().ok())
                    .map(|v| round2(v / 1000.0))
            };
            let khz = |k: &str| kv.get(k).and_then(|s| s.parse::<u64>().ok());
            let governors: Vec<String> = kv
                .get("GOV_LIST")
                .map(|s| s.split_whitespace().map(|x| x.to_string()).collect())
                .unwrap_or_default();
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "policy0": {
                        "cores": "0-3",
                        "cur_mhz": mhz("P0_CUR"),
                        "min_khz": khz("P0_MIN"),
                        "max_khz": khz("P0_MAX"),
                        "hw_min_khz": khz("P0_HWMIN"),
                        "hw_max_khz": khz("P0_HWMAX"),
                        "governor": kv.get("P0_GOV"),
                    },
                    "policy4": {
                        "cores": "4-7",
                        "cur_mhz": mhz("P4_CUR"),
                        "min_khz": khz("P4_MIN"),
                        "max_khz": khz("P4_MAX"),
                        "hw_min_khz": khz("P4_HWMIN"),
                        "hw_max_khz": khz("P4_HWMAX"),
                        "governor": kv.get("P4_GOV"),
                    },
                    "available_governors": governors,
                })),
            )
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

pub async fn android_thermal_handler(
    State(state): State<AppState>,
    _user: AuthUser,
) -> impl IntoResponse {
    let script = concat!(
        "for z in /sys/class/thermal/thermal_zone*; do ",
        "  n=${z##*/}; ",
        "  t=$(cat \"$z/type\" 2>/dev/null); ",
        "  v=$(cat \"$z/temp\" 2>/dev/null); ",
        "  echo \"$n|$t|$v\"; ",
        "done"
    );

    match run_ssh(&state.cfg, script, true, 10).await {
        Ok(out) => {
            let zones = parse_thermal_zones(&out);
            let find_by_type = |t: &str| zones.iter().find(|z| z.sensor_type == t).map(|z| z.temp_c);
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "summary": {
                        "cpu_c": find_by_type("mtktscpu"),
                        "ap_c": find_by_type("mtktsAP"),
                        "battery_c": find_by_type("mtktsbattery"),
                        "pmic_c": find_by_type("mtktspmic"),
                        "wifi_c": find_by_type("mtktswmt"),
                    },
                    "zones": zones,
                })),
            )
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

pub async fn android_root_handler(
    State(state): State<AppState>,
    _user: AuthUser,
) -> impl IntoResponse {
    let script = concat!(
        "echo MAGISK_VER=$(magisk -v 2>/dev/null); ",
        "echo MAGISK_CODE=$(magisk -V 2>/dev/null); ",
        "echo SU_VER=$(su -v 2>/dev/null); ",
        "echo SU_PATH=$(which su 2>/dev/null); ",
        "echo MAGISK_PATH=$(which magisk 2>/dev/null); ",
        "echo ROOT_ID=$(id 2>/dev/null); ",
        "echo SELINUX=$(getenforce 2>/dev/null); ",
        "echo VERIFIED_BOOT=$(getprop ro.boot.verifiedbootstate 2>/dev/null); ",
        "echo RO_SECURE=$(getprop ro.secure 2>/dev/null); ",
        "echo RO_DEBUGGABLE=$(getprop ro.debuggable 2>/dev/null); ",
        "echo USB_CONFIG=$(getprop persist.sys.usb.config 2>/dev/null); ",
        "echo KERNEL_REAL=$(uname -a 2>/dev/null); ",
        "echo DEVICE=$(getprop ro.product.model 2>/dev/null); ",
        "echo BRAND=$(getprop ro.product.brand 2>/dev/null); ",
        "echo ANDROID=$(getprop ro.build.version.release 2>/dev/null); ",
        "echo BUILD=$(getprop ro.build.display.id 2>/dev/null); ",
        "echo PLATFORM=$(getprop ro.board.platform 2>/dev/null); ",
        "echo SWAPPINESS=$(cat /proc/sys/vm/swappiness 2>/dev/null); ",
        "echo ZRAM_ALGO=$(cat /sys/block/zram0/comp_algorithm 2>/dev/null); ",
        "echo DENYLIST=$(magisk --denylist status 2>&1 | head -n1); ",
        "echo BOOTLOOP=$(magisk --sqlite \"SELECT value FROM settings WHERE key='bootloop';\" 2>/dev/null | head -n1); ",
        "echo SERVICE_D=$(ls /data/adb/service.d 2>/dev/null | tr '\\n' ','); ",
        "echo MODULES_BEGIN=1; ",
        "for m in /data/adb/modules/*; do ",
        "  [ -d \"$m\" ] || continue; ",
        "  id_m=$(grep '^id=' \"$m/module.prop\" 2>/dev/null | cut -d= -f2-); ",
        "  nm=$(grep '^name=' \"$m/module.prop\" 2>/dev/null | cut -d= -f2-); ",
        "  vr=$(grep '^version=' \"$m/module.prop\" 2>/dev/null | cut -d= -f2-); ",
        "  st=$([ -f \"$m/disable\" ] && echo disabled || echo enabled); ",
        "  echo \"MOD|$id_m|$nm|$vr|$st\"; ",
        "done"
    );

    match run_ssh(&state.cfg, script, true, 10).await {
        Ok(out) => {
            let kv = parse_kv_lines(&out);
            let mut modules = Vec::new();
            for line in out.lines() {
                if let Some(rest) = line.strip_prefix("MOD|") {
                    let parts: Vec<&str> = rest.split('|').collect();
                    if parts.len() >= 4 {
                        modules.push(json!({
                            "id": parts[0],
                            "name": parts[1],
                            "version": parts[2],
                            "state": parts[3],
                        }));
                    }
                }
            }
            let service_d: Vec<String> = kv
                .get("SERVICE_D")
                .map(|s| {
                    s.split(',')
                        .map(|x| x.trim().to_string())
                        .filter(|x| !x.is_empty())
                        .collect()
                })
                .unwrap_or_default();

            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "device": {
                        "brand": kv.get("BRAND"),
                        "model": kv.get("DEVICE"),
                        "android": kv.get("ANDROID"),
                        "build": kv.get("BUILD"),
                        "platform": kv.get("PLATFORM"),
                        "kernel_real": kv.get("KERNEL_REAL"),
                    },
                    "root": {
                        "manager": kv.get("MAGISK_VER"),
                        "version_code": kv.get("MAGISK_CODE"),
                        "su_version": kv.get("SU_VER"),
                        "su_path": kv.get("SU_PATH"),
                        "magisk_path": kv.get("MAGISK_PATH"),
                        "context": kv.get("ROOT_ID"),
                        "selinux": kv.get("SELINUX"),
                        "verified_boot": kv.get("VERIFIED_BOOT"),
                        "ro_secure": kv.get("RO_SECURE"),
                        "ro_debuggable": kv.get("RO_DEBUGGABLE"),
                        "usb_config": kv.get("USB_CONFIG"),
                        "denylist": kv.get("DENYLIST"),
                        "bootloop": kv.get("BOOTLOOP"),
                    },
                    "memory_tuning": {
                        "swappiness": kv.get("SWAPPINESS"),
                        "zram_algorithm": kv.get("ZRAM_ALGO"),
                    },
                    "modules": modules,
                    "service_d": service_d,
                })),
            )
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

pub async fn android_network_handler(
    State(state): State<AppState>,
    user: AuthUser,
) -> impl IntoResponse {
    // Only reads SSID count from WifiConfigStore.xml — NEVER reads PreSharedKey!
    let script = concat!(
        "echo WLAN_IP=$(ip -4 addr show wlan0 2>/dev/null | awk '/inet /{print $2}' | head -n1); ",
        "echo SAVED_WIFI_COUNT=$(grep -c '<string name=\"SSID\">' /data/misc/wifi/WifiConfigStore.xml 2>/dev/null); ",
        "dumpsys wifi 2>/dev/null | grep -E 'Wi-Fi is |mWifiInfo' | head -n 5"
    );

    match run_ssh(&state.cfg, script, true, 10).await {
        Ok(out) => {
            let kv = parse_kv_lines(&out);
            let mut wifi = parse_wifi_info(&out);
            // Mask SSID for viewer role per ARSITEKTUR.md §4.3 privacy policy
            if user.role == Role::Viewer {
                wifi.ssid = wifi.ssid.map(|s| mask_email(&s));
            }
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "wlan0_ip": kv.get("WLAN_IP"),
                    "wifi": wifi,
                    "saved_wifi_count": kv.get("SAVED_WIFI_COUNT").and_then(|s| s.parse::<u32>().ok()),
                })),
            )
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

#[derive(Deserialize)]
pub struct AccountsQuery {
    #[serde(default)]
    pub unmask: bool,
}

pub async fn android_users_accounts_handler(
    State(state): State<AppState>,
    Query(q): Query<AccountsQuery>,
    user: AuthUser,
) -> impl IntoResponse {
    // Unmasking Google account emails is strictly restricted to superadmin
    let allow_unmask = q.unmask && user.role == Role::Superadmin;

    let script = concat!(
        "echo USERS_BEGIN; pm list users 2>/dev/null; ",
        "echo USER_STATE=$(dumpsys user 2>/dev/null | grep -m1 'State:'); ",
        "echo ACCOUNTS_BEGIN; dumpsys account 2>/dev/null | grep -E 'Account \\{|AuthenticatorDescription'"
    );

    let debian_users: Vec<Value> = fs::read_to_string("/etc/passwd")
        .ok()
        .map(|txt| {
            txt.lines()
                .filter_map(|line| {
                    let cols: Vec<&str> = line.split(':').collect();
                    if cols.len() < 7 {
                        return None;
                    }
                    let uid: u32 = cols[2].parse().ok()?;
                    if uid == 0 || uid >= 1000 {
                        Some(json!({
                            "username": cols[0],
                            "uid": uid,
                            "home": cols[5],
                            "shell": cols[6],
                        }))
                    } else {
                        None
                    }
                })
                .collect()
        })
        .unwrap_or_default();

    match run_ssh(&state.cfg, script, true, 10).await {
        Ok(out) => {
            let android_users: Vec<String> = out
                .lines()
                .filter(|l| l.trim().starts_with("UserInfo{"))
                .map(|l| l.trim().to_string())
                .collect();
            let user_state = out
                .lines()
                .find_map(|l| l.strip_prefix("USER_STATE="))
                .map(|s| s.trim().to_string());
            let (google_accounts, authenticators) = parse_google_accounts(&out, allow_unmask);

            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "android_users": android_users,
                    "android_user_state": user_state,
                    "termux_user": state.cfg.android_ssh_target.split('@').next(),
                    "debian_users": debian_users,
                    "google_accounts": {
                        "count": google_accounts.len(),
                        "masked": !allow_unmask,
                        "accounts": google_accounts,
                        "authenticators": authenticators,
                    }
                })),
            )
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

pub async fn android_gesture_handler(
    State(state): State<AppState>,
    _user: AuthUser,
) -> impl IntoResponse {
    let script = concat!(
        "echo NAV_XOS=$(settings get global os_navigationbar_gesture 2>/dev/null); ",
        "echo KEYGUARD_GESTURE=$(settings get global keyguard_gesture 2>/dev/null); ",
        "echo TAPPING_WAKE=$(settings get system os_action_tapping_wake 2>/dev/null); ",
        "echo MUSIC_GESTURE=$(settings get system os_action_music_gesture 2>/dev/null); ",
        "echo DOUBLE_TAP_WAKE=$(settings get secure double_tap_to_wake 2>/dev/null); ",
        "echo WAKE_GESTURE=$(settings get secure wake_gesture_enabled 2>/dev/null); ",
        "echo CAMERA_POWER=$(settings get secure camera_double_tap_power_gesture_disabled 2>/dev/null); ",
        "echo HUSH_GESTURE=$(settings get secure volume_hush_gesture 2>/dev/null); ",
        "echo FP_PHOTO=$(settings get system fingerprint_take_photo 2>/dev/null); ",
        "echo FP_CALL=$(settings get system fingerprint_listen_call 2>/dev/null); ",
        "echo FP_ALARM=$(settings get system fingerprint_dismiss_alarm 2>/dev/null); ",
        "echo VOICE_WAKE=$(settings get system voice_wakeup_mode 2>/dev/null); ",
        "echo NAV_BAR=$(settings get secure sysui_nav_bar 2>/dev/null); ",
        "echo SCREEN_SIZE=$(wm size 2>/dev/null | head -n1); ",
        "echo SCREEN_DENSITY=$(wm density 2>/dev/null | head -n1); ",
        "echo WAKEFULNESS=$(dumpsys power 2>/dev/null | grep -m1 mWakefulness)"
    );

    match run_ssh(&state.cfg, script, true, 10).await {
        Ok(out) => {
            let kv = parse_kv_lines(&out);
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "xos_android9": {
                        "os_navigationbar_gesture": kv.get("NAV_XOS"),
                        "keyguard_gesture": kv.get("KEYGUARD_GESTURE"),
                        "os_action_tapping_wake": kv.get("TAPPING_WAKE"),
                        "os_action_music_gesture": kv.get("MUSIC_GESTURE"),
                        "fingerprint_take_photo": kv.get("FP_PHOTO"),
                        "fingerprint_listen_call": kv.get("FP_CALL"),
                        "fingerprint_dismiss_alarm": kv.get("FP_ALARM"),
                        "voice_wakeup_mode": kv.get("VOICE_WAKE"),
                    },
                    "aosp_secure": {
                        "double_tap_to_wake": kv.get("DOUBLE_TAP_WAKE"),
                        "wake_gesture_enabled": kv.get("WAKE_GESTURE"),
                        "camera_double_tap_power_gesture_disabled": kv.get("CAMERA_POWER"),
                        "volume_hush_gesture": kv.get("HUSH_GESTURE"),
                        "sysui_nav_bar": kv.get("NAV_BAR"),
                    },
                    "display": {
                        "size": kv.get("SCREEN_SIZE"),
                        "density": kv.get("SCREEN_DENSITY"),
                        "wakefulness": kv.get("WAKEFULNESS"),
                    }
                })),
            )
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

#[derive(Deserialize)]
pub struct RefreshQuery {
    #[serde(default)]
    pub refresh: bool,
}

pub async fn android_disk_breakdown_handler(
    State(state): State<AppState>,
    Query(q): Query<RefreshQuery>,
    _user: AuthUser,
) -> impl IntoResponse {
    let now = now_unix();
    if !q.refresh {
        let cache = state.telemetry_cache.lock().unwrap();
        if let Some((ts, ref val)) = cache.disk_breakdown {
            if now - ts < 3600 {
                return (
                    StatusCode::OK,
                    Json(json!({ "ok": true, "cached": true, "updated_at": ts, "entries": val })),
                );
            }
        }
    }

    match run_ssh(&state.cfg, "du -sk /data/* 2>/dev/null | sort -rn | head -n 25", true, 90).await {
        Ok(out) => {
            let entries: Vec<Value> = out
                .lines()
                .filter_map(|line| {
                    let mut parts = line.split_whitespace();
                    let kb: u64 = parts.next()?.parse().ok()?;
                    let path = parts.next()?;
                    Some(json!({
                        "path": path,
                        "size_mb": round2(kb as f64 / 1024.0),
                    }))
                })
                .collect();
            let val = Value::Array(entries);
            {
                let mut cache = state.telemetry_cache.lock().unwrap();
                cache.disk_breakdown = Some((now, val.clone()));
            }
            (
                StatusCode::OK,
                Json(json!({ "ok": true, "cached": false, "updated_at": now, "entries": val })),
            )
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

pub async fn termux_status_handler(
    State(state): State<AppState>,
    _user: AuthUser,
) -> impl IntoResponse {
    let secret_names = [".ssh", ".termux_authinfo", ".bash_history"];
    let home_entries: Vec<Value> = fs::read_dir(&state.cfg.termux_home)
        .ok()
        .map(|rd| {
            let mut items: Vec<Value> = rd
                .filter_map(|e| e.ok())
                .map(|entry| {
                    let name = entry.file_name().to_string_lossy().to_string();
                    let meta = entry.metadata().ok();
                    json!({
                        "name": name,
                        "kind": if meta.as_ref().map(|m| m.is_dir()).unwrap_or(false) { "dir" } else { "file" },
                        "size_bytes": meta.as_ref().map(|m| m.len()).unwrap_or(0),
                        "sensitive": secret_names.contains(&name.as_str()),
                    })
                })
                .collect();
            items.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
            items
        })
        .unwrap_or_default();

    let svc_dir = state.cfg.termux_prefix.join("var/service");
    let services: Vec<Value> = fs::read_dir(&svc_dir)
        .ok()
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter(|e| e.path().is_dir())
                .map(|e| {
                    let p = e.path();
                    json!({
                        "name": e.file_name().to_string_lossy(),
                        "has_down_file": p.join("down").exists(),
                        "has_run_script": p.join("run").exists(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let sv_installed = state.cfg.termux_prefix.join("bin/sv").exists();
    let termux_api_installed = state.cfg.termux_prefix.join("bin/termux-battery-status").exists();

    let termux_remote = run_ssh(
        &state.cfg,
        "echo PKG_COUNT=$(dpkg -l 2>/dev/null | grep -c '^ii'); echo PROCS_BEGIN; ps -eo pid,ppid,comm 2>/dev/null | head -n 30",
        false,
        8,
    )
    .await
    .ok();

    let pkg_count = termux_remote
        .as_deref()
        .and_then(|s| s.lines().find_map(|l| l.strip_prefix("PKG_COUNT=")))
        .and_then(|v| v.trim().parse::<u32>().ok());

    let procs: Vec<Value> = termux_remote
        .as_deref()
        .map(|s| {
            s.lines()
                .skip_while(|l| *l != "PROCS_BEGIN")
                .skip(2)
                .filter_map(|line| {
                    let cols: Vec<&str> = line.split_whitespace().collect();
                    if cols.len() < 3 {
                        return None;
                    }
                    Some(json!({
                        "pid": cols[0].parse::<i32>().ok()?,
                        "ppid": cols[1].parse::<i32>().ok()?,
                        "comm": cols[2],
                    }))
                })
                .collect()
        })
        .unwrap_or_default();

    Json(json!({
        "ok": true,
        "paths": {
            "home": state.cfg.termux_home,
            "prefix": state.cfg.termux_prefix,
            "service_dir": svc_dir,
        },
        "capabilities": {
            "termux_services_sv_installed": sv_installed,
            "termux_api_cli_installed": termux_api_installed,
            "termux_boot_dir_exists": state.cfg.termux_home.join(".termux/boot").is_dir(),
        },
        "pkg_count": pkg_count,
        "home_entries": home_entries,
        "service_templates": services,
        "processes": procs,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_wifi_strips_bssid_and_mac() {
        let sample = "Wi-Fi is enabled\nmWifiInfo SSID: ADVAN START-62E11B, BSSID: aa:bb:cc:dd:ee:ff, MAC: 11:22:33:44:55:66, RSSI: -13, Link speed: 65Mbps, Frequency: 2437MHz\n";
        let info = parse_wifi_info(sample);
        let serialized = serde_json::to_string(&info).unwrap();
        assert_eq!(info.enabled, Some(true));
        assert_eq!(info.ssid.as_deref(), Some("ADVAN START-62E11B"));
        assert_eq!(info.rssi_dbm, Some(-13));
        assert!(!serialized.contains("aa:bb:cc"));
        assert!(!serialized.contains("11:22:33"));
    }

    #[test]
    fn test_parse_thermal_skips_inactive() {
        let sample = "thermal_zone0|mtktsbattery|31000\nthermal_zone3|mtktscpu|38400\nthermal_zone9|dummy|-127000\n";
        let zones = parse_thermal_zones(sample);
        assert_eq!(zones.len(), 2);
        assert_eq!(zones[1].sensor_type, "mtktscpu");
        assert_eq!(zones[1].temp_c, 38.4);
    }

    #[test]
    fn test_mask_google_accounts() {
        let sample = "    Account {name=meyla.test@gmail.com, type=com.google}\n    ServiceInfo: AuthenticatorDescription {type=XAccount}, ComponentInfo{a/b}\n";
        let (masked, auths) = parse_google_accounts(sample, false);
        assert_eq!(masked, vec!["me***@gmail.com"]);
        assert_eq!(auths, vec!["XAccount"]);
        let (raw, _) = parse_google_accounts(sample, true);
        assert_eq!(raw, vec!["meyla.test@gmail.com"]);
    }
}
