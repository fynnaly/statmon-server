mod android_ctl;
mod auth;
mod config;
mod db;
mod fs_manager;
mod ssh_bridge;
mod telemetry;
mod vps_analytics;

use auth::{require_role, AuthUser, LoginRateLimiter, Role};
use axum::{
    extract::{Query, Request, State},
    http::{header, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use config::Config;
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::json;
use std::{
    sync::{Arc, Mutex},
    time::Instant,
};
use telemetry::TelemetryCache;
use tower_http::services::ServeDir;

#[derive(Clone)]
pub struct AppState {
    pub cfg: Config,
    pub db: Arc<Mutex<Connection>>,
    pub rate_limiter: Arc<Mutex<LoginRateLimiter>>,
    pub telemetry_cache: Arc<Mutex<TelemetryCache>>,
    pub started_at: Instant,
}

async fn security_headers_middleware(req: Request, next: Next) -> Response {
    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("SAMEORIGIN"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("same-origin"),
    );
    resp
}

#[derive(Deserialize)]
struct AuditQuery {
    limit: Option<i64>,
}

async fn list_audit_handler(
    State(state): State<AppState>,
    Query(q): Query<AuditQuery>,
    user: AuthUser,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Operator) {
        return rej;
    }
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": "DB lock error" })),
            )
        }
    };
    match db::list_audit(&conn, q.limit.unwrap_or(50)) {
        Ok(rows) => (StatusCode::OK, Json(json!({ "ok": true, "entries": rows }))),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": e.to_string() })),
        ),
    }
}

