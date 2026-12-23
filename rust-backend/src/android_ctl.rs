use crate::{
    auth::{extract_client_ip, require_role, AuthUser, Role},
    db::{now_unix, record_audit},
    ssh_bridge::{run_local, run_ssh},
    telemetry::round2,
    AppState,
};
use axum::{
    extract::{Path as AxumPath, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// Tier 0: Server-Critical — HARD BLOCKED even for superadmin (stopping kills SSH/Debian/Magisk/ACC).
const TIER0_SERVER_CRITICAL: &[&str] = &[
    "com.termux",
    "com.termux.api",
    "com.termux.boot",
    "com.termux.x11",
    "com.topjohnwu.magisk",
    "mattecarra.accapp",
];

/// Tier 1: OS / Bootloop / Overheat-Critical (Unsafe) — HARD BLOCKED for disable & force-stop.
const TIER1_OS_CRITICAL: &[&str] = &[
    "android",
    "android.auto_generated_rro__",
    "com.android.defcontainer",
    "com.android.documentsui",
    "com.android.externalstorage",
    "com.android.inputdevices",
    "com.android.keychain",
    "com.android.location.fused",
    "com.android.packageinstaller",
    "com.android.phone",
    "com.android.providers.downloads",
    "com.android.providers.media",
    "com.android.providers.settings",
    "com.android.providers.telephony",
    "com.android.se",
    "com.android.server.telecom",
    "com.android.settings",
    "com.android.shell",
    "com.android.storagemanager",
    "com.android.systemui",
    "com.android.vpndialogs",
    "com.google.android.packageinstaller",
    "com.mediatek",
    "com.mediatek.batterywarning",
    "com.mediatek.gba",
    "com.mediatek.ims",
    "com.mediatek.location.lppe.main",
    "com.mediatek.location.mtknlp",
    "com.mediatek.nlpservice",
    "com.mediatek.providers.drm",
    "com.mediatek.schpwronoff",
    "com.mediatek.security",
    "com.mediatek.simprocessor",
    "com.mediatek.thermalmanager",
    "com.mediatek.wfo.impl",
    "com.transsion",
    "com.infinix",
    "com.transsion.XOSLauncher",
];

/// Tier 2: Expert / Advanced — impacts Google sync, Play Store, VPN, keyboard, OEM power management.
const TIER2_EXPERT: &[&str] = &[
    "com.android.bluetooth",
    "com.android.vending",
    "com.cloudflare.onedotonedotonedotone",
    "com.google.android.ext.services",
    "com.google.android.ext.shared",
    "com.google.android.gms",
    "com.google.android.gsf",
    "com.google.android.inputmethod.latin",
    "com.google.android.safetycore",
    "com.google.android.verifier",
    "com.kikaoem.qisiemoji.inputmethod.cy.se",
    "com.transsion.applock",
    "com.transsion.batterylab",
    "com.transsion.faceid",
    "com.transsion.phonemanager",
    "com.transsion.phonemaster",
    "com.transsion.policycenter",
    "com.transsion.powercenter",
    "moe.shizuku.privileged.api",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum SafetyTier {
    Tier0ServerCritical,
    Tier1OsCritical,
    Tier2Expert,
    Tier3Safe,
}

impl SafetyTier {
    pub fn code(&self) -> u8 {
        match self {
            SafetyTier::Tier0ServerCritical => 0,
            SafetyTier::Tier1OsCritical => 1,
            SafetyTier::Tier2Expert => 2,
            SafetyTier::Tier3Safe => 3,
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            SafetyTier::Tier0ServerCritical => "SERVER-CRITICAL (DILARANG)",
            SafetyTier::Tier1OsCritical => "UNSAFE / OS-CRITICAL",
            SafetyTier::Tier2Expert => "EXPERT / HATI-HATI",
            SafetyTier::Tier3Safe => "RECOMMENDED / SAFE",
        }
    }
}

pub fn is_valid_package_name(pkg: &str) -> bool {
    if pkg.is_empty() || pkg.len() > 128 {
        return false;
    }
    if pkg == "android" {
        return true;
    }
    if !pkg.contains('.') || pkg.starts_with('.') || pkg.ends_with('.') || pkg.contains("..") {
        return false;
    }
    pkg.chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

pub fn is_valid_service_component(comp: &str) -> bool {
    let Some((pkg, cls)) = comp.split_once('/') else {
        return false;
    };
    if !is_valid_package_name(pkg) || cls.is_empty() || cls.len() > 160 {
        return false;
    }
    cls.chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '$')
}

pub fn classify_package(pkg: &str, uad_removal: Option<&str>) -> SafetyTier {
    if TIER0_SERVER_CRITICAL.contains(&pkg) || pkg.starts_with("com.termux.") {
        return SafetyTier::Tier0ServerCritical;
    }
    if TIER1_OS_CRITICAL.contains(&pkg) {
        return SafetyTier::Tier1OsCritical;
    }
    if let Some(rem) = uad_removal {
        if rem.eq_ignore_ascii_case("unsafe") {
            return SafetyTier::Tier1OsCritical;
        }
        if rem.eq_ignore_ascii_case("expert") || rem.eq_ignore_ascii_case("advanced") {
            return SafetyTier::Tier2Expert;
        }
    }
    if TIER2_EXPERT.contains(&pkg) {
        return SafetyTier::Tier2Expert;
    }
    SafetyTier::Tier3Safe
}

#[derive(Debug, Clone)]
pub struct UadMeta {
    pub list_name: String,
    pub removal: String,
    pub description: String,
}

fn load_uad_map(conn: &Connection) -> HashMap<String, UadMeta> {
    let mut map = HashMap::new();
    let Ok(mut stmt) =
        conn.prepare("SELECT pkg, list_name, removal, description FROM uad_packages")
    else {
        return map;
    };
    if let Ok(rows) = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            UadMeta {
                list_name: r.get(1)?,
                removal: r.get(2)?,
                description: r.get(3)?,
            },
        ))
    }) {
        for r in rows.flatten() {
            map.insert(r.0, r.1);
        }
    }
    map
}

