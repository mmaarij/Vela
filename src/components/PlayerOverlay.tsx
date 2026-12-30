import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeft,
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  SkipForward,
  ListVideo,
  Check,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Subtitles,
  AudioLines,
  Gauge,
  Loader2,
  AlertCircle,
  FolderOpen,
  Globe,
  Minus,
  Square,
  X,
} from "lucide-react";
import type {
  ActivePlayback,
  MediaItem,
  MpvChapter,
  MpvTrack,
  SkipSegments,
} from "../types";
import {
  addExternalSubtitle,
  clearSmtc,
  fetchChapterList,
  fetchTrackList,
  getMpvPlaybackState,
  loadVideoFile,
  onMediaControlEvent,
  onMpvEndFile,
  onMpvFileLoaded,
  onMpvPlaybackRestart,
  onMpvProperty,
  seekAbsolute,
  seekRelative,
  setAudioTrack,
  setMute,
  setSpeed,
  setSubtitleDelay,
  setSubtitlePosition,
  setSubtitleScale,
  setSubtitleTrack,
  setVolume,
  stopVideo,
  togglePause,
  updateSmtcMetadata,
  updateSmtcPlayback,
} from "../lib/mpv";
import {
  getSkipSegments,
  pickSubtitleFile,
  savePlaybackProgress,
} from "../lib/api";
import { SubtitleSearchModal } from "./SubtitleSearchModal";

interface PlayerOverlayProps {
  playback: ActivePlayback;
  onPlayNext?: (nextItem: MediaItem) => void;
  onSelectEpisode?: (episode: MediaItem) => void;
  onClose: () => void;
}

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "0:00";
  const total = Math.floor(secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SUB_SCALE_KEY = "vela:sub-scale";
const SUB_POS_KEY = "vela:sub-pos";
const AUTOPLAY_NEXT_KEY = "vela:autoplay-next";
const SKIP_INTRO_KEY = "vela:skip-intro";
const UP_NEXT_COUNTDOWN_SECS = 10;

const RECAP_CHAPTER_RE = /\b(recap|previously(?:\s+on)?|summary|last\s+time)\b/i;
const INTRO_CHAPTER_RE =
  /\b(intro|opening|op|title\s*sequence|main\s*titles?|theme\s*song|opening\s*credits?)\b/i;
const CREDITS_CHAPTER_RE =
  /\b(credits?|ending|ed|outro|closing|end\s*titles?|preview|next\s*episode)\b/i;
const GENERIC_CHAPTER_RE = /^(chapter\s*\d+|part\s*\d+|\d+)$/i;

interface SkipSegment {
  kind: "recap" | "intro";
  label: string;
  start: number;
  end: number;
}

function loadSavedNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw == null) return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, parsed));
  } catch {
    return fallback;
  }
}

function loadSavedBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw == null) return fallback;
    return raw !== "false";
  } catch {
    return fallback;
  }
}

function formatEpisodeCode(item: MediaItem): string | null {
  if (item.season != null && item.episode != null) {
    return `S${String(item.season).padStart(2, "0")}E${String(
      item.episode
    ).padStart(2, "0")}`;
  }
  return null;
}

