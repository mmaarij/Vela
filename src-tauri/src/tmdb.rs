use crate::db::{Database, MediaItem, MetadataPatch};
use crate::secrets;
use reqwest::{Client, RequestBuilder};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

const TMDB_API_BASE: &str = "https://api.themoviedb.org/3";
const TMDB_IMG_POSTER: &str = "https://image.tmdb.org/t/p/w500";
const TMDB_IMG_BACKDROP: &str = "https://image.tmdb.org/t/p/w1280";
const TMDB_IMG_STILL: &str = "https://image.tmdb.org/t/p/w500";
const BUILTIN_TMDB_KEY: Option<&str> = option_env!("VELA_TMDB_API_KEY");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TmdbStatus {
    pub configured: bool,
    pub using_builtin: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TmdbSearchCandidate {
    pub id: i64,
    pub media_type: String,
    pub title: String,
    pub year: Option<i32>,
    pub overview: Option<String>,
    pub poster_url: Option<String>,
    pub backdrop_url: Option<String>,
    pub rating: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetadataSyncResult {
    pub matched_movies: usize,
    pub matched_shows: usize,
    pub matched_episodes: usize,
    pub unmatched: usize,
}

#[derive(Deserialize)]
struct SearchResponse<T> {
    results: Vec<T>,
}

#[derive(Deserialize)]
struct TmdbMovieSummary {
    id: i64,
    title: Option<String>,
    release_date: Option<String>,
    overview: Option<String>,
    poster_path: Option<String>,
    backdrop_path: Option<String>,
    vote_average: Option<f64>,
}

#[derive(Deserialize)]
struct TmdbTvSummary {
    id: i64,
    name: Option<String>,
    first_air_date: Option<String>,
    overview: Option<String>,
    poster_path: Option<String>,
    backdrop_path: Option<String>,
    vote_average: Option<f64>,
}

#[derive(Deserialize)]
struct TmdbGenre {
    name: String,
}

#[derive(Deserialize)]
struct TmdbMovieDetail {
    id: i64,
    imdb_id: Option<String>,
    title: Option<String>,
    release_date: Option<String>,
    overview: Option<String>,
    poster_path: Option<String>,
    backdrop_path: Option<String>,
    vote_average: Option<f64>,
    #[serde(default)]
    genres: Vec<TmdbGenre>,
}

#[derive(Deserialize)]
struct TmdbExternalIds {
    imdb_id: Option<String>,
}

#[derive(Deserialize)]
struct TmdbTvDetail {
    id: i64,
    name: Option<String>,
    first_air_date: Option<String>,
    overview: Option<String>,
    poster_path: Option<String>,
    backdrop_path: Option<String>,
    vote_average: Option<f64>,
    #[serde(default)]
    genres: Vec<TmdbGenre>,
}

#[derive(Deserialize)]
struct TmdbSeasonDetail {
    #[serde(default)]
    episodes: Vec<TmdbEpisodeDetail>,
}

#[derive(Deserialize)]
struct TmdbEpisodeDetail {
    episode_number: i32,
    name: Option<String>,
    overview: Option<String>,
    still_path: Option<String>,
    vote_average: Option<f64>,
}

fn parse_year(date: Option<&str>) -> Option<i32> {
    date.and_then(|d| d.get(0..4)).and_then(|y| y.parse::<i32>().ok())
}

fn img_url(base: &str, path: Option<&str>) -> Option<String> {
    path.filter(|p| !p.is_empty()).map(|p| format!("{base}{p}"))
}

fn apply_auth(req: RequestBuilder, key: &str) -> RequestBuilder {
    let trimmed = key.trim();
    // TMDB v4 Read Access Tokens are JWTs starting with "eyJ" or longer than 50 chars
    if trimmed.starts_with("eyJ") || trimmed.len() > 48 {
        req.bearer_auth(trimmed)
    } else {
        req.query(&[("api_key", trimmed)])
    }
}

pub fn get_custom_tmdb_key(db: &Database) -> Option<String> {
    secrets::get_secret(secrets::TMDB_KEY_SECRET)
        .or_else(|| db.get_setting("tmdb_api_key").ok().flatten())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn get_builtin_tmdb_key() -> Option<String> {
    BUILTIN_TMDB_KEY
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn get_tmdb_key(db: &Database) -> Option<String> {
    get_custom_tmdb_key(db).or_else(get_builtin_tmdb_key)
}

pub fn get_tmdb_status(db: &Database) -> TmdbStatus {
    if get_custom_tmdb_key(db).is_some() {
        TmdbStatus {
            configured: true,
            using_builtin: false,
        }
    } else if get_builtin_tmdb_key().is_some() {
        TmdbStatus {
            configured: true,
            using_builtin: true,
        }
    } else {
        TmdbStatus {
            configured: false,
            using_builtin: false,
        }
    }
}

pub fn save_tmdb_key(db: &Database, key: &str) -> Result<(), String> {
    let trimmed = key.trim();
    if secrets::set_secret(secrets::TMDB_KEY_SECRET, trimmed).is_err() {
        db.set_setting("tmdb_api_key", trimmed)?;
    } else {
        // Keep DB clean when Credential Manager succeeds
        let _ = db.set_setting("tmdb_api_key", "");
    }
    Ok(())
}

pub async fn verify_tmdb_key(key: &str) -> Result<bool, String> {
    let client = Client::new();
    let resp = apply_auth(client.get(format!("{TMDB_API_BASE}/configuration")), key)
        .send()
        .await
        .map_err(|e| format!("Network error contacting TMDB: {e}"))?;
    Ok(resp.status().is_success())
}

pub async fn search_tmdb(
    key: &str,
    query: &str,
    media_type: &str,
    year: Option<i32>,
) -> Result<Vec<TmdbSearchCandidate>, String> {
    let client = Client::new();
    if media_type == "tv" {
        let mut req = apply_auth(client.get(format!("{TMDB_API_BASE}/search/tv")), key)
            .query(&[("query", query)]);
        if let Some(y) = year {
            req = req.query(&[("first_air_date_year", y.to_string())]);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("TMDB search failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("TMDB returned HTTP {}", resp.status()));
        }
        let body: SearchResponse<TmdbTvSummary> = resp.json().await.map_err(|e| e.to_string())?;
        Ok(body
            .results
            .into_iter()
            .take(10)
            .map(|r| TmdbSearchCandidate {
                id: r.id,
                media_type: "tv".to_string(),
                title: r.name.unwrap_or_else(|| "Untitled".to_string()),
                year: parse_year(r.first_air_date.as_deref()),
                overview: r.overview.filter(|s| !s.is_empty()),
                poster_url: img_url(TMDB_IMG_POSTER, r.poster_path.as_deref()),
                backdrop_url: img_url(TMDB_IMG_BACKDROP, r.backdrop_path.as_deref()),
                rating: r.vote_average.filter(|&v| v > 0.0),
            })
            .collect())
    } else {
        let mut req = apply_auth(client.get(format!("{TMDB_API_BASE}/search/movie")), key)
            .query(&[("query", query)]);
        if let Some(y) = year {
            req = req.query(&[("year", y.to_string())]);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("TMDB search failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("TMDB returned HTTP {}", resp.status()));
        }
        let body: SearchResponse<TmdbMovieSummary> =
            resp.json().await.map_err(|e| e.to_string())?;
        Ok(body
            .results
            .into_iter()
            .take(10)
            .map(|r| TmdbSearchCandidate {
                id: r.id,
                media_type: "movie".to_string(),
                title: r.title.unwrap_or_else(|| "Untitled".to_string()),
                year: parse_year(r.release_date.as_deref()),
                overview: r.overview.filter(|s| !s.is_empty()),
                poster_url: img_url(TMDB_IMG_POSTER, r.poster_path.as_deref()),
                backdrop_url: img_url(TMDB_IMG_BACKDROP, r.backdrop_path.as_deref()),
                rating: r.vote_average.filter(|&v| v > 0.0),
            })
            .collect())
    }
}

async fn fetch_movie_detail(client: &Client, key: &str, tmdb_id: i64) -> Result<TmdbMovieDetail, String> {
    let resp = apply_auth(
        client.get(format!("{TMDB_API_BASE}/movie/{tmdb_id}")),
        key,
    )
    .send()
    .await
    .map_err(|e| format!("TMDB movie detail failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("TMDB returned HTTP {}", resp.status()));
    }
    resp.json().await.map_err(|e| e.to_string())
}

async fn fetch_tv_detail(client: &Client, key: &str, tmdb_id: i64) -> Result<TmdbTvDetail, String> {
    let resp = apply_auth(client.get(format!("{TMDB_API_BASE}/tv/{tmdb_id}")), key)
        .send()
        .await
        .map_err(|e| format!("TMDB tv detail failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("TMDB returned HTTP {}", resp.status()));
    }
    resp.json().await.map_err(|e| e.to_string())
}

pub async fn fetch_external_imdb_id(
    key: &str,
    media_type: &str,
    tmdb_id: i64,
) -> Result<Option<String>, String> {
    let client = Client::new();
    let kind = if media_type == "tv" { "tv" } else { "movie" };
    let resp = apply_auth(
        client.get(format!("{TMDB_API_BASE}/{kind}/{tmdb_id}/external_ids")),
        key,
    )
    .send()
    .await
    .map_err(|e| format!("TMDB external IDs failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("TMDB external IDs HTTP {}", resp.status()));
    }
    let body: TmdbExternalIds = resp.json().await.map_err(|e| e.to_string())?;
    Ok(body
        .imdb_id
        .and_then(|s| crate::introdb::normalize_imdb_id(&s)))
}

async fn fetch_season_detail(
    client: &Client,
    key: &str,
    tmdb_id: i64,
    season_num: i32,
) -> Result<TmdbSeasonDetail, String> {
    let resp = apply_auth(
        client.get(format!("{TMDB_API_BASE}/tv/{tmdb_id}/season/{season_num}")),
        key,
    )
    .send()
    .await
    .map_err(|e| format!("TMDB season detail failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("TMDB season HTTP {}", resp.status()));
    }
    resp.json().await.map_err(|e| e.to_string())
}

pub async fn apply_movie_match(
    db: &Database,
    key: &str,
    media_id: i64,
    tmdb_id: i64,
) -> Result<(), String> {
    let client = Client::new();
    let detail = fetch_movie_detail(&client, key, tmdb_id).await?;
    let genres = if detail.genres.is_empty() {
        None
    } else {
        Some(
            detail
                .genres
                .into_iter()
                .map(|g| g.name)
                .collect::<Vec<_>>()
                .join(", "),
        )
    };

    db.update_item_metadata(
        media_id,
        &MetadataPatch {
            tmdb_id: Some(detail.id),
            imdb_id: detail
                .imdb_id
                .and_then(|s| crate::introdb::normalize_imdb_id(&s)),
            title: detail.title,
            year: parse_year(detail.release_date.as_deref()),
            poster_url: img_url(TMDB_IMG_POSTER, detail.poster_path.as_deref()),
            backdrop_url: img_url(TMDB_IMG_BACKDROP, detail.backdrop_path.as_deref()),
            overview: detail.overview.filter(|s| !s.is_empty()),
            rating: detail.vote_average.filter(|&v| v > 0.0),
            genres,
            episode_title: None,
            still_url: None,
        },
    )
}

pub async fn apply_tv_show_match(
    db: &Database,
    key: &str,
    episodes: &[MediaItem],
    tmdb_id: i64,
) -> Result<usize, String> {
    let client = Client::new();
    let show = fetch_tv_detail(&client, key, tmdb_id).await?;
    let show_genres = if show.genres.is_empty() {
        None
    } else {
        Some(
            show.genres
                .into_iter()
                .map(|g| g.name)
                .collect::<Vec<_>>()
                .join(", "),
        )
    };
    let show_year = parse_year(show.first_air_date.as_deref());
    let show_poster = img_url(TMDB_IMG_POSTER, show.poster_path.as_deref());
    let show_backdrop = img_url(TMDB_IMG_BACKDROP, show.backdrop_path.as_deref());
    let show_overview = show.overview.filter(|s| !s.is_empty());
    let show_rating = show.vote_average.filter(|&v| v > 0.0);
    let show_imdb_id = fetch_external_imdb_id(key, "tv", tmdb_id)
        .await
        .ok()
        .flatten();

    // Fetch each unique season once
    let mut season_cache: HashMap<i32, HashMap<i32, TmdbEpisodeDetail>> = HashMap::new();
    for ep in episodes {
        let s_num = ep.season.unwrap_or(1);
        if !season_cache.contains_key(&s_num) {
            let mut ep_map = HashMap::new();
            if let Ok(season_detail) = fetch_season_detail(&client, key, tmdb_id, s_num).await {
                for ep_d in season_detail.episodes {
                    ep_map.insert(ep_d.episode_number, ep_d);
                }
            }
            season_cache.insert(s_num, ep_map);
        }
    }

    let mut updated = 0usize;
    for ep in episodes {
        let s_num = ep.season.unwrap_or(1);
        let e_num = ep.episode.unwrap_or(1);
        let ep_meta = season_cache.get(&s_num).and_then(|m| m.get(&e_num));

        db.update_item_metadata(
            ep.id,
            &MetadataPatch {
                tmdb_id: Some(show.id),
                imdb_id: show_imdb_id.clone(),
                title: show.name.clone(),
                year: show_year,
                poster_url: show_poster.clone(),
                backdrop_url: show_backdrop.clone(),
                overview: ep_meta
                    .and_then(|m| m.overview.clone().filter(|s| !s.is_empty()))
                    .or_else(|| show_overview.clone()),
                rating: ep_meta
                    .and_then(|m| m.vote_average.filter(|&v| v > 0.0))
                    .or(show_rating),
                genres: show_genres.clone(),
                episode_title: ep_meta.and_then(|m| m.name.clone().filter(|s| !s.is_empty())),
                still_url: ep_meta.and_then(|m| img_url(TMDB_IMG_STILL, m.still_path.as_deref())),
            },
        )?;
        updated += 1;
    }

    Ok(updated)
}

pub async fn sync_library_metadata(
    db: &Database,
    key: &str,
    force_refresh: bool,
) -> Result<MetadataSyncResult, String> {
    let items = db.get_all_media_items()?;
    let mut matched_movies = 0usize;
    let mut matched_shows = 0usize;
    let mut matched_episodes = 0usize;
    let mut unmatched = 0usize;

    let mut tv_groups: BTreeMap<String, Vec<MediaItem>> = BTreeMap::new();

    for item in items {
        if !force_refresh && item.metadata_fetched && item.poster_url.is_some() {
            continue;
        }
        if item.media_type == "tv" {
            tv_groups
                .entry(item.title.to_lowercase())
                .or_default()
                .push(item);
        } else {
            // Movie
            let mut candidates = search_tmdb(key, &item.title, "movie", item.year)
                .await
                .unwrap_or_default();
            if candidates.is_empty() && item.year.is_some() {
                candidates = search_tmdb(key, &item.title, "movie", None)
                    .await
                    .unwrap_or_default();
            }
            if let Some(best) = candidates.first() {
                if apply_movie_match(db, key, item.id, best.id).await.is_ok() {
                    matched_movies += 1;
                } else {
                    unmatched += 1;
                }
            } else {
                unmatched += 1;
            }
        }
    }

    for (_, episodes) in tv_groups {
        let sample = &episodes[0];
        let mut candidates = search_tmdb(key, &sample.title, "tv", sample.year)
            .await
            .unwrap_or_default();
        if candidates.is_empty() && sample.year.is_some() {
            candidates = search_tmdb(key, &sample.title, "tv", None)
                .await
                .unwrap_or_default();
        }
        if let Some(best) = candidates.first() {
            match apply_tv_show_match(db, key, &episodes, best.id).await {
                Ok(n) => {
                    matched_shows += 1;
                    matched_episodes += n;
                }
                Err(_) => {
                    unmatched += episodes.len();
                }
            }
        } else {
            unmatched += episodes.len();
        }
    }

    Ok(MetadataSyncResult {
        matched_movies,
        matched_shows,
        matched_episodes,
        unmatched,
    })
}
