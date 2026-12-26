use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ParsedMedia {
    pub media_type: String, // "movie" | "tv"
    pub title: String,
    pub year: Option<i32>,
    pub season: Option<i32>,
    pub episode: Option<i32>,
    pub resolution: Option<String>,
    pub codec: Option<String>,
    pub hdr: Option<String>,
    pub audio: Option<String>,
}

static RE_SXXEXX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[\s._\-\(\[])S(\d{1,2})[\s._\-]?E(\d{1,3})(?:[\s._\-]?E\d{1,3})?(?:$|[\s._\-\)\]])")
        .unwrap()
});

static RE_X_EP: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[\s._\-\(\[])(\d{1,2})x(\d{2,3})(?:$|[\s._\-\)\]])").unwrap()
});

static RE_SEASON_DIR: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(?:season|series|s)[\s._\-]*(\d{1,2})$").unwrap());

static RE_EPISODE_ONLY: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[\s._\-\(\[])(?:ep?\.?|episode)[\s._\-]*(\d{1,3})(?:$|[\s._\-\)\]])")
        .unwrap()
});

static RE_ANIME_EP: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\s-\s(\d{2,3})(?:v\d)?(?:$|[\s._\-\(\[])").unwrap());

static RE_YEAR: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?:^|[\s._\-\(\[])((?:19|20)\d{2})(?:$|[\s._\-\)\]])").unwrap());

static RE_BRACKET_GROUP: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^\[[^\]]+\]\s*").unwrap());

static RE_TECH_CUTOFF: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"(?i)(?:^|[\s._\-\(\[])(2160p|1080p|720p|480p|4k|uhd|bluray|blu-ray|bdrip|brrip|web-dl|webdl|webrip|web|hdtv|remux|dvdrip|x264|x265|h\.?264|h\.?265|hevc|av1|xvid|10bit|hdr10\+?|hdr|dv|dovi|dolby\.?vision|atmos|truehd|dts-hd|dts|ddp5\.?1|dd5\.?1|aac|ac3|eac3|proper|repack|extended|directors\.?cut|unrated|imax)(?:$|[\s._\-\)\]])"
    )
    .unwrap()
});

fn extract_tags(input: &str) -> (Option<String>, Option<String>, Option<String>, Option<String>) {
    let lower = input.to_lowercase();

    let resolution = if lower.contains("2160p") || lower.contains("4k") || lower.contains("uhd") {
        Some("4K".to_string())
    } else if lower.contains("1080p") {
        Some("1080p".to_string())
    } else if lower.contains("720p") {
        Some("720p".to_string())
    } else if lower.contains("480p") {
        Some("480p".to_string())
    } else {
        None
    };

    let codec = if lower.contains("av1") {
        Some("AV1".to_string())
    } else if lower.contains("x265")
        || lower.contains("h265")
        || lower.contains("h.265")
        || lower.contains("hevc")
    {
        Some("HEVC".to_string())
    } else if lower.contains("x264")
        || lower.contains("h264")
        || lower.contains("h.264")
        || lower.contains("avc")
    {
        Some("H.264".to_string())
    } else {
        None
    };

    let hdr = if lower.contains("dovi")
        || lower.contains("dolby.vision")
        || lower.contains("dolby vision")
        || Regex::new(r"(?i)(?:^|[\s._\-])dv(?:$|[\s._\-])")
            .unwrap()
            .is_match(input)
    {
        Some("Dolby Vision".to_string())
    } else if lower.contains("hdr10+") {
        Some("HDR10+".to_string())
    } else if lower.contains("hdr10") || lower.contains("hdr") {
        Some("HDR".to_string())
    } else {
        None
    };

    let audio = if lower.contains("atmos") {
        Some("Atmos".to_string())
    } else if lower.contains("truehd") {
        Some("TrueHD".to_string())
    } else if lower.contains("dts-hd") || lower.contains("dtshd") {
        Some("DTS-HD".to_string())
    } else if lower.contains("dts") {
        Some("DTS".to_string())
    } else if lower.contains("ddp") || lower.contains("eac3") {
        Some("DD+".to_string())
    } else if lower.contains("ac3") || lower.contains("dd5") {
        Some("Dolby Digital".to_string())
    } else if lower.contains("aac") {
        Some("AAC".to_string())
    } else {
        None
    };

    (resolution, codec, hdr, audio)
}

