use crate::db::{Database, SourceRecord, UpsertMediaInput};
use crate::parser::parse_media_path;
use crate::scanner::ScanResult;
use quick_xml::events::Event;
use quick_xml::Reader;
use reqwest::{Client, Method};
use russh::client::{self, Handle};
use russh::keys::ssh_key::PublicKey;
use russh_sftp::client::SftpSession;
use serde::{Deserialize, Serialize};
use std::collections::{HashSet, VecDeque};
use std::path::Path;
use std::sync::Arc;
use url::Url;

const VIDEO_EXTENSIONS: &[&str] = &[
    "mkv", "mp4", "m4v", "mov", "avi", "wmv", "ts", "m2ts", "webm", "flv", "mpg", "mpeg",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebDavConfig {
    pub username: String,
    #[serde(default)]
    pub ignore_tls: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SftpConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub root_path: String,
}

pub fn is_video_name(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|ext| VIDEO_EXTENSIONS.contains(&ext.to_lowercase().as_str()))
        .unwrap_or(false)
}

fn is_sample_name(name: &str, size_bytes: u64) -> bool {
    size_bytes > 0
        && size_bytes < 60 * 1024 * 1024
        && name.to_lowercase().contains("sample")
}

// ---------------------------------------------------------------------------
// WebDAV implementation
// ---------------------------------------------------------------------------

pub fn build_webdav_client(ignore_tls: bool) -> Result<Client, String> {
    Client::builder()
        .danger_accept_invalid_certs(ignore_tls)
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))
}

#[derive(Debug)]
struct DavEntry {
    href: String,
    is_collection: bool,
    content_length: i64,
}

fn local_xml_name(bytes: &[u8]) -> String {
    let s = String::from_utf8_lossy(bytes);
    s.rsplit(':').next().unwrap_or(&s).to_lowercase()
}

fn parse_propfind_xml(xml: &str) -> Vec<DavEntry> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut entries = Vec::new();
    let mut in_response = false;
    let mut current_tag = String::new();
    let mut href = String::new();
    let mut is_collection = false;
    let mut content_length: i64 = 0;

    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let name = local_xml_name(e.name().as_ref());
                if name == "response" {
                    in_response = true;
                    href.clear();
                    is_collection = false;
                    content_length = 0;
                } else if in_response {
                    if name == "collection" {
                        is_collection = true;
                    }
                    current_tag = name;
                }
            }
            Ok(Event::Empty(ref e)) => {
                if in_response && local_xml_name(e.name().as_ref()) == "collection" {
                    is_collection = true;
                }
            }
            Ok(Event::Text(ref e)) => {
                if in_response {
                    let text = e.unescape().map(|c| c.into_owned()).unwrap_or_default();
                    if current_tag == "href" {
                        href.push_str(&text);
                    } else if current_tag == "getcontentlength" {
                        if let Ok(len) = text.trim().parse::<i64>() {
                            content_length = len;
                        }
                    }
                }
            }
            Ok(Event::End(ref e)) => {
                let name = local_xml_name(e.name().as_ref());
                if name == "response" && in_response {
                    in_response = false;
                    if !href.is_empty() {
                        entries.push(DavEntry {
                            href: href.clone(),
                            is_collection,
                            content_length,
                        });
                    }
                }
                current_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    entries
}