#[derive(Deserialize)]
pub struct AppsListQuery {
    pub filter: Option<String>, // "all" | "user" | "system" | "disabled" | "running"
    pub search: Option<String>,
}

pub async fn list_android_apps_handler(
    State(state): State<AppState>,
    Query(q): Query<AppsListQuery>,
    _user: AuthUser,
) -> impl IntoResponse {
    let script = concat!(
        "echo SEC_USER; pm list packages -3 -f 2>/dev/null | sort; ",
        "echo SEC_SYS; pm list packages -s -f 2>/dev/null | sort; ",
        "echo SEC_DIS; pm list packages -d 2>/dev/null | sort; ",
        "echo SEC_RUN; ps -A -o USER,PID,RSS,NAME 2>/dev/null | grep -E '^u0_|^system|^radio'"
    );

    let out = match run_ssh(&state.cfg, script, true, 15).await {
        Ok(o) => o,
        Err(err) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "ok": false, "error": err })),
            )
        }
    };

    let uad_map = state
        .db
        .lock()
        .map(|c| load_uad_map(&c))
        .unwrap_or_default();

    let mut section = "";
    let mut disabled_set: HashSet<String> = HashSet::new();
    let mut running_rss: HashMap<String, u64> = HashMap::new();
    let mut raw_pkgs: Vec<(String, String, bool)> = Vec::new(); // (pkg, apk_path, is_user)

    for line in out.lines() {
        let t = line.trim();
        match t {
            "SEC_USER" | "SEC_SYS" | "SEC_DIS" | "SEC_RUN" => {
                section = t;
                continue;
            }
            _ => {}
        }
        match section {
            "SEC_USER" | "SEC_SYS" => {
                if let Some(rest) = t.strip_prefix("package:") {
                    if let Some((apk, pkg)) = rest.rsplit_once('=') {
                        raw_pkgs.push((pkg.to_string(), apk.to_string(), section == "SEC_USER"));
                    }
                }
            }
            "SEC_DIS" => {
                if let Some(pkg) = t.strip_prefix("package:") {
                    disabled_set.insert(pkg.trim().to_string());
                }
            }
            "SEC_RUN" => {
                let cols: Vec<&str> = t.split_whitespace().collect();
                if cols.len() >= 4 {
                    if let Ok(rss_kb) = cols[2].parse::<u64>() {
                        let base_pkg = cols[3].split(':').next().unwrap_or(cols[3]);
                        *running_rss.entry(base_pkg.to_string()).or_insert(0) += rss_kb;
                    }
                }
            }
            _ => {}
        }
    }

    let filter = q.filter.as_deref().unwrap_or("all");
    let search_lower = q.search.as_deref().map(|s| s.to_ascii_lowercase());

    let mut apps: Vec<Value> = Vec::new();
    let mut counts = (0usize, 0usize, 0usize, 0usize); // total, user, system, disabled

    for (pkg, apk_path, is_user) in raw_pkgs {
        counts.0 += 1;
        if is_user {
            counts.1 += 1;
        } else {
            counts.2 += 1;
        }
        let is_disabled = disabled_set.contains(&pkg);
        if is_disabled {
            counts.3 += 1;
        }
        let rss_kb = running_rss.get(&pkg).copied().unwrap_or(0);
        let is_running = rss_kb > 0;

        let keep = match filter {
            "user" => is_user,
            "system" => !is_user,
            "disabled" => is_disabled,
            "running" => is_running,
            _ => true,
        };
        if !keep {
            continue;
        }
        if let Some(ref needle) = search_lower {
            if !pkg.to_ascii_lowercase().contains(needle) {
                continue;
            }
        }

        let uad = uad_map.get(&pkg);
        let tier = classify_package(&pkg, uad.map(|u| u.removal.as_str()));

        apps.push(json!({
            "package": pkg,
            "apk_path": apk_path,
            "category": if is_user { "third_party" } else { "system" },
            "enabled": !is_disabled,
            "running": is_running,
            "rss_mb": if is_running { Some(round2(rss_kb as f64 / 1024.0)) } else { None },
            "safety_tier": tier.code(),
            "safety_label": tier.label(),
            "uad": uad.map(|u| json!({
                "list": u.list_name,
                "removal": u.removal,
                "description": u.description,
            })),
        }));
    }

    apps.sort_by(|a, b| {
        let ra = a["rss_mb"].as_f64().unwrap_or(-1.0);
        let rb = b["rss_mb"].as_f64().unwrap_or(-1.0);
        rb.partial_cmp(&ra)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a["package"].as_str().cmp(&b["package"].as_str()))
    });

    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "summary": {
                "total": counts.0,
                "third_party": counts.1,
                "system": counts.2,
                "disabled": counts.3,
                "uad_entries_cached": uad_map.len(),
            },
            "returned": apps.len(),
            "apps": apps,
        })),
    )
}

