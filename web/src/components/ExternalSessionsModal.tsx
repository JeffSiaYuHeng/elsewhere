import { useEffect, useState } from 'react';
import { Download, ExternalLink, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { relTime, shortPath } from '../api';

export interface ExternalSessionItem {
  source: 'antigravity' | 'claude' | 'codex' | 'pi';
  cli: string;
  externalId: string;
  title: string;
  preview?: string;
  cwd: string;
  model?: string;
  updatedAt: number;
  messageCount?: number;
  status?: string;
  filePath?: string | null;
  importedSessionId?: string | null;
}

const SOURCE_STYLE: Record<string, string> = {
  antigravity: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  claude: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  codex: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  pi: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
};

export function ExternalSessionsModal({
  open,
  homeDir,
  onClose,
  onImported,
}: {
  open: boolean;
  homeDir?: string;
  onClose: () => void;
  onImported: (sessionId: string) => void;
}) {
  const [items, setItems] = useState<ExternalSessionItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [importingKey, setImportingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (sourceFilter !== 'all') params.set('sources', sourceFilter);
      if (query.trim()) params.set('q', query.trim());
      const res = await fetch(`/api/external-sessions?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setItems(Array.isArray(data.sessions) ? data.sessions : []);
      setCounts(data.counts || {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load external sessions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, sourceFilter]);

  if (!open) return null;

  const handleImport = async (item: ExternalSessionItem) => {
    if (item.importedSessionId) {
      onImported(item.importedSessionId);
      onClose();
      return;
    }
    const key = `${item.source}:${item.externalId}`;
    setImportingKey(key);
    setError(null);
    try {
      const res = await fetch('/api/external-sessions/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: item.source,
          externalId: item.externalId,
          title: item.title,
          cwd: item.cwd,
          model: item.model,
          filePath: item.filePath,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.session?.id) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      onImported(data.session.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImportingKey(null);
    }
  };

  const tabs = [
    { id: 'all', label: 'All' },
    { id: 'antigravity', label: `Antigravity (${counts.antigravity ?? 0})` },
    { id: 'claude', label: `Claude (${counts.claude ?? 0})` },
    { id: 'codex', label: `Codex (${counts.codex ?? 0})` },
    { id: 'pi', label: `Pi (${counts.pi ?? 0})` },
  ];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="sheet-enter flex max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-[14px] border border-white/10 bg-[#0c0c0c] text-zinc-100 shadow-[0_18px_42px_-10px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div>
            <h2 className="text-[15px] font-semibold text-white">Import External Sessions</h2>
            <p className="text-[12px] text-zinc-400">
              Read-only discovery from Antigravity, Claude Code, Codex &amp; Pi on this host
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-b border-white/10 px-4 py-2.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSourceFilter(t.id)}
              className={`rounded-lg px-2.5 py-1 text-[12px] font-medium transition ${
                sourceFilter === t.id
                  ? 'bg-white text-black'
                  : 'bg-white/[0.06] text-zinc-300 hover:bg-white/12'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-zinc-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void load(); }}
              placeholder="Filter by title, path, or session ID..."
              className="w-full rounded-lg border border-white/10 bg-black/60 py-1.5 pl-8 pr-3 text-[13px] text-white placeholder-zinc-500 outline-none focus:border-white/30"
            />
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/10"
            title="Refresh"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {error && (
          <div className="bg-red-500/15 px-4 py-2 text-[12.5px] text-red-300">{error}</div>
        )}

        <div className="flex-1 overflow-y-auto p-2">
          {loading && items.length === 0 ? (
            <div className="space-y-1.5 p-1" aria-label="Loading external sessions">
              {[0, 1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="skeleton-shimmer h-[58px] rounded-[8px] border border-white/[0.06]"
                />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-zinc-500">
              No matching external sessions found.
            </div>
          ) : (
            <div className="space-y-1.5">
              {items.map((item, idx) => {
                const key = `${item.source}:${item.externalId}`;
                const busy = importingKey === key;
                return (
                  <div
                    key={key}
                    style={{ "--stagger-i": idx } as React.CSSProperties}
                    className="stagger-reveal flex items-center justify-between gap-3 rounded-[8px] border border-white/[0.08] bg-[#141414] px-3 py-2.5 transition duration-150 hover:border-white/18 hover:bg-[#1a1a1d]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium uppercase ${
                            SOURCE_STYLE[item.source] || 'border-white/20 bg-white/10 text-zinc-300'
                          }`}
                        >
                          {item.source}
                        </span>
                        <span className="truncate text-[13.5px] font-medium text-white">
                          {item.title}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11.5px] text-zinc-400">
                        <span className="truncate">{shortPath(item.cwd, homeDir)}</span>
                        <span>·</span>
                        <span>{relTime(item.updatedAt)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleImport(item)}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition ${
                        item.importedSessionId
                          ? 'border border-white/15 bg-white/10 text-white hover:bg-white/20'
                          : 'bg-white text-black hover:bg-zinc-200'
                      }`}
                    >
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : item.importedSessionId ? (
                        <ExternalLink className="h-3.5 w-3.5" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>{item.importedSessionId ? 'Open' : 'Import'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