fn clean_title(raw: &str) -> String {
    let stripped = RE_BRACKET_GROUP.replace(raw, "");
    let replaced = stripped
        .replace('.', " ")
        .replace('_', " ");

    // Trim trailing separators, brackets, or open parentheses
    let trimmed = replaced
        .trim()
        .trim_end_matches(|c: char| matches!(c, '-' | '(' | '[' | ':' | ' '))
        .trim();

    // Collapse multiple spaces
    let parts: Vec<&str> = trimmed.split_whitespace().collect();
    if parts.is_empty() {
        raw.trim().to_string()
    } else {
        parts.join(" ")
    }
}

pub fn parse_media_path(file_path: &Path) -> ParsedMedia {
    let stem = file_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Untitled");

    let parent_name = file_path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|s| s.to_str());

    let grandparent_name = file_path
        .parent()
        .and_then(|p| p.parent())
        .and_then(|p| p.file_name())
        .and_then(|s| s.to_str());

    let (resolution, codec, hdr, audio) = extract_tags(stem);

    // 1. Check standard S01E02 or 1x02 pattern in filename
    if let Some(caps) = RE_SXXEXX.captures(stem).or_else(|| RE_X_EP.captures(stem)) {
        let season: i32 = caps[1].parse().unwrap_or(1);
        let episode: i32 = caps[2].parse().unwrap_or(1);
        let match_start = caps.get(0).map(|m| m.start()).unwrap_or(0);
        let raw_before = &stem[..match_start];

        // Extract optional year from before SxxExx (e.g., "The.Last.of.Us.2023.S01E01")
        let mut year: Option<i32> = None;
        let title_slice = if let Some(ycaps) = RE_YEAR.captures(raw_before) {
            year = ycaps[1].parse().ok();
            let ystart = ycaps.get(0).map(|m| m.start()).unwrap_or(raw_before.len());
            &raw_before[..ystart]
        } else {
            raw_before
        };

        let mut title = clean_title(title_slice);

        // Fallback to parent / grandparent folder if filename started with S01E01
        if title.is_empty() {
            if let Some(p) = parent_name {
                if RE_SEASON_DIR.is_match(p) {
                    if let Some(gp) = grandparent_name {
                        title = clean_title(gp);
                    }
                } else {
                    title = clean_title(p);
                }
            }
        }

        return ParsedMedia {
            media_type: "tv".to_string(),
            title: if title.is_empty() {
                clean_title(stem)
            } else {
                title
            },
            year,
            season: Some(season),
            episode: Some(episode),
            resolution,
            codec,
            hdr,
            audio,
        };
    }

    // 2. Check Season folder + episode number (e.g. "Breaking Bad/Season 1/Episode 03.mkv" or "03.mkv")
    if let Some(p) = parent_name {
        if let Some(scaps) = RE_SEASON_DIR.captures(p) {
            let season: i32 = scaps[1].parse().unwrap_or(1);
            let episode = RE_EPISODE_ONLY
                .captures(stem)
                .and_then(|c| c[1].parse::<i32>().ok())
                .or_else(|| RE_ANIME_EP.captures(stem).and_then(|c| c[1].parse::<i32>().ok()))
                .or_else(|| {
                    Regex::new(r"^(\d{1,3})(?:$|[\s._\-])")
                        .unwrap()
                        .captures(stem)
                        .and_then(|c| c[1].parse::<i32>().ok())
                });

            if let Some(ep) = episode {
                let show_raw = grandparent_name.unwrap_or(stem);
                let (title, year) = extract_title_and_year(show_raw);
                return ParsedMedia {
                    media_type: "tv".to_string(),
                    title,
                    year,
                    season: Some(season),
                    episode: Some(ep),
                    resolution,
                    codec,
                    hdr,
                    audio,
                };
            }
        }
    }

    // 3. Check anime style "[SubGroup] Show Name - 04 [1080p].mkv"
    if let Some(acaps) = RE_ANIME_EP.captures(stem) {
        let ep: i32 = acaps[1].parse().unwrap_or(1);
        let start = acaps.get(0).map(|m| m.start()).unwrap_or(0);
        let title = clean_title(&stem[..start]);
        if !title.is_empty() {
            return ParsedMedia {
                media_type: "tv".to_string(),
                title,
                year: None,
                season: Some(1),
                episode: Some(ep),
                resolution,
                codec,
                hdr,
                audio,
            };
        }
    }

    // 4. Default: Movie
    let (title, year) = extract_title_and_year(stem);
    ParsedMedia {
        media_type: "movie".to_string(),
        title,
        year,
        season: None,
        episode: None,
        resolution,
        codec,
        hdr,
        audio,
    }
}

