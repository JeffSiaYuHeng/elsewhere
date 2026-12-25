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

import { cap, SheetShell, ToggleRow } from './SheetShared';

function fmtWhen(ts: number | null) {
  if (!ts) return '—';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function AutomationsSheet({
  open,
  onClose,
  homeDir,
}: {
  open: boolean;
  onClose: () => void;
  homeDir?: string;
}) {
  const [tab, setTab] = useState<'schedules' | 'hooks'>('schedules');
  const [schedules, setSchedules] = useState<ScheduleEntry[]>([]);
  const [hooks, setHooks] = useState<PublicHook[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ id: string; token: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const [sName, setSName] = useState('');
  const [sCron, setSCron] = useState('0 9 * * *');
  const [sPrompt, setSPrompt] = useState('');
  const [sCwd, setSCwd] = useState('');
  const [showScheduleForm, setShowScheduleForm] = useState(false);

  const [hName, setHName] = useState('');
  const [hPrompt, setHPrompt] = useState('');
  const [hCwd, setHCwd] = useState('');
  const [showHookForm, setShowHookForm] = useState(false);

  const inputCls =
    'w-full rounded-xl border border-white/12 bg-[#0e0f12] px-3 py-2.5 text-[13px] text-[#eceef2] placeholder-zinc-600 outline-none focus:border-white/30';

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const [sres, hres] = await Promise.all([api.schedules.list(), api.hooks.list()]);
      setSchedules(sres.schedules);
      setHooks(hres.hooks);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void refresh();
  }, [open]);

  const runSchedule = async (id: string) => {
    setBusy(id);
    try {
      await api.schedules.run(id);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <SheetShell open={open} onClose={onClose} title={tr('自动化', 'Automations')}>
      <div className="grid w-full grid-cols-2 gap-1 rounded-xl bg-black/40 p-1">
        {(
          [
            ['schedules', tr('定时任务', 'Schedules')],
            ['hooks', tr('Webhook 触发', 'Webhook triggers')],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            aria-pressed={tab === value}
            className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
              tab === value ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-red-400/20 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">
          {error}
        </div>
      )}

      {loading && schedules.length === 0 && hooks.length === 0 && (
        <div className="py-8 text-center text-[12.5px] text-zinc-500">{tr('加载中…', 'Loading…')}</div>
      )}

      {tab === 'schedules' && (
        <div className="flex flex-col gap-2">
          {schedules.length === 0 && !loading && (
            <div className="py-6 text-center text-[12.5px] text-zinc-500">
              {tr('还没有定时任务。', 'No scheduled tasks yet.')}
            </div>
          )}
          {schedules.map((sg) => (
            <div key={sg.id} className="rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${sg.enabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                    <span className="truncate text-[13.5px] font-medium text-zinc-100">{sg.name}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-zinc-500">
                    <span className="font-mono">{sg.cron}</span>
                    {sg.timezone && <span>· {sg.timezone}</span>}
                    <span>· {shortPath(sg.cwd, homeDir)}</span>
                  </div>
                  <div className="mt-1 text-[11.5px] text-zinc-500">
                    {sg.cronValid ? (
                      <>
                        {tr('下次 ', 'Next ')}
                        <span className="text-zinc-300">{fmtWhen(sg.nextRunAt)}</span>
                        {sg.lastStatus && <> · {tr('上次 ', 'Last ')}{sg.lastStatus}</>}
                      </>
                    ) : (
                      <span className="text-red-300">{tr('Cron 无效', 'Invalid cron')}</span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={busy === sg.id || !sg.enabled}
                    onClick={() => void runSchedule(sg.id)}
                    title={tr('立即运行', 'Run now')}
                    className="rounded-lg border border-white/12 p-1.5 text-zinc-300 transition hover:bg-white/10 disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.schedules.update(sg.id, { enabled: !sg.enabled }).catch((err) => setError((err as Error).message));
                      await refresh();
                    }}
                    className={`rounded-lg border px-2 py-1 text-[11.5px] transition ${
                      sg.enabled
                        ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-white/12 text-zinc-500'
                    }`}
                  >
                    {sg.enabled ? tr('已启用', 'On') : tr('已暂停', 'Off')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.schedules.remove(sg.id).catch((err) => setError((err as Error).message));
                      await refresh();
                    }}
                    className="rounded-lg border border-red-400/20 p-1.5 text-red-300 transition hover:bg-red-500/15"
                    title={tr('删除', 'Delete')}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="mt-2 line-clamp-2 text-[12px] leading-snug text-zinc-500">{sg.prompt}</div>
            </div>
          ))}

          {showScheduleForm ? (
            <div className="flex flex-col gap-2 rounded-xl border border-white/12 bg-[#16181d] p-3">
              <input value={sName} onChange={(e) => setSName(e.target.value)} placeholder={tr('名称，如 每日巡检', 'Name, e.g. Daily check')} className={inputCls} />
              <input value={sCron} onChange={(e) => setSCron(e.target.value)} placeholder="0 9 * * *" className={`${inputCls} font-mono`} spellCheck={false} />
              <input value={sCwd} onChange={(e) => setSCwd(e.target.value)} placeholder={tr('工作目录（默认主目录）', 'Working directory (default home)')} className={`${inputCls} font-mono text-[12px]`} spellCheck={false} />
              <textarea value={sPrompt} onChange={(e) => setSPrompt(e.target.value)} placeholder={tr('到点后发给 Agent 的提示词', 'Prompt sent to the agent when it fires')} rows={3} className={`${inputCls} resize-none`} />
              <div className="flex gap-2">
                <button type="button" onClick={() => setShowScheduleForm(false)} className="flex-1 rounded-xl border border-white/15 py-2 text-[12.5px] text-zinc-300">{tr('取消', 'Cancel')}</button>
                <button
                  type="button"
                  disabled={!sName.trim() || !sCron.trim() || !sPrompt.trim()}
                  onClick={async () => {
                    setBusy('new-schedule');
                    try {
                      await api.schedules.create({
                        name: sName.trim(),
                        cron: sCron.trim(),
                        cwd: sCwd.trim() || undefined,
                        prompt: sPrompt.trim(),
                      });
                      setSName('');
                      setSPrompt('');
                      setSCwd('');
                      setShowScheduleForm(false);
                      await refresh();
                    } catch (err) {
                      setError((err as Error).message);
                    } finally {
                      setBusy(null);
                    }
                  }}
                  className="flex-1 rounded-xl bg-[#eceef2] py-2 text-[12.5px] font-medium text-black disabled:opacity-40"
                >
                  {busy === 'new-schedule' ? tr('创建中…', 'Creating…') : tr('创建', 'Create')}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowScheduleForm(true)}
              className="rounded-xl border border-dashed border-white/15 py-2.5 text-[13px] text-zinc-400 transition hover:bg-white/5 hover:text-zinc-200"
            >
              + {tr('新增定时任务', 'New scheduled task')}
            </button>
          )}
        </div>
      )}

      {tab === 'hooks' && (
        <div className="flex flex-col gap-2">
          {reveal && (
            <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2.5">
              <div className="text-[12px] text-amber-200/90">{tr('新 Token 只显示一次，请立即保存：', 'The new token is shown once — save it now:')}</div>
              <div className="mt-1 break-all font-mono text-[11.5px] text-amber-100">{reveal.token}</div>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(reveal.token);
                  setCopied(ok ? reveal.id : null);
                }}
                className="mt-1.5 text-[12px] text-amber-200 underline"
              >
                {copied === reveal.id ? tr('已复制', 'Copied') : tr('复制 Token', 'Copy token')}
              </button>
            </div>
          )}
          {hooks.length === 0 && !loading && (
            <div className="py-6 text-center text-[12.5px] text-zinc-500">
              {tr('还没有 Webhook 触发。', 'No webhook triggers yet.')}
            </div>
          )}
          {hooks.map((h) => (
            <div key={h.id} className="rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${h.enabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                    <span className="truncate text-[13.5px] font-medium text-zinc-100">{h.name}</span>
                  </div>
                  <div className="mt-1 break-all font-mono text-[11px] text-zinc-500">{h.url}</div>
                  <div className="mt-1 text-[11.5px] text-zinc-500">
                    {tr('Token 尾号', 'Token ends')} ····{h.tokenHint || '????'} · {shortPath(h.cwd, homeDir)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyToClipboard(h.url);
                      setCopied(ok ? h.id : null);
                    }}
                    className="rounded-lg border border-white/12 px-2 py-1 text-[11.5px] text-zinc-300 transition hover:bg-white/10"
                  >
                    {copied === h.id ? tr('已复制', 'Copied') : tr('复制 URL', 'Copy URL')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await api.hooks.regenerate(h.id);
                        setReveal({ id: h.id, token: res.token });
                        await refresh();
                      } catch (err) {
                        setError((err as Error).message);
                      }
                    }}
                    className="rounded-lg border border-white/12 px-2 py-1 text-[11.5px] text-zinc-300 transition hover:bg-white/10"
                  >
                    {tr('重置 Token', 'New token')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.hooks.update(h.id, { enabled: !h.enabled }).catch((err) => setError((err as Error).message));
                      await refresh();
                    }}
                    className={`rounded-lg border px-2 py-1 text-[11.5px] transition ${
                      h.enabled
                        ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-white/12 text-zinc-500'
                    }`}
                  >
                    {h.enabled ? tr('已启用', 'On') : tr('已暂停', 'Off')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.hooks.remove(h.id).catch((err) => setError((err as Error).message));
                      await refresh();
                    }}
                    className="rounded-lg border border-red-400/20 p-1.5 text-red-300 transition hover:bg-red-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}

          {showHookForm ? (
            <div className="flex flex-col gap-2 rounded-xl border border-white/12 bg-[#16181d] p-3">
              <input value={hName} onChange={(e) => setHName(e.target.value)} placeholder={tr('名称，如 CI 修复', 'Name, e.g. CI fix')} className={inputCls} />
              <input value={hCwd} onChange={(e) => setHCwd(e.target.value)} placeholder={tr('工作目录（默认主目录）', 'Working directory (default home)')} className={`${inputCls} font-mono text-[12px]`} spellCheck={false} />
              <textarea value={hPrompt} onChange={(e) => setHPrompt(e.target.value)} placeholder={tr('提示词模板，可包含 {{prompt}} 占位符', 'Prompt template; may contain {{prompt}}')} rows={3} className={`${inputCls} resize-none`} />
              <div className="flex gap-2">
                <button type="button" onClick={() => setShowHookForm(false)} className="flex-1 rounded-xl border border-white/15 py-2 text-[12.5px] text-zinc-300">{tr('取消', 'Cancel')}</button>
                <button
                  type="button"
                  disabled={!hName.trim() || !hPrompt.trim()}
                  onClick={async () => {
                    setBusy('new-hook');
                    try {
                      const res = await api.hooks.create({
                        name: hName.trim(),
                        cwd: hCwd.trim() || undefined,
                        promptTemplate: hPrompt.trim(),
                      });
                      setReveal({ id: res.hook.id, token: res.token });
                      setHName('');
                      setHPrompt('');
                      setHCwd('');
                      setShowHookForm(false);
                      await refresh();
                    } catch (err) {
                      setError((err as Error).message);
                    } finally {
                      setBusy(null);
                    }
                  }}
                  className="flex-1 rounded-xl bg-[#eceef2] py-2 text-[12.5px] font-medium text-black disabled:opacity-40"
                >
                  {busy === 'new-hook' ? tr('创建中…', 'Creating…') : tr('创建', 'Create')}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowHookForm(true)}
              className="rounded-xl border border-dashed border-white/15 py-2.5 text-[13px] text-zinc-400 transition hover:bg-white/5 hover:text-zinc-200"
            >
              + {tr('新增 Webhook 触发', 'New webhook trigger')}
            </button>
          )}

          <p className="m-0 text-[11.5px] leading-relaxed text-zinc-500">
            {tr(
              '外部系统可 POST 到该地址并携带 Authorization: Bearer <token>，可选 JSON {prompt, cwd} 覆盖内容。',
              'External systems POST to this URL with Authorization: Bearer <token>; an optional JSON body {prompt, cwd} overrides content.',
            )}
          </p>
        </div>
      )}
    </SheetShell>
  );
}

