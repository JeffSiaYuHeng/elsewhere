import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Folder,
  GitFork,
  Mail,
  MoreVertical,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { SearchHit, SessionSummary } from '../types';
import { api, relTime, shortPath } from '../api';
import { ExternalSessionsModal } from './ExternalSessionsModal';

export type SessionAction =
  | 'pin'
  | 'unpin'
  | 'pinProject'
  | 'unpinProject'
  | 'unread'
  | 'copy'
  | 'fork'
  | 'archive'
  | 'unarchive'
  | 'delete';

type MenuState = { session: SessionSummary; x: number; y: number } | null;
type ProjectMenuState = { cwd: string; x: number; y: number } | null;

export function Sidebar({
  sessions,
  selectedId,
  streamingBySession,
  loading,
  drawerOpen,
  onCloseDrawer,
  returnFocusRef,
  appName,
  hostname,
  homeDir,
  pinnedProjects,
  onSelectSession,
  onNewSession,
  onRefresh,
  onSessionAction,
  onRenameSession,
}: {
  sessions: SessionSummary[];
  selectedId: string | null;
  streamingBySession: Record<string, boolean>;
  loading: boolean;
  drawerOpen: boolean;
  onCloseDrawer: () => void;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
  appName?: string;
  hostname?: string;
  homeDir?: string;
  pinnedProjects: string[];
  onSelectSession: (id: string, messageId?: string) => void;
  onNewSession: () => void;
  onRefresh: () => void;
  onSessionAction: (action: SessionAction, session: SessionSummary) => void;
  onRenameSession: (session: SessionSummary, title: string) => void;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [externalOpen, setExternalOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [menu, setMenu] = useState<MenuState>(null);
  const [projectMenu, setProjectMenu] = useState<ProjectMenuState>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const prevOpenRef = useRef(false);

  useEffect(() => {
    if (drawerOpen && !prevOpenRef.current) {
      closeBtnRef.current?.focus();
    } else if (!drawerOpen && prevOpenRef.current) {
      returnFocusRef.current?.focus();
    }
    prevOpenRef.current = drawerOpen;
  }, [drawerOpen, returnFocusRef]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseDrawer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen, onCloseDrawer]);

  useEffect(() => {
    if (!menu && !projectMenu) return;
    const close = () => {
      setMenu(null);
      setProjectMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [menu, projectMenu]);

  const q = query.trim().toLowerCase();
  const filtered = sessions.filter(
    (s) =>
      !q ||
      (s.title || '').toLowerCase().includes(q) ||
      (s.cwd || '').toLowerCase().includes(q) ||
      (s.cli || '').toLowerCase().includes(q),
  );

  useEffect(() => {
    const term = query.trim();
    if (!searchOpen || term.length < 2) {
      setHits([]);
      setSearching(false);
      return;
    }
    const ac = new AbortController();
    setSearching(true);
    const t = window.setTimeout(async () => {
      try {
        const res = await api.search(term, ac.signal);
        setHits(res.hits);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') setHits([]);
      } finally {
        if (!ac.signal.aborted) setSearching(false);
      }
    }, 220);
    return () => {
      window.clearTimeout(t);
      ac.abort();
    };
  }, [query, searchOpen]);

  const anyRunning =
    sessions.some((s) => s.running) || Object.values(streamingBySession).some(Boolean);

  const pinnedSet = useMemo(() => new Set(pinnedProjects), [pinnedProjects]);

  const groups = useMemo(() => {
    const live = filtered.filter((s) => !s.archived);
    const byCwd = new Map<string, SessionSummary[]>();
    for (const s of live) {
      const key = s.cwd || homeDir || '';
      const arr = byCwd.get(key);
      if (arr) arr.push(s);
      else byCwd.set(key, [s]);
    }
    const list = Array.from(byCwd.entries()).map(([cwd, items]) => {
      items.sort((a, b) => {
        if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
        return b.updatedAt - a.updatedAt;
      });
      return {
        cwd,
        items,
        latest: Math.max(...items.map((i) => i.updatedAt)),
        running: items.some((i) => i.running || streamingBySession[i.id]),
      };
    });
    list.sort((a, b) => {
      const ap = pinnedSet.has(a.cwd);
      const bp = pinnedSet.has(b.cwd);
      if (ap !== bp) return ap ? -1 : 1;
      if (ap && bp) {
        const ai = pinnedProjects.indexOf(a.cwd);
        const bi = pinnedProjects.indexOf(b.cwd);
        if (ai !== bi) return ai - bi;
      }
      return b.latest - a.latest;
    });
    return list;
  }, [filtered, homeDir, pinnedSet, pinnedProjects, streamingBySession]);

  const archived = useMemo(
    () => filtered.filter((s) => s.archived).sort((a, b) => b.updatedAt - a.updatedAt),
    [filtered],
  );

  const openMenu = (e: React.MouseEvent, session: SessionSummary) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setProjectMenu(null);
    setMenu({
      session,
      x: Math.max(8, Math.min(rect.right - 218, window.innerWidth - 226)),
      y: Math.min(rect.bottom + 4, window.innerHeight - 332),
    });
  };

  const openProjectMenu = (e: React.MouseEvent, cwd: string) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu(null);
    setProjectMenu({
      cwd,
      x: Math.max(8, Math.min(rect.right - 218, window.innerWidth - 226)),
      y: Math.min(rect.bottom + 4, window.innerHeight - 120),
    });
  };

  const startRename = (s: SessionSummary) => {
    setMenu(null);
    setRenamingId(s.id);
    setRenameValue(s.title || '');
  };

  const commitRename = (s: SessionSummary) => {
    const title = renameValue.trim();
    setRenamingId(null);
    if (title && title !== (s.title || '')) onRenameSession(s, title);
  };

  const act = (action: SessionAction, s: SessionSummary) => {
    setMenu(null);
    if (action === 'delete') {
      if (!window.confirm(`Delete “${s.title || 'New Conversation'}”? This cannot be undone.`))
        return;
    }
    onSessionAction(action, s);
  };

  const row = (s: SessionSummary) => {
    const isSelected = selectedId === s.id;
    const isBusy = Boolean(s.running || streamingBySession[s.id]);
    if (renamingId === s.id) {
      return (
        <div
          key={s.id}
          className="flex items-center gap-1 rounded-xl bg-white/[0.08] py-1.5 pl-2.5 pr-2"
        >
          <input
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={() => commitRename(s)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename(s);
              if (e.key === 'Escape') setRenamingId(null);
            }}
            className="min-w-0 flex-1 rounded-md border border-white/25 bg-black px-1.5 py-1 text-[13.5px] text-white outline-none"
          />
        </div>
      );
    }
    return (
      <div
        key={s.id}
        role="button"
        tabIndex={0}
        aria-current={isSelected ? 'page' : undefined}
        onClick={() => {
          setMenu(null);
          setProjectMenu(null);
          onSelectSession(s.id);
          onCloseDrawer();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectSession(s.id);
            onCloseDrawer();
          }
        }}
        className={`group flex w-full cursor-pointer items-center gap-2 rounded-lg py-2 pl-2.5 pr-1 text-left transition ${
          isSelected
            ? 'bg-white/[0.11] text-white'
            : 'text-zinc-300 hover:bg-white/[0.05] active:bg-white/[0.08]'
        }`}
      >
        {isBusy ? (
          <span
            className="h-2 w-2 shrink-0 active-beacon rounded-full bg-amber-400"
            title="Generating"
          />
        ) : s.unread && !isSelected ? (
          <span className="h-2 w-2 shrink-0 rounded-full bg-sky-400" title="Unread" />
        ) : s.pinned ? (
          <Pin className="h-3 w-3 shrink-0 text-zinc-500" />
        ) : (
          <span className="h-2 w-2 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate text-[13.5px]">
          {s.title || 'New Conversation'}
        </span>
        <span className="shrink-0 text-[11.5px] tabular-nums text-zinc-500 group-hover:hidden">
          {relTime(s.updatedAt)}
        </span>
        <button
          type="button"
          aria-label="Conversation actions"
          onClick={(e) => openMenu(e, s)}
          className="hidden h-6 w-6 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/15 hover:text-white group-hover:grid group-focus-within:grid"
        >
          <MoreVertical className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  };

  const content = (
    <div className="relative flex h-full flex-col bg-[#08090c]">
      {/* Sidebar Header */}
      <div className="safe-top flex min-h-[54px] shrink-0 items-center gap-2 border-b border-white/10 px-3 pb-2.5">
        <img src="/icon.svg" alt="" aria-hidden className="h-8 w-8 shrink-0 rounded-[9px]" />
        <div className="min-w-0 flex-1 px-0.5">
          <div className="truncate text-[14px] font-medium text-[#eceef2]">
            {appName || 'Elsewhere'}
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${anyRunning ? 'animate-pulse bg-amber-400' : 'bg-emerald-400'}`}
            />
            <span className="truncate">{hostname || 'jsyh'}</span>
          </div>
        </div>
        <button
          ref={closeBtnRef}
          type="button"
          onClick={onCloseDrawer}
          aria-label="Close sidebar"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white lg:hidden"
        >
          <X className="h-[18px] w-[18px]" />
        </button>
      </div>

      {/* Actions Row */}
      <div className="flex shrink-0 items-center gap-1.5 px-3 pt-3 pb-2">
        <button
          type="button"
          onClick={() => {
            onNewSession();
            onCloseDrawer();
          }}
          className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#141414] px-3 text-[13.5px] font-medium text-white transition hover:bg-[#1c1c1f] active:scale-[0.99]"
        >
          <Plus className="h-4 w-4" />
          <span>New chat</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSearchOpen((o) => {
              if (o) setQuery('');
              return !o;
            });
          }}
          aria-label="Search conversations"
          aria-expanded={searchOpen}
          className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10 transition ${
            searchOpen
              ? 'bg-white/15 text-white'
              : 'bg-[#0c0c0c] text-zinc-400 hover:bg-white/10 hover:text-white'
          }`}
        >
          <Search className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setExternalOpen(true)}
          aria-label="Import external sessions"
          title="Import Antigravity / Claude / Codex / Pi sessions"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-[#0c0c0c] text-zinc-400 transition hover:bg-white/10 hover:text-white"
        >
          <Download className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh conversations"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-[#0c0c0c] text-zinc-400 transition hover:bg-white/10 hover:text-white"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      {searchOpen && (
        <div className="px-3 pb-2">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations…"
            className="w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-[13.5px] text-white placeholder-zinc-500 outline-none focus:border-white/30"
          />
        </div>
      )}

      {/* Session List */}
      <nav aria-label="Conversations" className="safe-bottom flex-1 overflow-y-auto px-2 py-1">
        {q.length >= 2 && (
          <div className="pb-2">
            <div className="flex items-center justify-between px-2 pb-1.5 pt-1 text-[11.5px] uppercase tracking-wider text-zinc-500">
              <span>Messages</span>
              <span>{searching ? '…' : hits.length}</span>
            </div>
            {searching && hits.length === 0 ? (
              <div className="space-y-2 px-2 py-1.5" aria-busy="true">
                <div className="skeleton-shimmer h-10 rounded-[8px]" />
                <div className="skeleton-shimmer h-10 rounded-[8px]" />
              </div>
            ) : hits.length === 0 ? (
              <div className="px-3 py-3 text-[12.5px] text-zinc-500">No message matches</div>
            ) : (
              <div className="flex flex-col gap-0.5">
                {hits.map((h) => (
                  <button
                    key={`${h.sessionId}-${h.messageId}`}
                    type="button"
                    onClick={() => {
                      onSelectSession(h.sessionId, h.messageId);
                      onCloseDrawer();
                    }}
                    className="flex w-full flex-col gap-1 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.05] active:bg-white/[0.08]"
                  >
                    <span className="flex w-full items-center gap-2 text-[11.5px] text-zinc-500">
                      <span className="min-w-0 flex-1 truncate">{h.title}</span>
                      <span className="shrink-0 tabular-nums">{relTime(h.ts)}</span>
                    </span>
                    <span className="line-clamp-2 text-[12.5px] leading-snug text-zinc-300">
                      {h.snippet}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <div className="mx-2 mt-2 border-t border-white/10" />
          </div>
        )}

        {loading ? (
          <div className="space-y-2.5 px-2 py-2" aria-busy="true" aria-label="Loading conversations">
            <div className="skeleton-shimmer h-3.5 w-24 rounded-[4px] mb-1" />
            <div className="skeleton-shimmer h-9 w-full rounded-[8px]" />
            <div className="skeleton-shimmer h-9 w-11/12 rounded-[8px]" />
            <div className="skeleton-shimmer h-9 w-5/6 rounded-[8px]" />
            <div className="skeleton-shimmer h-9 w-full rounded-[8px]" />
          </div>
        ) : groups.length === 0 && archived.length === 0 ? (
          <div className="px-3 py-10 text-center text-[13.5px] text-zinc-500">
            {q ? 'No matching conversations' : 'No conversations yet'}
          </div>
        ) : (
          <div className="flex flex-col gap-3 pb-2">
            {groups.map((g) => {
              const isCollapsed = Boolean(collapsed[g.cwd]);
              const name = shortPath(g.cwd, homeDir) || 'jsyh';
              const isPinned = pinnedSet.has(g.cwd);
              return (
                <div key={g.cwd} className="flex flex-col">
                  <div className="group flex items-center gap-1 rounded-lg py-1 pl-1 pr-1">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsed((prev) => ({ ...prev, [g.cwd]: !prev[g.cwd] }))
                      }
                      aria-expanded={!isCollapsed}
                      className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-1 text-left text-[12.5px] font-semibold text-zinc-200 hover:bg-white/[0.04]"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                      )}
                      <Folder className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      <span className="min-w-0 truncate">{name}</span>
                      {isPinned && <Pin className="h-3 w-3 shrink-0 text-zinc-500" />}
                      {g.running && (
                        <span className="h-1.5 w-1.5 shrink-0 active-beacon rounded-full bg-amber-400" />
                      )}
                      <span className="ml-auto shrink-0 text-[11px] font-normal tabular-nums text-zinc-500">
                        {g.items.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label="Project actions"
                      onClick={(e) => openProjectMenu(e, g.cwd)}
                      className="hidden h-6 w-6 shrink-0 place-items-center rounded-md text-zinc-400 hover:bg-white/15 hover:text-white group-hover:grid group-focus-within:grid"
                    >
                      <MoreVertical className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {!isCollapsed && (
                    <div className="ml-4 flex flex-col gap-0.5 border-l border-white/[0.07] pl-1.5">
                      {g.items.map((s) => row(s))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {archived.length > 0 && (
          <div className="pb-2">
            <button
              type="button"
              onClick={() => setArchivedOpen((o) => !o)}
              aria-expanded={archivedOpen}
              className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[11.5px] uppercase tracking-wider text-zinc-500 hover:bg-white/[0.04]"
            >
              {archivedOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>Archived</span>
              <span className="ml-auto tabular-nums">{archived.length}</span>
            </button>
            {archivedOpen && (
              <div className="flex flex-col gap-0.5 opacity-80">
                {archived.map((s) => row(s))}
              </div>
            )}
          </div>
        )}
      </nav>

      {/* Context menu */}
      {menu && (
        <>
          <div
            role="menu"
            className="fixed z-[61] w-[218px] overflow-hidden rounded-xl border border-white/15 bg-[#1a1c21] py-1 shadow-2xl"
            style={{ left: menu.x, top: menu.y }}
          >
            <MenuItem icon={<Pencil className="h-3.5 w-3.5" />} label="Rename" onClick={() => startRename(menu.session)} />
            {menu.session.pinned ? (
              <MenuItem icon={<PinOff className="h-3.5 w-3.5" />} label="Unpin This Conversation" onClick={() => act('unpin', menu.session)} />
            ) : (
              <MenuItem icon={<Pin className="h-3.5 w-3.5" />} label="Pin This Conversation" onClick={() => act('pin', menu.session)} />
            )}
            {pinnedSet.has(menu.session.cwd) ? (
              <MenuItem icon={<PinOff className="h-3.5 w-3.5" />} label="Unpin Entire Project" onClick={() => act('unpinProject', menu.session)} />
            ) : (
              <MenuItem icon={<Pin className="h-3.5 w-3.5" />} label="Pin Entire Project" onClick={() => act('pinProject', menu.session)} />
            )}
            <MenuItem icon={<Mail className="h-3.5 w-3.5" />} label="Mark Unread" onClick={() => act('unread', menu.session)} />
            <MenuItem icon={<Copy className="h-3.5 w-3.5" />} label="Copy" onClick={() => act('copy', menu.session)} />
            <MenuItem icon={<GitFork className="h-3.5 w-3.5" />} label="Fork" onClick={() => act('fork', menu.session)} />
            <div className="my-1 border-t border-white/10" />
            {menu.session.archived ? (
              <MenuItem icon={<ArchiveRestore className="h-3.5 w-3.5" />} label="Unarchive" onClick={() => act('unarchive', menu.session)} />
            ) : (
              <MenuItem icon={<Archive className="h-3.5 w-3.5" />} label="Archive" onClick={() => act('archive', menu.session)} />
            )}
            <MenuItem danger icon={<Trash2 className="h-3.5 w-3.5" />} label="Delete" onClick={() => act('delete', menu.session)} />
          </div>
        </>
      )}

      {/* Project menu */}
      {projectMenu && (
        <>
          <div
            role="menu"
            className="fixed z-[61] w-[218px] overflow-hidden rounded-xl border border-white/15 bg-[#1a1c21] py-1 shadow-2xl"
            style={{ left: projectMenu.x, top: projectMenu.y }}
          >
            {pinnedSet.has(projectMenu.cwd) ? (
              <MenuItem
                icon={<PinOff className="h-3.5 w-3.5" />}
                label="Unpin This Project"
                onClick={() => {
                  setProjectMenu(null);
                  onSessionAction('unpinProject', {
                    id: '',
                    title: '',
                    cwd: projectMenu.cwd,
                  } as SessionSummary);
                }}
              />
            ) : (
              <MenuItem
                icon={<Pin className="h-3.5 w-3.5" />}
                label="Pin This Project"
                onClick={() => {
                  setProjectMenu(null);
                  onSessionAction('pinProject', {
                    id: '',
                    title: '',
                    cwd: projectMenu.cwd,
                  } as SessionSummary);
                }}
              />
            )}
          </div>
        </>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar (>= 1024px) */}
      <aside className="hidden h-full w-[280px] shrink-0 border-r border-white/10 lg:block">
        {content}
      </aside>

      {/* Mobile & Tablet slide-over drawer (< 1024px) */}
      <div
        className={`fixed inset-0 z-40 lg:hidden ${
          drawerOpen ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        aria-hidden={!drawerOpen}
        inert={!drawerOpen ? true : undefined}
      >
        <div
          onClick={onCloseDrawer}
          className={`fixed inset-0 bg-black/65 transition-opacity duration-200 ${
            drawerOpen ? 'opacity-100' : 'opacity-0'
          }`}
        />
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Conversation sidebar"
          className={`drawer-panel fixed inset-y-0 left-0 z-50 w-[min(300px,84vw)] border-r border-white/15 shadow-2xl ${
            drawerOpen ? 'translate-x-0 opacity-100' : '-translate-x-full opacity-0'
          }`}
        >
          {content}
        </aside>
      </div>

      <ExternalSessionsModal
        open={externalOpen}
        homeDir={homeDir}
        onClose={() => setExternalOpen(false)}
        onImported={(sid) => {
          onRefresh();
          onSelectSession(sid);
          onCloseDrawer();
        }}
      />

      {/* Click-away layer for context menus; sits above chat content but below the menu itself */}
      {(menu || projectMenu) && (
        <div
          className="fixed inset-0 z-[45]"
          onClick={() => {
            setMenu(null);
            setProjectMenu(null);
          }}
        />
      )}
    </>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] transition ${
        danger
          ? 'text-red-400 hover:bg-red-500/15'
          : 'text-zinc-200 hover:bg-white/10'
      }`}
    >
      <span className={danger ? 'text-red-400' : 'text-zinc-400'}>{icon}</span>
      {label}
    </button>
  );
}