pub async fn running_android_apps_handler(
    State(state): State<AppState>,
    _user: AuthUser,
) -> impl IntoResponse {
    let script = concat!(
        "echo FOCUS=$(dumpsys window windows 2>/dev/null | grep -m1 mCurrentFocus); ",
        "echo PROCS_BEGIN; ps -A -o USER,PID,RSS,NAME 2>/dev/null | grep -E '^u0_|^system|^radio' | sort -k3 -rn | head -n 40; ",
        "echo SVCS_BEGIN; dumpsys activity services 2>/dev/null | grep 'ServiceRecord{' | head -n 40"
    );

    match run_ssh(&state.cfg, script, true, 12).await {
        Ok(out) => {
            let focus = out
                .lines()
                .find_map(|l| l.strip_prefix("FOCUS="))
                .map(|s| s.trim().to_string());
            let mut mode = "";
            let mut procs = Vec::new();
            let mut services = Vec::new();
            for line in out.lines() {
                let t = line.trim();
                if t == "PROCS_BEGIN" || t == "SVCS_BEGIN" {
                    mode = t;
                    continue;
                }
                if mode == "PROCS_BEGIN" {
                    let cols: Vec<&str> = t.split_whitespace().collect();
                    if cols.len() >= 4 {
                        if let (Ok(pid), Ok(rss_kb)) =
                            (cols[1].parse::<i32>(), cols[2].parse::<u64>())
                        {
                            let base_pkg = cols[3].split(':').next().unwrap_or(cols[3]);
                            let tier = classify_package(base_pkg, None);
                            procs.push(json!({
                                "user": cols[0],
                                "pid": pid,
                                "rss_mb": round2(rss_kb as f64 / 1024.0),
                                "name": cols[3],
                                "safety_tier": tier.code(),
                                "safety_label": tier.label(),
                            }));
                        }
                    }
                } else if mode == "SVCS_BEGIN" && t.contains("ServiceRecord{") {
                    services.push(t.to_string());
                }
            }
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "focused_window": focus,
                    "processes": procs,
                    "services": services,
                })),
            )
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

