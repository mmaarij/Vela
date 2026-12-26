use crate::mpv::MpvState;
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter};

const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
const BUILTIN_GITHUB_REPO: Option<&str> = option_env!("VELA_GITHUB_REPO");
const USER_AGENT: &str = "Vela-Updater/1.0";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub release_notes: Option<String>,
    pub release_url: Option<String>,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub repo: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateProgress {
    pub downloaded: u64,
    pub total: u64,
    pub percent: u8,
    pub stage: String,
}

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: String,
    body: Option<String>,
    html_url: String,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

pub fn get_github_repo() -> Option<String> {
    BUILTIN_GITHUB_REPO
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.contains('/'))
}

pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let cleaned = raw.trim().trim_start_matches(['v', 'V']);
    let core = cleaned.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(c), Some(l)) => l > c,
        _ => false,
    }
}

pub async fn check_for_updates() -> Result<UpdateInfo, String> {
    let Some(repo) = get_github_repo() else {
        return Ok(UpdateInfo {
            current_version: CURRENT_VERSION.to_string(),
            latest_version: None,
            update_available: false,
            release_notes: None,
            release_url: None,
            download_url: None,
            asset_name: None,
            repo: None,
        });
    };

    let url = format!("https://api.github.com/repos/{repo}/releases/latest");
    let client = Client::new();
    let resp = client
        .get(&url)
        .header("User-Agent", USER_AGENT)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Could not reach GitHub Releases: {e}"))?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateInfo {
            current_version: CURRENT_VERSION.to_string(),
            latest_version: None,
            update_available: false,
            release_notes: None,
            release_url: None,
            download_url: None,
            asset_name: None,
            repo: Some(repo),
        });
    }

    if !resp.status().is_success() {
        return Err(format!(
            "GitHub Releases returned HTTP {}",
            resp.status().as_u16()
        ));
    }

    let release: GithubRelease = resp
        .json()
        .await
        .map_err(|e| format!("Invalid GitHub release payload: {e}"))?;

    let latest_clean = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let update_available = is_newer_version(CURRENT_VERSION, &latest_clean);

    // Prefer the NSIS setup .exe installer for seamless silent upgrade + relaunch
    let installer = release
        .assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with("-setup.exe"))
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|a| a.name.to_lowercase().ends_with(".exe"))
        });

    Ok(UpdateInfo {
        current_version: CURRENT_VERSION.to_string(),
        latest_version: Some(latest_clean),
        update_available,
        release_notes: release.body.filter(|b| !b.trim().is_empty()),
        release_url: Some(release.html_url),
        download_url: installer.map(|a| a.browser_download_url.clone()),
        asset_name: installer.map(|a| a.name.clone()),
        repo: Some(repo),
    })
}

pub async fn download_and_install_update(
    app: &AppHandle,
    mpv: &MpvState,
    download_url: &str,
    asset_name: &str,
) -> Result<(), String> {
    let safe_name: String = asset_name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            _ => c,
        })
        .collect();

    let update_dir = std::env::temp_dir().join("VelaUpdate");
    std::fs::create_dir_all(&update_dir)
        .map_err(|e| format!("Failed creating temp update directory: {e}"))?;
    let installer_path = update_dir.join(&safe_name);

    let client = Client::new();
    let resp = client
        .get(download_url)
        .header("User-Agent", USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Failed starting update download: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Update download failed with HTTP {}",
            resp.status().as_u16()
        ));
    }

    let total = resp.content_length().unwrap_or(0);
    let mut file = std::fs::File::create(&installer_path)
        .map_err(|e| format!("Failed creating installer file: {e}"))?;

    let mut downloaded: u64 = 0;
    let mut last_percent: u8 = 0;
    let mut stream = resp.bytes_stream();

    let _ = app.emit(
        "vela://update-progress",
        UpdateProgress {
            downloaded: 0,
            total,
            percent: 0,
            stage: "downloading".to_string(),
        },
    );

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("Error reading update stream: {e}"))?;
        file.write_all(&chunk)
            .map_err(|e| format!("Error writing installer to disk: {e}"))?;
        downloaded += chunk.len() as u64;

        let percent = if total > 0 {
            ((downloaded.saturating_mul(100)) / total).min(100) as u8
        } else {
            0
        };
        if percent != last_percent || downloaded == total {
            last_percent = percent;
            let _ = app.emit(
                "vela://update-progress",
                UpdateProgress {
                    downloaded,
                    total,
                    percent,
                    stage: "downloading".to_string(),
                },
            );
        }
    }

    file.flush().map_err(|e| e.to_string())?;
    drop(file);

    let _ = app.emit(
        "vela://update-progress",
        UpdateProgress {
            downloaded,
            total,
            percent: 100,
            stage: "installing".to_string(),
        },
    );

    spawn_windows_relauncher(&installer_path)?;

    // Release libmpv-2.dll and exit cleanly so the NSIS installer can overwrite files
    mpv.shutdown();
    app.exit(0);
    Ok(())
}

fn spawn_windows_relauncher(installer_path: &PathBuf) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let pid = std::process::id();
        let current_exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();

        let update_dir = std::env::temp_dir().join("VelaUpdate");
        let script_path = update_dir.join("apply-update.ps1");

        let esc = |s: &str| s.replace('\'', "''");
        let installer_str = installer_path.to_string_lossy();
        let script = format!(
            "$ErrorActionPreference = 'SilentlyContinue'\r\n\
             Wait-Process -Id {pid} -Timeout 20\r\n\
             Start-Sleep -Milliseconds 400\r\n\
             Start-Process -FilePath '{installer}' -ArgumentList '/S' -Wait\r\n\
             $candidates = @(\r\n\
               \"{current_exe}\",\r\n\
               (Join-Path $env:LOCALAPPDATA 'Vela\\vela.exe'),\r\n\
               (Join-Path $env:LOCALAPPDATA 'Programs\\Vela\\vela.exe'),\r\n\
               (Join-Path $env:ProgramFiles 'Vela\\vela.exe')\r\n\
             )\r\n\
             foreach ($exe in $candidates) {{\r\n\
               if ($exe -and (Test-Path $exe)) {{\r\n\
                 Start-Process -FilePath $exe\r\n\
                 break\r\n\
               }}\r\n\
             }}\r\n",
            pid = pid,
            installer = esc(&installer_str),
            current_exe = current_exe.replace('"', "`\""),
        );

        std::fs::write(&script_path, script)
            .map_err(|e| format!("Failed writing updater script: {e}"))?;

        Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-WindowStyle",
                "Hidden",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                &script_path.to_string_lossy(),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed launching updater process: {e}"))?;

        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = installer_path;
        Err("Automatic installer relaunch is currently supported on Windows.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_tags_correctly() {
        assert!(is_newer_version("1.0.0", "v1.0.1"));
        assert!(is_newer_version("1.0.9", "1.0.10"));
        assert!(is_newer_version("1.0.12", "1.1.0"));
        assert!(!is_newer_version("1.0.2", "v1.0.2"));
        assert!(!is_newer_version("1.0.5", "v1.0.4"));
    }
}
