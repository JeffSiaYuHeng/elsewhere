import { useEffect, useRef, useState } from 'react';
import { Activity, FileDiff, GitBranch, Terminal, Wrench, X } from 'lucide-react';
import type { AdapterInfo, AssistantMessage, RunPhase, SessionDetail, ToolBlockData } from '../types';
import { api, shortPath } from '../api';
import { tr } from '../i18n';

function toolDetail(t: ToolBlockData, homeDir?: string): string {
  const a = t.args || {};
  if (typeof a.command === 'string') return a.command;
  if (typeof a.cmd === 'string') return a.cmd;
  if (typeof a.path === 'string') return shortPath(a.path, homeDir);
  if (typeof a.file_path === 'string') return shortPath(a.file_path, homeDir);
  const keys = Object.keys(a);
  return keys.length ? JSON.stringify(a) : '';
}

const PERMISSION_FLAGS: Record<string, Record<string, string>> = {
  copilot: {
    ask: tr('无授权参数（需确认的请求直接拒绝）', 'No auth flags (confirmation requests are denied)'),
    auto: '--allow-all-tools --assisted-approval',
    full: '--allow-all',
  },
  claude: {
    ask: '--permission-mode manual --permission-prompts none',
    auto: '--permission-mode auto --permission-prompts none',
    full: '--dangerously-skip-permissions',
  },
  codex: {
    ask: '-s read-only',
    auto: '--approve-for-me',
    full: '--dangerously-bypass-approvals-and-sandbox',
  },
  pi: {
    ask: '--exclude-tools bash,edit,write',
    auto: tr('默认工具权限', 'Default tool permissions'),
    full: tr('默认工具权限', 'Default tool permissions'),
  },
};

function permissionInfo(mode?: string): { label: string; cls: string; hint: string } {
  if (mode === 'full') {
    return { label: 'Full access', cls: 'text-red-300', hint: tr('跳过审批与沙箱', 'Skip approvals and sandbox') };
  }
  if (mode === 'auto') {
    return { label: 'Auto approve', cls: 'text-blue-300', hint: tr('自动审批 / 沙箱内执行', 'Auto approve / run in sandbox') };
  }
  return { label: 'Ask', cls: 'text-amber-300', hint: tr('仅只读操作，其余拒绝', 'Read-only operations only, everything else denied') };
}

