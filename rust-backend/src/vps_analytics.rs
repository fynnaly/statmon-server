use crate::{
    auth::{extract_client_ip, require_role, AuthUser, Role},
    db::{now_unix, record_audit},
    ssh_bridge::{run_local, run_ssh},
    telemetry::{parse_meminfo, parse_net_dev, parse_thermal_zones, round2},
    AppState,
};
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::Duration,
};

#[derive(Debug, Clone, Serialize)]
pub struct MetricPoint {
    pub ts: i64,
    pub cpu_pct: f64,
    pub ram_used_mb: f64,
    pub ram_pct: f64,
    pub swap_used_mb: f64,
    pub disk_pct: f64,
    pub batt_pct: Option<f64>,
    pub batt_temp_c: Option<f64>,
    pub cpu_temp_c: Option<f64>,
    pub rx_kbps: f64,
    pub tx_kbps: f64,
}

#[derive(Debug, Serialize)]
pub struct StatAgg {
    pub min: f64,
    pub avg: f64,
    pub max: f64,
    pub latest: f64,
}

pub fn aggregate_series(vals: &[f64]) -> Option<StatAgg> {
    if vals.is_empty() {
        return None;
    }
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    let mut sum = 0.0;
    for &v in vals {
        if v < min {
            min = v;
        }
        if v > max {
            max = v;
        }
        sum += v;
    }
    Some(StatAgg {
        min: round2(min),
        avg: round2(sum / vals.len() as f64),
        max: round2(max),
        latest: round2(*vals.last().unwrap_or(&0.0)),
    })
}

pub fn insert_metric_sample(conn: &Connection, pt: &MetricPoint) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR REPLACE INTO metrics_samples
         (ts, cpu_pct, ram_used_mb, ram_pct, swap_used_mb, disk_pct, batt_pct, batt_temp_c, cpu_temp_c, rx_kbps, tx_kbps)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            pt.ts,
            pt.cpu_pct,
            pt.ram_used_mb,
            pt.ram_pct,
            pt.swap_used_mb,
            pt.disk_pct,
            pt.batt_pct,
            pt.batt_temp_c,
            pt.cpu_temp_c,
            pt.rx_kbps,
            pt.tx_kbps,
        ],
    )?;
    // Keep 7 days of rolling history
    let cutoff = pt.ts - (7 * 86_400);
    let _ = conn.execute("DELETE FROM metrics_samples WHERE ts < ?1", params![cutoff]);
    Ok(())
}

pub fn query_metric_samples(
    conn: &Connection,
    since_ts: i64,
    max_points: usize,
) -> rusqlite::Result<Vec<MetricPoint>> {
    let mut stmt = conn.prepare(
        "SELECT ts, cpu_pct, ram_used_mb, ram_pct, swap_used_mb, disk_pct,
                batt_pct, batt_temp_c, cpu_temp_c, rx_kbps, tx_kbps
         FROM metrics_samples
         WHERE ts >= ?1
         ORDER BY ts ASC",
    )?;
    let rows = stmt.query_map(params![since_ts], |r| {
        Ok(MetricPoint {
            ts: r.get(0)?,
            cpu_pct: r.get(1)?,
            ram_used_mb: r.get(2)?,
            ram_pct: r.get(3)?,
            swap_used_mb: r.get(4)?,
            disk_pct: r.get(5)?,
            batt_pct: r.get(6)?,
            batt_temp_c: r.get(7)?,
            cpu_temp_c: r.get(8)?,
            rx_kbps: r.get(9)?,
            tx_kbps: r.get(10)?,
        })
    })?;
    let mut all = Vec::new();
    for r in rows {
        all.push(r?);
    }
    if all.len() <= max_points || max_points == 0 {
        return Ok(all);
    }
    // Even stride downsampling while always preserving the latest point
    let step = (all.len() as f64 / max_points as f64).ceil() as usize;
    let mut sampled: Vec<MetricPoint> = all.iter().step_by(step.max(1)).cloned().collect();
    if let (Some(last_all), Some(last_s)) = (all.last(), sampled.last()) {
        if last_all.ts != last_s.ts {
            sampled.push(last_all.clone());
        }
    }
    Ok(sampled)
}

