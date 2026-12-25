import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  ChevronRight,
  Clock,
  Cpu,
  Folder,
  HardDrive,
  ListOrdered,
  RefreshCw,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import type { MissionControlData, MissionRun, RunPhase } from '../types';
import { api, relTime, shortPath } from '../api';
import { tr } from '../i18n';

const PHASE_STYLE: Record<string, string> = {
  sent: 'bg-sky-400/15 text-sky-300',
  waiting: 'bg-sky-400/15 text-sky-300',
  answering: 'bg-blue-400/15 text-blue-300',
  running_tool: 'bg-blue-400/15 text-blue-300',
  waiting_input: 'bg-amber-400/15 text-amber-200',
  completed: 'bg-emerald-400/15 text-emerald-300',
  interrupted: 'bg-orange-400/15 text-orange-300',
  failed: 'bg-red-400/15 text-red-300',
};

const PHASE_LABEL: Record<RunPhase, [string, string]> = {
  sent: ['已发送', 'Sent'],
  waiting: ['等待响应', 'Waiting'],
  answering: ['生成中', 'Answering'],
  running_tool: ['执行工具', 'Tool'],
  waiting_input: ['等待输入', 'Needs input'],
  completed: ['已完成', 'Completed'],
  interrupted: ['已中断', 'Interrupted'],
  failed: ['失败', 'Failed'],
};

function phaseLabel(phase: string | null): string {
  if (!phase) return tr('运行中', 'Running');
  const pair = PHASE_LABEL[phase as RunPhase];
  return pair ? tr(pair[0], pair[1]) : phase;
}

function elapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

function until(ts: number | null, now: number): string {
  if (!ts) return tr('未排期', 'Not scheduled');
  const diff = ts - now;
  if (diff <= 0) return tr('即将执行', 'Due now');
  return tr(`${elapsed(diff)} 后`, `in ${elapsed(diff)}`);
}

function mb(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes)) return '—';
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function gb(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes)) return '—';
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function permissionLabel(mode: MissionRun['permissionMode']): string {
  return mode === 'full' ? 'Full' : mode === 'auto' ? 'Auto' : 'Ask';
}

function Section({
  icon,
  title,
  count,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-4 first:mt-0">
      <div className="mb-1.5 flex items-center gap-1.5 px-0.5 text-[11.5px] font-medium uppercase tracking-wider text-zinc-500">
        {icon}
        <span>{title}</span>
        {typeof count === 'number' && <span className="tabular-nums">· {count}</span>}
      </div>
      <div className="flex flex-col gap-1.5">{children}</div>
    </section>
  );
}

function Empty({ label }: { label: string }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-3 text-[12.5px] text-zinc-600">
      {label}
    </div>
  );
}

