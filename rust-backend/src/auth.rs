use crate::{
    db::{now_unix, record_audit},
    AppState,
};
use argon2::{
    password_hash::{
        rand_core::{OsRng, RngCore},
        PasswordHash, PasswordHasher, PasswordVerifier, SaltString,
    },
    Argon2,
};
use axum::{
    async_trait,
    extract::{FromRequestParts, Path as AxumPath, State},
    http::{header, request::Parts, HeaderMap, HeaderValue, StatusCode},
    response::IntoResponse,
    Json,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::HashMap;

pub const SESSION_COOKIE_NAME: &str = "statmon_session";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Viewer,
    Developer,
    Operator,
    Superadmin,
}

impl Role {
    pub fn as_str(&self) -> &'static str {
        match self {
            Role::Viewer => "viewer",
            Role::Developer => "developer",
            Role::Operator => "operator",
            Role::Superadmin => "superadmin",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "viewer" => Some(Role::Viewer),
            "developer" => Some(Role::Developer),
            "operator" => Some(Role::Operator),
            "superadmin" | "admin" => Some(Role::Superadmin),
            _ => None,
        }
    }

    pub fn is_at_least(&self, min: Role) -> bool {
        let rank = |r: Role| match r {
            Role::Viewer => 0,
            Role::Developer => 1,
            Role::Operator => 2,
            Role::Superadmin => 3,
        };
        rank(*self) >= rank(min)
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct AuthUser {
    pub id: i64,
    pub username: String,
    pub role: Role,
    pub allowed_dir: Option<String>,
    pub is_active: bool,
}

pub struct LoginRateLimiter {
    attempts: HashMap<String, Vec<i64>>,
    max_attempts: usize,
    window_secs: i64,
}

impl LoginRateLimiter {
    pub fn new(max_attempts: usize, window_secs: i64) -> Self {
        Self {
            attempts: HashMap::new(),
            max_attempts,
            window_secs,
        }
    }

    pub fn check_and_record(&mut self, key: &str, now: i64) -> bool {
        let entry = self.attempts.entry(key.to_string()).or_default();
        entry.retain(|&ts| now - ts <= self.window_secs);
        if entry.len() >= self.max_attempts {
            return false;
        }
        entry.push(now);
        true
    }

    pub fn reset(&mut self, key: &str) {
        self.attempts.remove(key);
    }
}

pub fn hash_password(password: &str) -> Result<String, String> {
    if password.len() < 8 {
        return Err("Password minimal 8 karakter.".to_string());
    }
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("gagal hash password: {e}"))
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    let parsed = match PasswordHash::new(hash) {
        Ok(h) => h,
        Err(_) => return false,
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

pub fn generate_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub fn hash_token(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn validate_username(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.len() < 3 || trimmed.len() > 32 {
        return Err("Username harus 3..32 karakter.".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
    {
        return Err("Username hanya boleh huruf, angka, '_', '-', '.'.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn count_users(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))
}

pub fn create_user_record(
    conn: &Connection,
    username: &str,
    password: &str,
    role: Role,
    allowed_dir: Option<&str>,
) -> Result<AuthUser, String> {
    let uname = validate_username(username)?;
    let pw_hash = hash_password(password)?;
    let created_at = now_unix();
    conn.execute(
        "INSERT INTO users (username, password_hash, role, allowed_dir, is_active, created_at)
         VALUES (?1, ?2, ?3, ?4, 1, ?5)",
        params![uname, pw_hash, role.as_str(), allowed_dir, created_at],
    )
    .map_err(|e| format!("gagal membuat user (mungkin sudah ada): {e}"))?;
    let id = conn.last_insert_rowid();
    Ok(AuthUser {
        id,
        username: uname,
        role,
        allowed_dir: allowed_dir.map(|s| s.to_string()),
        is_active: true,
    })
}

pub fn create_session(
    conn: &Connection,
    user_id: i64,
    ttl_secs: i64,
    ip: Option<&str>,
) -> Result<(String, String), String> {
    let raw_token = generate_token();
    let token_hash = hash_token(&raw_token);
    let sid = generate_token()[..24].to_string();
    let now = now_unix();
    let exp = now + ttl_secs;
    conn.execute(
        "INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, ip)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![sid, user_id, token_hash, now, exp, ip],
    )
    .map_err(|e| format!("gagal membuat sesi: {e}"))?;
    Ok((sid, raw_token))
}

pub fn lookup_user_by_token(conn: &Connection, raw_token: &str) -> Option<AuthUser> {
    let th = hash_token(raw_token);
    let now = now_unix();
    let row: Option<(i64, String, String, Option<String>, i64)> = conn
        .query_row(
            "SELECT u.id, u.username, u.role, u.allowed_dir, u.is_active
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND u.is_active = 1",
            params![th, now],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .ok()
        .flatten();

    let (id, username, role_str, allowed_dir, is_active) = row?;
    let role = Role::parse(&role_str)?;
    Some(AuthUser {
        id,
        username,
        role,
        allowed_dir,
        is_active: is_active == 1,
    })
}

pub fn extract_token_from_headers(headers: &HeaderMap) -> Option<String> {
    if let Some(auth) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(tok) = auth.strip_prefix("Bearer ").or_else(|| auth.strip_prefix("bearer ")) {
            let trimmed = tok.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    if let Some(cookie_hdr) = headers.get(header::COOKIE).and_then(|v| v.to_str().ok()) {
        for part in cookie_hdr.split(';') {
            if let Some((k, v)) = part.trim().split_once('=') {
                if k.trim() == SESSION_COOKIE_NAME && !v.trim().is_empty() {
                    return Some(v.trim().to_string());
                }
            }
        }
    }
    None
}

pub fn extract_client_ip(headers: &HeaderMap) -> Option<String> {
    headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[async_trait]
impl FromRequestParts<AppState> for AuthUser {
    type Rejection = (StatusCode, Json<serde_json::Value>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = extract_token_from_headers(&parts.headers).ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "ok": false, "error": "Autentikasi diperlukan." })),
            )
        })?;

        let conn = state.db.lock().map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": "Database lock error" })),
            )
        })?;

        lookup_user_by_token(&conn, &token).ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "ok": false, "error": "Sesi tidak valid atau sudah berakhir." })),
            )
        })
    }
}

