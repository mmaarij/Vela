export interface SourceRecord {
  id: number;
  name: string;
  kind: "local" | "webdav" | "sftp" | "smb" | string;
  uri: string;
  config_json: string;
  created_at: string;
  last_scanned_at: string | null;
  item_count: number;
}

export interface MediaItem {
  id: number;
  source_id: number;
  source_kind: string;
  file_path: string;
  file_name: string;
  file_size: number;
  media_type: "movie" | "tv" | string;
  title: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  resolution: string | null;
  codec: string | null;
  hdr: string | null;
  audio: string | null;
  tmdb_id: number | null;
  imdb_id: string | null;
  poster_url: string | null;
  backdrop_url: string | null;
  overview: string | null;
  rating: number | null;
  genres: string | null;
  episode_title: string | null;
  still_url: string | null;
  metadata_fetched: boolean;
  position_secs: number;
  duration_secs: number;
  watched: boolean;
  last_played_at: string | null;
  added_at: string;
}

export interface TvSeasonGroup {
  season_number: number;
  episodes: MediaItem[];
}

export interface TvShowGroup {
  title: string;
  year: number | null;
  tmdb_id: number | null;
  poster_url: string | null;
  backdrop_url: string | null;
  overview: string | null;
  rating: number | null;
  genres: string | null;
  episode_count: number;
  watched_count: number;
  seasons: TvSeasonGroup[];
}

export interface LibraryPayload {
  continue_watching: MediaItem[];
  recently_added: MediaItem[];
  movies: MediaItem[];
  tv_shows: TvShowGroup[];
  total_items: number;
}

export interface ScanResult {
  scanned_files: number;
  removed_files: number;
}

export interface MetadataSyncResult {
  matched_movies: number;
  matched_shows: number;
  matched_episodes: number;
  unmatched: number;
}

export interface TmdbSearchCandidate {
  id: number;
  media_type: "movie" | "tv" | string;
  title: string;
  year: number | null;
  overview: string | null;
  poster_url: string | null;
  backdrop_url: string | null;
  rating: number | null;
}

export interface PlaybackProgress {
  file_path: string;
  position_secs: number;
  duration_secs: number;
  watched: boolean;
}

export interface ActivePlayback {
  mediaId?: number;
  tmdbId?: number | null;
  imdbId?: string | null;
  year?: number | null;
  season?: number | null;
  episode?: number | null;
  episodeTitle?: string | null;
  isTvEpisode?: boolean;
  filePath: string;
  title: string;
  subtitle?: string;
  artworkUrl?: string | null;
  badges?: string[];
  resumePosition?: number;
  previousEpisode?: MediaItem | null;
  nextEpisode?: MediaItem | null;
  seasons?: TvSeasonGroup[];
}

export interface MpvChapter {
  title?: string;
  time: number;
}

export interface SkipRange {
  start_sec: number;
  end_sec: number | null;
}

export interface SkipSegments {
  source: "theintrodb" | "introdb" | "merged" | string;
  is_movie: boolean;
  intros: SkipRange[];
  recaps: SkipRange[];
  credits: SkipRange[];
  previews: SkipRange[];
  post_credits: SkipRange | null;
  no_intro: boolean;
  no_recap: boolean;
  no_outro: boolean;
}

export interface TmdbStatus {
  configured: boolean;
  using_builtin: boolean;
}

export interface OpenSubtitlesStatus {
  configured: boolean;
  using_builtin: boolean;
  has_account: boolean;
  username: string | null;
}

export interface SubtitleSearchResult {
  file_id: number;
  file_name: string;
  release: string;
  language: string;
  download_count: number;
  hearing_impaired: boolean;
  fps: number | null;
  uploader: string | null;
}

export interface DownloadedSubtitle {
  saved_path: string;
  file_name: string;
  remaining: number | null;
}

export interface UpdateInfo {
  current_version: string;
  latest_version: string | null;
  update_available: boolean;
  release_notes: string | null;
  release_url: string | null;
  download_url: string | null;
  asset_name: string | null;
  repo: string | null;
}

export interface UpdateProgress {
  downloaded: number;
  total: number;
  percent: number;
  stage: "downloading" | "installing" | string;
}

export interface MpvTrack {
  id: number;
  type: "video" | "audio" | "sub" | string;
  title?: string;
  lang?: string;
  codec?: string;
  selected?: boolean;
  default?: boolean;
  external?: boolean;
}

export type NavSection = "home" | "movies" | "tv" | "sources" | "settings";
