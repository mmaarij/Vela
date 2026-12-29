use crate::mpv::MpvState;
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter};

const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
const DEFAULT_GITHUB_REPO: &str = "mmaarij/Vela";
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
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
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

pub fn get_github_repo() -> String {
    BUILTIN_GITHUB_REPO
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.contains('/'))
        .unwrap_or_else(|| DEFAULT_GITHUB_REPO.to_string())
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

fn pick_installer_asset(assets: &[GithubAsset]) -> Option<&GithubAsset> {
    assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with("-setup.exe"))
        .or_else(|| {
            assets
                .iter()
                .find(|a| a.name.to_lowercase().ends_with(".exe"))
        })
        .or_else(|| {
            assets
                .iter()
                .find(|a| a.name.to_lowercase().ends_with(".msi"))
        })
}

fn select_best_release(releases: Vec<GithubRelease>) -> Option<GithubRelease> {
    let published: Vec<GithubRelease> = releases.into_iter().filter(|r| !r.draft).collect();
    if published.is_empty() {
        return None;
    }

    // Prefer non-prerelease releases if any exist, otherwise consider all published releases
    let pool: Vec<GithubRelease> = if published.iter().any(|r| !r.prerelease) {
        published.into_iter().filter(|r| !r.prerelease).collect()
    } else {
        published
    };

    pool.into_iter().max_by(|a, b| {
        let va = parse_semver(&a.tag_name).unwrap_or((0, 0, 0));
        let vb = parse_semver(&b.tag_name).unwrap_or((0, 0, 0));
        va.cmp(&vb).then_with(|| {
            let a_has = pick_installer_asset(&a.assets).is_some();
            let b_has = pick_installer_asset(&b.assets).is_some();
            a_has.cmp(&b_has)
        })
    })
}

