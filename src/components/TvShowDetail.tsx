import React, { useState } from "react";
import {
  ArrowLeft,
  Play,
  CheckCircle2,
  Star,
  Wand2,
  Tv,
} from "lucide-react";
import type { MediaItem, TvShowGroup } from "../types";
import { FixMatchModal } from "./FixMatchModal";
import { fixTvShowMatch } from "../lib/api";

interface TvShowDetailProps {
  show: TvShowGroup;
  tmdbConfigured: boolean;
  onBack: () => void;
  onPlayEpisode: (item: MediaItem) => void;
  onMetadataUpdated: () => Promise<void>;
  onOpenSettings: () => void;
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return "";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

export const TvShowDetail: React.FC<TvShowDetailProps> = ({
  show,
  tmdbConfigured,
  onBack,
  onPlayEpisode,
  onMetadataUpdated,
  onOpenSettings,
}) => {
  const [selectedSeason, setSelectedSeason] = useState(
    show.seasons[0]?.season_number ?? 1
  );
  const [showFixMatch, setShowFixMatch] = useState(false);

  const currentSeason =
    show.seasons.find((s) => s.season_number === selectedSeason) ??
    show.seasons[0];

  const nextEpisode =
    show.seasons
      .flatMap((s) => s.episodes)
      .find((ep) => !ep.watched) ?? show.seasons[0]?.episodes[0];

  return (
    <div className="space-y-6">
      <div className="relative rounded-2xl overflow-hidden border border-white/[0.08] bg-vela-surface">
        {show.backdrop_url && (
          <>
            <img
              src={show.backdrop_url}
              alt={show.title}
              className="absolute inset-0 w-full h-full object-cover opacity-25"
            />
            <div className="absolute inset-0 bg-vela-bg/70" />
          </>
        )}

        <div className="relative p-7 space-y-5">
          <div className="flex items-center justify-between">
            <button
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[12px] font-medium text-zinc-200 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>

            <button
              onClick={() => {
                if (tmdbConfigured) {
                  setShowFixMatch(true);
                } else {
                  onOpenSettings();
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[12px] font-medium text-zinc-200 transition-colors"
            >
              <Wand2 className="w-3.5 h-3.5 text-zinc-400" />
              {tmdbConfigured ? "Fix Match" : "Setup TMDB"}
            </button>
          </div>

          <div className="flex flex-col md:flex-row gap-6 items-start">
            <div className="w-36 md:w-40 aspect-[2/3] rounded-xl overflow-hidden bg-vela-bg border border-white/[0.1] shadow-2xl shrink-0 flex items-center justify-center">
              {show.poster_url ? (
                <img
                  src={show.poster_url}
                  alt={show.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Tv className="w-9 h-9 text-zinc-700" />
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-3">
              <h1 className="text-3xl font-semibold text-white tracking-[-0.03em] leading-tight">
                {show.title}
              </h1>
              <div className="flex flex-wrap items-center gap-2.5 text-[12px] text-zinc-400">
                <span>
                  {show.seasons.length}{" "}
                  {show.seasons.length === 1 ? "Season" : "Seasons"}
                </span>
                <span className="text-zinc-600">·</span>
                <span>
                  {show.episode_count}{" "}
                  {show.episode_count === 1 ? "Episode" : "Episodes"}
                </span>
                {show.year && (
                  <>
                    <span className="text-zinc-600">·</span>
                    <span className="font-mono">{show.year}</span>
                  </>
                )}
                {show.rating && (
                  <>
                    <span className="text-zinc-600">·</span>
                    <span className="inline-flex items-center gap-1 text-amber-300 font-mono font-medium">
                      <Star className="w-3 h-3 fill-current" />
                      {show.rating.toFixed(1)}
                    </span>
                  </>
                )}
                {show.genres && (
                  <>
                    <span className="text-zinc-600">·</span>
                    <span>{show.genres}</span>
                  </>
                )}
              </div>

              {show.overview && (
                <p className="text-[13px] text-zinc-300 leading-relaxed max-w-2xl line-clamp-4">
                  {show.overview}
                </p>
              )}

              {nextEpisode && (
                <div className="pt-1.5">
                  <button
                    onClick={() => onPlayEpisode(nextEpisode)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-medium text-[13px] transition-colors"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Play S{String(nextEpisode.season ?? 1).padStart(2, "0")}E
                    {String(nextEpisode.episode ?? 1).padStart(2, "0")}
                    {nextEpisode.episode_title
                      ? ` — ${nextEpisode.episode_title}`
                      : ""}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Season Pills */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {show.seasons.map((season) => {
          const active = season.season_number === currentSeason?.season_number;
          return (
            <button
              key={season.season_number}
              onClick={() => setSelectedSeason(season.season_number)}
              className={`px-3.5 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                active
                  ? "bg-white text-zinc-950"
                  : "bg-vela-surface text-zinc-400 hover:text-zinc-100 hover:bg-vela-elevated border border-white/[0.06]"
              }`}
            >
              Season {season.season_number}
            </button>
          );
        })}
      </div>

      {/* Episodes List */}
      <div className="space-y-2">
        {currentSeason?.episodes.map((ep) => {
          const progress =
            ep.duration_secs > 0 ? ep.position_secs / ep.duration_secs : 0;
          const badges = [ep.resolution, ep.hdr, ep.codec, ep.audio].filter(
            Boolean
          ) as string[];

          return (
            <button
              key={ep.id}
              onClick={() => onPlayEpisode(ep)}
              className="w-full group flex items-center gap-4 p-3 rounded-xl bg-vela-surface hover:bg-vela-elevated border border-white/[0.06] hover:border-white/[0.15] transition-colors text-left"
            >
              <div className="relative w-36 aspect-video rounded-lg overflow-hidden bg-vela-bg shrink-0 flex items-center justify-center border border-white/[0.06]">
                {ep.still_url ? (
                  <img
                    src={ep.still_url}
                    alt={ep.episode_title || ep.file_name}
                    className="w-full h-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <span className="text-[11px] font-mono font-medium text-zinc-600">
                    S{String(ep.season ?? 1).padStart(2, "0")}E
                    {String(ep.episode ?? 1).padStart(2, "0")}
                  </span>
                )}
                <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
                  <div className="w-8 h-8 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow-lg">
                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                  </div>
                </div>
                {progress > 0.02 && !ep.watched && (
                  <div className="absolute bottom-0 inset-x-0 h-[3px] bg-white/20">
                    <div
                      className="h-full bg-white"
                      style={{ width: `${Math.round(progress * 100)}%` }}
                    />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono text-zinc-400">
                    E{String(ep.episode ?? 1).padStart(2, "0")}
                  </span>
                  <span className="text-[13px] font-medium text-zinc-100 truncate">
                    {ep.episode_title || ep.file_name}
                  </span>
                  {ep.watched && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                </div>

                {ep.overview && (
                  <p className="text-[12px] text-zinc-400 line-clamp-2 leading-relaxed">
                    {ep.overview}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] font-mono text-zinc-500">
                  {ep.file_size > 0 && <span>{formatSize(ep.file_size)}</span>}
                  {badges.map((b) => (
                    <span
                      key={b}
                      className="px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-300"
                    >
                      {b}
                    </span>
                  ))}
                  {ep.source_kind !== "local" && (
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-zinc-300 uppercase">
                      {ep.source_kind}
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {showFixMatch && (
        <FixMatchModal
          initialQuery={show.title}
          initialYear={show.year}
          mediaType="tv"
          onSelect={async (tmdbId) => {
            await fixTvShowMatch(show.title, tmdbId);
            await onMetadataUpdated();
          }}
          onClose={() => setShowFixMatch(false)}
        />
      )}
    </div>
  );
};
