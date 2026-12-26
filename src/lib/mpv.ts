import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { MpvChapter, MpvTrack } from "../types";

export interface MpvPropertyEvent {
  name: string;
  value: unknown;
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