/// Syncs official UAD-ng `uad_lists.json` from GitHub into SQLite via local `curl` (no TLS crate bloat).
pub async fn sync_uad_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Operator) {
        return rej;
    }
    let ip = extract_client_ip(&headers);
    let url = state.cfg.uad_json_url.clone();

    let raw = match run_local("curl", &["-fsSL", "--max-time", "30", &url], 35).await {
        Ok(body) => body,
        Err(err) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "ok": false, "error": format!("Gagal unduh uad_lists.json: {err}") })),
            )
        }
    };

    let parsed: HashMap<String, Value> = match serde_json::from_str(&raw) {
        Ok(v) => v,
        Err(err) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "ok": false, "error": format!("JSON UAD-ng tidak valid: {err}") })),
            )
        }
    };

    let now = now_unix();
    let mut inserted = 0usize;
    {
        let mut conn = match state.db.lock() {
            Ok(c) => c,
            Err(_) => {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "ok": false, "error": "DB lock error" })),
                )
            }
        };
        if let Ok(tx) = conn.transaction() {
            {
                let mut stmt = match tx.prepare(
                    "INSERT INTO uad_packages (pkg, list_name, removal, description, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(pkg) DO UPDATE SET
                       list_name=excluded.list_name,
                       removal=excluded.removal,
                       description=excluded.description,
                       updated_at=excluded.updated_at",
                ) {
                    Ok(s) => s,
                    Err(e) => {
                        return (
                            StatusCode::INTERNAL_SERVER_ERROR,
                            Json(json!({ "ok": false, "error": e.to_string() })),
                        )
                    }
                };
                for (pkg, info) in &parsed {
                    let list_name = info["list"].as_str().unwrap_or("Unknown");
                    let removal = info["removal"].as_str().unwrap_or("Unlisted");
                    let desc = info["description"].as_str().unwrap_or("");
                    if stmt
                        .execute(params![pkg, list_name, removal, desc, now])
                        .is_ok()
                    {
                        inserted += 1;
                    }
                }
            }
            let _ = tx.commit();
        }
        record_audit(
            &conn,
            Some(user.id),
            &user.username,
            user.role.as_str(),
            "android:uad_sync",
            &url,
            "ok",
            Some(&format!("{inserted} packages synced")),
            ip.as_deref(),
        );
    }

    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "synced_packages": inserted,
            "source": url,
        })),
    )
}

#[derive(Deserialize)]
pub struct AppActionRequest {
    pub action: String, // "kill" | "force-stop" | "stopservice" | "disable" | "enable" | "clean-ram-gentle"
    pub package: Option<String>,
    pub service: Option<String>,
    #[serde(default)]
    pub confirm: bool,
    #[serde(default)]
    pub exclude: Vec<String>,
}

pub fn check_app_action_policy(
    role: Role,
    action: &str,
    pkg: &str,
    tier: SafetyTier,
    confirm: bool,
) -> Result<(), (StatusCode, String)> {
    // Tier 0 is ALWAYS HARD BLOCKED even for superadmin
    if tier == SafetyTier::Tier0ServerCritical {
        return Err((
            StatusCode::FORBIDDEN,
            format!(
                "DITOLAK (Tier 0 SERVER-CRITICAL): '{pkg}' menjaga koneksi server/SSH/Magisk/ACC dan tidak boleh dihentikan lewat API."
            ),
        ));
    }

    // Tier 1 is HARD BLOCKED for disable & force-stop (bootloop/overheat risk)
    if tier == SafetyTier::Tier1OsCritical && matches!(action, "disable" | "force-stop") {
        return Err((
            StatusCode::FORBIDDEN,
            format!(
                "DITOLAK (Tier 1 UNSAFE / OS-CRITICAL): '{pkg}' adalah komponen inti OS/hardware; '{action}' berisiko bootloop/overheat."
            ),
        ));
    }

    // Enable is safe for superadmin (recovery)
    if action == "enable" {
        if role != Role::Superadmin {
            return Err((
                StatusCode::FORBIDDEN,
                "Hanya superadmin yang dapat mengaktifkan kembali paket.".to_string(),
            ));
        }
        return Ok(());
    }

    match tier {
        SafetyTier::Tier2Expert => {
            if role != Role::Superadmin {
                return Err((
                    StatusCode::FORBIDDEN,
                    format!(
                        "Paket Tier 2 ('{pkg}') hanya boleh dikontrol oleh superadmin."
                    ),
                ));
            }
            if !confirm {
                return Err((
                    StatusCode::PRECONDITION_REQUIRED,
                    format!(
                        "Konfirmasi 2 langkah diperlukan: '{pkg}' berstatus Tier 2 (EXPERT/HATI-HATI). Kirim ulang dengan confirm: true."
                    ),
                ));
            }
        }
        SafetyTier::Tier3Safe => {
            if action == "disable" {
                if role != Role::Superadmin {
                    return Err((
                        StatusCode::FORBIDDEN,
                        "Aksi 'disable' persisten hanya untuk superadmin.".to_string(),
                    ));
                }
                if !confirm {
                    return Err((
                        StatusCode::PRECONDITION_REQUIRED,
                        format!(
                            "Aksi 'disable' bersifat persisten lintas reboot untuk '{pkg}'. Kirim ulang dengan confirm: true."
                        ),
                    ));
                }
            } else if !role.is_at_least(Role::Operator) {
                return Err((
                    StatusCode::FORBIDDEN,
                    "Minimal role operator diperlukan untuk menghentikan aplikasi Tier 3.".to_string(),
                ));
            }
        }
        SafetyTier::Tier1OsCritical => {
            if role != Role::Superadmin || !confirm {
                return Err((
                    StatusCode::FORBIDDEN,
                    format!("Aksi pada paket Tier 1 ('{pkg}') ditolak."),
                ));
            }
        }
        SafetyTier::Tier0ServerCritical => unreachable!(),
    }

    Ok(())
}

