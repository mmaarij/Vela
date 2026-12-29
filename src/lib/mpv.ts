import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { MpvChapter, MpvTrack } from "../types";

export interface MpvPropertyEvent {
  name: string;
  value: unknown;
}

export interface MpvEndFileEvent {
  reason: number;
  error: string | null;
}

export interface MpvPlaybackState {
  vo_configured: boolean;
  seeking: boolean;
  core_idle: boolean;
  paused_for_cache: boolean;
  paused: boolean;
  eof_reached: boolean;
  has_video: boolean;
  time_pos: number | null;
  duration: number | null;
}

export async function loadVideoFile(
  filePath: string,
  resumeSecs?: number,
  mediaId?: number
): Promise<void> {
  await invoke<void>("mpv_load_file", {
    path: filePath,
    mediaId: mediaId ?? null,
    resumeSecs: resumeSecs && resumeSecs > 5 ? resumeSecs : null,
  });
}

export async function stopVideo(): Promise<void> {
  try {
    await invoke<void>("mpv_stop");
  } catch {
    // ignore
  }
}

export async function togglePause(currentPaused: boolean): Promise<void> {
  await invoke<void>("mpv_set_property", {
    name: "pause",
    value: currentPaused ? "no" : "yes",
  });
}

export async function seekAbsolute(seconds: number): Promise<void> {
  await invoke<void>("mpv_command", {
    args: ["seek", String(Math.max(0, seconds)), "absolute"],
  });
}

export async function seekRelative(deltaSeconds: number): Promise<void> {
  await invoke<void>("mpv_command", {
    args: ["seek", String(deltaSeconds), "relative"],
  });
}

export async function setVolume(volume: number): Promise<void> {
  await invoke<void>("mpv_set_property", {
    name: "volume",
    value: String(Math.max(0, Math.min(130, Math.round(volume)))),
  });
}

export async function setMute(muted: boolean): Promise<void> {
  await invoke<void>("mpv_set_property", {
    name: "mute",
    value: muted ? "yes" : "no",
  });
}

export async function setSpeed(speed: number): Promise<void> {
  await invoke<void>("mpv_set_property", {
    name: "speed",
    value: String(speed),
  });
}

export async function setAudioTrack(id: number): Promise<void> {
  await invoke<void>("mpv_set_property", {
    name: "aid",
    value: String(id),
  });
}

export async function setSubtitleTrack(id: number | "no"): Promise<void> {
  await invoke<void>("mpv_set_property", {
    name: "sid",
    value: String(id),
  });
}

export async function addExternalSubtitle(path: string): Promise<void> {
  await invoke<void>("mpv_add_subtitle", { path });
}

export async function setSubtitleDelay(seconds: number): Promise<void> {
  await invoke<void>("mpv_set_property", {
    name: "sub-delay",
    value: String(seconds),
  });
}

export async function setSubtitleScale(scale: number): Promise<void> {
  const clamped = Math.max(0.5, Math.min(2.0, scale));
  await invoke<void>("mpv_set_property", {
    name: "sub-scale",
    value: clamped.toFixed(2),
  });
}

export async function setSubtitlePosition(pos: number): Promise<void> {
  const clamped = Math.max(0, Math.min(100, Math.round(pos)));
  await invoke<void>("mpv_set_property", {
    name: "sub-pos",
    value: String(clamped),
  });
}

export async function fetchTrackList(): Promise<MpvTrack[]> {
  try {
    const raw = await invoke<unknown>("mpv_get_tracks");
    return Array.isArray(raw) ? (raw as MpvTrack[]) : [];
  } catch {
    return [];
  }
}

export async function fetchChapterList(): Promise<MpvChapter[]> {
  try {
    const raw = await invoke<unknown>("mpv_get_chapters");
    return Array.isArray(raw) ? (raw as MpvChapter[]) : [];
  } catch {
    return [];
  }
}

export async function getMpvProperty(name: string): Promise<string | null> {
  try {
    return await invoke<string | null>("mpv_get_property", { name });
  } catch {
    return null;
  }
}

export async function getMpvPlaybackState(): Promise<MpvPlaybackState | null> {
  try {
    return await invoke<MpvPlaybackState>("mpv_get_playback_state");
  } catch {
    return null;
  }
}

export async function onMpvProperty(
  handler: (event: MpvPropertyEvent) => void
): Promise<UnlistenFn> {
  return listen<MpvPropertyEvent>("vela://mpv-property", (e) =>
    handler(e.payload)
  );
}

export async function onMpvFileLoaded(
  handler: () => void
): Promise<UnlistenFn> {
  return listen("vela://mpv-file-loaded", () => handler());
}

export async function onMpvPlaybackRestart(
  handler: () => void
): Promise<UnlistenFn> {
  return listen("vela://mpv-playback-restart", () => handler());
}

export async function onMpvEndFile(
  handler: (event: MpvEndFileEvent) => void
): Promise<UnlistenFn> {
  return listen<MpvEndFileEvent>("vela://mpv-end-file", (e) =>
    handler(e.payload)
  );
}

export interface MediaControlEventPayload {
  action: "next" | "previous" | "stop" | string;
  value?: number | null;
}

export async function updateSmtcMetadata(params: {
  title: string;
  artist?: string | null;
  album?: string | null;
  coverUrl?: string | null;
  durationSecs?: number | null;
}): Promise<void> {
  try {
    await invoke<void>("smtc_update_metadata", {
      title: params.title,
      artist: params.artist ?? null,
      album: params.album ?? null,
      coverUrl: params.coverUrl ?? null,
      durationSecs:
        params.durationSecs && Number.isFinite(params.durationSecs) && params.durationSecs > 0
          ? params.durationSecs
          : null,
    });
  } catch {
    // ignore SMTC errors on unsupported environments
  }
}

export async function updateSmtcPlayback(
  paused: boolean,
  positionSecs?: number | null
): Promise<void> {
  try {
    await invoke<void>("smtc_update_playback", {
      paused,
      positionSecs:
        positionSecs != null && Number.isFinite(positionSecs) && positionSecs >= 0
          ? positionSecs
          : null,
    });
  } catch {
    // ignore
  }
}

export async function clearSmtc(): Promise<void> {
  try {
    await invoke<void>("smtc_clear");
  } catch {
    // ignore
  }
}

export async function onMediaControlEvent(
  handler: (event: MediaControlEventPayload) => void
): Promise<UnlistenFn> {
  return listen<MediaControlEventPayload>("vela://media-control", (e) =>
    handler(e.payload)
  );
}