pub fn require_role(user: &AuthUser, min: Role) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    if !user.role.is_at_least(min) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({
                "ok": false,
                "error": format!(
                    "Izin ditolak: aksi ini membutuhkan role minimal '{}', role Anda '{}'.",
                    min.as_str(),
                    user.role.as_str()
                )
            })),
        ));
    }
    Ok(())
}

fn build_session_cookie(token: &str, max_age: i64, secure: bool) -> String {
    let sec = if secure { "; Secure" } else { "" };
    format!(
        "{SESSION_COOKIE_NAME}={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={max_age}{sec}"
    )
}

#[derive(Deserialize)]
pub struct SetupRequest {
    pub username: String,
    pub password: String,
}

#[derive(Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Deserialize)]
pub struct CreateUserRequest {
    pub username: String,
    pub password: String,
    pub role: String,
    pub allowed_dir: Option<String>,
}

pub async fn get_setup_status(State(state): State<AppState>) -> impl IntoResponse {
    let needs_setup = state
        .db
        .lock()
        .ok()
        .and_then(|c| count_users(&c).ok())
        .map(|n| n == 0)
        .unwrap_or(false);
    Json(json!({
        "setup_required": needs_setup,
        "roles": ["viewer", "developer", "operator", "superadmin"]
    }))
}

pub async fn post_setup(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<SetupRequest>,
) -> impl IntoResponse {
    let ip = extract_client_ip(&headers);
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                HeaderMap::new(),
                Json(json!({ "ok": false, "error": "DB lock error" })),
            )
        }
    };

    if count_users(&conn).unwrap_or(1) > 0 {
        return (
            StatusCode::CONFLICT,
            HeaderMap::new(),
            Json(json!({ "ok": false, "error": "Setup awal sudah selesai." })),
        );
    }

    let user = match create_user_record(
        &conn,
        &payload.username,
        &payload.password,
        Role::Superadmin,
        None,
    ) {
        Ok(u) => u,
        Err(err) => {
            return (
                StatusCode::BAD_REQUEST,
                HeaderMap::new(),
                Json(json!({ "ok": false, "error": err })),
            )
        }
    };

    let (_, token) = match create_session(&conn, user.id, state.cfg.session_ttl_secs, ip.as_deref()) {
        Ok(s) => s,
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                HeaderMap::new(),
                Json(json!({ "ok": false, "error": err })),
            )
        }
    };

    record_audit(
        &conn,
        Some(user.id),
        &user.username,
        user.role.as_str(),
        "setup:init",
        &user.username,
        "ok",
        Some("initial superadmin created"),
        ip.as_deref(),
    );

    let mut resp_headers = HeaderMap::new();
    if let Ok(val) = HeaderValue::from_str(&build_session_cookie(
        &token,
        state.cfg.session_ttl_secs,
        state.cfg.cookie_secure,
    )) {
        resp_headers.insert(header::SET_COOKIE, val);
    }

    (
        StatusCode::CREATED,
        resp_headers,
        Json(json!({ "ok": true, "user": user, "token": token })),
    )
}

