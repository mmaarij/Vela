use crate::db::Database;
use crate::secrets;
use crate::vfs::{self, SftpConfig, WebDavConfig};
use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use futures_util::StreamExt;
use serde::Deserialize;
use std::io::SeekFrom;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::net::TcpListener;
use tokio_util::io::ReaderStream;
use uuid::Uuid;

#[derive(Clone)]
pub struct StreamProxy {
    pub port: u16,
    pub token: String,
}

impl StreamProxy {
    pub fn stream_url(&self, media_id: i64) -> String {
        format!(
            "http://127.0.0.1:{}/stream/{}?token={}",
            self.port, media_id, self.token
        )
    }
}

#[derive(Clone)]
struct ProxyAppState {
    db: Arc<Database>,
    token: String,
}

#[derive(Deserialize)]
struct StreamQuery {
    token: String,
}

fn parse_byte_range(header_val: &str, total_size: u64) -> Option<(u64, u64)> {
    if total_size == 0 {
        return None;
    }
    let range_spec = header_val.strip_prefix("bytes=")?;
    let first_range = range_spec.split(',').next()?.trim();
    let (start_str, end_str) = first_range.split_once('-')?;

    if start_str.is_empty() {
        // Suffix range: bytes=-500
        let suffix: u64 = end_str.parse().ok()?;
        let len = suffix.min(total_size);
        Some((total_size - len, total_size - 1))
    } else {
        let start: u64 = start_str.parse().ok()?;
        if start >= total_size {
            return None;
        }
        let end: u64 = if end_str.is_empty() {
            total_size - 1
        } else {
            end_str.parse::<u64>().ok()?.min(total_size - 1)
        };
        if end < start {
            return None;
        }
        Some((start, end))
    }
}