function phaseLabel(phase: RunPhase | null | undefined, streaming: boolean): { text: string; cls: string } {  if (phase === 'running_tool') return { text: tr('正在运行工具', 'Running tool'), cls: 'border-blue-400/35 bg-blue-500/15 text-blue-200' };
  if (phase === 'answering') return { text: tr('正在回答', 'Answering'), cls: 'border-blue-400/35 bg-blue-500/15 text-blue-200' };
  if (phase === 'waiting_input') return { text: tr('等待你的输入', 'Waiting for your input'), cls: 'border-amber-400/40 bg-amber-500/15 text-amber-200' };
  if (phase === 'waiting' || phase === 'sent' || streaming) return { text: tr('等待响应', 'Waiting for response'), cls: 'border-amber-400/30 bg-amber-500/10 text-amber-200' };
  if (phase === 'interrupted') return { text: tr('已中断', 'Interrupted'), cls: 'border-amber-400/35 bg-amber-500/15 text-amber-200' };
  if (phase === 'failed') return { text: tr('执行失败', 'Failed'), cls: 'border-red-400/35 bg-red-500/15 text-red-200' };
  if (phase === 'completed') return { text: tr('已完成', 'Completed'), cls: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200' };
  return { text: tr('空闲', 'Idle'), cls: 'border-white/15 bg-white/5 text-zinc-300' };
}

export function RunDetailsPanel({
  open,
  onClose,
  returnFocusRef,
  session,
  adapter,
  streaming,
  connState,
  homeDir,
  onOpenChanges,
}: {
  open: boolean;
  onClose: () => void;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
  session: SessionDetail | null;
  adapter: AdapterInfo | null;
  streaming: boolean;
  connState: 'connected' | 'reconnecting' | 'offline';
  homeDir?: string;
  onOpenChanges?: () => void;
}) {
  const [changes, setChanges] = useState<{
    isGit: boolean;
    files: { path: string; additions: number | null; deletions: number | null; untracked: boolean }[];
  } | null>(null);
  useEffect(() => {
    if (!open || !session?.id) return;
    let alive = true;
    api
      .changes(session.id)
      .then((c) => {
        if (alive) setChanges({ isGit: c.isGit, files: c.files });
      })
      .catch(() => {
        if (alive) setChanges(null);
      });
    return () => {
      alive = false;
    };
  }, [open, session?.id, session?.messages?.length]);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const prevOpenRef = useRef(false);

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      closeBtnRef.current?.focus();
    } else if (!open && prevOpenRef.current) {
      returnFocusRef.current?.focus();
    }
    prevOpenRef.current = open;
  }, [open, returnFocusRef]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const latestAsst: AssistantMessage | null = session
    ? ([...session.messages].reverse().find((m) => m.role === 'assistant') as AssistantMessage | undefined) || null
    : null;

  const tools: ToolBlockData[] = latestAsst
    ? (latestAsst.blocks || []).filter((b): b is ToolBlockData => b.type === 'tool')
    : [];
  const logs = latestAsst?.logs || [];
  const phase = phaseLabel(latestAsst?.runPhase || session?.runPhase, streaming);
  const caps = adapter?.capabilities;

  const panelBody = (
    <div className="flex h-full flex-col bg-[#08090c] text-[#eceef2]">
      <div className="safe-top flex min-h-[54px] shrink-0 items-center justify-between gap-2 border-b border-white/10 px-3.5 pb-2.5">
        <div className="flex items-center gap-2 text-[14px] font-medium">
          <Activity className="h-4 w-4 text-zinc-400" />
          <span>{tr('运行详情', 'Run details')}</span>
        </div>
        <button
          ref={closeBtnRef}
          type="button"
          onClick={onClose}
          aria-label="Close run details"
          className="grid h-9 w-9 place-items-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <X className="h-[18px] w-[18px]" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-3.5 py-3.5 text-[12.5px]">
        {/* Status Row */}
        <div className="rounded-xl border border-white/10 bg-[#101217] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-zinc-400">{tr('任务状态', 'Task status')}</span>
            <span className={`rounded-full border px-2 py-0.5 text-[11.5px] font-medium ${phase.cls}`}>
              {phase.text}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2">
            <span className="text-zinc-400">{tr('页面连接', 'Page connection')}</span>
            <span
              className={`inline-flex items-center gap-1.5 text-[12px] ${
                connState === 'connected'
                  ? 'text-emerald-300'
                  : connState === 'reconnecting'
                    ? 'text-amber-300'
                    : 'text-red-300'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  connState === 'connected'
                    ? 'bg-emerald-400'
                    : connState === 'reconnecting'
                      ? 'animate-pulse bg-amber-400'
                      : 'bg-red-400'
                }`}
              />
              {connState === 'connected'
                ? tr('已连接', 'Connected')
                : connState === 'reconnecting'
                  ? tr('正在重连', 'Reconnecting')
                  : tr('已断开', 'Disconnected')}
            </span>
          </div>
        </div>

        {session?.runSummary?.text && (
          <div className="rounded-xl border border-emerald-400/15 bg-emerald-500/5 p-3">
            <div className="text-[11px] font-medium uppercase tracking-wider text-emerald-300/80">
              {tr('本轮改了什么', 'What changed this turn')}
            </div>
            <div className="mt-1 leading-relaxed text-zinc-200">{session.runSummary.text}</div>
          </div>
        )}

        {/* Identifiers */}
        <div className="space-y-2 rounded-xl border border-white/10 bg-[#101217] p-3">
          <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            {tr('会话与执行标识', 'Session & run identifiers')}
          </div>
          <dl className="space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <dt className="shrink-0 text-zinc-500">Provider</dt>
              <dd className="truncate font-mono text-zinc-200">
                {adapter?.label || session?.cli || '—'} · {session?.model || '—'}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-2">
              <dt className="shrink-0 text-zinc-500">{tr('权限', 'Permission')}</dt>
              <dd className="truncate text-right">
                <span className={permissionInfo(session?.permissionMode).cls}>
                  {permissionInfo(session?.permissionMode).label}
                </span>
                <span className="ml-1.5 text-[11px] text-zinc-500">
                  {permissionInfo(session?.permissionMode).hint}
                </span>
              </dd>
            </div>
            <div className="flex items-start justify-between gap-2">
              <dt className="shrink-0 text-zinc-500">{tr('启动参数', 'Launch flags')}</dt>
              <dd className="truncate text-right font-mono text-[10.5px] text-zinc-400">
                {PERMISSION_FLAGS[session?.cli || '']?.[session?.permissionMode || 'ask'] || '—'}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-2">
              <dt className="shrink-0 text-zinc-500">{tr('工作目录', 'Working directory')}</dt>
              <dd className="truncate font-mono text-zinc-300">
                {shortPath(session?.cwd, homeDir)}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-2">
              <dt className="shrink-0 text-zinc-500">Conversation</dt>
              <dd className="truncate font-mono text-[11px] text-zinc-400">
                {session?.id ? session.id.slice(0, 12) : tr('未创建', 'Not created')}
              </dd>
            </div>
            {(latestAsst?.runId || session?.activeRunId) && (
              <div className="flex items-start justify-between gap-2">
                <dt className="shrink-0 text-zinc-500">Run ID</dt>
                <dd className="truncate font-mono text-[11px] text-zinc-400">
                  {(latestAsst?.runId || session?.activeRunId || '').slice(0, 12)}
                </dd>
              </div>
            )}
            {(session?.providerSessionId || latestAsst?.providerSessionId) && (
              <div className="flex items-start justify-between gap-2">
                <dt className="shrink-0 text-zinc-500">Provider Session</dt>
                <dd className="truncate font-mono text-[11px] text-zinc-400">
                  {(session?.providerSessionId || latestAsst?.providerSessionId || '').slice(0, 16)}
                </dd>
              </div>
            )}
            {session?.branchedFrom && (
              <div className="flex items-center gap-1.5 pt-1 text-[11.5px] text-blue-300">
                <GitBranch className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{tr('分支自 ', 'Branched from ')}{session.branchedFrom.slice(0, 8)}</span>
              </div>
            )}
            {typeof latestAsst?.durationMs === 'number' && (
              <div className="flex items-start justify-between gap-2">
                <dt className="shrink-0 text-zinc-500">{tr('耗时', 'Duration')}</dt>
                <dd className="font-mono text-zinc-300">{(latestAsst.durationMs / 1000).toFixed(1)}s</dd>
              </div>
            )}
          </dl>
        </div>

        {/* Working tree changes */}
        {changes && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-[#101217] p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              <FileDiff className="h-3.5 w-3.5" />
              <span>{tr('未提交改动', 'Uncommitted changes')}</span>
            </div>
            {!changes.isGit ? (
              <div className="text-[12px] text-zinc-500">{tr('当前工作目录不是 Git 仓库', 'Working directory is not a git repository')}</div>
            ) : changes.files.length === 0 ? (
              <div className="text-[12px] text-zinc-500">{tr('工作区是干净的', 'Working tree is clean')}</div>
            ) : (
              <>
                <div className="space-y-1">
                  {changes.files.slice(0, 6).map((f) => (
                    <div key={f.path} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-zinc-300">{f.path}</span>
                      {f.untracked ? (
                        <span className="shrink-0 text-[11px] text-emerald-300">{tr('新文件', 'new')}</span>
                      ) : (
                        <span className="shrink-0 font-mono text-[11px] text-zinc-500">
                          <span className="text-emerald-300">+{f.additions ?? 0}</span>{' '}
                          <span className="text-red-300">-{f.deletions ?? 0}</span>
                        </span>
                      )}
                    </div>
                  ))}
                  {changes.files.length > 6 && (
                    <div className="text-[11px] text-zinc-500">
                      {tr(`还有 ${changes.files.length - 6} 个文件`, `${changes.files.length - 6} more file(s)`)}
                    </div>
                  )}
                </div>
                {onOpenChanges && (
                  <button
                    type="button"
                    onClick={onOpenChanges}
                    className="w-full rounded-lg border border-white/15 py-1.5 text-[12px] text-zinc-300 transition hover:bg-white/10"
                  >
                    {tr('审阅 / 回退改动', 'Review / revert changes')}
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {/* Honest Provider Capabilities */}
        {caps && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-[#101217] p-3">
            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              {tr('当前 Provider 能力 (', 'Current provider capabilities (')}{adapter?.transport || 'cli'})
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300">
                {tr('停止：', 'Stop: ')}{caps.stop === 'detach' ? tr('仅停止接收', 'Stop receiving only') : tr('可取消进程', 'Process can be cancelled')}
              </span>
              {caps.sessionResume && (
                <span className="rounded-md border border-emerald-400/20 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300">
                  {tr('恢复上游会话', 'Resume upstream session')}
                </span>
              )}
              {caps.tools && (
                <span className="rounded-md border border-blue-400/20 bg-blue-500/10 px-2 py-0.5 text-[11px] text-blue-300">
                  {tr('工具事件', 'Tool events')}
                </span>
              )}
              <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-zinc-400">
                {tr('交互审批：', 'Interactive approval: ')}{caps.interactiveInput ? tr('支持', 'Supported') : tr('不支持 (非交互)', 'Not supported (non-interactive)')}
              </span>
              <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-zinc-400">
                {tr('附件：', 'Attachments: ')}{caps.attachments ? tr('支持', 'Supported') : tr('不支持', 'Not supported')}
              </span>
            </div>
          </div>
        )}

        {/* Tool Activity (only rendered when tools actually ran) */}
        {tools.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-[#101217] p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              <Wrench className="h-3.5 w-3.5" />
              <span>{tr('工具活动 (', 'Tool activity (')}{tools.length})</span>
            </div>
            <div className="space-y-1.5">
              {tools.map((t) => (
                <div
                  key={t.id}
                  className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[12px] text-zinc-200">{t.name}</span>
                    <span
                      className={`text-[11px] ${
                        t.status === 'running'
                          ? 'text-blue-300'
                          : t.isError
                            ? 'text-red-300'
                            : 'text-emerald-300'
                      }`}
                    >
                      {t.status === 'running' ? tr('运行中', 'Running') : t.isError ? tr('出错', 'Error') : tr('完成', 'Done')}
                    </span>
                  </div>
                  {(() => {
                    const detail = toolDetail(t, homeDir);
                    return detail ? (
                      <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-500">
                        {detail}
                      </div>
                    ) : null;
                  })()}
                  {t.output && (
                    <pre className="mt-1.5 max-h-28 overflow-auto rounded bg-black/60 p-1.5 font-mono text-[11px] text-zinc-400">
                      {t.output.slice(0, 1200)}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Process / Stderr Logs (only rendered when real logs exist) */}
        {logs.length > 0 && (
          <div className="space-y-2 rounded-xl border border-white/10 bg-[#101217] p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              <Terminal className="h-3.5 w-3.5" />
              <span>{tr('运行日志 (', 'Run logs (')}{logs.length})</span>
            </div>
            <pre className="max-h-56 overflow-auto rounded-lg bg-black/70 p-2 font-mono text-[11px] leading-relaxed text-zinc-300">
              {logs.map((l) => `[${l.stream}] ${l.text}`).join('\n')}
            </pre>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop 3rd column on >= 1280px when open */}
      {open && (
        <aside className="hidden h-full w-[330px] shrink-0 border-l border-white/10 xl:block">
          {panelBody}
        </aside>
      )}

      {/* Drawer on < 1280px */}
      <div
        className={`fixed inset-0 z-40 xl:hidden ${
          open ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        aria-hidden={!open}
        inert={!open ? true : undefined}
      >
        <div
          onClick={onClose}
          className={`fixed inset-0 bg-black/65 transition-opacity duration-200 ${
            open ? 'opacity-100' : 'opacity-0'
          }`}
        />
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Run details panel"
          className={`drawer-panel fixed inset-y-0 right-0 z-50 w-[min(340px,88vw)] border-l border-white/15 shadow-2xl ${
            open ? 'translate-x-0 opacity-100' : 'translate-x-full opacity-0'
          }`}
        >
          {panelBody}
        </aside>
      </div>
    </>
  );
}
