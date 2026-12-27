use once_cell::sync::Lazy;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

const INTRODB_BASE_URL: &str = "https://api.introdb.app";
const USER_AGENT: &str = "Vela/1.0 (Windows; libmpv)";
const MIN_CONFIDENCE: f64 = 0.3;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SkipRange {
    pub start_sec: f64,
    pub end_sec: f64,
    pub confidence: Option<f64>,
    pub submission_count: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct IntroDbSegments {
    pub imdb_id: String,
    pub is_movie: bool,
    pub intro: Option<SkipRange>,
    pub recap: Option<SkipRange>,
    pub outro: Option<SkipRange>,
    pub post_credits: Option<SkipRange>,
    pub no_intro: bool,
    pub no_recap: bool,
    pub no_outro: bool,
}

#[derive(Debug, Deserialize)]
struct RawSegment {
    start_sec: Option<f64>,
    end_sec: Option<f64>,
    start_ms: Option<f64>,
    end_ms: Option<f64>,
    confidence: Option<f64>,
    submission_count: Option<u32>,
}

#[derive(Debug, Deserialize)]
struct RawIntroDbResponse {
    imdb_id: Option<String>,
    #[serde(default)]
    is_movie: bool,
    intro: Option<RawSegment>,
    recap: Option<RawSegment>,
    outro: Option<RawSegment>,
    post_credits: Option<RawSegment>,
    #[serde(default)]
    no_intro: bool,
    #[serde(default)]
    no_recap: bool,
    #[serde(default)]
    no_outro: bool,
}

static SEGMENTS_CACHE: Lazy<Mutex<HashMap<String, Option<IntroDbSegments>>>> =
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

fn sanitize_segment(raw: Option<RawSegment>) -> Option<SkipRange> {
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
        end_sec,
        confidence: seg.confidence.filter(|c| c.is_finite()),
        submission_count: seg.submission_count,
    })
}

fn parse_introdb_response(
    raw: RawIntroDbResponse,
    fallback_imdb_id: &str,
    requested_movie: bool,
) -> IntroDbSegments {
    let is_movie = requested_movie || raw.is_movie;
    // Per IntroDB docs: intro/recap apply to TV, outro applies to TV & movies,
    // and post_credits applies to movies. Ignoring stray intro/recap submissions
    // on movies prevents misplaced prompts during movie end credits.
    let intro = if is_movie {
        None
    } else {
        sanitize_segment(raw.intro)
    };
    let recap = if is_movie {
        None
    } else {
        sanitize_segment(raw.recap)
    };
    let outro = sanitize_segment(raw.outro);
    let post_credits = if is_movie {
        sanitize_segment(raw.post_credits)
    } else {
        None
    };

    IntroDbSegments {
        imdb_id: raw
            .imdb_id
            .and_then(|id| normalize_imdb_id(&id))
            .unwrap_or_else(|| fallback_imdb_id.to_string()),
        is_movie,
        intro,
        recap,
        outro,
        post_credits,
        no_intro: !is_movie && raw.no_intro,
        no_recap: !is_movie && raw.no_recap,
        no_outro: raw.no_outro,
    }
}

pub async fn fetch_segments(
    imdb_id: &str,
    is_movie: bool,
    season: Option<i32>,
    episode: Option<i32>,
) -> Option<IntroDbSegments> {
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

    if let Ok(cache) = SEGMENTS_CACHE.lock() {
        if let Some(cached) = cache.get(&cache_key) {
            return cached.clone();
        }
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent(USER_AGENT)
        .build()
        .ok()?;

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
        if let Ok(mut cache) = SEGMENTS_CACHE.lock() {
            cache.insert(cache_key, None);
        }
        return None;
    }

    if !resp.status().is_success() {
        return None;
    }

    let parsed = match resp.json::<RawIntroDbResponse>().await {
        Ok(raw) => Some(parse_introdb_response(raw, &clean_imdb, is_movie)),
        Err(_) => None,
    };

    if let Ok(mut cache) = SEGMENTS_CACHE.lock() {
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
    fn parses_tv_segments_and_negative_flags() {
        let json = r#"{
            "imdb_id": "tt0903747",
            "media_type": "tv",
            "is_movie": false,
            "season": 1,
            "episode": 1,
            "intro": null,
            "recap": null,
            "outro": { "start_sec": 3431, "end_sec": 3500, "confidence": 1, "submission_count": 3 },
            "post_credits": null,
            "no_intro": true,
            "no_recap": true,
            "no_outro": false
        }"#;
        let raw: RawIntroDbResponse = serde_json::from_str(json).unwrap();
        let segs = parse_introdb_response(raw, "tt0903747", false);
        assert!(!segs.is_movie);
        assert!(segs.intro.is_none());
        assert!(segs.no_intro);
        assert!(segs.no_recap);
        assert!(!segs.no_outro);
        let outro = segs.outro.expect("outro present");
        assert_eq!(outro.start_sec, 3431.0);
        assert_eq!(outro.end_sec, 3500.0);
    }

    #[test]
    fn parses_movie_outro_and_post_credits_and_ignores_movie_intro() {
        let json = r#"{
            "imdb_id": "tt0371746",
            "media_type": "movie",
            "is_movie": true,
            "intro": { "start_sec": 7512, "end_sec": 7545, "confidence": 1, "submission_count": 1 },
            "recap": null,
            "outro": { "start_sec": 7038, "end_sec": 7540, "confidence": 1, "submission_count": 1 },
            "post_credits": { "start_sec": 7540, "end_sec": 7580, "confidence": 1, "submission_count": 1 },
            "no_intro": false,
            "no_recap": false,
            "no_outro": false
        }"#;
        let raw: RawIntroDbResponse = serde_json::from_str(json).unwrap();
        let segs = parse_introdb_response(raw, "tt0371746", true);
        assert!(segs.is_movie);
        assert!(segs.intro.is_none());
        assert!(segs.recap.is_none());
        assert_eq!(segs.outro.as_ref().unwrap().start_sec, 7038.0);
        assert_eq!(segs.post_credits.as_ref().unwrap().start_sec, 7540.0);
        assert_eq!(segs.post_credits.as_ref().unwrap().end_sec, 7580.0);
    }

    #[test]
    fn filters_low_confidence_and_invalid_ranges() {
        let low = sanitize_segment(Some(RawSegment {
            start_sec: Some(10.0),
            end_sec: Some(60.0),
            start_ms: None,
            end_ms: None,
            confidence: Some(0.15),
            submission_count: Some(1),
        }));
        assert!(low.is_none());

        let inverted = sanitize_segment(Some(RawSegment {
            start_sec: Some(60.0),
            end_sec: Some(40.0),
            start_ms: None,
            end_ms: None,
            confidence: Some(0.95),
            submission_count: Some(5),
        }));
        assert!(inverted.is_none());

        let from_ms = sanitize_segment(Some(RawSegment {
            start_sec: None,
            end_sec: None,
            start_ms: Some(2500.0),
            end_ms: Some(58000.0),
            confidence: Some(0.92),
            submission_count: Some(14),
        }))
        .expect("ms fallback");
        assert_eq!(from_ms.start_sec, 2.5);
        assert_eq!(from_ms.end_sec, 58.0);
    }
}
