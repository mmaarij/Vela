import React, { useState } from "react";
import {
  KeyRound,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  RefreshCw,
  Loader2,
  Subtitles,
  Download,
  SlidersHorizontal,
  ChevronDown,
  ChevronRight,
  Wrench,
  Trash2,
} from "lucide-react";
import {
  saveOpenSubtitlesConfig,
  saveTmdbApiKey,
  syncMetadata,
  wipeLocalDatabase,
} from "../lib/api";
import type {
  OpenSubtitlesStatus,
  TmdbStatus,
  UpdateInfo,
  UpdateProgress,
} from "../types";

interface SettingsViewProps {
  tmdbStatus: TmdbStatus;
  openSubStatus: OpenSubtitlesStatus;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  updatingApp: boolean;
  updateProgress: UpdateProgress | null;
  updateError: string | null;
  onCheckUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  onStatusChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  tmdbStatus,
  openSubStatus,
  updateInfo,
  checkingUpdate,
  updatingApp,
  updateProgress,
  updateError,
  onCheckUpdates,
  onInstallUpdate,
  onStatusChanged,
  onNotify,
}) => {
  const tmdbConfigured = tmdbStatus.configured;
  const [apiKey, setApiKey] = useState("");
  const [savingTmdb, setSavingTmdb] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [tmdbFeedback, setTmdbFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const [osKey, setOsKey] = useState("");
  const [osUser, setOsUser] = useState(openSubStatus.username ?? "");
  const [osPass, setOsPass] = useState("");
  const [savingOs, setSavingOs] = useState(false);
  const [osFeedback, setOsFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const [autoplayNext, setAutoplayNext] = useState(() => {
    try {
      return window.localStorage.getItem("vela:autoplay-next") !== "false";
    } catch {
      return true;
    }
  });
  const [showSkipIntro, setShowSkipIntro] = useState(() => {
    try {
      return window.localStorage.getItem("vela:skip-intro") !== "false";
    } catch {
      return true;
    }
  });
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [wipingDb, setWipingDb] = useState(false);
  const [wipeError, setWipeError] = useState<string | null>(null);

  const toggleAutoplayNext = () => {
    const next = !autoplayNext;
    setAutoplayNext(next);
    try {
      window.localStorage.setItem("vela:autoplay-next", String(next));
    } catch {
      // ignore
    }
  };

  const toggleShowSkipIntro = () => {
    const next = !showSkipIntro;
    setShowSkipIntro(next);
    try {
      window.localStorage.setItem("vela:skip-intro", String(next));
    } catch {
      // ignore
    }
  };

  const handleWipeDatabase = async () => {
    setWipingDb(true);
    setWipeError(null);
    try {
      await wipeLocalDatabase();
      await onStatusChanged();
      setConfirmWipe(false);
      onNotify("Local database wiped.");
    } catch (err) {
      setWipeError(String(err));
    } finally {
      setWipingDb(false);
    }
  };

  const handleSaveTmdb = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTmdb(true);
    setTmdbFeedback(null);
    try {
      const ok = await saveTmdbApiKey(apiKey);
      setApiKey("");
      await onStatusChanged();
      if (ok) {
        setTmdbFeedback({
          ok: true,
          text: "TMDB API key verified and saved securely in Windows Credential Manager.",
        });
        onNotify("TMDB connected. Metadata sync is ready.");
      } else {
        setTmdbFeedback({ ok: true, text: "TMDB API key cleared." });
      }
    } catch (err) {
      setTmdbFeedback({ ok: false, text: String(err) });
    } finally {
      setSavingTmdb(false);
    }
  };

  const handleSync = async (force: boolean) => {
    setSyncing(true);
    setTmdbFeedback(null);
    try {
      const res = await syncMetadata(force);
      await onStatusChanged();
      const summary = `Matched ${res.matched_movies} movies, ${res.matched_shows} shows (${res.matched_episodes} episodes)${
        res.unmatched > 0 ? ` · ${res.unmatched} unmatched` : ""
      }`;
      setTmdbFeedback({ ok: true, text: summary });
      onNotify(summary);
    } catch (err) {
      setTmdbFeedback({ ok: false, text: String(err) });
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveOpenSub = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOs(true);
    setOsFeedback(null);
    try {
      const st = await saveOpenSubtitlesConfig({
        apiKey: osKey,
        username: osUser.trim() || undefined,
        password: osPass.trim() || undefined,
      });
      setOsKey("");
      setOsPass("");
      await onStatusChanged();
      setOsFeedback({
        ok: true,
        text: st.configured
          ? st.has_account
            ? `OpenSubtitles API key & account (${st.username}) verified and saved.`
            : "OpenSubtitles API key verified and saved."
          : "OpenSubtitles credentials cleared.",
      });
      onNotify("OpenSubtitles configuration updated.");
    } catch (err) {
      setOsFeedback({ ok: false, text: String(err) });
    } finally {
      setSavingOs(false);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-semibold text-white tracking-[-0.025em]">
          Settings
        </h1>
        <p className="text-[13px] text-zinc-400 mt-1">
          Manage software updates, playback behavior, and optional custom API
          keys.
        </p>
      </div>

      {/* App Updates Card */}
      <div className="rounded-2xl bg-vela-surface border border-white/[0.07] p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white/[0.06] text-zinc-200 flex items-center justify-center">
              <Download className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-[14px] font-semibold text-white">
                Software Updates
              </h2>
              <p className="text-[12px] text-zinc-500 mt-0.5 font-mono">
                Current version: v{updateInfo?.current_version ?? "1.0.0"}
                {updateInfo?.latest_version
                  ? ` · Latest: v${updateInfo.latest_version}`
                  : ""}
              </p>
            </div>
          </div>

          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
              updateInfo?.update_available
                ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                : updateError
                ? "bg-red-500/10 text-red-300 border-red-500/25"
                : "bg-white/[0.05] text-zinc-400 border-white/[0.08]"
            }`}
          >
            {checkingUpdate
              ? "Checking..."
              : updateError
              ? "Check failed"
              : updateInfo?.update_available && updateInfo.latest_version
              ? `v${updateInfo.latest_version} available`
              : updateInfo?.latest_version
              ? "Up to date"
              : "No releases yet"}
          </span>
        </div>

        {updateInfo?.update_available && updateInfo.release_notes && (
          <div className="p-3 rounded-lg bg-vela-bg border border-white/[0.06] text-[12px] text-zinc-300 whitespace-pre-line max-h-32 overflow-y-auto">
            {updateInfo.release_notes}
          </div>
        )}

        {updatingApp && updateProgress && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
              <span>
                {updateProgress.stage === "installing"
                  ? "Launching installer & relaunching Vela..."
                  : `Downloading update (${updateProgress.percent}%)`}
              </span>
              {updateProgress.total > 0 && (
                <span>
                  {(updateProgress.downloaded / (1024 * 1024)).toFixed(1)} /{" "}
                  {(updateProgress.total / (1024 * 1024)).toFixed(1)} MB
                </span>
              )}
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full bg-white transition-all duration-150"
                style={{ width: `${updateProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={onCheckUpdates}
            disabled={checkingUpdate || updatingApp}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-[12px] font-medium text-zinc-200 border border-white/[0.06] transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${checkingUpdate ? "animate-spin" : ""}`}
            />
            {checkingUpdate ? "Checking..." : "Check for Updates"}
          </button>

          {updateInfo?.update_available && updateInfo.download_url ? (
            <button
              onClick={onInstallUpdate}
              disabled={updatingApp}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 disabled:opacity-40 text-zinc-950 text-[12px] font-medium transition-colors"
            >
              {updatingApp ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {updatingApp ? "Updating..." : "Update & Relaunch"}
            </button>
          ) : updateInfo?.update_available && updateInfo.release_url ? (
            <a
              href={updateInfo.release_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-[12px] font-medium transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Open Release Page
            </a>
          ) : null}
        </div>

        {updateError && (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-[12px] text-red-200">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{updateError}</span>
          </div>
        )}
      </div>

      {/* Playback Preferences Card */}
      <div className="rounded-2xl bg-vela-surface border border-white/[0.07] p-5 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-white/[0.06] text-zinc-200 flex items-center justify-center">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-[14px] font-semibold text-white">Playback</h2>
            <p className="text-[12px] text-zinc-500 mt-0.5">
              Smart skip buttons and episode continuity
            </p>
          </div>
        </div>

        <div className="space-y-3 pt-1">
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <div className="text-[13px] font-medium text-zinc-100">
                Autoplay Next Episode
              </div>
              <div className="text-[12px] text-zinc-500">
                Show the Up Next countdown during credits and automatically play
                the next episode
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoplayNext}
              onClick={toggleAutoplayNext}
              className={`w-10 h-5 rounded-full transition-colors relative shrink-0 ${
                autoplayNext ? "bg-white" : "bg-white/[0.14]"
              }`}
            >
              <span
                className={`block w-4 h-4 rounded-full transition-transform absolute top-0.5 ${
                  autoplayNext
                    ? "translate-x-5 bg-zinc-950"
                    : "translate-x-0.5 bg-zinc-300"
                }`}
              />
            </button>
          </label>

          <label className="flex items-center justify-between gap-4 cursor-pointer pt-3 border-t border-white/[0.06]">
            <div>
              <div className="text-[13px] font-medium text-zinc-100">
                Skip Intro, Recap & Credits Buttons
              </div>
              <div className="text-[12px] text-zinc-500">
                Use community-timed TheIntroDB and IntroDB timestamps for TV and
                movies (including Skip to Post-Credits and Skip Preview),
                falling back to embedded chapters
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showSkipIntro}
              onClick={toggleShowSkipIntro}
              className={`w-10 h-5 rounded-full transition-colors relative shrink-0 ${
                showSkipIntro ? "bg-white" : "bg-white/[0.14]"
              }`}
            >
              <span
                className={`block w-4 h-4 rounded-full transition-transform absolute top-0.5 ${
                  showSkipIntro
                    ? "translate-x-5 bg-zinc-950"
                    : "translate-x-0.5 bg-zinc-300"
                }`}
              />
            </button>
          </label>
        </div>
      </div>

      {/* Advanced Settings (TMDB custom key & OpenSubtitles) */}
      <div className="rounded-2xl bg-vela-surface border border-white/[0.07] overflow-hidden">
        <button
          type="button"
          onClick={() => setAdvancedOpen((prev) => !prev)}
          className="w-full flex items-center justify-between gap-4 p-5 text-left hover:bg-white/[0.02] transition-colors"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white/[0.06] text-zinc-200 flex items-center justify-center shrink-0">
              <Wrench className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-[14px] font-semibold text-white">
                Advanced Settings
              </h2>
              <p className="text-[12px] text-zinc-500 mt-0.5">
                Custom TMDB metadata key, metadata refresh, and OpenSubtitles
                API setup
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-zinc-400 shrink-0">
            <span className="text-[11px] font-medium">
              {advancedOpen ? "Hide" : "Show"}
            </span>
            {advancedOpen ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
          </div>
        </button>

        {advancedOpen && (
          <div className="px-5 pb-5 pt-2 border-t border-white/[0.06] space-y-5">
            {/* TMDB Metadata Card */}
            <div className="rounded-xl bg-vela-bg/60 border border-white/[0.06] p-4 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-white/[0.06] text-zinc-200 flex items-center justify-center">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-[13px] font-semibold text-white">
                      TMDB Metadata
                    </h3>
                    <p className="text-[12px] text-zinc-500 mt-0.5">
                      Posters, backdrops, ratings, genres, and episode stills
                    </p>
                  </div>
                </div>

                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                    tmdbConfigured
                      ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                      : "bg-white/[0.05] text-zinc-400 border-white/[0.08]"
                  }`}
                >
                  {tmdbStatus.configured
                    ? tmdbStatus.using_builtin
                      ? "Built-in · Active"
                      : "Custom Key"
                    : "Not configured"}
                </span>
              </div>

              <form onSubmit={handleSaveTmdb} className="space-y-2.5">
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1.5">
                    Custom TMDB API Key (v3) or Read Access Token (v4)
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <KeyRound className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        placeholder={
                          tmdbStatus.configured
                            ? tmdbStatus.using_builtin
                              ? "Built-in key active (optional override)"
                              : "Custom key saved securely (paste to replace)"
                            : "Paste your free TMDB API key or Bearer token"
                        }
                        className="w-full pl-9 pr-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={savingTmdb || !apiKey.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 disabled:opacity-40 text-zinc-950 text-[12px] font-medium transition-colors"
                    >
                      {savingTmdb && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      Verify & Save
                    </button>
                  </div>
                  <p className="text-[11px] text-zinc-500 mt-1.5">
                    Stored in Windows Credential Manager. Free key at{" "}
                    <span className="text-zinc-300">
                      themoviedb.org/settings/api
                    </span>
                    .
                  </p>
                </div>
              </form>

              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.06]">
                <button
                  onClick={() => handleSync(false)}
                  disabled={!tmdbConfigured || syncing}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-40 text-[12px] font-medium text-white transition-colors"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
                  />
                  {syncing ? "Fetching..." : "Fetch Missing Metadata"}
                </button>

                <button
                  onClick={() => handleSync(true)}
                  disabled={!tmdbConfigured || syncing}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-40 text-[12px] font-medium text-zinc-300 border border-white/[0.06] transition-colors"
                >
                  Refresh All Posters & Episodes
                </button>
              </div>

              {tmdbFeedback && (
                <div
                  className={`flex items-start gap-2 p-3 rounded-lg text-[12px] ${
                    tmdbFeedback.ok
                      ? "bg-emerald-500/10 border border-emerald-500/25 text-emerald-200"
                      : "bg-red-500/10 border border-red-500/25 text-red-200"
                  }`}
                >
                  {tmdbFeedback.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  )}
                  <span>{tmdbFeedback.text}</span>
                </div>
              )}
            </div>

            {/* OpenSubtitles Card */}
            <div className="rounded-xl bg-vela-bg/60 border border-white/[0.06] p-4 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-white/[0.06] text-zinc-200 flex items-center justify-center">
                    <Subtitles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-[13px] font-semibold text-white">
                      OpenSubtitles.com
                    </h3>
                    <p className="text-[12px] text-zinc-500 mt-0.5">
                      Add your own free API key to search and download .srt
                      subtitles inside the player
                    </p>
                  </div>
                </div>

                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                    openSubStatus.configured
                      ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                      : "bg-white/[0.05] text-zinc-400 border-white/[0.08]"
                  }`}
                >
                  {openSubStatus.configured
                    ? openSubStatus.has_account
                      ? `Connected (${openSubStatus.username})`
                      : "Connected"
                    : "Optional"}
                </span>
              </div>

              <form onSubmit={handleSaveOpenSub} className="space-y-3">
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1.5">
                    OpenSubtitles REST API Key
                  </label>
                  <div className="relative">
                    <KeyRound className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      value={osKey}
                      onChange={(e) => setOsKey(e.target.value)}
                      placeholder={
                        openSubStatus.configured
                          ? "Key saved securely (paste a new key to update)"
                          : "Paste your OpenSubtitles.com API key"
                      }
                      className="w-full pl-9 pr-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1">
                      Account Username (optional)
                    </label>
                    <input
                      type="text"
                      value={osUser}
                      onChange={(e) => setOsUser(e.target.value)}
                      placeholder="For higher daily quota"
                      className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1">
                      Account Password (optional)
                    </label>
                    <input
                      type="password"
                      value={osPass}
                      onChange={(e) => setOsPass(e.target.value)}
                      placeholder="Optional"
                      className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <p className="text-[11px] text-zinc-500">
                    Free consumer key at{" "}
                    <span className="text-zinc-300">
                      opensubtitles.com/consumers
                    </span>
                  </p>
                  <button
                    type="submit"
                    disabled={savingOs || !osKey.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 disabled:opacity-40 text-zinc-950 text-[12px] font-medium transition-colors"
                  >
                    {savingOs && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    Verify & Save
                  </button>
                </div>
              </form>

              {osFeedback && (
                <div
                  className={`flex items-start gap-2 p-3 rounded-lg text-[12px] ${
                    osFeedback.ok
                      ? "bg-emerald-500/10 border border-emerald-500/25 text-emerald-200"
                      : "bg-red-500/10 border border-red-500/25 text-red-200"
                  }`}
                >
                  {osFeedback.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  )}
                  <span>{osFeedback.text}</span>
                </div>
              )}
            </div>

            {/* Wipe Local Database Card */}
            <div className="rounded-xl bg-vela-bg/60 border border-red-500/20 p-4 space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-red-500/10 text-red-400 flex items-center justify-center shrink-0">
                    <Trash2 className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-[13px] font-semibold text-white">
                      Wipe Local Database
                    </h3>
                    <p className="text-[12px] text-zinc-500 mt-0.5">
                      Deletes all indexed movies, TV shows, watch history,
                      saved sources, and cached subtitles. Your actual media
                      files are never touched.
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {!confirmWipe ? (
                  <button
                    type="button"
                    onClick={() => {
                      setWipeError(null);
                      setConfirmWipe(true);
                    }}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-red-500/12 hover:bg-red-500/20 border border-red-500/25 text-red-300 text-[12px] font-medium transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Wipe Local Database
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={wipingDb}
                      onClick={handleWipeDatabase}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-red-500 hover:bg-red-600 disabled:opacity-40 text-white text-[12px] font-semibold transition-colors"
                    >
                      {wipingDb ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      {wipingDb ? "Wiping..." : "Confirm Wipe"}
                    </button>
                    <button
                      type="button"
                      disabled={wipingDb}
                      onClick={() => setConfirmWipe(false)}
                      className="px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 text-[12px] font-medium transition-colors"
                    >
                      Cancel
                    </button>
                  </>
                )}
              </div>

              {wipeError && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-[12px] text-red-200">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{wipeError}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Attribution */}
      <p className="text-[11px] text-zinc-600 leading-relaxed pt-1">
        Movie & TV metadata and artwork are provided by{" "}
        <span className="text-zinc-400">TMDB</span>. Vela uses the TMDB API but
        is not endorsed or certified by TMDB. Subtitle search powered by{" "}
        <span className="text-zinc-400">OpenSubtitles.com</span>.
      </p>
    </div>
  );
};
