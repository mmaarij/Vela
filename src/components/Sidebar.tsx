import React from "react";
import {
  Home,
  Film,
  Tv,
  HardDrive,
  Settings,
  FolderOpen,
  RefreshCw,
  ArrowUpCircle,
} from "lucide-react";
import sailboatIcon from "../../assets/sailboat.png";
import type { NavSection, UpdateInfo } from "../types";

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  onOpenFile: () => void;
  onScanAll: () => void;
  scanning: boolean;
  tmdbConfigured: boolean;
  updateInfo: UpdateInfo | null;
  counts: {
    movies: number;
    tvShows: number;
    sources: number;
  };
}

export const Sidebar: React.FC<SidebarProps> = ({
  active,
  onSelect,
  onOpenFile,
  onScanAll,
  scanning,
  tmdbConfigured,
  updateInfo,
  counts,
}) => {
  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    dot?: boolean;
  }> = [
    { id: "home", label: "Home", icon: <Home className="w-[16px] h-[16px]" /> },
    {
      id: "movies",
      label: "Movies",
      icon: <Film className="w-[16px] h-[16px]" />,
      badge: counts.movies || undefined,
    },
    {
      id: "tv",
      label: "TV Shows",
      icon: <Tv className="w-[16px] h-[16px]" />,
      badge: counts.tvShows || undefined,
    },
    {
      id: "sources",
      label: "Sources",
      icon: <HardDrive className="w-[16px] h-[16px]" />,
      badge: counts.sources || undefined,
    },
    {
      id: "settings",
      label: "Settings",
      icon: <Settings className="w-[16px] h-[16px]" />,
      dot: !tmdbConfigured,
    },
  ];

  return (
    <aside className="w-[232px] shrink-0 h-full flex flex-col bg-vela-rail border-r border-white/[0.06] px-3 py-5">
      {/* Sailboat + Cormorant Garamond "Vela" wordmark */}
      <button
        onClick={() => onSelect("home")}
        className="flex items-center gap-2.5 px-2.5 mb-7 focus:outline-none group"
        title="Vela"
      >
        <img
          src={sailboatIcon}
          alt=""
          className="h-7 w-7 object-contain opacity-95 group-hover:opacity-100 transition-opacity"
        />
        <span className="font-brand text-[28px] font-semibold leading-none tracking-[0.02em] text-white/95 group-hover:text-white transition-colors">
          Vela
        </span>
      </button>

      {/* Primary Navigation */}
      <nav className="space-y-0.5 flex-1">
        {navItems.map((item) => {
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelect(item.id)}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                isActive
                  ? "bg-white/[0.09] text-white"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <span className={isActive ? "text-white" : "text-zinc-500"}>
                  {item.icon}
                </span>
                {item.label}
              </span>
              {item.badge !== undefined ? (
                <span
                  className={`text-[11px] font-mono tabular-nums ${
                    isActive ? "text-zinc-300" : "text-zinc-500"
                  }`}
                >
                  {item.badge}
                </span>
              ) : item.dot ? (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-amber-400"
                  title="Configure TMDB API key in Settings"
                />
              ) : null}
            </button>
          );
        })}
      </nav>

      {/* Update Available Banner */}
      {updateInfo?.update_available && updateInfo.latest_version && (
        <button
          onClick={() => onSelect("settings")}
          className="mb-3 w-full flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/18 border border-emerald-500/25 text-emerald-300 text-[12px] font-medium transition-colors"
        >
          <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            Update v{updateInfo.latest_version} ready
          </span>
        </button>
      )}

      {/* Bottom Quick Actions */}
      <div className="space-y-1.5 pt-4 border-t border-white/[0.06]">
        <button
          onClick={onOpenFile}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-[13px] font-medium transition-colors"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          Open File
        </button>

        <button
          onClick={onScanAll}
          disabled={scanning}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-40 text-zinc-300 text-[12px] font-medium border border-white/[0.06] transition-colors"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-zinc-400 ${
              scanning ? "animate-spin" : ""
            }`}
          />
          {scanning ? "Scanning..." : "Rescan Library"}
        </button>
      </div>
    </aside>
  );
};