pub async fn android_app_action_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(payload): Json<AppActionRequest>,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Operator) {
        return rej;
    }
    let ip = extract_client_ip(&headers);

    if payload.action == "clean-ram-gentle" {
        // Runs gentle `am kill` only on running Tier 3 apps, excluding foreground focused app + explicit excludes
        let inspect = concat!(
            "echo FOCUS=$(dumpsys window windows 2>/dev/null | grep -m1 mCurrentFocus); ",
            "ps -A -o USER,NAME 2>/dev/null | grep '^u0_' | grep -v '^u0_a138' | awk '{print $2}' | cut -d: -f1 | sort -u"
        );
        let out = match run_ssh(&state.cfg, inspect, true, 10).await {
            Ok(o) => o,
            Err(e) => {
                return (
                    StatusCode::BAD_GATEWAY,
                    Json(json!({ "ok": false, "error": e })),
                )
            }
        };
        let focus_line = out.lines().find(|l| l.starts_with("FOCUS=")).unwrap_or("");
        let excludes: HashSet<String> = payload.exclude.iter().cloned().collect();
        let uad_map = state
            .db
            .lock()
            .map(|c| load_uad_map(&c))
            .unwrap_or_default();

        let mut targets = Vec::new();
        let mut skipped = Vec::new();
        for line in out.lines().filter(|l| !l.starts_with("FOCUS=")) {
            let pkg = line.trim();
            if !is_valid_package_name(pkg) {
                continue;
            }
            if focus_line.contains(pkg) || excludes.contains(pkg) {
                skipped.push(pkg.to_string());
                continue;
            }
            let uad_rem = uad_map.get(pkg).map(|u| u.removal.as_str());
            if classify_package(pkg, uad_rem) == SafetyTier::Tier3Safe {
                targets.push(pkg.to_string());
            } else {
                skipped.push(pkg.to_string());
            }
        }

        if !targets.is_empty() {
            let cmd = targets
                .iter()
                .map(|p| format!("am kill {p}"))
                .collect::<Vec<_>>()
                .join("; ");
            let _ = run_ssh(&state.cfg, &cmd, true, 15).await;
        }
        if let Ok(conn) = state.db.lock() {
            record_audit(
                &conn,
                Some(user.id),
                &user.username,
                user.role.as_str(),
                "android:clean_ram_gentle",
                &format!("{} pkgs", targets.len()),
                "ok",
                Some(&targets.join(",")),
                ip.as_deref(),
            );
        }
        return (
            StatusCode::OK,
            Json(json!({
                "ok": true,
                "action": "clean-ram-gentle",
                "killed_gentle": targets,
                "skipped_protected": skipped,
            })),
        );
    }

    let action = payload.action.as_str();
    let (pkg, cmd) = match action {
        "kill" | "force-stop" | "disable" | "enable" => {
            let Some(ref p) = payload.package else {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": "Field 'package' wajib diisi." })),
                );
            };
            if !is_valid_package_name(p) {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": format!("Nama paket tidak valid: '{p}'") })),
                );
            }
            let c = match action {
                "kill" => format!("am kill {p}"),
                "force-stop" => format!("am force-stop {p}"),
                "disable" => format!("pm disable-user --user 0 {p}"),
                "enable" => format!("pm enable {p}"),
                _ => unreachable!(),
            };
            (p.clone(), c)
        }
        "stopservice" => {
            let Some(ref svc) = payload.service else {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": "Field 'service' (pkg/Class) wajib diisi." })),
                );
            };
            if !is_valid_service_component(svc) {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": format!("Komponen service tidak valid: '{svc}'") })),
                );
            }
            let p = svc.split('/').next().unwrap_or("").to_string();
            (p, format!("am stopservice {svc}"))
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({
                    "ok": false,
                    "error": "Aksi tidak didukung. Gunakan: kill, force-stop, stopservice, disable, enable, clean-ram-gentle."
                })),
            )
        }
    };

    let uad_rem = state
        .db
        .lock()
        .ok()
        .and_then(|c| load_uad_map(&c).get(&pkg).map(|u| u.removal.clone()));
    let tier = classify_package(&pkg, uad_rem.as_deref());

    if let Err((code, msg)) = check_app_action_policy(user.role, action, &pkg, tier, payload.confirm)
    {
        if let Ok(conn) = state.db.lock() {
            record_audit(
                &conn,
                Some(user.id),
                &user.username,
                user.role.as_str(),
                &format!("android:{action}"),
                &pkg,
                "blocked",
                Some(&msg),
                ip.as_deref(),
            );
        }
        return (
            code,
            Json(json!({
                "ok": false,
                "error": msg,
                "safety_tier": tier.code(),
                "safety_label": tier.label(),
            })),
        );
    }

    match run_ssh(&state.cfg, &cmd, true, 12).await {
        Ok(out) => {
            if let Ok(conn) = state.db.lock() {
                record_audit(
                    &conn,
                    Some(user.id),
                    &user.username,
                    user.role.as_str(),
                    &format!("android:{action}"),
                    &pkg,
                    "ok",
                    Some(out.trim()),
                    ip.as_deref(),
                );
            }
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "action": action,
                    "package": pkg,
                    "safety_tier": tier.code(),
                    "output": out.trim(),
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
pub struct CpuGovernorRequest {
    pub governor: String,
    pub policy: Option<String>, // "all" | "0" | "4"
}

pub async fn cpu_governor_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(payload): Json<CpuGovernorRequest>,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Superadmin) {
        return rej;
    }
    let gov = payload.governor.trim();
    if gov.is_empty() || !gov.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_') {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "Nama governor tidak valid." })),
        );
    }

    // Read live whitelist from scaling_available_governors before writing
    let avail = match run_ssh(
        &state.cfg,
        "cat /sys/devices/system/cpu/cpufreq/policy0/scaling_available_governors",
        true,
        8,
    )
    .await
    {
        Ok(s) => s,
        Err(e) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };
    let whitelist: Vec<&str> = avail.split_whitespace().collect();
    if !whitelist.contains(&gov) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "ok": false,
                "error": format!("Governor '{gov}' tidak ada di whitelist: {whitelist:?}")
            })),
        );
    }

    let cmd = match payload.policy.as_deref().unwrap_or("all") {
        "0" => format!("echo {gov} > /sys/devices/system/cpu/cpufreq/policy0/scaling_governor"),
        "4" => format!("echo {gov} > /sys/devices/system/cpu/cpufreq/policy4/scaling_governor"),
        "all" => format!(
            "echo {gov} > /sys/devices/system/cpu/cpufreq/policy0/scaling_governor && echo {gov} > /sys/devices/system/cpu/cpufreq/policy4/scaling_governor"
        ),
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "Policy harus '0', '4', atau 'all'." })),
            )
        }
    };

    let ip = extract_client_ip(&headers);
    match run_ssh(&state.cfg, &cmd, true, 8).await {
        Ok(_) => {
            if let Ok(conn) = state.db.lock() {
                record_audit(
                    &conn,
                    Some(user.id),
                    &user.username,
                    user.role.as_str(),
                    "cpu:governor",
                    payload.policy.as_deref().unwrap_or("all"),
                    "ok",
                    Some(gov),
                    ip.as_deref(),
                );
            }
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "governor": gov,
                    "warning": "Perubahan hilang setelah reboot dan dapat di-override thermal MediaTek."
                })),
            )
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": e })),
        ),
    }
}

