use crate::db::{Database, LibraryPayload, PlaybackProgress, SourceRecord};
use crate::mpv::MpvState;
use crate::scanner::{scan_local_source, ScanResult};
use crate::secrets;
use crate::smtc;
use crate::subtitles::{
    self, DownloadedSubtitle, LocalSubtitleFile, OpenSubtitlesStatus, SubtitleSearchResult,
};
use crate::tmdb::{self, MetadataSyncResult, TmdbSearchCandidate, TmdbStatus};
use crate::updater::{self, UpdateInfo};
use crate::vfs::{self, SftpConfig, WebDavConfig};
use std::path::Path;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};

// ---------------------------------------------------------------------------
// Source Management & Scanning (Local, WebDAV, SFTP)
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn add_local_source(
    db: State<'_, Arc<Database>>,
    path: String,
    name: Option<String>,
) -> Result<SourceRecord, String> {
    let folder_name = name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            Path::new(&path)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("Local Folder")
                .to_string()
        });

    let source = db.add_source(&folder_name, "local", &path, "{}")?;
    scan_local_source(&db, source.id, &source.uri)?;

    // Automatically enrich with TMDB if an API key is already configured
    if let Some(key) = tmdb::get_tmdb_key(&db) {
        let _ = tmdb::sync_library_metadata(&db, &key, false).await;
    }

    db.get_source(source.id)
}

#[tauri::command]
pub async fn test_webdav_source(
    url: String,
    username: String,
    password: String,
    ignore_tls: bool,
) -> Result<(), String> {
    vfs::test_webdav_connection(&url, &username, &password, ignore_tls).await
}

#[tauri::command]
pub async fn add_webdav_source(
    db: State<'_, Arc<Database>>,
    name: String,
    url: String,
    username: String,
    password: String,
    ignore_tls: bool,
) -> Result<SourceRecord, String> {
    let clean_url = url.trim().to_string();
    vfs::test_webdav_connection(&clean_url, &username, &password, ignore_tls).await?;

    let display_name = if name.trim().is_empty() {
        clean_url.clone()
    } else {
        name.trim().to_string()
    };

    let cfg = WebDavConfig {
        username,
        ignore_tls,
    };
    let cfg_json = serde_json::to_string(&cfg).map_err(|e| e.to_string())?;
    let source = db.add_source(&display_name, "webdav", &clean_url, &cfg_json)?;

    if !password.is_empty() {
        secrets::set_secret(&secrets::source_password_key(source.id), &password)?;
    }

    vfs::scan_webdav_source(&db, &source, Some(&password)).await?;

    if let Some(key) = tmdb::get_tmdb_key(&db) {
        let _ = tmdb::sync_library_metadata(&db, &key, false).await;
    }

    db.get_source(source.id)
}

#[tauri::command]
pub async fn test_sftp_source(
    host: String,
    port: u16,
    username: String,
    password: String,
    root_path: String,
) -> Result<(), String> {
    vfs::test_sftp_connection(&host, port, &username, &password, &root_path).await
}

#[tauri::command]
pub async fn add_sftp_source(
    db: State<'_, Arc<Database>>,
    name: String,
    host: String,
    port: u16,
    username: String,
    password: String,
    root_path: String,
) -> Result<SourceRecord, String> {
    let clean_host = host.trim().to_string();
    let clean_root = if root_path.trim().is_empty() {
        "/".to_string()
    } else {
        root_path.trim().to_string()
    };

    vfs::test_sftp_connection(&clean_host, port, &username, &password, &clean_root).await?;

    let display_name = if name.trim().is_empty() {
        format!("{clean_host} (SFTP)")
    } else {
        name.trim().to_string()
    };

    let uri = format!("sftp://{username}@{clean_host}:{port}{clean_root}");
    let cfg = SftpConfig {
        host: clean_host,
        port,
        username,
        root_path: clean_root,
    };
    let cfg_json = serde_json::to_string(&cfg).map_err(|e| e.to_string())?;
    let source = db.add_source(&display_name, "sftp", &uri, &cfg_json)?;

    secrets::set_secret(&secrets::source_password_key(source.id), &password)?;
    vfs::scan_sftp_source(&db, &source, &password).await?;

    if let Some(key) = tmdb::get_tmdb_key(&db) {
        let _ = tmdb::sync_library_metadata(&db, &key, false).await;
    }

    db.get_source(source.id)
}

#[tauri::command]
pub fn list_sources(db: State<'_, Arc<Database>>) -> Result<Vec<SourceRecord>, String> {
    db.list_sources()
}

