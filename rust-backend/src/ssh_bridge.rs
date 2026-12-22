use crate::config::Config;
use std::time::Duration;
use tokio::process::Command;

/// Runs a local Debian command directly (no shell interpolation).
pub async fn run_local(program: &str, args: &[&str], timeout_secs: u64) -> Result<String, String> {
    let fut = Command::new(program).args(args).output();
    let output = tokio::time::timeout(Duration::from_secs(timeout_secs), fut)
        .await
        .map_err(|_| format!("timeout menjalankan {program}"))?
        .map_err(|e| format!("gagal menjalankan {program}: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        return Err(if msg.is_empty() {
            format!("{program} exit code {:?}", output.status.code())
        } else {
            msg
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// Safely single-quotes a string for POSIX sh (`'...'` with internal `'` escaped as `'\''`).
pub fn sh_single_quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('\'');
    for ch in s.chars() {
        if ch == '\'' {
            out.push_str("'\\''");
        } else {
            out.push(ch);
        }
    }
    out.push('\'');
    out
}

/// Executes a command on Termux host (`use_su = false`) or Magisk root (`use_su = true`) via SSH.
/// Callers MUST validate all dynamic inputs against strict whitelists/regex before calling.
pub async fn run_ssh(
    cfg: &Config,
    remote_cmd: &str,
    use_su: bool,
    timeout_secs: u64,
) -> Result<String, String> {
    let final_cmd = if use_su {
        format!("su -c {}", sh_single_quote(remote_cmd))
    } else {
        remote_cmd.to_string()
    };

    let port_str = cfg.android_ssh_port.to_string();
    let args = [
        "-i",
        cfg.android_ssh_key.as_str(),
        "-p",
        port_str.as_str(),
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=5",
        "-o",
        "StrictHostKeyChecking=accept-new",
        cfg.android_ssh_target.as_str(),
        final_cmd.as_str(),
    ];

    run_local("ssh", &args, timeout_secs).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sh_single_quote() {
        assert_eq!(sh_single_quote("pm list packages"), "'pm list packages'");
        assert_eq!(sh_single_quote("a'b"), "'a'\\''b'");
    }
}
