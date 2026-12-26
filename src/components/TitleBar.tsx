import React, { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X } from "lucide-react";
import sailboatIcon from "../../assets/sailboat.png";

interface TitleBarProps {
  title?: string;
  transparent?: boolean;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  title,
  transparent = false,
}) => {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    let unlisten: (() => void) | null = null;

    const syncMax = async () => {
      try {
        setIsMaximized(await win.isMaximized());
      } catch {
        // ignore
      }
    };

    syncMax();
    win
      .onResized(() => {
        syncMax();
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleMinimize = () => {
    getCurrentWindow().minimize().catch(() => {});
  };

  const handleToggleMaximize = () => {
    getCurrentWindow()
      .toggleMaximize()
      .then(async () => {
        setIsMaximized(await getCurrentWindow().isMaximized());
      })
      .catch(() => {});
  };

  const handleClose = () => {
    getCurrentWindow().close().catch(() => {});
  };

  return (
    <div
      data-tauri-drag-region
      onDoubleClick={handleToggleMaximize}
      className={`h-9 shrink-0 flex items-center justify-between select-none ${
        transparent
          ? "bg-transparent"
          : "bg-vela-bg border-b border-white/[0.06]"
      }`}
    >
      {/* Left: Transparent white sailboat icon */}
      <div
        data-tauri-drag-region
        className="flex items-center gap-2.5 pl-3.5 pr-4 h-full"
      >
        <img
          src={sailboatIcon}
          alt="Vela"
          data-tauri-drag-region
          className="h-4 w-4 object-contain opacity-95 pointer-events-none"
        />
        {title && (
          <span
            data-tauri-drag-region
            className="text-[12px] text-zinc-400 truncate max-w-md pointer-events-none"
          >
            {title}
          </span>
        )}
      </div>

      {/* Right: Sleek frameless window controls */}
      <div className="flex items-center h-full">
        <button
          type="button"
          onClick={handleMinimize}
          className="w-11 h-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.07] transition-colors"
          title="Minimize"
          aria-label="Minimize"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={handleToggleMaximize}
          className="w-11 h-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.07] transition-colors"
          title={isMaximized ? "Restore" : "Maximize"}
          aria-label={isMaximized ? "Restore" : "Maximize"}
        >
          {isMaximized ? (
            <Copy className="w-3 h-3" />
          ) : (
            <Square className="w-3 h-3" />
          )}
        </button>

        <button
          type="button"
          onClick={handleClose}
          className="w-11 h-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-red-500/85 transition-colors"
          title="Close"
          aria-label="Close"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