fn percent_decode_path(raw: &str) -> String {
    let mut out = Vec::with_capacity(raw.len());
    let bytes = raw.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub async fn test_webdav_connection(
    base_url: &str,
    username: &str,
    password: &str,
    ignore_tls: bool,
) -> Result<(), String> {
    let client = build_webdav_client(ignore_tls)?;
    let method = Method::from_bytes(b"PROPFIND").map_err(|e| e.to_string())?;

    let mut req = client
        .request(method, base_url)
        .header("Depth", "0")
        .header("Content-Type", "application/xml; charset=utf-8")
        .body(r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>"#);

    if !username.is_empty() {
        req = req.basic_auth(username, Some(password));
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("WebDAV connection failed: {e}"))?;

    if resp.status().is_success() || resp.status().as_u16() == 207 {
        Ok(())
    } else {
        Err(format!(
            "WebDAV server returned HTTP {} ({})",
            resp.status().as_u16(),
            resp.status().canonical_reason().unwrap_or("Error")
        ))
    }
}

pub async fn scan_webdav_source(
    db: &Database,
    source: &SourceRecord,
    password: Option<&str>,
) -> Result<ScanResult, String> {
    let cfg: WebDavConfig = serde_json::from_str(&source.config_json).unwrap_or(WebDavConfig {
        username: String::new(),
        ignore_tls: false,
    });

    let client = build_webdav_client(cfg.ignore_tls)?;
    let propfind = Method::from_bytes(b"PROPFIND").map_err(|e| e.to_string())?;

    let root_url = Url::parse(&source.uri).map_err(|e| format!("Invalid WebDAV URL: {e}"))?;
    let mut queue: VecDeque<Url> = VecDeque::new();
    let mut visited: HashSet<String> = HashSet::new();
    queue.push_back(root_url.clone());

    let mut found_paths: Vec<String> = Vec::new();
    let mut scanned_files = 0usize;

    let body_xml = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/></d:prop></d:propfind>"#;

    while let Some(dir_url) = queue.pop_front() {
        let norm_dir = dir_url.as_str().trim_end_matches('/').to_string();
        if !visited.insert(norm_dir.clone()) {
            continue;
        }

        let mut req = client
            .request(propfind.clone(), dir_url.as_str())
            .header("Depth", "1")
            .header("Content-Type", "application/xml; charset=utf-8")
            .body(body_xml);

        if !cfg.username.is_empty() {
            req = req.basic_auth(&cfg.username, password);
        }

        let resp = match req.send().await {
            Ok(r) if r.status().is_success() || r.status().as_u16() == 207 => r,
            Ok(r) => {
                if visited.len() == 1 {
                    return Err(format!("WebDAV scan failed: HTTP {}", r.status()));
                }
                continue;
            }
            Err(e) => {
                if visited.len() == 1 {
                    return Err(format!("WebDAV request failed: {e}"));
                }
                continue;
            }
        };

        let xml_text = resp.text().await.unwrap_or_default();
        let entries = parse_propfind_xml(&xml_text);

        for entry in entries {
            let resolved = match dir_url.join(&entry.href) {
                Ok(u) => u,
                Err(_) => continue,
            };
            let norm_entry = resolved.as_str().trim_end_matches('/').to_string();
            // Skip self-reference to current directory
            if norm_entry == norm_dir {
                continue;
            }

            if entry.is_collection || entry.href.ends_with('/') {
                if !visited.contains(&norm_entry) {
                    queue.push_back(resolved);
                }
                continue;
            }

            let decoded_path = percent_decode_path(resolved.path());
            let file_name = Path::new(&decoded_path)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("video")
                .to_string();

            if !is_video_name(&file_name) || is_sample_name(&file_name, entry.content_length.max(0) as u64) {
                continue;
            }

            let parsed = parse_media_path(Path::new(&decoded_path));
            let file_url = resolved.to_string();

            db.upsert_media_item(&UpsertMediaInput {
                source_id: source.id,
                file_path: &file_url,
                file_name: &file_name,
                file_size: entry.content_length.max(0),
                modified_at: 0,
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

            found_paths.push(file_url);
            scanned_files += 1;
        }
    }

    let removed_files = db.prune_missing_files(source.id, &found_paths)?;
    db.mark_source_scanned(source.id)?;

    Ok(ScanResult {
        scanned_files,
        removed_files,
    })
}

// ---------------------------------------------------------------------------
// SFTP implementation (pure-Rust russh + russh-sftp)
// ---------------------------------------------------------------------------

pub struct SftpClientHandler;

impl client::Handler for SftpClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        _server_public_key: &PublicKey,
    ) -> Result<bool, Self::Error> {
        Ok(true)
    }
}

pub async fn connect_sftp(
    host: &str,
    port: u16,
    username: &str,
    password: &str,
) -> Result<(Handle<SftpClientHandler>, SftpSession), String> {
    let config = Arc::new(client::Config {
        inactivity_timeout: Some(std::time::Duration::from_secs(60)),
        ..Default::default()
    });

    let mut session = client::connect(config, (host, port), SftpClientHandler)
        .await
        .map_err(|e| format!("SSH connect to {host}:{port} failed: {e}"))?;

    let auth = session
        .authenticate_password(username, password)
        .await
        .map_err(|e| format!("SSH authentication error: {e}"))?;

    if !auth.success() {
        return Err("SFTP authentication failed (invalid username or password)".to_string());
    }

    let channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("SSH channel open failed: {e}"))?;

    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| format!("SFTP subsystem request failed: {e}"))?;

    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(|e| format!("SFTP session init failed: {e}"))?;

    Ok((session, sftp))
}

