use rusqlite::{params, Connection};
use serde::Serialize;
use std::{
    fs,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

pub fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn init_db(path: &Path) -> rusqlite::Result<Connection> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = fs::create_dir_all(parent);
        }
    }
    let conn = Connection::open(path)?;
    configure_schema(&conn)?;
    Ok(conn)
}

pub fn init_in_memory() -> rusqlite::Result<Connection> {
    let conn = Connection::open_in_memory()?;
    configure_schema(&conn)?;
    Ok(conn)
}

fn configure_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA foreign_keys=ON;

         CREATE TABLE IF NOT EXISTS users (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             username TEXT NOT NULL UNIQUE,
             password_hash TEXT NOT NULL,
             role TEXT NOT NULL CHECK(role IN ('viewer', 'developer', 'operator', 'superadmin')),
             allowed_dir TEXT,
             is_active INTEGER NOT NULL DEFAULT 1,
             created_at INTEGER NOT NULL
         );

         CREATE TABLE IF NOT EXISTS sessions (
             id TEXT PRIMARY KEY,
             user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
             token_hash TEXT NOT NULL UNIQUE,
             created_at INTEGER NOT NULL,
             expires_at INTEGER NOT NULL,
             ip TEXT
         );

         CREATE TABLE IF NOT EXISTS audit_log (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             ts INTEGER NOT NULL,
             user_id INTEGER,
             username TEXT NOT NULL,
             role TEXT NOT NULL,
             action TEXT NOT NULL,
             target TEXT NOT NULL,
             result TEXT NOT NULL,
             detail TEXT,
             ip TEXT
         );

         CREATE TABLE IF NOT EXISTS uad_packages (
             pkg TEXT PRIMARY KEY,
             list_name TEXT NOT NULL,
             removal TEXT NOT NULL,
             description TEXT NOT NULL,
             updated_at INTEGER NOT NULL
         );

         CREATE TABLE IF NOT EXISTS kv_cache (
             key TEXT PRIMARY KEY,
             value TEXT NOT NULL,
             updated_at INTEGER NOT NULL
         );

         CREATE TABLE IF NOT EXISTS metrics_samples (
             ts INTEGER PRIMARY KEY,
             cpu_pct REAL NOT NULL,
             ram_used_mb REAL NOT NULL,
             ram_pct REAL NOT NULL,
             swap_used_mb REAL NOT NULL,
             disk_pct REAL NOT NULL,
             batt_pct REAL,
             batt_temp_c REAL,
             cpu_temp_c REAL,
             rx_kbps REAL NOT NULL DEFAULT 0,
             tx_kbps REAL NOT NULL DEFAULT 0
         );

         CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts DESC);
         CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);
         CREATE INDEX IF NOT EXISTS idx_metrics_ts ON metrics_samples(ts DESC);",
    )?;
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct AuditEntry {
    pub id: i64,
    pub ts: i64,
    pub user_id: Option<i64>,
    pub username: String,
    pub role: String,
    pub action: String,
    pub target: String,
    pub result: String,
    pub detail: Option<String>,
    pub ip: Option<String>,
}

#[allow(clippy::too_many_arguments)]
pub fn record_audit(
    conn: &Connection,
    user_id: Option<i64>,
    username: &str,
    role: &str,
    action: &str,
    target: &str,
    result: &str,
    detail: Option<&str>,
    ip: Option<&str>,
) {
    let _ = conn.execute(
        "INSERT INTO audit_log (ts, user_id, username, role, action, target, result, detail, ip)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            now_unix(),
            user_id,
            username,
            role,
            action,
            target,
            result,
            detail,
            ip
        ],
    );
}

pub fn list_audit(conn: &Connection, limit: i64) -> rusqlite::Result<Vec<AuditEntry>> {
    let clamped = limit.clamp(1, 500);
    let mut stmt = conn.prepare(
        "SELECT id, ts, user_id, username, role, action, target, result, detail, ip
         FROM audit_log ORDER BY id DESC LIMIT ?1",
    )?;
    let rows = stmt.query_map(params![clamped], |row| {
        Ok(AuditEntry {
            id: row.get(0)?,
            ts: row.get(1)?,
            user_id: row.get(2)?,
            username: row.get(3)?,
            role: row.get(4)?,
            action: row.get(5)?,
            target: row.get(6)?,
            result: row.get(7)?,
            detail: row.get(8)?,
            ip: row.get(9)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_schema_and_audit() {
        let conn = init_in_memory().unwrap();
        record_audit(
            &conn,
            Some(1),
            "admin",
            "superadmin",
            "fs:write",
            "/srv/agy-workspaces/test.txt",
            "ok",
            Some("12 bytes"),
            Some("127.0.0.1"),
        );
        let rows = list_audit(&conn, 10).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].action, "fs:write");
        assert_eq!(rows[0].result, "ok");
    }
}
