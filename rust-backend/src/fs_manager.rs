use crate::{
    auth::{extract_client_ip, AuthUser, Role},
    db::record_audit,
    AppState,
};
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Component, Path, PathBuf},
};

const MAX_READ_BYTES: u64 = 512 * 1024; // 512 KiB
const MAX_WRITE_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum FsZone {
    Z1WorkspaceEditable,
    Z2AppAndLogLimited,
    Z3SystemReadOnly,
    Z4SecretsBlocked,
    Z5KernelAndAndroidBind,
    Z6StorageAndTermux,
    Unknown,
}

impl FsZone {
    pub fn code(&self) -> &'static str {
        match self {
            FsZone::Z1WorkspaceEditable => "Z1",
            FsZone::Z2AppAndLogLimited => "Z2",
            FsZone::Z3SystemReadOnly => "Z3",
            FsZone::Z4SecretsBlocked => "Z4",
            FsZone::Z5KernelAndAndroidBind => "Z5",
            FsZone::Z6StorageAndTermux => "Z6",
            FsZone::Unknown => "UNKNOWN",
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            FsZone::Z1WorkspaceEditable => "Workspace Editable",
            FsZone::Z2AppAndLogLimited => "App & Log Terbatas",
            FsZone::Z3SystemReadOnly => "Sistem Read-Only",
            FsZone::Z4SecretsBlocked => "Rahasia & Kredensial (Diblokir)",
            FsZone::Z5KernelAndAndroidBind => "Kernel Virtual / Android Bind",
            FsZone::Z6StorageAndTermux => "Storage Android & Termux",
            FsZone::Unknown => "Tidak Terdaftar",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FsOp {
    Read,
    Write,
    Delete,
}

fn path_has_prefix(path: &Path, prefix: &str) -> bool {
    let p = Path::new(prefix);
    path == p || path.starts_with(p)
}

/// Hard denylist for secret files/directories per ARSITEKTUR.md §4.4 (OWASP defense-in-depth).
pub fn is_secret_path(canonical: &Path) -> bool {
    let s = canonical.to_string_lossy();
    let hard_prefixes = [
        "/root/.ssh",
        "/root/.pm2",
        "/root/.config/gh",
        "/root/.git-credentials",
        "/root/.netrc",
        "/root/.bash_history",
        "/var/lib/tailscale",
        "/data/adb",
        "/data/misc/wifi",
        "/data/system_ce",
        "/data/data/com.termux/files/home/.ssh",
        "/data/data/com.termux/files/home/.termux_authinfo",
        "/data/data/com.termux/files/home/.bash_history",
    ];
    for pre in hard_prefixes {
        if path_has_prefix(canonical, pre) {
            return true;
        }
    }
    if s == "/etc/shadow" || s == "/etc/gshadow" || s == "/etc/sudoers" {
        return true;
    }

    if let Some(fname) = canonical.file_name().and_then(|f| f.to_str()) {
        if fname == ".env"
            || fname.starts_with(".env.")
            || fname.ends_with(".pem")
            || fname.ends_with(".key")
            || fname == "id_ed25519"
            || fname == "id_rsa"
            || fname == "tailscaled.state"
            || fname == "magisk.db"
            || fname == "WifiConfigStore.xml"
            || fname == "authorized_keys"
        {
            return true;
        }
    }
    false
}

/// Classifies an already-canonicalized absolute path into ARSITEKTUR.md §4.2 zones.
pub fn classify_zone(canonical: &Path) -> FsZone {
    // Check Z4 Secrets FIRST so nested secret files (e.g. .ssh inside Termux home) are always Z4!
    if is_secret_path(canonical) || path_has_prefix(canonical, "/root") {
        return FsZone::Z4SecretsBlocked;
    }
    // Z1 Workspace Editable
    for p in ["/srv/agy-workspaces", "/home/fynnaly", "/tmp"] {
        if path_has_prefix(canonical, p) {
            return FsZone::Z1WorkspaceEditable;
        }
    }
    // Z2 App & Log Limited
    for p in ["/opt", "/var/log", "/var/www"] {
        if path_has_prefix(canonical, p) {
            return FsZone::Z2AppAndLogLimited;
        }
    }
    // Z6 Storage Android & Termux (checked before Z5 /data/app)
    for p in [
        "/sdcard",
        "/mnt/sdcard",
        "/storage/emulated/0",
        "/data/data/com.termux/files/home",
    ] {
        if path_has_prefix(canonical, p) {
            return FsZone::Z6StorageAndTermux;
        }
    }
    // Z5 Kernel Virtual & Android System Bind Mounts
    for p in [
        "/proc",
        "/sys",
        "/dev",
        "/system",
        "/vendor",
        "/odm",
        "/data",
        "/storage",
    ] {
        if path_has_prefix(canonical, p) {
            return FsZone::Z5KernelAndAndroidBind;
        }
    }
    // Z3 Debian System Config & Libraries
    for p in ["/etc", "/usr", "/bin", "/lib", "/sbin", "/boot", "/run", "/var", "/srv", "/home"] {
        if path_has_prefix(canonical, p) {
            return FsZone::Z3SystemReadOnly;
        }
    }
    if canonical == Path::new("/") {
        return FsZone::Z3SystemReadOnly;
    }
    FsZone::Unknown
}

/// OWASP-compliant path canonicalization supporting both existing paths and new-file creation.
/// Rejects relative inputs, null bytes, `..` traversal, and resolves symlinks on existing ancestors.
pub fn canonicalize_request_path(raw: &str, must_exist: bool) -> Result<PathBuf, String> {
    if raw.is_empty() || raw.contains('\0') {
        return Err("Path kosong atau mengandung karakter null.".to_string());
    }
    let input = Path::new(raw);
    if !input.is_absolute() {
        return Err("Path harus absolut (diawali '/').".to_string());
    }
    for comp in input.components() {
        if matches!(comp, Component::ParentDir) {
            return Err("Path traversal ('..') ditolak.".to_string());
        }
    }

    if must_exist {
        return fs::canonicalize(input).map_err(|e| format!("Path tidak ditemukan: {e}"));
    }

    if input.exists() {
        return fs::canonicalize(input).map_err(|e| format!("Gagal resolve path: {e}"));
    }

    // Walk up to nearest existing ancestor, canonicalize it (defeating symlink escape), then rejoin clean segments
    let mut existing = input.to_path_buf();
    let mut tail_parts: Vec<String> = Vec::new();
    while !existing.exists() {
        let Some(name) = existing.file_name().and_then(|n| n.to_str()) else {
            return Err("Parent direktori tidak valid.".to_string());
        };
        if name == "." || name == ".." || name.is_empty() {
            return Err("Segmen nama file tidak valid.".to_string());
        }
        tail_parts.push(name.to_string());
        let Some(parent) = existing.parent() else {
            return Err("Parent direktori tidak ditemukan.".to_string());
        };
        existing = parent.to_path_buf();
    }

    let mut resolved = fs::canonicalize(&existing)
        .map_err(|e| format!("Gagal resolve ancestor direktori: {e}"))?;
    for part in tail_parts.into_iter().rev() {
        resolved.push(part);
    }
    Ok(resolved)
}

/// Enforces ARSITEKTUR.md §4.3 RBAC matrix per role & zone.
pub fn authorize_fs_op(user: &AuthUser, canonical: &Path, op: FsOp) -> Result<FsZone, String> {
    // Hard secret denylist applies to EVERY role (even superadmin cannot download .ssh/.env/magisk.db via file manager!)
    if is_secret_path(canonical) {
        return Err(
            "Akses ditolak: file/direktori rahasia dilindungi oleh hard denylist.".to_string(),
        );
    }

    let zone = classify_zone(canonical);

    // Block deleting zone root directories themselves
    if op == FsOp::Delete {
        let protected_roots = [
            "/",
            "/srv",
            "/srv/agy-workspaces",
            "/home",
            "/home/fynnaly",
            "/tmp",
            "/opt",
            "/var",
            "/var/log",
            "/etc",
            "/usr",
            "/root",
            "/sdcard",
            "/data/data/com.termux/files/home",
        ];
        if protected_roots.iter().any(|r| canonical == Path::new(r)) {
            return Err("Tidak diizinkan menghapus direktori root zona.".to_string());
        }
    }

    let allowed = match (user.role, zone, op) {
        // Z4 Secrets & /root
        (Role::Superadmin, FsZone::Z4SecretsBlocked, FsOp::Read) => true, // Non-secret files in /root only (is_secret_path already blocked .ssh/.pm2/etc.)
        (_, FsZone::Z4SecretsBlocked, _) => false,

        // Z5 Kernel virtual & Android system mounts: read-only at most for operator/superadmin, NEVER write/delete
        (Role::Superadmin | Role::Operator, FsZone::Z5KernelAndAndroidBind, FsOp::Read) => true,
        (_, FsZone::Z5KernelAndAndroidBind, _) => false,

        // Z1 Workspace Editable
        (Role::Viewer, FsZone::Z1WorkspaceEditable, FsOp::Read) => true,
        (Role::Viewer, FsZone::Z1WorkspaceEditable, _) => false,
        (Role::Developer, FsZone::Z1WorkspaceEditable, _) => {
            if let Some(ref jail) = user.allowed_dir {
                match fs::canonicalize(jail) {
                    Ok(jail_canon) => canonical == jail_canon || canonical.starts_with(&jail_canon),
                    Err(_) => false,
                }
            } else {
                true
            }
        }
        (Role::Operator, FsZone::Z1WorkspaceEditable, FsOp::Read | FsOp::Write) => true,
        (Role::Operator, FsZone::Z1WorkspaceEditable, FsOp::Delete) => false,
        (Role::Superadmin, FsZone::Z1WorkspaceEditable, _) => true,

        // Z2 App & Log Limited
        (Role::Viewer | Role::Developer, FsZone::Z2AppAndLogLimited, FsOp::Read) => true,
        (Role::Viewer | Role::Developer, FsZone::Z2AppAndLogLimited, _) => false,
        (Role::Operator, FsZone::Z2AppAndLogLimited, FsOp::Read | FsOp::Write) => true,
        (Role::Operator, FsZone::Z2AppAndLogLimited, FsOp::Delete) => false,
        (Role::Superadmin, FsZone::Z2AppAndLogLimited, _) => true,

        // Z3 System Read-Only
        (Role::Viewer, FsZone::Z3SystemReadOnly, _) => false,
        (Role::Developer | Role::Operator, FsZone::Z3SystemReadOnly, FsOp::Read) => true,
        (Role::Developer | Role::Operator, FsZone::Z3SystemReadOnly, _) => false,
        (Role::Superadmin, FsZone::Z3SystemReadOnly, FsOp::Read | FsOp::Write) => true,
        (Role::Superadmin, FsZone::Z3SystemReadOnly, FsOp::Delete) => false,

        // Z6 Storage Android & Termux Home
        (Role::Viewer, FsZone::Z6StorageAndTermux, _) => false,
        (Role::Developer | Role::Operator, FsZone::Z6StorageAndTermux, FsOp::Read) => true,
        (Role::Developer | Role::Operator, FsZone::Z6StorageAndTermux, _) => false,
        (Role::Superadmin, FsZone::Z6StorageAndTermux, _) => true,

        (_, FsZone::Unknown, _) => false,
    };

    if !allowed {
        return Err(format!(
            "RBAC menolak operasi {:?} pada zona {} ({}) untuk role '{}'.",
            op,
            zone.code(),
            zone.label(),
            user.role.as_str()
        ));
    }

    Ok(zone)
}

#[derive(Deserialize)]
pub struct FsPathQuery {
    pub path: String,
}

#[derive(Deserialize)]
pub struct FsWriteRequest {
    pub path: String,
    pub content: String,
    #[serde(default)]
    pub backup: bool,
}

#[derive(Deserialize)]
pub struct FsMkdirRequest {
    pub path: String,
}

pub async fn fs_zones_handler(user: AuthUser) -> impl IntoResponse {
    let zones = [
        ("/srv/agy-workspaces", FsZone::Z1WorkspaceEditable),
        ("/home/fynnaly", FsZone::Z1WorkspaceEditable),
        ("/tmp", FsZone::Z1WorkspaceEditable),
        ("/opt", FsZone::Z2AppAndLogLimited),
        ("/var/log", FsZone::Z2AppAndLogLimited),
        ("/etc", FsZone::Z3SystemReadOnly),
        ("/usr", FsZone::Z3SystemReadOnly),
        ("/data/data/com.termux/files/home", FsZone::Z6StorageAndTermux),
        ("/sdcard", FsZone::Z6StorageAndTermux),
    ];

    let summary: Vec<Value> = zones
        .iter()
        .map(|(p, z)| {
            let path = Path::new(p);
            let can_read = authorize_fs_op(&user, path, FsOp::Read).is_ok();
            let can_write = authorize_fs_op(&user, path, FsOp::Write).is_ok();
            let can_delete = authorize_fs_op(&user, path, FsOp::Delete).is_ok();
            json!({
                "path": p,
                "zone": z.code(),
                "label": z.label(),
                "exists": path.exists(),
                "permissions": {
                    "read": can_read,
                    "write": can_write,
                    "delete": can_delete,
                }
            })
        })
        .collect();

    Json(json!({
        "ok": true,
        "role": user.role.as_str(),
        "allowed_dir": user.allowed_dir,
        "zones": summary,
    }))
}

pub async fn fs_list_handler(
    Query(q): Query<FsPathQuery>,
    user: AuthUser,
) -> impl IntoResponse {
    let canonical = match canonicalize_request_path(&q.path, true) {
        Ok(p) => p,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };
    let zone = match authorize_fs_op(&user, &canonical, FsOp::Read) {
        Ok(z) => z,
        Err(e) => {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };
    if !canonical.is_dir() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "Path bukan direktori." })),
        );
    }

    let entries: Vec<Value> = match fs::read_dir(&canonical) {
        Ok(rd) => {
            let mut items: Vec<Value> = rd
                .filter_map(|e| e.ok())
                .map(|entry| {
                    let p = entry.path();
                    let name = entry.file_name().to_string_lossy().to_string();
                    let meta = fs::symlink_metadata(&p).ok();
                    let is_symlink = meta.as_ref().map(|m| m.file_type().is_symlink()).unwrap_or(false);
                    let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
                    let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
                    let mode = meta
                        .as_ref()
                        .map(|m| format!("{:o}", m.permissions().mode() & 0o7777));
                    let child_canon = fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
                    let secret = is_secret_path(&child_canon);
                    let child_zone = classify_zone(&child_canon);
                    let editable = !secret && authorize_fs_op(&user, &child_canon, FsOp::Write).is_ok();
                    json!({
                        "name": name,
                        "path": p,
                        "kind": if is_symlink { "symlink" } else if is_dir { "dir" } else { "file" },
                        "size_bytes": size,
                        "mode": mode,
                        "zone": child_zone.code(),
                        "editable": editable,
                        "blocked_secret": secret,
                    })
                })
                .collect();
            items.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
            items
        }
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": e.to_string() })),
            )
        }
    };

    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "path": canonical,
            "zone": zone.code(),
            "zone_label": zone.label(),
            "can_write_here": authorize_fs_op(&user, &canonical, FsOp::Write).is_ok(),
            "entries": entries,
        })),
    )
}