async fn sample_once(state: &AppState) {
    let ts = now_unix();
    let mem = fs::read_to_string("/proc/meminfo")
        .map(|s| parse_meminfo(&s))
        .ok();
    let net = fs::read_to_string("/proc/net/dev")
        .map(|s| parse_net_dev(&s))
        .unwrap_or_default();

    let (rx_kbps, tx_kbps) = {
        let mut cache = state.telemetry_cache.lock().unwrap();
        let speed = if let (Some(cur), Some((prev_ts, prev))) = (net.get("wlan0"), cache.prev_wlan0)
        {
            let dt = (ts - prev_ts).max(1) as f64;
            (
                round2(cur.rx_bytes.saturating_sub(prev.rx_bytes) as f64 / dt / 1024.0),
                round2(cur.tx_bytes.saturating_sub(prev.tx_bytes) as f64 / dt / 1024.0),
            )
        } else {
            (0.0, 0.0)
        };
        if let Some(&cur) = net.get("wlan0") {
            cache.prev_wlan0 = Some((ts, cur));
        }
        speed
    };

    let skip = ["ps", "pgrep", "head", "tail", "bash", "grep", "curl", "proot", "awk"];
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(8) as f64;
    let cpu_pct = match run_local("ps", &["-eo", "comm,%cpu"], 5).await {
        Ok(out) => {
            let mut sum = 0.0;
            for line in out.lines().skip(1) {
                let mut cols = line.split_whitespace();
                if let (Some(comm), Some(c_str)) = (cols.next(), cols.next()) {
                    if !skip.contains(&comm) {
                        if let Ok(v) = c_str.parse::<f64>() {
                            sum += v;
                        }
                    }
                }
            }
            round2((sum / cores).clamp(0.0, 100.0))
        }
        Err(_) => 0.0,
    };

    let disk_pct = run_local("df", &["-k", "/"], 5)
        .await
        .ok()
        .and_then(|out| {
            let line = out.lines().nth(1)?;
            let cols: Vec<&str> = line.split_whitespace().collect();
            let total: f64 = cols.get(1)?.parse().ok()?;
            let used: f64 = cols.get(2)?.parse().ok()?;
            if total > 0.0 {
                Some(round2((used / total) * 100.0))
            } else {
                None
            }
        })
        .unwrap_or(0.0);

    // Lightweight batched SSH check for battery + CPU temp
    let android_script = concat!(
        "echo BATT_CAP=$(cat /sys/class/power_supply/battery/capacity 2>/dev/null); ",
        "echo BATT_TEMP=$(cat /sys/class/power_supply/battery/temp 2>/dev/null); ",
        "for z in /sys/class/thermal/thermal_zone*; do ",
        "  t=$(cat \"$z/type\" 2>/dev/null); ",
        "  if [ \"$t\" = \"mtktscpu\" ]; then echo CPU_TEMP=$(cat \"$z/temp\" 2>/dev/null); break; fi; ",
        "done"
    );

    let (batt_pct, batt_temp_c, cpu_temp_c) =
        match run_ssh(&state.cfg, android_script, true, 8).await {
            Ok(out) => {
                let mut bp = None;
                let mut bt = None;
                let mut ct = None;
                for line in out.lines() {
                    if let Some(v) = line.strip_prefix("BATT_CAP=") {
                        bp = v.trim().parse::<f64>().ok();
                    } else if let Some(v) = line.strip_prefix("BATT_TEMP=") {
                        bt = v.trim().parse::<f64>().ok().map(|x| round2(x / 10.0));
                    } else if let Some(v) = line.strip_prefix("CPU_TEMP=") {
                        ct = v
                            .trim()
                            .parse::<f64>()
                            .ok()
                            .filter(|&x| x > -100_000.0)
                            .map(|x| round2(x / 1000.0));
                    }
                }
                (bp, bt, ct)
            }
            Err(_) => (None, None, None),
        };

    let pt = MetricPoint {
        ts,
        cpu_pct,
        ram_used_mb: mem.as_ref().map(|m| m.used_mb).unwrap_or(0.0),
        ram_pct: mem.as_ref().map(|m| m.used_pct).unwrap_or(0.0),
        swap_used_mb: mem.as_ref().map(|m| m.swap_used_mb).unwrap_or(0.0),
        disk_pct,
        batt_pct,
        batt_temp_c,
        cpu_temp_c,
        rx_kbps,
        tx_kbps,
    };

    if let Ok(conn) = state.db.lock() {
        let _ = insert_metric_sample(&conn, &pt);
    }
}