async fn handle_stream(
    AxumPath(media_id): AxumPath<i64>,
    Query(query): Query<StreamQuery>,
    headers: HeaderMap,
    State(state): State<ProxyAppState>,
) -> Response {
    if query.token != state.token {
        return (StatusCode::FORBIDDEN, "Invalid stream token").into_response();
    }

    let item = match state.db.get_media_item(media_id) {
        Ok(m) => m,
        Err(e) => return (StatusCode::NOT_FOUND, e).into_response(),
    };

    let source = match state.db.get_source(item.source_id) {
        Ok(s) => s,
        Err(e) => return (StatusCode::NOT_FOUND, e).into_response(),
    };

    let password = secrets::get_secret(&secrets::source_password_key(source.id)).unwrap_or_default();
    let range_header = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    match source.kind.as_str() {
        "webdav" => {
            let cfg: WebDavConfig =
                serde_json::from_str(&source.config_json).unwrap_or(WebDavConfig {
                    username: String::new(),
                    ignore_tls: false,
                });
            let client = match vfs::build_webdav_client(cfg.ignore_tls) {
                Ok(c) => c,
                Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
            };

            let mut req = client.get(&item.file_path);
            if !cfg.username.is_empty() {
                req = req.basic_auth(&cfg.username, Some(&password));
            }
            if let Some(ref r) = range_header {
                req = req.header(header::RANGE, r);
            }

            let upstream = match req.send().await {
                Ok(r) => r,
                Err(e) => {
                    return (
                        StatusCode::BAD_GATEWAY,
                        format!("WebDAV upstream error: {e}"),
                    )
                        .into_response()
                }
            };

            let status = StatusCode::from_u16(upstream.status().as_u16())
                .unwrap_or(StatusCode::OK);
            let mut builder = Response::builder()
                .status(status)
                .header(header::ACCEPT_RANGES, "bytes");

            if let Some(ct) = upstream.headers().get(header::CONTENT_TYPE) {
                builder = builder.header(header::CONTENT_TYPE, ct);
            } else {
                builder = builder.header(header::CONTENT_TYPE, "application/octet-stream");
            }
            if let Some(cl) = upstream.headers().get(header::CONTENT_LENGTH) {
                builder = builder.header(header::CONTENT_LENGTH, cl);
            }
            if let Some(cr) = upstream.headers().get(header::CONTENT_RANGE) {
                builder = builder.header(header::CONTENT_RANGE, cr);
            }

            let body = Body::from_stream(upstream.bytes_stream());
            builder
                .body(body)
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        "sftp" => {
            let cfg: SftpConfig = match serde_json::from_str(&source.config_json) {
                Ok(c) => c,
                Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
            };
            let remote_path = match vfs::extract_sftp_remote_path(&item.file_path) {
                Some(p) => p.to_string(),
                None => {
                    return (StatusCode::BAD_REQUEST, "Malformed SFTP file URI").into_response()
                }
            };

            let (ssh_handle, sftp) =
                match vfs::connect_sftp(&cfg.host, cfg.port, &cfg.username, &password).await {
                    Ok(pair) => pair,
                    Err(e) => return (StatusCode::BAD_GATEWAY, e).into_response(),
                };

            let total_size = match sftp.metadata(&remote_path).await {
                Ok(meta) => meta.size.unwrap_or(item.file_size.max(0) as u64),
                Err(_) => item.file_size.max(0) as u64,
            };

            let mut file = match sftp.open(&remote_path).await {
                Ok(f) => f,
                Err(e) => {
                    return (StatusCode::NOT_FOUND, format!("SFTP open failed: {e}")).into_response()
                }
            };

            let (status, start, end) = if let Some(ref rh) = range_header {
                match parse_byte_range(rh, total_size) {
                    Some((s, e)) => (StatusCode::PARTIAL_CONTENT, s, e),
                    None => {
                        return (StatusCode::RANGE_NOT_SATISFIABLE, "Invalid range").into_response()
                    }
                }
            } else {
                let end = total_size.saturating_sub(1);
                (StatusCode::OK, 0, end)
            };

            if start > 0 {
                if let Err(e) = file.seek(SeekFrom::Start(start)).await {
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("SFTP seek failed: {e}"),
                    )
                        .into_response();
                }
            }

            let content_length = if total_size == 0 { 0 } else { end - start + 1 };
            let limited = file.take(content_length);
            let reader_stream = ReaderStream::with_capacity(limited, 256 * 1024);

            // Keep ssh_handle and sftp alive for the duration of the stream
            let owned_stream = futures_util::stream::unfold(
                (reader_stream, ssh_handle, sftp),
                |(mut stream, handle, sftp_sess)| async move {
                    let next = stream.next().await?;
                    Some((next, (stream, handle, sftp_sess)))
                },
            );

            let mut builder = Response::builder()
                .status(status)
                .header(header::CONTENT_TYPE, "application/octet-stream")
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::CONTENT_LENGTH, content_length.to_string());

            if status == StatusCode::PARTIAL_CONTENT {
                builder = builder.header(
                    header::CONTENT_RANGE,
                    format!("bytes {start}-{end}/{total_size}"),
                );
            }

            builder
                .body(Body::from_stream(owned_stream))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        _ => (
            StatusCode::BAD_REQUEST,
            "Proxy only needed for remote sources",
        )
            .into_response(),
    }
}

pub fn start_stream_proxy(db: Arc<Database>) -> Result<StreamProxy, String> {
    let token = Uuid::new_v4().to_string();
    let std_listener = std::net::TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind localhost stream proxy: {e}"))?;
    std_listener
        .set_nonblocking(true)
        .map_err(|e| e.to_string())?;
    let port = std_listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();

    let state = ProxyAppState {
        db,
        token: token.clone(),
    };

    let router = Router::new()
        .route("/stream/{media_id}", get(handle_stream))
        .with_state(state);

    tauri::async_runtime::spawn(async move {
        if let Ok(listener) = TcpListener::from_std(std_listener) {
            let _ = axum::serve(listener, router).await;
        }
    });

    Ok(StreamProxy { port, token })
}
