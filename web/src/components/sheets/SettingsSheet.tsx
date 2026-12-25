import { ProviderKeysPanel } from '../ProviderKeysPanel';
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

import { SheetShell, ToggleRow } from './SheetShared';
import { WebPushCard } from '../WebPushCard';

export function SettingsSheet({
  open,
  onClose,
  settings,
  saving,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  settings: AppSettings | null;
  saving: boolean;
  onSave: (patch: {
    stt: {
      enabled: boolean;
      baseUrl: string;
      apiKey?: string;
      model: string;
      language: string;
    };
    autoResume: boolean;
    autoTitle: boolean;
    titleModel: string;
    queueMode?: 'queue' | 'interrupt';
    theme?: 'light' | 'dark' | 'system';
    detailLevel?: 'compact' | 'standard' | 'detailed';
    language?: 'en' | 'zh';
    maxConcurrentRuns?: number;
    runSummary?: boolean;
    notify?: {
      enabled?: boolean;
      provider?: 'ntfy' | 'webhook';
      url?: string;
      clearUrl?: boolean;
      topic?: string;
      clearTopic?: boolean;
      includePreview?: boolean;
      events?: Partial<{
        success: boolean;
        failure: boolean;
        interrupted: boolean;
        schedule: boolean;
      }>;
    };
  }) => void;
}) {
  const stt = settings?.stt || null;
  const [enabled, setEnabled] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [settingsTab, setSettingsTab] = useState<'general' | 'keys'>('general');
  const [model, setModel] = useState('whisper-large-v3-turbo');
  const [language, setLanguage] = useState('auto');
  const [autoResume, setAutoResume] = useState(true);
  const [autoTitle, setAutoTitle] = useState(true);
  const [titleModel, setTitleModel] = useState('gemini-3.5-flash-lite');
  const [queueMode, setQueueMode] = useState<'queue' | 'interrupt'>('queue');
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>('dark');
  const [detailLevel, setDetailLevel] = useState<'compact' | 'standard' | 'detailed'>(
    'standard',
  );
  const [uiLang, setUiLang] = useState<'en' | 'zh'>('zh');
  const [maxRuns, setMaxRuns] = useState(4);
  const [nEnabled, setNEnabled] = useState(false);
  const [nProvider, setNProvider] = useState<'ntfy' | 'webhook'>('webhook');
  const [nUrl, setNUrl] = useState('');
  const [nClearUrl, setNClearUrl] = useState(false);
  const [nTopic, setNTopic] = useState('');
  const [nClearTopic, setNClearTopic] = useState(false);
  const [nPreview, setNPreview] = useState(true);
  const [nEvents, setNEvents] = useState({
    success: true,
    failure: true,
    interrupted: false,
    schedule: true,
  });
  const [runSummary, setRunSummary] = useState(true);
  const [usage, setUsage] = useState<{
    totals: { runs: number; inputTokens: number; outputTokens: number; durationMs: number; failed: number; interrupted: number };
    byModel: Record<string, { runs: number; inputTokens: number; outputTokens: number }>;
  } | null>(null);
  const [nTest, setNTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [nTesting, setNTesting] = useState(false);

  useEffect(() => {
    if (!open || !stt) return;
    setEnabled(stt.enabled);
    setBaseUrl(stt.baseUrl);
    setModel(stt.model);
    setLanguage(stt.language);
    setApiKey('');
    setAutoResume(settings?.autoResume !== false);
    setAutoTitle(settings?.autoTitle !== false);
    setTitleModel(settings?.titleModel || 'gemini-3.5-flash-lite');
    setQueueMode(settings?.queueMode === 'interrupt' ? 'interrupt' : 'queue');
    setTheme(settings?.theme || 'dark');
    setDetailLevel(settings?.detailLevel || 'standard');
    setUiLang(settings?.language === 'en' ? 'en' : 'zh');
    setMaxRuns(settings?.maxConcurrentRuns || 4);
    setRunSummary(settings?.runSummary !== false);
    const n = settings?.notify;
    setNEnabled(Boolean(n?.enabled));
    setNProvider(n?.provider === 'ntfy' ? 'ntfy' : 'webhook');
    setNUrl('');
    setNClearUrl(false);
    setNTopic('');
    setNClearTopic(false);
    setNPreview(n?.includePreview !== false);
    setNEvents({
      success: n?.events?.success !== false,
      failure: n?.events?.failure !== false,
      interrupted: n?.events?.interrupted === true,
      schedule: n?.events?.schedule !== false,
    });
    setNTest(null);
    api
      .usage(7)
      .then((u) => setUsage({ totals: u.totals, byModel: u.byModel }))
      .catch(() => setUsage(null));
  }, [open, stt, settings]);

  const inputCls =
    'w-full rounded-xl border border-white/12 bg-[#0e0f12] px-3 py-2.5 text-[13.5px] text-[#eceef2] placeholder-zinc-600 outline-none focus:border-white/30';

  return (
    <SheetShell open={open} onClose={onClose} title="Settings">
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-black/50 p-1">
        <button
          type="button"
          onClick={() => setSettingsTab('general')}
          className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
            settingsTab === 'general' ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
          }`}
        >
          {tr('通用与语音', 'General & Voice')}
        </button>
        <button
          type="button"
          onClick={() => setSettingsTab('keys')}
          className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
            settingsTab === 'keys' ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
          }`}
        >
          {tr('API Key 与服务商', 'API Keys & Providers')}
        </button>
      </div>

      {settingsTab === 'keys' ? (
        <ProviderKeysPanel />
      ) : (
        <>
      <div className="flex flex-col gap-2.5 rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[14px] text-zinc-100">{tr('主题', 'Theme')}</div>
            <div className="mt-0.5 text-[12px] text-zinc-500">{tr('跟随系统会随设备的深浅色切换', 'System follows the device light/dark setting')}</div>
          </div>
          <div className="grid w-[210px] shrink-0 grid-cols-3 gap-1 rounded-xl bg-black/40 p-1">
            {(
              [
                ['dark', tr('深色', 'Dark')],
                ['light', tr('浅色', 'Light')],
                ['system', tr('系统', 'System')],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setTheme(value)}
                aria-pressed={theme === value}
                className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
                  theme === value ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/10 pt-2.5">
          <div className="min-w-0">
            <div className="text-[14px] text-zinc-100">{tr('界面语言', 'Interface language')}</div>
            <div className="mt-0.5 text-[12px] text-zinc-500">{tr('切换应用界面文案的语言', 'Language of the app interface')}</div>
          </div>
          <div className="grid w-[210px] shrink-0 grid-cols-2 gap-1 rounded-xl bg-black/40 p-1">
            {(
              [
                ['zh', '中文'],
                ['en', 'English'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setUiLang(value)}
                aria-pressed={uiLang === value}
                className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
                  uiLang === value ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/10 pt-2.5">
          <div className="min-w-0">
            <div className="text-[14px] text-zinc-100">{tr('详情程度', 'Detail level')}</div>
            <div className="mt-0.5 text-[12px] leading-relaxed text-zinc-500">
              {detailLevel === 'compact'
                ? tr('精简：隐藏思考过程，工具调用折叠显示', 'Compact: hide thinking, keep tool calls collapsed')
                : detailLevel === 'detailed'
                  ? tr('详细：思考与工具输出默认展开', 'Detailed: thinking and tool output expanded by default')
                  : tr('标准：保留思考摘要，工具调用折叠', 'Standard: keep thinking summaries, collapse tool calls')}
            </div>
          </div>
          <div className="grid w-[210px] shrink-0 grid-cols-3 gap-1 rounded-xl bg-black/40 p-1">
            {(
              [
                ['compact', tr('精简', 'Compact')],
                ['standard', tr('标准', 'Standard')],
                ['detailed', tr('详细', 'Detailed')],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setDetailLevel(value)}
                aria-pressed={detailLevel === value}
                className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
                  detailLevel === value
                    ? 'bg-[#eceef2] text-black'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 text-[13px] text-zinc-400">
        <Mic className="h-4 w-4" />
        <span>{tr('语音输入 · 2MDB STT', 'Voice input · 2MDB STT')}</span>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
        <div className="min-w-0">
          <div className="text-[14px] text-zinc-100">{tr('启用语音输入', 'Enable voice input')}</div>
          <div className="mt-0.5 text-[12px] text-zinc-500">{tr('录音后经 2MDB 转写并插入输入框', 'Recordings are transcribed by 2MDB and inserted into the input')}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          onClick={() => setEnabled((v) => !v)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            enabled ? 'bg-emerald-500' : 'bg-white/15'
          }`}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
              enabled ? 'left-[22px]' : 'left-0.5'
            }`}
          />
        </button>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-zinc-400">API Base URL</span>
        <input
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="https://api.openai.com/v1"
          className={`${inputCls} font-mono text-[12.5px]`}
          spellCheck={false}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-zinc-400">API Key</span>
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={
            stt?.hasApiKey ? tr(`已保存 ····${stt.apiKeyHint || ''}（留空保持不变）`, `Saved ····${stt.apiKeyHint || ''} (leave blank to keep)`) : '2mdb_live_…'
          }
          className={`${inputCls} font-mono text-[12.5px]`}
          autoComplete="off"
          spellCheck={false}
        />
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-[12.5px] text-zinc-400">{tr('模型', 'Model')}</span>
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="whisper-large-v3-turbo"
            className={`${inputCls} font-mono text-[12.5px]`}
            spellCheck={false}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[12.5px] text-zinc-400">{tr('语言', 'Language')}</span>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className={inputCls}
          >
            <option value="auto">{tr('自动', 'Auto')}</option>
            <option value="zh">中文</option>
            <option value="en">English</option>
            <option value="ja">日本語</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3-flash-preview', 'whisper-large-v3-turbo'].map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setModel(m)}
            className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] transition ${
              model === m
                ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
            }`}
          >
            {m}
          </button>
        ))}
      </div>

      <p className="m-0 text-[11.5px] leading-relaxed text-zinc-500">
        {tr(
          'Gemini 模型走 2MDB 多模态直连（零额外费用，支持中英混合）；Whisper 模型走 /audio/transcriptions。',
          'Gemini models use 2MDB multimodal audio directly (zero extra cost); Whisper models use /audio/transcriptions.'
        )}
      </p>

      <div className="mt-1 flex items-center gap-2 text-[13px] text-zinc-400">
        <Clock className="h-4 w-4" />
        <span>{tr('会话恢复与智能', 'Recovery & intelligence')}</span>
      </div>

      <ToggleRow
        title={tr('重启后自动继续', 'Auto-continue after restart')}
        desc={tr('服务重启时若任务仍在运行，自动让 Agent 检查状态并从中断处继续（每次崩溃仅自动重试一次）。', 'If a task is still running when the service restarts, let the agent inspect state and continue from where it stopped (one automatic retry per crash).')}
        checked={autoResume}
        onChange={setAutoResume}
      />

      <ToggleRow
        title={tr('自动生成标题', 'Auto-generate titles')}
        desc={tr('首轮回复完成后，用 2MDB 生成一个简短标题；手动改过标题的会话不会被覆盖。', 'After the first reply, generate a short title with 2MDB; sessions with manually edited titles are never overwritten.')}
        checked={autoTitle}
        onChange={setAutoTitle}
      />

      <ToggleRow
        title={tr('运行摘要', 'Run summary')}
        desc={tr('每轮完成后用标题模型生成一句「改了什么」，显示在运行详情里（失败时静默）。', 'After each turn, summarize what changed with the title model and show it in run details (silent on failure).')}
        checked={runSummary}
        onChange={setRunSummary}
      />

      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-zinc-400">{tr('标题模型', 'Title model')}</span>
        <input
          value={titleModel}
          onChange={(e) => setTitleModel(e.target.value)}
          disabled={!autoTitle}
          placeholder="gemini-flash-lite-latest"
          className={`${inputCls} font-mono text-[12.5px] disabled:opacity-50`}
          spellCheck={false}
        />
      </label>

      <div className="mt-1 flex items-center gap-2 text-[13px] text-zinc-400">
        <ListOrdered className="h-4 w-4" />
        <span>{tr('排队消息', 'Queued messages')}</span>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
        <div className="text-[14px] text-zinc-100">{tr('任务运行中发送后续消息时', 'When sending while a task is running')}</div>
        <div className="mt-0.5 text-[12px] leading-relaxed text-zinc-500">
          {tr('配置运行中的任务收到新消息时的处理方式', 'Choose how new messages are handled while a task runs')}
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-1 rounded-xl bg-black/40 p-1">
          <button
            type="button"
            onClick={() => setQueueMode('queue')}
            aria-pressed={queueMode === 'queue'}
            className={`rounded-lg py-1.5 text-[13px] font-medium transition ${
              queueMode === 'queue'
                ? 'bg-[#eceef2] text-black'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            {tr('排队', 'Queue')}
          </button>
          <button
            type="button"
            onClick={() => setQueueMode('interrupt')}
            aria-pressed={queueMode === 'interrupt'}
            className={`rounded-lg py-1.5 text-[13px] font-medium transition ${
              queueMode === 'interrupt'
                ? 'bg-[#eceef2] text-black'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            {tr('打断并发送', 'Interrupt & send')}
          </button>
        </div>
        <p className="mb-0 mt-2 text-[12px] leading-relaxed text-zinc-500">
          {queueMode === 'queue'
            ? tr('排队：消息进入队列，当前任务结束（或停止）后按顺序自动发送。', 'Queue: messages wait in line and are sent automatically, in order, once the current task finishes or stops.')
            : tr('打断并发送：立即中止当前任务，再发送这条消息。', 'Interrupt & send: stop the current task immediately, then send this message.')}
        </p>
      </div>

      <div className="mt-1 flex items-center gap-2 text-[13px] text-zinc-400">
        <Bell className="h-4 w-4" />
        <span>{tr('任务通知', 'Notifications')}</span>
      </div>
      <WebPushCard />

      <ToggleRow
        title={tr('任务结束时推送通知', 'Notify when a task finishes')}
        desc={tr('通过 ntfy 或自定义 Webhook 推送到你的手机/桌面。用户手动停止的任务默认不推送。', 'Push to your phone/desktop via ntfy or a custom webhook. User-stopped tasks are skipped by default.')}
        checked={nEnabled}
        onChange={setNEnabled}
      />

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/40 p-1">
        {(
          [
            ['webhook', 'Webhook'],
            ['ntfy', 'ntfy'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setNProvider(value)}
            aria-pressed={nProvider === value}
            className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
              nProvider === value ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-zinc-400">
          {nProvider === 'ntfy' ? tr('ntfy 服务器地址', 'ntfy server URL') : tr('Webhook 地址', 'Webhook URL')}
        </span>
        <div className="flex gap-2">
          <input
            value={nUrl}
            onChange={(e) => {
              setNUrl(e.target.value);
              setNClearUrl(false);
            }}
            placeholder={
              settings?.notify?.hasUrl
                ? tr(`已保存 ${settings.notify.url}（留空保持不变）`, `Saved ${settings.notify.url} (leave blank to keep)`)
                : nProvider === 'ntfy'
                  ? 'https://ntfy.sh'
                  : 'https://example.com/hooks/elsewhere'
            }
            className={`${inputCls} min-w-0 flex-1 font-mono text-[12px]`}
            spellCheck={false}
          />
          {settings?.notify?.hasUrl && (
            <button
              type="button"
              onClick={() => {
                setNUrl('');
                setNClearUrl(true);
              }}
              className={`shrink-0 rounded-xl border px-2.5 text-[12px] transition ${
                nClearUrl
                  ? 'border-red-400/40 bg-red-500/15 text-red-300'
                  : 'border-white/12 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {nClearUrl ? tr('将清除', 'Will clear') : tr('清除', 'Clear')}
            </button>
          )}
        </div>
      </label>

      {nProvider === 'ntfy' && (
        <label className="flex flex-col gap-1.5">
          <span className="text-[12.5px] text-zinc-400">{tr('ntfy 主题 topic', 'ntfy topic')}</span>
          <input
            value={nTopic}
            onChange={(e) => {
              setNTopic(e.target.value);
              setNClearTopic(false);
            }}
            placeholder={
              settings?.notify?.hasTopic
                ? tr(`已保存 ${settings.notify.topic}（留空保持不变）`, `Saved ${settings.notify.topic} (leave blank to keep)`)
                : 'elsewhere'
            }
            className={`${inputCls} font-mono text-[12.5px]`}
            spellCheck={false}
          />
        </label>
      )}

      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['success', tr('成功', 'Success')],
            ['failure', tr('失败', 'Failure')],
            ['interrupted', tr('中断', 'Interrupted')],
            ['schedule', tr('定时任务', 'Scheduled')],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setNEvents((prev) => ({ ...prev, [key]: !prev[key] }))}
            aria-pressed={nEvents[key]}
            className={`rounded-full border px-2.5 py-1 text-[12px] transition ${
              nEvents[key]
                ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                : 'border-white/12 text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <ToggleRow
        title={tr('包含回复摘要', 'Include reply preview')}
        desc={tr('通知里附带回复的前 160 个字符。', 'Attach the first 160 characters of the reply.')}
        checked={nPreview}
        onChange={setNPreview}
      />

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={nTesting || (!nUrl.trim() && !settings?.notify?.hasUrl) || nClearUrl}
          onClick={async () => {
            setNTesting(true);
            setNTest(null);
            try {
              // Persist first so the test uses the same config the server will use.
              await onSave({
                stt: {
                  enabled,
                  baseUrl: baseUrl.trim(),
                  apiKey: apiKey.trim() || undefined,
                  model: model.trim(),
                  language,
                },
                autoResume,
                autoTitle,
                titleModel: titleModel.trim() || 'gemini-3.5-flash-lite',
                queueMode,
                theme,
                detailLevel,
                language: uiLang,
                maxConcurrentRuns: maxRuns,
                runSummary,
                notify: { enabled: nEnabled, provider: nProvider, url: nUrl.trim() || undefined, topic: nTopic.trim() || undefined, includePreview: nPreview, events: nEvents },
              });
              await api.notifyTest();
              setNTest({ ok: true, text: tr('测试通知已发送', 'Test notification sent') });
            } catch (err) {
              setNTest({ ok: false, text: (err as Error).message });
            } finally {
              setNTesting(false);
            }
          }}
          className="rounded-xl border border-white/15 px-3 py-2 text-[12.5px] text-zinc-300 transition hover:bg-white/10 disabled:opacity-40"
        >
          {nTesting ? tr('发送中…', 'Sending…') : tr('发送测试通知', 'Send test')}
        </button>
        {nTest && (
          <span className={`text-[12px] ${nTest.ok ? 'text-emerald-300' : 'text-red-300'}`}>{nTest.text}</span>
        )}
      </div>

      <div className="mt-1 flex items-center gap-2 text-[13px] text-zinc-400">
        <Timer className="h-4 w-4" />
        <span>{tr('并发上限', 'Concurrency limit')}</span>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
        <div className="min-w-0 pr-3">
          <div className="text-[14px] text-zinc-100">{tr('同时运行的任务数', 'Concurrent runs')}</div>
          <div className="mt-0.5 text-[12px] text-zinc-500">
            {tr('超过上限时新消息会被拒绝（429），定时任务会跳过本轮。', 'New messages are rejected with 429 past the limit; schedules skip the round.')}
          </div>
        </div>
        <select
          value={maxRuns}
          onChange={(e) => setMaxRuns(Number(e.target.value))}
          className="shrink-0 rounded-xl border border-white/12 bg-[#0e0f12] px-2.5 py-2 text-[13px] text-[#eceef2] outline-none focus:border-white/30"
        >
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-1 flex items-center gap-2 text-[13px] text-zinc-400">
        <Activity className="h-4 w-4" />
        <span>{tr('用量（近 7 天）', 'Usage (last 7 days)')}</span>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3 text-[12.5px] text-zinc-400">
        {!usage ? (
          <span className="text-zinc-500">{tr('暂无数据或未连接', 'No data or offline')}</span>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <span>
                {tr('运行', 'Runs')} <span className="text-zinc-200">{usage.totals.runs}</span>
              </span>
              <span>
                {tr('输入', 'In')}{' '}
                <span className="text-zinc-200">{usage.totals.inputTokens ? usage.totals.inputTokens.toLocaleString() : 'n/a'}</span>
              </span>
              <span>
                {tr('输出', 'Out')}{' '}
                <span className="text-zinc-200">{usage.totals.outputTokens ? usage.totals.outputTokens.toLocaleString() : 'n/a'}</span>
              </span>
              <span>
                {tr('失败/中断', 'Failed/interrupted')}{' '}
                <span className="text-zinc-200">
                  {usage.totals.failed}/{usage.totals.interrupted}
                </span>
              </span>
            </div>
            <div className="mt-1.5 text-[11.5px] leading-relaxed text-zinc-500">
              {Object.entries(usage.byModel)
                .sort((a, b) => b[1].runs - a[1].runs)
                .slice(0, 4)
                .map(([model, v]) => `${model} × ${v.runs}`)
                .join(' · ') || tr('无模型记录', 'No model usage recorded')}
            </div>
          </>
        )}
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0e0f12] px-3.5 py-2.5 text-[12.5px] text-zinc-400">
        <Info className="h-4 w-4 shrink-0 text-zinc-500" />
        <span>
          {tr('快捷键：', 'Shortcuts: ')}<span className="text-zinc-200">Enter</span>{tr(' 发送 / 排队，', ' to send / queue,')}
          <span className="text-zinc-200"> Shift+Enter</span>{tr(' 换行', ' for a new line')}
        </span>
      </div>

      <div className="flex gap-2 pb-1">
        <button
          type="button"
          onClick={onClose}
          className="flex-1 rounded-xl border border-white/15 bg-transparent py-2.5 text-[14px] text-zinc-300 transition hover:bg-white/10"
        >
          {tr('取消', 'Cancel')}
        </button>
        <button
          type="button"
          disabled={saving || !baseUrl.trim() || !model.trim()}
          onClick={() =>
            onSave({
              stt: {
                enabled,
                baseUrl: baseUrl.trim(),
                apiKey: apiKey.trim() || undefined,
                model: model.trim(),
                language,
              },
              autoResume,
              autoTitle,
              titleModel: titleModel.trim() || 'gemini-3.5-flash-lite',
              queueMode,
              theme,
              detailLevel,
              language: uiLang,
              maxConcurrentRuns: maxRuns,
              runSummary,
              notify: {
                enabled: nEnabled,
                provider: nProvider,
                url: nUrl.trim() || undefined,
                clearUrl: nClearUrl || undefined,
                topic: nTopic.trim() || undefined,
                clearTopic: nClearTopic || undefined,
                includePreview: nPreview,
                events: nEvents,
              },
            })
          }
          className="flex-1 rounded-xl bg-[#eceef2] py-2.5 text-[14px] font-medium text-black transition hover:bg-white disabled:opacity-50"
        >
          {saving ? tr('保存中…', 'Saving…') : tr('保存', 'Save')}
        </button>
      </div>
    </>
      )}
    </SheetShell>
  );
}

