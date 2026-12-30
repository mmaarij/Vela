import React, { useEffect, useState, useCallback } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { FolderPlus, FolderOpen, Search } from "lucide-react";
import sailboatIcon from "../assets/sailboat.png";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
import { MediaCard } from "./components/MediaCard";
import { MovieDetail } from "./components/MovieDetail";
import { TvShowDetail } from "./components/TvShowDetail";
import { SourcesView } from "./components/SourcesView";
import { SettingsView } from "./components/SettingsView";
import { PlayerOverlay } from "./components/PlayerOverlay";
import {
  addLocalSource,
  checkForUpdates,
  getLibrary,
  getOpenSubtitlesStatus,
  getPlaybackProgress,
  getTmdbStatus,
  installUpdateAndRelaunch,
  listSources,
  onUpdateProgress,
  pickLocalFolder,
  pickVideoFile,
  removeSource,
  scanAllSources,
  scanSource,
} from "./lib/api";
import type {
  ActivePlayback,
  LibraryPayload,
  MediaItem,
  NavSection,
  OpenSubtitlesStatus,
  SourceRecord,
  TmdbStatus,
  TvSeasonGroup,
  TvShowGroup,
  UpdateInfo,
  UpdateProgress,
} from "./types";

const EMPTY_LIBRARY: LibraryPayload = {
  continue_watching: [],
  recently_added: [],
  movies: [],
  tv_shows: [],
  total_items: 0,
};

const EMPTY_OS_STATUS: OpenSubtitlesStatus = {
  configured: false,
  using_builtin: false,
  has_account: false,
  username: null,
};

const EMPTY_TMDB_STATUS: TmdbStatus = {
  configured: false,
  using_builtin: false,
};

function itemBadges(item: MediaItem): string[] {
  return [item.resolution, item.hdr, item.codec, item.audio].filter(
    Boolean
  ) as string[];
}

function itemSubtitle(item: MediaItem): string {
  if (item.media_type === "tv" && item.season != null && item.episode != null) {
    const code = `S${String(item.season).padStart(2, "0")}E${String(
      item.episode
    ).padStart(2, "0")}`;
    return item.episode_title ? `${code} · ${item.episode_title}` : code;
  }
  return item.year ? String(item.year) : item.file_name;
}

function getOrderedSeasonsForShow(
  library: LibraryPayload,
  tmdbId: number | null | undefined,
  title: string
): TvSeasonGroup[] {
  const show = library.tv_shows.find(
    (s) =>
      (tmdbId != null && s.tmdb_id === tmdbId) ||
      s.title.toLowerCase() === title.toLowerCase()
  );
  if (!show) return [];

  return [...show.seasons]
    .sort((a, b) => a.season_number - b.season_number)
    .map((season) => ({
      season_number: season.season_number,
      episodes: [...season.episodes].sort((a, b) => {
        const ea = a.episode ?? Number.MAX_SAFE_INTEGER;
        const eb = b.episode ?? Number.MAX_SAFE_INTEGER;
        if (ea !== eb) return ea - eb;
        return a.file_name.localeCompare(b.file_name);
      }),
    }));
}

function findAdjacentEpisodesByIdentity(
  library: LibraryPayload,
  identity: {
    id?: number;
    filePath: string;
    tmdbId?: number | null;
    title: string;
    isTv: boolean;
  }
): { previous: MediaItem | null; next: MediaItem | null } {
  if (!identity.isTv) {
    return { previous: null, next: null };
  }

  const orderedSeasons = getOrderedSeasonsForShow(
    library,
    identity.tmdbId,
    identity.title
  );
  const flatEpisodes: MediaItem[] = [];
  const seenPaths = new Set<string>();
  for (const season of orderedSeasons) {
    for (const ep of season.episodes) {
      if (!seenPaths.has(ep.file_path)) {
        seenPaths.add(ep.file_path);
        flatEpisodes.push(ep);
      }
    }
  }

  const idx = flatEpisodes.findIndex(
    (ep) =>
      (identity.id != null && ep.id === identity.id) ||
      ep.file_path === identity.filePath
  );
  if (idx === -1) return { previous: null, next: null };
  return {
    previous: idx > 0 ? flatEpisodes[idx - 1] : null,
    next: idx + 1 < flatEpisodes.length ? flatEpisodes[idx + 1] : null,
  };
}

function findAdjacentEpisodes(
  library: LibraryPayload,
  current: MediaItem
): { previous: MediaItem | null; next: MediaItem | null } {
  return findAdjacentEpisodesByIdentity(library, {
    id: current.id,
    filePath: current.file_path,
    tmdbId: current.tmdb_id,
    title: current.title,
    isTv: current.media_type === "tv",
  });
}