fn extract_title_and_year(raw: &str) -> (String, Option<i32>) {
    let mut cut_index = raw.len();
    let mut year: Option<i32> = None;

    // Find the last plausible release year (e.g. "2001 A Space Odyssey 1968" -> 1968)
    let matches: Vec<_> = RE_YEAR.captures_iter(raw).collect();
    if let Some(last_year) = matches.last() {
        let m = last_year.get(0).unwrap();
        // Don't treat a year at index 0 as release year if there's more title text after it (like "2001.A.Space.Odyssey")
        if m.start() > 0 {
            year = last_year[1].parse().ok();
            cut_index = cut_index.min(m.start());
        }
    }

    if let Some(tech) = RE_TECH_CUTOFF.find(raw) {
        cut_index = cut_index.min(tech.start());
    }

    let title = clean_title(&raw[..cut_index]);
    let final_title = if title.is_empty() {
        clean_title(raw)
    } else {
        title
    };

    (final_title, year)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tv_standard() {
        let p = Path::new("D:/TV/Severance.S02E01.2160p.WEB-DL.DDP5.1.Atmos.DV.H.265.mkv");
        let parsed = parse_media_path(p);
        assert_eq!(parsed.media_type, "tv");
        assert_eq!(parsed.title, "Severance");
        assert_eq!(parsed.season, Some(2));
        assert_eq!(parsed.episode, Some(1));
        assert_eq!(parsed.resolution.as_deref(), Some("4K"));
        assert_eq!(parsed.codec.as_deref(), Some("HEVC"));
        assert_eq!(parsed.hdr.as_deref(), Some("Dolby Vision"));
        assert_eq!(parsed.audio.as_deref(), Some("Atmos"));
    }

    #[test]
    fn parses_movie_with_year_and_tags() {
        let p = Path::new("D:/Movies/Dune.Part.Two.2024.1080p.BluRay.x265.DTS-HD.mkv");
        let parsed = parse_media_path(p);
        assert_eq!(parsed.media_type, "movie");
        assert_eq!(parsed.title, "Dune Part Two");
        assert_eq!(parsed.year, Some(2024));
        assert_eq!(parsed.resolution.as_deref(), Some("1080p"));
        assert_eq!(parsed.codec.as_deref(), Some("HEVC"));
        assert_eq!(parsed.audio.as_deref(), Some("DTS-HD"));
    }

    #[test]
    fn parses_season_folder_episode() {
        let p = Path::new("D:/TV/Breaking Bad/Season 01/03 - And the Bag's in the River.mkv");
        let parsed = parse_media_path(p);
        assert_eq!(parsed.media_type, "tv");
        assert_eq!(parsed.title, "Breaking Bad");
        assert_eq!(parsed.season, Some(1));
        assert_eq!(parsed.episode, Some(3));
    }

    #[test]
    fn parses_anime_episode() {
        let p = Path::new("D:/Anime/[SubsPlease] Frieren - 12 (1080p).mkv");
        let parsed = parse_media_path(p);
        assert_eq!(parsed.media_type, "tv");
        assert_eq!(parsed.title, "Frieren");
        assert_eq!(parsed.season, Some(1));
        assert_eq!(parsed.episode, Some(12));
        assert_eq!(parsed.resolution.as_deref(), Some("1080p"));
    }
}
