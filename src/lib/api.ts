import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  DownloadedSubtitle,
  LibraryPayload,
  MetadataSyncResult,
  OpenSubtitlesStatus,
  PlaybackProgress,
  ScanResult,
  SkipSegments,
  SourceRecord,
  SubtitleSearchResult,
  TmdbSearchCandidate,
  TmdbStatus,
  UpdateInfo,
  UpdateProgress,
} from "../types";

export const VIDEO_EXTENSIONS = [
  "mkv",
  "mp4",
  "m4v",
  "mov",
  "avi",
  "wmv",
  "ts",
  "m2ts",
  "webm",
  "flv",
  "mpg",
  "mpeg",
];

export async function pickVideoFile(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    title: "Open Video File",
    filters: [
      {
        name: "Video Files",
        extensions: VIDEO_EXTENSIONS,
      },
      {
        name: "All Files",
        extensions: ["*"],
      },
    ],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickLocalFolder(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: true,
    title: "Add Local Media Folder",
  });
  return typeof selected === "string" ? selected : null;
}

export async function addLocalSource(
  path: string,
  name?: string
): Promise<SourceRecord> {
  return invoke<SourceRecord>("add_local_source", { path, name: name ?? null });
}

export async function testWebDavSource(params: {
  url: string;
  username: string;
  password: string;
  ignoreTls: boolean;
}): Promise<void> {
  return invoke<void>("test_webdav_source", {
    url: params.url,
    username: params.username,
    password: params.password,
    ignoreTls: params.ignoreTls,
  });
}

export async function addWebDavSource(params: {
  name: string;
  url: string;
  username: string;
  password: string;
  ignoreTls: boolean;
}): Promise<SourceRecord> {
  return invoke<SourceRecord>("add_webdav_source", {
    name: params.name,
    url: params.url,
    username: params.username,
    password: params.password,
    ignoreTls: params.ignoreTls,
  });
}

export async function testSftpSource(params: {
  host: string;
  port: number;
  username: string;
  password: string;
  rootPath: string;
}): Promise<void> {
  return invoke<void>("test_sftp_source", {
    host: params.host,
    port: params.port,
    username: params.username,
    password: params.password,
    rootPath: params.rootPath,
  });
}

export async function addSftpSource(params: {
  name: string;
  host: string;
  port: number;
  username: string;
  password: string;
  rootPath: string;
}): Promise<SourceRecord> {
  return invoke<SourceRecord>("add_sftp_source", {
    name: params.name,
    host: params.host,
    port: params.port,
    username: params.username,
    password: params.password,
    rootPath: params.rootPath,
  });
}

export async function listSources(): Promise<SourceRecord[]> {
  return invoke<SourceRecord[]>("list_sources");
}

export async function removeSource(sourceId: number): Promise<void> {
  return invoke<void>("remove_source", { sourceId });
}

export async function scanSource(sourceId: number): Promise<ScanResult> {
  return invoke<ScanResult>("scan_source", { sourceId });
}

export async function scanAllSources(): Promise<ScanResult> {
  return invoke<ScanResult>("scan_all_sources");
}

export async function getLibrary(): Promise<LibraryPayload> {
  return invoke<LibraryPayload>("get_library");
}

export async function wipeLocalDatabase(): Promise<void> {
  return invoke<void>("wipe_local_database");
}

export async function savePlaybackProgress(
  filePath: string,
  positionSecs: number,
  durationSecs: number
): Promise<void> {
  return invoke<void>("save_playback_progress", {
    filePath,
    positionSecs,
    durationSecs,
  });
}

export async function getPlaybackProgress(
  filePath: string
): Promise<PlaybackProgress | null> {
  return invoke<PlaybackProgress | null>("get_playback_progress", { filePath });
}

export async function getTmdbStatus(): Promise<TmdbStatus> {
  return invoke<TmdbStatus>("get_tmdb_status");
}

