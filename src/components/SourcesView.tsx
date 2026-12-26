import React, { useState } from "react";
import {
  FolderPlus,
  HardDrive,
  Globe,
  Server,
  RefreshCw,
  Trash2,
  X,
  CheckCircle2,
  Loader2,
  AlertCircle,
} from "lucide-react";
import type { SourceRecord } from "../types";
import {
  addSftpSource,
  addWebDavSource,
  testSftpSource,
  testWebDavSource,
} from "../lib/api";

interface SourcesViewProps {
  sources: SourceRecord[];
  onAddLocalFolder: () => void;
  onScanSource: (id: number) => void;
  onRemoveSource: (id: number) => void;
  onSourceAdded: (msg: string) => Promise<void>;
  scanningId: number | null;
}

export const SourcesView: React.FC<SourcesViewProps> = ({
  sources,
  onAddLocalFolder,
  onScanSource,
  onRemoveSource,
  onSourceAdded,
  scanningId,
}) => {
  const [modal, setModal] = useState<"webdav" | "sftp" | null>(null);

  const [davName, setDavName] = useState("");
  const [davUrl, setDavUrl] = useState("https://");
  const [davUser, setDavUser] = useState("");
  const [davPass, setDavPass] = useState("");
  const [davIgnoreTls, setDavIgnoreTls] = useState(false);

  const [sftpName, setSftpName] = useState("");
  const [sftpHost, setSftpHost] = useState("");
  const [sftpPort, setSftpPort] = useState("22");
  const [sftpUser, setSftpUser] = useState("");
  const [sftpPass, setSftpPass] = useState("");
  const [sftpPath, setSftpPath] = useState("/");

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const resetModal = () => {
    setModal(null);
    setBusy(false);
    setStatusMsg(null);
  };

  const handleTestWebDav = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await testWebDavSource({
        url: davUrl.trim(),
        username: davUser.trim(),
        password: davPass,
        ignoreTls: davIgnoreTls,
      });
      setStatusMsg({ ok: true, text: "WebDAV connection successful." });
    } catch (err) {
      setStatusMsg({ ok: false, text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveWebDav = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      const added = await addWebDavSource({
        name: davName.trim() || "WebDAV Share",
        url: davUrl.trim(),
        username: davUser.trim(),
        password: davPass,
        ignoreTls: davIgnoreTls,
      });
      resetModal();
      await onSourceAdded(
        `Connected "${added.name}" (${added.item_count} videos indexed)`
      );
    } catch (err) {
      setStatusMsg({ ok: false, text: String(err) });
      setBusy(false);
    }
  };

  const handleTestSftp = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await testSftpSource({
        host: sftpHost.trim(),
        port: Number(sftpPort) || 22,
        username: sftpUser.trim(),
        password: sftpPass,
        rootPath: sftpPath.trim() || "/",
      });
      setStatusMsg({ ok: true, text: "SFTP connection successful." });
    } catch (err) {
      setStatusMsg({ ok: false, text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSftp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      const added = await addSftpSource({
        name: sftpName.trim() || `${sftpHost.trim()} (SFTP)`,
        host: sftpHost.trim(),
        port: Number(sftpPort) || 22,
        username: sftpUser.trim(),
        password: sftpPass,
        rootPath: sftpPath.trim() || "/",
      });
      resetModal();
      await onSourceAdded(
        `Connected "${added.name}" (${added.item_count} videos indexed)`
      );
    } catch (err) {
      setStatusMsg({ ok: false, text: String(err) });
      setBusy(false);
    }
  };

  const sourceIcon = (kind: string) => {
    if (kind === "webdav") return <Globe className="w-4 h-4 text-zinc-300" />;
    if (kind === "sftp") return <Server className="w-4 h-4 text-zinc-300" />;
    return <HardDrive className="w-4 h-4 text-zinc-300" />;
  };

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold text-white tracking-[-0.025em]">
          Sources
        </h1>
        <p className="text-[13px] text-zinc-400 mt-1">
          Connect local folders, WebDAV shares, or SFTP servers. Credentials are
          stored in Windows Credential Manager and streamed via Vela’s internal
          range proxy.
        </p>
      </div>

      {/* Add Source Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <button
          onClick={onAddLocalFolder}
          className="flex flex-col items-start p-4 rounded-xl bg-vela-surface hover:bg-vela-elevated border border-white/[0.08] hover:border-white/[0.18] transition-colors text-left"
        >
          <div className="w-9 h-9 rounded-lg bg-white text-zinc-950 flex items-center justify-center mb-3">
            <FolderPlus className="w-4 h-4" />
          </div>
          <div className="text-[13px] font-medium text-white">Local Folder</div>
          <div className="text-[12px] text-zinc-500 mt-0.5">
            Scan drives & mounted shares
          </div>
        </button>

        <button
          onClick={() => {
            setStatusMsg(null);
            setModal("webdav");
          }}
          className="flex flex-col items-start p-4 rounded-xl bg-vela-surface hover:bg-vela-elevated border border-white/[0.08] hover:border-white/[0.18] transition-colors text-left"
        >
          <div className="w-9 h-9 rounded-lg bg-white/[0.07] text-white flex items-center justify-center mb-3">
            <Globe className="w-4 h-4" />
          </div>
          <div className="text-[13px] font-medium text-white">WebDAV</div>
          <div className="text-[12px] text-zinc-500 mt-0.5">
            HTTP/HTTPS shares & cloud
          </div>
        </button>

        <button
          onClick={() => {
            setStatusMsg(null);
            setModal("sftp");
          }}
          className="flex flex-col items-start p-4 rounded-xl bg-vela-surface hover:bg-vela-elevated border border-white/[0.08] hover:border-white/[0.18] transition-colors text-left"
        >
          <div className="w-9 h-9 rounded-lg bg-white/[0.07] text-white flex items-center justify-center mb-3">
            <Server className="w-4 h-4" />
          </div>
          <div className="text-[13px] font-medium text-white">SFTP</div>
          <div className="text-[12px] text-zinc-500 mt-0.5">
            Seedboxes & SSH servers
          </div>
        </button>
      </div>

      {/* Connected Sources List */}
      <div className="space-y-3">
        <h2 className="text-[11px] font-medium uppercase tracking-widest text-zinc-500">
          Connected ({sources.length})
        </h2>

        {sources.length === 0 ? (
          <div className="p-8 rounded-xl bg-vela-surface/50 border border-dashed border-white/[0.1] text-center">
            <HardDrive className="w-7 h-7 text-zinc-600 mx-auto mb-2.5" />
            <div className="text-[13px] font-medium text-zinc-300">
              No media sources connected
            </div>
            <p className="text-[12px] text-zinc-500 mt-1">
              Add a local folder, WebDAV share, or SFTP server above to populate
              your library.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {sources.map((src) => (
              <div
                key={src.id}
                className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-vela-surface border border-white/[0.07]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-white/[0.05] border border-white/[0.06] flex items-center justify-center shrink-0">
                    {sourceIcon(src.kind)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-white truncate">
                        {src.name}
                      </span>
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
                        {src.kind}
                      </span>
                    </div>
                    <div className="text-[12px] text-zinc-500 truncate mt-0.5">
                      {src.uri} · {src.item_count}{" "}
                      {src.item_count === 1 ? "file" : "files"}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => onScanSource(src.id)}
                    disabled={scanningId === src.id}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[12px] font-medium text-zinc-200 border border-white/[0.06] transition-colors disabled:opacity-40"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        scanningId === src.id ? "animate-spin" : ""
                      }`}
                    />
                    Scan
                  </button>
                  <button
                    onClick={() => onRemoveSource(src.id)}
                    className="p-2 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                    title="Remove Source"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* WebDAV Modal */}
      {modal === "webdav" && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-6"
          onClick={resetModal}
        >
          <form
            onSubmit={handleSaveWebDav}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-vela-surface border border-white/[0.1] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Globe className="w-4 h-4 text-zinc-300" />
                <h2 className="text-[14px] font-semibold text-white">
                  Add WebDAV Share
                </h2>
              </div>
              <button
                type="button"
                onClick={resetModal}
                className="p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[12px] text-zinc-400 mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  value={davName}
                  onChange={(e) => setDavName(e.target.value)}
                  placeholder="Home NAS WebDAV"
                  className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                />
              </div>

              <div>
                <label className="block text-[12px] text-zinc-400 mb-1">
                  WebDAV URL
                </label>
                <input
                  type="url"
                  required
                  value={davUrl}
                  onChange={(e) => setDavUrl(e.target.value)}
                  placeholder="https://nas.example.com/dav/media/"
                  className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    value={davUser}
                    onChange={(e) => setDavUser(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    value={davPass}
                    onChange={(e) => setDavPass(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-[12px] text-zinc-400 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={davIgnoreTls}
                  onChange={(e) => setDavIgnoreTls(e.target.checked)}
                  className="rounded accent-white"
                />
                Allow self-signed HTTPS certificates
              </label>
            </div>

            {statusMsg && (
              <div
                className={`flex items-start gap-2 p-3 rounded-lg text-[12px] ${
                  statusMsg.ok
                    ? "bg-emerald-500/10 border border-emerald-500/25 text-emerald-200"
                    : "bg-red-500/10 border border-red-500/25 text-red-200"
                }`}
              >
                {statusMsg.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                )}
                <span className="break-words">{statusMsg.text}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleTestWebDav}
                className="px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[12px] font-medium text-zinc-200 transition-colors disabled:opacity-40"
              >
                Test Connection
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-[12px] font-medium transition-colors disabled:opacity-40"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Connect & Scan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SFTP Modal */}
      {modal === "sftp" && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-6"
          onClick={resetModal}
        >
          <form
            onSubmit={handleSaveSftp}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-vela-surface border border-white/[0.1] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Server className="w-4 h-4 text-zinc-300" />
                <h2 className="text-[14px] font-semibold text-white">
                  Add SFTP Server
                </h2>
              </div>
              <button
                type="button"
                onClick={resetModal}
                className="p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[12px] text-zinc-400 mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  value={sftpName}
                  onChange={(e) => setSftpName(e.target.value)}
                  placeholder="Media Seedbox"
                  className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-[12px] text-zinc-400 mb-1">
                    Host / IP
                  </label>
                  <input
                    type="text"
                    required
                    value={sftpHost}
                    onChange={(e) => setSftpHost(e.target.value)}
                    placeholder="server.example.com"
                    className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">
                    Port
                  </label>
                  <input
                    type="number"
                    required
                    value={sftpPort}
                    onChange={(e) => setSftpPort(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] font-mono text-white focus:outline-none focus:border-white/30"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    value={sftpUser}
                    onChange={(e) => setSftpUser(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white focus:outline-none focus:border-white/30"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    value={sftpPass}
                    onChange={(e) => setSftpPass(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] text-white focus:outline-none focus:border-white/30"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] text-zinc-400 mb-1">
                  Remote Folder Path
                </label>
                <input
                  type="text"
                  value={sftpPath}
                  onChange={(e) => setSftpPath(e.target.value)}
                  placeholder="/home/user/media"
                  className="w-full px-3 py-2 rounded-lg bg-vela-bg border border-white/[0.09] text-[13px] font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                />
              </div>
            </div>

            {statusMsg && (
              <div
                className={`flex items-start gap-2 p-3 rounded-lg text-[12px] ${
                  statusMsg.ok
                    ? "bg-emerald-500/10 border border-emerald-500/25 text-emerald-200"
                    : "bg-red-500/10 border border-red-500/25 text-red-200"
                }`}
              >
                {statusMsg.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                )}
                <span className="break-words">{statusMsg.text}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleTestSftp}
                className="px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[12px] font-medium text-zinc-200 transition-colors disabled:opacity-40"
              >
                Test Connection
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-[12px] font-medium transition-colors disabled:opacity-40"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Connect & Scan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