pub fn spawn_metrics_sampler(state: AppState) {
    tokio::spawn(async move {
        // Immediate initial sample so charts have data right after boot
        sample_once(&state).await;
        let mut interval = tokio::time::interval(Duration::from_secs(30));
        interval.tick().await;
        loop {
            interval.tick().await;
            sample_once(&state).await;
        }
    });
}

#[derive(Deserialize)]
pub struct HistoryQuery {
    pub range: Option<String>, // "1h" | "6h" | "24h" | "7d"
}

pub async fn stats_history_handler(
    State(state): State<AppState>,
    Query(q): Query<HistoryQuery>,
    _user: AuthUser,
) -> impl IntoResponse {
    let range_key = q.range.as_deref().unwrap_or("1h");
    let secs: i64 = match range_key {
        "1h" => 3600,
        "6h" => 6 * 3600,
        "24h" => 24 * 3600,
        "7d" => 7 * 86_400,
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "range harus '1h', '6h', '24h', atau '7d'." })),
            )
        }
    };

    let since = now_unix() - secs;
    let points = match state
        .db
        .lock()
        .map_err(|e| e.to_string())
        .and_then(|c| query_metric_samples(&c, since, 180).map_err(|e| e.to_string()))
    {
        Ok(p) => p,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };

    let cpu_vals: Vec<f64> = points.iter().map(|p| p.cpu_pct).collect();
    let ram_vals: Vec<f64> = points.iter().map(|p| p.ram_pct).collect();
    let cpu_temp_vals: Vec<f64> = points.iter().filter_map(|p| p.cpu_temp_c).collect();
    let batt_temp_vals: Vec<f64> = points.iter().filter_map(|p| p.batt_temp_c).collect();
    let rx_vals: Vec<f64> = points.iter().map(|p| p.rx_kbps).collect();
    let tx_vals: Vec<f64> = points.iter().map(|p| p.tx_kbps).collect();

    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "range": range_key,
            "count": points.len(),
            "summary": {
                "cpu_pct": aggregate_series(&cpu_vals),
                "ram_pct": aggregate_series(&ram_vals),
                "cpu_temp_c": aggregate_series(&cpu_temp_vals),
                "batt_temp_c": aggregate_series(&batt_temp_vals),
                "rx_kbps": aggregate_series(&rx_vals),
                "tx_kbps": aggregate_series(&tx_vals),
            },
            "points": points,
        })),
    )
}

#[derive(Debug, Serialize)]
struct Finding {
    severity: &'static str, // "ok" | "warn" | "crit"
    category: &'static str,
    title: String,
    detail: String,
    suggestion: Option<String>,
}