async fn api_catalog_handler() -> impl IntoResponse {
    Json(json!({
        "service": "statmon-rust",
        "version": env!("CARGO_PKG_VERSION"),
        "endpoints": {
            "public": ["GET /api/health", "GET /api/setup", "POST /api/setup", "POST /api/auth/login"],
            "auth_users": ["GET /api/auth/me", "POST /api/auth/logout", "POST /api/auth/change-password", "GET /api/users", "POST /api/users", "POST /api/users/:id/:action", "GET /api/audit"],
            "analytics_vps": [
                "GET /api/stats/history?range=1h|6h|24h|7d",
                "GET /api/analytics/summary",
                "GET /api/vps/overview",
                "GET /api/vps/pm2-logs?name=...&lines=80",
                "POST /api/vps/tailscale/funnel"
            ],
            "telemetry": [
                "GET /api/system",
                "GET /api/android/battery",
                "GET /api/android/cpu",
                "GET /api/android/thermal",
                "GET /api/android/root",
                "GET /api/android/network",
                "GET /api/android/users-accounts",
                "GET /api/android/gesture",
                "GET /api/android/disk-breakdown",
                "GET /api/termux/status"
            ],
            "android_control": [
                "GET /api/android/apps",
                "GET /api/android/apps/running",
                "POST /api/android/apps/uad-sync",
                "POST /api/android/apps/action",
                "POST /api/android/cpu/governor",
                "POST /api/android/cpu/freq",
                "POST /api/android/gesture/exec",
                "POST /api/pm2/:name/:action"
            ],
            "filesystem_rbac": [
                "GET /api/fs/zones",
                "GET /api/fs/list?path=...",
                "GET /api/fs/read?path=...",
                "PUT /api/fs/write",
                "POST /api/fs/mkdir",
                "DELETE /api/fs/delete?path=..."
            ]
        }
    }))
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    let cfg = Config::from_env();

    if cfg.secret_key.len() < 16 {
        eprintln!(
            "[WARN] SECRET_KEY di .env kosong/pendek; set minimal 32 karakter acak untuk produksi."
        );
    }

    let conn = db::init_db(&cfg.db_path).expect("gagal menginisialisasi SQLite");
    let state = AppState {
        cfg: cfg.clone(),
        db: Arc::new(Mutex::new(conn)),
        rate_limiter: Arc::new(Mutex::new(LoginRateLimiter::new(10, 300))),
        telemetry_cache: Arc::new(Mutex::new(TelemetryCache::default())),
        started_at: Instant::now(),
    };

    vps_analytics::spawn_metrics_sampler(state.clone());

    let mut app = Router::new()
        // Public & Auth
        .route("/api", get(api_catalog_handler))
        .route("/api/health", get(telemetry::health_handler))
        .route("/api/setup", get(auth::get_setup_status).post(auth::post_setup))
        .route("/api/auth/login", post(auth::post_login))
        .route("/api/auth/logout", post(auth::post_logout))
        .route("/api/auth/me", get(auth::get_me))
        .route("/api/auth/change-password", post(auth::post_change_password))
        .route("/api/users", get(auth::list_users_handler).post(auth::create_user_handler))
        .route("/api/users/:id/:action", post(auth::toggle_user_active_handler))
        .route("/api/audit", get(list_audit_handler))
        // Analytics & VPS Operations
        .route("/api/stats/history", get(vps_analytics::stats_history_handler))
        .route("/api/analytics/summary", get(vps_analytics::analytics_summary_handler))
        .route("/api/vps/overview", get(vps_analytics::vps_overview_handler))
        .route("/api/vps/pm2-logs", get(vps_analytics::vps_pm2_logs_handler))
        .route("/api/vps/tailscale/funnel", post(vps_analytics::vps_tailscale_funnel_handler))
        // Telemetry (ARSITEKTUR.md §2–3)
        .route("/api/system", get(telemetry::system_handler))
        .route("/api/android/battery", get(telemetry::android_battery_handler))
        .route("/api/android/cpu", get(telemetry::android_cpu_handler))
        .route("/api/android/thermal", get(telemetry::android_thermal_handler))
        .route("/api/android/root", get(telemetry::android_root_handler))
        .route("/api/android/network", get(telemetry::android_network_handler))
        .route("/api/android/users-accounts", get(telemetry::android_users_accounts_handler))
        .route("/api/android/gesture", get(telemetry::android_gesture_handler))
        .route("/api/android/disk-breakdown", get(telemetry::android_disk_breakdown_handler))
        .route("/api/termux/status", get(telemetry::termux_status_handler))
        // Android App Manager, Hardware Control & PM2 (ARSITEKTUR.md §5–7)
        .route("/api/android/apps", get(android_ctl::list_android_apps_handler))
        .route("/api/android/apps/running", get(android_ctl::running_android_apps_handler))
        .route("/api/android/apps/uad-sync", post(android_ctl::sync_uad_handler))
        .route("/api/android/apps/action", post(android_ctl::android_app_action_handler))
        .route("/api/android/cpu/governor", post(android_ctl::cpu_governor_handler))
        .route("/api/android/cpu/freq", post(android_ctl::cpu_freq_handler))
        .route("/api/android/gesture/exec", post(android_ctl::gesture_exec_handler))
        .route("/api/pm2/:name/:action", post(android_ctl::pm2_action_handler))
        // Debian & Termux File Manager with RBAC (ARSITEKTUR.md §4)
        .route("/api/fs/zones", get(fs_manager::fs_zones_handler))
        .route("/api/fs/list", get(fs_manager::fs_list_handler))
        .route("/api/fs/read", get(fs_manager::fs_read_handler))
        .route("/api/fs/write", put(fs_manager::fs_write_handler))
        .route("/api/fs/mkdir", post(fs_manager::fs_mkdir_handler))
        .route("/api/fs/delete", delete(fs_manager::fs_delete_handler))
        .layer(middleware::from_fn(security_headers_middleware))
        .with_state(state);

    if cfg.frontend_dir.is_dir() {
        app = app.fallback_service(ServeDir::new(&cfg.frontend_dir));
    } else {
        app = app.route("/", get(api_catalog_handler));
    }

    let addr = format!("{}:{}", cfg.host, cfg.port);
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("gagal bind alamat server");
    println!(
        "statmon-rust v{} listening on http://{} (arch={}, ssh_port={})",
        env!("CARGO_PKG_VERSION"),
        addr,
        std::env::consts::ARCH,
        cfg.android_ssh_port
    );

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("server error");
}
