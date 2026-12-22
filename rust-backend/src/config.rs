use std::{env, path::PathBuf};

#[derive(Clone, Debug)]
pub struct Config {
    pub host: String,
    pub port: u16,
    pub db_path: PathBuf,
    pub frontend_dir: PathBuf,
    pub apps_root: PathBuf,
    pub termux_home: PathBuf,
    pub termux_prefix: PathBuf,
    pub android_ssh_key: String,
    pub android_ssh_port: u16,
    pub android_ssh_target: String,
    pub secret_key: String,
    pub session_ttl_secs: i64,
    pub cookie_secure: bool,
    pub uad_json_url: String,
}

impl Config {
    pub fn from_env() -> Self {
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
        let termux_prefix = PathBuf::from(
            env::var("TERMUX_PREFIX")
                .unwrap_or_else(|_| "/data/data/com.termux/files/usr".to_string()),
        );
        let android_ssh_key = env::var("ANDROID_SSH_KEY")
            .unwrap_or_else(|_| "/root/.ssh/id_ed25519_termux".to_string());
        let android_ssh_port = env::var("ANDROID_SSH_PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(8022);
        let android_ssh_target = env::var("ANDROID_SSH_TARGET")
            .unwrap_or_else(|_| "u0_a138@127.0.0.1".to_string());
        let secret_key = env::var("SECRET_KEY").unwrap_or_default();
        let session_ttl_secs = env::var("SESSION_TTL_SECS")
            .ok()
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(86_400 * 7);
        let cookie_secure = env::var("COOKIE_SECURE")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);
        let uad_json_url = env::var("UAD_JSON_URL").unwrap_or_else(|_| {
            "https://raw.githubusercontent.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation/main/resources/assets/uad_lists.json".to_string()
        });

        Self {
            host,
            port,
            db_path,
            frontend_dir,
            apps_root,
            termux_home,
            termux_prefix,
            android_ssh_key,
            android_ssh_port,
            android_ssh_target,
            secret_key,
            session_ttl_secs,
            cookie_secure,
            uad_json_url,
        }
    }
}