pub fn extract_changelog_notes(body: &str) -> Option<String> {
    let normalized = body.replace("\r\n", "\n");
    let lines: Vec<&str> = normalized.lines().collect();
    let delim_indices: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter(|(_, line)| line.trim() == "---")
        .map(|(i, _)| i)
        .collect();

    let trim_block = |slice: &[&str]| -> Option<String> {
        let start = slice.iter().position(|l| !l.trim().is_empty())?;
        let end = slice.iter().rposition(|l| !l.trim().is_empty())?;
        let block = &slice[start..=end];
        // If the block contains a "Changelog:" header, slice from that line onward
        let offset = block
            .iter()
            .position(|l| l.trim().to_ascii_lowercase().starts_with("changelog:"))
            .unwrap_or(0);
        let text = block[offset..].join("\n").trim().to_string();
        (!text.is_empty()).then_some(text)
    };

    if delim_indices.len() >= 2 {
        // Prefer the delimited section containing "Changelog:", else the first delimited section
        let mut fallback: Option<String> = None;
        for pair in delim_indices.windows(2) {
            let inner = &lines[pair[0] + 1..pair[1]];
            if let Some(block) = trim_block(inner) {
                if block.to_ascii_lowercase().starts_with("changelog:") {
                    return Some(block);
                }
                if fallback.is_none() {
                    fallback = Some(block);
                }
            }
        }
        if fallback.is_some() {
            return fallback;
        }
    }

    // Fallback when a release has a "Changelog:" header followed by a single "---"
    if let Some(cl_idx) = lines
        .iter()
        .position(|l| l.trim().to_ascii_lowercase().starts_with("changelog:"))
    {
        let end_idx = lines[cl_idx..]
            .iter()
            .position(|l| l.trim() == "---")
            .map(|rel| cl_idx + rel)
            .unwrap_or(lines.len());
        if let Some(block) = trim_block(&lines[cl_idx..end_idx]) {
            return Some(block);
        }
    }

    let trimmed = normalized.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

pub async fn check_for_updates() -> Result<UpdateInfo, String> {
    let repo = get_github_repo();
    let url = format!("https://api.github.com/repos/{repo}/releases?per_page=15");
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Could not create HTTP client: {e}"))?;

    let resp = client
        .get(&url)
        .header("User-Agent", USER_AGENT)
        .header("Accept", "application/vnd.github+json")
        .header("Cache-Control", "no-cache")
        .send()
        .await
        .map_err(|e| format!("Could not reach GitHub Releases: {e}"))?;

    let status = resp.status().as_u16();
    if status == 404 {
        return Err(format!(
            "GitHub returned 404 for {repo}. Make sure the repository is public so Vela can check Releases."
        ));
    }
    if status == 403 {
        return Err(
            "GitHub API rate limit reached while checking updates. Please try again in a few minutes."
                .to_string(),
        );
    }
    if !resp.status().is_success() {
        return Err(format!("GitHub Releases returned HTTP {status}"));
    }

    let releases: Vec<GithubRelease> = resp
        .json()
        .await
        .map_err(|e| format!("Invalid GitHub release payload: {e}"))?;

    let Some(release) = select_best_release(releases) else {
        return Ok(UpdateInfo {
            current_version: CURRENT_VERSION.to_string(),
            latest_version: None,
            update_available: false,
            release_notes: None,
            release_url: Some(format!("https://github.com/{repo}/releases")),
            download_url: None,
            asset_name: None,
            repo: Some(repo),
        });
    };

    let latest_clean = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let update_available = is_newer_version(CURRENT_VERSION, &latest_clean);
    let installer = pick_installer_asset(&release.assets);

    Ok(UpdateInfo {
        current_version: CURRENT_VERSION.to_string(),
        latest_version: Some(latest_clean),
        update_available,
        release_notes: release.body.as_deref().and_then(extract_changelog_notes),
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

    // Release SMTC and libmpv-2.dll and exit cleanly so the installer can overwrite files
    crate::smtc::clear(app);
    mpv.shutdown();
    app.exit(0);
    Ok(())
}

#[cfg(any(target_os = "windows", test))]
fn build_windows_update_script(
    pid: u32,
    installer_path: &str,
    current_exe: &str,
    log_path: &str,
) -> String {
    let esc = |s: &str| s.replace('\'', "''");
    let candidates_expr = format!(
        "@(\r\n\
         (Join-Path $env:LOCALAPPDATA 'Vela\\vela.exe'),\r\n\
         (Join-Path $env:LOCALAPPDATA 'Vela\\Vela.exe'),\r\n\
         (Join-Path $env:LOCALAPPDATA 'Programs\\Vela\\vela.exe'),\r\n\
         (Join-Path $env:LOCALAPPDATA 'Programs\\Vela\\Vela.exe'),\r\n\
         (Join-Path $env:ProgramFiles 'Vela\\vela.exe'),\r\n\
         (Join-Path $env:ProgramFiles 'Vela\\Vela.exe'),\r\n\
         '{}'\r\n\
         )",
        esc(current_exe)
    );
    build_windows_update_script_inner(pid, installer_path, log_path, &candidates_expr, "vela")
}

#[cfg(any(target_os = "windows", test))]
fn build_windows_update_script_inner(
    pid: u32,
    installer_path: &str,
    log_path: &str,
    candidates_expr: &str,
    process_name: &str,
) -> String {
    let esc = |s: &str| s.replace('\'', "''");
    let is_msi = installer_path.to_lowercase().ends_with(".msi");

    let silent_install_expr = if is_msi {
        "Start-Process -FilePath 'msiexec.exe' -ArgumentList ('/i \"' + $installer + '\" /qn /norestart') -Wait -PassThru"
    } else {
        "Start-Process -FilePath $installer -ArgumentList '/S /UPDATE' -Wait -PassThru"
    };

    let interactive_install_expr = if is_msi {
        "Start-Process -FilePath 'msiexec.exe' -ArgumentList ('/i \"' + $installer + '\"') -Wait -PassThru"
    } else {
        "Start-Process -FilePath $installer -ArgumentList '/UPDATE' -Wait -PassThru"
    };

    format!(
        "\u{FEFF}$ErrorActionPreference = 'Continue'\r\n\
         $logPath = '{log_path}'\r\n\
         function Write-Log([string]$msg) {{\r\n\
           try {{\r\n\
             $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')\r\n\
             Add-Content -LiteralPath $logPath -Value \"[$ts] $msg\" -Encoding UTF8\r\n\
           }} catch {{}}\r\n\
         }}\r\n\
         Set-Content -LiteralPath $logPath -Value \"Starting Vela update (old PID {pid})\" -Encoding UTF8\r\n\
         try {{\r\n\
           Wait-Process -Id {pid} -Timeout 25 -ErrorAction SilentlyContinue\r\n\
         }} catch {{}}\r\n\
         if (Get-Process -Id {pid} -ErrorAction SilentlyContinue) {{\r\n\
           Write-Log 'Old Vela process still running; forcing exit'\r\n\
           Stop-Process -Id {pid} -Force -ErrorAction SilentlyContinue\r\n\
           Start-Sleep -Milliseconds 500\r\n\
         }}\r\n\
         Start-Sleep -Milliseconds 800\r\n\
         $installer = '{installer}'\r\n\
         Write-Log \"Running silent installer: $installer\"\r\n\
         $exitCode = -1\r\n\
         try {{\r\n\
           $proc = {silent_install_expr}\r\n\
           if ($proc) {{ $exitCode = $proc.ExitCode }}\r\n\
         }} catch {{\r\n\
           Write-Log \"Silent installer launch error: $_\"\r\n\
         }}\r\n\
         Write-Log \"Silent installer exit code: $exitCode\"\r\n\
         if ($exitCode -ne 0) {{\r\n\
           Write-Log 'Silent install failed; launching interactive installer'\r\n\
           try {{\r\n\
             $fallback = {interactive_install_expr}\r\n\
             if ($fallback) {{ Write-Log \"Interactive installer exit code: $($fallback.ExitCode)\" }}\r\n\
           }} catch {{\r\n\
             Write-Log \"Interactive installer error: $_\"\r\n\
           }}\r\n\
         }}\r\n\
         Start-Sleep -Milliseconds 600\r\n\
         $alreadyRunning = Get-Process -Name '{process_name}' -ErrorAction SilentlyContinue | Where-Object {{ $_.Id -ne {pid} }}\r\n\
         if ($alreadyRunning) {{\r\n\
           Write-Log 'Vela is already running; skipping manual relaunch'\r\n\
         }} else {{\r\n\
           $candidates = {candidates_expr}\r\n\
           $launched = $false\r\n\
           foreach ($exe in $candidates) {{\r\n\
             if ($exe -and (Test-Path -LiteralPath $exe)) {{\r\n\
               Write-Log \"Relaunching $exe\"\r\n\
               try {{\r\n\
                 $workDir = [System.IO.Path]::GetDirectoryName($exe)\r\n\
                 $child = Start-Process -FilePath $exe -WorkingDirectory $workDir -WindowStyle Normal -PassThru -ErrorAction Stop\r\n\
                 Write-Log \"Relaunched $exe (PID $($child.Id))\"\r\n\
                 $launched = $true\r\n\
                 break\r\n\
               }} catch {{\r\n\
                 Write-Log \"Start-Process relaunch failed for $exe : $_\"\r\n\
                 try {{\r\n\
                   Start-Process -FilePath 'explorer.exe' -ArgumentList ('\"' + $exe + '\"') -ErrorAction Stop\r\n\
                   Write-Log \"Relaunched via explorer.exe: $exe\"\r\n\
                   $launched = $true\r\n\
                   break\r\n\
                 }} catch {{\r\n\
                   Write-Log \"Explorer relaunch failed for $exe : $_\"\r\n\
                 }}\r\n\
               }}\r\n\
             }}\r\n\
           }}\r\n\
           if (-not $launched) {{\r\n\
             Write-Log 'No candidate executable could be relaunched'\r\n\
           }}\r\n\
         }}\r\n",
        pid = pid,
        installer = esc(installer_path),
        log_path = esc(log_path),
        candidates_expr = candidates_expr,
        process_name = esc(process_name),
        silent_install_expr = silent_install_expr,
        interactive_install_expr = interactive_install_expr,
    )
}

#[cfg(target_os = "windows")]
fn windows_powershell_path() -> PathBuf {
    if let Ok(sys_root) = std::env::var("SystemRoot") {
        let candidate = PathBuf::from(sys_root)
            .join("System32")
            .join("WindowsPowerShell")
            .join("v1.0")
            .join("powershell.exe");
        if candidate.exists() {
            return candidate;
        }
    }
    PathBuf::from("powershell.exe")
}

#[cfg(target_os = "windows")]
fn spawn_hidden_powershell_script(script_path: &std::path::Path) -> Result<std::process::Child, String> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};

    // Note: Do NOT combine CREATE_NO_WINDOW with DETACHED_PROCESS. On Windows
    // those two flags conflict and cause powershell.exe to exit immediately
    // with code 0 without executing the script.
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;

    Command::new(windows_powershell_path())
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            &script_path.to_string_lossy(),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)
        .spawn()
        .map_err(|e| format!("Failed launching updater process: {e}"))
}