export const PlayerOverlay: React.FC<PlayerOverlayProps> = ({
  playback,
  onPlayNext,
  onSelectEpisode,
  onClose,
}) => {
  const [paused, setPaused] = useState(false);
  const [timePos, setTimePos] = useState(playback.resumePosition ?? 0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(100);
  const [muted, setMutedState] = useState(false);
  const [speed, setSpeedState] = useState(1);
  const [subDelay, setSubDelayState] = useState(0);
  const [subScale, setSubScaleState] = useState(() =>
    loadSavedNumber(SUB_SCALE_KEY, 1.0, 0.5, 2.0)
  );
  const [subPos, setSubPosState] = useState(() =>
    loadSavedNumber(SUB_POS_KEY, 100, 0, 100)
  );
  const [autoplayNext] = useState(() =>
    loadSavedBool(AUTOPLAY_NEXT_KEY, true)
  );
  const [skipIntroEnabled] = useState(() =>
    loadSavedBool(SKIP_INTRO_KEY, true)
  );
  const [buffering, setBuffering] = useState(true);
  const [videoReady, setVideoReady] = useState(false);
  const [loadedFilePath, setLoadedFilePath] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [tracks, setTracks] = useState<MpvTrack[]>([]);
  const [chapters, setChapters] = useState<MpvChapter[]>([]);
  const [remoteSegments, setRemoteSegments] = useState<SkipSegments | null>(null);
  const [activeAudioId, setActiveAudioId] = useState<string>("1");
  const [activeSubId, setActiveSubId] = useState<string>("no");
  const [openMenu, setOpenMenu] = useState<
    "audio" | "sub" | "speed" | "episodes" | null
  >(null);
  const [selectedSeasonNum, setSelectedSeasonNum] = useState<number>(
    playback.season ?? playback.seasons?.[0]?.season_number ?? 1
  );
  const [showSubSearch, setShowSubSearch] = useState(false);
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekPreview, setSeekPreview] = useState(0);
  const [eofReached, setEofReached] = useState(false);
  const [dismissedSkipKinds, setDismissedSkipKinds] = useState<
    Record<string, boolean>
  >({});
  const [upNextCancelled, setUpNextCancelled] = useState(false);
  const [upNextCountdown, setUpNextCountdown] = useState(
    UP_NEXT_COUNTDOWN_SECS
  );

  const hideTimerRef = useRef<number | null>(null);
  const timeRef = useRef(0);
  const durationRef = useRef(0);
  const loadedFilePathRef = useRef<string | null>(null);
  const playingNextForPathRef = useRef<string | null>(null);
  const activeEpisodeRowRef = useRef<HTMLButtonElement | null>(null);
  const lastSmtcSyncRef = useRef<{ ts: number; pos: number; paused: boolean }>({
    ts: 0,
    pos: -1,
    paused: false,
  });

  useEffect(() => {
    if (playback.season != null) {
      setSelectedSeasonNum(playback.season);
    } else if (playback.seasons && playback.seasons.length > 0) {
      setSelectedSeasonNum(playback.seasons[0].season_number);
    }
    // Only reset the selected season tab when switching to a different episode
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback.filePath, playback.season]);

  useEffect(() => {
    if (openMenu === "episodes") {
      requestAnimationFrame(() => {
        activeEpisodeRowRef.current?.scrollIntoView({
          block: "nearest",
          behavior: "smooth",
        });
      });
    }
  }, [openMenu, selectedSeasonNum]);

  useEffect(() => {
    timeRef.current = timePos;
  }, [timePos]);

  useEffect(() => {
    durationRef.current = duration;
  }, [duration]);

  const flashBanner = useCallback((msg: string) => {
    setStatusBanner(msg);
    window.setTimeout(() => {
      setStatusBanner((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const refreshTracks = useCallback(async () => {
    const list = await fetchTrackList();
    setTracks(list);
    const selectedAudio = list.find((t) => t.type === "audio" && t.selected);
    if (selectedAudio) setActiveAudioId(String(selectedAudio.id));
    const selectedSub = list.find((t) => t.type === "sub" && t.selected);
    setActiveSubId(selectedSub ? String(selectedSub.id) : "no");
  }, []);

  const scheduleHideControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setOpenMenu((current) => {
        if (!current) {
          setControlsVisible(false);
        }
        return current;
      });
    }, 2600);
  }, []);

  const handleClose = useCallback(async () => {
    const canSave =
      loadedFilePathRef.current === playback.filePath &&
      durationRef.current > 0;
    const savePos = timeRef.current;
    const saveDur = durationRef.current;
    loadedFilePathRef.current = null;
    setLoadedFilePath(null);
    setVideoReady(false);
    document.documentElement.classList.remove("vela-playing");
    try {
      if (canSave) {
        await savePlaybackProgress(playback.filePath, savePos, saveDur);
      }
      const win = getCurrentWindow();
      if (await win.isFullscreen()) {
        await win.setFullscreen(false);
      }
      await clearSmtc();
      await stopVideo();
    } catch {
      // ignore teardown errors
    } finally {
      onClose();
    }
  }, [onClose, playback.filePath]);

  const handlePlayNext = useCallback(
    async (options?: { markWatched?: boolean }) => {
      if (!playback.nextEpisode || !onPlayNext) return;
      // Guard against stale renders or double triggers during episode transitions
      if (loadedFilePathRef.current !== playback.filePath) return;
      if (playingNextForPathRef.current === playback.filePath) return;
      playingNextForPathRef.current = playback.filePath;

      const currentPath = playback.filePath;
      const targetNext = playback.nextEpisode;
      const curPos = timeRef.current;
      const curDur = durationRef.current;
      const markWatched = Boolean(options?.markWatched);

      // Reset playback/credits state synchronously before switching episodes so
      // Episode N's end-of-file/countdown state can never fire again on Episode N+1.
      loadedFilePathRef.current = null;
      timeRef.current = 0;
      durationRef.current = 0;
      setLoadedFilePath(null);
      setVideoReady(false);
      setEofReached(false);
      setUpNextCancelled(true);
      setUpNextCountdown(UP_NEXT_COUNTDOWN_SECS);
      setTimePos(0);
      setDuration(0);

      if (curDur > 0) {
        const posToSave = markWatched ? curDur : curPos;
        if (markWatched || posToSave > 2) {
          await savePlaybackProgress(currentPath, posToSave, curDur).catch(
            () => {}
          );
        }
      }
      onPlayNext(targetNext);
    },
    [onPlayNext, playback.filePath, playback.nextEpisode]
  );

  const handleSelectEpisode = useCallback(
    async (episode: MediaItem) => {
      const switchFn = onSelectEpisode ?? onPlayNext;
      if (!switchFn) return;
      if (episode.file_path === playback.filePath) {
        setOpenMenu(null);
        return;
      }
      setOpenMenu(null);
      const canSave =
        loadedFilePathRef.current === playback.filePath &&
        durationRef.current > 0 &&
        timeRef.current > 2;
      const savePos = timeRef.current;
      const saveDur = durationRef.current;

      loadedFilePathRef.current = null;
      timeRef.current = 0;
      durationRef.current = 0;
      setLoadedFilePath(null);
      setVideoReady(false);
      setEofReached(false);
      setUpNextCancelled(false);
      setUpNextCountdown(UP_NEXT_COUNTDOWN_SECS);
      setTimePos(0);
      setDuration(0);

      if (canSave) {
        await savePlaybackProgress(playback.filePath, savePos, saveDur).catch(
          () => {}
        );
      }
      switchFn(episode);
    },
    [onPlayNext, onSelectEpisode, playback.filePath]
  );

  const handleToggleFullscreen = useCallback(async () => {
    try {
      const win = getCurrentWindow();
      const next = !(await win.isFullscreen());
      await win.setFullscreen(next);
      setIsFullscreen(next);
    } catch {
      // ignore
    }
  }, []);

  const handleLoadLocalSub = async () => {
    try {
      const subPath = await pickSubtitleFile();
      if (!subPath) return;
      await addExternalSubtitle(subPath);
      await refreshTracks();
      const parts = subPath.split(/[\\/]/);
      flashBanner(`Loaded subtitle: ${parts[parts.length - 1]}`);
      setOpenMenu(null);
    } catch (err) {
      flashBanner(`Subtitle error: ${String(err)}`);
    }
  };

  const adjustSubDelay = async (delta: number) => {
    const next = Math.round((subDelay + delta) * 10) / 10;
    setSubDelayState(next);
    await setSubtitleDelay(next).catch(() => {});
    flashBanner(`Subtitle delay: ${next >= 0 ? `+${next}` : next}s`);
  };

  const handleSubScaleChange = (next: number) => {
    const rounded = Math.round(next * 20) / 20;
    setSubScaleState(rounded);
    try {
      window.localStorage.setItem(SUB_SCALE_KEY, String(rounded));
    } catch {
      // ignore storage errors
    }
    setSubtitleScale(rounded).catch(() => {});
  };

  const handleSubPosChange = (next: number) => {
    const rounded = Math.max(0, Math.min(100, Math.round(next)));
    setSubPosState(rounded);
    try {
      window.localStorage.setItem(SUB_POS_KEY, String(rounded));
    } catch {
      // ignore storage errors
    }
    setSubtitlePosition(rounded).catch(() => {});
  };

  const handleResetSubtitleStyle = () => {
    setSubDelayState(0);
    setSubScaleState(1.0);
    setSubPosState(100);
    try {
      window.localStorage.setItem(SUB_SCALE_KEY, "1");
      window.localStorage.setItem(SUB_POS_KEY, "100");
    } catch {
      // ignore
    }
    setSubtitleDelay(0).catch(() => {});
    setSubtitleScale(1.0).catch(() => {});
    setSubtitlePosition(100).catch(() => {});
    flashBanner("Subtitle appearance reset");
  };

  // Clear Windows SMTC cleanly whenever PlayerOverlay unmounts
  useEffect(() => {
    return () => {
      clearSmtc().catch(() => {});
    };
  }, []);

  // Publish Now Playing metadata (title, show/season, TMDB artwork, duration) to Windows SMTC
  useEffect(() => {
    const isTv = Boolean(playback.isTvEpisode);
    const smtcTitle = isTv
      ? playback.subtitle || playback.title
      : playback.title;
    const smtcArtist = isTv
      ? playback.title
      : playback.subtitle &&
        !playback.subtitle.includes("\\") &&
        !playback.subtitle.includes("/")
      ? playback.subtitle
      : "Vela";
    const smtcAlbum =
      isTv && playback.season != null ? `Season ${playback.season}` : "Vela";

    updateSmtcMetadata({
      title: smtcTitle,
      artist: smtcArtist,
      album: smtcAlbum,
      coverUrl: playback.artworkUrl ?? null,
      durationSecs: duration > 0 ? duration : null,
    });
  }, [
    playback.artworkUrl,
    playback.filePath,
    playback.isTvEpisode,
    playback.season,
    playback.subtitle,
    playback.title,
    duration,
  ]);

  // Publish live play/pause & timeline progress to Windows SMTC (immediate on state change/seek, throttled every 5s)
  useEffect(() => {
    if (errorMsg) return;
    const now = Date.now();
    const prev = lastSmtcSyncRef.current;
    const stateChanged = prev.paused !== paused;
    const jumped = prev.pos >= 0 && Math.abs(timePos - prev.pos) > 2.5;
    const stale = now - prev.ts >= 5000;

    if (stateChanged || jumped || stale) {
      lastSmtcSyncRef.current = { ts: now, pos: timePos, paused };
      updateSmtcPlayback(paused, timePos);
    }
  }, [paused, timePos, errorMsg]);

  // Handle Next / Previous / Stop actions from Windows SMTC / hardware media keys
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    onMediaControlEvent(({ action }) => {
      if (action === "next") {
        if (playback.nextEpisode && onPlayNext) {
          handlePlayNext();
        } else {
          seekRelative(10).catch(() => {});
        }
      } else if (action === "previous") {
        if (timeRef.current > 8 || !playback.previousEpisode) {
          setTimePos(0);
          seekAbsolute(0).catch(() => {});
        } else {
          handleSelectEpisode(playback.previousEpisode);
        }
      } else if (action === "stop") {
        handleClose();
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      if (unlisten) unlisten();
    };
  }, [
    handleClose,
    handlePlayNext,
    handleSelectEpisode,
    onPlayNext,
    playback.nextEpisode,
    playback.previousEpisode,
  ]);

  const isCurrentFileReady =
    videoReady && loadedFilePath === playback.filePath;

  useEffect(() => {
    if (isCurrentFileReady && !errorMsg) {
      document.documentElement.classList.add("vela-playing");
    } else {
      document.documentElement.classList.remove("vela-playing");
    }
    return () => {
      document.documentElement.classList.remove("vela-playing");
    };
  }, [isCurrentFileReady, errorMsg]);

  useEffect(() => {
    let mounted = true;
    let unlistenProp: (() => void) | null = null;
    let unlistenLoaded: (() => void) | null = null;
    let unlistenRestart: (() => void) | null = null;
    let unlistenEndFile: (() => void) | null = null;
    let readyFallbackTimer: number | null = null;
    let reconcileTimer: number | null = null;

    let loadDispatched = false;
    let isFileLoaded = false;
    let loadedAtMs = 0;
    let isVoConfigured = false;
    let hasVideoTrack = true;
    let isSeekingStream = false;
    let isCoreIdle = true;
    let isPausedForCache = false;
    let isPausedStream = false;
    let hasRevealedVideo = false;
    let attemptedAvNudge = false;
    let firstTimeAfterLoad: number | null = null;
    let propEventSeq = 0;

    const clearReadyTimer = () => {
      if (readyFallbackTimer != null) {
        window.clearTimeout(readyFallbackTimer);
        readyFallbackTimer = null;
      }
    };

    const clearReconcileTimer = () => {
      if (reconcileTimer != null) {
        window.clearInterval(reconcileTimer);
        reconcileTimer = null;
      }
    };

    const revealVideo = () => {
      if (!mounted || hasRevealedVideo) return;
      hasRevealedVideo = true;
      clearReadyTimer();
      clearReconcileTimer();
      setVideoReady(true);
      setBuffering(isPausedForCache || isSeekingStream);
    };

    const evaluateVideoReady = (timeTicked: boolean) => {
      if (!mounted || hasRevealedVideo) return;
      const voReady = !hasVideoTrack || isVoConfigured;
      const pipelineReady =
        isFileLoaded && voReady && !isSeekingStream && !isCoreIdle && !isPausedForCache;

      if (!pipelineReady) {
        clearReadyTimer();
        return;
      }

      if (timeTicked) {
        revealVideo();
      } else if (readyFallbackTimer == null) {
        // Fallback in case playback is paused right on the first presented frame
        readyFallbackTimer = window.setTimeout(() => {
          readyFallbackTimer = null;
          if (
            mounted &&
            !hasRevealedVideo &&
            isFileLoaded &&
            (!hasVideoTrack || isVoConfigured) &&
            !isSeekingStream &&
            !isPausedForCache
          ) {
            revealVideo();
          }
        }, 250);
      }
    };

    const syncPlaybackState = async (fromRestartEvent: boolean) => {
      if (!mounted || !isFileLoaded || hasRevealedVideo) return;
      const seqBefore = propEventSeq;
      const snap = await getMpvPlaybackState();
      if (!mounted || !isFileLoaded || hasRevealedVideo || !snap) return;

      hasVideoTrack = snap.has_video;
      if (snap.duration != null && snap.duration > 0) {
        setDuration(snap.duration);
      }
      if (snap.time_pos != null) {
        setTimePos(snap.time_pos);
        if (firstTimeAfterLoad == null) {
          firstTimeAfterLoad = snap.time_pos;
        }
      }

      const snapVoReady = !snap.has_video || snap.vo_configured;
      const snapReady =
        snapVoReady &&
        !snap.seeking &&
        !snap.core_idle &&
        !snap.paused_for_cache;

      const timeAdvanced =
        snap.time_pos != null &&
        firstTimeAfterLoad != null &&
        Math.abs(snap.time_pos - firstTimeAfterLoad) >= 0.03;

      // Only apply non-ready booleans if no fresher live property event arrived mid-IPC
      // (prevents stale IPC snapshots from clobbering core-idle/seeking back to true).
      if (propEventSeq === seqBefore) {
        isVoConfigured = snap.vo_configured;
        isSeekingStream = snap.seeking;
        isCoreIdle = snap.core_idle;
        isPausedForCache = snap.paused_for_cache;
        isPausedStream = snap.paused;
        setPaused(snap.paused);
      } else if (snap.vo_configured) {
        isVoConfigured = true;
      }

      if (snapReady) {
        isVoConfigured = snap.vo_configured;
        isSeekingStream = false;
        isCoreIdle = false;
        isPausedForCache = false;
        const elapsed = Date.now() - loadedAtMs;
        if (timeAdvanced || fromRestartEvent || snap.paused || elapsed >= 250) {
          revealVideo();
          return;
        }
      }

      // Safety net: if playback clock is actively advancing (audio playing) and VO is ready,
      // never remain trapped behind the loading overlay.
      const advancedEnough =
        snap.time_pos != null &&
        firstTimeAfterLoad != null &&
        Math.abs(snap.time_pos - firstTimeAfterLoad) >= 0.15;
      if (advancedEnough && snapVoReady && !snap.seeking) {
        isSeekingStream = false;
        isCoreIdle = false;
        isPausedForCache = false;
        revealVideo();
        return;
      }

      // Self-healing A/V resync: if audio has been advancing for >1.2s on a video file
      // while VO still hasn't configured, issue a single zero-delta seek to re-kick D3D11/decoder.
      if (
        !attemptedAvNudge &&
        snap.has_video &&
        !snap.vo_configured &&
        !snap.seeking &&
        !snap.paused &&
        snap.time_pos != null &&
        firstTimeAfterLoad != null &&
        Math.abs(snap.time_pos - firstTimeAfterLoad) >= 1.2
      ) {
        attemptedAvNudge = true;
        seekRelative(0).catch(() => {});
        return;
      }

      // Hard fallback: if audio/clock has been running >2.5s post-load without error, reveal anyway
      if (
        snap.time_pos != null &&
        firstTimeAfterLoad != null &&
        Math.abs(snap.time_pos - firstTimeAfterLoad) >= 2.5 &&
        !snap.seeking
      ) {
        revealVideo();
        return;
      }

      evaluateVideoReady(timeAdvanced || isPausedStream);
    };

    const startReconcileLoop = () => {
      clearReconcileTimer();
      reconcileTimer = window.setInterval(() => {
        if (!mounted || hasRevealedVideo) {
          clearReconcileTimer();
          return;
        }
        syncPlaybackState(false);
      }, 200);
    };

    async function boot() {
      playingNextForPathRef.current = null;
      loadedFilePathRef.current = null;
      timeRef.current = playback.resumePosition ?? 0;
      durationRef.current = 0;
      lastSmtcSyncRef.current = { ts: 0, pos: -1, paused: false };
      setLoadedFilePath(null);
      setErrorMsg(null);
      setBuffering(true);
      setVideoReady(false);
      setSubDelayState(0);
      setChapters([]);
      setEofReached(false);
      setDismissedSkipKinds({});
      setUpNextCancelled(false);
      setUpNextCountdown(UP_NEXT_COUNTDOWN_SECS);
      setTimePos(playback.resumePosition ?? 0);
      setDuration(0);
      try {
        unlistenProp = await onMpvProperty(({ name, value }) => {
          if (!mounted) return;
          propEventSeq += 1;
          switch (name) {
            case "pause":
              isPausedStream = Boolean(value);
              setPaused(isPausedStream);
              break;
            case "vo-configured":
              isVoConfigured = Boolean(value);
              evaluateVideoReady(false);
              break;
            case "seeking":
              isSeekingStream = Boolean(value);
              if (isSeekingStream && !hasRevealedVideo) {
                firstTimeAfterLoad = null;
              }
              if (hasRevealedVideo) {
                setBuffering(isSeekingStream || isPausedForCache);
              } else {
                evaluateVideoReady(false);
              }
              break;
            case "core-idle":
              isCoreIdle = Boolean(value);
              if (isCoreIdle && !hasRevealedVideo) {
                firstTimeAfterLoad = null;
              }
              evaluateVideoReady(false);
              break;
            case "time-pos":
              if (typeof value === "number" && isFileLoaded) {
                setTimePos(value);
                if (!hasRevealedVideo && !isSeekingStream) {
                  if (firstTimeAfterLoad == null) {
                    firstTimeAfterLoad = value;
                  } else {
                    const delta = Math.abs(value - firstTimeAfterLoad);
                    if (delta >= 0.03 && !isCoreIdle) {
                      evaluateVideoReady(true);
                    } else if (delta >= 0.2) {
                      // Clock is clearly advancing even if a core-idle event was missed
                      syncPlaybackState(false);
                    }
                  }
                }
              }
              break;
            case "duration":
              if (typeof value === "number" && isFileLoaded) setDuration(value);
              break;
            case "volume":
              if (typeof value === "number") setVolumeState(value);
              break;
            case "mute":
              setMutedState(Boolean(value));
              break;
            case "speed":
              if (typeof value === "number") setSpeedState(value);
              break;
            case "paused-for-cache":
              isPausedForCache = Boolean(value);
              if (hasRevealedVideo) {
                setBuffering(isPausedForCache || isSeekingStream);
              } else {
                evaluateVideoReady(false);
              }
              break;
            case "eof-reached":
              if (isFileLoaded) setEofReached(Boolean(value));
              break;
            case "aid":
              setActiveAudioId(String(value ?? "no"));
              break;
            case "sid":
              setActiveSubId(String(value ?? "no"));
              break;
          }
        });

        unlistenLoaded = await onMpvFileLoaded(() => {
          if (!mounted || !loadDispatched) return;
          isFileLoaded = true;
          loadedAtMs = Date.now();
          loadedFilePathRef.current = playback.filePath;
          setLoadedFilePath(playback.filePath);
          firstTimeAfterLoad = null;
          attemptedAvNudge = false;
          setEofReached(false);
          refreshTracks();
          fetchChapterList()
            .then((list) => {
              if (mounted) setChapters(list);
            })
            .catch(() => {});
          // Atomically reconcile live mpv state and start self-healing readiness loop
          syncPlaybackState(false);
          startReconcileLoop();
          // Re-apply user's saved subtitle font size & vertical placement
          setSubtitleScale(loadSavedNumber(SUB_SCALE_KEY, 1.0, 0.5, 2.0)).catch(
            () => {}
          );
          setSubtitlePosition(loadSavedNumber(SUB_POS_KEY, 100, 0, 100)).catch(
            () => {}
          );
        });

        unlistenRestart = await onMpvPlaybackRestart(() => {
          if (!mounted || !isFileLoaded) return;
          propEventSeq += 1;
          isSeekingStream = false;
          isCoreIdle = false;
          if (hasRevealedVideo) {
            setBuffering(isPausedForCache);
          } else {
            syncPlaybackState(true);
          }
        });

        unlistenEndFile = await onMpvEndFile(({ reason, error }) => {
          if (!mounted || !loadDispatched) return;
          // MPV_END_FILE_REASON_ERROR = 4
          if (reason === 4 && !hasRevealedVideo) {
            clearReadyTimer();
            clearReconcileTimer();
            setBuffering(false);
            setErrorMsg(
              error
                ? `Could not open video: ${error}`
                : "Could not open or decode this video file."
            );
          }
        });

        loadDispatched = true;
        await loadVideoFile(
          playback.filePath,
          playback.resumePosition,
          playback.mediaId
        );
      } catch (err) {
        if (mounted) {
          setBuffering(false);
          setErrorMsg(
            err instanceof Error
              ? err.message
              : typeof err === "string"
              ? err
              : "Failed to initialize libmpv-2.dll."
          );
        }
      }
    }

    boot();
    scheduleHideControls();

    const saveInterval = window.setInterval(() => {
      if (
        loadedFilePathRef.current === playback.filePath &&
        hasRevealedVideo &&
        durationRef.current > 0 &&
        timeRef.current > 2
      ) {
        savePlaybackProgress(
          playback.filePath,
          timeRef.current,
          durationRef.current
        ).catch(() => {});
      }
    }, 5000);

    return () => {
      mounted = false;
      clearReadyTimer();
      clearReconcileTimer();
      window.clearInterval(saveInterval);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (unlistenProp) unlistenProp();
      if (unlistenLoaded) unlistenLoaded();
      if (unlistenRestart) unlistenRestart();
      if (unlistenEndFile) unlistenEndFile();
    };
  }, [
    playback.filePath,
    playback.mediaId,
    playback.resumePosition,
    refreshTracks,
    scheduleHideControls,
  ]);

  useEffect(() => {
    if (showSubSearch) return;
    const onKeyDown = (e: KeyboardEvent) => {
      scheduleHideControls();
      if (e.code === "Space" || e.key === "k") {
        e.preventDefault();
        togglePause(paused).catch(() => {});
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekRelative(10).catch(() => {});
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekRelative(-10).catch(() => {});
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setVolume(volume + 5).catch(() => {});
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setVolume(volume - 5).catch(() => {});
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setMute(!muted).catch(() => {});
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        handleToggleFullscreen();
      } else if (
        (e.key === "e" || e.key === "E") &&
        playback.seasons &&
        playback.seasons.length > 0
      ) {
        e.preventDefault();
        setOpenMenu((prev) => (prev === "episodes" ? null : "episodes"));
      } else if (e.shiftKey && (e.key === "N" || e.key === "n")) {
        if (playback.nextEpisode && onPlayNext) {
          e.preventDefault();
          handlePlayNext();
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (openMenu) {
          setOpenMenu(null);
        } else if (isFullscreen) {
          handleToggleFullscreen();
        } else {
          handleClose();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    paused,
    volume,
    muted,
    isFullscreen,
    openMenu,
    showSubSearch,
    handleClose,
    handlePlayNext,
    handleToggleFullscreen,
    onPlayNext,
    playback.nextEpisode,
    playback.seasons,
    scheduleHideControls,
  ]);

  // Stabilize duration to whole seconds so TheIntroDB receives accurate duration_ms once per file
  const stableDurationMs = duration > 0 ? Math.round(duration) * 1000 : null;

  // Fetch skip segments with priority: TheIntroDB v4 -> IntroDB -> embedded chapters
  useEffect(() => {
    let active = true;
    setRemoteSegments(null);

    if (!skipIntroEnabled && !autoplayNext) {
      return;
    }
    if (stableDurationMs == null) {
      return;
    }
    if (
      !playback.mediaId &&
      !playback.tmdbId &&
      !playback.imdbId &&
      !playback.title
    ) {
      return;
    }

    getSkipSegments({
      mediaId: playback.mediaId,
      tmdbId: playback.tmdbId,
      imdbId: playback.imdbId,
      isMovie: !playback.isTvEpisode,
      season: playback.season,
      episode: playback.episode,
      episodeTitle: playback.episodeTitle,
      title: playback.title,
      year: playback.year,
      durationMs: stableDurationMs,
    })
      .then((segs) => {
        if (active) setRemoteSegments(segs);
      })
      .catch(() => {
        if (active) setRemoteSegments(null);
      });

    return () => {
      active = false;
    };
  }, [
    autoplayNext,
    playback.episode,
    playback.episodeTitle,
    playback.filePath,
    playback.imdbId,
    playback.isTvEpisode,
    playback.mediaId,
    playback.season,
    playback.title,
    playback.tmdbId,
    playback.year,
    skipIntroEnabled,
    stableDurationMs,
  ]);

  // Analyze embedded MKV/MP4 chapters for Recap, Intro/OP, and Credits markers
  const chapterMarkers = useMemo(() => {
    const sorted = [...chapters]
      .filter((c) => typeof c.time === "number" && Number.isFinite(c.time))
      .sort((a, b) => a.time - b.time);

    let recap: SkipSegment | null = null;
    let intro: SkipSegment | null = null;
    let creditsStart: number | null = null;
    let hasCreditsChapter = false;

    for (let i = 0; i < sorted.length; i++) {
      const ch = sorted[i];
      const title = (ch.title ?? "").trim();
      const start = Math.max(0, ch.time);
      const end =
        i + 1 < sorted.length
          ? sorted[i + 1].time
          : duration > 0
          ? duration
          : start;
      const len = end - start;

      if (!recap && title && RECAP_CHAPTER_RE.test(title) && start < 600 && len >= 10 && len <= 240) {
        recap = { kind: "recap", label: "Skip Recap", start, end };
        continue;
      }

      if (
        !intro &&
        title &&
        INTRO_CHAPTER_RE.test(title) &&
        start < 900 &&
        (duration <= 0 || start < duration * 0.45) &&
        len >= 10 &&
        len <= 210
      ) {
        intro = { kind: "intro", label: "Skip Intro", start, end };
        continue;
      }

      if (
        title &&
        CREDITS_CHAPTER_RE.test(title) &&
        duration > 0 &&
        start >= duration * 0.65 &&
        start < duration - 5
      ) {
        creditsStart = start;
        hasCreditsChapter = true;
      }
    }

    // Fallback for TV/anime MKVs with unnamed chapters: classic 70-110s OP in first 5 minutes
    if (!intro && playback.isTvEpisode && sorted.length >= 3 && duration > 600) {
      for (let i = 0; i < sorted.length - 1; i++) {
        const ch = sorted[i];
        const title = (ch.title ?? "").trim();
        const start = Math.max(0, ch.time);
        const end = sorted[i + 1].time;
        const len = end - start;
        const isGeneric = !title || GENERIC_CHAPTER_RE.test(title);
        if (isGeneric && start <= 300 && len >= 70 && len <= 110) {
          intro = { kind: "intro", label: "Skip Intro", start, end };
          break;
        }
      }
    }

    // Fallback credits detection for TV episodes without named credits chapters
    if (creditsStart == null && playback.isTvEpisode && duration > 0) {
      if (sorted.length >= 3) {
        const lastCh = sorted[sorted.length - 1];
        const tailLen = duration - lastCh.time;
        if (tailLen >= 20 && tailLen <= 165) {
          creditsStart = lastCh.time;
          hasCreditsChapter = true;
        }
      }
      if (creditsStart == null) {
        creditsStart = duration > 180 ? duration - 45 : Math.max(0, duration - 15);
      }
    }

    return { sorted, recap, intro, creditsStart, hasCreditsChapter };
  }, [chapters, duration, playback.isTvEpisode]);

  const effectiveCreditsStart = useMemo<number | null>(() => {
    if (duration <= 0) return null;
    const firstCredits = remoteSegments?.credits.find(
      (c) => c.start_sec < duration - 3
    );
    if (firstCredits) {
      return firstCredits.start_sec;
    }
    if (remoteSegments?.no_outro) {
      return null;
    }
    return chapterMarkers.creditsStart;
  }, [chapterMarkers.creditsStart, duration, remoteSegments]);

  const activeSkipPrompt = useMemo<{
    dismissKey: string;
    kind: "recap" | "intro" | "preview" | "outro" | "post_credits";
    label: string;
    targetTime: number;
  } | null>(() => {
    if (!skipIntroEnabled || !isCurrentFileReady || errorMsg || duration <= 0) {
      return null;
    }

    const { recap: chapterRecap, intro: chapterIntro, sorted } = chapterMarkers;

    // 1. Recap (TheIntroDB -> IntroDB -> Embedded chapters)
    const remoteRecaps = remoteSegments?.recaps ?? [];
    if (remoteRecaps.length > 0) {
      for (let i = 0; i < remoteRecaps.length; i++) {
        const seg = remoteRecaps[i];
        const key = `recap:${i}`;
        const end = Math.min(duration - 1, seg.end_sec ?? duration - 1);
        if (
          !dismissedSkipKinds[key] &&
          seg.start_sec < duration - 2 &&
          timePos >= seg.start_sec &&
          timePos < end - 1.5
        ) {
          return {
            dismissKey: key,
            kind: "recap",
            label: "Skip Recap",
            targetTime: end,
          };
        }
      }
    } else if (
      !remoteSegments?.no_recap &&
      !dismissedSkipKinds["recap:chapter"] &&
      chapterRecap &&
      timePos >= chapterRecap.start &&
      timePos < chapterRecap.end - 1.5
    ) {
      return {
        dismissKey: "recap:chapter",
        kind: "recap",
        label: chapterRecap.label,
        targetTime: chapterRecap.end,
      };
    }

    // 2. Intro (TheIntroDB -> IntroDB -> Embedded chapters -> TV heuristic fallback)
    const remoteIntros = remoteSegments?.intros ?? [];
    if (remoteIntros.length > 0) {
      for (let i = 0; i < remoteIntros.length; i++) {
        const seg = remoteIntros[i];
        const key = `intro:${i}`;
        const end = Math.min(duration - 1, seg.end_sec ?? duration - 1);
        if (
          !dismissedSkipKinds[key] &&
          seg.start_sec < duration - 2 &&
          timePos >= seg.start_sec &&
          timePos < end - 1.5
        ) {
          return {
            dismissKey: key,
            kind: "intro",
            label: "Skip Intro",
            targetTime: end,
          };
        }
      }
    } else if (!remoteSegments?.no_intro) {
      if (
        !dismissedSkipKinds["intro:chapter"] &&
        chapterIntro &&
        timePos >= chapterIntro.start &&
        timePos < chapterIntro.end - 1.5
      ) {
        return {
          dismissKey: "intro:chapter",
          kind: "intro",
          label: chapterIntro.label,
          targetTime: chapterIntro.end,
        };
      }

      // Heuristic Skip Intro fallback for TV episodes without remote or chapter markers
      if (
        !chapterIntro &&
        playback.isTvEpisode &&
        !dismissedSkipKinds["intro:heuristic"] &&
        duration >= 900 &&
        timePos >= 15 &&
        timePos <= 210
      ) {
        const nextBoundary = sorted.find(
          (c) => c.time >= timePos + 30 && c.time <= timePos + 130
        );
        const targetTime = nextBoundary
          ? nextBoundary.time
          : Math.min(duration - 5, timePos + 85);
        return {
          dismissKey: "intro:heuristic",
          kind: "intro",
          label: "Skip Intro",
          targetTime,
        };
      }
    }

    // 3. Preview ("Next time on..." / preview clip from TheIntroDB)
    const remotePreviews = remoteSegments?.previews ?? [];
    for (let i = 0; i < remotePreviews.length; i++) {
      const seg = remotePreviews[i];
      const key = `preview:${i}`;
      const end = Math.min(duration - 1, seg.end_sec ?? duration - 1);
      if (
        !dismissedSkipKinds[key] &&
        seg.start_sec < duration - 2 &&
        timePos >= seg.start_sec &&
        timePos < end - 1.5
      ) {
        return {
          dismissKey: key,
          kind: "preview",
          label: "Skip Preview",
          targetTime: end,
        };
      }
    }

    // 4. Movie Credits -> Skip to Post-Credits or Skip Credits (TheIntroDB -> IntroDB -> Chapters)
    if (!playback.isTvEpisode) {
      const remoteCredits = remoteSegments?.credits ?? [];
      const dbPost = remoteSegments?.post_credits;

      if (remoteCredits.length > 0) {
        for (let i = 0; i < remoteCredits.length; i++) {
          const seg = remoteCredits[i];
          const segEnd = seg.end_sec != null ? Math.min(duration - 1, seg.end_sec) : duration - 1;
          if (seg.start_sec >= duration - 3) continue;

          // Case A: IntroDB explicitly supplied a post_credits start inside/after this credits block
          if (
            dbPost &&
            dbPost.start_sec < duration - 2 &&
            timePos >= seg.start_sec &&
            timePos < dbPost.start_sec - 2
          ) {
            const key = `post_credits:${i}`;
            if (dismissedSkipKinds[key]) return null;
            return {
              dismissKey: key,
              kind: "post_credits",
              label: "Skip to Post-Credits",
              targetTime: dbPost.start_sec,
            };
          }

          // Case B: TheIntroDB credits block ends well before EOF (post-credits / mid-credits scene follows)
          const hasSceneAfter =
            seg.end_sec != null &&
            seg.end_sec < duration - 5 &&
            (i + 1 < remoteCredits.length || duration - seg.end_sec >= 8);

          if (timePos >= seg.start_sec && timePos < segEnd - 1.5) {
            if (hasSceneAfter && seg.end_sec != null) {
              const key = `post_credits:${i}`;
              if (dismissedSkipKinds[key]) return null;
              return {
                dismissKey: key,
                kind: "post_credits",
                label: "Skip to Post-Credits",
                targetTime: seg.end_sec,
              };
            }
            const key = `outro:${i}`;
            if (!dismissedSkipKinds[key]) {
              return {
                dismissKey: key,
                kind: "outro",
                label: "Skip Credits",
                targetTime: segEnd,
              };
            }
          }
        }
      } else if (
        dbPost &&
        chapterMarkers.creditsStart != null &&
        dbPost.start_sec < duration - 2 &&
        timePos >= chapterMarkers.creditsStart &&
        timePos < dbPost.start_sec - 2
      ) {
        if (dismissedSkipKinds["post_credits:chapter"]) return null;
        return {
          dismissKey: "post_credits:chapter",
          kind: "post_credits",
          label: "Skip to Post-Credits",
          targetTime: dbPost.start_sec,
        };
      }
    }

    // 5. TV Finale / Last Episode Credits -> Skip Credits if there is content after the outro
    if (playback.isTvEpisode && !playback.nextEpisode) {
      const remoteCredits = remoteSegments?.credits ?? [];
      for (let i = 0; i < remoteCredits.length; i++) {
        const seg = remoteCredits[i];
        const key = `outro:${i}`;
        if (
          !dismissedSkipKinds[key] &&
          seg.end_sec != null &&
          seg.end_sec < duration - 5 &&
          timePos >= seg.start_sec &&
          timePos < seg.end_sec - 1.5
        ) {
          return {
            dismissKey: key,
            kind: "outro",
            label: "Skip Credits",
            targetTime: seg.end_sec,
          };
        }
      }
    }

    return null;
  }, [
    chapterMarkers,
    dismissedSkipKinds,
    duration,
    errorMsg,
    playback.isTvEpisode,
    playback.nextEpisode,
    remoteSegments,
    skipIntroEnabled,
    timePos,
    videoReady,
  ]);

  const inCreditsZone = Boolean(
    playback.nextEpisode &&
      onPlayNext &&
      isCurrentFileReady &&
      !errorMsg &&
      duration > 0 &&
      (eofReached ||
        (effectiveCreditsStart != null && timePos >= effectiveCreditsStart))
  );

  const showUpNextCard = inCreditsZone && !upNextCancelled;

  // Reset countdown whenever we leave the credits zone (e.g. user scrubbed back)
  useEffect(() => {
    if (!inCreditsZone) {
      setUpNextCountdown(UP_NEXT_COUNTDOWN_SECS);
    }
  }, [inCreditsZone]);

  // Countdown tick for Netflix-style Autoplay Next Episode
  useEffect(() => {
    if (!isCurrentFileReady || !showUpNextCard || !autoplayNext) return;
    if (paused && !eofReached) return;

    if (upNextCountdown <= 0) {
      handlePlayNext({ markWatched: true });
      return;
    }

    const timer = window.setTimeout(() => {
      setUpNextCountdown((c) => Math.max(0, c - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    autoplayNext,
    eofReached,
    handlePlayNext,
    isCurrentFileReady,
    paused,
    showUpNextCard,
    upNextCountdown,
  ]);

  const handleSkipPrompt = () => {
    if (!activeSkipPrompt) return;
    const { dismissKey, kind, targetTime } = activeSkipPrompt;
    setDismissedSkipKinds((prev) => ({ ...prev, [dismissKey]: true }));
    setTimePos(targetTime);
    seekAbsolute(targetTime).catch(() => {});
    const bannerByKind: Record<typeof kind, string> = {
      recap: "Skipped recap",
      intro: "Skipped intro",
      preview: "Skipped preview",
      outro: "Skipped credits",
      post_credits: "Skipped to post-credits",
    };
    flashBanner(bannerByKind[kind]);
  };

  const audioTracks = tracks.filter((t) => t.type === "audio");
  const subTracks = tracks.filter((t) => t.type === "sub");
  const displayedTime = isSeeking ? seekPreview : timePos;
  const progressPct =
    duration > 0 ? Math.min(100, (displayedTime / duration) * 100) : 0;

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col justify-between transition-colors duration-200 ${
        isCurrentFileReady && !errorMsg ? "bg-transparent" : "bg-vela-bg"
      } ${controlsVisible || showSubSearch ? "cursor-default" : "cursor-none"}`}
      onMouseMove={scheduleHideControls}
      onClick={() => {
        if (openMenu) {
          setOpenMenu(null);
        } else {
          togglePause(paused).catch(() => {});
        }
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        handleToggleFullscreen();
      }}
    >
      {/* Top floating bar (draggable in windowed mode + custom window controls) */}
      <div
        data-tauri-drag-region={!isFullscreen ? true : undefined}
        onClick={(e) => e.stopPropagation()}
        className={`flex items-center justify-between px-5 py-3.5 bg-black/75 backdrop-blur-xl border-b border-white/[0.06] transition-opacity duration-300 ${
          controlsVisible || errorMsg
            ? "opacity-100"
            : "opacity-0 pointer-events-none"
        }`}
      >
        <div
          data-tauri-drag-region={!isFullscreen ? true : undefined}
          className="flex items-center gap-3.5 min-w-0 flex-1"
        >
          <button
            onClick={handleClose}
            className="flex items-center justify-center w-8 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-white transition-colors shrink-0"
            title="Back to Library (Esc)"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h1 className="text-[14px] font-medium text-white truncate tracking-[-0.01em]">
              {playback.title}
            </h1>
            {playback.subtitle && (
              <p className="text-[12px] text-zinc-400 truncate">
                {playback.subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {playback.badges && playback.badges.length > 0 && (
            <div className="flex items-center gap-1.5">
              {playback.badges.map((badge) => (
                <span
                  key={badge}
                  className="px-2 py-0.5 text-[10px] font-mono font-medium tracking-wide rounded bg-white/[0.08] border border-white/[0.08] text-zinc-200"
                >
                  {badge}
                </span>
              ))}
            </div>
          )}

          {!isFullscreen && (
            <div className="flex items-center gap-0.5 pl-2 border-l border-white/[0.08]">
              <button
                type="button"
                onClick={() => getCurrentWindow().minimize().catch(() => {})}
                className="w-8 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.1] transition-colors"
                title="Minimize"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => getCurrentWindow().toggleMaximize().catch(() => {})}
                className="w-8 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.1] transition-colors"
                title="Maximize"
              >
                <Square className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => getCurrentWindow().close().catch(() => {})}
                className="w-8 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-red-500/85 transition-colors"
                title="Close Vela"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Center spinner, error, or subtitle banner */}
      <div className="flex-1 flex flex-col items-center justify-center pointer-events-none gap-4">
        {statusBanner && (
          <div className="px-3.5 py-1.5 rounded-full bg-zinc-950/85 backdrop-blur-xl border border-white/[0.12] text-[12px] font-medium text-zinc-100 shadow-2xl">
            {statusBanner}
          </div>
        )}

        {errorMsg ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className="pointer-events-auto max-w-md mx-6 p-6 rounded-2xl bg-vela-surface border border-white/[0.1] shadow-2xl text-center"
          >
            <AlertCircle className="w-8 h-8 text-red-400 mx-auto mb-3" />
            <h2 className="text-[15px] font-semibold text-white mb-1">
              Playback Engine Error
            </h2>
            <p className="text-[13px] text-zinc-400 mb-5 break-words">
              {errorMsg}
            </p>
            <button
              onClick={handleClose}
              className="px-4 py-2 rounded-lg bg-white text-zinc-950 font-medium text-[13px] hover:bg-zinc-200 transition-colors"
            >
              Return to Library
            </button>
          </div>
        ) : buffering ? (
          <div className="p-3.5 rounded-full bg-black/70 backdrop-blur-md border border-white/[0.1]">
            <Loader2 className="w-6 h-6 text-white animate-spin" />
          </div>
        ) : null}
      </div>

      {/* Netflix-style floating Skip Intro / Recap & Skip Credits / Up Next overlays */}
      {!errorMsg && !showSubSearch && (
        <div
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className={`fixed right-8 z-50 flex flex-col items-end gap-3 transition-all duration-300 ${
            controlsVisible ? "bottom-36" : "bottom-10"
          }`}
        >
          {activeSkipPrompt && !showUpNextCard && (
            <div className="flex items-center rounded-xl bg-zinc-950/90 backdrop-blur-2xl border border-white/20 shadow-2xl overflow-hidden">
              <button
                type="button"
                onClick={handleSkipPrompt}
                className="flex items-center gap-2.5 pl-4 pr-3.5 py-2.5 text-[13px] font-semibold tracking-[-0.01em] text-white hover:bg-white hover:text-zinc-950 transition-colors"
              >
                <SkipForward className="w-4 h-4" />
                <span>{activeSkipPrompt.label}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setDismissedSkipKinds((prev) => ({
                    ...prev,
                    [activeSkipPrompt.dismissKey]: true,
                  }))
                }
                className="px-2.5 py-2.5 border-l border-white/[0.12] text-zinc-400 hover:text-white hover:bg-white/[0.1] transition-colors"
                title="Dismiss"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {showUpNextCard && playback.nextEpisode && (
            <div className="w-[360px] rounded-2xl bg-zinc-950/92 backdrop-blur-2xl border border-white/[0.14] shadow-2xl overflow-hidden">
              <div className="flex gap-3.5 p-3.5">
                {(playback.nextEpisode.still_url ||
                  playback.nextEpisode.backdrop_url) && (
                  <div className="relative w-28 aspect-video rounded-lg overflow-hidden bg-vela-elevated border border-white/[0.08] shrink-0">
                    <img
                      src={
                        playback.nextEpisode.still_url ||
                        playback.nextEpisode.backdrop_url ||
                        ""
                      }
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
                <div className="min-w-0 flex-1 flex flex-col justify-center">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                    <span>
                      Up Next
                      {formatEpisodeCode(playback.nextEpisode)
                        ? ` · ${formatEpisodeCode(playback.nextEpisode)}`
                        : ""}
                    </span>
                    {autoplayNext && (
                      <span className="text-zinc-200 tabular-nums">
                        {paused && !eofReached
                          ? "Paused"
                          : `${upNextCountdown}s`}
                      </span>
                    )}
                  </div>
                  <p className="text-[13px] font-semibold text-white truncate mt-1">
                    {playback.nextEpisode.episode_title ||
                      playback.nextEpisode.title}
                  </p>
                  {playback.nextEpisode.episode_title && (
                    <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                      {playback.nextEpisode.title}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 px-3.5 pb-3.5">
                <button
                  type="button"
                  onClick={() => handlePlayNext({ markWatched: true })}
                  className="flex-1 flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-[12px] font-semibold transition-colors"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>
                    {eofReached
                      ? "Play Next Episode"
                      : chapterMarkers.hasCreditsChapter
                      ? "Skip Credits"
                      : "Next Episode"}
                    {autoplayNext && !(paused && !eofReached)
                      ? ` (${upNextCountdown})`
                      : ""}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setUpNextCancelled(true)}
                  className="px-3 py-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.08] text-[12px] font-medium text-zinc-200 transition-colors"
                >
                  {eofReached ? "Stay" : "Watch Credits"}
                </button>
              </div>

              {autoplayNext && (
                <div className="h-[2px] w-full bg-white/[0.08]">
                  <div
                    className="h-full bg-white transition-all duration-1000 ease-linear"
                    style={{
                      width: `${
                        ((UP_NEXT_COUNTDOWN_SECS - upNextCountdown) /
                          UP_NEXT_COUNTDOWN_SECS) *
                        100
                      }%`,
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Bottom sleek pill HUD */}
      <div
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className={`px-6 pb-6 pt-4 transition-opacity duration-300 ${
          controlsVisible ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
        <div className="max-w-4xl mx-auto rounded-2xl bg-zinc-950/82 backdrop-blur-2xl border border-white/[0.1] px-5 py-3.5 shadow-2xl">
          {/* Timeline scrubber */}
          <div className="flex items-center gap-3 mb-3">
            <span className="text-[11px] font-mono text-zinc-300 w-12 text-right tabular-nums">
              {formatTime(displayedTime)}
            </span>
            <div className="relative flex-1 flex items-center">
              <input
                type="range"
                min={0}
                max={duration || 100}
                step={0.5}
                value={displayedTime}
                onMouseDown={() => setIsSeeking(true)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setSeekPreview(val);
                  setTimePos(val);
                }}
                onMouseUp={(e) => {
                  const val = Number((e.target as HTMLInputElement).value);
                  setIsSeeking(false);
                  seekAbsolute(val).catch(() => {});
                }}
                style={{
                  background: `linear-gradient(to right, #ffffff ${progressPct}%, rgba(255,255,255,0.2) ${progressPct}%)`,
                }}
                className="vela-slider w-full h-[3px] rounded-full"
              />
            </div>
            <span className="text-[11px] font-mono text-zinc-500 w-12 tabular-nums">
              -{formatTime(Math.max(0, duration - displayedTime))}
            </span>
          </div>

          {/* Control buttons */}
          <div className="flex items-center justify-between gap-4">
            {/* Left: Volume */}
            <div className="flex items-center gap-2 w-48">
              <button
                onClick={() => setMute(!muted).catch(() => {})}
                className="p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors"
                title="Mute (M)"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-zinc-500" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolumeState(v);
                  if (muted && v > 0) setMute(false).catch(() => {});
                  setVolume(v).catch(() => {});
                }}
                style={{
                  background: `linear-gradient(to right, #ffffff ${
                    muted ? 0 : volume
                  }%, rgba(255,255,255,0.2) ${muted ? 0 : volume}%)`,
                }}
                className="vela-slider w-24 h-[3px] rounded-full"
              />
            </div>

            {/* Center: Transport */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => seekRelative(-10).catch(() => {})}
                className="p-2 rounded-full text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors"
                title="Back 10s (Left Arrow)"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                onClick={() => togglePause(paused).catch(() => {})}
                className="flex items-center justify-center w-10 h-10 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 transition-colors"
                title="Play / Pause (Space)"
              >
                {paused ? (
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                ) : (
                  <Pause className="w-4 h-4 fill-current" />
                )}
              </button>
              <button
                onClick={() => seekRelative(10).catch(() => {})}
                className="p-2 rounded-full text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors"
                title="Forward 10s (Right Arrow)"
              >
                <RotateCw className="w-4 h-4" />
              </button>
              {playback.nextEpisode && onPlayNext && (
                <button
                  onClick={() => handlePlayNext({ markWatched: inCreditsZone })}
                  className="p-2 rounded-full text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors"
                  title={`Next Episode (Shift+N): ${
                    formatEpisodeCode(playback.nextEpisode) ?? ""
                  } ${playback.nextEpisode.episode_title || playback.nextEpisode.title}`.trim()}
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Right: Episodes, Audio, Subtitles, Speed, Fullscreen */}
            <div className="relative flex items-center justify-end gap-1 w-48">
              {playback.seasons && playback.seasons.length > 0 && (
                <button
                  onClick={() =>
                    setOpenMenu(openMenu === "episodes" ? null : "episodes")
                  }
                  className={`p-2 rounded-lg transition-colors ${
                    openMenu === "episodes"
                      ? "bg-white/[0.14] text-white"
                      : "text-zinc-400 hover:text-white hover:bg-white/[0.08]"
                  }`}
                  title="Episodes (E)"
                >
                  <ListVideo className="w-4 h-4" />
                </button>
              )}

              <button
                onClick={async () => {
                  if (openMenu !== "audio") await refreshTracks();
                  setOpenMenu(openMenu === "audio" ? null : "audio");
                }}
                className={`p-2 rounded-lg transition-colors ${
                  openMenu === "audio"
                    ? "bg-white/[0.14] text-white"
                    : "text-zinc-400 hover:text-white hover:bg-white/[0.08]"
                }`}
                title="Audio Tracks"
              >
                <AudioLines className="w-4 h-4" />
              </button>

              <button
                onClick={async () => {
                  if (openMenu !== "sub") await refreshTracks();
                  setOpenMenu(openMenu === "sub" ? null : "sub");
                }}
                className={`p-2 rounded-lg transition-colors ${
                  openMenu === "sub"
                    ? "bg-white/[0.14] text-white"
                    : "text-zinc-400 hover:text-white hover:bg-white/[0.08]"
                }`}
                title="Subtitles & OpenSubtitles"
              >
                <Subtitles className="w-4 h-4" />
              </button>

              <button
                onClick={() =>
                  setOpenMenu(openMenu === "speed" ? null : "speed")
                }
                className={`px-2 py-1.5 rounded-lg text-[11px] font-mono flex items-center gap-1 transition-colors ${
                  openMenu === "speed"
                    ? "bg-white/[0.14] text-white"
                    : "text-zinc-400 hover:text-white hover:bg-white/[0.08]"
                }`}
                title="Playback Speed"
              >
                <Gauge className="w-3.5 h-3.5" />
                {speed !== 1 ? `${speed}x` : ""}
              </button>

              <button
                onClick={handleToggleFullscreen}
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors"
                title="Fullscreen (F)"
              >
                {isFullscreen ? (
                  <Minimize className="w-4 h-4" />
                ) : (
                  <Maximize className="w-4 h-4" />
                )}
              </button>

              {/* Episodes Popover */}
              {openMenu === "episodes" &&
                playback.seasons &&
                playback.seasons.length > 0 && (() => {
                  const activeSeason =
                    playback.seasons.find(
                      (s) => s.season_number === selectedSeasonNum
                    ) ?? playback.seasons[0];
                  const totalEpisodes = playback.seasons.reduce(
                    (acc, s) => acc + s.episodes.length,
                    0
                  );
                  return (
                    <div className="absolute bottom-14 right-0 w-[390px] max-w-[calc(100vw-3rem)] max-h-[60vh] rounded-2xl bg-vela-surface/98 backdrop-blur-2xl border border-white/[0.12] shadow-2xl flex flex-col overflow-hidden">
                      {/* Header */}
                      <div className="px-4 pt-3.5 pb-2.5 border-b border-white/[0.07] shrink-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[10px] font-medium uppercase tracking-widest text-zinc-500">
                              Episodes · {totalEpisodes}
                            </div>
                            <div className="text-[13px] font-semibold text-white truncate mt-0.5">
                              {playback.title}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setOpenMenu(null)}
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors shrink-0"
                            title="Close"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {playback.seasons.length > 1 && (
                          <div className="flex items-center gap-1.5 mt-2.5 overflow-x-auto pb-0.5">
                            {playback.seasons.map((s) => {
                              const active =
                                s.season_number === activeSeason.season_number;
                              return (
                                <button
                                  key={s.season_number}
                                  type="button"
                                  onClick={() =>
                                    setSelectedSeasonNum(s.season_number)
                                  }
                                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                                    active
                                      ? "bg-white text-zinc-950"
                                      : "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12] hover:text-white"
                                  }`}
                                >
                                  Season {s.season_number}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Episode Rows */}
                      <div className="overflow-y-auto p-2 space-y-1">
                        {activeSeason.episodes.map((ep) => {
                          const isCurrent =
                            ep.file_path === playback.filePath ||
                            (playback.mediaId != null &&
                              ep.id === playback.mediaId);
                          const pct =
                            ep.duration_secs > 0
                              ? Math.min(
                                  100,
                                  Math.round(
                                    (ep.position_secs / ep.duration_secs) * 100
                                  )
                                )
                              : 0;
                          const epLabel =
                            ep.episode != null
                              ? `E${String(ep.episode).padStart(2, "0")}`
                              : "EP";

                          return (
                            <button
                              key={ep.id}
                              ref={isCurrent ? activeEpisodeRowRef : undefined}
                              type="button"
                              onClick={() => handleSelectEpisode(ep)}
                              className={`w-full text-left flex items-center gap-3 p-2 rounded-xl transition-colors ${
                                isCurrent
                                  ? "bg-white/[0.12] border border-white/[0.14]"
                                  : "border border-transparent hover:bg-white/[0.06]"
                              }`}
                            >
                              {/* Thumbnail */}
                              <div className="relative w-24 aspect-video rounded-lg overflow-hidden bg-vela-elevated border border-white/[0.08] shrink-0 flex items-center justify-center">
                                {ep.still_url || ep.backdrop_url ? (
                                  <img
                                    src={ep.still_url || ep.backdrop_url || ""}
                                    alt=""
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <span className="text-[11px] font-mono text-zinc-400">
                                    {epLabel}
                                  </span>
                                )}

                                {isCurrent && (
                                  <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                                    <Play className="w-4 h-4 text-white fill-current" />
                                  </div>
                                )}

                                {!isCurrent && ep.watched && (
                                  <div className="absolute top-1 right-1 w-4 h-4 rounded-full bg-zinc-950/85 border border-white/20 flex items-center justify-center">
                                    <Check className="w-2.5 h-2.5 text-white" />
                                  </div>
                                )}

                                {!ep.watched && pct > 0 && (
                                  <div className="absolute bottom-0 inset-x-0 h-[3px] bg-white/20">
                                    <div
                                      className="h-full bg-white"
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                )}
                              </div>

                              {/* Episode Details */}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-mono text-zinc-400">
                                    {formatEpisodeCode(ep) ?? epLabel}
                                  </span>
                                  {isCurrent ? (
                                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-white text-zinc-950">
                                      Playing
                                    </span>
                                  ) : ep.watched ? (
                                    <span className="text-[10px] font-mono text-zinc-500">
                                      Watched
                                    </span>
                                  ) : ep.position_secs > 5 &&
                                    ep.duration_secs > 0 ? (
                                    <span className="text-[10px] font-mono text-zinc-400 tabular-nums">
                                      {formatTime(ep.position_secs)} /{" "}
                                      {formatTime(ep.duration_secs)}
                                    </span>
                                  ) : ep.duration_secs > 0 ? (
                                    <span className="text-[10px] font-mono text-zinc-500 tabular-nums">
                                      {formatTime(ep.duration_secs)}
                                    </span>
                                  ) : null}
                                </div>
                                <p
                                  className={`text-[12px] truncate mt-0.5 ${
                                    isCurrent
                                      ? "font-semibold text-white"
                                      : "font-medium text-zinc-200"
                                  }`}
                                >
                                  {ep.episode_title ||
                                    (ep.episode != null
                                      ? `Episode ${ep.episode}`
                                      : ep.file_name)}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

              {/* Audio Popover */}
              {openMenu === "audio" && (
                <div className="absolute bottom-14 right-0 w-64 rounded-xl bg-vela-surface/98 backdrop-blur-2xl border border-white/[0.1] p-1.5 shadow-2xl">
                  <div className="px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-widest text-zinc-500">
                    Audio Tracks
                  </div>
                  {audioTracks.length === 0 ? (
                    <div className="px-2.5 py-2 text-[12px] text-zinc-500">
                      No alternate audio tracks detected
                    </div>
                  ) : (
                    audioTracks.map((t) => {
                      const active = String(t.id) === activeAudioId;
                      return (
                        <button
                          key={t.id}
                          onClick={() => {
                            setAudioTrack(t.id).catch(() => {});
                            setActiveAudioId(String(t.id));
                            setOpenMenu(null);
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-lg text-[12px] flex items-center justify-between transition-colors ${
                            active
                              ? "bg-white/[0.12] text-white font-medium"
                              : "text-zinc-300 hover:bg-white/[0.06]"
                          }`}
                        >
                          <span className="truncate">
                            {t.title || t.lang?.toUpperCase() || `Track ${t.id}`}
                          </span>
                          {t.codec && (
                            <span className="text-[10px] font-mono text-zinc-500 uppercase ml-2">
                              {t.codec}
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              )}

              {/* Subtitles Popover */}
              {openMenu === "sub" && (
                <div className="absolute bottom-14 right-0 w-72 rounded-xl bg-vela-surface/98 backdrop-blur-2xl border border-white/[0.1] p-2 shadow-2xl space-y-2">
                  <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-widest text-zinc-500">
                    Subtitles
                  </div>

                  <div className="max-h-48 overflow-y-auto space-y-0.5">
                    <button
                      onClick={() => {
                        setSubtitleTrack("no").catch(() => {});
                        setActiveSubId("no");
                        setOpenMenu(null);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] transition-colors ${
                        activeSubId === "no"
                          ? "bg-white/[0.12] text-white font-medium"
                          : "text-zinc-300 hover:bg-white/[0.06]"
                      }`}
                    >
                      Off
                    </button>
                    {subTracks.map((t) => {
                      const active = String(t.id) === activeSubId;
                      return (
                        <button
                          key={t.id}
                          onClick={() => {
                            setSubtitleTrack(t.id).catch(() => {});
                            setActiveSubId(String(t.id));
                            setOpenMenu(null);
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] flex items-center justify-between transition-colors ${
                            active
                              ? "bg-white/[0.12] text-white font-medium"
                              : "text-zinc-300 hover:bg-white/[0.06]"
                          }`}
                        >
                          <span className="truncate">
                            {t.title ||
                              t.lang?.toUpperCase() ||
                              `Subtitle ${t.id}`}
                          </span>
                          {t.external && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.08] text-zinc-300 ml-2">
                              EXT
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Subtitle Timing, Size & Vertical Placement */}
                  <div className="px-2 pt-2.5 border-t border-white/[0.08] space-y-2.5 text-[11px] text-zinc-400">
                    <div className="flex items-center justify-between">
                      <span>Timing</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => adjustSubDelay(-0.5)}
                          className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.14] text-zinc-200 font-mono"
                        >
                          -0.5s
                        </button>
                        <span className="font-mono w-10 text-center text-white tabular-nums">
                          {subDelay >= 0 ? `+${subDelay}` : subDelay}s
                        </span>
                        <button
                          onClick={() => adjustSubDelay(0.5)}
                          className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.14] text-zinc-200 font-mono"
                        >
                          +0.5s
                        </button>
                      </div>
                    </div>

                    {/* Font Size Slider */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span>Font Size</span>
                        <span className="font-mono text-zinc-200 tabular-nums">
                          {Math.round(subScale * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={2.0}
                        step={0.05}
                        value={subScale}
                        onChange={(e) =>
                          handleSubScaleChange(Number(e.target.value))
                        }
                        style={{
                          background: `linear-gradient(to right, #ffffff ${
                            ((subScale - 0.5) / 1.5) * 100
                          }%, rgba(255,255,255,0.2) ${
                            ((subScale - 0.5) / 1.5) * 100
                          }%)`,
                        }}
                        className="vela-slider w-full h-[3px] rounded-full"
                      />
                    </div>

                    {/* Vertical Placement Slider */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span>Vertical Position</span>
                        <span className="font-mono text-zinc-200 tabular-nums">
                          {subPos === 100 ? "Bottom" : `${subPos}%`}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={subPos}
                        onChange={(e) =>
                          handleSubPosChange(Number(e.target.value))
                        }
                        style={{
                          background: `linear-gradient(to right, #ffffff ${subPos}%, rgba(255,255,255,0.2) ${subPos}%)`,
                        }}
                        className="vela-slider w-full h-[3px] rounded-full"
                      />
                    </div>

                    {(subDelay !== 0 || subScale !== 1.0 || subPos !== 100) && (
                      <button
                        onClick={handleResetSubtitleStyle}
                        className="w-full text-center py-1 rounded bg-white/[0.04] hover:bg-white/[0.09] text-[10px] font-medium text-zinc-400 hover:text-zinc-200 transition-colors"
                      >
                        Reset Subtitle Adjustments
                      </button>
                    )}
                  </div>

                  {/* Load Local & OpenSubtitles Actions */}
                  <div className="pt-2 border-t border-white/[0.08] space-y-1.5">
                    <button
                      onClick={handleLoadLocalSub}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[12px] font-medium text-zinc-200 transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
                      Load Local .srt / .ass...
                    </button>
                    <button
                      onClick={() => {
                        setOpenMenu(null);
                        setShowSubSearch(true);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white hover:bg-zinc-200 text-[12px] font-medium text-zinc-950 transition-colors"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      Search OpenSubtitles...
                    </button>
                  </div>
                </div>
              )}

              {/* Speed Popover */}
              {openMenu === "speed" && (
                <div className="absolute bottom-14 right-0 w-32 rounded-xl bg-vela-surface/98 backdrop-blur-2xl border border-white/[0.1] p-1.5 shadow-2xl">
                  <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-widest text-zinc-500">
                    Speed
                  </div>
                  {SPEEDS.map((s) => (
                    <button
                      key={s}
                      onClick={() => {
                        setSpeed(s).catch(() => {});
                        setSpeedState(s);
                        setOpenMenu(null);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] font-mono transition-colors ${
                        Math.abs(speed - s) < 0.01
                          ? "bg-white/[0.12] text-white font-medium"
                          : "text-zinc-300 hover:bg-white/[0.06]"
                      }`}
                    >
                      {s}x
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* OpenSubtitles Modal */}
      {showSubSearch && (
        <SubtitleSearchModal
          initialQuery={playback.title}
          tmdbId={playback.tmdbId}
          season={playback.season}
          episode={playback.episode}
          videoPath={playback.filePath}
          onApplied={async (savedPath, fileName, remaining) => {
            await addExternalSubtitle(savedPath);
            await refreshTracks();
            flashBanner(
              `Applied ${fileName}${
                remaining != null ? ` (${remaining} downloads left today)` : ""
              }`
            );
          }}
          onClose={() => setShowSubSearch(false)}
        />
      )}
    </div>
  );
};
