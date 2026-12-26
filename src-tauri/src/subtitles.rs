use crate::db::Database;
use crate::secrets;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const OS_API_BASE: &str = "https://api.opensubtitles.com/api/v1";
const OS_USER_AGENT: &str = "Vela v1.0.0";
const SUBTITLE_EXTENSIONS: &[&str] = &["srt", "ass", "ssa", "vtt", "sub"];
const BUILTIN_OPENSUBTITLES_KEY: Option<&str> = option_env!("VELA_OPENSUBTITLES_API_KEY");
const BUILTIN_OPENSUBTITLES_USER: Option<&str> = option_env!("VELA_OPENSUBTITLES_USERNAME");
const BUILTIN_OPENSUBTITLES_PASS: Option<&str> = option_env!("VELA_OPENSUBTITLES_PASSWORD");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenSubtitlesStatus {
    pub configured: bool,
    pub using_builtin: bool,
    pub has_account: bool,
    pub username: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubtitleSearchResult {
    pub file_id: i64,
    pub file_name: String,
    pub release: String,
    pub language: String,
    pub download_count: i64,
    pub hearing_impaired: bool,
    pub fps: Option<f64>,
    pub uploader: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalSubtitleFile {
    pub path: String,
    pub name: String,
    pub ext: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadedSubtitle {
    pub saved_path: String,
    pub file_name: String,
    pub remaining: Option<i64>,
}

#[derive(Deserialize)]
struct OsSearchResponse {
    #[serde(default)]
    data: Vec<OsSearchItem>,
}

#[derive(Deserialize)]
struct OsSearchItem {
    attributes: OsSearchAttributes,
}

#[derive(Deserialize)]
struct OsSearchAttributes {
    language: Option<String>,
    download_count: Option<i64>,
    hearing_impaired: Option<bool>,
    release: Option<String>,
    fps: Option<f64>,
    uploader: Option<OsUploader>,
    #[serde(default)]
    files: Vec<OsFileEntry>,
}

#[derive(Deserialize)]
struct OsUploader {
    name: Option<String>,
}

#[derive(Deserialize)]
struct OsFileEntry {
    file_id: i64,
    file_name: Option<String>,
}

#[derive(Deserialize)]
struct OsLoginResponse {
    token: Option<String>,
}

#[derive(Deserialize)]
struct OsDownloadResponse {
    link: Option<String>,
    file_name: Option<String>,
    remaining: Option<i64>,
    message: Option<String>,
}

pub fn get_custom_api_key(db: &Database) -> Option<String> {
    secrets::get_secret(secrets::OPENSUBTITLES_KEY_SECRET)
        .or_else(|| db.get_setting("opensubtitles_api_key").ok().flatten())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn get_builtin_api_key() -> Option<String> {
    BUILTIN_OPENSUBTITLES_KEY
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn get_api_key(db: &Database) -> Option<String> {
    get_custom_api_key(db).or_else(get_builtin_api_key)
}

fn get_account_credentials(db: &Database) -> Option<(String, String)> {
    let custom_user = secrets::get_secret(secrets::OPENSUBTITLES_USER_SECRET)
        .or_else(|| db.get_setting("opensubtitles_username").ok().flatten())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let custom_pass = secrets::get_secret(secrets::OPENSUBTITLES_PASS_SECRET)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if let (Some(u), Some(p)) = (custom_user, custom_pass) {
        return Some((u, p));
    }

    let builtin_user = BUILTIN_OPENSUBTITLES_USER
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let builtin_pass = BUILTIN_OPENSUBTITLES_PASS
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    match (builtin_user, builtin_pass) {
        (Some(u), Some(p)) => Some((u, p)),
        _ => None,
    }
}

pub fn get_status(db: &Database) -> OpenSubtitlesStatus {
    let custom = get_custom_api_key(db).is_some();
    let builtin = !custom && get_builtin_api_key().is_some();
    let configured = custom || builtin;
    let creds = get_account_credentials(db);
    OpenSubtitlesStatus {
        configured,
        using_builtin: builtin,
        has_account: creds.is_some(),
        username: creds.map(|(u, _)| u),
    }
}

pub async fn save_config(
    db: &Database,
    api_key: &str,
    username: Option<&str>,
    password: Option<&str>,
) -> Result<OpenSubtitlesStatus, String> {
    let trimmed_key = api_key.trim();
    if trimmed_key.is_empty() {
        let _ = secrets::set_secret(secrets::OPENSUBTITLES_KEY_SECRET, "");
        let _ = db.set_setting("opensubtitles_api_key", "");
        let _ = secrets::set_secret(secrets::OPENSUBTITLES_USER_SECRET, "");
        let _ = secrets::set_secret(secrets::OPENSUBTITLES_PASS_SECRET, "");
        let _ = db.set_setting("opensubtitles_username", "");
        return Ok(get_status(db));
    }

    // Quick verification request against OpenSubtitles /infos/languages
    let client = Client::new();
    let check = client
        .get(format!("{OS_API_BASE}/infos/languages"))
        .header("Api-Key", trimmed_key)
        .header("User-Agent", OS_USER_AGENT)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("Network error reaching OpenSubtitles: {e}"))?;

    if !check.status().is_success() {
        return Err(format!(
            "OpenSubtitles rejected this API key (HTTP {})",
            check.status().as_u16()
        ));
    }

    if secrets::set_secret(secrets::OPENSUBTITLES_KEY_SECRET, trimmed_key).is_err() {
        db.set_setting("opensubtitles_api_key", trimmed_key)?;
    } else {
        let _ = db.set_setting("opensubtitles_api_key", "");
    }

    if let (Some(u), Some(p)) = (username, password) {
        let u_trim = u.trim();
        let p_trim = p.trim();
        if !u_trim.is_empty() && !p_trim.is_empty() {
            // Verify login credentials too
            let _ = login_jwt(&client, trimmed_key, u_trim, p_trim).await?;
            let _ = secrets::set_secret(secrets::OPENSUBTITLES_USER_SECRET, u_trim);
            let _ = secrets::set_secret(secrets::OPENSUBTITLES_PASS_SECRET, p_trim);
            let _ = db.set_setting("opensubtitles_username", u_trim);
        } else if u_trim.is_empty() {
            let _ = secrets::set_secret(secrets::OPENSUBTITLES_USER_SECRET, "");
            let _ = secrets::set_secret(secrets::OPENSUBTITLES_PASS_SECRET, "");
            let _ = db.set_setting("opensubtitles_username", "");
        }
    }

    Ok(get_status(db))
}

async fn login_jwt(
    client: &Client,
    api_key: &str,
    username: &str,
    password: &str,
) -> Result<String, String> {
    let resp = client
        .post(format!("{OS_API_BASE}/login"))
        .header("Api-Key", api_key)
        .header("User-Agent", OS_USER_AGENT)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .json(&serde_json::json!({
            "username": username,
            "password": password
        }))
        .send()
        .await
        .map_err(|e| format!("OpenSubtitles login request failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "OpenSubtitles login failed (HTTP {}). Check username/password.",
            resp.status().as_u16()
        ));
    }

    let body: OsLoginResponse = resp.json().await.map_err(|e| e.to_string())?;
    body.token
        .ok_or_else(|| "OpenSubtitles login response missing JWT token".to_string())
}

pub async fn search_subtitles(
    api_key: &str,
    query: &str,
    language: Option<&str>,
    tmdb_id: Option<i64>,
    season: Option<i32>,
    episode: Option<i32>,
) -> Result<Vec<SubtitleSearchResult>, String> {
    let client = Client::new();
    let mut params: Vec<(&str, String)> = Vec::new();

    if !query.trim().is_empty() {
        params.push(("query", query.trim().to_string()));
    }
    if let Some(lang) = language.filter(|l| !l.trim().is_empty() && *l != "all") {
        params.push(("languages", lang.trim().to_lowercase()));
    }
    if let Some(tid) = tmdb_id {
        if season.is_some() {
            params.push(("parent_tmdb_id", tid.to_string()));
        } else {
            params.push(("tmdb_id", tid.to_string()));
        }
    }
    if let Some(s) = season {
        params.push(("season_number", s.to_string()));
    }
    if let Some(e) = episode {
        params.push(("episode_number", e.to_string()));
    }
    params.push(("order_by", "download_count".to_string()));
    params.push(("order_direction", "desc".to_string()));

    let resp = client
        .get(format!("{OS_API_BASE}/subtitles"))
        .header("Api-Key", api_key)
        .header("User-Agent", OS_USER_AGENT)
        .header("Accept", "application/json")
        .query(&params)
        .send()
        .await
        .map_err(|e| format!("OpenSubtitles search failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "OpenSubtitles search returned HTTP {}",
            resp.status().as_u16()
        ));
    }

    let parsed: OsSearchResponse = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse OpenSubtitles results: {e}"))?;

    let mut out = Vec::new();
    for item in parsed.data {
        let attr = item.attributes;
        let Some(first_file) = attr.files.into_iter().next() else {
            continue;
        };
        let file_name = first_file
            .file_name
            .unwrap_or_else(|| format!("subtitle_{}.srt", first_file.file_id));
        let release = attr
            .release
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| file_name.clone());

        out.push(SubtitleSearchResult {
            file_id: first_file.file_id,
            file_name,
            release,
            language: attr.language.unwrap_or_else(|| "en".to_string()),
            download_count: attr.download_count.unwrap_or(0),
            hearing_impaired: attr.hearing_impaired.unwrap_or(false),
            fps: attr.fps,
            uploader: attr.uploader.and_then(|u| u.name),
        });
    }

    Ok(out)
}

pub async fn download_subtitle(
    db: &Database,
    api_key: &str,
    file_id: i64,
    subtitles_cache_dir: &Path,
    preferred_video_path: Option<&str>,
) -> Result<DownloadedSubtitle, String> {
    let client = Client::new();

    // Use account JWT from custom or built-in OpenSubtitles credentials
    let jwt = match get_account_credentials(db) {
        Some((u, p)) => login_jwt(&client, api_key, &u, &p).await.ok(),
        None => None,
    };

    let mut req = client
        .post(format!("{OS_API_BASE}/download"))
        .header("Api-Key", api_key)
        .header("User-Agent", OS_USER_AGENT)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .json(&serde_json::json!({ "file_id": file_id }));

    if let Some(ref token) = jwt {
        req = req.bearer_auth(token);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("OpenSubtitles download request failed: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!(
            "OpenSubtitles download failed (HTTP {status}): {text}"
        ));
    }

    let info: OsDownloadResponse = resp.json().await.map_err(|e| e.to_string())?;
    let link = info.link.ok_or_else(|| {
        info.message
            .unwrap_or_else(|| "OpenSubtitles did not return a download link".to_string())
    })?;

    let raw_name = info
        .file_name
        .unwrap_or_else(|| format!("opensubtitles_{file_id}.srt"));
    let safe_name: String = raw_name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            _ => c,
        })
        .collect();

    let bytes = client
        .get(&link)
        .header("User-Agent", OS_USER_AGENT)
        .send()
        .await
        .map_err(|e| format!("Failed downloading subtitle file: {e}"))?
        .bytes()
        .await
        .map_err(|e| format!("Failed reading subtitle bytes: {e}"))?;

    // Save next to local video file if writable, otherwise in Vela's subtitles cache dir
    let dest_path = choose_subtitle_dest(subtitles_cache_dir, preferred_video_path, &safe_name)?;
    std::fs::write(&dest_path, &bytes)
        .map_err(|e| format!("Failed saving subtitle to {}: {e}", dest_path.display()))?;

    let _ = db; // kept for future subtitle history tracking
    Ok(DownloadedSubtitle {
        saved_path: dest_path.to_string_lossy().into_owned(),
        file_name: safe_name,
        remaining: info.remaining,
    })
}