#[tauri::command]
pub fn remove_source(db: State<'_, Arc<Database>>, source_id: i64) -> Result<(), String> {
    secrets::delete_secret(&secrets::source_password_key(source_id));
    db.remove_source(source_id)
}

async fn scan_single_source(db: &Database, source: &SourceRecord) -> Result<ScanResult, String> {
    match source.kind.as_str() {
        "local" => scan_local_source(db, source.id, &source.uri),
        "webdav" => {
            let pw = secrets::get_secret(&secrets::source_password_key(source.id));
            vfs::scan_webdav_source(db, source, pw.as_deref()).await
        }
        "sftp" => {
            let pw = secrets::get_secret(&secrets::source_password_key(source.id)).unwrap_or_default();
            vfs::scan_sftp_source(db, source, &pw).await
        }
        other => Err(format!("Unsupported source type: {other}")),
    }
}

#[tauri::command]
pub async fn scan_source(
    db: State<'_, Arc<Database>>,
    source_id: i64,
) -> Result<ScanResult, String> {
    let source = db.get_source(source_id)?;
    let result = scan_single_source(&db, &source).await?;
    if let Some(key) = tmdb::get_tmdb_key(&db) {
        let _ = tmdb::sync_library_metadata(&db, &key, false).await;
    }
    Ok(result)
}

#[tauri::command]
pub async fn scan_all_sources(db: State<'_, Arc<Database>>) -> Result<ScanResult, String> {
    let sources = db.list_sources()?;
    let mut total_scanned = 0;
    let mut total_removed = 0;
    for source in sources {
        if let Ok(res) = scan_single_source(&db, &source).await {
            total_scanned += res.scanned_files;
            total_removed += res.removed_files;
        }
    }
    if let Some(key) = tmdb::get_tmdb_key(&db) {
        let _ = tmdb::sync_library_metadata(&db, &key, false).await;
    }
    Ok(ScanResult {
        scanned_files: total_scanned,
        removed_files: total_removed,
    })
}

// ---------------------------------------------------------------------------
// Library & Playback State
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_library(db: State<'_, Arc<Database>>) -> Result<LibraryPayload, String> {
    db.get_library()
}

#[tauri::command]
pub fn wipe_local_database(
    app: AppHandle,
    db: State<'_, Arc<Database>>,
) -> Result<(), String> {
    if let Ok(sources) = db.list_sources() {
        for src in sources {
            secrets::delete_secret(&secrets::source_password_key(src.id));
        }
    }
    db.wipe_all_data()?;
    if let Ok(data_dir) = app.path().app_data_dir() {
        let _ = std::fs::remove_dir_all(data_dir.join("subtitles"));
    }
    Ok(())
}

#[tauri::command]
pub fn save_playback_progress(
    db: State<'_, Arc<Database>>,
    file_path: String,
    position_secs: f64,
    duration_secs: f64,
) -> Result<(), String> {
    db.save_playback_progress(&file_path, position_secs, duration_secs)
}

#[tauri::command]
pub fn get_playback_progress(
    db: State<'_, Arc<Database>>,
    file_path: String,
) -> Result<Option<PlaybackProgress>, String> {
    db.get_playback_progress(&file_path)
}

// ---------------------------------------------------------------------------
// TMDB Metadata & Fix Match
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_tmdb_status(db: State<'_, Arc<Database>>) -> TmdbStatus {
    tmdb::get_tmdb_status(&db)
}

#[tauri::command]
pub async fn save_tmdb_api_key(
    db: State<'_, Arc<Database>>,
    api_key: String,
) -> Result<bool, String> {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        tmdb::save_tmdb_key(&db, "")?;
        return Ok(false);
    }
    let valid = tmdb::verify_tmdb_key(trimmed).await?;
    if !valid {
        return Err("TMDB rejected this API key / token. Please double-check it.".to_string());
    }
    tmdb::save_tmdb_key(&db, trimmed)?;
    Ok(true)
}

#[tauri::command]
pub async fn sync_metadata(
    db: State<'_, Arc<Database>>,
    force: Option<bool>,
) -> Result<MetadataSyncResult, String> {
    let key = tmdb::get_tmdb_key(&db)
        .ok_or_else(|| "No TMDB API key configured yet. Add one in Settings.".to_string())?;
    tmdb::sync_library_metadata(&db, &key, force.unwrap_or(false)).await
}

#[tauri::command]
pub async fn search_tmdb_candidates(
    db: State<'_, Arc<Database>>,
    query: String,
    media_type: String,
    year: Option<i32>,
) -> Result<Vec<TmdbSearchCandidate>, String> {
    let key = tmdb::get_tmdb_key(&db)
        .ok_or_else(|| "No TMDB API key configured yet. Add one in Settings.".to_string())?;
    tmdb::search_tmdb(&key, &query, &media_type, year).await
}

