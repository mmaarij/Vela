import React, { useState } from "react";
import {
  ArrowLeft,
  Play,
  Star,
  Wand2,
  HardDrive,
  Globe,
  Server,
  Film,
} from "lucide-react";
import type { MediaItem } from "../types";
import { FixMatchModal } from "./FixMatchModal";
import { fixMovieMatch } from "../lib/api";

interface MovieDetailProps {
  movie: MediaItem;
  tmdbConfigured: boolean;
  onBack: () => void;
  onPlay: (movie: MediaItem) => void;
  onMetadataUpdated: () => Promise<void>;
  onOpenSettings: () => void;
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return "";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function formatRemaining(pos: number, dur: number): string {
  const left = Math.max(0, Math.round((dur - pos) / 60));
  if (left < 60) return `${left}m left`;
  const h = Math.floor(left / 60);
  const m = left % 60;
  return `${h}h ${m}m left`;
}

export const MovieDetail: React.FC<MovieDetailProps> = ({
  movie,
  tmdbConfigured,
  onBack,
  onPlay,
  onMetadataUpdated,
  onOpenSettings,
}) => {
  const [showFixMatch, setShowFixMatch] = useState(false);

  const badges = [
    movie.resolution,
    movie.hdr,
    movie.codec,
    movie.audio,
  ].filter(Boolean) as string[];

  const hasProgress =
    !movie.watched && movie.position_secs > 5 && movie.duration_secs > 0;
  const progressPct = hasProgress
    ? Math.min(100, Math.round((movie.position_secs / movie.duration_secs) * 100))
    : 0;

  return (
    <div className="space-y-6">
      <div className="relative rounded-2xl overflow-hidden border border-white/[0.08] bg-vela-surface">
        {movie.backdrop_url ? (
          <>
            <img
              src={movie.backdrop_url}
              alt={movie.title}
              className="absolute inset-0 w-full h-full object-cover opacity-25"
            />
            <div className="absolute inset-0 bg-vela-bg/70" />
          </>
        ) : null}

        <div className="relative p-7 md:p-9 space-y-6">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[12px] font-medium text-zinc-200 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back
          </button>

          <div className="flex flex-col md:flex-row gap-7 items-start">
            <div className="w-44 md:w-48 aspect-[2/3] rounded-xl overflow-hidden bg-vela-bg border border-white/[0.1] shadow-2xl shrink-0 flex items-center justify-center">
              {movie.poster_url ? (
                <img
                  src={movie.poster_url}
                  alt={movie.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Film className="w-10 h-10 text-zinc-700" />
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-4 pt-1">
              <div>
                <h1 className="text-3xl md:text-4xl font-semibold tracking-[-0.03em] text-white leading-tight">
                  {movie.title}
                </h1>
                <div className="flex flex-wrap items-center gap-2.5 mt-2 text-[13px] text-zinc-400">
                  {movie.year && <span className="font-mono">{movie.year}</span>}
                  {movie.rating && (
                    <span className="inline-flex items-center gap-1 text-amber-300 font-mono font-medium">
                      <Star className="w-3.5 h-3.5 fill-current" />
                      {movie.rating.toFixed(1)}
                    </span>
                  )}
                  {movie.genres && (
                    <span className="text-zinc-400">{movie.genres}</span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {badges.map((b) => (
                  <span
                    key={b}
                    className="px-2 py-0.5 rounded bg-white/[0.07] border border-white/[0.08] text-[11px] font-mono font-medium text-zinc-200"
                  >
                    {b}
                  </span>
                ))}
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] text-[11px] font-mono text-zinc-400 uppercase">
                  {movie.source_kind === "webdav" ? (
                    <Globe className="w-3 h-3" />
                  ) : movie.source_kind === "sftp" ? (
                    <Server className="w-3 h-3" />
                  ) : (
                    <HardDrive className="w-3 h-3" />
                  )}
                  {movie.source_kind}
                </span>
                {movie.file_size > 0 && (
                  <span className="text-[11px] font-mono text-zinc-500 ml-1">
                    {formatSize(movie.file_size)}
                  </span>
                )}
              </div>

              {movie.overview ? (
                <p className="text-[14px] text-zinc-300 leading-relaxed max-w-2xl">
                  {movie.overview}
                </p>
              ) : (
                <p className="text-[13px] text-zinc-500">
                  {tmdbConfigured
                    ? "No synopsis loaded yet — click Fix Match to fetch TMDB artwork and details."
                    : "Connect a free TMDB API key in Settings to automatically load posters, backdrops, ratings, and synopses."}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  onClick={() => onPlay(movie)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-medium text-[13px] transition-colors"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {hasProgress
                    ? `Resume · ${formatRemaining(
                        movie.position_secs,
                        movie.duration_secs
                      )}`
                    : "Play"}
                </button>

                <button
                  onClick={() => {
                    if (tmdbConfigured) {
                      setShowFixMatch(true);
                    } else {
                      onOpenSettings();
                    }
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-200 text-[13px] font-medium transition-colors"
                >
                  <Wand2 className="w-3.5 h-3.5 text-zinc-400" />
                  {tmdbConfigured ? "Fix Match" : "Setup TMDB"}
                </button>
              </div>

              {hasProgress && (
                <div className="w-56 h-[3px] rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full bg-white"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}

              <div className="text-[11px] font-mono text-zinc-600 truncate pt-1">
                {movie.file_name}
              </div>
            </div>
          </div>
        </div>
      </div>

      {showFixMatch && (
        <FixMatchModal
          initialQuery={movie.title}
          initialYear={movie.year}
          mediaType="movie"
          onSelect={async (tmdbId) => {
            await fixMovieMatch(movie.id, tmdbId);
            await onMetadataUpdated();
          }}
          onClose={() => setShowFixMatch(false)}
        />
      )}
    </div>
  );
};