fn choose_subtitle_dest(
    cache_dir: &Path,
    preferred_video_path: Option<&str>,
    file_name: &str,
) -> Result<PathBuf, String> {
    if let Some(vpath) = preferred_video_path {
        let p = Path::new(vpath);
        if p.exists() {
            if let Some(parent) = p.parent() {
                let candidate = parent.join(file_name);
                if std::fs::OpenOptions::new()
                    .write(true)
                    .create(true)
                    .open(&candidate)
                    .is_ok()
                {
                    return Ok(candidate);
                }
            }
        }
    }

    std::fs::create_dir_all(cache_dir)
        .map_err(|e| format!("Failed to create subtitles cache dir: {e}"))?;
    Ok(cache_dir.join(file_name))
}

/// Discover local sidecar `.srt`, `.ass`, `.ssa`, `.vtt`, `.sub` files next to a video
/// (including `Subs/` and `Subtitles/` subfolders).
pub fn find_sidecar_subtitles(video_path: &str) -> Vec<LocalSubtitleFile> {
    let path = Path::new(video_path);
    let Some(parent) = path.parent() else {
        return Vec::new();
    };
    if !parent.exists() {
        return Vec::new();
    }

    let mut dirs = vec![parent.to_path_buf()];
    for sub in ["Subs", "Subtitles", "subs", "subtitles"] {
        let d = parent.join(sub);
        if d.is_dir() {
            dirs.push(d);
        }
    }

    let mut found = Vec::new();
    for dir in dirs {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_lowercase())
                    .unwrap_or_default();
                if SUBTITLE_EXTENSIONS.contains(&ext.as_str()) {
                    let name = p
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("subtitle")
                        .to_string();
                    found.push(LocalSubtitleFile {
                        path: p.to_string_lossy().into_owned(),
                        name,
                        ext,
                    });
                }
            }
        }
    }

    found.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    found
}
