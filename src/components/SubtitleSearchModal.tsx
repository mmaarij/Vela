import React, { useEffect, useState } from "react";
import { X, Search, Download, Loader2, Subtitles, AlertCircle } from "lucide-react";
import { downloadOpenSubtitle, searchOpenSubtitles } from "../lib/api";
import type { SubtitleSearchResult } from "../types";

interface SubtitleSearchModalProps {
  initialQuery: string;
  tmdbId?: number | null;
  season?: number | null;
  episode?: number | null;
  videoPath: string;
  onApplied: (savedPath: string, fileName: string, remaining: number | null) => Promise<void>;
  onClose: () => void;
}

const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "ja", label: "Japanese" },
  { code: "ar", label: "Arabic" },
  { code: "ur", label: "Urdu" },
  { code: "pt", label: "Portuguese" },
  { code: "it", label: "Italian" },
  { code: "ko", label: "Korean" },
  { code: "zh", label: "Chinese" },
  { code: "all", label: "All Languages" },
];

export const SubtitleSearchModal: React.FC<SubtitleSearchModalProps> = ({
  initialQuery,
  tmdbId,
  season,
  episode,
  videoPath,
  onApplied,
  onClose,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [language, setLanguage] = useState("en");
  const [results, setResults] = useState<SubtitleSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runSearch = async (q: string, lang: string) => {
    setLoading(true);
    setError(null);
    try {
      const items = await searchOpenSubtitles({
        query: q,
        language: lang,
        tmdbId,
        season,
        episode,
      });
      setResults(items);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runSearch(initialQuery, "en");
  }, [initialQuery]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-md p-6"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className="w-full max-w-2xl max-h-[80vh] flex flex-col rounded-2xl bg-vela-surface border border-white/[0.1] shadow-2xl overflow-hidden text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.07]">
          <div className="flex items-center gap-2.5">
            <Subtitles className="w-4 h-4 text-zinc-300" />
            <div>
              <h2 className="text-[14px] font-semibold text-white tracking-[-0.01em]">
                OpenSubtitles Search
              </h2>
              <p className="text-[12px] text-zinc-500">
                {season != null && episode != null
                  ? `Season ${season} • Episode ${episode}`
                  : "Download and apply .srt subtitles instantly"}
              </p>
            </div>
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
            runSearch(query, language);
          }}
          className="flex items-center gap-2 px-5 py-3.5 border-b border-white/[0.07]"
        >
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search movie or episode release..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
            />
          </div>

          <select
            value={language}
            onChange={(e) => {
              const next = e.target.value;
              setLanguage(next);
              runSearch(query, next);
            }}
            className="px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white focus:outline-none focus:border-white/30"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code} className="bg-vela-bg text-white">
                {l.label}
              </option>
            ))}
          </select>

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
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-[12px] text-red-200">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span className="break-words">{error}</span>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center text-zinc-500 text-[12px] gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-zinc-300" />
              Searching OpenSubtitles...
            </div>
          ) : results.length === 0 ? (
            <div className="py-12 text-center text-[12px] text-zinc-500">
              No subtitles found. Try simplifying the search query or switching
              language.
            </div>
          ) : (
            results.map((sub) => (
              <div
                key={sub.file_id}
                className="flex items-center justify-between gap-4 p-3 rounded-xl bg-vela-bg/70 border border-white/[0.06] hover:border-white/[0.16] transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-zinc-100 truncate">
                    {sub.release}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-zinc-500">
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-zinc-300 uppercase font-mono">
                      {sub.language}
                    </span>
                    <span className="font-mono">
                      {sub.download_count.toLocaleString()} dl
                    </span>
                    {sub.hearing_impaired && (
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400 font-mono">
                        HI
                      </span>
                    )}
                    {sub.fps && <span className="font-mono">{sub.fps} fps</span>}
                    {sub.uploader && (
                      <span className="truncate">by {sub.uploader}</span>
                    )}
                  </div>
                </div>

                <button
                  disabled={downloadingId !== null}
                  onClick={async () => {
                    setDownloadingId(sub.file_id);
                    setError(null);
                    try {
                      const dl = await downloadOpenSubtitle(
                        sub.file_id,
                        videoPath
                      );
                      await onApplied(dl.saved_path, dl.file_name, dl.remaining);
                      onClose();
                    } catch (err) {
                      setError(String(err));
                      setDownloadingId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-zinc-200 disabled:opacity-40 text-zinc-950 text-[12px] font-medium shrink-0 transition-colors"
                >
                  {downloadingId === sub.file_id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  Apply
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