pub async fn post_login(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<LoginRequest>,
) -> impl IntoResponse {
    let ip = extract_client_ip(&headers);
    let rate_key = format!("{}:{}", ip.as_deref().unwrap_or("local"), payload.username.trim());
    {
        let mut limiter = state.rate_limiter.lock().unwrap();
        if !limiter.check_and_record(&rate_key, now_unix()) {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                HeaderMap::new(),
                Json(json!({ "ok": false, "error": "Terlalu banyak percobaan login. Coba lagi nanti." })),
            );
        }
    }

    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                HeaderMap::new(),
                Json(json!({ "ok": false, "error": "DB lock error" })),
            )
        }
    };

    let found: Option<(i64, String, String, String, Option<String>, i64)> = conn
        .query_row(
            "SELECT id, username, password_hash, role, allowed_dir, is_active
             FROM users WHERE username = ?1",
            params![payload.username.trim()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .optional()
        .ok()
        .flatten();

    let Some((id, username, pw_hash, role_str, allowed_dir, is_active)) = found else {
        record_audit(
            &conn,
            None,
            payload.username.trim(),
            "unknown",
            "auth:login",
            payload.username.trim(),
            "denied",
            Some("user not found"),
            ip.as_deref(),
        );
        return (
            StatusCode::UNAUTHORIZED,
            HeaderMap::new(),
            Json(json!({ "ok": false, "error": "Username atau password salah." })),
        );
    };

    if is_active != 1 || !verify_password(&payload.password, &pw_hash) {
        record_audit(
            &conn,
            Some(id),
            &username,
            &role_str,
            "auth:login",
            &username,
            "denied",
            Some("invalid password or inactive"),
            ip.as_deref(),
        );
        return (
            StatusCode::UNAUTHORIZED,
            HeaderMap::new(),
            Json(json!({ "ok": false, "error": "Username atau password salah." })),
        );
    }

    let role = Role::parse(&role_str).unwrap_or(Role::Viewer);
    let (_, token) = match create_session(&conn, id, state.cfg.session_ttl_secs, ip.as_deref()) {
        Ok(s) => s,
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                HeaderMap::new(),
                Json(json!({ "ok": false, "error": err })),
            )
        }
    };

    state.rate_limiter.lock().unwrap().reset(&rate_key);
    record_audit(
        &conn,
        Some(id),
        &username,
        role.as_str(),
        "auth:login",
        &username,
        "ok",
        None,
        ip.as_deref(),
    );

    let mut resp_headers = HeaderMap::new();
    if let Ok(val) = HeaderValue::from_str(&build_session_cookie(
        &token,
        state.cfg.session_ttl_secs,
        state.cfg.cookie_secure,
    )) {
        resp_headers.insert(header::SET_COOKIE, val);
    }

    let user = AuthUser {
        id,
        username,
        role,
        allowed_dir,
        is_active: true,
    };

    (
        StatusCode::OK,
        resp_headers,
        Json(json!({ "ok": true, "user": user, "token": token })),
    )
}

pub async fn post_logout(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
) -> impl IntoResponse {
    let ip = extract_client_ip(&headers);
    if let Some(tok) = extract_token_from_headers(&headers) {
        if let Ok(conn) = state.db.lock() {
            let _ = conn.execute(
                "DELETE FROM sessions WHERE token_hash = ?1",
                params![hash_token(&tok)],
            );
            record_audit(
                &conn,
                Some(user.id),
                &user.username,
                user.role.as_str(),
                "auth:logout",
                &user.username,
                "ok",
                None,
                ip.as_deref(),
            );
        }
    }
    let mut resp_headers = HeaderMap::new();
    if let Ok(val) = HeaderValue::from_str(&build_session_cookie("", 0, state.cfg.cookie_secure)) {
        resp_headers.insert(header::SET_COOKIE, val);
    }
    (StatusCode::OK, resp_headers, Json(json!({ "ok": true })))
}

pub async fn get_me(user: AuthUser) -> impl IntoResponse {
    Json(json!({ "ok": true, "user": user }))
}

#[derive(Deserialize)]
pub struct ChangePasswordRequest {
    pub current_password: String,
    pub new_password: String,
}

pub async fn post_change_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(payload): Json<ChangePasswordRequest>,
) -> impl IntoResponse {
    let ip = extract_client_ip(&headers);
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": "DB lock error" })),
            )
        }
    };

    let current_hash: Option<String> = conn
        .query_row(
            "SELECT password_hash FROM users WHERE id = ?1",
            params![user.id],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();

    let Some(hash) = current_hash else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": "User tidak ditemukan." })),
        );
    };
    if !verify_password(&payload.current_password, &hash) {
        record_audit(
            &conn,
            Some(user.id),
            &user.username,
            user.role.as_str(),
            "auth:change_password",
            &user.username,
            "denied",
            Some("wrong current password"),
            ip.as_deref(),
        );
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "ok": false, "error": "Password saat ini salah." })),
        );
    }

    let new_hash = match hash_password(&payload.new_password) {
        Ok(h) => h,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };

    if let Err(e) = conn.execute(
        "UPDATE users SET password_hash = ?1 WHERE id = ?2",
        params![new_hash, user.id],
    ) {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": e.to_string() })),
        );
    }

    record_audit(
        &conn,
        Some(user.id),
        &user.username,
        user.role.as_str(),
        "auth:change_password",
        &user.username,
        "ok",
        None,
        ip.as_deref(),
    );

    (
        StatusCode::OK,
        Json(json!({ "ok": true, "message": "Password berhasil diubah." })),
    )
}