#[tauri::command]
pub async fn fix_movie_match(
    db: State<'_, Arc<Database>>,
    media_id: i64,
    tmdb_id: i64,
) -> Result<(), String> {
    let key = tmdb::get_tmdb_key(&db)
        .ok_or_else(|| "No TMDB API key configured yet.".to_string())?;
    tmdb::apply_movie_match(&db, &key, media_id, tmdb_id).await
}

#[tauri::command]
pub async fn fix_tv_show_match(
    db: State<'_, Arc<Database>>,
    show_title: String,
    tmdb_id: i64,
) -> Result<usize, String> {
    let key = tmdb::get_tmdb_key(&db)
        .ok_or_else(|| "No TMDB API key configured yet.".to_string())?;
    let all = db.get_all_media_items()?;
    let target_lower = show_title.to_lowercase();
    let episodes: Vec<_> = all
        .into_iter()
        .filter(|m| m.media_type == "tv" && m.title.to_lowercase() == target_lower)
        .collect();
    if episodes.is_empty() {
        return Err("No matching TV show episodes found.".to_string());
    }
    tmdb::apply_tv_show_match(&db, &key, &episodes, tmdb_id).await
}

// ---------------------------------------------------------------------------
// Subtitles: Sidecar Discovery & OpenSubtitles Search/Download
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_opensubtitles_status(db: State<'_, Arc<Database>>) -> OpenSubtitlesStatus {
    subtitles::get_status(&db)
}

#[tauri::command]
pub async fn save_opensubtitles_config(
    db: State<'_, Arc<Database>>,
    api_key: String,
    username: Option<String>,
    password: Option<String>,
) -> Result<OpenSubtitlesStatus, String> {
    subtitles::save_config(
        &db,
        &api_key,
        username.as_deref(),
        password.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn search_opensubtitles(
    db: State<'_, Arc<Database>>,
    query: String,
    language: Option<String>,
    tmdb_id: Option<i64>,
    season: Option<i32>,
    episode: Option<i32>,
) -> Result<Vec<SubtitleSearchResult>, String> {
    let key = subtitles::get_api_key(&db).ok_or_else(|| {
        "No OpenSubtitles API key configured yet. Add your free key in Settings -> Advanced Settings.".to_string()
    })?;
    subtitles::search_subtitles(&key, &query, language.as_deref(), tmdb_id, season, episode).await
}

#[tauri::command]
pub async fn download_opensubtitle(
    app: AppHandle,
    db: State<'_, Arc<Database>>,
    file_id: i64,
    video_path: Option<String>,
) -> Result<DownloadedSubtitle, String> {
    let key = subtitles::get_api_key(&db).ok_or_else(|| {
        "No OpenSubtitles API key configured yet. Add your free key in Settings -> Advanced Settings.".to_string()
    })?;
    let cache_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("subtitles");
    subtitles::download_subtitle(&db, &key, file_id, &cache_dir, video_path.as_deref()).await
}

#[tauri::command]
pub fn list_local_sidecar_subtitles(video_path: String) -> Vec<LocalSubtitleFile> {
    subtitles::find_sidecar_subtitles(&video_path)
}

// ---------------------------------------------------------------------------
// Auto-Updater (GitHub Releases)
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateInfo, String> {
    updater::check_for_updates().await
}

#[tauri::command]
pub async fn install_update_and_relaunch(
    app: AppHandle,
    mpv: State<'_, MpvState>,
    download_url: String,
    asset_name: String,
) -> Result<(), String> {
    updater::download_and_install_update(&app, &mpv, &download_url, &asset_name).await
}

// ---------------------------------------------------------------------------
// OS System Media Transport Controls (Windows SMTC)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn smtc_update_metadata(
    window: tauri::WebviewWindow,
    app: AppHandle,
    title: String,
    artist: Option<String>,
    album: Option<String>,
    cover_url: Option<String>,
    duration_secs: Option<f64>,
) -> Result<(), String> {
    smtc::update_metadata(
        window,
        app,
        title,
        artist,
        album,
        cover_url,
        duration_secs,
    )
}

#[tauri::command]
pub fn smtc_update_playback(
    window: tauri::WebviewWindow,
    app: AppHandle,
    paused: bool,
    position_secs: Option<f64>,
) -> Result<(), String> {
    smtc::update_playback(window, app, paused, position_secs)
}

#[tauri::command]
pub fn smtc_clear(app: AppHandle) {
    smtc::clear(&app);
}
