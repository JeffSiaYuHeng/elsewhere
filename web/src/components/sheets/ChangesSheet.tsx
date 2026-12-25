import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  Check,
  Clock,
  Folder,
  GitBranch as GitBranchIcon,
  Hand,
  Info,
  ListOrdered,
  Mic,
  Play,
  Settings as SettingsIcon,
  ShieldAlert,
  ShieldCheck,
  Timer,
  Trash2,
  User,
  Wrench,
} from 'lucide-react';
import type {
  AdapterInfo,
  AppSettings,
  PermissionMode,
  PublicHook,
  ScheduleEntry,
  TimelineEntry,
  WorktreeInfo,
} from '../../types';
import { api, copyToClipboard, shortPath } from '../../api';
import { tr } from '../../i18n';

import { SheetShell } from './SheetShared';

export function ChangesSheet({
  open,
  onClose,
  sessionId,
}: {
  open: boolean;
  onClose: () => void;
  sessionId: string | null;
}) {
  const [data, setData] = useState<{
    isGit: boolean;
    branch: string | null;
    files: {
      path: string;
      status: string;
      untracked: boolean;
      additions: number | null;
      deletions: number | null;
    }[];
    stat: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [diff, setDiff] = useState<{ path: string; text: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    if (!sessionId) return;
    setError(null);
    try {
      setData(await api.changes(sessionId));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    if (!open || !sessionId) return;
    setData(null);
    setActive(null);
    setDiff(null);
    setConfirming(null);
    void load();
  }, [open, sessionId]);

  const openDiff = async (filePath: string) => {
    if (!sessionId) return;
    if (active === filePath) {
      setActive(null);
      return;
    }
    setActive(filePath);
    setDiff(null);
    try {
      const res = await api.fileDiff(sessionId, filePath);
      setDiff({ path: filePath, text: res.diff || '' });
    } catch (err) {
      setDiff({ path: filePath, text: `错误：${(err as Error).message}` });
    }
  };

  const doRevert = async (filePath: string) => {
    if (!sessionId) return;
    setBusy(filePath);
    try {
      await api.revertFile(sessionId, filePath, true);
      setConfirming(null);
      setActive(null);
      setDiff(null);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <SheetShell open={open} onClose={onClose} title={tr('审阅改动', 'Review changes')}>
      {error && (
        <div className="rounded-xl border border-red-400/20 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">
          {error}
        </div>
      )}
      {!error && data === null && (
        <div className="py-8 text-center text-[12.5px] text-zinc-500">{tr('加载中…', 'Loading…')}</div>
      )}
      {data && !data.isGit && (
        <div className="py-8 text-center text-[12.5px] text-zinc-500">
          {tr('当前工作目录不是 Git 仓库，无法审阅改动。', 'This working directory is not a git repository.')}
        </div>
      )}
      {data && data.isGit && data.files.length === 0 && (
        <div className="py-8 text-center text-[12.5px] text-zinc-500">
          {tr('工作区是干净的，没有未提交的改动。', 'The working tree is clean.')}
        </div>
      )}
      {data && data.isGit && data.files.length > 0 && (
        <>
          <div className="flex items-center justify-between text-[12px] text-zinc-500">
            <span className="font-mono">{data.branch || '—'}</span>
            <span>{tr(`${data.files.length} 个文件`, `${data.files.length} file(s)`)}</span>
          </div>
          <div className="max-h-[58vh] overflow-y-auto">
            <div className="flex flex-col gap-1.5">
              {data.files.map((f) => {
                const statusColor =
                  f.status === '??'
                    ? 'text-emerald-300'
                    : f.status.includes('D')
                      ? 'text-red-300'
                      : 'text-amber-300';
                return (
                  <div key={f.path} className="rounded-xl border border-white/10 bg-[#16181d]">
                    <button
                      type="button"
                      onClick={() => void openDiff(f.path)}
                      className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
                    >
                      <span className={`w-6 shrink-0 font-mono text-[11px] ${statusColor}`}>{f.status}</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-zinc-200">{f.path}</span>
                      {f.untracked ? (
                        <span className="shrink-0 text-[11px] text-emerald-300">{tr('新文件', 'new')}</span>
                      ) : (
                        <span className="shrink-0 font-mono text-[11px] text-zinc-500">
                          <span className="text-emerald-300">+{f.additions ?? 0}</span>{' '}
                          <span className="text-red-300">-{f.deletions ?? 0}</span>
                        </span>
                      )}
                      <span className="shrink-0 text-[11px] text-zinc-500">{active === f.path ? '▾' : '▸'}</span>
                    </button>
                    {active === f.path && (
                      <div className="border-t border-white/10 px-3 py-2">
                        {diff?.path === f.path ? (
                          <pre className="m-0 max-h-[34vh] overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-zinc-300">
                            {diff.text || tr('（空 diff）', '(empty diff)')}
                          </pre>
                        ) : (
                          <div className="text-[11.5px] text-zinc-500">{tr('读取 diff…', 'Loading diff…')}</div>
                        )}
                        <div className="mt-2 flex items-center justify-end gap-2">
                          {f.untracked ? (
                            <span className="text-[11px] text-zinc-500">
                              {tr('未跟踪的新文件不支持回退', 'Untracked files cannot be reverted')}
                            </span>
                          ) : confirming === f.path ? (
                            <>
                              <span className="text-[11.5px] text-amber-300">
                                {tr('确认要丢弃这个文件的改动？', 'Discard changes in this file?')}
                              </span>
                              <button
                                type="button"
                                onClick={() => setConfirming(null)}
                                className="rounded-lg border border-white/15 px-2 py-1 text-[11.5px] text-zinc-300"
                              >
                                {tr('取消', 'Cancel')}
                              </button>
                              <button
                                type="button"
                                disabled={busy === f.path}
                                onClick={() => void doRevert(f.path)}
                                className="rounded-lg bg-red-500 px-2 py-1 text-[11.5px] font-medium text-white disabled:opacity-50"
                              >
                                {busy === f.path ? tr('回退中…', 'Reverting…') : tr('确认回退', 'Revert')}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirming(f.path)}
                              className="rounded-lg border border-red-400/25 px-2 py-1 text-[11.5px] text-red-300 hover:bg-red-500/10"
                            >
                              {tr('回退此文件', 'Revert file')}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {data.stat && (
            <details className="text-[11.5px] text-zinc-500">
              <summary className="cursor-pointer">{tr('变更统计', 'Diff stat')}</summary>
              <pre className="m-0 mt-1 max-h-[24vh] overflow-auto whitespace-pre-wrap font-mono text-[11px] text-zinc-400">
                {data.stat}
              </pre>
            </details>
          )}
        </>
      )}
    </SheetShell>
  );
}