#[derive(Deserialize)]
pub struct CpuFreqRequest {
    pub policy: u8, // 0 or 4
    pub kind: String, // "min" | "max"
    pub freq_khz: u64,
}

pub async fn cpu_freq_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(payload): Json<CpuFreqRequest>,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Superadmin) {
        return rej;
    }
    if payload.policy != 0 && payload.policy != 4 {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "Policy harus 0 atau 4." })),
        );
    }
    let file = match payload.kind.as_str() {
        "min" => "scaling_min_freq",
        "max" => "scaling_max_freq",
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "kind harus 'min' atau 'max'." })),
            )
        }
    };

    let p = payload.policy;
    let bounds_cmd = format!(
        "cat /sys/devices/system/cpu/cpufreq/policy{p}/cpuinfo_min_freq; cat /sys/devices/system/cpu/cpufreq/policy{p}/cpuinfo_max_freq"
    );
    let bounds = match run_ssh(&state.cfg, &bounds_cmd, true, 8).await {
        Ok(s) => s,
        Err(e) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };
    let nums: Vec<u64> = bounds
        .lines()
        .filter_map(|l| l.trim().parse::<u64>().ok())
        .collect();
    if nums.len() < 2 || payload.freq_khz < nums[0] || payload.freq_khz > nums[1] {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "ok": false,
                "error": format!("freq_khz {} di luar batas hardware {:?}", payload.freq_khz, nums)
            })),
        );
    }

    let cmd = format!(
        "echo {} > /sys/devices/system/cpu/cpufreq/policy{p}/{file}",
        payload.freq_khz
    );
    let ip = extract_client_ip(&headers);
    match run_ssh(&state.cfg, &cmd, true, 8).await {
        Ok(_) => {
            if let Ok(conn) = state.db.lock() {
                record_audit(
                    &conn,
                    Some(user.id),
                    &user.username,
                    user.role.as_str(),
                    "cpu:freq",
                    &format!("policy{p}/{file}"),
                    "ok",
                    Some(&payload.freq_khz.to_string()),
                    ip.as_deref(),
                );
            }
            (
                StatusCode::OK,
                Json(json!({ "ok": true, "policy": p, "kind": payload.kind, "freq_khz": payload.freq_khz })),
            )
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": e })),
        ),
    }
}

