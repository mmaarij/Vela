use crate::db::{Database, UpsertMediaInput};
use crate::parser::parse_media_path;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

const VIDEO_EXTENSIONS: &[&str] = &[
    "mkv", "mp4", "m4v", "mov", "avi", "wmv", "ts", "m2ts", "webm", "flv", "mpg", "mpeg",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanResult {
    pub scanned_files: usize,
    pub removed_files: usize,
}

fn is_video_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| VIDEO_EXTENSIONS.contains(&ext.to_lowercase().as_str()))
        .unwrap_or(false)
}

fn is_sample_file(path: &Path, size_bytes: u64) -> bool {
    // Ignore tiny sample clips (< 60 MB with "sample" in name)
    if size_bytes < 60 * 1024 * 1024 {
        if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
            if name.to_lowercase().contains("sample") {
                return true;
            }
        }
    }
    false
}

pub fn scan_local_source(db: &Database, source_id: i64, root_dir: &str) -> Result<ScanResult, String> {
    let root = Path::new(root_dir);
    if !root.exists() {
        return Err(format!("Folder does not exist: {root_dir}"));
    }

    let mut found_paths = Vec::new();
    let mut scanned_files = 0usize;

    for entry in WalkDir::new(root)
        .follow_links(true)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !is_video_file(path) {
            continue;
        }

        let metadata = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let file_size = metadata.len();
        if is_sample_file(path, file_size) {
            continue;
        }

        let modified_at = metadata
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        let path_str = path.to_string_lossy().to_string();
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("video")
            .to_string();

        let parsed = parse_media_path(path);

        db.upsert_media_item(&UpsertMediaInput {
            source_id,
            file_path: &path_str,
            file_name: &file_name,
            file_size: file_size as i64,
            modified_at,
            media_type: &parsed.media_type,
            title: &parsed.title,
            year: parsed.year,
            season: parsed.season,
            episode: parsed.episode,
            resolution: parsed.resolution.as_deref(),
            codec: parsed.codec.as_deref(),
            hdr: parsed.hdr.as_deref(),
            audio: parsed.audio.as_deref(),
        })?;

        found_paths.push(path_str);
        scanned_files += 1;
    }

    let removed_files = db.prune_missing_files(source_id, &found_paths)?;
    db.mark_source_scanned(source_id)?;

    Ok(ScanResult {
        scanned_files,
        removed_files,
    })
}