export function MissionControl({
  open,
  onClose,
  onOpenSession,
  hostname,
  homeDir,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSession: (sessionId: string, messageId?: string) => void;
  hostname?: string;
  homeDir?: string;
}) {
  const [data, setData] = useState<MissionControlData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setRefreshing(true);
    try {
      const res = await api.getMissionControl(ac.signal);
      setData(res);
      setError(null);
      setNow(Date.now());
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setError((err as Error).message);
    } finally {
      if (!ac.signal.aborted) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }
    closeRef.current?.focus();
    setNow(Date.now());
    void load();
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 5000);
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, load, onClose]);

  if (!open) return null;

  const stats = data?.stats;
  const runs = data?.runs || [];
  const queues = data?.queues || [];
  const failures = data?.failures || [];
  const schedules = data?.schedules || [];
  const approvals = data?.approvals || [];
  const externalAgents = data?.externalAgents || [];
  const health = data?.health;

  const decide = async (approvalId: string, decision: 'approve' | 'reject') => {
    if (busyApprovalId) return;
    setBusyApprovalId(approvalId);
    try {
      await api.resolveApproval(approvalId, decision);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyApprovalId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tr('任务控制台', 'Mission Control')}
      className="fixed inset-0 z-[70] flex flex-col bg-[#07080a] text-[#eceef2]"
    >
      <header className="safe-top flex min-h-[54px] shrink-0 items-center gap-1.5 border-b border-white/10 bg-black/95 px-2.5 pb-2.5 backdrop-blur-md sm:px-4">
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={tr('关闭任务控制台', 'Close Mission Control')}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-zinc-300 hover:bg-white/10 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2 px-1">
          <Activity className="h-4 w-4 shrink-0 text-sky-400" />
          <h1 className="truncate text-[15.5px] font-medium">{tr('任务控制台', 'Mission Control')}</h1>
          <span className="hidden items-center gap-1 rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-zinc-400 sm:inline-flex">
            <span
              className={`h-1.5 w-1.5 rounded-full ${runs.length > 0 ? 'animate-pulse bg-amber-400' : 'bg-emerald-400'}`}
            />
            {runs.length}/{health?.maxConcurrentRuns ?? '—'}
          </span>
        </div>
        {data && (
          <span className="hidden text-[11px] tabular-nums text-zinc-600 sm:block">
            {tr('更新于', 'updated')} {relTime(data.now)}
          </span>
        )}
        <button
          type="button"
          onClick={() => void load()}
          aria-label={tr('刷新', 'Refresh')}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <RefreshCw className={`h-[17px] w-[17px] ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </header>

      <div className="safe-bottom flex-1 overflow-y-auto px-3 py-3 sm:px-5">
        {error && (
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-red-400/25 bg-red-400/10 px-3 py-2 text-[12.5px] text-red-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              {tr('无法获取控制台数据：', 'Failed to load Mission Control: ')}
              {error}
            </span>
            <button type="button" onClick={() => void load()} className="shrink-0 text-red-100 underline">
              {tr('重试', 'Retry')}
            </button>
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-7">
          {[
            [tr('运行中', 'Running'), stats?.running ?? 0],
            [tr('待审批', 'Approvals'), stats?.pendingApprovals ?? 0],
            [tr('排队消息', 'Queued'), stats?.queued ?? 0],
            [tr('24h 失败', '24h failures'), stats?.failures24h ?? 0],
            [tr('未读', 'Unread'), stats?.unread ?? 0],
            [tr('会话', 'Sessions'), stats?.sessions ?? 0],
            [tr('计划任务', 'Schedules'), stats?.schedulesEnabled ?? 0],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-2.5 py-2">
              <div className="text-[10.5px] uppercase tracking-wider text-zinc-500">{label}</div>
              <div className="mt-0.5 text-[18px] font-semibold tabular-nums text-zinc-100">{value}</div>
            </div>
          ))}
        </div>

        <div className="mt-4">
          <Section
            icon={<ShieldAlert className="h-3.5 w-3.5 text-amber-300" />}
            title={tr('待审批', 'Approvals')}
            count={approvals.length}
          >
            {approvals.length === 0 ? (
              <Empty label={tr('没有等待批准的工具调用', 'No tool calls awaiting approval')} />
            ) : (
              approvals.map((a) => (
                <div
                  key={a.id}
                  className="rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2"
                >
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenSession(a.sessionId)}
                      className="min-w-0 flex-1 truncate text-left text-[13px] font-medium text-amber-50 hover:underline"
                    >
                      {a.title || tr('工具请求', 'Tool request')}
                    </button>
                    <span className="shrink-0 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-amber-200">
                      {a.kind || 'tool'}
                    </span>
                    <span className="shrink-0 text-[10.5px] tabular-nums text-amber-300/80">
                      {until(a.expiresAt, now)}
                    </span>
                  </div>
                  {a.preview && (
                    <div className="mt-1 truncate font-mono text-[11px] text-amber-100/70">{a.preview}</div>
                  )}
                  <div className="mt-1.5 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyApprovalId === a.id}
                      onClick={() => void decide(a.id, 'approve')}
                      className="h-7 rounded-lg bg-emerald-500/90 px-3 text-[12px] font-medium text-emerald-950 transition hover:bg-emerald-400 disabled:opacity-50"
                    >
                      {tr('批准', 'Approve')}
                    </button>
                    <button
                      type="button"
                      disabled={busyApprovalId === a.id}
                      onClick={() => void decide(a.id, 'reject')}
                      className="h-7 rounded-lg border border-red-400/40 bg-red-400/10 px-3 text-[12px] font-medium text-red-200 transition hover:bg-red-400/20 disabled:opacity-50"
                    >
                      {tr('拒绝', 'Deny')}
                    </button>
                  </div>
                </div>
              ))
            )}
          </Section>

          <Section
            icon={<Activity className="h-3.5 w-3.5" />}
            title={tr('运行中', 'Running')}
            count={runs.length}
          >
            {runs.length === 0 ? (
              <Empty label={tr('当前没有任务在运行', 'No runs in progress')} />
            ) : (
              runs.map((run) => (
                <button
                  key={run.runId}
                  type="button"
                  onClick={() => onOpenSession(run.sessionId)}
                  className="group w-full rounded-xl border border-white/[0.08] bg-[#0e0f12] px-3 py-2.5 text-left transition hover:border-white/15 hover:bg-[#14161c]"
                >
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-zinc-100">
                      {run.title || tr('新对话', 'New conversation')}
                    </span>
                    {run.autoResumed && (
                      <span className="shrink-0 rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-400">
                        {tr('自动恢复', 'auto')}
                      </span>
                    )}
                    {run.queueLength > 0 && (
                      <span className="inline-flex shrink-0 items-center gap-0.5 text-[10.5px] text-zinc-400">
                        <ListOrdered className="h-3 w-3" />
                        {run.queueLength}
                      </span>
                    )}
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] ${PHASE_STYLE[run.phase || ''] || 'bg-white/10 text-zinc-300'}`}
                    >
                      {phaseLabel(run.phase)}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-600 group-hover:text-zinc-300" />
                  </div>
                  {run.statusText && (
                    <div className="mt-1 truncate text-[12px] text-zinc-400">{run.statusText}</div>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-zinc-500">
                    <span className="inline-flex min-w-0 items-center gap-1 font-mono">
                      <Folder className="h-3 w-3 shrink-0" />
                      <span className="truncate">{shortPath(run.cwd, homeDir)}</span>
                    </span>
                    <span>{run.cli} · {run.model}</span>
                    <span>{permissionLabel(run.permissionMode)}</span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock className="h-3 w-3" />
                      {elapsed(now - run.startedAt)}
                    </span>
                  </div>
                </button>
              ))
            )}
          </Section>

          <Section
            icon={<Terminal className="h-3.5 w-3.5" />}
            title={tr('外部终端 Agent', 'External Terminal Agents')}
            count={externalAgents.length}
          >
            {externalAgents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.08] px-3 py-2.5 text-[12px] text-zinc-500">
                <div>{tr('暂无外部 CLI / IDE Agent 上报状态', 'No external CLI / IDE agents reporting')}</div>
                <div className="mt-1 font-mono text-[11px] text-zinc-600">
                  bin/elsewhere-hook working &quot;task&quot;
                </div>
              </div>
            ) : (
              externalAgents.map((ag) => {
                const st = ag.state || 'idle';
                const dotCls =
                  st === 'blocked' || st === 'waiting_approval'
                    ? 'bg-red-400'
                    : st === 'working'
                      ? 'bg-amber-400'
                      : 'bg-emerald-400';
                const badgeCls =
                  st === 'blocked' || st === 'waiting_approval'
                    ? 'bg-red-400/15 text-red-300'
                    : st === 'working'
                      ? 'bg-amber-400/15 text-amber-200'
                      : 'bg-emerald-400/15 text-emerald-300';
                return (
                  <div
                    key={ag.id}
                    className="taste-row rounded-xl border border-white/[0.08] bg-[#0c0c0c] px-3 py-2.5"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${dotCls} ${st === 'working' ? 'active-beacon' : ''}`}
                      />
                      <span className="shrink-0 rounded-md bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300">
                        {ag.agent}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-100">
                        {ag.title || ag.id}
                      </span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] ${badgeCls}`}>
                        {st}
                      </span>
                    </div>
                    {ag.detail && (
                      <div className="mt-1 truncate text-[12px] text-zinc-400">{ag.detail}</div>
                    )}
                    <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                      <span className="truncate font-mono">{shortPath(ag.cwd, homeDir)}</span>
                      <span className="shrink-0 tabular-nums">{relTime(ag.updatedAt)}</span>
                    </div>
                  </div>
                );
              })
            )}
          </Section>

          <Section
            icon={<ListOrdered className="h-3.5 w-3.5" />}
            title={tr('排队', 'Queued')}
            count={queues.length}
          >
            {queues.length === 0 ? (
              <Empty label={tr('没有排队的消息', 'No queued messages')} />
            ) : (
              queues.map((q) => (
                <button
                  key={q.sessionId}
                  type="button"
                  onClick={() => onOpenSession(q.sessionId)}
                  className="w-full rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-left transition hover:bg-white/[0.05]"
                >
                  <div className="flex items-center gap-2 text-[13px] text-zinc-200">
                    <span className="min-w-0 flex-1 truncate">{q.title || tr('新对话', 'New conversation')}</span>
                    <span className="shrink-0 rounded-full bg-amber-400/10 px-2 py-0.5 text-[10.5px] text-amber-200">
                      {q.count}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11.5px] text-zinc-500">
                    {q.preview.join(' · ')}
                  </div>
                </button>
              ))
            )}
          </Section>

          <Section
            icon={<CalendarClock className="h-3.5 w-3.5" />}
            title={tr('计划任务', 'Scheduled')}
            count={schedules.filter((s) => s.enabled).length}
          >
            {schedules.length === 0 ? (
              <Empty label={tr('还没有计划任务', 'No schedules yet')} />
            ) : (
              schedules.map((s) => (
                <div
                  key={s.id}
                  className={`flex items-center gap-2 rounded-xl border border-white/[0.07] px-3 py-2 ${
                    s.enabled ? 'bg-white/[0.02]' : 'bg-transparent opacity-55'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${s.enabled ? 'bg-emerald-400' : 'bg-zinc-600'}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] text-zinc-200">{s.name}</div>
                    <div className="truncate font-mono text-[11px] text-zinc-500">{s.cron} · {s.timezone}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-[11.5px] tabular-nums text-zinc-300">{until(s.nextRunAt, now)}</div>
                    {s.lastStatus && (
                      <div className="text-[10.5px] text-zinc-600">{s.lastStatus}</div>
                    )}
                  </div>
                  {s.lastSessionId && (
                    <button
                      type="button"
                      onClick={() => onOpenSession(s.lastSessionId!)}
                      aria-label={tr('打开上次运行', 'Open last run')}
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-white/10 hover:text-white"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </Section>

          <Section
            icon={<AlertTriangle className="h-3.5 w-3.5" />}
            title={tr('近 24 小时失败 / 中断', 'Failed / interrupted (24h)')}
            count={failures.length}
          >
            {failures.length === 0 ? (
              <Empty label={tr('过去 24 小时没有失败任务', 'No failures in the last 24h')} />
            ) : (
              failures.map((f) => (
                <button
                  key={`${f.sessionId}-${f.msgId}`}
                  type="button"
                  onClick={() => onOpenSession(f.sessionId, f.msgId)}
                  className="w-full rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-left transition hover:bg-white/[0.05]"
                >
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-zinc-200">
                      {f.title || tr('新对话', 'New conversation')}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] ${
                        f.phase === 'failed' ? 'bg-red-400/15 text-red-300' : 'bg-orange-400/15 text-orange-300'
                      }`}
                    >
                      {phaseLabel(f.phase)}
                    </span>
                    <span className="shrink-0 text-[10.5px] tabular-nums text-zinc-600">{relTime(f.ts)}</span>
                  </div>
                  {f.reason && <div className="mt-0.5 truncate text-[11.5px] text-zinc-500">{f.reason}</div>}
                </button>
              ))
            )}
          </Section>

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-white/[0.06] px-0.5 pb-1 pt-3 text-[11px] text-zinc-600">
            <span>{hostname || health?.hostname || 'jsyh'}</span>
            <span className="inline-flex items-center gap-1"><Cpu className="h-3 w-3" />{mb(health?.rssBytes)}</span>
            <span className="inline-flex items-center gap-1">
              <HardDrive className="h-3 w-3" />
              {health?.disk ? tr(`剩余 ${gb(health.disk.freeBytes)}`, `${gb(health.disk.freeBytes)} free`) : '—'}
            </span>
            <span>{tr('运行', 'uptime')} {elapsed((health?.uptimeSec || 0) * 1000)}</span>
            <span>max {health?.maxConcurrentRuns ?? '—'}</span>
            {health?.deploying && (
              <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-amber-200">
                {tr('部署中', 'deploying')}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
