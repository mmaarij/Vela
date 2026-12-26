import React from "react";
import { Play, Tv, Film } from "lucide-react";

interface MediaCardProps {
  title: string;
  subtitle?: string;
  posterUrl?: string | null;
  badges?: string[];
  progress?: number;
  variant?: "poster" | "landscape";
  kind?: "movie" | "tv";
  onClick: () => void;
}

export const MediaCard: React.FC<MediaCardProps> = ({
  title,
  subtitle,
  posterUrl,
  badges = [],
  progress,
  variant = "poster",
  kind = "movie",
  onClick,
}) => {
  const aspect = variant === "landscape" ? "aspect-video" : "aspect-[2/3]";

  return (
    <button
      onClick={onClick}
      className="group text-left focus:outline-none w-full"
    >
      <div
        className={`relative ${aspect} w-full rounded-xl overflow-hidden bg-vela-surface border border-white/[0.07] group-hover:border-white/[0.22] transition-all duration-200 group-hover:scale-[1.015]`}
      >
        {posterUrl ? (
          <img
            src={posterUrl}
            alt={title}
            className="w-full h-full object-cover"
            loading="lazy"
          />
        ) : (
          <div className="absolute inset-0 flex flex-col justify-between p-3.5 bg-vela-surface">
            <div className="flex items-center justify-between">
              <span className="p-1.5 rounded-md bg-white/[0.05] text-zinc-400">
                {kind === "tv" ? (
                  <Tv className="w-3.5 h-3.5" />
                ) : (
                  <Film className="w-3.5 h-3.5" />
                )}
              </span>
              {badges.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] font-mono font-medium tracking-wide text-zinc-300">
                  {badges[0]}
                </span>
              )}
            </div>

            <div>
              <div className="text-[13px] font-medium text-zinc-100 line-clamp-3 leading-snug tracking-[-0.01em]">
                {title}
              </div>
              {badges.length > 1 && (
                <div className="flex flex-wrap gap-1 mt-2">
                  {badges.slice(1, 3).map((b) => (
                    <span
                      key={b}
                      className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] font-mono text-zinc-400"
                    >
                      {b}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Crisp minimal hover play button */}
        <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex items-center justify-center">
          <div className="w-10 h-10 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow-xl transform scale-95 group-hover:scale-100 transition-transform">
            <Play className="w-4 h-4 fill-current ml-0.5" />
          </div>
        </div>

        {/* Hairline watch progress */}
        {progress !== undefined && progress > 0 && (
          <div className="absolute bottom-0 inset-x-0 h-[3px] bg-white/20">
            <div
              className="h-full bg-white"
              style={{ width: `${Math.min(100, Math.round(progress * 100))}%` }}
            />
          </div>
        )}
      </div>

      <div className="mt-2 px-0.5">
        <div className="text-[13px] font-medium text-zinc-100 truncate tracking-[-0.01em] group-hover:text-white">
          {title}
        </div>
        {subtitle && (
          <div className="text-[12px] text-zinc-500 truncate mt-0.5">
            {subtitle}
          </div>
        )}
      </div>
    </button>
  );
};
