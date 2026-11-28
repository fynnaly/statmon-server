-- 001_init.sql: Initial Portal App SQLite schema (10 tables)

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    email TEXT,
    role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
    password_hash TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT UNIQUE NOT NULL,
    ip TEXT,
    ua TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS apps (
    slug TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    name TEXT,
    desc TEXT,
    author TEXT,
    version TEXT,
    manifest_json TEXT,
    status TEXT NOT NULL DEFAULT 'stopped'
        CHECK (status IN ('running', 'stopped', 'crashed', 'broken')),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_id TEXT REFERENCES apps(slug) ON DELETE CASCADE,
    bucket TEXT NOT NULL CHECK (bucket IN ('raw', 'hour', 'day')),
    ts INTEGER NOT NULL,
    cpu_avg REAL,
    cpu_max REAL,
    mem_avg REAL,
    mem_max REAL,
    disk REAL,
    net_rx REAL,
    net_tx REAL
);

CREATE TABLE IF NOT EXISTS log_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_id TEXT REFERENCES apps(slug) ON DELETE CASCADE,
    date TEXT NOT NULL,
    path TEXT NOT NULL,
    bytes INTEGER NOT NULL DEFAULT 0,
    compressed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS log_index (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_id TEXT REFERENCES apps(slug) ON DELETE CASCADE,
    level TEXT NOT NULL CHECK (level IN ('debug', 'info', 'warn', 'error')),
    ts INTEGER NOT NULL,
    source TEXT NOT NULL,
    msg TEXT NOT NULL,
    file_id INTEGER REFERENCES log_files(id) ON DELETE CASCADE,
    byte_offset INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
    app_id TEXT REFERENCES apps(slug) ON DELETE CASCADE,
    msg TEXT NOT NULL,
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 1,
    acked_at TEXT
);

CREATE TABLE IF NOT EXISTS deployments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_id TEXT NOT NULL REFERENCES apps(slug) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK (action IN ('start', 'stop', 'restart', 'deploy', 'rollback')),
    ref TEXT,
    status TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed')),
    started_at TEXT NOT NULL,
    finished_at TEXT,
    log_path TEXT
);

CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    target TEXT,
    ip TEXT,
    detail TEXT
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_metrics_lookup ON metrics(app_id, bucket, ts);
CREATE INDEX IF NOT EXISTS idx_log_index_query ON log_index(ts DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_log_index_app_level ON log_index(app_id, level, ts DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_active ON alerts(kind, app_id, acked_at);
CREATE INDEX IF NOT EXISTS idx_deployments_app ON deployments(app_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit(ts DESC);