export const App: React.FC = () => {
  const [section, setSection] = useState<NavSection>("home");
  const [library, setLibrary] = useState<LibraryPayload>(EMPTY_LIBRARY);
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [tmdbStatus, setTmdbStatus] = useState<TmdbStatus>(EMPTY_TMDB_STATUS);
  const tmdbConfigured = tmdbStatus.configured;
  const [openSubStatus, setOpenSubStatus] =
    useState<OpenSubtitlesStatus>(EMPTY_OS_STATUS);
  const [selectedMovie, setSelectedMovie] = useState<MediaItem | null>(null);
  const [selectedShow, setSelectedShow] = useState<TvShowGroup | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanningSourceId, setScanningSourceId] = useState<number | null>(null);
  const [activePlayback, setActivePlayback] = useState<ActivePlayback | null>(
    null
  );
  const [toast, setToast] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(
    null
  );
  const [updateError, setUpdateError] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3600);
  }, []);

  const refreshData = useCallback(async () => {
    try {
      const [lib, src, tmdbSt, osStatus] = await Promise.all([
        getLibrary(),
        listSources(),
        getTmdbStatus(),
        getOpenSubtitlesStatus(),
      ]);
      setLibrary(lib);
      setSources(src);
      setTmdbStatus(tmdbSt);
      setOpenSubStatus(osStatus);

      setSelectedMovie((prev) => {
        if (!prev) return null;
        return lib.movies.find((m) => m.id === prev.id) ?? null;
      });
      setSelectedShow((prev) => {
        if (!prev) return null;
        return (
          lib.tv_shows.find(
            (s) =>
              (prev.tmdb_id && s.tmdb_id === prev.tmdb_id) ||
              s.title === prev.title
          ) ?? null
        );
      });
    } catch (err) {
      console.error("Failed to refresh library:", err);
    }
  }, []);

  const handleCheckUpdates = useCallback(
    async (silent = false) => {
      setCheckingUpdate(true);
      setUpdateError(null);
      try {
        const info = await checkForUpdates();
        setUpdateInfo(info);
        if (!silent) {
          if (info.update_available && info.latest_version) {
            showToast(`Update v${info.latest_version} is available`);
          } else if (!info.latest_version) {
            showToast("No published GitHub releases found yet");
          } else {
            showToast(`Vela v${info.current_version} is up to date`);
          }
        }
      } catch (err) {
        setUpdateError(String(err));
        if (!silent) {
          showToast("Update check failed (see Settings for details)");
        }
      } finally {
        setCheckingUpdate(false);
      }
    },
    [showToast]
  );

  const handleInstallUpdate = useCallback(async () => {
    if (!updateInfo?.download_url || !updateInfo?.asset_name) return;
    setUpdatingApp(true);
    setUpdateError(null);
    try {
      await installUpdateAndRelaunch(
        updateInfo.download_url,
        updateInfo.asset_name
      );
    } catch (err) {
      setUpdateError(String(err));
      setUpdatingApp(false);
    }
  }, [updateInfo]);

  useEffect(() => {
    refreshData();
    requestAnimationFrame(() => {
      const win = getCurrentWindow();
      win
        .maximize()
        .catch(() => {})
        .finally(() => {
          win.show().catch(() => {});
          win.setFocus().catch(() => {});
        });
    });

    // Silently check GitHub Releases shortly after startup
    const timer = window.setTimeout(() => {
      handleCheckUpdates(true);
    }, 1500);

    let unlistenUpdate: (() => void) | null = null;
    onUpdateProgress((p) => setUpdateProgress(p))
      .then((fn) => {
        unlistenUpdate = fn;
      })
      .catch(() => {});

    return () => {
      window.clearTimeout(timer);
      if (unlistenUpdate) unlistenUpdate();
    };
  }, [refreshData, handleCheckUpdates]);

  const handlePlayItem = useCallback(
    (item: MediaItem, options?: { fromStart?: boolean }) => {
      const resume =
        !options?.fromStart && !item.watched && item.position_secs > 5
          ? item.position_secs
          : undefined;
      const isTv = item.media_type === "tv";
      const adjacent = isTv
        ? findAdjacentEpisodes(library, item)
        : { previous: null, next: null };
      const artworkUrl = isTv
        ? item.still_url || item.poster_url || item.backdrop_url
        : item.poster_url || item.backdrop_url;
      setActivePlayback({
        mediaId: item.id,
        tmdbId: item.tmdb_id,
        imdbId: item.imdb_id,
        year: item.year,
        season: item.season,
        episode: item.episode,
        episodeTitle: item.episode_title,
        isTvEpisode: isTv,
        filePath: item.file_path,
        title: item.title,
        subtitle:
          isTv && item.season != null && item.episode != null
            ? `S${String(item.season).padStart(2, "0")}E${String(
                item.episode
              ).padStart(2, "0")}${
                item.episode_title ? ` · ${item.episode_title}` : ""
              }`
            : item.year
            ? String(item.year)
            : item.file_name,
        artworkUrl,
        badges: itemBadges(item),
        resumePosition: resume,
        previousEpisode: adjacent.previous,
        nextEpisode: adjacent.next,
      });
    },
    [library]
  );

  const handleOpenFile = useCallback(async () => {
    try {
      const filePath = await pickVideoFile();
      if (!filePath) return;
      const parts = filePath.split(/[\\/]/);
      const fileName = parts[parts.length - 1] || "Video";
      const progress = await getPlaybackProgress(filePath).catch(() => null);
      const resume =
        progress && !progress.watched && progress.position_secs > 5
          ? progress.position_secs
          : undefined;

      setActivePlayback({
        filePath,
        title: fileName.replace(/\.[^.]+$/, ""),
        subtitle: filePath,
        resumePosition: resume,
      });
    } catch (err) {
      showToast(`Could not open file: ${String(err)}`);
    }
  }, [showToast]);

  const handleAddLocalFolder = useCallback(async () => {
    try {
      const folderPath = await pickLocalFolder();
      if (!folderPath) return;
      setScanning(true);
      const added = await addLocalSource(folderPath);
      await refreshData();
      showToast(`Added "${added.name}" (${added.item_count} videos found)`);
    } catch (err) {
      showToast(`Failed to add folder: ${String(err)}`);
    } finally {
      setScanning(false);
    }
  }, [refreshData, showToast]);

  const handleScanAll = useCallback(async () => {
    setScanning(true);
    try {
      const res = await scanAllSources();
      await refreshData();
      showToast(`Scan complete · ${res.scanned_files} videos indexed`);
    } catch (err) {
      showToast(`Scan error: ${String(err)}`);
    } finally {
      setScanning(false);
    }
  }, [refreshData, showToast]);

  const handleScanSource = useCallback(
    async (id: number) => {
      setScanningSourceId(id);
      try {
        const res = await scanSource(id);
        await refreshData();
        showToast(`Scanned ${res.scanned_files} videos`);
      } catch (err) {
        showToast(`Scan error: ${String(err)}`);
      } finally {
        setScanningSourceId(null);
      }
    },
    [refreshData, showToast]
  );

  const handleRemoveSource = useCallback(
    async (id: number) => {
      try {
        await removeSource(id);
        await refreshData();
        showToast("Source removed");
      } catch (err) {
        showToast(`Failed to remove source: ${String(err)}`);
      }
    },
    [refreshData, showToast]
  );

  const q = searchQuery.trim().toLowerCase();
  const filteredMovies = q
    ? library.movies.filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          m.file_name.toLowerCase().includes(q)
      )
    : library.movies;

  const filteredShows = q
    ? library.tv_shows.filter((s) => s.title.toLowerCase().includes(q))
    : library.tv_shows;

  if (activePlayback) {
    const liveSeasons = activePlayback.isTvEpisode
      ? getOrderedSeasonsForShow(
          library,
          activePlayback.tmdbId,
          activePlayback.title
        )
      : undefined;
    const liveAdjacent = activePlayback.isTvEpisode
      ? findAdjacentEpisodesByIdentity(library, {
          id: activePlayback.mediaId,
          filePath: activePlayback.filePath,
          tmdbId: activePlayback.tmdbId,
          title: activePlayback.title,
          isTv: true,
        })
      : { previous: null, next: null };
    return (
      <PlayerOverlay
        playback={{
          ...activePlayback,
          previousEpisode: liveAdjacent.previous ?? activePlayback.previousEpisode,
          nextEpisode: liveAdjacent.next ?? activePlayback.nextEpisode,
          ...(liveSeasons && liveSeasons.length > 0 ? { seasons: liveSeasons } : {}),
        }}
        onPlayNext={(requestedNext) => {
          // Always verify the immediate next episode after the currently playing one
          // and start it from 0:00 even if it was previously watched or partially watched.
          const verifiedNext = liveAdjacent.next ?? requestedNext;
          if (!verifiedNext || verifiedNext.file_path === activePlayback.filePath) {
            return;
          }
          handlePlayItem(verifiedNext, { fromStart: true });
          refreshData();
        }}
        onSelectEpisode={(episode) => {
          handlePlayItem(episode);
          refreshData();
        }}
        onClose={() => {
          setActivePlayback(null);
          refreshData();
        }}
      />
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-vela-bg text-vela-ink overflow-hidden">
      <TitleBar />
      <div className="flex flex-1 min-h-0 w-full overflow-hidden">
      <Sidebar
        active={section}
        onSelect={(s) => {
          setSection(s);
          setSelectedMovie(null);
          setSelectedShow(null);
        }}
        onOpenFile={handleOpenFile}
        onScanAll={handleScanAll}
        scanning={scanning}
        tmdbConfigured={tmdbConfigured}
        updateInfo={updateInfo}
        counts={{
          movies: library.movies.length,
          tvShows: library.tv_shows.length,
          sources: sources.length,
        }}
      />

      <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Minimal Top bar */}
        <header className="h-14 shrink-0 px-8 flex items-center justify-between border-b border-white/[0.06] bg-vela-bg">
          <div className="relative w-72">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search library..."
              className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-vela-surface border border-white/[0.07] text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25 transition-colors"
            />
          </div>

          <div className="flex items-center gap-3 text-[12px] text-zinc-500">
            {!tmdbConfigured && library.total_items > 0 && (
              <button
                onClick={() => {
                  setSelectedMovie(null);
                  setSelectedShow(null);
                  setSection("settings");
                }}
                className="px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-200 font-medium transition-colors"
              >
                Connect TMDB
              </button>
            )}
            <span className="font-mono text-[11px]">
              {library.total_items} videos
            </span>
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-8 py-7">
          {selectedMovie ? (
            <MovieDetail
              movie={selectedMovie}
              tmdbConfigured={tmdbConfigured}
              onBack={() => setSelectedMovie(null)}
              onPlay={handlePlayItem}
              onMetadataUpdated={refreshData}
              onOpenSettings={() => {
                setSelectedMovie(null);
                setSection("settings");
              }}
            />
          ) : selectedShow ? (
            <TvShowDetail
              show={selectedShow}
              tmdbConfigured={tmdbConfigured}
              onBack={() => setSelectedShow(null)}
              onPlayEpisode={handlePlayItem}
              onMetadataUpdated={refreshData}
              onOpenSettings={() => {
                setSelectedShow(null);
                setSection("settings");
              }}
            />
          ) : section === "settings" ? (
            <SettingsView
              tmdbStatus={tmdbStatus}
              openSubStatus={openSubStatus}
              updateInfo={updateInfo}
              checkingUpdate={checkingUpdate}
              updatingApp={updatingApp}
              updateProgress={updateProgress}
              updateError={updateError}
              onCheckUpdates={() => handleCheckUpdates(false)}
              onInstallUpdate={handleInstallUpdate}
              onStatusChanged={refreshData}
              onNotify={showToast}
            />
          ) : section === "sources" ? (
            <SourcesView
              sources={sources}
              onAddLocalFolder={handleAddLocalFolder}
              onScanSource={handleScanSource}
              onRemoveSource={handleRemoveSource}
              onSourceAdded={async (msg) => {
                await refreshData();
                showToast(msg);
              }}
              scanningId={scanningSourceId}
            />
          ) : section === "movies" ? (
            <div className="space-y-5">
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-2xl font-semibold tracking-[-0.025em]">
                  Movies
                </h1>
                <span className="text-[13px] font-mono text-zinc-500">
                  {filteredMovies.length}
                </span>
              </div>
              {filteredMovies.length === 0 ? (
                <p className="text-[13px] text-zinc-500">
                  No movies found yet. Add a local folder, WebDAV share, or SFTP
                  server in Sources.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
                  {filteredMovies.map((movie) => (
                    <MediaCard
                      key={movie.id}
                      title={movie.title}
                      subtitle={itemSubtitle(movie)}
                      posterUrl={movie.poster_url}
                      badges={itemBadges(movie)}
                      progress={
                        movie.duration_secs > 0
                          ? movie.position_secs / movie.duration_secs
                          : 0
                      }
                      kind="movie"
                      onClick={() => setSelectedMovie(movie)}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : section === "tv" ? (
            <div className="space-y-5">
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-2xl font-semibold tracking-[-0.025em]">
                  TV Shows
                </h1>
                <span className="text-[13px] font-mono text-zinc-500">
                  {filteredShows.length}
                </span>
              </div>
              {filteredShows.length === 0 ? (
                <p className="text-[13px] text-zinc-500">
                  No TV shows detected yet. Files with S01E01, 1x02, or Season
                  folders are grouped automatically.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
                  {filteredShows.map((show) => (
                    <MediaCard
                      key={show.tmdb_id ?? show.title}
                      title={show.title}
                      subtitle={`${show.seasons.length} ${
                        show.seasons.length === 1 ? "Season" : "Seasons"
                      } · ${show.episode_count} Eps`}
                      posterUrl={show.poster_url}
                      kind="tv"
                      onClick={() => setSelectedShow(show)}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* Home View */
            <div className="space-y-9">
              {library.total_items === 0 ? (
                <div className="max-w-xl mx-auto my-16 p-10 rounded-2xl bg-vela-surface border border-white/[0.07] text-center">
                  <div className="inline-flex items-center justify-center gap-3 mb-5">
                    <img
                      src={sailboatIcon}
                      alt=""
                      className="h-10 w-10 object-contain opacity-95"
                    />
                    <span className="font-brand text-[40px] font-semibold leading-none tracking-[0.02em] text-white">
                      Vela
                    </span>
                  </div>
                  <p className="text-[13px] text-zinc-400 max-w-md mx-auto leading-relaxed">
                    Play local libraries, WebDAV shares, and SFTP servers with
                    native hardware-accelerated libmpv, OpenSubtitles, and
                    automatic TMDB metadata.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 mt-7">
                    <button
                      onClick={handleAddLocalFolder}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-[13px] font-medium transition-colors"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                      Add Local Folder
                    </button>
                    <button
                      onClick={() => setSection("sources")}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-200 text-[13px] font-medium transition-colors"
                    >
                      Connect WebDAV / SFTP
                    </button>
                    <button
                      onClick={handleOpenFile}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-200 text-[13px] font-medium transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
                      Open File
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {library.continue_watching.length > 0 && (
                    <section className="space-y-3.5">
                      <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-zinc-100">
                        Continue Watching
                      </h2>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                        {library.continue_watching.map((item) => (
                          <MediaCard
                            key={item.id}
                            variant="landscape"
                            title={item.title}
                            subtitle={itemSubtitle(item)}
                            posterUrl={
                              item.still_url ||
                              item.backdrop_url ||
                              item.poster_url
                            }
                            badges={itemBadges(item)}
                            progress={
                              item.duration_secs > 0
                                ? item.position_secs / item.duration_secs
                                : 0
                            }
                            kind={item.media_type === "tv" ? "tv" : "movie"}
                            onClick={() => handlePlayItem(item)}
                          />
                        ))}
                      </div>
                    </section>
                  )}

                  {filteredMovies.length > 0 && (
                    <section className="space-y-3.5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-zinc-100">
                          Movies
                        </h2>
                        <button
                          onClick={() => setSection("movies")}
                          className="text-[12px] text-zinc-400 hover:text-white font-medium transition-colors"
                        >
                          See all ({filteredMovies.length})
                        </button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
                        {filteredMovies.slice(0, 12).map((movie) => (
                          <MediaCard
                            key={movie.id}
                            title={movie.title}
                            subtitle={itemSubtitle(movie)}
                            posterUrl={movie.poster_url}
                            badges={itemBadges(movie)}
                            progress={
                              movie.duration_secs > 0
                                ? movie.position_secs / movie.duration_secs
                                : 0
                            }
                            kind="movie"
                            onClick={() => setSelectedMovie(movie)}
                          />
                        ))}
                      </div>
                    </section>
                  )}

                  {filteredShows.length > 0 && (
                    <section className="space-y-3.5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-zinc-100">
                          TV Shows
                        </h2>
                        <button
                          onClick={() => setSection("tv")}
                          className="text-[12px] text-zinc-400 hover:text-white font-medium transition-colors"
                        >
                          See all ({filteredShows.length})
                        </button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
                        {filteredShows.slice(0, 12).map((show) => (
                          <MediaCard
                            key={show.tmdb_id ?? show.title}
                            title={show.title}
                            subtitle={`${show.seasons.length} ${
                              show.seasons.length === 1 ? "Season" : "Seasons"
                            } · ${show.episode_count} Eps`}
                            posterUrl={show.poster_url}
                            kind="tv"
                            onClick={() => setSelectedShow(show)}
                          />
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </main>

      {toast && (
        <div className="fixed bottom-5 right-5 z-40 px-4 py-2 rounded-lg bg-vela-elevated border border-white/[0.12] shadow-2xl text-[12px] font-medium text-zinc-100">
          {toast}
        </div>
      )}
      </div>
    </div>
  );
};

export default App;