pub async fn analytics_summary_handler(
    State(state): State<AppState>,
    _user: AuthUser,
) -> impl IntoResponse {
    let mem = fs::read_to_string("/proc/meminfo")
        .map(|s| parse_meminfo(&s))
        .ok();
    let disk = run_local("df", &["-k", "/"], 5).await.ok().and_then(|out| {
        let cols: Vec<&str> = out.lines().nth(1)?.split_whitespace().collect();
        let total_kb: f64 = cols.get(1)?.parse().ok()?;
        let used_kb: f64 = cols.get(2)?.parse().ok()?;
        let avail_kb: f64 = cols.get(3)?.parse().ok()?;
        Some((
            round2(used_kb / total_kb * 100.0),
            round2(avail_kb / 1024.0 / 1024.0),
        ))
    });

    let probe = concat!(
        "echo BATT_CAP=$(cat /sys/class/power_supply/battery/capacity 2>/dev/null); ",
        "echo BATT_STATUS=$(cat /sys/class/power_supply/battery/status 2>/dev/null); ",
        "echo BATT_TEMP=$(cat /sys/class/power_supply/battery/temp 2>/dev/null); ",
        "echo BATT_CYCLE=$(cat /sys/class/power_supply/battery/cycle_count 2>/dev/null); ",
        "echo AC_ONLINE=$(cat /sys/class/power_supply/ac/online 2>/dev/null); ",
        "echo P4_MAX=$(cat /sys/devices/system/cpu/cpufreq/policy4/scaling_max_freq 2>/dev/null); ",
        "echo P4_HWMAX=$(cat /sys/devices/system/cpu/cpufreq/policy4/cpuinfo_max_freq 2>/dev/null); ",
        "echo WATCHDOG_EXISTS=$([ -f /data/adb/root-watchdog.sh ] && echo 1 || echo 0); ",
        "echo THERM_BEGIN; ",
        "for z in /sys/class/thermal/thermal_zone*; do n=${z##*/}; echo \"$n|$(cat $z/type 2>/dev/null)|$(cat $z/temp 2>/dev/null)\"; done; ",
        "echo BG_RSS_KB=$(ps -A -o USER,RSS,NAME 2>/dev/null | grep '^u0_' | grep -v '^u0_a138' | awk '{s+=$2} END {print s+0}')"
    );

    let android_out = run_ssh(&state.cfg, probe, true, 12).await.unwrap_or_default();
    let get_kv = |key: &str| -> Option<String> {
        android_out
            .lines()
            .find_map(|l| l.strip_prefix(&format!("{key}=")))
            .map(|v| v.trim().to_string())
    };

    let zones = parse_thermal_zones(&android_out);
    let cpu_c = zones
        .iter()
        .find(|z| z.sensor_type == "mtktscpu")
        .map(|z| z.temp_c);
    let batt_c = get_kv("BATT_TEMP")
        .and_then(|s| s.parse::<f64>().ok())
        .map(|v| round2(v / 10.0));
    let batt_cap = get_kv("BATT_CAP").and_then(|s| s.parse::<i32>().ok());
    let batt_cycle = get_kv("BATT_CYCLE").and_then(|s| s.parse::<u32>().ok());
    let ac_online = get_kv("AC_ONLINE").map(|s| s == "1").unwrap_or(false);
    let p4_max = get_kv("P4_MAX").and_then(|s| s.parse::<u64>().ok());
    let p4_hwmax = get_kv("P4_HWMAX").and_then(|s| s.parse::<u64>().ok());
    let bg_rss_mb = get_kv("BG_RSS_KB")
        .and_then(|s| s.parse::<f64>().ok())
        .map(|kb| round2(kb / 1024.0))
        .unwrap_or(0.0);

    let mut score: i32 = 100;
    let mut findings: Vec<Finding> = Vec::new();

    // 1. RAM & Swap check
    if let Some(ref m) = mem {
        if m.used_pct >= 85.0 {
            score -= 25;
            findings.push(Finding {
                severity: "crit",
                category: "Memori",
                title: format!("RAM fisik sangat penuh ({:.1}%)", m.used_pct),
                detail: format!("Tersedia hanya {:.0} MB, Swap terpakai {:.0} MB.", m.available_mb, m.swap_used_mb),
                suggestion: Some("Jalankan Clean RAM Lembut di halaman Aplikasi Android atau hentikan service tidak penting.".into()),
            });
        } else if m.used_pct >= 72.0 {
            score -= 10;
            findings.push(Finding {
                severity: "warn",
                category: "Memori",
                title: format!("Tekanan RAM sedang ({:.1}%)", m.used_pct),
                detail: format!("Tersedia {:.0} MB; aplikasi background Android memakai ~{:.0} MB RSS.", m.available_mb, bg_rss_mb),
                suggestion: Some("Gunakan tombol Clean RAM Lembut jika akan menjalankan layanan tambahan.".into()),
            });
        } else {
            findings.push(Finding {
                severity: "ok",
                category: "Memori",
                title: format!("Memori sehat ({:.1}% terpakai)", m.used_pct),
                detail: format!("RAM tersedia {:.0} MB, Swap terpakai {:.0} / {:.0} MB.", m.available_mb, m.swap_used_mb, m.swap_total_mb),
                suggestion: None,
            });
        }
    }

    // 2. Thermal check
    if let Some(c) = cpu_c {
        if c >= 65.0 {
            score -= 20;
            findings.push(Finding {
                severity: "crit",
                category: "Termal",
                title: format!("Suhu CPU tinggi ({c} C)"),
                detail: format!("Baterai {} C. Risiko thermal throttling.", batt_c.unwrap_or(0.0)),
                suggestion: Some("Periksa ventilasi perangkat dan ganti governor ke 'schedplus' atau 'ondemand'.".into()),
            });
        } else if c >= 50.0 {
            score -= 8;
            findings.push(Finding {
                severity: "warn",
                category: "Termal",
                title: format!("Suhu CPU agak hangat ({c} C)"),
                detail: format!("Suhu baterai {} C.", batt_c.unwrap_or(0.0)),
                suggestion: Some("Pantau beban CPU dan pastikan aliran udara di belakang HP tidak tertutup.".into()),
            });
        } else {
            findings.push(Finding {
                severity: "ok",
                category: "Termal",
                title: format!("Suhu dingin & stabil (CPU {c} C)"),
                detail: format!("Suhu baterai {} C.", batt_c.unwrap_or(0.0)),
                suggestion: None,
            });
        }
    }

    // 3. Battery & ACC
    if let Some(cap) = batt_cap {
        let cycle_txt = batt_cycle
            .map(|c| format!(" · {c} siklus"))
            .unwrap_or_default();
        if ac_online && cap <= 85 {
            findings.push(Finding {
                severity: "ok",
                category: "Baterai",
                title: format!("Proteksi charge ACC aktif ({cap}%{cycle_txt})"),
                detail: "Charger AC terpasang dengan batas aman ~80% untuk pemakaian server 24/7.".into(),
                suggestion: None,
            });
        } else if !ac_online && cap < 30 {
            score -= 15;
            findings.push(Finding {
                severity: "crit",
                category: "Baterai",
                title: format!("Baterai rendah tanpa charger ({cap}%)"),
                detail: "Perangkat berjalan di baterai dan berisiko mati.".into(),
                suggestion: Some("Sambungkan charger AC segera.".into()),
            });
        }
    }

    // 4. Disk check
    if let Some((pct, avail_gb)) = disk {
        if pct >= 85.0 {
            score -= 20;
            findings.push(Finding {
                severity: "crit",
                category: "Storage",
                title: format!("Disk hampir penuh ({pct}%, sisa {avail_gb} GiB)"),
                detail: "Penyimpanan f2fs penuh dapat menghambat SQLite WAL dan log PM2.".into(),
                suggestion: Some("Cek rincian disk /data/* dan bersihkan cache/log lama.".into()),
            });
        } else {
            findings.push(Finding {
                severity: "ok",
                category: "Storage",
                title: format!("Ruang disk lega ({pct}% terpakai, sisa {avail_gb} GiB)"),
                detail: "Filesystem f2fs memiliki kapasitas cukup untuk layanan dan log.".into(),
                suggestion: None,
            });
        }
    }

    // 5. CPU cluster cap info
    if let (Some(mx), Some(hw)) = (p4_max, p4_hwmax) {
        if mx < hw {
            findings.push(Finding {
                severity: "warn",
                category: "CPU",
                title: format!("Cluster policy4 dibatasi {} MHz (HW max {} MHz)", mx / 1000, hw / 1000),
                detail: "Pembatasan frekuensi mengurangi panas, namun menurunkan performa puncak core 4-7.".into(),
                suggestion: Some("Bisa disesuaikan di halaman Android & Root bila butuh performa ekstra.".into()),
            });
        }
    }

    // 6. Autostart Magisk & pip3 environment audit
    let autostart_missing = !Path::new("/root/start-server-all.sh").exists()
        || get_kv("WATCHDOG_EXISTS").as_deref() == Some("0");
    if autostart_missing {
        score -= 5;
        findings.push(Finding {
            severity: "warn",
            category: "Autostart",
            title: "Referensi file boot Magisk belum lengkap".into(),
            detail: "00-server-autostart.sh mereferensikan /root/start-server-all.sh atau /data/adb/root-watchdog.sh yang tidak ditemukan.".into(),
            suggestion: Some("Buat /root/start-server-all.sh (mis. jalankan 'pm2 resurrect') agar seluruh layanan hidup otomatis pasca reboot.".into()),
        });
    }

    if let Ok(pip_path) = run_local("which", &["pip3"], 2).await {
        if pip_path.contains("com.termux") {
            findings.push(Finding {
                severity: "warn",
                category: "Runtime",
                title: "pip3 di PATH mengarah ke Python Termux".into(),
                detail: format!("which pip3 = {}", pip_path.trim()),
                suggestion: Some("Di Debian PRoot, selalu pakai 'python3 -m pip' atau 'python3 -m venv'.".into()),
            });
        }
    }

    let final_score = score.clamp(0, 100);
    let grade = if final_score >= 85 {
        "Optimal"
    } else if final_score >= 65 {
        "Perlu Perhatian"
    } else {
        "Kritis"
    };

    Json(json!({
        "ok": true,
        "health_score": final_score,
        "grade": grade,
        "android_bg_rss_mb": bg_rss_mb,
        "findings": findings,
    }))
}