export async function saveTmdbApiKey(apiKey: string): Promise<boolean> {
  return invoke<boolean>("save_tmdb_api_key", { apiKey });
}

export async function syncMetadata(force = false): Promise<MetadataSyncResult> {
  return invoke<MetadataSyncResult>("sync_metadata", { force });
}

export async function searchTmdbCandidates(
  query: string,
  mediaType: "movie" | "tv",
  year?: number | null
): Promise<TmdbSearchCandidate[]> {
  return invoke<TmdbSearchCandidate[]>("search_tmdb_candidates", {
    query,
    mediaType,
    year: year ?? null,
  });
}

export async function fixMovieMatch(
  mediaId: number,
  tmdbId: number
): Promise<void> {
  return invoke<void>("fix_movie_match", { mediaId, tmdbId });
}

export async function fixTvShowMatch(
  showTitle: string,
  tmdbId: number
): Promise<number> {
  return invoke<number>("fix_tv_show_match", { showTitle, tmdbId });
}

export async function pickSubtitleFile(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    title: "Load Subtitle File",
    filters: [
      {
        name: "Subtitle Files",
        extensions: ["srt", "ass", "ssa", "vtt", "sub"],
      },
      {
        name: "All Files",
        extensions: ["*"],
      },
    ],
  });
  return typeof selected === "string" ? selected : null;
}

export async function getOpenSubtitlesStatus(): Promise<OpenSubtitlesStatus> {
  return invoke<OpenSubtitlesStatus>("get_opensubtitles_status");
}

export async function saveOpenSubtitlesConfig(params: {
  apiKey: string;
  username?: string;
  password?: string;
}): Promise<OpenSubtitlesStatus> {
  return invoke<OpenSubtitlesStatus>("save_opensubtitles_config", {
    apiKey: params.apiKey,
    username: params.username ?? null,
    password: params.password ?? null,
  });
}

export async function searchOpenSubtitles(params: {
  query: string;
  language?: string;
  tmdbId?: number | null;
  season?: number | null;
  episode?: number | null;
}): Promise<SubtitleSearchResult[]> {
  return invoke<SubtitleSearchResult[]>("search_opensubtitles", {
    query: params.query,
    language: params.language ?? "en",
    tmdbId: params.tmdbId ?? null,
    season: params.season ?? null,
    episode: params.episode ?? null,
  });
}

export async function downloadOpenSubtitle(
  fileId: number,
  videoPath?: string
): Promise<DownloadedSubtitle> {
  return invoke<DownloadedSubtitle>("download_opensubtitle", {
    fileId,
    videoPath: videoPath ?? null,
  });
}

export async function checkForUpdates(): Promise<UpdateInfo> {
  return invoke<UpdateInfo>("check_for_updates");
}

export async function installUpdateAndRelaunch(
  downloadUrl: string,
  assetName: string
): Promise<void> {
  return invoke<void>("install_update_and_relaunch", {
    downloadUrl,
    assetName,
  });
}

export async function onUpdateProgress(
  handler: (progress: UpdateProgress) => void
): Promise<UnlistenFn> {
  return listen<UpdateProgress>("vela://update-progress", (e) =>
    handler(e.payload)
  );
}

export async function getSkipSegments(params: {
  mediaId?: number;
  tmdbId?: number | null;
  imdbId?: string | null;
  isMovie: boolean;
  season?: number | null;
  episode?: number | null;
  episodeTitle?: string | null;
  title?: string | null;
  year?: number | null;
  durationMs?: number | null;
}): Promise<SkipSegments | null> {
  return invoke<SkipSegments | null>("get_skip_segments", {
    mediaId: params.mediaId ?? null,
    tmdbId: params.tmdbId ?? null,
    imdbId: params.imdbId ?? null,
    isMovie: params.isMovie,
    season: params.season ?? null,
    episode: params.episode ?? null,
    episodeTitle: params.episodeTitle ?? null,
    title: params.title ?? null,
    year: params.year ?? null,
    durationMs: params.durationMs ?? null,
  });
}
