import React, { useEffect, useRef, useState, useCallback } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeft,
  Play,
  Pause,
  RotateCcw,
  RotateCw,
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
import type { ActivePlayback, MpvTrack } from "../types";
import {
  addExternalSubtitle,
  fetchTrackList,
  loadVideoFile,
  onMpvFileLoaded,
  onMpvProperty,
  seekAbsolute,
  seekRelative,
  setAudioTrack,
  setMute,
  setSpeed,
  setSubtitleDelay,
  setSubtitleTrack,
  setVolume,
  stopVideo,
  togglePause,
} from "../lib/mpv";
import { pickSubtitleFile, savePlaybackProgress } from "../lib/api";
import { SubtitleSearchModal } from "./SubtitleSearchModal";

interface PlayerOverlayProps {
  playback: ActivePlayback;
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

export const PlayerOverlay: React.FC<PlayerOverlayProps> = ({
  playback,
  onClose,
}) => {
  const [paused, setPaused] = useState(false);
  const [timePos, setTimePos] = useState(playback.resumePosition ?? 0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(100);
  const [muted, setMutedState] = useState(false);
  const [speed, setSpeedState] = useState(1);
  const [subDelay, setSubDelayState] = useState(0);
  const [buffering, setBuffering] = useState(true);
  const [videoReady, setVideoReady] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [tracks, setTracks] = useState<MpvTrack[]>([]);
  const [activeAudioId, setActiveAudioId] = useState<string>("1");
  const [activeSubId, setActiveSubId] = useState<string>("no");
  const [openMenu, setOpenMenu] = useState<"audio" | "sub" | "speed" | null>(
    null
  );
  const [showSubSearch, setShowSubSearch] = useState(false);
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekPreview, setSeekPreview] = useState(0);

  const hideTimerRef = useRef<number | null>(null);
  const timeRef = useRef(0);
  const durationRef = useRef(0);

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
    setVideoReady(false);
    document.documentElement.classList.remove("vela-playing");
    try {
      if (durationRef.current > 0) {
        await savePlaybackProgress(
          playback.filePath,
          timeRef.current,
          durationRef.current
        );
      }
      const win = getCurrentWindow();
      if (await win.isFullscreen()) {
        await win.setFullscreen(false);
      }
      await stopVideo();
    } catch {
      // ignore teardown errors
    } finally {
      onClose();
    }
  }, [onClose, playback.filePath]);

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

  useEffect(() => {
    if (videoReady && !errorMsg) {
      document.documentElement.classList.add("vela-playing");
    } else {
      document.documentElement.classList.remove("vela-playing");
    }
    return () => {
      document.documentElement.classList.remove("vela-playing");
    };
  }, [videoReady, errorMsg]);

  useEffect(() => {
    let mounted = true;
    let unlistenProp: (() => void) | null = null;
    let unlistenLoaded: (() => void) | null = null;

    async function boot() {
      setErrorMsg(null);
      setBuffering(true);
      setVideoReady(false);
      setSubDelayState(0);
      try {
        unlistenProp = await onMpvProperty(({ name, value }) => {
          if (!mounted) return;
          switch (name) {
            case "pause":
              setPaused(Boolean(value));
              break;
            case "vo-configured":
              if (Boolean(value)) setVideoReady(true);
              break;
            case "time-pos":
              if (typeof value === "number") {
                setTimePos(value);
                setBuffering(false);
                if (value > 0) setVideoReady(true);
              }
              break;
            case "duration":
              if (typeof value === "number") setDuration(value);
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
              setBuffering(Boolean(value));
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
          if (!mounted) return;
          setBuffering(false);
          refreshTracks();
        });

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
      if (durationRef.current > 0 && timeRef.current > 2) {
        savePlaybackProgress(
          playback.filePath,
          timeRef.current,
          durationRef.current
        ).catch(() => {});
      }
    }, 5000);

    return () => {
      mounted = false;
      window.clearInterval(saveInterval);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (unlistenProp) unlistenProp();
      if (unlistenLoaded) unlistenLoaded();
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
    handleToggleFullscreen,
    scheduleHideControls,
  ]);

  const audioTracks = tracks.filter((t) => t.type === "audio");
  const subTracks = tracks.filter((t) => t.type === "sub");
  const displayedTime = isSeeking ? seekPreview : timePos;
  const progressPct =
    duration > 0 ? Math.min(100, (displayedTime / duration) * 100) : 0;

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col justify-between transition-colors duration-200 ${
        videoReady && !errorMsg ? "bg-transparent" : "bg-vela-bg"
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

      {/* Bottom sleek pill HUD */}
      <div
        onClick={(e) => e.stopPropagation()}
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
            <div className="flex items-center gap-2 w-40">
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
            </div>

            {/* Right: Audio, Subtitles, Speed, Fullscreen */}
            <div className="relative flex items-center justify-end gap-1 w-40">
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

                  {/* Timing Delay */}
                  <div className="flex items-center justify-between px-2 pt-2 border-t border-white/[0.08] text-[11px] text-zinc-400">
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
