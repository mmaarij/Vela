import React, { useEffect, useState } from "react";
import { X, Search, Star, Loader2, Film, Tv } from "lucide-react";
import { searchTmdbCandidates } from "../lib/api";
import type { TmdbSearchCandidate } from "../types";

interface FixMatchModalProps {
  initialQuery: string;
  initialYear?: number | null;
  mediaType: "movie" | "tv";
  onSelect: (tmdbId: number) => Promise<void>;
  onClose: () => void;
}

export const FixMatchModal: React.FC<FixMatchModalProps> = ({
  initialQuery,
  initialYear,
  mediaType,
  onSelect,
  onClose,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [year, setYear] = useState(initialYear ? String(initialYear) : "");
  const [results, setResults] = useState<TmdbSearchCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [applyingId, setApplyingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runSearch = async (q: string, y: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const parsedYear = y.trim() ? Number(y.trim()) : null;
      const items = await searchTmdbCandidates(
        trimmed,
        mediaType,
        Number.isFinite(parsedYear) ? parsedYear : null
      );
      setResults(items);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runSearch(initialQuery, initialYear ? String(initialYear) : "");
  }, [initialQuery, initialYear, mediaType]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[80vh] flex flex-col rounded-2xl bg-vela-surface border border-white/[0.1] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.07]">
          <div>
            <h2 className="text-[14px] font-semibold text-white tracking-[-0.01em]">
              Fix Metadata Match
            </h2>
            <p className="text-[12px] text-zinc-500 mt-0.5">
              Search TMDB for the right{" "}
              {mediaType === "tv" ? "TV series" : "movie"}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.08] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runSearch(query, year);
          }}
          className="flex items-center gap-2 px-5 py-3.5 border-b border-white/[0.07]"
        >
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Title..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
            />
          </div>
          <input
            type="text"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            placeholder="Year"
            className="w-20 px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 disabled:opacity-40 text-zinc-950 text-[13px] font-medium transition-colors"
          >
            Search
          </button>
        </form>

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-[12px] text-red-200">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center text-zinc-500 text-[12px] gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-zinc-300" />
              Searching TMDB...
            </div>
          ) : results.length === 0 ? (
            <div className="py-12 text-center text-[12px] text-zinc-500">
              No results found. Try a shorter title or clear the year filter.
            </div>
          ) : (
            results.map((cand) => (
              <button
                key={cand.id}
                disabled={applyingId !== null}
                onClick={async () => {
                  setApplyingId(cand.id);
                  try {
                    await onSelect(cand.id);
                    onClose();
                  } catch (err) {
                    setError(String(err));
                    setApplyingId(null);
                  }
                }}
                className="w-full flex items-start gap-3.5 p-2.5 rounded-xl bg-vela-bg/70 hover:bg-vela-elevated border border-white/[0.06] hover:border-white/[0.16] transition-colors text-left disabled:opacity-50"
              >
                <div className="w-12 aspect-[2/3] rounded-md overflow-hidden bg-vela-surface shrink-0 flex items-center justify-center border border-white/[0.06]">
                  {cand.poster_url ? (
                    <img
                      src={cand.poster_url}
                      alt={cand.title}
                      className="w-full h-full object-cover"
                    />
                  ) : mediaType === "tv" ? (
                    <Tv className="w-4 h-4 text-zinc-600" />
                  ) : (
                    <Film className="w-4 h-4 text-zinc-600" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium text-white truncate">
                      {cand.title}
                    </span>
                    {cand.year && (
                      <span className="text-[11px] font-mono text-zinc-500">
                        {cand.year}
                      </span>
                    )}
                    {cand.rating && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono text-amber-300">
                        <Star className="w-3 h-3 fill-current" />
                        {cand.rating.toFixed(1)}
                      </span>
                    )}
                  </div>
                  {cand.overview && (
                    <p className="text-[12px] text-zinc-400 line-clamp-2 mt-1 leading-relaxed">
                      {cand.overview}
                    </p>
                  )}
                </div>

                {applyingId === cand.id && (
                  <Loader2 className="w-4 h-4 animate-spin text-white shrink-0 mt-1" />
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