function fmtClock(ts: number) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function fmtDuration(ms?: number | null) {
  if (!ms || ms < 0) return '';
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s % 60)}s`;
}

export function TimelineSheet({
  open,
  onClose,
  sessionId,
  onJump,
}: {
  open: boolean;
  onClose: () => void;
  sessionId: string | null;
  onJump: (messageId: string) => void;
}) {
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !sessionId) return;
    let alive = true;
    const ac = new AbortController();
    setEntries(null);
    setError(null);
    api
      .getTimeline(sessionId, ac.signal)
      .then((res) => {
        if (alive) setEntries(res.entries);
      })
      .catch((err) => {
        if (alive && (err as Error).name !== 'AbortError') setError((err as Error).message);
      });
    return () => {
      alive = false;
      ac.abort();
    };
  }, [open, sessionId]);

  return (
    <SheetShell open={open} onClose={onClose} title="Timeline">
      <div className="max-h-[62vh] overflow-y-auto">
        {error && (
          <div className="rounded-xl border border-red-400/20 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">
            {error}
          </div>
        )}
        {!error && entries === null && (
          <div className="space-y-2 py-1" aria-busy="true">
            <div className="h-11 animate-pulse rounded-xl bg-zinc-900" />
            <div className="h-11 animate-pulse rounded-xl bg-zinc-900" />
            <div className="h-11 animate-pulse rounded-xl bg-zinc-900" />
          </div>
        )}
        {!error && entries && entries.length === 0 && (
          <div className="py-10 text-center text-[13px] text-zinc-500">{tr('还没有可显示的会话事件', 'No session events yet')}</div>
        )}
        {!error && entries && entries.length > 0 && (
          <div className="flex flex-col gap-1">
            {entries.map((e, i) => {
              const isError = e.isError || e.error;
              const Icon =
                e.kind === 'user' ? User : e.kind === 'assistant' ? Bot : isError ? AlertTriangle : Wrench;
              const label =
                e.kind === 'user'
                  ? tr('你', 'You')
                  : e.kind === 'assistant'
                    ? e.interrupted
                      ? tr('回复（中断）', 'Reply (interrupted)')
                      : tr('回复', 'Reply')
                    : tr(`工具 · ${e.name || 'tool'}`, `Tool · ${e.name || 'tool'}`);
              const meta =
                e.kind === 'assistant'
                  ? [fmtDuration(e.durationMs), e.toolCount ? tr(`${e.toolCount} 个工具`, `${e.toolCount} tools`) : '']
                      .filter(Boolean)
                      .join(' · ')
                  : e.kind === 'tool'
                    ? [e.status, fmtDuration(e.durationMs)].filter(Boolean).join(' · ')
                    : '';
              return (
                <button
                  key={`${e.messageId}-${e.kind}-${i}`}
                  type="button"
                  onClick={() => {
                    onJump(e.messageId);
                    onClose();
                  }}
                  className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.06] active:bg-white/[0.09]"
                >
                  <span
                    className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg ${
                      isError ? 'bg-amber-400/15 text-amber-300' : 'bg-white/[0.07] text-zinc-300'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-[12px] text-zinc-400">
                      <span className="font-medium text-zinc-200">{label}</span>
                      <span className="ml-auto shrink-0 tabular-nums">{fmtClock(e.ts)}</span>
                    </span>
                    {e.text ? (
                      <span className="mt-0.5 block truncate text-[12.5px] text-zinc-400">{e.text}</span>
                    ) : null}
                    {meta ? (
                      <span className="mt-0.5 block text-[11.5px] text-zinc-500">{meta}</span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <p className="m-0 pb-1 text-[11.5px] leading-relaxed text-zinc-500">
        {tr('按时间顺序展示用户消息、Agent 回复与工具调用；点击可跳转到聊天中的对应位置。', 'Shows user messages, agent replies, and tool calls in time order; tap one to jump to it in the chat.')}
      </p>
    </SheetShell>
  );
}