fn spawn_windows_relauncher(installer_path: &PathBuf) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let pid = std::process::id();
        let current_exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();

        let update_dir = std::env::temp_dir().join("VelaUpdate");
        let script_path = update_dir.join("apply-update.ps1");
        let log_path = update_dir.join("update.log");

        let script = build_windows_update_script(
            pid,
            &installer_path.to_string_lossy(),
            &current_exe,
            &log_path.to_string_lossy(),
        );

        std::fs::write(&script_path, script)
            .map_err(|e| format!("Failed writing updater script: {e}"))?;

        let _child = spawn_hidden_powershell_script(&script_path)?;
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

    #[test]
    fn extracts_changelog_between_hr_delimiters() {
        let body = "Vela v1.0.8\r\n\r\n---\r\n\r\nChangelog:\r\n- add TheIntroDB support\r\n- atomic playback state & video-audio load race condition fixed\r\n\r\n---\r\n\r\n### Downloads\r\n- NSIS Installer (.exe)\r\n";
        let notes = extract_changelog_notes(body).expect("extracted changelog");
        assert_eq!(
            notes,
            "Changelog:\n- add TheIntroDB support\n- atomic playback state & video-audio load race condition fixed"
        );

        // Legacy release notes without --- delimiters remain intact
        let legacy = "Automated Windows build for Vela v1.0.6.\n\n**Latest change:** fix: updater";
        assert_eq!(
            extract_changelog_notes(legacy).as_deref(),
            Some(legacy)
        );
    }

    #[test]
    fn builds_nsis_and_msi_update_scripts_with_escaped_paths() {
        let nsis = build_windows_update_script(
            4242,
            "C:\\Users\\O'Neil\\AppData\\Local\\Temp\\VelaUpdate\\Vela_1.0.5_x64-setup.exe",
            "C:\\Users\\O'Neil\\AppData\\Local\\Vela\\vela.exe",
            "C:\\Users\\O'Neil\\AppData\\Local\\Temp\\VelaUpdate\\update.log",
        );
        assert!(nsis.starts_with('\u{FEFF}'));
        assert!(nsis.contains("O''Neil"));
        assert!(nsis.contains("'/S /UPDATE'"));
        assert!(nsis.contains("Wait-Process -Id 4242"));

        let msi = build_windows_update_script(
            4242,
            "C:\\Temp\\Vela 1.0.5.msi",
            "C:\\Program Files\\Vela\\vela.exe",
            "C:\\Temp\\update.log",
        );
        assert!(msi.contains("msiexec.exe"));
        assert!(msi.contains("/qn /norestart"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_update_script_runs_installer_and_relaunch_end_to_end() {
        let dir = std::env::temp_dir().join(format!("vela-upd-e2e-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let installer_cmd = dir.join("fake-installer.cmd");
        let installed_marker = dir.join("installed.txt");
        let relaunch_cmd = dir.join("fake-vela.cmd");
        let relaunched_marker = dir.join("relaunched.txt");
        let script_path = dir.join("apply-update.ps1");
        let log_path = dir.join("update.log");

        std::fs::write(
            &installer_cmd,
            format!("@echo off\r\necho %* > \"{}\"\r\nexit /b 0\r\n", installed_marker.display()),
        )
        .unwrap();
        std::fs::write(
            &relaunch_cmd,
            format!("@echo off\r\necho %CD% > \"{}\"\r\nexit /b 0\r\n", relaunched_marker.display()),
        )
        .unwrap();

        let esc_relaunch = relaunch_cmd.to_string_lossy().replace('\'', "''");
        let candidates_expr = format!("@('{esc_relaunch}')");
        // Use a non-existent PID so Wait-Process finishes immediately
        let script = build_windows_update_script_inner(
            999_999,
            &installer_cmd.to_string_lossy(),
            &log_path.to_string_lossy(),
            &candidates_expr,
            "vela_nonexistent_test_proc",
        );
        std::fs::write(&script_path, script).unwrap();

        let mut child = spawn_hidden_powershell_script(&script_path).expect("spawn powershell");
        let status = child.wait().expect("wait powershell");
        assert!(status.success());

        // Give the relaunched .cmd a brief moment to flush its marker file
        for _ in 0..30 {
            if relaunched_marker.exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }

        let log_text = std::fs::read_to_string(&log_path)
            .expect("update.log written")
            .trim_start_matches('\u{FEFF}')
            .to_string();
        assert!(
            log_text.contains("Silent installer exit code: 0"),
            "unexpected update.log:\n{log_text}"
        );
        assert!(
            log_text.contains("Relaunched "),
            "relaunch did not succeed in update.log:\n{log_text}"
        );
        assert!(
            !log_text.contains("failed"),
            "found failure in update.log:\n{log_text}"
        );

        let installed_args = std::fs::read_to_string(&installed_marker)
            .expect("fake installer ran")
            .trim()
            .to_string();
        assert!(
            installed_args.contains("/S") && installed_args.contains("/UPDATE"),
            "expected /S /UPDATE args, got: {installed_args}"
        );

        let relaunched_cwd = std::fs::read_to_string(&relaunched_marker)
            .expect("fake vela relaunched")
            .trim()
            .to_string();
        assert_eq!(
            relaunched_cwd.to_lowercase(),
            dir.to_string_lossy().to_lowercase()
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