pub async fn fs_read_handler(
    Query(q): Query<FsPathQuery>,
    user: AuthUser,
) -> impl IntoResponse {
    let canonical = match canonicalize_request_path(&q.path, true) {
        Ok(p) => p,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };
    let zone = match authorize_fs_op(&user, &canonical, FsOp::Read) {
        Ok(z) => z,
        Err(e) => {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };
    let meta = match fs::metadata(&canonical) {
        Ok(m) if m.is_file() => m,
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "Target bukan file reguler." })),
            )
        }
    };
    if meta.len() > MAX_READ_BYTES {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({ "ok": false, "error": "Ukuran file melebihi batas baca 512 KiB." })),
        );
    }

    match fs::read_to_string(&canonical) {
        Ok(content) => (
            StatusCode::OK,
            Json(json!({
                "ok": true,
                "path": canonical,
                "zone": zone.code(),
                "size_bytes": meta.len(),
                "editable": authorize_fs_op(&user, &canonical, FsOp::Write).is_ok(),
                "content": content,
            })),
        ),
        Err(e) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "ok": false, "error": format!("File tidak dapat dibaca sebagai UTF-8: {e}") })),
        ),
    }
}

pub async fn fs_write_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(payload): Json<FsWriteRequest>,
) -> impl IntoResponse {
    if payload.content.len() > MAX_WRITE_BYTES {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({ "ok": false, "error": "Konten melebihi batas tulis 512 KiB." })),
        );
    }
    let ip = extract_client_ip(&headers);
    let canonical = match canonicalize_request_path(&payload.path, false) {
        Ok(p) => p,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };
    let zone = match authorize_fs_op(&user, &canonical, FsOp::Write) {
        Ok(z) => z,
        Err(e) => {
            if let Ok(conn) = state.db.lock() {
                record_audit(
                    &conn,
                    Some(user.id),
                    &user.username,
                    user.role.as_str(),
                    "fs:write",
                    &canonical.to_string_lossy(),
                    "denied",
                    Some(&e),
                    ip.as_deref(),
                );
            }
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "ok": false, "error": e })),
            );
        }
    };

    // Backup existing file automatically on Z3 edits (or if requested)
    let mut backup_path: Option<String> = None;
    if canonical.is_file() && (payload.backup || zone == FsZone::Z3SystemReadOnly) {
        let bak = PathBuf::from(format!("{}.bak", canonical.to_string_lossy()));
        if fs::copy(&canonical, &bak).is_ok() {
            backup_path = Some(bak.to_string_lossy().to_string());
        }
    }

    match fs::write(&canonical, payload.content.as_bytes()) {
        Ok(_) => {
            if let Ok(conn) = state.db.lock() {
                record_audit(
                    &conn,
                    Some(user.id),
                    &user.username,
                    user.role.as_str(),
                    "fs:write",
                    &canonical.to_string_lossy(),
                    "ok",
                    Some(&format!("{} bytes", payload.content.len())),
                    ip.as_deref(),
                );
            }
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "path": canonical,
                    "zone": zone.code(),
                    "bytes_written": payload.content.len(),
                    "backup_path": backup_path,
                })),
            )
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": e.to_string() })),
        ),
    }
}