pub fn parse_listening_ports(ss_or_netstat: &str) -> Vec<Value> {
    let mut ports = Vec::new();
    for line in ss_or_netstat.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("Proto")
            || trimmed.starts_with("Active")
            || trimmed.starts_with("Netid")
        {
            continue;
        }
        let cols: Vec<&str> = trimmed.split_whitespace().collect();
        if cols.len() < 4 {
            continue;
        }
        let proto = cols[0];
        if !proto.starts_with("tcp") && !proto.starts_with("udp") {
            continue;
        }
        // netstat: Proto Recv-Q Send-Q Local Foreign [State] PID/Program
        // ss:      Netid State  Recv-Q Send-Q Local Peer Process
        let (local, proc_col) = if cols.len() >= 6 && (cols[1] == "LISTEN" || cols[1] == "UNCONN")
        {
            (cols[4], cols.get(6).copied().unwrap_or("-"))
        } else {
            let pid_idx = if cols.len() >= 7 { 6 } else { cols.len() - 1 };
            (cols[3], cols[pid_idx])
        };
        let port = local
            .rsplit(':')
            .next()
            .and_then(|p| p.parse::<u16>().ok());
        ports.push(json!({
            "proto": proto,
            "local_addr": local,
            "port": port,
            "process": proc_col,
        }));
    }
    ports.sort_by_key(|v| v["port"].as_u64().unwrap_or(99999));
    ports.dedup_by(|a, b| a["proto"] == b["proto"] && a["local_addr"] == b["local_addr"]);
    ports
}