pub async fn test_sftp_connection(
    host: &str,
    port: u16,
    username: &str,
    password: &str,
    root_path: &str,
) -> Result<(), String> {
    let (session, sftp) = connect_sftp(host, port, username, password).await?;
    let path = if root_path.trim().is_empty() {
        "."
    } else {
        root_path.trim()
    };
    sftp.read_dir(path)
        .await
        .map_err(|e| format!("Connected to SSH, but could not open path '{path}': {e}"))?;
    let _ = sftp.close().await;
    let _ = session
        .disconnect(russh::Disconnect::ByApplication, "", "en")
        .await;
    Ok(())
}

pub fn format_sftp_uri(source_id: i64, remote_path: &str) -> String {
    format!("sftp://source-{source_id}/{remote_path}")
}

pub fn extract_sftp_remote_path(file_path: &str) -> Option<&str> {
    let rest = file_path.strip_prefix("sftp://")?;
    let idx = rest.find('/')?;
    Some(&rest[idx + 1..])
}

pub async fn scan_sftp_source(
    db: &Database,
    source: &SourceRecord,
    password: &str,
) -> Result<ScanResult, String> {
    let cfg: SftpConfig = serde_json::from_str(&source.config_json)
        .map_err(|e| format!("Invalid SFTP source config: {e}"))?;

    let (session, sftp) = connect_sftp(&cfg.host, cfg.port, &cfg.username, password).await?;

    let root = if cfg.root_path.trim().is_empty() {
        ".".to_string()
    } else {
        cfg.root_path.trim().trim_end_matches('/').to_string()
    };

    let mut queue: VecDeque<String> = VecDeque::new();
    let mut visited: HashSet<String> = HashSet::new();
    queue.push_back(root);

    let mut found_paths = Vec::new();
    let mut scanned_files = 0usize;

    while let Some(dir) = queue.pop_front() {
        if !visited.insert(dir.clone()) {
            continue;
        }

        let entries = match sftp.read_dir(&dir).await {
            Ok(e) => e,
            Err(e) => {
                if visited.len() == 1 {
                    return Err(format!("SFTP read_dir '{dir}' failed: {e}"));
                }
                continue;
            }
        };

        for entry in entries {
            let name = entry.file_name();
            if name == "." || name == ".." {
                continue;
            }
            let full_remote = if dir == "/" {
                format!("/{name}")
            } else if dir == "." {
                name.clone()
            } else {
                format!("{dir}/{name}")
            };

            let meta = entry.metadata();
            if meta.is_dir() {
                queue.push_back(full_remote);
                continue;
            }

            let size = meta.size.unwrap_or(0);
            if !is_video_name(&name) || is_sample_name(&name, size) {
                continue;
            }

            let parsed = parse_media_path(Path::new(&full_remote));
            let stored_path = format_sftp_uri(source.id, &full_remote);
            let mtime = meta.mtime.unwrap_or(0) as i64;

            db.upsert_media_item(&UpsertMediaInput {
                source_id: source.id,
                file_path: &stored_path,
                file_name: &name,
                file_size: size as i64,
                modified_at: mtime,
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

            found_paths.push(stored_path);
            scanned_files += 1;
        }
    }

    let _ = sftp.close().await;
    let _ = session
        .disconnect(russh::Disconnect::ByApplication, "", "en")
        .await;

    let removed_files = db.prune_missing_files(source.id, &found_paths)?;
    db.mark_source_scanned(source.id)?;

    Ok(ScanResult {
        scanned_files,
        removed_files,
    })
}