#[derive(Deserialize)]
pub struct GestureExecRequest {
    pub action: String, // "tap" | "swipe" | "keyevent"
    pub x1: Option<u32>,
    pub y1: Option<u32>,
    pub x2: Option<u32>,
    pub y2: Option<u32>,
    pub duration_ms: Option<u32>,
    pub keycode: Option<u32>,
}

const ALLOWED_KEYCODES: &[u32] = &[3, 4, 24, 25, 26, 82, 187, 223, 224];

pub fn build_gesture_command(req: &GestureExecRequest) -> Result<String, String> {
    let check_xy = |x: u32, y: u32| -> Result<(), String> {
        if x > 720 || y > 1600 {
            return Err(format!("Koordinat ({x},{y}) di luar layar 720x1600."));
        }
        Ok(())
    };
    match req.action.as_str() {
        "tap" => {
            let (Some(x), Some(y)) = (req.x1, req.y1) else {
                return Err("x1 dan y1 wajib diisi untuk tap.".to_string());
            };
            check_xy(x, y)?;
            Ok(format!("input tap {x} {y}"))
        }
        "swipe" => {
            let (Some(x1), Some(y1), Some(x2), Some(y2)) = (req.x1, req.y1, req.x2, req.y2) else {
                return Err("x1, y1, x2, y2 wajib diisi untuk swipe.".to_string());
            };
            check_xy(x1, y1)?;
            check_xy(x2, y2)?;
            let dur = req.duration_ms.unwrap_or(300).clamp(50, 3000);
            Ok(format!("input swipe {x1} {y1} {x2} {y2} {dur}"))
        }
        "keyevent" => {
            let Some(code) = req.keycode else {
                return Err("keycode wajib diisi.".to_string());
            };
            if !ALLOWED_KEYCODES.contains(&code) {
                return Err(format!(
                    "keycode {code} tidak di whitelist {ALLOWED_KEYCODES:?}."
                ));
            }
            Ok(format!("input keyevent {code}"))
        }
        _ => Err("action harus 'tap', 'swipe', atau 'keyevent'.".to_string()),
    }
}

pub async fn gesture_exec_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(payload): Json<GestureExecRequest>,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Superadmin) {
        return rej;
    }
    let cmd = match build_gesture_command(&payload) {
        Ok(c) => c,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };

    let ip = extract_client_ip(&headers);
    match run_ssh(&state.cfg, &cmd, true, 10).await {
        Ok(_) => {
            if let Ok(conn) = state.db.lock() {
                record_audit(
                    &conn,
                    Some(user.id),
                    &user.username,
                    user.role.as_str(),
                    "android:gesture",
                    &payload.action,
                    "ok",
                    Some(&cmd),
                    ip.as_deref(),
                );
            }
            (StatusCode::OK, Json(json!({ "ok": true, "executed": cmd })))
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": e })),
        ),
    }
}