pub async fn list_users_handler(
    State(state): State<AppState>,
    user: AuthUser,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Superadmin) {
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

    let mut stmt = match conn.prepare(
        "SELECT id, username, role, allowed_dir, is_active, created_at FROM users ORDER BY id ASC",
    ) {
        Ok(s) => s,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": e.to_string() })),
            )
        }
    };

    let rows = stmt
        .query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "username": r.get::<_, String>(1)?,
                "role": r.get::<_, String>(2)?,
                "allowed_dir": r.get::<_, Option<String>>(3)?,
                "is_active": r.get::<_, i64>(4)? == 1,
                "created_at": r.get::<_, i64>(5)?,
            }))
        })
        .ok()
        .map(|it| it.filter_map(|x| x.ok()).collect::<Vec<_>>())
        .unwrap_or_default();

    (StatusCode::OK, Json(json!({ "ok": true, "users": rows })))
}

pub async fn create_user_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(payload): Json<CreateUserRequest>,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Superadmin) {
        return rej;
    }
    let Some(target_role) = Role::parse(&payload.role) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "ok": false,
                "error": "Role tidak valid. Pilih: viewer, developer, operator, superadmin."
            })),
        );
    };

    let ip = extract_client_ip(&headers);
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": "DB lock error" })),
            )
        }
    };

    match create_user_record(
        &conn,
        &payload.username,
        &payload.password,
        target_role,
        payload.allowed_dir.as_deref(),
    ) {
        Ok(created) => {
            record_audit(
                &conn,
                Some(user.id),
                &user.username,
                user.role.as_str(),
                "users:create",
                &created.username,
                "ok",
                Some(created.role.as_str()),
                ip.as_deref(),
            );
            (
                StatusCode::CREATED,
                Json(json!({ "ok": true, "user": created })),
            )
        }
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

pub async fn toggle_user_active_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    AxumPath((target_id, action)): AxumPath<(i64, String)>,
) -> impl IntoResponse {
    if let Err(rej) = require_role(&user, Role::Superadmin) {
        return rej;
    }
    let active_val = match action.as_str() {
        "activate" => 1,
        "deactivate" => {
            if target_id == user.id {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": "Tidak dapat menonaktifkan akun sendiri." })),
                );
            }
            0
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "Aksi harus 'activate' atau 'deactivate'." })),
            )
        }
    };

    let ip = extract_client_ip(&headers);
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": "DB lock error" })),
            )
        }
    };

    let updated = conn
        .execute(
            "UPDATE users SET is_active = ?1 WHERE id = ?2",
            params![active_val, target_id],
        )
        .unwrap_or(0);
    if updated == 0 {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": "User tidak ditemukan." })),
        );
    }
    if active_val == 0 {
        let _ = conn.execute("DELETE FROM sessions WHERE user_id = ?1", params![target_id]);
    }
    record_audit(
        &conn,
        Some(user.id),
        &user.username,
        user.role.as_str(),
        &format!("users:{action}"),
        &target_id.to_string(),
        "ok",
        None,
        ip.as_deref(),
    );

    (
        StatusCode::OK,
        Json(json!({ "ok": true, "user_id": target_id, "is_active": active_val == 1 })),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_in_memory;

    #[test]
    fn test_password_and_session_flow() {
        let conn = init_in_memory().unwrap();
        let u = create_user_record(&conn, "fynn", "supersecret123", Role::Superadmin, None).unwrap();
        let (_, tok) = create_session(&conn, u.id, 3600, Some("127.0.0.1")).unwrap();
        let looked = lookup_user_by_token(&conn, &tok).unwrap();
        assert_eq!(looked.username, "fynn");
        assert_eq!(looked.role, Role::Superadmin);
        assert!(lookup_user_by_token(&conn, "invalid-token").is_none());
    }

    #[test]
    fn test_rbac_ordering() {
        assert!(Role::Superadmin.is_at_least(Role::Operator));
        assert!(Role::Operator.is_at_least(Role::Developer));
        assert!(Role::Developer.is_at_least(Role::Viewer));
        assert!(!Role::Viewer.is_at_least(Role::Developer));
        assert!(!Role::Operator.is_at_least(Role::Superadmin));
    }
}
