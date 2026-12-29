use once_cell::sync::Lazy;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

const THEINTRODB_BASE_URL: &str = "https://api.theintrodb.org/v4";
const INTRODB_BASE_URL: &str = "https://api.introdb.app";
const USER_AGENT: &str = "Vela/1.0 (Windows; libmpv)";
const MIN_CONFIDENCE: f64 = 0.3;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SkipRange {
    pub start_sec: f64,
    /// `None` means the segment runs through the end of the video.
    pub end_sec: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SkipSegments {
    /// `"theintrodb"`, `"introdb"`, or `"merged"`
    pub source: String,
    pub is_movie: bool,
    pub intros: Vec<SkipRange>,
    pub recaps: Vec<SkipRange>,
    pub credits: Vec<SkipRange>,
    pub previews: Vec<SkipRange>,
    pub post_credits: Option<SkipRange>,
    pub no_intro: bool,
    pub no_recap: bool,
    pub no_outro: bool,
}

impl SkipSegments {
    pub fn has_any(&self) -> bool {
        !self.intros.is_empty()
            || !self.recaps.is_empty()
            || !self.credits.is_empty()
            || !self.previews.is_empty()
            || self.post_credits.is_some()
            || self.no_intro
            || self.no_recap
            || self.no_outro
    }

    pub fn needs_introdb_fallback(&self) -> bool {
        if self.is_movie {
            self.credits.is_empty() && self.post_credits.is_none()
        } else {
            self.intros.is_empty() || self.credits.is_empty()
        }
    }
}

// ---------------------------------------------------------------------------
// TheIntroDB v4 (https://api.theintrodb.org/v4/media) - Primary
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct TheIntroDbSpan {
    start_ms: Option<f64>,
    end_ms: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct RawTheIntroDbResponse {
    #[serde(rename = "type")]
    media_type: Option<String>,
    #[serde(default)]
    intro: Vec<TheIntroDbSpan>,
    #[serde(default)]
    recap: Vec<TheIntroDbSpan>,
    #[serde(default)]
    credits: Vec<TheIntroDbSpan>,
    #[serde(default)]
    preview: Vec<TheIntroDbSpan>,
}

fn sanitize_theintrodb_spans(
    spans: Vec<TheIntroDbSpan>,
    allow_null_start: bool,
    allow_null_end: bool,
) -> Vec<SkipRange> {
    let mut out: Vec<SkipRange> = spans
        .into_iter()
        .filter_map(|sp| {
            let start_sec = match sp.start_ms {
                Some(ms) if ms.is_finite() && ms >= 0.0 => ms / 1000.0,
                None if allow_null_start => 0.0,
                _ => return None,
            };
            let end_sec = match sp.end_ms {
                Some(ms) if ms.is_finite() && ms > 0.0 => {
                    let s = ms / 1000.0;
                    if s <= start_sec + 1.0 {
                        return None;
                    }
                    Some(s)
                }
                None if allow_null_end => None,
                _ => return None,
            };
            Some(SkipRange { start_sec, end_sec })
        })
        .collect();
    out.sort_by(|a, b| {
        a.start_sec
            .partial_cmp(&b.start_sec)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    out
}

fn parse_theintrodb_response(raw: RawTheIntroDbResponse, requested_movie: bool) -> SkipSegments {
    let is_movie = match raw.media_type.as_deref() {
        Some(t) if t.eq_ignore_ascii_case("movie") => true,
        Some(t) if t.eq_ignore_ascii_case("tv") => false,
        _ => requested_movie,
    };

    let intros = sanitize_theintrodb_spans(raw.intro, true, false);
    let recaps = sanitize_theintrodb_spans(raw.recap, true, false);
    let credits = sanitize_theintrodb_spans(raw.credits, false, true);
    let previews = sanitize_theintrodb_spans(raw.preview, false, true);

    SkipSegments {
        source: "theintrodb".to_string(),
        is_movie,
        intros,
        recaps,
        credits,
        previews,
        post_credits: None,
        no_intro: false,
        no_recap: false,
        no_outro: false,
    }
}

// ---------------------------------------------------------------------------
// IntroDB (https://api.introdb.app/segments) - Secondary Fallback
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct RawIntroDbSegment {
    start_sec: Option<f64>,
    end_sec: Option<f64>,
    start_ms: Option<f64>,
    end_ms: Option<f64>,
    confidence: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct RawIntroDbResponse {
    #[serde(default)]
    is_movie: bool,
    intro: Option<RawIntroDbSegment>,
    recap: Option<RawIntroDbSegment>,
    outro: Option<RawIntroDbSegment>,
    post_credits: Option<RawIntroDbSegment>,
    #[serde(default)]
    no_intro: bool,
    #[serde(default)]
    no_recap: bool,
    #[serde(default)]
    no_outro: bool,
}

fn sanitize_introdb_segment(raw: Option<RawIntroDbSegment>) -> Option<SkipRange> {
    let seg = raw?;
    let start_sec = seg
        .start_sec
        .or_else(|| seg.start_ms.map(|ms| ms / 1000.0))?;
    let end_sec = seg
        .end_sec
        .or_else(|| seg.end_ms.map(|ms| ms / 1000.0))?;

    if !start_sec.is_finite()
        || !end_sec.is_finite()
        || start_sec < 0.0
        || end_sec <= start_sec + 1.0
    {
        return None;
    }

    if let Some(conf) = seg.confidence {
        if conf.is_finite() && conf < MIN_CONFIDENCE {
            return None;
        }
    }

    Some(SkipRange {
        start_sec,
        end_sec: Some(end_sec),
    })
}

fn parse_introdb_response(raw: RawIntroDbResponse, requested_movie: bool) -> SkipSegments {
    let is_movie = requested_movie || raw.is_movie;
    // Per IntroDB docs, intro/recap apply to TV, outro applies to TV & movies,
    // and post_credits applies to movies.
    let intros = if is_movie {
        Vec::new()
    } else {
        sanitize_introdb_segment(raw.intro).into_iter().collect()
    };
    let recaps = if is_movie {
        Vec::new()
    } else {
        sanitize_introdb_segment(raw.recap).into_iter().collect()
    };
    let credits = sanitize_introdb_segment(raw.outro).into_iter().collect();
    let post_credits = if is_movie {
        sanitize_introdb_segment(raw.post_credits)
    } else {
        None
    };

    SkipSegments {
        source: "introdb".to_string(),
        is_movie,
        intros,
        recaps,
        credits,
        previews: Vec::new(),
        post_credits,
        no_intro: !is_movie && raw.no_intro,
        no_recap: !is_movie && raw.no_recap,
        no_outro: raw.no_outro,
    }
}

/// Merge primary (TheIntroDB) and secondary (IntroDB) responses.
/// TheIntroDB always takes priority for any segment category it provides;
/// IntroDB fills in missing categories and provides negative confirmation flags
/// only for categories where TheIntroDB returned nothing.
pub fn merge_segments(
    primary: Option<SkipSegments>,
    secondary: Option<SkipSegments>,
) -> Option<SkipSegments> {
    match (primary, secondary) {
        (Some(p), None) => p.has_any().then_some(p),
        (None, Some(s)) => s.has_any().then_some(s),
        (None, None) => None,
        (Some(mut p), Some(s)) => {
            let mut used_secondary = false;

            if p.intros.is_empty() {
                if !s.intros.is_empty() {
                    p.intros = s.intros;
                    used_secondary = true;
                } else if s.no_intro {
                    p.no_intro = true;
                    used_secondary = true;
                }
            }

            if p.recaps.is_empty() {
                if !s.recaps.is_empty() {
                    p.recaps = s.recaps;
                    used_secondary = true;
                } else if s.no_recap {
                    p.no_recap = true;
                    used_secondary = true;
                }
            }

            if p.credits.is_empty() {
                if !s.credits.is_empty() {
                    p.credits = s.credits;
                    used_secondary = true;
                } else if s.no_outro {
                    p.no_outro = true;
                    used_secondary = true;
                }
            }

            if p.post_credits.is_none() && s.post_credits.is_some() {
                p.post_credits = s.post_credits;
                used_secondary = true;
            }

            if used_secondary {
                p.source = "merged".to_string();
            }

            p.has_any().then_some(p)
        }
    }
}

// ---------------------------------------------------------------------------
// Network Clients & In-Memory Caches
// ---------------------------------------------------------------------------

static THEINTRODB_CACHE: Lazy<Mutex<HashMap<String, Option<SkipSegments>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

static INTRODB_CACHE: Lazy<Mutex<HashMap<String, Option<SkipSegments>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

pub fn normalize_imdb_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() >= 4
        && trimmed.starts_with("tt")
        && trimmed[2..].chars().all(|c| c.is_ascii_digit())
    {
        Some(trimmed.to_string())
    } else {
        None
    }
}

fn http_client() -> Option<Client> {
    Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent(USER_AGENT)
        .build()
        .ok()
}

pub async fn fetch_theintrodb_segments(
    tmdb_id: Option<i64>,
    imdb_id: Option<&str>,
    is_movie: bool,
    season: Option<i32>,
    episode: Option<i32>,
    episode_name: Option<&str>,
    duration_ms: Option<u64>,
) -> Option<SkipSegments> {
    let clean_imdb = imdb_id.and_then(normalize_imdb_id);
    if tmdb_id.is_none() && clean_imdb.is_none() {
        return None;
    }

    if !is_movie {
        let s = season?;
        let e = episode?;
        if s < 0 || e <= 0 {
            return None;
        }
    }

    // Bucket duration_ms to nearest 10s for cache stability while keeping exact value on the wire
    let dur_bucket = duration_ms.map(|ms| ms / 10_000).unwrap_or(0);
    let id_key = if let Some(tid) = tmdb_id {
        format!("tmdb:{tid}")
    } else {
        format!("imdb:{}", clean_imdb.as_deref().unwrap_or(""))
    };
    let cache_key = if is_movie {
        format!("movie:{id_key}:d{dur_bucket}")
    } else {
        format!(
            "tv:{id_key}:s{}:e{}:d{dur_bucket}",
            season.unwrap_or(0),
            episode.unwrap_or(0)
        )
    };

    if let Ok(cache) = THEINTRODB_CACHE.lock() {
        if let Some(cached) = cache.get(&cache_key) {
            return cached.clone();
        }
    }

    let client = http_client()?;
    let mut query: Vec<(&str, String)> = Vec::new();
    let using_imdb;

    if let Some(tid) = tmdb_id {
        query.push(("tmdb_id", tid.to_string()));
        using_imdb = false;
    } else if let Some(ref imdb) = clean_imdb {
        query.push(("imdb_id", imdb.clone()));
        using_imdb = true;
    } else {
        return None;
    }

    if !is_movie {
        query.push(("season", season?.to_string()));
        query.push(("episode", episode?.to_string()));
        if using_imdb {
            if let Some(ep_name) = episode_name.map(str::trim).filter(|s| !s.is_empty()) {
                query.push(("episode_name", ep_name.to_string()));
            }
        }
    }

    if let Some(ms) = duration_ms.filter(|&d| d > 0) {
        query.push(("duration_ms", ms.to_string()));
    }

    let resp = match client
        .get(format!("{THEINTRODB_BASE_URL}/media"))
        .query(&query)
        .send()
        .await
    {
        Ok(r) => r,
        Err(_) => return None,
    };

    if resp.status().as_u16() == 404 {
        if let Ok(mut cache) = THEINTRODB_CACHE.lock() {
            cache.insert(cache_key, None);
        }
        return None;
    }

    if !resp.status().is_success() {
        return None;
    }

    let parsed = match resp.json::<RawTheIntroDbResponse>().await {
        Ok(raw) => {
            let segs = parse_theintrodb_response(raw, is_movie);
            segs.has_any().then_some(segs)
        }
        Err(_) => None,
    };

    if let Ok(mut cache) = THEINTRODB_CACHE.lock() {
        if cache.len() > 256 {
            cache.clear();
        }
        cache.insert(cache_key, parsed.clone());
    }

    parsed
}

pub async fn fetch_introdb_segments(
    imdb_id: &str,
    is_movie: bool,
    season: Option<i32>,
    episode: Option<i32>,
) -> Option<SkipSegments> {
    let clean_imdb = normalize_imdb_id(imdb_id)?;

    let cache_key = if is_movie {
        format!("movie:{clean_imdb}")
    } else {
        let s = season?;
        let e = episode?;
        if s < 0 || e <= 0 {
            return None;
        }
        format!("tv:{clean_imdb}:s{s}:e{e}")
    };

    if let Ok(cache) = INTRODB_CACHE.lock() {
        if let Some(cached) = cache.get(&cache_key) {
            return cached.clone();
        }
    }

    let client = http_client()?;

    let mut req = client
        .get(format!("{INTRODB_BASE_URL}/segments"))
        .query(&[("imdb_id", clean_imdb.as_str())]);

    if is_movie {
        req = req.query(&[("is_movie", "true")]);
    } else {
        let s = season?.to_string();
        let e = episode?.to_string();
        req = req.query(&[("season", s.as_str()), ("episode", e.as_str())]);
    }

    let resp = match req.send().await {
        Ok(r) => r,
        Err(_) => return None,
    };

    if resp.status().as_u16() == 404 {
        if let Ok(mut cache) = INTRODB_CACHE.lock() {
            cache.insert(cache_key, None);
        }
        return None;
    }

    if !resp.status().is_success() {
        return None;
    }

    let parsed = match resp.json::<RawIntroDbResponse>().await {
        Ok(raw) => {
            let segs = parse_introdb_response(raw, is_movie);
            segs.has_any().then_some(segs)
        }
        Err(_) => None,
    };

    if let Ok(mut cache) = INTRODB_CACHE.lock() {
        if cache.len() > 256 {
            cache.clear();
        }
        cache.insert(cache_key, parsed.clone());
    }

    parsed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_imdb_ids() {
        assert_eq!(normalize_imdb_id("tt0903747"), Some("tt0903747".to_string()));
        assert_eq!(normalize_imdb_id("  tt0371746 "), Some("tt0371746".to_string()));
        assert_eq!(normalize_imdb_id("0903747"), None);
        assert_eq!(normalize_imdb_id("tt"), None);
        assert_eq!(normalize_imdb_id("tt123abc"), None);
    }

    #[test]
    fn parses_theintrodb_movie_with_null_bounds_and_multi_credits() {
        let json = r#"{
            "tvdb_id": 169,
            "type": "movie",
            "intro": [{ "start_ms": null, "end_ms": 23000 }],
            "recap": [{ "start_ms": 25000, "end_ms": 134000 }],
            "credits": [
                { "start_ms": 5801777, "end_ms": 6371111 },
                { "start_ms": 6408000, "end_ms": null }
            ],
            "preview": [{ "start_ms": 1680000, "end_ms": 1740000 }]
        }"#;
        let raw: RawTheIntroDbResponse = serde_json::from_str(json).unwrap();
        let segs = parse_theintrodb_response(raw, true);
        assert_eq!(segs.source, "theintrodb");
        assert!(segs.is_movie);
        assert_eq!(segs.intros.len(), 1);
        assert_eq!(segs.intros[0].start_sec, 0.0);
        assert_eq!(segs.intros[0].end_sec, Some(23.0));
        assert_eq!(segs.recaps.len(), 1);
        assert_eq!(segs.recaps[0].start_sec, 25.0);
        assert_eq!(segs.credits.len(), 2);
        assert_eq!(segs.credits[0].start_sec, 5801.777);
        assert_eq!(segs.credits[0].end_sec, Some(6371.111));
        assert_eq!(segs.credits[1].start_sec, 6408.0);
        assert_eq!(segs.credits[1].end_sec, None);
        assert_eq!(segs.previews.len(), 1);
    }

    #[test]
    fn parses_introdb_tv_segments_and_negative_flags() {
        let json = r#"{
            "imdb_id": "tt0903747",
            "is_movie": false,
            "intro": null,
            "recap": null,
            "outro": { "start_sec": 3431, "end_sec": 3500, "confidence": 1 },
            "post_credits": null,
            "no_intro": true,
            "no_recap": true,
            "no_outro": false
        }"#;
        let raw: RawIntroDbResponse = serde_json::from_str(json).unwrap();
        let segs = parse_introdb_response(raw, false);
        assert_eq!(segs.source, "introdb");
        assert!(!segs.is_movie);
        assert!(segs.intros.is_empty());
        assert!(segs.no_intro);
        assert!(segs.no_recap);
        assert!(!segs.no_outro);
        assert_eq!(segs.credits.len(), 1);
        assert_eq!(segs.credits[0].start_sec, 3431.0);
        assert_eq!(segs.credits[0].end_sec, Some(3500.0));
    }

    #[test]
    fn merges_with_theintrodb_priority_over_introdb() {
        let primary = SkipSegments {
            source: "theintrodb".to_string(),
            is_movie: false,
            intros: vec![SkipRange {
                start_sec: 228.6,
                end_sec: Some(246.6),
            }],
            recaps: vec![],
            credits: vec![],
            previews: vec![],
            post_credits: None,
            no_intro: false,
            no_recap: false,
            no_outro: false,
        };
        let secondary = SkipSegments {
            source: "introdb".to_string(),
            is_movie: false,
            intros: vec![SkipRange {
                start_sec: 10.0,
                end_sec: Some(50.0),
            }],
            recaps: vec![],
            credits: vec![SkipRange {
                start_sec: 3431.0,
                end_sec: Some(3500.0),
            }],
            previews: vec![],
            post_credits: None,
            no_intro: true,
            no_recap: true,
            no_outro: false,
        };

        let merged = merge_segments(Some(primary), Some(secondary)).expect("merged");
        assert_eq!(merged.source, "merged");
        // TheIntroDB intro wins over IntroDB intro and IntroDB's no_intro flag
        assert_eq!(merged.intros[0].start_sec, 228.6);
        assert!(!merged.no_intro);
        // IntroDB fills missing credits and no_recap
        assert_eq!(merged.credits.len(), 1);
        assert_eq!(merged.credits[0].start_sec, 3431.0);
        assert!(merged.no_recap);
    }

    #[test]
    fn filters_low_confidence_and_invalid_ranges() {
        let low = sanitize_introdb_segment(Some(RawIntroDbSegment {
            start_sec: Some(10.0),
            end_sec: Some(60.0),
            start_ms: None,
            end_ms: None,
            confidence: Some(0.15),
        }));
        assert!(low.is_none());

        let inverted = sanitize_introdb_segment(Some(RawIntroDbSegment {
            start_sec: Some(60.0),
            end_sec: Some(40.0),
            start_ms: None,
            end_ms: None,
            confidence: Some(0.95),
        }));
        assert!(inverted.is_none());

        let from_ms = sanitize_introdb_segment(Some(RawIntroDbSegment {
            start_sec: None,
            end_sec: None,
            start_ms: Some(2500.0),
            end_ms: Some(58000.0),
            confidence: Some(0.92),
        }))
        .expect("ms fallback");
        assert_eq!(from_ms.start_sec, 2.5);
        assert_eq!(from_ms.end_sec, Some(58.0));
    }
}