pub async fn vps_overview_handler(
    State(state): State<AppState>,
    _user: AuthUser,
) -> impl IntoResponse {
    let raw_ports = match run_local("ss", &["-tulnp"], 5).await {
        Ok(o) => o,
        Err(_) => run_local("netstat", &["-tulnp"], 5).await.unwrap_or_default(),
    };
    let ports = parse_listening_ports(&raw_ports);

    let swaps_raw = run_ssh(&state.cfg, "cat /proc/swaps 2>/dev/null", true, 5)
        .await
        .unwrap_or_default();
    let swaps: Vec<Value> = swaps_raw
        .lines()
        .skip(1)
        .filter_map(|line| {
            let cols: Vec<&str> = line.split_whitespace().collect();
            if cols.len() < 5 {
                return None;
            }
            let size_kb: f64 = cols[2].parse().ok()?;
            let used_kb: f64 = cols[3].parse().ok()?;
            Some(json!({
                "filename": cols[0],
                "type": cols[1],
                "size_mb": round2(size_kb / 1024.0),
                "used_mb": round2(used_kb / 1024.0),
                "priority": cols[4],
            }))
        })
        .collect();

    let ts_status_raw = run_local("tailscale", &["status"], 5)
        .await
        .unwrap_or_default();
    let ts_peers: Vec<Value> = ts_status_raw
        .lines()
        .filter_map(|line| {
            let cols: Vec<&str> = line.split_whitespace().collect();
            if cols.len() < 4 || !cols[0].starts_with("100.") {
                return None;
            }
            Some(json!({
                "ip": cols[0],
                "host": cols[1],
                "os": cols[3],
                "status": cols[4..].join(" "),
            }))
        })
        .collect();
    let ts_funnel = run_local("tailscale", &["funnel", "status"], 5)
        .await
        .unwrap_or_else(|e| e);

    let tool_names = [
        "node", "npm", "python3", "git", "gh", "pm2", "tailscale", "tmux", "sqlite3", "nginx",
        "caddy", "rustc", "cargo", "go", "php",
    ];
    let mut tools = Vec::new();
    for t in tool_names {
        let installed = run_local("which", &[t], 2).await.is_ok();
        tools.push(json!({ "name": t, "installed": installed }));
    }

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

    Json(json!({
        "ok": true,
        "ports": ports,
        "swaps": swaps,
        "tailscale": {
            "peers": ts_peers,
            "funnel_status": ts_funnel.trim(),
        },
        "pm2": pm2,
        "tools": tools,
    }))
}