pub async fn fs_mkdir_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Json(payload): Json<FsMkdirRequest>,
) -> impl IntoResponse {
    let ip = extract_client_ip(&headers);
    let canonical = match canonicalize_request_path(&payload.path, false) {
        Ok(p) => p,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };
    let zone = match authorize_fs_op(&user, &canonical, FsOp::Write) {
        Ok(z) => z,
        Err(e) => {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };

    match fs::create_dir_all(&canonical) {
        Ok(_) => {
            if let Ok(conn) = state.db.lock() {
                record_audit(
                    &conn,
                    Some(user.id),
                    &user.username,
                    user.role.as_str(),
                    "fs:mkdir",
                    &canonical.to_string_lossy(),
                    "ok",
                    None,
                    ip.as_deref(),
                );
            }
            (
                StatusCode::CREATED,
                Json(json!({ "ok": true, "path": canonical, "zone": zone.code() })),
            )
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": e.to_string() })),
        ),
    }
}

pub async fn fs_delete_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    user: AuthUser,
    Query(q): Query<FsPathQuery>,
) -> impl IntoResponse {
    let ip = extract_client_ip(&headers);
    let canonical = match canonicalize_request_path(&q.path, true) {
        Ok(p) => p,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": e })),
            )
        }
    };
    let zone = match authorize_fs_op(&user, &canonical, FsOp::Delete) {
        Ok(z) => z,
        Err(e) => {
            if let Ok(conn) = state.db.lock() {
                record_audit(
                    &conn,
                    Some(user.id),
                    &user.username,
                    user.role.as_str(),
                    "fs:delete",
                    &canonical.to_string_lossy(),
                    "denied",
                    Some(&e),
                    ip.as_deref(),
                );
            }
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "ok": false, "error": e })),
            );
        }
    };

    let res = if canonical.is_dir() {
        fs::remove_dir(&canonical) // only empty dir for safety
    } else {
        fs::remove_file(&canonical)
    };

    match res {
        Ok(_) => {
            if let Ok(conn) = state.db.lock() {
                record_audit(
                    &conn,
                    Some(user.id),
                    &user.username,
                    user.role.as_str(),
                    "fs:delete",
                    &canonical.to_string_lossy(),
                    "ok",
                    None,
                    ip.as_deref(),
                );
            }
            (
                StatusCode::OK,
                Json(json!({ "ok": true, "deleted": canonical, "zone": zone.code() })),
            )
        }
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": e.to_string() })),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_user(role: Role, allowed_dir: Option<&str>) -> AuthUser {
        AuthUser {
            id: 1,
            username: "tester".into(),
            role,
            allowed_dir: allowed_dir.map(|s| s.to_string()),
            is_active: true,
        }
    }

    #[test]
    fn test_traversal_and_secret_denylist() {
        assert!(canonicalize_request_path("/srv/agy-workspaces/../../etc/passwd", false).is_err());
        assert!(is_secret_path(Path::new("/root/.ssh/id_ed25519_termux")));
        assert!(is_secret_path(Path::new("/srv/agy-workspaces/app/.env")));
        assert!(is_secret_path(Path::new("/var/lib/tailscale/tailscaled.state")));
        assert!(is_secret_path(Path::new("/data/misc/wifi/WifiConfigStore.xml")));
        assert!(is_secret_path(Path::new("/data/adb/magisk.db")));
    }

    #[test]
    fn test_rbac_matrix_zones() {
        let viewer = mk_user(Role::Viewer, None);
        let dev = mk_user(Role::Developer, None);
        let op = mk_user(Role::Operator, None);
        let admin = mk_user(Role::Superadmin, None);

        // Z1 editable
        let p_z1 = Path::new("/srv/agy-workspaces/demo.txt");
        assert!(authorize_fs_op(&viewer, p_z1, FsOp::Read).is_ok());
        assert!(authorize_fs_op(&viewer, p_z1, FsOp::Write).is_err());
        assert!(authorize_fs_op(&dev, p_z1, FsOp::Write).is_ok());
        assert!(authorize_fs_op(&op, p_z1, FsOp::Write).is_ok());
        assert!(authorize_fs_op(&op, p_z1, FsOp::Delete).is_err());
        assert!(authorize_fs_op(&admin, p_z1, FsOp::Delete).is_ok());

        // Z3 system read-only
        let p_z3 = Path::new("/etc/hosts");
        assert!(authorize_fs_op(&viewer, p_z3, FsOp::Read).is_err());
        assert!(authorize_fs_op(&dev, p_z3, FsOp::Read).is_ok());
        assert!(authorize_fs_op(&dev, p_z3, FsOp::Write).is_err());
        assert!(authorize_fs_op(&admin, p_z3, FsOp::Write).is_ok());
        assert!(authorize_fs_op(&admin, p_z3, FsOp::Delete).is_err());

        // Z4 secrets blocked even for superadmin
        let p_sec = Path::new("/root/.ssh/id_ed25519_termux");
        assert!(authorize_fs_op(&admin, p_sec, FsOp::Read).is_err());

        // Z5 virtual/system bind never writable
        let p_z5 = Path::new("/proc/meminfo");
        assert!(authorize_fs_op(&admin, p_z5, FsOp::Read).is_ok());
        assert!(authorize_fs_op(&admin, p_z5, FsOp::Write).is_err());
    }
}