#[derive(Deserialize)]
pub struct Pm2ActionQuery {
    #[serde(default)]
    pub confirm: bool,
}

pub async fn pm2_action_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    AxumPath((name, action)): AxumPath<(String, String)>,
    Query(q): Query<Pm2ActionQuery>,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Operator) {
        return rej;
    }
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
    if !matches!(action.as_str(), "restart" | "reload" | "stop" | "start") {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "Aksi PM2 harus start, stop, restart, atau reload." })),
        );
    }
    if name == "start-ts" && action == "stop" && !q.confirm {
        return (
            StatusCode::PRECONDITION_REQUIRED,
            Json(json!({
                "ok": false,
                "error": "Menghentikan 'start-ts' (Tailscale) dapat memutus akses jarak jauh. Tambahkan ?confirm=true."
            })),
        );
    }

    let ip = extract_client_ip(&headers);
    match run_local("pm2", &[action.as_str(), name.as_str()], 15).await {
        Ok(out) => {
            if let Ok(conn) = state.db.lock() {
                record_audit(
                    &conn,
                    Some(user.id),
                    &user.username,
                    user.role.as_str(),
                    &format!("pm2:{action}"),
                    &name,
                    "ok",
                    None,
                    ip.as_deref(),
                );
            }
            (
                StatusCode::OK,
                Json(json!({ "ok": true, "name": name, "action": action, "output": out.trim() })),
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

    #[test]
    fn test_tier0_hard_blocked_even_for_superadmin() {
        for pkg in ["com.termux", "com.termux.api", "com.topjohnwu.magisk", "mattecarra.accapp"] {
            let tier = classify_package(pkg, Some("Recommended"));
            assert_eq!(tier, SafetyTier::Tier0ServerCritical);
            let res = check_app_action_policy(Role::Superadmin, "force-stop", pkg, tier, true);
            assert!(res.is_err());
        }
    }

    #[test]
    fn test_tier1_hard_blocked_for_disable_and_force_stop() {
        for pkg in ["android", "com.android.systemui", "com.mediatek.thermalmanager"] {
            let tier = classify_package(pkg, None);
            assert_eq!(tier, SafetyTier::Tier1OsCritical);
            assert!(check_app_action_policy(Role::Superadmin, "disable", pkg, tier, true).is_err());
            assert!(check_app_action_policy(Role::Superadmin, "force-stop", pkg, tier, true).is_err());
        }
    }

    #[test]
    fn test_tier2_requires_superadmin_and_confirm() {
        let tier = classify_package("com.google.android.gms", Some("Expert"));
        assert_eq!(tier, SafetyTier::Tier2Expert);
        assert!(check_app_action_policy(Role::Operator, "force-stop", "com.google.android.gms", tier, true).is_err());
        assert!(check_app_action_policy(Role::Superadmin, "force-stop", "com.google.android.gms", tier, false).is_err());
        assert!(check_app_action_policy(Role::Superadmin, "force-stop", "com.google.android.gms", tier, true).is_ok());
    }

    #[test]
    fn test_tier3_operator_can_force_stop_but_not_disable() {
        let tier = classify_package("com.google.android.calendar", Some("Recommended"));
        assert_eq!(tier, SafetyTier::Tier3Safe);
        assert!(check_app_action_policy(Role::Operator, "force-stop", "com.google.android.calendar", tier, false).is_ok());
        assert!(check_app_action_policy(Role::Operator, "disable", "com.google.android.calendar", tier, true).is_err());
        assert!(check_app_action_policy(Role::Superadmin, "disable", "com.google.android.calendar", tier, true).is_ok());
    }

    #[test]
    fn test_gesture_bounds_validation() {
        let ok_tap = GestureExecRequest {
            action: "tap".into(),
            x1: Some(360),
            y1: Some(800),
            x2: None,
            y2: None,
            duration_ms: None,
            keycode: None,
        };
        assert_eq!(build_gesture_command(&ok_tap).unwrap(), "input tap 360 800");

        let bad_tap = GestureExecRequest {
            x1: Some(900),
            ..ok_tap
        };
        assert!(build_gesture_command(&bad_tap).is_err());
    }
}