#[derive(Deserialize)]
pub struct Pm2LogsQuery {
    pub name: String,
    pub lines: Option<usize>,
}

fn read_tail_lines(path: &Path, max_lines: usize) -> String {
    let Ok(mut f) = fs::File::open(path) else {
        return String::new();
    };
    const MAX_TAIL_BYTES: u64 = 256 * 1024;
    if let Ok(meta) = f.metadata() {
        if meta.len() > MAX_TAIL_BYTES {
            let _ = f.seek(SeekFrom::End(-(MAX_TAIL_BYTES as i64)));
        }
    }
    let mut buf = Vec::new();
    if f.read_to_end(&mut buf).is_err() {
        return String::new();
    }
    let text = String::from_utf8_lossy(&buf);
    let all: Vec<&str> = text.lines().collect();
    let start = all.len().saturating_sub(max_lines);
    all[start..].join("\n")
}

pub async fn vps_pm2_logs_handler(
    Query(q): Query<Pm2LogsQuery>,
    user: AuthUser,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Operator) {
        return rej;
    }
    let name = q.name.trim();
    if name.is_empty()
        || name.len() > 64
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "Nama proses PM2 tidak valid." })),
        );
    }
    let lines = q.lines.unwrap_or(80).clamp(10, 250);
    let log_dir = PathBuf::from("/root/.pm2/logs");
    let out_path = log_dir.join(format!("{name}-out.log"));
    let err_path = log_dir.join(format!("{name}-error.log"));

    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "name": name,
            "lines": lines,
            "stdout": read_tail_lines(&out_path, lines),
            "stderr": read_tail_lines(&err_path, lines),
        })),
    )
}

