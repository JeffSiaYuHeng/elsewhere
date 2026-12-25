import { useCallback, useEffect, useState } from 'react';
import { Check, GitBranch, GitMerge, Terminal, Trash2 } from 'lucide-react';
import type { SessionDetail } from '../types';
import { copyToClipboard } from '../api';
import { tr } from '../i18n';

interface WorktreeStatus {
  dirtyCount?: number;
  dirty?: boolean;
  branch?: string;
  ahead?: number;
}

function buildCliResumeCommand(session: SessionDetail): string | null {
  const sid = session.providerSessionId?.trim();
  if (!sid) return null;
  const cwd = session.cwd || '~';
  const cdPart = `cd ${JSON.stringify(cwd)} && `;
  switch (session.cli) {
    case 'claude':
      return `${cdPart}claude --resume ${sid}`;
    case 'codex':
      return `${cdPart}codex exec resume ${sid}`;
    case 'antigravity':
      return `${cdPart}agy --resume ${sid}`;
    case 'pi':
      return `${cdPart}pi --session ${sid}`;
    case 'copilot':
      return `${cdPart}gh copilot --resume ${sid}`;
    default:
      return `${cdPart}${session.cli} --resume ${sid}`;
  }
}

export function WorktreeBar({
  session,
  streaming,
  onSessionRefresh,
}: {
  session: SessionDetail | null;
  streaming: boolean;
  onSessionRefresh?: () => void;
}) {
  const wt = session?.worktree || null;
  const resumeCmd = session ? buildCliResumeCommand(session) : null;

  const [status, setStatus] = useState<WorktreeStatus | null>(null);
  const [busy, setBusy] = useState<'merge' | 'cleanup' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedCli, setCopiedCli] = useState(false);

  const fetchStatus = useCallback(async () => {
    if (!session?.id || !wt) {
      setStatus(null);
      return;
    }
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(session.id)}/worktree/status`, {
        credentials: 'same-origin',
      });
      if (!res.ok) return;
      const data = await res.json();
      const st = data?.status || {};
      const files = Array.isArray(st.files)
        ? st.files.length
        : typeof st.dirtyCount === 'number'
          ? st.dirtyCount
          : 0;
      setStatus({
        dirtyCount: files,
        dirty: Boolean(st.dirty || files > 0),
        branch: st.branch || wt.branch,
        ahead: typeof st.ahead === 'number' ? st.ahead : undefined,
      });
    } catch {
      // ignore transient status poll failures
    }
  }, [session?.id, wt]);

  useEffect(() => {
    setFeedback(null);
    if (!wt) {
      setStatus(null);
      return;
    }
    void fetchStatus();
  }, [wt, streaming, fetchStatus]);

  if (!session || (!wt && !resumeCmd)) return null;

  const onCopyCli = async () => {
    if (!resumeCmd) return;
    if (await copyToClipboard(resumeCmd)) {
      setCopiedCli(true);
      window.setTimeout(() => setCopiedCli(false), 1600);
    }
  };

  const onMerge = async () => {
    if (!session?.id || !wt || busy || streaming) return;
    const ok = window.confirm(
      tr(
        `将隔离分支 ${wt.branch} 合并回主分支并清理该 Worktree？`,
        `Merge isolated branch ${wt.branch} into main and clean up this worktree?`,
      ),
    );
    if (!ok) return;
    setBusy('merge');
    setFeedback(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(session.id)}/worktree/merge`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commitMessage: `elsewhere: merge ${wt.branch}`,
          deleteAfter: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setFeedback({
        kind: 'ok',
        text: tr('已合并到主分支并清理 Worktree', 'Merged into main & cleaned up'),
      });
      onSessionRefresh?.();
    } catch (err) {
      setFeedback({ kind: 'err', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const onCleanup = async () => {
    if (!session?.id || !wt || busy || streaming) return;
    const ok = window.confirm(
      tr(
        `放弃未合并的更改并删除 Worktree (${wt.branch})？`,
        `Discard unmerged changes and delete worktree (${wt.branch})?`,
      ),
    );
    if (!ok) return;
    setBusy('cleanup');
    setFeedback(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(session.id)}/worktree/cleanup`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true, deleteBranch: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setFeedback({
        kind: 'ok',
        text: tr('Worktree 已清理', 'Worktree removed'),
      });
      onSessionRefresh?.();
    } catch (err) {
      setFeedback({ kind: 'err', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="shrink-0 border-b border-white/[0.06] bg-[#080808]/90 px-3 py-1.5 backdrop-blur-md sm:px-5">
      <div className="mx-auto flex w-full max-w-[760px] flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {wt && (
            <>
              <span className="inline-flex min-w-0 items-center gap-1.5 rounded-[8px] border border-white/[0.08] bg-[#101010] px-2 py-1 font-mono text-[11.5px] text-zinc-200">
                <GitBranch className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span className="max-w-[180px] truncate">{wt.branch}</span>
                {status && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                      status.dirty
                        ? 'bg-amber-400/15 text-amber-300'
                        : 'bg-emerald-400/15 text-emerald-300'
                    }`}
                  >
                    {status.dirty
                      ? tr(`${status.dirtyCount || 1} 处变更`, `${status.dirtyCount || 1} dirty`)
                      : tr('干净', 'clean')}
                  </span>
                )}
              </span>

              <button
                type="button"
                disabled={Boolean(busy) || streaming}
                onClick={onMerge}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-white px-2.5 py-1 text-[11.5px] font-medium text-black transition hover:bg-zinc-200 disabled:opacity-45"
                title={tr('提交并合并到主分支', 'Commit & merge into main')}
              >
                <GitMerge className="h-3.5 w-3.5" />
                <span>
                  {busy === 'merge' ? tr('合并中…', 'Merging…') : tr('合并到主分支', 'Merge to Main')}
                </span>
              </button>

              <button
                type="button"
                disabled={Boolean(busy) || streaming}
                onClick={onCleanup}
                className="inline-flex items-center gap-1 rounded-[8px] border border-white/[0.08] bg-[#101010] px-2 py-1 text-[11.5px] text-zinc-400 transition hover:border-red-400/30 hover:text-red-300 disabled:opacity-45"
                title={tr('删除隔离 Worktree', 'Remove isolated worktree')}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {busy === 'cleanup' ? tr('清理中…', 'Cleaning…') : tr('清理', 'Clean Up')}
                </span>
              </button>
            </>
          )}
          {feedback && (
            <span
              className={`text-[11.5px] ${
                feedback.kind === 'ok' ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {feedback.text}
            </span>
          )}
        </div>

        {resumeCmd && (
          <button
            type="button"
            onClick={onCopyCli}
            title={resumeCmd}
            className={`inline-flex items-center gap-1.5 rounded-[8px] border px-2.5 py-1 font-mono text-[11px] transition ${
              copiedCli
                ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
                : 'border-white/[0.08] bg-[#101010] text-zinc-400 hover:border-white/15 hover:text-zinc-200'
            }`}
          >
            {copiedCli ? <Check className="h-3 w-3" /> : <Terminal className="h-3 w-3" />}
            <span>{copiedCli ? tr('已复制 CLI 接力命令', 'CLI Resume Copied') : tr('桌面终端接力', 'CLI Resume')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
