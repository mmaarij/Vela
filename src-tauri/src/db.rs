use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

pub struct Database {
    pub conn: Mutex<Connection>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceRecord {
    pub id: i64,
    pub name: String,
    pub kind: String, // "local" | "webdav" | "sftp" | "smb"
    pub uri: String,
    pub config_json: String,
    pub created_at: String,
    pub last_scanned_at: Option<String>,
    pub item_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaItem {
    pub id: i64,
    pub source_id: i64,
    pub source_kind: String,
    pub file_path: String,
    pub file_name: String,
    pub file_size: i64,
    pub media_type: String,
    pub title: String,
    pub year: Option<i32>,
    pub season: Option<i32>,
    pub episode: Option<i32>,
    pub resolution: Option<String>,
    pub codec: Option<String>,
    pub hdr: Option<String>,
    pub audio: Option<String>,
    pub tmdb_id: Option<i64>,
    pub imdb_id: Option<String>,
    pub poster_url: Option<String>,
    pub backdrop_url: Option<String>,
    pub overview: Option<String>,
    pub rating: Option<f64>,
    pub genres: Option<String>,
    pub episode_title: Option<String>,
    pub still_url: Option<String>,
    pub metadata_fetched: bool,
    pub position_secs: f64,
    pub duration_secs: f64,
    pub watched: bool,
    pub last_played_at: Option<String>,
    pub added_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TvSeasonGroup {
    pub season_number: i32,
    pub episodes: Vec<MediaItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TvShowGroup {
    pub title: String,
    pub year: Option<i32>,
    pub tmdb_id: Option<i64>,
    pub poster_url: Option<String>,
    pub backdrop_url: Option<String>,
    pub overview: Option<String>,
    pub rating: Option<f64>,
    pub genres: Option<String>,
    pub episode_count: usize,
    pub watched_count: usize,
    pub seasons: Vec<TvSeasonGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryPayload {
    pub continue_watching: Vec<MediaItem>,
    pub recently_added: Vec<MediaItem>,
    pub movies: Vec<MediaItem>,
    pub tv_shows: Vec<TvShowGroup>,
    pub total_items: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackProgress {
    pub file_path: String,
    pub position_secs: f64,
    pub duration_secs: f64,
    pub watched: bool,
}

pub struct UpsertMediaInput<'a> {
    pub source_id: i64,
    pub file_path: &'a str,
    pub file_name: &'a str,
    pub file_size: i64,
    pub modified_at: i64,
    pub media_type: &'a str,
    pub title: &'a str,
    pub year: Option<i32>,
    pub season: Option<i32>,
    pub episode: Option<i32>,
    pub resolution: Option<&'a str>,
    pub codec: Option<&'a str>,
    pub hdr: Option<&'a str>,
    pub audio: Option<&'a str>,
}

pub struct MetadataPatch {
    pub tmdb_id: Option<i64>,
    pub imdb_id: Option<String>,
    pub title: Option<String>,
    pub year: Option<i32>,
    pub poster_url: Option<String>,
    pub backdrop_url: Option<String>,
    pub overview: Option<String>,
    pub rating: Option<f64>,
    pub genres: Option<String>,
    pub episode_title: Option<String>,
    pub still_url: Option<String>,
}

fn tv_show_group_key(item: &MediaItem) -> String {
    if let Some(tid) = item.tmdb_id {
        format!("tmdb:{tid}")
    } else {
        item.title.to_lowercase()
    }
}

fn ensure_column(conn: &Connection, table: &str, column: &str, col_type: &str) -> Result<(), String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(|e| e.to_string())?;
    let exists = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .any(|name| name == column);

    if !exists {
        conn.execute(
            &format!("ALTER TABLE {table} ADD COLUMN {column} {col_type}"),
            [],
        )
        .map_err(|e| format!("Failed migrating {table}.{column}: {e}"))?;
    }
    Ok(())
}

impl Database {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create db dir: {e}"))?;
        }
        let conn = Connection::open(db_path).map_err(|e| format!("Failed to open sqlite: {e}"))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sources (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                kind TEXT NOT NULL,
                uri TEXT NOT NULL UNIQUE,
                config_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                last_scanned_at TEXT
            );

            CREATE TABLE IF NOT EXISTS media_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
                file_path TEXT NOT NULL UNIQUE,
                file_name TEXT NOT NULL,
                file_size INTEGER NOT NULL DEFAULT 0,
                modified_at INTEGER NOT NULL DEFAULT 0,
                media_type TEXT NOT NULL,
                title TEXT NOT NULL,
                year INTEGER,
                season INTEGER,
                episode INTEGER,
                resolution TEXT,
                codec TEXT,
                hdr TEXT,
                audio TEXT,
                tmdb_id INTEGER,
                imdb_id TEXT,
                poster_url TEXT,
                backdrop_url TEXT,
                overview TEXT,
                rating REAL,
                genres TEXT,
                episode_title TEXT,
                still_url TEXT,
                metadata_fetched INTEGER NOT NULL DEFAULT 0,
                position_secs REAL NOT NULL DEFAULT 0,
                duration_secs REAL NOT NULL DEFAULT 0,
                watched INTEGER NOT NULL DEFAULT 0,
                last_played_at TEXT,
                added_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS standalone_progress (
                file_path TEXT PRIMARY KEY,
                position_secs REAL NOT NULL DEFAULT 0,
                duration_secs REAL NOT NULL DEFAULT 0,
                watched INTEGER NOT NULL DEFAULT 0,
                last_played_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_media_source ON media_items(source_id);
            CREATE INDEX IF NOT EXISTS idx_media_type ON media_items(media_type);
            ",
        )
        .map_err(|e| format!("Failed to init sqlite schema: {e}"))?;

        // Safe additive migrations for databases created in Phase 1
        ensure_column(&conn, "media_items", "rating", "REAL")?;
        ensure_column(&conn, "media_items", "genres", "TEXT")?;
        ensure_column(&conn, "media_items", "episode_title", "TEXT")?;
        ensure_column(&conn, "media_items", "still_url", "TEXT")?;
        ensure_column(&conn, "media_items", "imdb_id", "TEXT")?;
        ensure_column(
            &conn,
            "media_items",
            "metadata_fetched",
            "INTEGER NOT NULL DEFAULT 0",
        )?;

        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![key],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn add_source(
        &self,
        name: &str,
        kind: &str,
        uri: &str,
        config_json: &str,
    ) -> Result<SourceRecord, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();

        conn.execute(
            "INSERT INTO sources (name, kind, uri, config_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(uri) DO UPDATE SET
                name = excluded.name,
                config_json = excluded.config_json",
            params![name, kind, uri, config_json, now],
        )
        .map_err(|e| format!("Failed to insert source: {e}"))?;

        conn.query_row(
            "SELECT s.id, s.name, s.kind, s.uri, s.config_json, s.created_at, s.last_scanned_at,
                    (SELECT COUNT(*) FROM media_items m WHERE m.source_id = s.id)
             FROM sources s WHERE s.uri = ?1",
            params![uri],
            |row| {
                Ok(SourceRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    kind: row.get(2)?,
                    uri: row.get(3)?,
                    config_json: row.get(4)?,
                    created_at: row.get(5)?,
                    last_scanned_at: row.get(6)?,
                    item_count: row.get(7)?,
                })
            },
        )
        .map_err(|e| format!("Failed to fetch source: {e}"))
    }

    pub fn list_sources(&self) -> Result<Vec<SourceRecord>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT s.id, s.name, s.kind, s.uri, s.config_json, s.created_at, s.last_scanned_at,
                        (SELECT COUNT(*) FROM media_items m WHERE m.source_id = s.id)
                 FROM sources s ORDER BY s.created_at DESC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                Ok(SourceRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    kind: row.get(2)?,
                    uri: row.get(3)?,
                    config_json: row.get(4)?,
                    created_at: row.get(5)?,
                    last_scanned_at: row.get(6)?,
                    item_count: row.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r.map_err(|e| e.to_string())?);
        }
        Ok(list)
    }

    pub fn get_source(&self, source_id: i64) -> Result<SourceRecord, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT s.id, s.name, s.kind, s.uri, s.config_json, s.created_at, s.last_scanned_at,
                    (SELECT COUNT(*) FROM media_items m WHERE m.source_id = s.id)
             FROM sources s WHERE s.id = ?1",
            params![source_id],
            |row| {
                Ok(SourceRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    kind: row.get(2)?,
                    uri: row.get(3)?,
                    config_json: row.get(4)?,
                    created_at: row.get(5)?,
                    last_scanned_at: row.get(6)?,
                    item_count: row.get(7)?,
                })
            },
        )
        .map_err(|e| format!("Source not found: {e}"))
    }

    pub fn remove_source(&self, source_id: i64) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM sources WHERE id = ?1", params![source_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn mark_source_scanned(&self, source_id: i64) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE sources SET last_scanned_at = ?1 WHERE id = ?2",
            params![now, source_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn upsert_media_item(&self, item: &UpsertMediaInput<'_>) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        // Preserve already-fetched TMDB title/year if metadata_fetched = 1
        conn.execute(
            "INSERT INTO media_items (
                source_id, file_path, file_name, file_size, modified_at,
                media_type, title, year, season, episode,
                resolution, codec, hdr, audio, added_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
            ON CONFLICT(file_path) DO UPDATE SET
                file_size = excluded.file_size,
                modified_at = excluded.modified_at,
                resolution = excluded.resolution,
                codec = excluded.codec,
                hdr = excluded.hdr,
                audio = excluded.audio,
                title = CASE WHEN media_items.metadata_fetched = 1 THEN media_items.title ELSE excluded.title END,
                year = CASE WHEN media_items.metadata_fetched = 1 THEN media_items.year ELSE excluded.year END,
                media_type = CASE WHEN media_items.metadata_fetched = 1 THEN media_items.media_type ELSE excluded.media_type END,
                season = CASE WHEN media_items.metadata_fetched = 1 THEN media_items.season ELSE excluded.season END,
                episode = CASE WHEN media_items.metadata_fetched = 1 THEN media_items.episode ELSE excluded.episode END",
            params![
                item.source_id,
                item.file_path,
                item.file_name,
                item.file_size,
                item.modified_at,
                item.media_type,
                item.title,
                item.year,
                item.season,
                item.episode,
                item.resolution,
                item.codec,
                item.hdr,
                item.audio,
                now
            ],
        )
        .map_err(|e| format!("Failed to upsert media item: {e}"))?;
        Ok(())
    }

    pub fn update_item_metadata(&self, media_id: i64, patch: &MetadataPatch) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE media_items SET
                tmdb_id = COALESCE(?1, tmdb_id),
                imdb_id = COALESCE(?2, imdb_id),
                title = COALESCE(?3, title),
                year = COALESCE(?4, year),
                poster_url = COALESCE(?5, poster_url),
                backdrop_url = COALESCE(?6, backdrop_url),
                overview = COALESCE(?7, overview),
                rating = COALESCE(?8, rating),
                genres = COALESCE(?9, genres),
                episode_title = COALESCE(?10, episode_title),
                still_url = COALESCE(?11, still_url),
                metadata_fetched = 1
             WHERE id = ?12",
            params![
                patch.tmdb_id,
                patch.imdb_id,
                patch.title,
                patch.year,
                patch.poster_url,
                patch.backdrop_url,
                patch.overview,
                patch.rating,
                patch.genres,
                patch.episode_title,
                patch.still_url,
                media_id
            ],
        )
        .map_err(|e| format!("Failed to update metadata: {e}"))?;
        Ok(())
    }

    pub fn set_item_imdb_id(&self, media_id: i64, imdb_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE media_items SET imdb_id = ?1 WHERE id = ?2",
            params![imdb_id, media_id],
        )
        .map_err(|e| format!("Failed to save IMDb ID: {e}"))?;
        Ok(())
    }

    pub fn set_imdb_id_for_tmdb(
        &self,
        media_type: &str,
        tmdb_id: i64,
        imdb_id: &str,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE media_items SET imdb_id = ?1 WHERE media_type = ?2 AND tmdb_id = ?3",
            params![imdb_id, media_type, tmdb_id],
        )
        .map_err(|e| format!("Failed to cache IMDb ID by TMDB ID: {e}"))?;
        Ok(())
    }

    pub fn get_media_item(&self, media_id: i64) -> Result<MediaItem, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT m.id, m.source_id, s.kind, m.file_path, m.file_name, m.file_size, m.media_type, m.title,
                    m.year, m.season, m.episode, m.resolution, m.codec, m.hdr, m.audio,
                    m.tmdb_id, m.imdb_id, m.poster_url, m.backdrop_url, m.overview,
                    m.rating, m.genres, m.episode_title, m.still_url, m.metadata_fetched,
                    m.position_secs, m.duration_secs, m.watched, m.last_played_at, m.added_at
             FROM media_items m
             JOIN sources s ON s.id = m.source_id
             WHERE m.id = ?1",
            params![media_id],
            Self::row_to_media_item,
        )
        .map_err(|e| format!("Media item not found: {e}"))
    }

    pub fn get_all_media_items(&self) -> Result<Vec<MediaItem>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT m.id, m.source_id, s.kind, m.file_path, m.file_name, m.file_size, m.media_type, m.title,
                        m.year, m.season, m.episode, m.resolution, m.codec, m.hdr, m.audio,
                        m.tmdb_id, m.imdb_id, m.poster_url, m.backdrop_url, m.overview,
                        m.rating, m.genres, m.episode_title, m.still_url, m.metadata_fetched,
                        m.position_secs, m.duration_secs, m.watched, m.last_played_at, m.added_at
                 FROM media_items m
                 JOIN sources s ON s.id = m.source_id
                 ORDER BY m.title ASC, m.season ASC, m.episode ASC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], Self::row_to_media_item)
            .map_err(|e| e.to_string())?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r.map_err(|e| e.to_string())?);
        }
        Ok(list)
    }

    fn row_to_media_item(row: &rusqlite::Row<'_>) -> rusqlite::Result<MediaItem> {
        Ok(MediaItem {
            id: row.get(0)?,
            source_id: row.get(1)?,
            source_kind: row.get(2)?,
            file_path: row.get(3)?,
            file_name: row.get(4)?,
            file_size: row.get(5)?,
            media_type: row.get(6)?,
            title: row.get(7)?,
            year: row.get(8)?,
            season: row.get(9)?,
            episode: row.get(10)?,
            resolution: row.get(11)?,
            codec: row.get(12)?,
            hdr: row.get(13)?,
            audio: row.get(14)?,
            tmdb_id: row.get(15)?,
            imdb_id: row.get(16)?,
            poster_url: row.get(17)?,
            backdrop_url: row.get(18)?,
            overview: row.get(19)?,
            rating: row.get(20)?,
            genres: row.get(21)?,
            episode_title: row.get(22)?,
            still_url: row.get(23)?,
            metadata_fetched: row.get::<_, i32>(24)? != 0,
            position_secs: row.get(25)?,
            duration_secs: row.get(26)?,
            watched: row.get::<_, i32>(27)? != 0,
            last_played_at: row.get(28)?,
            added_at: row.get(29)?,
        })
    }

    pub fn prune_missing_files(&self, source_id: i64, existing_paths: &[String]) -> Result<usize, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT id, file_path FROM media_items WHERE source_id = ?1")
            .map_err(|e| e.to_string())?;

        let existing_set: std::collections::HashSet<&str> =
            existing_paths.iter().map(|s| s.as_str()).collect();

        let to_delete: Vec<i64> = stmt
            .query_map(params![source_id], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?
            .filter_map(|res| res.ok())
            .filter(|(_, path)| !existing_set.contains(path.as_str()))
            .map(|(id, _)| id)
            .collect();

        let count = to_delete.len();
        for id in to_delete {
            conn.execute("DELETE FROM media_items WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
        }
        Ok(count)
    }

    pub fn save_playback_progress(
        &self,
        file_path: &str,
        position_secs: f64,
        duration_secs: f64,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        let watched = if duration_secs > 0.0 && (position_secs / duration_secs) >= 0.92 {
            1
        } else {
            0
        };

        conn.execute(
            "UPDATE media_items
             SET position_secs = ?1, duration_secs = ?2, watched = ?3, last_played_at = ?4
             WHERE file_path = ?5",
            params![position_secs, duration_secs, watched, now, file_path],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "INSERT INTO standalone_progress (file_path, position_secs, duration_secs, watched, last_played_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(file_path) DO UPDATE SET
                position_secs = excluded.position_secs,
                duration_secs = excluded.duration_secs,
                watched = excluded.watched,
                last_played_at = excluded.last_played_at",
            params![file_path, position_secs, duration_secs, watched, now],
        )
        .map_err(|e| e.to_string())?;

        Ok(())
    }

    pub fn get_playback_progress(&self, file_path: &str) -> Result<Option<PlaybackProgress>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let row = conn
            .query_row(
                "SELECT file_path, position_secs, duration_secs, watched
                 FROM standalone_progress WHERE file_path = ?1",
                params![file_path],
                |r| {
                    Ok(PlaybackProgress {
                        file_path: r.get(0)?,
                        position_secs: r.get(1)?,
                        duration_secs: r.get(2)?,
                        watched: r.get::<_, i32>(3)? != 0,
                    })
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;
        Ok(row)
    }

    pub fn get_library(&self) -> Result<LibraryPayload, String> {
        let all_items = self.get_all_media_items()?;
        let total_items = all_items.len();

        // Sort all meaningfully played items by most recent first, then keep only
        // the single most recently played episode per TV show in Continue Watching.
        // Older episodes keep their saved progress in the DB for the TV show page.
        let mut played_items: Vec<&MediaItem> = all_items
            .iter()
            .filter(|m| m.last_played_at.is_some() && (m.watched || m.position_secs > 5.0))
            .collect();
        played_items.sort_by(|a, b| b.last_played_at.cmp(&a.last_played_at));

        let mut seen_shows: HashSet<String> = HashSet::new();
        let mut continue_watching: Vec<MediaItem> = Vec::new();
        for item in played_items {
            if item.media_type == "tv" {
                let show_key = tv_show_group_key(item);
                if !seen_shows.insert(show_key) {
                    continue;
                }
            }
            if !item.watched && item.position_secs > 5.0 {
                continue_watching.push(item.clone());
                if continue_watching.len() >= 12 {
                    break;
                }
            }
        }

        let mut recently_added = all_items.clone();
        recently_added.sort_by(|a, b| b.added_at.cmp(&a.added_at));
        recently_added.truncate(18);

        let mut movies = Vec::new();
        let mut tv_map: BTreeMap<String, Vec<MediaItem>> = BTreeMap::new();

        for item in all_items {
            if item.media_type == "tv" {
                let group_key = tv_show_group_key(&item);
                tv_map.entry(group_key).or_default().push(item);
            } else {
                movies.push(item);
            }
        }

        let mut tv_shows = Vec::new();
        for (_, episodes) in tv_map {
            let first = &episodes[0];
            let watched_count = episodes.iter().filter(|e| e.watched).count();
            let episode_count = episodes.len();

            let mut seasons_map: BTreeMap<i32, Vec<MediaItem>> = BTreeMap::new();
            for ep in episodes.clone() {
                seasons_map
                    .entry(ep.season.unwrap_or(1))
                    .or_default()
                    .push(ep);
            }

            let seasons = seasons_map
                .into_iter()
                .map(|(season_number, mut eps)| {
                    eps.sort_by_key(|e| e.episode.unwrap_or(0));
                    TvSeasonGroup {
                        season_number,
                        episodes: eps,
                    }
                })
                .collect();

            tv_shows.push(TvShowGroup {
                title: first.title.clone(),
                year: first.year,
                tmdb_id: first.tmdb_id,
                poster_url: first.poster_url.clone(),
                backdrop_url: first.backdrop_url.clone(),
                overview: first.overview.clone(),
                rating: first.rating,
                genres: first.genres.clone(),
                episode_count,
                watched_count,
                seasons,
            });
        }

        tv_shows.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));

        Ok(LibraryPayload {
            continue_watching,
            recently_added,
            movies,
            tv_shows,
            total_items,
        })
    }

    pub fn wipe_all_data(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch(
            "
            BEGIN IMMEDIATE;
            DELETE FROM media_items;
            DELETE FROM sources;
            DELETE FROM standalone_progress;
            DELETE FROM settings;
            DELETE FROM sqlite_sequence WHERE name IN ('media_items', 'sources');
            COMMIT;
            VACUUM;
            ",
        )
        .map_err(|e| format!("Failed wiping local database: {e}"))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_db() -> Database {
        let dir = std::env::temp_dir().join(format!("vela-db-test-{}", uuid::Uuid::new_v4()));
        Database::open(&dir.join("vela.db")).expect("open test db")
    }

    #[test]
    fn continue_watching_keeps_only_most_recent_episode_per_show() {
        let db = test_db();
        let src = db.add_source("Local", "local", "C:\\Shows", "{}").unwrap();

        for (ep, path) in [
            (1, "C:\\Shows\\The Terror S01E01.mkv"),
            (3, "C:\\Shows\\The Terror S01E03.mkv"),
            (8, "C:\\Shows\\The Terror S01E08.mkv"),
            (9, "C:\\Shows\\The Terror S01E09.mkv"),
        ] {
            db.upsert_media_item(&UpsertMediaInput {
                source_id: src.id,
                file_path: path,
                file_name: path,
                file_size: 1000,
                modified_at: 0,
                media_type: "tv",
                title: "The Terror",
                year: Some(2018),
                season: Some(1),
                episode: Some(ep),
                resolution: None,
                codec: None,
                hdr: None,
                audio: None,
            })
            .unwrap();
        }

        // Set explicit timestamps so ordering is deterministic
        {
            let conn = db.conn.lock().unwrap();
            for (path, pos, ts) in [
                ("C:\\Shows\\The Terror S01E01.mkv", 120.0, "2026-01-01T01:00:00Z"),
                ("C:\\Shows\\The Terror S01E08.mkv", 300.0, "2026-01-01T02:00:00Z"),
                ("C:\\Shows\\The Terror S01E09.mkv", 600.0, "2026-01-01T03:00:00Z"),
                ("C:\\Shows\\The Terror S01E03.mkv", 450.0, "2026-01-01T04:00:00Z"),
            ] {
                conn.execute(
                    "UPDATE media_items SET position_secs = ?1, duration_secs = 3000.0, watched = 0, last_played_at = ?2 WHERE file_path = ?3",
                    params![pos, ts, path],
                )
                .unwrap();
            }
        }

        let lib = db.get_library().unwrap();
        assert_eq!(lib.continue_watching.len(), 1);
        assert_eq!(lib.continue_watching[0].episode, Some(3));

        // Verify all episodes retain their saved progress on the TV show page
        let show = &lib.tv_shows[0];
        let eps = &show.seasons[0].episodes;
        assert_eq!(eps.len(), 4);
        assert_eq!(eps.iter().find(|e| e.episode == Some(1)).unwrap().position_secs, 120.0);
        assert_eq!(eps.iter().find(|e| e.episode == Some(8)).unwrap().position_secs, 300.0);
        assert_eq!(eps.iter().find(|e| e.episode == Some(9)).unwrap().position_secs, 600.0);
        assert_eq!(eps.iter().find(|e| e.episode == Some(3)).unwrap().position_secs, 450.0);
    }

    #[test]
    fn wipe_all_data_clears_sources_media_and_progress() {
        let db = test_db();
        let src = db.add_source("Local", "local", "C:\\Movies", "{}").unwrap();
        db.upsert_media_item(&UpsertMediaInput {
            source_id: src.id,
            file_path: "C:\\Movies\\Dune.2021.mkv",
            file_name: "Dune.2021.mkv",
            file_size: 1000,
            modified_at: 0,
            media_type: "movie",
            title: "Dune",
            year: Some(2021),
            season: None,
            episode: None,
            resolution: None,
            codec: None,
            hdr: None,
            audio: None,
        })
        .unwrap();
        db.save_playback_progress("C:\\Movies\\Dune.2021.mkv", 120.0, 9000.0)
            .unwrap();

        db.wipe_all_data().unwrap();

        let lib = db.get_library().unwrap();
        assert_eq!(lib.total_items, 0);
        assert!(lib.continue_watching.is_empty());
        assert!(db.list_sources().unwrap().is_empty());
        assert!(db
            .get_playback_progress("C:\\Movies\\Dune.2021.mkv")
            .unwrap()
            .is_none());
    }
}