#[derive(Deserialize)]
pub struct FunnelControlRequest {
    pub action: String, // "enable" | "off"
    pub port: Option<u16>,
    #[serde(default)]
    pub confirm: bool,
}

pub async fn vps_tailscale_funnel_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(payload): Json<FunnelControlRequest>,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Superadmin) {
        return rej;
    }
    if !payload.confirm {
        return (
            StatusCode::PRECONDITION_REQUIRED,
            Json(json!({
                "ok": false,
                "error": "Konfirmasi diperlukan untuk mengubah ekspos publik Tailscale Funnel (confirm: true)."
            })),
        );
    }

    let ip = extract_client_ip(&headers);
    let (res, target_desc) = match payload.action.as_str() {
        "enable" => {
            let Some(port) = payload.port else {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": "Field 'port' wajib diisi." })),
                );
            };
            if port <= 1024 || port == 8022 {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({
                        "ok": false,
                        "error": "Port harus > 1024 dan tidak boleh 8022 (SSH)."
                    })),
                );
            }
            let p_str = port.to_string();
            (
                run_local("tailscale", &["funnel", "--bg", &p_str], 15).await,
                format!("enable:{port}"),
            )
        }
        "off" => (
            run_local("tailscale", &["funnel", "reset"], 15).await,
            "reset".to_string(),
        ),
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "action harus 'enable' atau 'off'." })),
            )
        }
    };

    match res {
        Ok(out) => {
            if let Ok(conn) = state.db.lock() {
                record_audit(
                    &conn,
                    Some(user.id),
                    &user.username,
                    user.role.as_str(),
                    "vps:tailscale_funnel",
                    &target_desc,
                    "ok",
                    Some(out.trim()),
                    ip.as_deref(),
                );
            }
            (
                StatusCode::OK,
                Json(json!({ "ok": true, "target": target_desc, "output": out.trim() })),
            )
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": e })),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_in_memory;

    #[test]
    fn test_metrics_history_and_aggregation() {
        let conn = init_in_memory().unwrap();
        let base = now_unix() - 300;
        for i in 0..5 {
            let pt = MetricPoint {
                ts: base + i * 60,
                cpu_pct: 10.0 + (i as f64) * 5.0,
                ram_used_mb: 2000.0,
                ram_pct: 55.0,
                swap_used_mb: 900.0,
                disk_pct: 42.0,
                batt_pct: Some(79.0),
                batt_temp_c: Some(31.0),
                cpu_temp_c: Some(38.0),
                rx_kbps: 12.5,
                tx_kbps: 4.0,
            };
            insert_metric_sample(&conn, &pt).unwrap();
        }
        let rows = query_metric_samples(&conn, base - 10, 100).unwrap();
        assert_eq!(rows.len(), 5);
        let agg = aggregate_series(&rows.iter().map(|r| r.cpu_pct).collect::<Vec<_>>()).unwrap();
        assert_eq!(agg.min, 10.0);
        assert_eq!(agg.max, 30.0);
        assert_eq!(agg.avg, 20.0);
    }

    #[test]
    fn test_parse_listening_ports() {
        let sample = "Active Internet connections (only servers)\nProto Recv-Q Send-Q Local Address Foreign Address State PID/Program name\ntcp 0 0 0.0.0.0:8080 0.0.0.0:* LISTEN 6132/statmon-rust\ntcp 0 0 0.0.0.0:8022 0.0.0.0:* LISTEN 8487/sshd\n";
        let ports = parse_listening_ports(sample);
        assert_eq!(ports.len(), 2);
        assert_eq!(ports[0]["port"], 8022);
        assert_eq!(ports[1]["port"], 8080);
    }
}
