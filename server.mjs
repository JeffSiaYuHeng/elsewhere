import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getAdapter, getDefaultAdapterId, listAdapters } from './adapters/index.mjs';
import { classifyError, sanitizeDiagnostics } from './adapters/base.mjs';
import { BrowserManager } from './browser-manager.mjs';
import { SnapshotManager } from './snapshots.mjs';
import { parseCron, cronMatches, nextRun, minuteKey } from './server/cron.mjs';
import { replayReset } from './server/events.mjs';
import { buildMissionSnapshot } from './server/mission.mjs';
import { ApprovalStore, formatApprovalPreview, DEFAULT_APPROVAL_TIMEOUT_MS } from './server/approvals.mjs';
import { createWorktree, worktreeStatus, removeWorktree } from './server/worktree.mjs';
import { maskSecret, writeJsonAtomic, readJsonArray, tokenEquals } from './server/json-store.mjs';
import { runGit, safeRelPath, listGitChanges, fileDiff } from './server/git-review.mjs';
import { createAuthGuard } from './server/auth.mjs';
import { createMcpHandler } from './server/mcp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_NAME = 'Elsewhere';
const PUBLIC_DIR = path.join(__dirname, 'web', 'dist');
const HOST = process.env.HOST || '100.80.13.37';
const PORT = Number(process.env.PORT || 4020);
// Canonical HTTPS origin: tailscale serve (8445 → this server) terminates TLS.
// Plain-HTTP requests get redirected here so the PWA keeps a secure context (mic, service worker).
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN || 'https://jsyh.tail79d22c.ts.net:8445';
const authGuard = createAuthGuard({ token: process.env.ELSEWHERE_TOKEN || '' });
const HOME = os.homedir();
const DATA_DIR = path.join(HOME, '.pi', 'pi-remote');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const SNAPSHOTS_DIR = path.join(DATA_DIR, 'snapshots');
const JOURNAL_DIR = path.join(DATA_DIR, 'journals');
const WORKTREES_DIR = path.join(DATA_DIR, 'worktrees');
const SCHEDULES_FILE = path.join(DATA_DIR, 'schedules.json');
const HOOKS_FILE = path.join(DATA_DIR, 'hooks.json');
const APPROVALS_FILE = path.join(DATA_DIR, 'approvals.json');
const MAX_SNAPSHOTS_PER_SESSION = 20;
const NOTIFY_TIMEOUT_MS = 5000;
const NOTIFY_MIN_GAP_MS = 10_000;
const MAX_EVENT_LOG = 2000;
const MAX_EVENT_LOG_BYTES = 2 * 1024 * 1024;
const MAX_MSG_LOGS = 200;
const DEFAULT_TITLE_MODEL = 'gemini-flash-lite-latest';
const PERMISSION_MODES = new Set(['ask', 'auto', 'full']);

function normalizePermissionMode(value, fallback = 'ask') {
  return PERMISSION_MODES.has(value) ? value : fallback;
}

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(JOURNAL_DIR, { recursive: true });
fs.mkdirSync(WORKTREES_DIR, { recursive: true });

const snapshotManager = new SnapshotManager({ rootDir: SNAPSHOTS_DIR });

// Pending ACP tool approvals. Records are mirrored to 0600 JSON for audit;
// a pending record found on boot is expired because its ACP process is gone.
const approvalStore = new ApprovalStore({
  file: APPROVALS_FILE,
  timeoutMs: DEFAULT_APPROVAL_TIMEOUT_MS,
  onChange: (kind, record) => handleApprovalChange(kind, record),
});

function getQuickDirs() {
  const candidates = [
    HOME,
    path.join(HOME, 'apps'),
    path.join(HOME, 'apps', '2mdb-token'),
    path.join(HOME, 'apps', 'pi-remote'),
    path.join(HOME, 'Projects'),
    path.join(HOME, 'Work'),
  ];
  return candidates.filter((d) => {
    try {
      return fs.statSync(d).isDirectory();
    } catch {
      return false;
    }
  });
}

// ---------------------------------------------------------------------------
// App Settings
// ---------------------------------------------------------------------------
const DEFAULT_STT = {
  enabled: true,
  baseUrl: 'https://llm.onotape.one/v1',
  apiKey: '',
  model: 'whisper-large-v3-turbo',
  language: 'auto',
};

const DEFAULT_NOTIFY = {
  enabled: false,
  provider: 'webhook',
  url: '',
  topic: '',
  includePreview: true,
  events: { success: true, failure: true, interrupted: false, schedule: true },
};

function normalizeNotify(stored) {
  const n = stored && typeof stored === 'object' ? stored : {};
  const ev = n.events && typeof n.events === 'object' ? n.events : {};
  return {
    enabled: n.enabled === true,
    provider: n.provider === 'ntfy' ? 'ntfy' : 'webhook',
    url: typeof n.url === 'string' ? n.url.trim() : '',
    topic: typeof n.topic === 'string' ? n.topic.trim() : '',
    includePreview: n.includePreview !== false,
    events: {
      success: ev.success !== false,
      failure: ev.failure !== false,
      interrupted: ev.interrupted === true,
      schedule: ev.schedule !== false,
    },
  };
}

function seedSttKey(stt) {
  if (stt.apiKey) return stt;
  try {
    const raw = fs.readFileSync(path.join(HOME, '.pi', 'agent', 'models.json'), 'utf8');
    const key = JSON.parse(raw)?.providers?.['2mdb']?.apiKey;
    if (typeof key === 'string' && key.trim()) stt.apiKey = key.trim();
  } catch {}
  return stt;
}

function loadSettings() {
  let stored = {};
  try {
    stored = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) || {};
  } catch {}
  return {
    ...stored,
    autoResume: stored.autoResume !== false,
    autoTitle: stored.autoTitle !== false,
    runSummary: stored.runSummary !== false,
    titleModel:
      typeof stored.titleModel === 'string' && stored.titleModel.trim()
        ? stored.titleModel.trim()
        : DEFAULT_TITLE_MODEL,
    queueMode: stored.queueMode === 'interrupt' ? 'interrupt' : 'queue',
    theme: ['light', 'dark', 'system'].includes(stored.theme) ? stored.theme : 'dark',
    detailLevel: ['compact', 'standard', 'detailed'].includes(stored.detailLevel)
      ? stored.detailLevel
      : 'standard',
    language: stored.language === 'en' ? 'en' : 'zh',
    pinnedProjects: Array.isArray(stored.pinnedProjects)
      ? stored.pinnedProjects.filter((p) => typeof p === 'string' && p.trim())
      : [],
    maxConcurrentRuns: (() => {
      const n = Number(stored.maxConcurrentRuns);
      return Number.isInteger(n) && n >= 1 && n <= 8 ? n : 4;
    })(),
    notify: normalizeNotify(stored.notify),
    stt: seedSttKey({ ...DEFAULT_STT, ...(stored.stt || {}) }),
  };
}

let appSettings = loadSettings();

function persistSettings() {
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(appSettings, null, 2), { mode: 0o600 });
  } catch (err) {
    console.error(`failed to save settings: ${err?.message || err}`);
  }
}

function publicSettings() {
  const { apiKey, ...stt } = appSettings.stt;
  return {
    autoResume: appSettings.autoResume !== false,
    autoTitle: appSettings.autoTitle !== false,
    runSummary: appSettings.runSummary !== false,
    titleModel: appSettings.titleModel || DEFAULT_TITLE_MODEL,
    queueMode: appSettings.queueMode === 'interrupt' ? 'interrupt' : 'queue',
    theme: appSettings.theme || 'dark',
    detailLevel: appSettings.detailLevel || 'standard',
    language: appSettings.language || 'zh',
    pinnedProjects: Array.isArray(appSettings.pinnedProjects) ? appSettings.pinnedProjects : [],
    maxConcurrentRuns: appSettings.maxConcurrentRuns || 4,
    notify: publicNotify(),
    stt: {
      ...stt,
      hasApiKey: Boolean(apiKey),
      apiKeyHint: apiKey ? apiKey.slice(-4) : null,
    },
  };
}


function publicNotify() {
  const n = normalizeNotify(appSettings.notify);
  return {
    enabled: n.enabled,
    provider: n.provider,
    url: maskSecret(n.url),
    hasUrl: Boolean(n.url),
    topic: n.topic ? `••••${n.topic.slice(-3)}` : '',
    hasTopic: Boolean(n.topic),
    includePreview: n.includePreview,
    events: { ...n.events },
  };
}


if (!fs.existsSync(SETTINGS_FILE)) persistSettings();


// ---------------------------------------------------------------------------
// Notifier (run completion alerts; never allowed to break a run)
// ---------------------------------------------------------------------------
const notifySeen = new Set();
const notifyLastAt = new Map();

function notifyStatusEvent(phase) {
  if (phase === 'completed') return 'success';
  if (phase === 'failed') return 'failure';
  if (phase === 'interrupted') return 'interrupted';
  return null;
}

function shortPreview(assistantMsg) {
  const text = (assistantMsg.blocks || [])
    .filter((b) => b.type === 'text' && b.text)
    .map((b) => b.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, 160) : '';
}

async function maybeNotify(session, assistantMsg, runId) {
  const cfg = normalizeNotify(appSettings.notify);
  if (!cfg.enabled || !cfg.url) return;
  if (deploying) return; // deploy-time interruption is expected, never an alarm
  const phase = assistantMsg?.runPhase;
  const eventName = notifyStatusEvent(phase);
  if (!eventName) return;
  if (!cfg.events[eventName]) return;
  if (session.scheduleId && !cfg.events.schedule) return;
  if (session.scheduleId) {
    const sg = schedules.find((x) => x.id === session.scheduleId);
    if (sg && sg.notify === false) return;
  }
  if (notifySeen.has(runId)) return;
  const last = notifyLastAt.get(session.id) || 0;
  if (Date.now() - last < NOTIFY_MIN_GAP_MS) return;

  notifySeen.add(runId);
  if (notifySeen.size > 500) {
    for (const id of notifySeen) {
      notifySeen.delete(id);
      if (notifySeen.size <= 400) break;
    }
  }
  notifyLastAt.set(session.id, Date.now());

  const statusLabel =
    phase === 'completed' ? 'completed' : phase === 'interrupted' ? 'interrupted' : 'failed';
  const title = `${session.title || 'Session'} · ${statusLabel}`;
  const preview = cfg.includePreview ? shortPreview(assistantMsg) : '';
  const deepLink = `${PUBLIC_ORIGIN}/#s=${session.id}`;
  const durationSec = assistantMsg.durationMs ? Math.round(assistantMsg.durationMs / 1000) : null;

  try {
    if (cfg.provider === 'ntfy') {
      const endpoint = `${cfg.url.replace(/\/+$/, '')}/${encodeURIComponent(cfg.topic || 'elsewhere')}`;
      const tags = phase === 'completed' ? 'white_check_mark' : phase === 'interrupted' ? 'warning' : 'rotating_light';
      await fetch(endpoint, {
        method: 'POST',
        headers: {
          Title: title,
          Tags: tags,
          Priority: phase === 'failed' ? 'high' : 'default',
          Click: deepLink,
          'Content-Type': 'text/plain; charset=utf-8',
        },
        body: preview || `${session.cli || ''} ${session.model || ''}`.trim() || title,
        signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
      });
    } else {
      await fetch(cfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app: APP_NAME,
          event: 'run_end',
          status: statusLabel,
          runPhase: phase,
          sessionId: session.id,
          sessionTitle: session.title,
          cli: session.cli,
          model: session.model,
          durationSec,
          preview: preview || undefined,
          url: deepLink,
          ts: Date.now(),
        }),
        signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
      });
    }
  } catch (err) {
    console.error(`notify failed (${cfg.provider}): ${err?.name || err?.message || err}`);
  }
}

async function sendTestNotification() {
  const cfg = normalizeNotify(appSettings.notify);
  if (!cfg.enabled || !cfg.url) throw new Error('notify not configured');
  const title = `${APP_NAME} · test notification`;
  const deepLink = `${PUBLIC_ORIGIN}/`;
  if (cfg.provider === 'ntfy') {
    const endpoint = `${cfg.url.replace(/\/+$/, '')}/${encodeURIComponent(cfg.topic || 'elsewhere')}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Title: title,
        Tags: 'test_tube',
        Priority: 'default',
        Click: deepLink,
        'Content-Type': 'text/plain; charset=utf-8',
      },
      body: 'If you can read this, notifications work.',
      signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`ntfy returned HTTP ${res.status}`);
  } else {
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app: APP_NAME, event: 'test', status: 'test', url: deepLink, ts: Date.now() }),
      signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`webhook returned HTTP ${res.status}`);
  }
}

// ---------------------------------------------------------------------------
// ACP approval events (SSE + push notification)
// ---------------------------------------------------------------------------
async function notifyApproval(session, record) {
  const cfg = normalizeNotify(appSettings.notify);
  if (!cfg.enabled || !cfg.url) return;
  if (deploying) return;
  const deepLink = `${PUBLIC_ORIGIN}/#s=${session.id}`;
  const title = `${session.title || 'Session'} · approval needed`;
  const preview = cfg.includePreview ? record.preview || '' : '';
  const bodyText = [record.title || record.kind || 'Tool request', preview.slice(0, 240)]
    .filter(Boolean)
    .join('\n');
  try {
    if (cfg.provider === 'ntfy') {
      const endpoint = `${cfg.url.replace(/\/+$/, '')}/${encodeURIComponent(cfg.topic || 'elsewhere')}`;
      await fetch(endpoint, {
        method: 'POST',
        headers: {
          Title: title,
          Tags: 'lock',
          Priority: 'high',
          Click: deepLink,
          'Content-Type': 'text/plain; charset=utf-8',
        },
        body: bodyText || title,
        signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
      });
    } else {
      await fetch(cfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app: APP_NAME,
          event: 'approval_request',
          status: 'pending',
          sessionId: session.id,
          sessionTitle: session.title,
          approvalId: record.id,
          toolTitle: record.title,
          kind: record.kind,
          preview: preview || undefined,
          url: deepLink,
          ts: Date.now(),
        }),
        signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
      });
    }
  } catch (err) {
    console.error(`approval notify failed (${cfg.provider}): ${err?.name || err?.message || err}`);
  }
}

function handleApprovalChange(kind, record) {
  if (!record?.sessionId) return;
  if (kind === 'created') {
    emitSSE(record.sessionId, 'approval_request', { approval: record }, record.runId);
    const session = sessions.get(record.sessionId);
    if (session) void notifyApproval(session, record);
    return;
  }
  if (kind === 'resolved') {
    emitSSE(record.sessionId, 'approval_resolved', { approval: record }, record.runId);
  }
}

// ---------------------------------------------------------------------------
// Scheduler
// ---------------------------------------------------------------------------
function normalizeSchedule(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const adapter = getAdapter(typeof s.cli === 'string' && s.cli ? s.cli : getDefaultAdapterId());
  return {
    id: typeof s.id === 'string' && s.id ? s.id : crypto.randomUUID(),
    name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 80) : 'Scheduled task',
    enabled: s.enabled !== false,
    cron: typeof s.cron === 'string' ? s.cron.trim() : '0 9 * * *',
    timezone: typeof s.timezone === 'string' ? s.timezone.trim() : '',
    cwd: typeof s.cwd === 'string' && s.cwd ? s.cwd : HOME,
    cli: adapter.id,
    model: typeof s.model === 'string' && s.model ? s.model : adapter.getDefaultModel(),
    thinking: typeof s.thinking === 'string' ? s.thinking : adapter.getDefaultThinking(),
    permissionMode: normalizePermissionMode(s.permissionMode, 'auto'),
    prompt: typeof s.prompt === 'string' ? s.prompt.slice(0, 8000) : '',
    notify: s.notify !== false,
    lastRunAt: Number(s.lastRunAt) || null,
    lastStatus: typeof s.lastStatus === 'string' ? s.lastStatus : null,
    lastSessionId: typeof s.lastSessionId === 'string' ? s.lastSessionId : null,
    lastRunKey: typeof s.lastRunKey === 'string' ? s.lastRunKey : null,
    nextRunAt: Number(s.nextRunAt) || null,
    createdAt: Number(s.createdAt) || Date.now(),
    updatedAt: Number(s.updatedAt) || Date.now(),
  };
}

let schedules = readJsonArray(SCHEDULES_FILE).map(normalizeSchedule);
let scheduleTimer = null;

function persistSchedules() {
  try {
    writeJsonAtomic(SCHEDULES_FILE, schedules);
  } catch (err) {
    console.error(`failed to save schedules: ${err?.message || err}`);
  }
}

function scheduleNextRun(sg) {
  try {
    const parsed = parseCron(sg.cron);
    const next = nextRun(parsed, new Date(), sg.timezone || undefined);
    sg.nextRunAt = next ? next.getTime() : null;
  } catch {
    sg.nextRunAt = null;
  }
}

async function fireSchedule(sg, reason) {
  const cap = appSettings.maxConcurrentRuns || 4;
  if (activeRuns.size >= cap) {
    sg.lastStatus = 'skipped (concurrency)';
    sg.lastRunAt = Date.now();
    persistSchedules();
    console.log(`schedule ${sg.id} skipped: concurrency limit ${cap}`);
    return;
  }
  if (sg.lastSessionId && activeRuns.has(sg.lastSessionId)) {
    sg.lastStatus = 'skipped (previous run active)';
    sg.lastRunAt = Date.now();
    persistSchedules();
    return;
  }
  try {
    const session = createSession({
      title: `[Scheduled] ${sg.name}`,
      cwd: sg.cwd,
      cli: sg.cli,
      model: sg.model,
      thinking: sg.thinking,
      permissionMode: sg.permissionMode,
    });
    session.scheduleId = sg.id;
    sg.lastSessionId = session.id;
    sg.lastStatus = 'running';
    sg.lastRunAt = Date.now();
    sg.lastRunKey = minuteKey(new Date(), sg.timezone || undefined);
    await startRun(session, sg.prompt, { displayText: sg.prompt });
    console.log(`schedule ${sg.id} fired (${reason}) -> session ${session.id}`);
  } catch (err) {
    sg.lastStatus = `failed to start: ${err?.message || err}`;
    console.error(`schedule ${sg.id} failed to start: ${err?.message || err}`);
  }
  scheduleNextRun(sg);
  sg.updatedAt = Date.now();
  persistSchedules();
}

async function tickSchedules() {
  if (deploying) return;
  const now = new Date();
  for (const sg of schedules) {
    if (!sg.enabled) continue;
    let parsed;
    try {
      parsed = parseCron(sg.cron);
    } catch {
      continue;
    }
    const key = minuteKey(now, sg.timezone || undefined);
    const due = cronMatches(parsed, now, sg.timezone || undefined) && sg.lastRunKey !== key;
    const overdue = sg.nextRunAt && now.getTime() >= sg.nextRunAt && now.getTime() - sg.nextRunAt < 3600_000;
    if (due || overdue) {
      await fireSchedule(sg, due ? 'cron' : 'catch-up');
      continue;
    }
    if (!sg.nextRunAt || sg.nextRunAt < now.getTime()) scheduleNextRun(sg);
  }
}

function startScheduler() {
  for (const sg of schedules) scheduleNextRun(sg);
  persistSchedules();
  if (scheduleTimer) return;
  scheduleTimer = setInterval(() => {
    void tickSchedules().catch((err) => console.error(`scheduler tick failed: ${err?.message || err}`));
  }, 30_000);
  scheduleTimer.unref?.();
  void tickSchedules().catch(() => {});
}

function onScheduledRunEnd(session, assistantMsg) {
  if (!session.scheduleId) return;
  const sg = schedules.find((x) => x.id === session.scheduleId);
  if (!sg) return;
  sg.lastStatus = assistantMsg.runPhase || 'completed';
  sg.updatedAt = Date.now();
  persistSchedules();
}

// ---------------------------------------------------------------------------
// Webhook triggers
// ---------------------------------------------------------------------------
function normalizeHook(raw) {
  const h = raw && typeof raw === 'object' ? raw : {};
  const adapter = getAdapter(typeof h.cli === 'string' && h.cli ? h.cli : getDefaultAdapterId());
  return {
    id: typeof h.id === 'string' && h.id ? h.id : crypto.randomUUID(),
    name: typeof h.name === 'string' && h.name.trim() ? h.name.trim().slice(0, 80) : 'Hook',
    token: typeof h.token === 'string' ? h.token : crypto.randomBytes(32).toString('hex'),
    enabled: h.enabled !== false,
    cwd: typeof h.cwd === 'string' && h.cwd ? h.cwd : HOME,
    cli: adapter.id,
    model: typeof h.model === 'string' && h.model ? h.model : adapter.getDefaultModel(),
    thinking: typeof h.thinking === 'string' ? h.thinking : adapter.getDefaultThinking(),
    permissionMode: normalizePermissionMode(h.permissionMode, 'auto'),
    promptTemplate: typeof h.promptTemplate === 'string' ? h.promptTemplate.slice(0, 8000) : '',
    createdAt: Number(h.createdAt) || Date.now(),
    lastRunAt: Number(h.lastRunAt) || null,
  };
}

let hooks = readJsonArray(HOOKS_FILE).map(normalizeHook);

function persistHooks() {
  try {
    writeJsonAtomic(HOOKS_FILE, hooks);
  } catch (err) {
    console.error(`failed to save hooks: ${err?.message || err}`);
  }
}

function publicHook(h) {
  return {
    id: h.id,
    name: h.name,
    enabled: h.enabled,
    cwd: h.cwd,
    cli: h.cli,
    model: h.model,
    thinking: h.thinking,
    permissionMode: h.permissionMode,
    promptTemplate: h.promptTemplate,
    tokenHint: h.token ? h.token.slice(-4) : null,
    url: `${PUBLIC_ORIGIN}/api/hooks/${h.id}`,
    lastRunAt: h.lastRunAt,
    createdAt: h.createdAt,
  };
}

function publicSchedule(sg) {
  let nextAt = sg.nextRunAt;
  let valid = true;
  try {
    nextAt = nextRun(parseCron(sg.cron), new Date(), sg.timezone || undefined)?.getTime() ?? null;
  } catch {
    valid = false;
    nextAt = null;
  }
  return { ...sg, nextRunAt: nextAt, cronValid: valid, nextRunAtIso: nextAt ? new Date(nextAt).toISOString() : null };
}


async function triggerHook(req, hook, body) {
  const cap = appSettings.maxConcurrentRuns || 4;
  if (activeRuns.size >= cap) {
    const err = new Error('CONCURRENCY_LIMIT');
    err.status = 429;
    throw err;
  }
  if (hook.lastRunAt && Date.now() - hook.lastRunAt < 10_000) {
    const err = new Error('RATE_LIMITED');
    err.status = 429;
    throw err;
  }
  const cwd = typeof body?.cwd === 'string' && body.cwd ? body.cwd : hook.cwd;
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    const err = new Error('CWD_NOT_FOUND');
    err.status = 400;
    throw err;
  }
  const provided = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const prompt = hook.promptTemplate
    ? hook.promptTemplate.replace(/\{\{\s*prompt\s*\}\}/g, provided)
    : provided || hook.promptTemplate;
  if (!prompt.trim()) {
    const err = new Error('EMPTY_PROMPT');
    err.status = 400;
    throw err;
  }
  const session = createSession({
    title: `[Hook] ${hook.name}`,
    cwd,
    cli: hook.cli,
    model: hook.model,
    thinking: hook.thinking,
    permissionMode: hook.permissionMode,
  });
  session.hookId = hook.id;
  const res = await startRun(session, prompt, { displayText: prompt });
  hook.lastRunAt = Date.now();
  persistHooks();
  return { sessionId: session.id, runId: res.runId };
}

// ---------------------------------------------------------------------------
// Retention / disk gc
// ---------------------------------------------------------------------------
function pruneSnapshots() {
  let reclaimed = 0;
  try {
    for (const entry of fs.readdirSync(SNAPSHOTS_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(SNAPSHOTS_DIR, entry.name);
      let children;
      try {
        children = fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((c) => c.isDirectory())
          .map((c) => ({ name: c.name, mtime: fs.statSync(path.join(dir, c.name)).mtimeMs }))
          .sort((a, b) => b.mtime - a.mtime);
      } catch {
        continue;
      }
      for (const old of children.slice(MAX_SNAPSHOTS_PER_SESSION)) {
        const target = path.join(dir, old.name);
        try {
          reclaimed += dirSize(target);
          fs.rmSync(target, { recursive: true, force: true });
        } catch (err) {
          console.error(`snapshot prune failed: ${target}: ${err?.message || err}`);
        }
      }
    }
  } catch {}
  return reclaimed;
}

function dirSize(dir) {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) total += dirSize(p);
      else {
        try {
          total += fs.statSync(p).size;
        } catch {}
      }
    }
  } catch {}
  return total;
}

function gcOrphans() {
  let reclaimed = 0;
  const liveIds = new Set(sessions.keys());
  try {
    for (const entry of fs.readdirSync(JOURNAL_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
      const id = entry.name.slice(0, -'.jsonl'.length);
      if (liveIds.has(id)) continue;
      const file = path.join(JOURNAL_DIR, entry.name);
      try {
        reclaimed += fs.statSync(file).size;
        fs.rmSync(file, { force: true });
      } catch {}
    }
  } catch {}
  try {
    for (const entry of fs.readdirSync(UPLOADS_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (liveIds.has(entry.name)) continue;
      const dir = path.join(UPLOADS_DIR, entry.name);
      try {
        // Only remove uploads for sessions that are gone; never touch live sessions.
        reclaimed += dirSize(dir);
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  } catch {}
  return reclaimed;
}

function runRetention(reason) {
  const reclaimed = pruneSnapshots() + gcOrphans();
  if (reclaimed > 0) {
    console.log(`retention (${reason}): reclaimed ${Math.round(reclaimed / 1024)} KB`);
  }
  return reclaimed;
}

// ---------------------------------------------------------------------------
// Deploy-safe shutdown
// ---------------------------------------------------------------------------
let deploying = false;


// ---------------------------------------------------------------------------
// Session Store & Per-Session Event Replay Buffer
// ---------------------------------------------------------------------------
const sessions = new Map();
const activeRuns = new Map(); // sessionId -> runState
const runTokens = new Map(); // runToken -> { sessionId, browserKey, runId }
const streamClients = new Map(); // sessionId -> Set<res>
const sessionEvents = new Map(); // sessionId -> { seq: number, log: Array }

function emitEphemeralSSE(sessionId, eventName, data) {
  const clients = streamClients.get(sessionId);
  if (!clients || clients.size === 0) return;
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try {
      res.write(frame);
    } catch {
      clients.delete(res);
    }
  }
}

const browserManager = new BrowserManager({
  onEvent(sessionId, eventName, data) {
    if (eventName === 'browser_frame') {
      emitEphemeralSSE(sessionId, eventName, data);
    } else {
      emitSSE(sessionId, eventName, data);
    }
  },
});

function getEventStore(sessionId) {
  let st = sessionEvents.get(sessionId);
  if (!st) {
    st = { seq: 0, log: [], bytes: 0 };
    sessionEvents.set(sessionId, st);
  }
  return st;
}

// ---------------------------------------------------------------------------
// Durable session journal (append-only, survives crashes / restarts)
// ---------------------------------------------------------------------------
function journalPath(sessionId) {
  return path.join(JOURNAL_DIR, `${safeSegment(sessionId)}.jsonl`);
}

function journalPayload(event, data) {
  if (!data) return null;
  if (event === 'run_start') {
    return {
      runId: data.runId,
      prompt: data.userMsg?.prompt || data.userMsg?.text || '',
      startedAt: data.assistantMsg?.startedAt || Date.now(),
      autoResumed: Boolean(data.autoResumed),
    };
  }
  if (event === 'run_end') {
    return {
      runId: data.runId,
      phase: data.assistantMsg?.runPhase || 'completed',
      interrupted: Boolean(data.assistantMsg?.interrupted),
      error: Boolean(data.assistantMsg?.error),
      durationMs: data.assistantMsg?.durationMs ?? null,
    };
  }
  if (event === 'session_title') return { title: data.title };
  if (event === 'session_rewound') return { removedFrom: data.removedFrom };
  return null;
}

function appendJournal(sessionId, event, data) {
  const compact = journalPayload(event, data);
  if (!compact) return;
  const file = journalPath(sessionId);
  try {
    // Keep the journal bounded: retain the newest ~1MB once it passes 4MB.
    try {
      if (fs.statSync(file).size > 4 * 1024 * 1024) {
        const raw = fs.readFileSync(file, 'utf8');
        fs.writeFileSync(file, raw.slice(-1024 * 1024));
      }
    } catch {}
    fs.appendFileSync(file, `${JSON.stringify({ ts: Date.now(), event, data: compact })}\n`);
  } catch (err) {
    console.error(`failed to append journal for ${sessionId}: ${err?.message || err}`);
  }
}

function readJournal(sessionId, maxLines = 600) {
  try {
    const raw = fs.readFileSync(journalPath(sessionId), 'utf8');
    const tail = raw.length > 512 * 1024 ? raw.slice(-512 * 1024) : raw;
    return tail
      .split('\n')
      .filter(Boolean)
      .slice(-maxLines)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function loadSessions() {
  let dirty = false;
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      const list = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
      for (const s of list) {
        if (!s.cli) s.cli = 'pi';
        if (!s.permissionMode) {
          // Sessions created before permission modes existed ran with full access;
          // keep that behavior instead of silently restricting them.
          s.permissionMode = 'full';
          dirty = true;
        }
        if (s.activeRun) {
          delete s.activeRun;
          dirty = true;
        }
        if (!s.adapterState) {
          s.adapterState = s.sessionFile ? { sessionFile: s.sessionFile } : {};
        }
        if (!Array.isArray(s.queue)) {
          s.queue = [];
          dirty = true;
        }
        // Reconcile any orphaned streaming runs after a server restart/crash
        for (const m of s.messages || []) {
          if (m.role === 'assistant' && m.streaming) {
            m.streaming = false;
            m.interrupted = true;
            m.runPhase = 'interrupted';
            m.statusText = null;
            m.interruptedReason = '服务重启或进程退出，任务已中断（可继续）';
            dirty = true;
            if (m.runId && !s.interruptedRun) {
              const idx = s.messages.indexOf(m);
              const prevUser = s.messages
                .slice(0, Math.max(0, idx))
                .reverse()
                .find((x) => x.role === 'user');
              s.interruptedRun = {
                runId: m.runId,
                prompt: prevUser?.text || '',
                startedAt: m.startedAt || m.timestamp || Date.now(),
                autoResumed: false,
                attempts: 1,
              };
            }
          }
        }
        sessions.set(s.id, s);
      }
    }
  } catch (err) {
    console.error('Failed to load sessions:', err);
  }
  if (dirty) scheduleSave();
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const list = Array.from(sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt);
      fs.writeFileSync(SESSIONS_FILE + '.tmp', JSON.stringify(list, null, 2));
      fs.renameSync(SESSIONS_FILE + '.tmp', SESSIONS_FILE);
    } catch (err) {
      console.error('Failed to save sessions:', err);
    }
  }, 150);
}

loadSessions();

// Rebuild interrupted-run state from the durable journal so a crash mid-run is
// recoverable even if sessions.json had not flushed the latest message.
function recoverInterruptedRuns() {
  let dirty = false;
  for (const s of sessions.values()) {
    let openRun = null;
    for (const entry of readJournal(s.id)) {
      if (entry.event === 'run_start') openRun = entry.data;
      else if (entry.event === 'run_end' && openRun && entry.data?.runId === openRun.runId) openRun = null;
    }
    if (!openRun) {
      if (s.interruptedRun) {
        s.interruptedRun = null;
        dirty = true;
      }
      continue;
    }
    if (s.interruptedRun?.runId === openRun.runId) continue;
    s.interruptedRun = {
      runId: openRun.runId,
      prompt: openRun.prompt || '',
      startedAt: openRun.startedAt || Date.now(),
      autoResumed: Boolean(openRun.autoResumed),
      attempts: 1,
    };
    const hasVisible = (s.messages || []).some(
      (m) => m.role === 'assistant' && m.runId === openRun.runId,
    );
    // If the crash happened before sessions.json flushed, rebuild the user turn
    // from the journal so the resumed conversation has full context.
    const promptText = openRun.prompt || '';
    const hasPromptUser = (s.messages || []).some(
      (m) => m.role === 'user' && (m.text === promptText || m.prompt === promptText),
    );
    if (promptText && !hasPromptUser) {
      const userMsg = {
        id: crypto.randomUUID(),
        role: 'user',
        text: promptText,
        timestamp: openRun.startedAt || Date.now(),
      };
      const asstIdx = (s.messages || []).findIndex(
        (m) => m.role === 'assistant' && m.runId === openRun.runId,
      );
      if (asstIdx >= 0) s.messages.splice(asstIdx, 0, userMsg);
      else s.messages.push(userMsg);
    }
    if (!hasVisible) {
      s.messages.push({
        id: crypto.randomUUID(),
        runId: openRun.runId,
        role: 'assistant',
        cli: s.cli,
        blocks: [],
        logs: [],
        model: s.model,
        responseModel: null,
        providerSessionId: s.adapterState?.providerSessionId || null,
        durationMs: null,
        usage: null,
        error: null,
        errorCode: null,
        errorTitle: null,
        errorDetail: null,
        interrupted: true,
        interruptedReason: '服务重启或进程退出，任务已中断（可继续）',
        runPhase: 'interrupted',
        statusText: null,
        startedAt: openRun.startedAt || Date.now(),
        streaming: false,
        timestamp: openRun.startedAt || Date.now(),
      });
    }
    dirty = true;
  }
  if (dirty) scheduleSave();
}

recoverInterruptedRuns();

function emitSSE(sessionId, eventName, data, runId = null, opts = null) {
  const store = getEventStore(sessionId);
  const seq = ++store.seq;
  const payloadObj = { ...data, seq, runId: runId || data?.runId || null };
  const entrySize = JSON.stringify(payloadObj).length + 64;
  store.log.push({ id: seq, event: eventName, data: payloadObj, ts: Date.now(), size: entrySize });
  store.bytes = (store.bytes || 0) + entrySize;
  while (store.log.length > MAX_EVENT_LOG || (store.bytes > MAX_EVENT_LOG_BYTES && store.log.length > 50)) {
    const dropped = store.log.shift();
    store.bytes -= dropped?.size || 0;
  }
  // A deploy kill must not journal run_end: boot recovery relies on the open
  // run_start entry to resume the interrupted run exactly once.
  if (!opts?.skipJournal) appendJournal(sessionId, eventName, payloadObj);

  const clients = streamClients.get(sessionId);
  if (!clients || clients.size === 0) return seq;
  const frame = `id: ${seq}\nevent: ${eventName}\ndata: ${JSON.stringify(payloadObj)}\n\n`;
  for (const res of clients) {
    try {
      res.write(frame);
    } catch {
      clients.delete(res);
    }
  }
  return seq;
}

function createSession({ id: presetId, title, cwd, cli, model, thinking, permissionMode, branchedFrom, browserKey, messages, pendingContextTranscript, pinned, unread, archived, workspaceRoot, worktree } = {}) {
  const id = presetId || crypto.randomUUID();
  const adapter = getAdapter(cli || getDefaultAdapterId());
  const validCwd = cwd && fs.existsSync(cwd) && fs.statSync(cwd).isDirectory() ? cwd : HOME;
  const now = Date.now();
  const session = {
    id,
    title: title || 'New Conversation',
    cwd: validCwd,
    workspaceRoot: workspaceRoot || null,
    worktree: worktree || null,
    cli: adapter.id,
    model: model || adapter.getDefaultModel(),
    thinking: thinking ?? adapter.getDefaultThinking(),
    permissionMode: normalizePermissionMode(permissionMode, 'ask'),
    pinned: pinned === true,
    unread: unread === true,
    archived: archived === true,
    queue: [],
    adapterState: {},
    branchedFrom: branchedFrom || null,
    browserKey: browserKey || id,
    pendingContextTranscript: pendingContextTranscript || null,
    createdAt: now,
    updatedAt: now,
    messages: Array.isArray(messages) ? messages : [],
  };
  sessions.set(id, session);
  browserManager.bindSession(id, session.browserKey);
  scheduleSave();
  return session;
}

function buildBranchTranscript(messages) {
  const lines = [];
  for (const m of (messages || []).slice(-16)) {
    if (m.role === 'user' && m.text) {
      lines.push(`User: ${m.text.slice(0, 1200)}`);
    } else if (m.role === 'assistant') {
      const txt = (m.blocks || [])
        .filter((b) => b.type === 'text' && b.text)
        .map((b) => b.text)
        .join('\n')
        .trim();
      if (txt) lines.push(`Assistant: ${txt.slice(0, 1600)}`);
    }
  }
  if (lines.length === 0) return null;
  return `[Previous conversation context branched from another provider]\n${lines.join('\n\n')}\n\n[Continue from here]\n`;
}

// ---------------------------------------------------------------------------
// Unified Turn Runner (Independent of Browser Lifecycle)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Image Attachments
// ---------------------------------------------------------------------------
const IMAGE_MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_MESSAGE = 8;

function safeSegment(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function sanitizeAttachmentName(name) {
  const base = path.basename(String(name || '')).replace(/[^\w.\- ()]/g, '_').trim();
  return base.slice(0, 120);
}

function attachmentDir(sessionId) {
  return path.join(UPLOADS_DIR, safeSegment(sessionId));
}

function attachmentMimeFor(fileName) {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  for (const [mime, e] of Object.entries(IMAGE_MIME_EXT)) {
    if (e === ext) return mime;
  }
  return 'application/octet-stream';
}

function saveUploadedImage(sessionId, body) {
  const mimeType = typeof body?.mimeType === 'string' ? body.mimeType.toLowerCase() : '';
  const ext = IMAGE_MIME_EXT[mimeType];
  if (!ext) return { error: `不支持的图片类型：${mimeType || 'unknown'}（仅支持 PNG/JPEG/WebP/GIF）` };
  if (typeof body?.data !== 'string' || !body.data) return { error: '缺少图片数据' };
  const base64 = body.data.replace(/^data:[^;]+;base64,/, '');
  let buf;
  try {
    buf = Buffer.from(base64, 'base64');
  } catch {
    return { error: '图片数据无法解析' };
  }
  if (!buf.length) return { error: '图片数据为空' };
  if (buf.length > MAX_UPLOAD_BYTES) {
    return { error: `图片超过 ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)}MB 上限` };
  }
  const dir = attachmentDir(sessionId);
  fs.mkdirSync(dir, { recursive: true });
  const id = crypto.randomUUID();
  const fileName = `${id}${ext}`;
  const full = path.join(dir, fileName);
  fs.writeFileSync(full, buf);
  const name = sanitizeAttachmentName(body.name) || `image${ext}`;
  return {
    attachment: {
      id,
      kind: 'image',
      name,
      mimeType,
      size: buf.length,
      path: full,
      url: `/api/uploads/${encodeURIComponent(sessionId)}/${fileName}`,
    },
  };
}

/** Re-resolve client-sent attachment references against this session's upload dir. */
function resolveAttachments(sessionId, list) {
  if (!Array.isArray(list)) return [];
  const dir = attachmentDir(sessionId);
  const out = [];
  const seen = new Set();
  for (const item of list.slice(0, MAX_ATTACHMENTS_PER_MESSAGE)) {
    const raw = typeof item === 'string' ? item : item?.path || item?.url || item?.id || '';
    if (!raw) continue;
    const base = path.basename(String(raw).split('?')[0]);
    if (!base || seen.has(base)) continue;
    const full = path.join(dir, base);
    if (!full.startsWith(dir + path.sep) || !fs.existsSync(full)) continue;
    let size = 0;
    try {
      size = fs.statSync(full).size;
    } catch {
      continue;
    }
    seen.add(base);
    out.push({
      id: path.basename(base, path.extname(base)),
      kind: 'image',
      name: sanitizeAttachmentName(item?.name) || base,
      mimeType: attachmentMimeFor(base),
      size,
      path: full,
      url: `/api/uploads/${encodeURIComponent(sessionId)}/${encodeURIComponent(base)}`,
    });
  }
  return out;
}

function buildPromptText(text, attachments) {
  const typed = typeof text === 'string' ? text.trim() : '';
  if (typed) return typed;
  if (attachments?.length) return '请查看我上传的图片并说明内容。';
  return '';
}

async function startRun(
  session,
  promptText,
  { reuseUserMsg = null, replaceAssistantId = null, attachments = [], displayText = null, autoResumed = false } = {},
) {
  if (activeRuns.has(session.id)) {
    throw new Error('Session is already running');
  }

  const adapter = getAdapter(session.cli);
  const now = Date.now();
  const runId = crypto.randomUUID();
  const runToken = crypto.randomBytes(18).toString('hex');
  const browserKey = browserManager.bindSession(session.id, session.browserKey || session.id);
  runTokens.set(runToken, { sessionId: session.id, browserKey, runId });

  const cleanAttachments = Array.isArray(attachments) ? attachments : [];
  let userMsg = reuseUserMsg;
  if (!userMsg) {
    const visibleText = typeof displayText === 'string' ? displayText : promptText;
    userMsg = {
      id: crypto.randomUUID(),
      role: 'user',
      text: visibleText,
      timestamp: now,
    };
    if (visibleText.trim() !== promptText) userMsg.prompt = promptText;
    if (cleanAttachments.length) userMsg.attachments = cleanAttachments;
    session.messages.push(userMsg);
  }
  // Only derive a title for untitled sessions; scheduled/hook sessions carry a fixed title.
  if (!session.title || session.title === 'New Conversation' || session.title === '新对话') {
    const clean = promptText.replace(/\s+/g, ' ').trim();
    session.title = clean.length > 42 ? clean.slice(0, 42) + '…' : clean || 'New Conversation';
  }
  session.updatedAt = now;
  session.interruptedRun = null;

  // If this session was branched from another provider, prepend the readable context once
  let effectivePrompt = promptText;
  if (session.pendingContextTranscript) {
    effectivePrompt = `${session.pendingContextTranscript}${promptText}`;
    session.pendingContextTranscript = null;
  }

  const assistantMsg = {
    id: crypto.randomUUID(),
    runId,
    role: 'assistant',
    cli: adapter.id,
    blocks: [],
    logs: [],
    model: session.model,
    responseModel: null,
    providerSessionId: session.adapterState?.providerSessionId || null,
    durationMs: null,
    usage: null,
    error: null,
    errorCode: null,
    errorTitle: null,
    errorDetail: null,
    interrupted: false,
    interruptedReason: null,
    runPhase: 'waiting',
    statusText: '等待响应…',
    startedAt: Date.now(),
    streaming: true,
    timestamp: Date.now(),
  };

  if (replaceAssistantId) {
    const idx = session.messages.findIndex((m) => m.id === replaceAssistantId);
    if (idx >= 0) {
      session.messages.splice(idx, 1, assistantMsg);
    } else {
      session.messages.push(assistantMsg);
    }
  } else {
    session.messages.push(assistantMsg);
  }
  scheduleSave();

  const runState = {
    runId,
    proc: null,
    assistantMsg,
    aborted: false,
    terminal: false,
    killTimer: null,
  };
  activeRuns.set(session.id, runState);
  session.activeRun = {
    runId,
    prompt: promptText,
    startedAt: assistantMsg.startedAt,
    autoResumed,
  };
  // Flush the active marker immediately so the journal and sessions.json agree
  // even if the process dies moments after launching the CLI.
  try {
    const list = Array.from(sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    fs.writeFileSync(SESSIONS_FILE + '.tmp', JSON.stringify(list, null, 2));
    fs.renameSync(SESSIONS_FILE + '.tmp', SESSIONS_FILE);
  } catch (err) {
    console.error('Failed to persist active run:', err?.message || err);
  }

  emitSSE(
    session.id,
    'run_start',
    {
      runId,
      userMsg,
      assistantMsg,
      replaceAssistantId,
      title: session.title,
      providerSessionId: session.adapterState?.providerSessionId || null,
      autoResumed,
    },
    runId,
  );

  function setPhase(phase, statusText) {
    if (runState.aborted || runState.terminal) return;
    if (assistantMsg.runPhase === phase && assistantMsg.statusText === statusText) return;
    assistantMsg.runPhase = phase;
    assistantMsg.statusText = statusText;
    emitSSE(session.id, 'status', { msgId: assistantMsg.id, runPhase: phase, statusText }, runId);
  }

  function pushLog(rawText, stream = 'stderr') {
    if (runState.terminal) return;
    const clean = sanitizeDiagnostics(rawText).trim();
    if (!clean) return;
    const entry = { ts: Date.now(), stream, text: clean.slice(0, 1200) };
    assistantMsg.logs.push(entry);
    if (assistantMsg.logs.length > MAX_MSG_LOGS) {
      assistantMsg.logs.splice(0, assistantMsg.logs.length - MAX_MSG_LOGS);
    }
    emitSSE(session.id, 'log', { msgId: assistantMsg.id, entry }, runId);
  }

  let currentTextBlock = null;
  let currentThinkingBlock = null;
  const toolBlocksById = new Map();

  const emit = {
    thinkingStart() {
      if (runState.aborted || runState.terminal) return;
      setPhase('answering', '正在思考…');
      currentThinkingBlock = { type: 'thinking', text: '', startedAt: Date.now(), durationMs: null, done: false };
      assistantMsg.blocks.push(currentThinkingBlock);
      emitSSE(
        session.id,
        'block_start',
        { msgId: assistantMsg.id, block: currentThinkingBlock, index: assistantMsg.blocks.length - 1 },
        runId,
      );
    },
    thinkingDelta(delta) {
      if (runState.aborted || runState.terminal || !delta) return;
      if (!currentThinkingBlock) this.thinkingStart();
      currentThinkingBlock.text += delta;
      emitSSE(
        session.id,
        'delta',
        {
          msgId: assistantMsg.id,
          blockIndex: assistantMsg.blocks.indexOf(currentThinkingBlock),
          field: 'text',
          delta,
        },
        runId,
      );
    },
    thinkingEnd() {
      if (runState.aborted || runState.terminal || !currentThinkingBlock) return;
      currentThinkingBlock.done = true;
      currentThinkingBlock.durationMs = Date.now() - currentThinkingBlock.startedAt;
      emitSSE(
        session.id,
        'thinking_end',
        {
          msgId: assistantMsg.id,
          blockIndex: assistantMsg.blocks.indexOf(currentThinkingBlock),
          durationMs: currentThinkingBlock.durationMs,
        },
        runId,
      );
      currentThinkingBlock = null;
    },
    textStart() {
      if (runState.aborted || runState.terminal) return;
      if (currentThinkingBlock) this.thinkingEnd();
      setPhase('answering', '正在回答…');
      currentTextBlock = { type: 'text', text: '' };
      assistantMsg.blocks.push(currentTextBlock);
      emitSSE(
        session.id,
        'block_start',
        { msgId: assistantMsg.id, block: currentTextBlock, index: assistantMsg.blocks.length - 1 },
        runId,
      );
    },
    textDelta(delta) {
      if (runState.aborted || runState.terminal || !delta) return;
      if (!currentTextBlock) this.textStart();
      setPhase('answering', '正在回答…');
      currentTextBlock.text += delta;
      emitSSE(
        session.id,
        'delta',
        {
          msgId: assistantMsg.id,
          blockIndex: assistantMsg.blocks.indexOf(currentTextBlock),
          field: 'text',
          delta,
        },
        runId,
      );
    },
    textEnd() {
      currentTextBlock = null;
    },
    toolStart({ id, name, args }) {
      if (runState.aborted || runState.terminal) return;
      currentTextBlock = null;
      if (currentThinkingBlock) this.thinkingEnd();
      const toolId = id || crypto.randomUUID();
      if (toolBlocksById.has(toolId)) return;
      setPhase('running_tool', `正在运行工具 ${name || 'tool'}…`);
      const toolBlock = {
        type: 'tool',
        id: toolId,
        name: name || 'tool',
        args: args || {},
        output: '',
        status: 'running',
        isError: false,
        durationMs: null,
      };
      toolBlocksById.set(toolId, toolBlock);
      assistantMsg.blocks.push(toolBlock);
      emitSSE(
        session.id,
        'block_start',
        { msgId: assistantMsg.id, block: toolBlock, index: assistantMsg.blocks.length - 1 },
        runId,
      );
    },
    toolUpdate({ id, output }) {
      if (runState.aborted || runState.terminal) return;
      const tb = toolBlocksById.get(id);
      if (!tb || !output) return;
      tb.output = sanitizeDiagnostics(output);
      emitSSE(session.id, 'tool_update', { msgId: assistantMsg.id, toolId: tb.id, output: tb.output }, runId);
    },
    toolEnd({ id, output, isError, durationMs }) {
      if (runState.aborted || runState.terminal) return;
      const tb = toolBlocksById.get(id);
      if (!tb) return;
      if (output) tb.output = sanitizeDiagnostics(output);
      tb.isError = Boolean(isError);
      tb.status = tb.isError ? 'error' : 'done';
      if (typeof durationMs === 'number') tb.durationMs = durationMs;
      setPhase('waiting', '等待响应…');
      emitSSE(
        session.id,
        'tool_end',
        {
          msgId: assistantMsg.id,
          toolId: tb.id,
          output: tb.output,
          status: tb.status,
          isError: tb.isError,
          durationMs: tb.durationMs,
        },
        runId,
      );
    },
    waitingInput({ prompt: inputPrompt }) {
      if (runState.aborted || runState.terminal) return;
      setPhase('waiting_input', inputPrompt || '等待你的输入…');
    },
    log(line, stream = 'stderr') {
      pushLog(line, stream);
    },
    meta({ providerSessionId, responseModel, durationMs, usage, fallbackContent }) {
      if (runState.terminal) return;
      if (providerSessionId) {
        if (!session.adapterState) session.adapterState = {};
        session.adapterState.providerSessionId = providerSessionId;
        assistantMsg.providerSessionId = providerSessionId;
      }
      if (responseModel) assistantMsg.responseModel = responseModel;
      if (typeof durationMs === 'number') assistantMsg.durationMs = durationMs;
      if (usage) assistantMsg.usage = usage;
      if (assistantMsg.blocks.length === 0 && Array.isArray(fallbackContent)) {
        for (const item of fallbackContent) {
          if (item.type === 'thinking' && item.thinking) {
            assistantMsg.blocks.push({ type: 'thinking', text: item.thinking, done: true, durationMs: null });
          } else if (item.type === 'text' && item.text) {
            assistantMsg.blocks.push({ type: 'text', text: item.text });
          }
        }
      }
    },
    error(msg) {
      if (runState.terminal) return;
      const classified = classifyError(msg);
      assistantMsg.error = classified.message;
      assistantMsg.errorCode = classified.code;
      assistantMsg.errorTitle = classified.title;
    },
  };

  // Rewind metadata: where the CLI transcript stood before this turn, and what the
  // working tree looked like, so the user can undo the turn and revert its file changes.
  if (adapter.getRewindPoint && !userMsg.rewindPoint) {
    userMsg.rewindPoint = adapter.getRewindPoint(session);
  }
  if (!userMsg.snapBefore) {
    try {
      userMsg.snapBefore = await snapshotManager.capture(session.id, session.cwd);
    } catch (err) {
      userMsg.snapBefore = null;
      userMsg.snapshotError = snapshotManager.disabledReason(session.id) || err?.message || '文件快照失败';
    }
  }

  if (runState.aborted) {
    runState.terminal = true;
    activeRuns.delete(session.id);
    delete session.activeRun;
    assistantMsg.streaming = false;
    assistantMsg.runPhase = 'aborted';
    assistantMsg.statusText = null;
    emitSSE(session.id, 'run_end', { runId, aborted: true, userMsg, assistantMsg }, runId);
    scheduleSave();
    setTimeout(() => { void drainQueue(session); }, 300);
    return { runId, userMsg, assistantMsg };
  }
  scheduleSave();

  function requestApprovalForRun(spec) {
    if (runState.aborted || runState.terminal) return Promise.resolve({ outcome: 'cancelled' });
    const label = spec?.title || spec?.kind || '工具调用';
    setPhase('waiting_input', `等待审批：${label}`);
    const { promise } = approvalStore.create({
      sessionId: session.id,
      runId,
      messageId: assistantMsg.id,
      toolCallId: spec?.toolCallId,
      cli: adapter.id,
      cwd: session.cwd,
      title: spec?.title,
      kind: spec?.kind,
      preview: formatApprovalPreview(spec?.rawInput),
      locations: spec?.locations,
      options: spec?.options,
    });
    return promise.then((outcome) => {
      if (!runState.aborted && !runState.terminal) setPhase('running_tool', '正在继续…');
      return outcome;
    });
  }

  let proc;
  let handle = null;
  try {
    handle = adapter.runTurn({
      session,
      prompt: effectivePrompt,
      emit,
      runToken,
      attachments: userMsg.attachments,
      permissionMode: normalizePermissionMode(session.permissionMode, 'full'),
      requestApproval: requestApprovalForRun,
    });
    proc = handle.proc;
    runState.proc = proc;
  } catch (err) {
    runState.terminal = true;
    activeRuns.delete(session.id);
    delete session.activeRun;
    const classified = classifyError(err?.message || String(err));
    assistantMsg.streaming = false;
    assistantMsg.runPhase = 'failed';
    assistantMsg.statusText = null;
    assistantMsg.errorCode = classified.code;
    assistantMsg.errorTitle = classified.title;
    assistantMsg.error = classified.message;
    assistantMsg.errorDetail = sanitizeDiagnostics(err?.stack || err?.message || '');
    session.updatedAt = Date.now();
    scheduleSave();
    emitSSE(session.id, 'run_end', { msgId: assistantMsg.id, runId, assistantMsg }, runId);
    setTimeout(() => { void drainQueue(session); }, 300);
    return { runId, userMsg, assistantMsg };
  }

  let stderrBuf = '';
  let stderrPartial = '';
  const managed = Boolean(handle?.managed && handle.done && typeof handle.done.then === 'function');
  if (managed) {
    runState.cancel = typeof handle.cancel === 'function' ? handle.cancel : null;
    handle.done
      .then(() => finalizeRun({ code: 0, signal: null }))
      .catch((err) => finalizeRun({ spawnErr: err }));
  } else {
    proc.stderr?.on('data', (chunk) => {
      const str = chunk.toString('utf8');
      stderrBuf += str;
      stderrPartial += str;
      let nl;
      while ((nl = stderrPartial.indexOf('\n')) !== -1) {
        const line = stderrPartial.slice(0, nl);
        stderrPartial = stderrPartial.slice(nl + 1);
        if (line.trim()) pushLog(line, 'stderr');
      }
    });
  }

  function finalizeRun({ code, signal, spawnErr }) {
    if (runState.terminal) return;
    runState.terminal = true;
    try {
      approvalStore.cancelForRun(session.id, runId, deploying ? 'deploy' : 'run_ended');
    } catch {}
    if (runState.killTimer) {
      clearTimeout(runState.killTimer);
      runState.killTimer = null;
    }
    if (activeRuns.get(session.id)?.runId === runId) {
      activeRuns.delete(session.id);
      if (session.activeRun?.runId === runId) delete session.activeRun;
    }
    setTimeout(() => runTokens.delete(runToken), 30000);
    if (stderrPartial.trim()) {
      pushLog(stderrPartial, 'stderr');
      stderrPartial = '';
    }
    if (currentThinkingBlock) {
      currentThinkingBlock.done = true;
      currentThinkingBlock.durationMs = Date.now() - currentThinkingBlock.startedAt;
      currentThinkingBlock = null;
    }
    // Close any tool still marked running if process exited unexpectedly
    for (const tb of toolBlocksById.values()) {
      if (tb.status === 'running') {
        tb.status = runState.aborted ? 'error' : 'error';
        tb.isError = true;
      }
    }

    assistantMsg.streaming = false;
    assistantMsg.statusText = null;
    if (!assistantMsg.durationMs && assistantMsg.startedAt) {
      assistantMsg.durationMs = Date.now() - assistantMsg.startedAt;
    }
    const cleanStderr = sanitizeDiagnostics(stderrBuf.trim());
    const deployStop = Boolean(runState.deployStop || deploying);
    // CLIs commonly report a SIGTERM kill as exit code 143 (128+15), not as
    // a signal, so both forms must classify as interrupted.
    const killed =
      deployStop ||
      runState.aborted ||
      signal === 'SIGTERM' ||
      signal === 'SIGINT' ||
      signal === 'SIGKILL' ||
      code === 143 ||
      code === 130;

    if (deployStop || runState.aborted) {
      assistantMsg.interrupted = true;
      assistantMsg.runPhase = 'interrupted';
      assistantMsg.interruptedReason = deployStop
        ? '服务部署，任务已中断（重启后会自动继续）'
        : '已由用户停止';
    } else if (spawnErr) {
      const c = classifyError(spawnErr.message);
      assistantMsg.runPhase = 'failed';
      assistantMsg.errorCode = c.code;
      assistantMsg.errorTitle = c.title;
      assistantMsg.error = `启动 ${adapter.label} 失败: ${c.message}`;
      assistantMsg.errorDetail = sanitizeDiagnostics(spawnErr.stack || spawnErr.message);
    } else if (killed) {
      assistantMsg.interrupted = true;
      assistantMsg.runPhase = 'interrupted';
      assistantMsg.interruptedReason = '任务已中断';
    } else if (assistantMsg.error) {
      assistantMsg.runPhase = 'failed';
      if (cleanStderr && !assistantMsg.errorDetail) {
        assistantMsg.errorDetail = `CLI: ${adapter.id} | Model: ${session.model}\n\n${cleanStderr.slice(-3000)}`;
      }
    } else if (code !== 0) {
      const firstLine = cleanStderr.split('\n').filter(Boolean).pop() || `${adapter.label} exited with code ${code}`;
      const c = classifyError(firstLine, code);
      assistantMsg.runPhase = 'failed';
      assistantMsg.errorCode = c.code;
      assistantMsg.errorTitle = c.title;
      assistantMsg.error = c.message.slice(0, 260);
      assistantMsg.errorDetail = cleanStderr
        ? `CLI: ${adapter.id} | Model: ${session.model} | Exit: ${code}\n\n${cleanStderr.slice(-3000)}`
        : `CLI: ${adapter.id} | Model: ${session.model} | Exit: ${code}`;
    } else if (assistantMsg.blocks.length === 0) {
      assistantMsg.runPhase = 'failed';
      assistantMsg.errorCode = 'process_error';
      assistantMsg.errorTitle = '空响应';
      assistantMsg.error = `${adapter.label} 未返回可显示内容`;
      if (cleanStderr) {
        assistantMsg.errorDetail = `CLI: ${adapter.id} | Model: ${session.model} | Exit: 0\n\n${cleanStderr.slice(-3000)}`;
      }
    } else {
      assistantMsg.runPhase = 'completed';
    }

    session.updatedAt = Date.now();
    const userStopped = killed;
    if (!userStopped && !deployStop) session.unread = true;
    scheduleSave();
    emitSSE(session.id, 'run_end', {
      msgId: assistantMsg.id,
      runId,
      assistantMsg,
      unread: session.unread === true,
    }, runId, { skipJournal: deployStop });
    setTimeout(() => { void drainQueue(session); }, 300);
    if (assistantMsg.runPhase === 'completed') {
      void maybeGenerateTitle(session);
      void maybeGenerateSummary(session, assistantMsg);
    }
    if (!deployStop) {
      void maybeNotify(session, assistantMsg, runId);
      onScheduledRunEnd(session, assistantMsg);
    }
  }

  if (!managed) {
    proc.on('close', (code, signal) => finalizeRun({ code, signal }));
    proc.on('error', (err) => finalizeRun({ spawnErr: err }));
  } else {
    // Managed transports (ACP) finish a turn when the prompt response arrives;
    // an unexpected process exit rejects `done` and lands here as a failure.
    proc.on('error', (err) => {
      if (!runState.terminal) finalizeRun({ spawnErr: err });
    });
  }

  return { runId, userMsg, assistantMsg };
}

// ---------------------------------------------------------------------------
// Per-session message queue (server-side, survives reloads and devices)
// ---------------------------------------------------------------------------
function emitQueueEvent(session) {
  emitSSE(session.id, 'queue_updated', { queue: Array.isArray(session.queue) ? session.queue : [] });
  scheduleSave();
}

async function drainQueue(session) {
  if (!session || sessions.get(session.id) !== session) return;
  if (deploying) return;
  if (activeRuns.has(session.id)) return;
  const queue = Array.isArray(session.queue) ? session.queue : [];
  if (!queue.length) return;
  if (appSettings.maxConcurrentRuns && activeRuns.size >= appSettings.maxConcurrentRuns) return;
  const item = queue.shift();
  emitQueueEvent(session);
  try {
    await startRun(session, item.text, { displayText: item.text });
  } catch (err) {
    session.queue.unshift(item);
    emitQueueEvent(session);
    console.error(`queue drain failed: ${err?.message || err}`);
  }
}

// ---------------------------------------------------------------------------
// Auto-resume after restart
// ---------------------------------------------------------------------------
const RESUME_PROMPT =
  '[系统] 上一次任务因 Elsewhere 服务重启而中断。请先检查当前工作区和进程状态，评估已经完成的部分，然后从中断处继续完成任务。不要重复已经完成的步骤；如果任务实际上已经完成，请直接总结结果并结束。';

function scheduleAutoResume() {
  const candidates = Array.from(sessions.values()).filter((s) => s.interruptedRun);
  if (candidates.length === 0) return;
  if (appSettings.autoResume === false) {
    console.log(`auto-resume disabled; ${candidates.length} interrupted session(s) awaiting manual resume`);
    return;
  }
  setTimeout(async () => {
    for (const session of candidates) {
      const ir = session.interruptedRun;
      if (!sessions.has(session.id)) continue;
      if (!ir || activeRuns.has(session.id)) continue;
      // Only retry automatically once per crash to avoid restart loops burning tokens.
      if (ir.autoResumed || (ir.attempts || 0) >= 2) continue;
      if (!ir.prompt && session.messages.length === 0) continue;
      try {
        await startRun(session, RESUME_PROMPT, {
          displayText: '（服务重启后自动继续）',
          autoResumed: true,
        });
        console.log(`auto-resumed session ${session.id} (run ${ir.runId})`);
      } catch (err) {
        console.error(`auto-resume failed for ${session.id}: ${err?.message || err}`);
      }
    }
  }, 1500);
}

// ---------------------------------------------------------------------------
// LLM session titles
// ---------------------------------------------------------------------------
async function maybeGenerateTitle(session) {
  if (appSettings.autoTitle === false) return;
  // Scheduled and hook sessions keep their fixed titles.
  if (session.scheduleId || session.hookId) return;
  if (session.titleGenerated) return;
  if ((session.titleAttempts || 0) >= 2) return;
  const stt = appSettings.stt;
  if (!stt.apiKey) return;

  const firstUser = session.messages.find((m) => m.role === 'user' && (m.text || '').trim());
  const firstAssistant = session.messages.find(
    (m) =>
      m.role === 'assistant' &&
      !m.interrupted &&
      !m.error &&
      (m.blocks || []).some((b) => b.type === 'text' && b.text),
  );
  if (!firstUser || !firstAssistant) return;

  session.titleAttempts = (session.titleAttempts || 0) + 1;
  const userText = String(firstUser.text || '').slice(0, 800);
  const assistantText = (firstAssistant.blocks || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .slice(0, 800);
  const instruction = `You write short chat titles. Given the exchange below, reply with ONLY a concise title in the language of the user (2-6 words, or 4-12 Chinese characters). No quotes, no trailing punctuation, no explanation.\n\nUser: ${userText}\n\nAssistant: ${assistantText}`;

  try {
    const upstream = await fetch(`${stt.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${stt.apiKey}`,
      },
      body: JSON.stringify({
        model: appSettings.titleModel || DEFAULT_TITLE_MODEL,
        messages: [{ role: 'user', content: instruction }],
        max_tokens: 48,
        temperature: 0.3,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
    const data = await upstream.json();
    let title = String(data?.choices?.[0]?.message?.content || '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["'“”「」『』]+|["'“”「」『』]+$/g, '')
      .replace(/[。.!！?？:：;；]+$/g, '')
      .trim();
    if (!title) throw new Error('empty title');
    if (title.length > 48) title = title.slice(0, 48).trim();
    session.title = title;
    session.titleGenerated = true;
    session.updatedAt = Date.now();
    scheduleSave();
    emitSSE(session.id, 'session_title', { title });
  } catch (err) {
    console.error(`title generation failed for ${session.id}: ${err?.message || err}`);
    scheduleSave();
  }
}

// ---------------------------------------------------------------------------
// Per-run "what changed" summary (silent on failure, never blocks a run)
// ---------------------------------------------------------------------------
async function maybeGenerateSummary(session, assistantMsg) {
  if (appSettings.runSummary === false) return;
  const stt = appSettings.stt;
  if (!stt.apiKey) return;
  const idx = session.messages.findIndex((m) => m.id === assistantMsg.id);
  if (idx < 0) return;
  const recent = session.messages.slice(Math.max(0, idx - 5), idx + 1);
  const lines = [];
  for (const m of recent) {
    if (m.role === 'user' && m.text) lines.push(`User: ${String(m.text).slice(0, 400)}`);
    if (m.role === 'assistant') {
      const text = (m.blocks || []).filter((b) => b.type === 'text').map((b) => b.text).join(' ').slice(0, 600);
      const tools = (m.blocks || []).filter((b) => b.type === 'tool').map((b) => b.name).slice(0, 12);
      if (text) lines.push(`Assistant: ${text}`);
      if (tools.length) lines.push(`Tools: ${tools.join(', ')}`);
    }
  }
  if (!lines.length) return;
  const instruction = `Summarize what changed in the last turn in 1-2 short sentences. Mention files/tools only if evident. Reply in the language the user is using. No markdown, no quotes, no preamble.

${lines.join('\n').slice(0, 4000)}`;
  try {
    const upstream = await fetch(`${stt.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stt.apiKey}` },
      body: JSON.stringify({
        model: appSettings.titleModel || DEFAULT_TITLE_MODEL,
        messages: [{ role: 'user', content: instruction }],
        max_tokens: 120,
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
    const data = await upstream.json();
    const text = String(data?.choices?.[0]?.message?.content || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 280);
    if (!text) throw new Error('empty summary');
    session.runSummary = { text, ts: Date.now(), runId: assistantMsg.runId || null, msgId: assistantMsg.id };
    session.updatedAt = Date.now();
    scheduleSave();
    emitSSE(session.id, 'run_summary', { text, msgId: assistantMsg.id, runId: assistantMsg.runId || null }, assistantMsg.runId || null);
  } catch (err) {
    console.log(`run summary skipped for ${session.id}: ${err?.message || err}`);
  }
}

// ---------------------------------------------------------------------------
// Watchdog (disk / memory alerts, at most once per issue per day)
// ---------------------------------------------------------------------------
const alertSent = new Map();
async function sendSystemAlert(kind, title, body) {
  const cfg = normalizeNotify(appSettings.notify);
  if (!cfg.enabled || !cfg.url) return;
  const key = `${kind}:${new Date().toISOString().slice(0, 10)}`;
  if (alertSent.has(key)) return;
  alertSent.set(key, Date.now());
  const link = `${PUBLIC_ORIGIN}/`;
  try {
    if (cfg.provider === 'ntfy') {
      await fetch(`${cfg.url.replace(/\/+$/, '')}/${encodeURIComponent(cfg.topic || 'elsewhere')}`, {
        method: 'POST',
        headers: { Title: title, Tags: 'warning', Priority: 'high', Click: link, 'Content-Type': 'text/plain; charset=utf-8' },
        body,
        signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
      });
    } else {
      await fetch(cfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app: APP_NAME, event: 'watchdog', kind, status: 'warning', preview: body, url: link, ts: Date.now() }),
        signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
      });
    }
    console.log(`watchdog alert sent: ${kind}`);
  } catch (err) {
    console.error(`watchdog alert failed: ${err?.message || err}`);
  }
}

async function runWatchdog() {
  try {
    const st = fs.statfsSync(DATA_DIR);
    const usedRatio = 1 - st.bavail / st.blocks;
    if (usedRatio > 0.9) {
      void sendSystemAlert('disk', `${APP_NAME} · disk ${Math.round(usedRatio * 100)}%`, `Host disk is ${Math.round(usedRatio * 100)}% full.`);
    }
  } catch {}
  const rss = process.memoryUsage().rss;
  if (rss > 1536 * 1024 * 1024) {
    void sendSystemAlert('rss', `${APP_NAME} · memory ${Math.round(rss / 1048576)}MB`, `Server RSS is ${Math.round(rss / 1048576)}MB.`);
  }
}

// ---------------------------------------------------------------------------
// HTTP Helpers & Router
// ---------------------------------------------------------------------------
function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > limit) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function serveStatic(res, relPath) {
  const clean = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let full = path.join(PUBLIC_DIR, clean);
  if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    full = path.join(PUBLIC_DIR, 'index.html');
    if (!fs.existsSync(full)) {
      res.writeHead(404);
      res.end('Frontend not built. Run: cd web && npm run build');
      return;
    }
  }
  const ext = path.extname(full);
  const isAsset = full.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : (ext === '.html' ? 'no-cache' : 'public, max-age=3600'),
  });
  fs.createReadStream(full).pipe(res);
}

const MENTION_SKIP_DIRS = new Set([
  '.git', 'node_modules', '.next', 'dist', 'build', 'out', 'target',
  '.cache', '.venv', 'venv', '__pycache__', '.turbo', 'coverage',
]);

async function listMentionFiles(root, query, limit = 20) {
  const q = query.toLowerCase();
  const results = [];
  let scanned = 0;

  async function walk(dir, rel, depth) {
    if (depth > 5 || scanned > 4000 || results.length >= limit * 4) return;
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (scanned++ > 4000 || results.length >= limit * 4) return;
      const name = entry.name;
      if (name.startsWith('.')) continue;
      const relPath = rel ? `${rel}/${name}` : name;
      if (entry.isDirectory()) {
        if (MENTION_SKIP_DIRS.has(name)) continue;
        await walk(path.join(dir, name), relPath, depth + 1);
      } else if (entry.isFile()) {
        if (/\s/.test(relPath)) continue;
        if (q && !name.toLowerCase().includes(q) && !relPath.toLowerCase().includes(q)) continue;
        results.push({ path: relPath, name, dir: rel });
      }
    }
  }

  await walk(root, '', 0);

  const rank = (item) => {
    const name = item.name.toLowerCase();
    if (!q) return item.path.split('/').length;
    if (name === q) return 0;
    if (name.startsWith(q)) return 1;
    if (name.includes(q)) return 2;
    return 3;
  };
  results.sort((a, b) => rank(a) - rank(b) || a.path.length - b.path.length || a.path.localeCompare(b.path));
  return results.slice(0, limit);
}


// ---------------------------------------------------------------------------
// Elsewhere MCP Server (Streamable HTTP at /mcp + stdio bridge)
// ---------------------------------------------------------------------------
function buildCurrentMissionSnapshot() {
  let disk = null;
  try {
    const st = fs.statfsSync(DATA_DIR);
    disk = { freeBytes: st.bavail * st.bsize, totalBytes: st.blocks * st.bsize };
  } catch {}
  const snapshot = buildMissionSnapshot({
    sessions,
    activeRuns,
    approvals: approvalStore.pending(),
    now: Date.now(),
    schedules: schedules.map((sg) => {
      const pub = publicSchedule(sg);
      return {
        id: pub.id,
        name: pub.name,
        enabled: pub.enabled,
        cron: pub.cron,
        timezone: pub.timezone,
        cwd: pub.cwd,
        cli: pub.cli,
        model: pub.model,
        nextRunAt: pub.nextRunAt,
        nextRunAtIso: pub.nextRunAtIso,
        lastRunAt: pub.lastRunAt,
        lastStatus: pub.lastStatus,
        lastSessionId: pub.lastSessionId,
      };
    }),
  });
  return { ...snapshot, disk };
}

const mcpHandler = createMcpHandler({
  publicOrigin: PUBLIC_ORIGIN,
  listAdapters,
  getDefaultAdapterId,
  listSessions({ limit = 15, activeOnly = false } = {}) {
    let list = Array.from(sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    if (activeOnly) list = list.filter((s) => activeRuns.has(s.id));
    return list.slice(0, limit).map((s) => {
      const active = activeRuns.get(s.id);
      return {
        id: s.id,
        title: s.title,
        cwd: s.cwd,
        cli: s.cli || 'pi',
        model: s.model,
        running: Boolean(active),
        runPhase: active?.assistantMsg?.runPhase || null,
        worktree: s.worktree ? { branch: s.worktree.branch, path: s.worktree.path } : null,
        updatedAt: s.updatedAt,
        messageCount: s.messages.length,
      };
    });
  },
  getSession(sid, { detailed = false } = {}) {
    const s = sessions.get(sid);
    if (!s) return null;
    if (!detailed) return s;
    const active = activeRuns.get(s.id);
    const lastAssistant = [...s.messages].reverse().find((m) => m.role === 'assistant') || null;
    const pendingApprovals = approvalStore.pending().filter((a) => a.sessionId === s.id);
    return {
      id: s.id,
      title: s.title,
      cwd: s.cwd,
      cli: s.cli || 'pi',
      model: s.model,
      permissionMode: s.permissionMode || 'full',
      worktree: s.worktree || null,
      running: Boolean(active),
      activeRunId: active?.runId || null,
      runPhase: active?.assistantMsg?.runPhase || null,
      messageCount: s.messages.length,
      updatedAt: s.updatedAt,
      latestAssistantText: lastAssistant?.text ? String(lastAssistant.text).slice(-4000) : '',
      latestAssistantError: lastAssistant?.error || null,
      pendingApprovals: pendingApprovals.map((a) => ({
        id: a.id,
        title: a.title,
        kind: a.kind,
        createdAt: a.createdAt,
      })),
    };
  },
  async createSession({ title, cwd, cli, model, permissionMode, useWorktree, branchName } = {}) {
    let input = {
      title,
      cwd: typeof cwd === 'string' && cwd ? cwd : HOME,
      cli,
      model,
      permissionMode: permissionMode || 'auto',
    };
    if (useWorktree) {
      const id = crypto.randomUUID();
      const worktree = await createWorktree({
        repoCwd: input.cwd,
        id,
        rootDir: WORKTREES_DIR,
        ...(branchName ? { branchName } : {}),
      });
      input = {
        ...input,
        id,
        cwd: worktree.path,
        workspaceRoot: worktree.repoRoot,
        worktree,
      };
    }
    return createSession(input);
  },
  async startRun(session, prompt, opts = {}) {
    if (opts.permissionMode) {
      session.permissionMode = normalizePermissionMode(opts.permissionMode, session.permissionMode || 'auto');
    }
    const runId = await startRun(session, prompt, {});
    const active = activeRuns.get(session.id);
    return { runId: active?.runId || runId || null };
  },
  async abortSessionRun(sid) {
    const session = sessions.get(sid);
    if (!session) return { ok: false, error: `Session '${sid}' not found` };
    const run = activeRuns.get(sid);
    const adapter = getAdapter(session.cli);
    const stopMode = adapter.capabilities?.stop || 'cancel';
    if (!run) return { ok: true, alreadyFinished: true, stopMode };
    run.aborted = true;
    try { approvalStore.cancelForRun(sid, run.runId, 'aborted'); } catch {}
    if (typeof run.cancel === 'function') {
      try { run.cancel(); } catch {}
      run.killTimer = setTimeout(() => {
        if (!run.terminal) { try { run.proc?.kill('SIGKILL'); } catch {} }
      }, 5000);
    } else if (stopMode === 'cancel') {
      try { run.proc?.kill('SIGTERM'); } catch {}
      run.killTimer = setTimeout(() => {
        if (!run.terminal) { try { run.proc?.kill('SIGKILL'); } catch {} }
      }, 3000);
    }
    return { ok: true, alreadyFinished: false, runId: run.runId, stopMode };
  },
  getMissionSnapshot: buildCurrentMissionSnapshot,
  async requestApproval({ title, detail, sessionId, cwd, kind } = {}) {
    let targetSession = sessionId ? sessions.get(sessionId) : null;
    if (!targetSession) {
      targetSession = createSession({
        title: `Approval: ${String(title || '').slice(0, 40)}`,
        cwd: cwd || HOME,
        cli: getDefaultAdapterId(),
        permissionMode: 'ask',
      });
    }
    const { record, promise } = approvalStore.create({
      sessionId: targetSession.id,
      runId: `mcp-${crypto.randomUUID().slice(0, 8)}`,
      messageId: null,
      toolCallId: `mcp-approval-${crypto.randomUUID().slice(0, 8)}`,
      cli: targetSession.cli || 'mcp',
      cwd: cwd || targetSession.cwd || HOME,
      title,
      kind: kind || 'external',
      preview: detail || '',
      locations: [],
      options: [
        { optionId: 'allow_once', name: 'Approve', kind: 'allow_once' },
        { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' },
      ],
    });
    const decision = await promise;
    return {
      approvalId: record.id,
      sessionId: targetSession.id,
      decision: decision?.decision || decision?.status || 'unknown',
      reason: decision?.reason || null,
    };
  },
  async browserOpen({ url: targetUrl, sessionId, title } = {}) {
    let session = sessionId ? sessions.get(sessionId) : null;
    if (!session) {
      session = createSession({
        title: title || `Browser: ${String(targetUrl || '').slice(0, 40)}`,
        cwd: HOME,
        cli: getDefaultAdapterId(),
      });
    }
    const bKey = browserManager.bindSession(session.id, session.browserKey || session.id);
    const out = await browserManager.performAction(session.id, bKey, {
      action: 'goto',
      url: targetUrl,
    });
    const state = await browserManager.getPublicState(bKey);
    return {
      sessionId: session.id,
      url: state?.url || targetUrl,
      title: state?.title || '',
      takeoverActive: Boolean(state?.takeover?.active),
      result: out,
    };
  },
  async browserAction({ sessionId, action, args = {} } = {}) {
    const session = sessions.get(sessionId);
    if (!session) throw new Error(`Session '${sessionId}' not found`);
    const bKey = browserManager.bindSession(session.id, session.browserKey || session.id);
    if (action === 'read' || action === 'snapshot') {
      const snapshot = await browserManager.snapshot(session.id, bKey, {
        tabId: args.tabId || null,
        source: 'mcp',
      });
      const state = await browserManager.getPublicState(bKey);
      return { sessionId: session.id, action, snapshot, url: state?.url || '', title: state?.title || '' };
    }
    if (action === 'request_takeover' || action === 'takeover') {
      const state = await browserManager.startTakeover(session.id, bKey, args.reason || 'Human intervention requested via MCP');
      return { sessionId: session.id, action, takeoverActive: true, state };
    }
    if (action === 'verify') {
      const out = await browserManager.verify(session.id, bKey, args);
      return { sessionId: session.id, action, result: out };
    }
    if (action === 'screenshot') {
      const state = await browserManager.getPublicState(bKey);
      return {
        sessionId: session.id,
        action,
        url: state?.url || '',
        title: state?.title || '',
        screenshotEndpoint: `${PUBLIC_ORIGIN.replace(/\/$/, '')}/api/sessions/${encodeURIComponent(session.id)}/browser/screenshot`,
      };
    }
    const out = await browserManager.performAction(session.id, bKey, { action, ...args });
    return { sessionId: session.id, action, result: out };
  },
  async browserClose(sessionId) {
    const session = sessions.get(sessionId);
    if (!session) return { ok: false, error: `Session '${sessionId}' not found` };
    const bKey = session.browserKey || session.id;
    await browserManager.closeSession(session.id, bKey);
    return { ok: true, sessionId: session.id };
  },
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const method = req.method || 'GET';

  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (process.env.FORCE_HTTPS_REDIRECT === '1' && PUBLIC_ORIGIN && !req.socket.encrypted && forwardedProto !== 'https') {
    res.writeHead(308, { Location: `${PUBLIC_ORIGIN}${req.url || '/'}` });
    res.end();
    return;
  }

  try {
    if (method === 'GET' && !pathname.startsWith('/api/') && pathname !== '/mcp') {
      return serveStatic(res, pathname === '/' ? 'index.html' : pathname.slice(1));
    }

    if (method === 'GET' && pathname === '/api/auth/status') {
      return sendJson(res, 200, {
        authEnabled: authGuard.enabled,
        authenticated: authGuard.isAuthorized(req, url),
      });
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readBody(req).catch(() => ({}));
      if (!authGuard.verifyToken(body?.token)) {
        return sendJson(res, 401, { error: 'Invalid token' });
      }
      const isSecure = Boolean(req.socket.encrypted || forwardedProto === 'https');
      res.setHeader('set-cookie', authGuard.buildAuthCookieHeader(isSecure));
      return sendJson(res, 200, { ok: true, authEnabled: authGuard.enabled });
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      res.setHeader('set-cookie', authGuard.buildClearCookieHeader());
      return sendJson(res, 200, { ok: true });
    }

    if (authGuard.enabled && !authGuard.isExempt(pathname) && !authGuard.isAuthorized(req, url)) {
      return sendJson(res, 401, { error: 'Authentication required (provide Authorization: Bearer <ELSEWHERE_TOKEN>)' });
    }

    if (pathname === '/mcp') {
      if (method === 'GET') {
        return sendJson(res, 200, {
          name: 'elsewhere',
          version: '1.1.0',
          transport: 'streamable-http',
          endpoint: `${PUBLIC_ORIGIN.replace(/\/$/, '')}/mcp`,
          tools: mcpHandler.tools.map((t) => ({ name: t.name, description: t.description })),
        });
      }
      if (method === 'POST') {
        const body = await readBody(req).catch(() => null);
        if (!body) {
          return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        }
        if (Array.isArray(body)) {
          const results = [];
          for (const item of body) {
            const out = await mcpHandler.handleMessage(item);
            if (out !== null) results.push(out);
          }
          if (results.length === 0) {
            res.writeHead(204);
            res.end();
            return;
          }
          return sendJson(res, 200, results);
        }
        const out = await mcpHandler.handleMessage(body);
        if (out === null) {
          res.writeHead(204);
          res.end();
          return;
        }
        return sendJson(res, 200, out);
      }
      return sendJson(res, 405, { error: 'Method not allowed' });
    }

    if (method === 'GET' && pathname.startsWith('/api/uploads/')) {
      const parts = pathname.slice('/api/uploads/'.length).split('/');
      if (parts.length !== 2) return sendJson(res, 400, { error: 'Bad upload path' });
      const sid = decodeURIComponent(parts[0]);
      const file = path.basename(decodeURIComponent(parts[1]));
      const dir = attachmentDir(sid);
      const full = path.join(dir, file);
      if (!full.startsWith(dir + path.sep) || !fs.existsSync(full)) {
        return sendJson(res, 404, { error: 'Not found' });
      }
      const buf = fs.readFileSync(full);
      res.writeHead(200, {
        'content-type': attachmentMimeFor(file),
        'content-length': buf.length,
        'cache-control': 'private, max-age=31536000, immutable',
      });
      res.end(buf);
      return;
    }

    if (method === 'GET' && pathname === '/api/config') {
      const adapters = listAdapters();
      const defaultCli = getDefaultAdapterId();
      const def = adapters.find((a) => a.id === defaultCli) || adapters[0];
      return sendJson(res, 200, {
        appName: APP_NAME,
        hostname: os.hostname(),
        defaultCli,
        defaultModel: def?.defaultModel || 'najib',
        defaultThinking: def?.defaultThinking || 'medium',
        adapters,
        quickDirs: getQuickDirs(),
        homeDir: HOME,
        sttEnabled: appSettings.stt.enabled,
      });
    }

    if (method === 'GET' && pathname === '/api/settings') {
      return sendJson(res, 200, { appName: APP_NAME, settings: publicSettings() });
    }

    if (method === 'PUT' && pathname === '/api/settings') {
      let body;
      try {
        body = await readBody(req);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
      const stt = body?.stt || body || {};
      const next = { ...appSettings.stt };
      if (typeof stt.enabled === 'boolean') next.enabled = stt.enabled;
      if (typeof stt.baseUrl === 'string') {
        const baseUrl = stt.baseUrl.trim().replace(/\/+$/, '');
        if (!/^https?:\/\//i.test(baseUrl)) {
          return sendJson(res, 400, { error: 'API Base URL 必须以 http:// 或 https:// 开头' });
        }
        next.baseUrl = baseUrl;
      }
      if (typeof stt.model === 'string' && stt.model.trim()) next.model = stt.model.trim();
      if (typeof stt.language === 'string') next.language = stt.language.trim() || 'auto';
      if (typeof stt.apiKey === 'string' && stt.apiKey.trim()) next.apiKey = stt.apiKey.trim();
      if (stt.clearApiKey === true) next.apiKey = '';
      const nextSettings = { ...appSettings, stt: next };
      if (typeof body?.autoResume === 'boolean') nextSettings.autoResume = body.autoResume;
      if (typeof body?.autoTitle === 'boolean') nextSettings.autoTitle = body.autoTitle;
      if (typeof body?.runSummary === 'boolean') nextSettings.runSummary = body.runSummary;
      if (typeof body?.titleModel === 'string' && body.titleModel.trim()) {
        nextSettings.titleModel = body.titleModel.trim();
      }
      if (body?.queueMode === 'queue' || body?.queueMode === 'interrupt') {
        nextSettings.queueMode = body.queueMode;
      }
      if (Array.isArray(body?.pinnedProjects)) {
        nextSettings.pinnedProjects = body.pinnedProjects.filter(
          (p) => typeof p === 'string' && p.trim(),
        );
      }
      if (['light', 'dark', 'system'].includes(body?.theme)) nextSettings.theme = body.theme;
      if (['compact', 'standard', 'detailed'].includes(body?.detailLevel)) {
        nextSettings.detailLevel = body.detailLevel;
      }
      if (body?.language === 'en' || body?.language === 'zh') nextSettings.language = body.language;
      if (Number.isInteger(body?.maxConcurrentRuns) && body.maxConcurrentRuns >= 1 && body.maxConcurrentRuns <= 8) {
        nextSettings.maxConcurrentRuns = body.maxConcurrentRuns;
      }
      if (body?.notify && typeof body.notify === 'object') {
        const inc = body.notify;
        const notify = normalizeNotify(appSettings.notify);
        if (typeof inc.enabled === 'boolean') notify.enabled = inc.enabled;
        if (inc.provider === 'ntfy' || inc.provider === 'webhook') notify.provider = inc.provider;
        if (typeof inc.url === 'string' && inc.url.trim() && !inc.url.includes('••')) {
          if (!/^https?:\/\//i.test(inc.url.trim())) {
            return sendJson(res, 400, { error: '通知地址必须以 http:// 或 https:// 开头' });
          }
          notify.url = inc.url.trim().replace(/\/+$/, '');
        }
        if (inc.clearUrl === true) notify.url = '';
        if (typeof inc.topic === 'string' && inc.topic.trim() && !inc.topic.includes('••')) {
          notify.topic = inc.topic.trim();
        }
        if (inc.clearTopic === true) notify.topic = '';
        if (typeof inc.includePreview === 'boolean') notify.includePreview = inc.includePreview;
        if (inc.events && typeof inc.events === 'object') {
          for (const key of Object.keys(notify.events)) {
            if (typeof inc.events[key] === 'boolean') notify.events[key] = inc.events[key];
          }
        }
        nextSettings.notify = notify;
      }
      appSettings = nextSettings;
      persistSettings();
      return sendJson(res, 200, { ok: true, appName: APP_NAME, settings: publicSettings() });
    }


    if (method === 'POST' && pathname === '/api/settings/notify-test') {
      try {
        await sendTestNotification();
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        const msg = err?.name === 'TimeoutError' ? '请求超时（5s）' : err?.message || String(err);
        return sendJson(res, 502, { error: `测试发送失败：${msg}` });
      }
    }

    if (method === 'GET' && pathname === '/api/health') {
      let disk = null;
      try {
        const st = fs.statfsSync(DATA_DIR);
        disk = { freeBytes: st.bavail * st.bsize, totalBytes: st.blocks * st.bsize };
      } catch {}
      let journalBytes = 0;
      try {
        for (const f of fs.readdirSync(JOURNAL_DIR)) {
          try { journalBytes += fs.statSync(path.join(JOURNAL_DIR, f)).size; } catch {}
        }
      } catch {}
      return sendJson(res, 200, {
        ok: true,
        uptimeSec: Math.round(process.uptime()),
        pid: process.pid,
        rssBytes: process.memoryUsage().rss,
        sessions: sessions.size,
        activeRuns: Array.from(activeRuns.entries()).map(([sessionId, r]) => ({ sessionId, runId: r.runId })),
        maxConcurrentRuns: appSettings.maxConcurrentRuns,
        disk,
        journalBytes,
        schedules: schedules.length,
        hooks: hooks.length,
        deploying,
      });
    }

    if (method === 'GET' && pathname === '/api/mission-control') {
      let disk = null;
      try {
        const st = fs.statfsSync(DATA_DIR);
        disk = { freeBytes: st.bavail * st.bsize, totalBytes: st.blocks * st.bsize };
      } catch {}
      const snapshot = buildMissionSnapshot({
        sessions,
        activeRuns,
        approvals: approvalStore.pending(),
        now: Date.now(),
        schedules: schedules.map((sg) => {
          const pub = publicSchedule(sg);
          return {
            id: pub.id,
            name: pub.name,
            enabled: pub.enabled,
            cron: pub.cron,
            timezone: pub.timezone,
            cwd: pub.cwd,
            cli: pub.cli,
            model: pub.model,
            nextRunAt: pub.nextRunAt,
            nextRunAtIso: pub.nextRunAtIso,
            lastRunAt: pub.lastRunAt,
            lastStatus: pub.lastStatus,
            lastSessionId: pub.lastSessionId,
          };
        }),
      });
      return sendJson(res, 200, {
        ...snapshot,
        health: {
          uptimeSec: Math.round(process.uptime()),
          rssBytes: process.memoryUsage().rss,
          disk,
          deploying,
          maxConcurrentRuns: appSettings.maxConcurrentRuns,
          hostname: HOST,
        },
      });
    }

    if (method === 'GET' && pathname === '/api/approvals') {
      return sendJson(res, 200, {
        approvals: approvalStore.pending(),
        timeoutMs: DEFAULT_APPROVAL_TIMEOUT_MS,
      });
    }

    const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)$/);
    if (approvalMatch && method === 'POST') {
      const approvalId = decodeURIComponent(approvalMatch[1]);
      const current = approvalStore.get(approvalId);
      if (!current) return sendJson(res, 404, { error: '审批不存在' });
      if (current.status !== 'pending') {
        return sendJson(res, 409, { error: '该审批已结束', approval: current });
      }
      const body = await readBody(req).catch(() => ({}));
      const decision = body?.decision;
      if (!['approve', 'reject', 'cancel'].includes(decision)) {
        return sendJson(res, 400, { error: 'decision 必须是 approve / reject / cancel' });
      }
      const resolved = approvalStore.resolve(approvalId, { decision, reason: 'user' });
      if (!resolved) return sendJson(res, 409, { error: '该审批已结束' });
      return sendJson(res, 200, { ok: true, approval: resolved.approval, outcome: resolved.outcome });
    }

    if (method === 'GET' && pathname === '/api/usage') {
      const days = Math.min(90, Math.max(1, Number(url.searchParams.get('days')) || 7));
      const since = Date.now() - days * 24 * 60 * 60 * 1000;
      const buckets = new Map();
      const byCli = {};
      const byModel = {};
      const totals = { runs: 0, inputTokens: 0, outputTokens: 0, durationMs: 0, failed: 0, interrupted: 0 };
      const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
      for (const session of sessions.values()) {
        for (const m of session.messages || []) {
          if (m.role !== 'assistant') continue;
          const ts = m.timestamp || m.startedAt;
          if (!ts || ts < since) continue;
          totals.runs += 1;
          if (m.runPhase === 'failed') totals.failed += 1;
          if (m.runPhase === 'interrupted') totals.interrupted += 1;
          const u = m.usage || {};
          const inTok = num(u.prompt_tokens ?? u.input_tokens ?? u.inputTokens ?? u.input);
          const outTok = num(u.completion_tokens ?? u.output_tokens ?? u.outputTokens ?? u.output);
          const dur = num(m.durationMs);
          const day = new Date(ts).toISOString().slice(0, 10);
          const b = buckets.get(day) || { date: day, runs: 0, inputTokens: 0, outputTokens: 0, durationMs: 0, failed: 0 };
          b.runs += 1;
          b.inputTokens += inTok;
          b.outputTokens += outTok;
          b.durationMs += dur;
          if (m.runPhase === 'failed') b.failed += 1;
          buckets.set(day, b);
          totals.inputTokens += inTok;
          totals.outputTokens += outTok;
          totals.durationMs += dur;
          const cliKey = m.cli || session.cli || 'unknown';
          byCli[cliKey] = byCli[cliKey] || { runs: 0, durationMs: 0 };
          byCli[cliKey].runs += 1;
          byCli[cliKey].durationMs += dur;
          const modelKey = m.responseModel || m.model || session.model || 'unknown';
          byModel[modelKey] = byModel[modelKey] || { runs: 0, inputTokens: 0, outputTokens: 0 };
          byModel[modelKey].runs += 1;
          byModel[modelKey].inputTokens += inTok;
          byModel[modelKey].outputTokens += outTok;
        }
      }
      const list = Array.from(buckets.values()).sort((a, b) => a.date.localeCompare(b.date));
      return sendJson(res, 200, { days, since, buckets: list, totals, byCli, byModel });
    }

    const changeMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/changes(?:\/(diff|revert))?$/);
    if (changeMatch) {
      const session = sessions.get(decodeURIComponent(changeMatch[1]));
      if (!session) return sendJson(res, 404, { error: 'Session not found' });
      const sub = changeMatch[2];
      if (!sub && method === 'GET') {
        try {
          return sendJson(res, 200, await listGitChanges(session));
        } catch (err) {
          return sendJson(res, err.status || 500, { error: err.message });
        }
      }
      if (sub === 'diff' && method === 'GET') {
        const rel = url.searchParams.get('path') || '';
        try {
          const diff = await fileDiff(session, rel);
          return sendJson(res, 200, { path: rel, diff });
        } catch (err) {
          return sendJson(res, err.status || 500, { error: err.message });
        }
      }
      if (sub === 'revert' && method === 'POST') {
        if (activeRuns.has(session.id)) {
          return sendJson(res, 409, { error: '任务运行中，停止后才能回退文件' });
        }
        const body = await readBody(req).catch(() => ({}));
        const rel = typeof body.path === 'string' ? body.path : '';
        const abs = safeRelPath(session.cwd, rel);
        if (!abs) return sendJson(res, 400, { error: '非法路径' });
        const status = await runGit(session.cwd, ['status', '--porcelain=v1', '--', rel]).catch(() => '');
        if (!status.trim()) return sendJson(res, 400, { error: '该文件没有未提交的改动' });
        if (status.trim().startsWith('??')) {
          return sendJson(res, 400, { error: '仅支持回退已跟踪文件（未跟踪的新文件不会被删除）' });
        }
        if (body.confirm !== true) {
          const preview = await fileDiff(session, rel).catch(() => '');
          return sendJson(res, 200, { requiresConfirm: true, path: rel, status: status.trim(), diff: preview });
        }
        try {
          await runGit(session.cwd, ['checkout', '--', rel]);
        } catch (err) {
          return sendJson(res, 400, { error: `回退失败：${err.message}` });
        }
        return sendJson(res, 200, { ok: true, path: rel });
      }
    }

    if (pathname === '/api/schedules') {
      if (method === 'GET') {
        return sendJson(res, 200, {
          schedules: schedules.map((sg) => ({
            ...publicSchedule(sg),
          })),
        });
      }
      if (method === 'POST') {
        const body = await readBody(req).catch(() => null);
        if (!body) return sendJson(res, 400, { error: 'invalid body' });
        try {
          parseCron(String(body.cron || ''));
        } catch (err) {
          return sendJson(res, 400, { error: `Cron 表达式无效：${err.message}` });
        }
        if (typeof body.prompt !== 'string' || !body.prompt.trim()) {
          return sendJson(res, 400, { error: '任务提示词不能为空' });
        }
        const sg = normalizeSchedule({ ...body, id: crypto.randomUUID(), createdAt: Date.now() });
        scheduleNextRun(sg);
        schedules.push(sg);
        persistSchedules();
        return sendJson(res, 200, { schedule: publicSchedule(sg) });
      }
    }

    const scheduleMatch = pathname.match(/^\/api\/schedules\/([^/]+)(?:\/(run))?$/);
    if (scheduleMatch) {
      const sg = schedules.find((x) => x.id === scheduleMatch[1]);
      if (!sg) return sendJson(res, 404, { error: 'schedule not found' });
      if (method === 'POST' && scheduleMatch[2] === 'run') {
        if (deploying) return sendJson(res, 503, { error: '服务正在重启' });
        if (activeRuns.size >= (appSettings.maxConcurrentRuns || 4)) {
          return sendJson(res, 429, { error: '并发任务已达上限，请稍后再试' });
        }
        await fireSchedule(sg, 'manual');
        return sendJson(res, 200, { ok: true, schedule: publicSchedule(sg) });
      }
      if (method === 'PATCH') {
        const body = await readBody(req).catch(() => null);
        if (!body) return sendJson(res, 400, { error: 'invalid body' });
        if (typeof body.cron === 'string') {
          try {
            parseCron(body.cron);
          } catch (err) {
            return sendJson(res, 400, { error: `Cron 表达式无效：${err.message}` });
          }
          sg.cron = body.cron.trim();
        }
        if (typeof body.name === 'string' && body.name.trim()) sg.name = body.name.trim().slice(0, 80);
        if (typeof body.enabled === 'boolean') sg.enabled = body.enabled;
        if (typeof body.prompt === 'string' && body.prompt.trim()) sg.prompt = body.prompt.slice(0, 8000);
        if (typeof body.timezone === 'string') sg.timezone = body.timezone.trim();
        if (typeof body.cwd === 'string' && body.cwd) sg.cwd = body.cwd;
        if (typeof body.cli === 'string' && body.cli) {
          try {
            const adapter = getAdapter(body.cli);
            sg.cli = adapter.id;
            sg.model = adapter.getDefaultModel();
            sg.thinking = adapter.getDefaultThinking();
          } catch {
            return sendJson(res, 400, { error: '未知 CLI' });
          }
        }
        if (typeof body.model === 'string' && body.model) sg.model = body.model;
        if (typeof body.thinking === 'string') sg.thinking = body.thinking;
        if (typeof body.notify === 'boolean') sg.notify = body.notify;
        sg.updatedAt = Date.now();
        scheduleNextRun(sg);
        persistSchedules();
        return sendJson(res, 200, { schedule: publicSchedule(sg) });
      }
      if (method === 'DELETE') {
        schedules = schedules.filter((x) => x.id !== sg.id);
        persistSchedules();
        return sendJson(res, 200, { ok: true });
      }
    }

    if (pathname === '/api/hooks') {
      if (method === 'GET') {
        return sendJson(res, 200, { hooks: hooks.map(publicHook) });
      }
      if (method === 'POST') {
        const body = await readBody(req).catch(() => null);
        if (!body) return sendJson(res, 400, { error: 'invalid body' });
        const hook = normalizeHook({ ...body, id: crypto.randomUUID(), createdAt: Date.now() });
        hooks.push(hook);
        persistHooks();
        return sendJson(res, 200, { hook: publicHook(hook), token: hook.token });
      }
    }

    const hookMatch = pathname.match(/^\/api\/hooks\/([^/]+)(?:\/(regenerate))?$/);
    if (hookMatch) {
      const hook = hooks.find((h) => h.id === hookMatch[1]);
      if (!hook) return sendJson(res, 404, { error: 'hook not found' });

      if (method === 'POST' && !hookMatch[2]) {
        // Public trigger endpoint: Bearer token auth, timing-safe comparison.
        const auth = String(req.headers.authorization || '');
        const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        if (!token || !tokenEquals(token, hook.token)) {
          return sendJson(res, 401, { error: 'unauthorized' });
        }
        if (!hook.enabled) return sendJson(res, 403, { error: 'hook disabled' });
        const body = await readBody(req).catch(() => ({}));
        try {
          const result = await triggerHook(req, hook, body);
          return sendJson(res, 200, result);
        } catch (err) {
          if (err?.status === 429) return sendJson(res, 429, { error: err.message });
          if (err?.status === 400) return sendJson(res, 400, { error: err.message });
          return sendJson(res, 500, { error: err?.message || 'failed to trigger hook' });
        }
      }

      if (method === 'POST' && hookMatch[2] === 'regenerate') {
        hook.token = crypto.randomBytes(32).toString('hex');
        persistHooks();
        return sendJson(res, 200, { token: hook.token, hook: publicHook(hook) });
      }
      if (method === 'PATCH') {
        const body = await readBody(req).catch(() => null);
        if (!body) return sendJson(res, 400, { error: 'invalid body' });
        if (typeof body.name === 'string' && body.name.trim()) hook.name = body.name.trim().slice(0, 80);
        if (typeof body.enabled === 'boolean') hook.enabled = body.enabled;
        if (typeof body.cwd === 'string' && body.cwd) hook.cwd = body.cwd;
        if (typeof body.promptTemplate === 'string') hook.promptTemplate = body.promptTemplate.slice(0, 8000);
        persistHooks();
        return sendJson(res, 200, { hook: publicHook(hook) });
      }
      if (method === 'DELETE') {
        hooks = hooks.filter((h) => h.id !== hook.id);
        persistHooks();
        return sendJson(res, 200, { ok: true });
      }
    }

    if (method === 'POST' && pathname === '/api/stt') {
      const stt = appSettings.stt;
      if (!stt.enabled) return sendJson(res, 400, { error: '语音输入未启用' });
      if (!stt.apiKey) return sendJson(res, 400, { error: '未配置 STT API Key' });

      let body;
      try {
        body = await readBody(req, 32 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
      const rawAudio = typeof body?.audio === 'string' ? body.audio : '';
      // Accept either bare base64 or a data URL (whose MIME may include ;codecs=...).
      const commaIdx = rawAudio.startsWith('data:') ? rawAudio.indexOf(',') : -1;
      const audio = commaIdx >= 0 ? rawAudio.slice(commaIdx + 1) : rawAudio;
      if (!audio) return sendJson(res, 400, { error: '缺少音频数据' });
      const audioBytes = Buffer.from(audio, 'base64');
      if (audioBytes.length < 512) {
        return sendJson(res, 400, { error: '录音数据为空或过短，请重新录制' });
      }

      const mimeType = typeof body.mimeType === 'string' && body.mimeType ? body.mimeType : 'audio/webm';
      const filename = typeof body.filename === 'string' && body.filename ? body.filename : 'speech.webm';
      const form = new FormData();
      form.append('file', new Blob([audioBytes], { type: mimeType }), filename);
      form.append('model', stt.model || 'whisper-large-v3-turbo');
      if (stt.language && stt.language !== 'auto') form.append('language', stt.language);

      try {
        const upstream = await fetch(`${stt.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${stt.apiKey}` },
          body: form,
          signal: AbortSignal.timeout(90_000),
        });
        const raw = await upstream.text();
        let data = {};
        try {
          data = JSON.parse(raw);
        } catch {}
        if (!upstream.ok) {
          const detail =
            data?.error?.message || data?.message || raw.slice(0, 300) || `HTTP ${upstream.status}`;
          return sendJson(res, 502, { error: `STT 服务返回 ${upstream.status}：${detail}` });
        }
        return sendJson(res, 200, { text: String(data.text || ''), model: stt.model });
      } catch (err) {
        const msg = err?.name === 'TimeoutError' ? '请求超时' : err?.message || String(err);
        return sendJson(res, 502, { error: `STT 请求失败：${msg}` });
      }
    }

    if (method === 'GET' && pathname === '/api/mentions') {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
      const cwdParam = url.searchParams.get('cwd') || HOME;
      const root = cwdParam.replace(/^~/, HOME);
      if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
        return sendJson(res, 400, { error: `Directory not found: ${root}` });
      }
      const items = await listMentionFiles(root, q);
      return sendJson(res, 200, { items });
    }

    if (method === 'GET' && pathname === '/api/sessions') {
      const list = Array.from(sessions.values())
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((s) => {
          const active = activeRuns.get(s.id);
          return {
            id: s.id,
            title: s.title,
            cwd: s.cwd,
            workspaceRoot: s.workspaceRoot || null,
            worktree: s.worktree || null,
            cli: s.cli || 'pi',
            model: s.model,
            thinking: s.thinking || 'medium',
            permissionMode: s.permissionMode || 'full',
            pinned: s.pinned === true,
            unread: s.unread === true,
            archived: s.archived === true,
            queueLength: Array.isArray(s.queue) ? s.queue.length : 0,
            providerSessionId: s.adapterState?.providerSessionId || null,
            branchedFrom: s.branchedFrom || null,
            createdAt: s.createdAt,
            updatedAt: s.updatedAt,
            messageCount: s.messages.length,
            running: Boolean(active),
            activeRunId: active?.runId || null,
            runPhase: active?.assistantMsg?.runPhase || null,
            interruptedRun: s.interruptedRun || null,
          };
        });
      return sendJson(res, 200, { sessions: list });
    }

    if (method === 'POST' && pathname === '/api/sessions') {
      const body = await readBody(req);
      let input = body;
      if (body.isolate === true) {
        const id = crypto.randomUUID();
        try {
          const worktree = await createWorktree({
            repoCwd: typeof body.cwd === 'string' && body.cwd ? body.cwd : HOME,
            id,
            rootDir: WORKTREES_DIR,
          });
          input = {
            ...body,
            id,
            cwd: worktree.path,
            workspaceRoot: worktree.repoRoot,
            worktree,
          };
        } catch (err) {
          return sendJson(res, 400, {
            error: err?.message || '创建隔离工作树失败',
            code: err?.code || 'WORKTREE_FAILED',
          });
        }
      }
      const session = createSession(input);
      return sendJson(res, 201, {
        session: {
          ...session,
          providerSessionId: session.adapterState?.providerSessionId || null,
          running: false,
          activeRunId: null,
        },
        latestSeq: getEventStore(session.id).seq,
      });
    }

    if (method === 'GET' && pathname === '/api/search') {
      const q = (url.searchParams.get('q') || '').trim();
      const limitParam = Number(url.searchParams.get('limit') || 40);
      const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 100) : 40;
      if (q.length < 2) return sendJson(res, 200, { query: q, hits: [] });
      const needle = q.toLowerCase();
      const hits = [];
      for (const s of sessions.values()) {
        let perSession = 0;
        for (const m of s.messages || []) {
          if (perSession >= 3) break;
          let text = '';
          if (m.role === 'user') text = m.text || m.prompt || '';
          else if (m.role === 'assistant') {
            text = (m.blocks || [])
              .filter((b) => b.type === 'text' || b.type === 'thinking')
              .map((b) => b.text)
              .join('\n');
          }
          if (!text) continue;
          const idx = text.toLowerCase().indexOf(needle);
          if (idx === -1) continue;
          const start = Math.max(0, idx - 60);
          const end = Math.min(text.length, idx + needle.length + 100);
          const snippet = `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
          hits.push({
            sessionId: s.id,
            title: s.title,
            role: m.role,
            messageId: m.id,
            snippet,
            ts: m.timestamp || s.updatedAt,
          });
          perSession++;
        }
      }
      hits.sort((a, b) => b.ts - a.ts);
      return sendJson(res, 200, { query: q, hits: hits.slice(0, limit) });
    }

    const runBrowserMatch = pathname.match(/^\/api\/browser\/run\/([^/]+)\/(state|screenshot|snapshot|action|batch|verify|needs-verification|takeover|release|interact)$/);
    const browserMatch = runBrowserMatch || pathname.match(/^\/api\/sessions\/([^/]+)\/browser\/(state|screenshot|snapshot|action|batch|verify|needs-verification|takeover|release|interact)$/);
    if (browserMatch) {
      let id;
      let bKey;
      const sub = browserMatch[2];
      if (runBrowserMatch) {
        const binding = runTokens.get(decodeURIComponent(runBrowserMatch[1]));
        if (!binding) return sendJson(res, 401, { error: 'INVALID_RUN_TOKEN', message: 'Browser run token expired or invalid' });
        id = binding.sessionId;
        bKey = browserManager.bindSession(id, binding.browserKey);
      } else {
        id = decodeURIComponent(browserMatch[1]);
        const session = sessions.get(id);
        if (!session) return sendJson(res, 404, { error: 'Session not found' });
        bKey = browserManager.bindSession(id, session.browserKey || id);
      }

      try {
        if (sub === 'state' && method === 'GET') {
          const state = await browserManager.getPublicState(bKey);
          return sendJson(res, 200, { browser: state });
        }
        if (sub === 'screenshot' && method === 'GET') {
          const buf = browserManager.getScreenshotBuffer(bKey);
          if (!buf) {
            res.writeHead(404);
            res.end('No screenshot');
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Cache-Control': 'no-store',
          });
          res.end(buf);
          return;
        }
        if (sub === 'snapshot' && method === 'POST') {
          const body = await readBody(req).catch(() => ({}));
          const snapshot = await browserManager.snapshot(id, bKey, {
            tabId: body.tabId || null,
            source: body.source || 'agent',
          });
          const state = await browserManager.getPublicState(bKey);
          return sendJson(res, 200, { snapshot, browser: state });
        }
        if (sub === 'action' && method === 'POST') {
          const body = await readBody(req);
          try {
            const out = await browserManager.performAction(id, bKey, body);
            return sendJson(res, 200, out);
          } catch (err) {
            return sendJson(res, err.status || 400, {
              error: err.code || 'BROWSER_ACTION_FAILED',
              message: err.message,
              details: err.details || null,
              step: err.step || null,
              action: err.actionRecord || null,
            });
          }
        }
        if (sub === 'batch' && method === 'POST') {
          const body = await readBody(req);
          const out = await browserManager.performBatch(id, bKey, body);
          return sendJson(res, 200, out);
        }
        if (sub === 'needs-verification' && method === 'POST') {
          const body = await readBody(req).catch(() => ({}));
          const state = await browserManager.markStepNeedsVerification(id, bKey, body);
          return sendJson(res, 200, { browser: state });
        }
        if (sub === 'verify' && method === 'POST') {
          const body = await readBody(req);
          const out = await browserManager.verify(id, bKey, body);
          return sendJson(res, 200, out);
        }
        if (sub === 'takeover' && method === 'POST') {
          const body = await readBody(req).catch(() => ({}));
          const state = await browserManager.startTakeover(id, bKey, body.reason);
          return sendJson(res, 200, { browser: state });
        }
        if (sub === 'release' && method === 'POST') {
          const out = await browserManager.releaseTakeover(id, bKey);
          return sendJson(res, 200, {
            browser: out.state,
            snapshot: out.snapshot,
            diff: out.diff,
            interruptedStepId: out.interruptedStepId,
          });
        }
        if (sub === 'interact' && method === 'POST') {
          const body = await readBody(req);
          const out = await browserManager.interact(id, bKey, body);
          return sendJson(res, 200, out);
        }
        return sendJson(res, 405, { error: 'Method not allowed' });
      } catch (err) {
        emitSSE(id, 'browser_error', {
          error: err.code || 'BROWSER_UNAVAILABLE',
          message: err.message || '浏览器服务异常',
          ts: Date.now(),
        });
        return sendJson(res, err.status || 500, {
          error: err.code || 'BROWSER_UNAVAILABLE',
          message: err.message || '浏览器服务异常',
        });
      }
    }

    const match = pathname.match(/^\/api\/sessions\/([^/]+)(?:\/(message|retry|stream|abort|branch|upload|rewind|resume|timeline|transcript|queue|worktree)(?:\/([^/]+))?)?$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      const action = match[2];
      const actionExtra = match[3] ? decodeURIComponent(match[3]) : null;
      const session = sessions.get(id);
      if (!session) return sendJson(res, 404, { error: 'Session not found' });

      if (!action && method === 'GET') {
        const limitParam = Number(url.searchParams.get('limit') || 40);
        const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 200) : 40;
        const beforeParam = url.searchParams.get('before');
        const total = session.messages.length;
        const end = beforeParam !== null && beforeParam !== '' ? Math.max(0, Math.min(total, Number(beforeParam))) : total;
        const start = Math.max(0, end - limit);
        const pageMessages = session.messages.slice(start, end);
        const active = activeRuns.get(session.id);
        const bKey = browserManager.bindSession(session.id, session.browserKey || session.id);
        const browserState = await browserManager.getPublicState(bKey);
        return sendJson(res, 200, {
          session: {
            ...session,
            messages: pageMessages,
            providerSessionId: session.adapterState?.providerSessionId || null,
            running: Boolean(active),
            activeRunId: active?.runId || null,
            runPhase: active?.assistantMsg?.runPhase || null,
          },
          browser: browserState,
          hasMore: start > 0,
          nextBefore: start,
          totalMessages: total,
          latestSeq: getEventStore(session.id).seq,
          approvals: approvalStore.pendingForSession(session.id),
        });
      }

      if (!action && method === 'PATCH') {
        const body = await readBody(req);
        if (typeof body.title === 'string' && body.title.trim()) {
          session.title = body.title.trim();
          session.titleGenerated = true;
        }
        if (typeof body.cli === 'string' && body.cli.trim() && body.cli !== session.cli) {
          // Guard: cannot continue upstream provider context across different providers
          if (session.messages.length > 0 && !body.force) {
            return sendJson(res, 409, {
              error: 'PROVIDER_SWITCH_INCOMPATIBLE',
              message: `当前会话已有 ${session.messages.length} 条记录，切换 provider 无法延续原上游上下文。请新建会话或基于当前记录创建分支。`,
              fromCli: session.cli,
              toCli: body.cli.trim(),
            });
          }
          const nextAdapter = getAdapter(body.cli.trim());
          const prevAdapter = getAdapter(session.cli);
          if (prevAdapter.cleanupSession) prevAdapter.cleanupSession(session);
          session.cli = nextAdapter.id;
          session.adapterState = {};
          session.model = body.model || nextAdapter.getDefaultModel();
          session.thinking = body.thinking ?? nextAdapter.getDefaultThinking();
        } else {
          if (typeof body.model === 'string' && body.model.trim()) {
            session.model = body.model.trim();
          }
          if (typeof body.thinking === 'string' && ['off', 'minimal', 'low', 'medium', 'high'].includes(body.thinking)) {
            session.thinking = body.thinking;
          }
        }
        if (typeof body.cwd === 'string' && body.cwd.trim()) {
          const target = body.cwd.trim().replace(/^~/, HOME);
          if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
            return sendJson(res, 400, { error: `Directory not found: ${target}` });
          }
          if (target !== session.cwd && !activeRuns.has(session.id)) {
            const adapter = getAdapter(session.cli);
            if (adapter.cleanupSession) adapter.cleanupSession(session);
          }
          session.cwd = target;
        }
        if (typeof body.permissionMode === 'string') {
          if (!PERMISSION_MODES.has(body.permissionMode)) {
            return sendJson(res, 400, { error: 'Invalid permission mode' });
          }
          session.permissionMode = body.permissionMode;
        }
        if (typeof body.pinned === 'boolean') session.pinned = body.pinned;
        if (typeof body.unread === 'boolean') session.unread = body.unread;
        if (typeof body.archived === 'boolean') session.archived = body.archived;
        session.updatedAt = Date.now();
        scheduleSave();
        return sendJson(res, 200, {
          session: {
            ...session,
            pinned: session.pinned === true,
            unread: session.unread === true,
            archived: session.archived === true,
            providerSessionId: session.adapterState?.providerSessionId || null,
          },
        });
      }

      if (!action && method === 'DELETE') {
        const run = activeRuns.get(id);
        if (run) {
          run.aborted = true;
          run.terminal = true;
          try { run.proc?.kill('SIGTERM'); } catch {}
          activeRuns.delete(id);
        }
        delete session.activeRun;
        try { approvalStore.cancelForRun(id, null, 'session_deleted'); } catch {}
        const adapter = getAdapter(session.cli);
        if (adapter.cleanupSession) adapter.cleanupSession(session);
        snapshotManager.dispose(id);
        try { fs.rmSync(attachmentDir(id), { recursive: true, force: true }); } catch {}
        try { fs.rmSync(journalPath(id), { force: true }); } catch {}
        await browserManager.closeSession(id, session.browserKey);
        sessions.delete(id);
        sessionEvents.delete(id);
        scheduleSave();
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'branch' && method === 'POST') {
        const body = await readBody(req);
        const nextCli = typeof body.cli === 'string' && body.cli.trim() ? body.cli.trim() : session.cli;
        const nextAdapter = getAdapter(nextCli);
        const clonedMessages = session.messages.map((m) => {
          const { snapBefore, snapshotError, rewindPoint, ...rest } = m;
          return { ...rest, id: crypto.randomUUID(), streaming: false };
        });
        const branched = createSession({
          title: `${session.title} (${nextAdapter.label})`,
          cwd: body.cwd || session.cwd,
          cli: nextAdapter.id,
          model: body.model || nextAdapter.getDefaultModel(),
          thinking: body.thinking ?? nextAdapter.getDefaultThinking(),
          permissionMode: session.permissionMode,
          branchedFrom: session.id,
          browserKey: session.browserKey || session.id,
          messages: clonedMessages,
          pendingContextTranscript: buildBranchTranscript(session.messages),
        });
        return sendJson(res, 201, {
          session: {
            ...branched,
            providerSessionId: null,
            running: false,
            activeRunId: null,
          },
          latestSeq: getEventStore(branched.id).seq,
        });
      }

      if (action === 'worktree' && method === 'DELETE') {
        if (!session.worktree || session.worktree.removedAt) {
          return sendJson(res, 404, { error: '该会话没有可移除的隔离工作树' });
        }
        if (activeRuns.has(session.id)) {
          return sendJson(res, 409, { error: '任务运行中，停止后才能移除工作树' });
        }
        let status;
        try {
          status = await worktreeStatus(session.worktree.repoRoot, session.worktree.path);
        } catch (err) {
          status = { dirty: true, files: 0, sample: [], error: err?.message };
        }
        const body = await readBody(req).catch(() => ({}));
        if (body.confirm !== true) {
          return sendJson(res, 200, {
            requiresConfirm: true,
            dirty: status.dirty,
            files: status.files,
            sample: status.sample,
            branch: session.worktree.branch,
            path: session.worktree.path,
            repoRoot: session.worktree.repoRoot,
          });
        }
        try {
          await removeWorktree(session.worktree.repoRoot, session.worktree.path, {
            force: status.dirty || status.error,
          });
        } catch (err) {
          return sendJson(res, 500, { error: `移除工作树失败：${err.message}` });
        }
        session.worktree.removedAt = Date.now();
        session.cwd = session.worktree.repoRoot;
        session.updatedAt = Date.now();
        scheduleSave();
        return sendJson(res, 200, {
          ok: true,
          session: {
            ...session,
            providerSessionId: session.adapterState?.providerSessionId || null,
            running: false,
            activeRunId: null,
          },
        });
      }

      if (action === 'stream' && method === 'GET') {
        const sinceParam = url.searchParams.get('since') || req.headers['last-event-id'] || '0';
        const since = Math.max(0, Number(sinceParam) || 0);
        const store = getEventStore(id);
        const active = activeRuns.get(id);

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });

        res.write(
          `event: connected\ndata: ${JSON.stringify({
            sessionId: id,
            running: Boolean(active),
            activeRunId: active?.runId || null,
            runPhase: active?.assistantMsg?.runPhase || null,
            latestSeq: store.seq,
            oldestSeq: store.log[0]?.id || 0,
            reset: replayReset(since, store.log, store.seq),
            providerSessionId: session.adapterState?.providerSessionId || null,
          })}\n\n`,
        );

        // Replay missed events in order so browser reconnect/refresh never misses or duplicates output
        if (since > 0 && store.log.length > 0) {
          for (const entry of store.log) {
            if (entry.id > since) {
              res.write(`id: ${entry.id}\nevent: ${entry.event}\ndata: ${JSON.stringify(entry.data)}\n\n`);
            }
          }
        }

        if (!streamClients.has(id)) streamClients.set(id, new Set());
        streamClients.get(id).add(res);

        const hb = setInterval(() => {
          try { res.write(': ping\n\n'); } catch {}
        }, 20000);

        req.on('close', () => {
          clearInterval(hb);
          streamClients.get(id)?.delete(res);
        });
        return;
      }

      if (action === 'message' && method === 'POST') {
        const body = await readBody(req, MAX_UPLOAD_BYTES * 3);
        const typed = typeof body.text === 'string' ? body.text.trim() : '';
        const attachments = resolveAttachments(id, body.attachments);
        const prompt = buildPromptText(typed, attachments);
        if (!prompt) return sendJson(res, 400, { error: 'Empty message' });
        if (activeRuns.has(id)) {
          if (!typed) return sendJson(res, 409, { error: 'Queued messages require text' });
          if (attachments.length) {
            return sendJson(res, 409, { error: '任务运行中，排队消息暂不支持图片附件' });
          }
          if (!Array.isArray(session.queue)) session.queue = [];
          const item = { id: crypto.randomUUID(), text: typed, ts: Date.now() };
          session.queue.push(item);
          emitQueueEvent(session);
          return sendJson(res, 202, {
            queued: true,
            queue: session.queue,
            queueLength: session.queue.length,
          });
        }
        const cap = appSettings.maxConcurrentRuns || 4;
        if (activeRuns.size >= cap) {
          return sendJson(res, 429, {
            error: `并发任务已达上限（${cap}），请等待其他任务完成后重试`,
            code: 'CONCURRENCY_LIMIT',
          });
        }
        const result = await startRun(session, prompt, { attachments, displayText: typed || '' });
        return sendJson(res, 202, result);
      }

      if (action === 'retry' && method === 'POST') {
        if (activeRuns.has(id)) return sendJson(res, 409, { error: 'Agent is busy' });
        const body = await readBody(req);
        const targetId = typeof body.msgId === 'string' ? body.msgId : null;
        let asstIdx = targetId ? session.messages.findIndex((m) => m.id === targetId && m.role === 'assistant') : -1;
        if (asstIdx < 0) {
          for (let i = session.messages.length - 1; i >= 0; i--) {
            if (session.messages[i].role === 'assistant') { asstIdx = i; break; }
          }
        }
        let userMsg = null;
        const searchFrom = asstIdx >= 0 ? asstIdx - 1 : session.messages.length - 1;
        for (let i = searchFrom; i >= 0; i--) {
          if (session.messages[i].role === 'user') { userMsg = session.messages[i]; break; }
        }
        if (!userMsg) return sendJson(res, 400, { error: 'No user message to retry' });
        const replaceId = asstIdx >= 0 ? session.messages[asstIdx].id : null;
        const prompt = typeof userMsg.prompt === 'string' && userMsg.prompt ? userMsg.prompt : userMsg.text;
        const result = await startRun(session, prompt, {
          reuseUserMsg: userMsg,
          replaceAssistantId: replaceId,
          attachments: userMsg.attachments || [],
        });
        return sendJson(res, 202, result);
      }

      if (action === 'upload' && method === 'POST') {
        const body = await readBody(req, MAX_UPLOAD_BYTES * 2);
        const saved = saveUploadedImage(id, body);
        if (saved.error) return sendJson(res, 400, { error: saved.error });
        return sendJson(res, 201, { attachment: saved.attachment });
      }

      if (action === 'rewind' && method === 'POST') {
        if (activeRuns.has(id)) return sendJson(res, 409, { error: 'Agent is busy' });
        const body = await readBody(req);
        const msgId = typeof body.msgId === 'string' ? body.msgId : null;
        const revertFiles = body.revertFiles !== false;
        const idx = msgId ? session.messages.findIndex((m) => m.id === msgId) : -1;
        if (idx < 0) return sendJson(res, 404, { error: 'Message not found' });
        const userMsg = session.messages[idx];
        if (userMsg.role !== 'user') return sendJson(res, 400, { error: '只能回到用户消息' });

        const adapter = getAdapter(session.cli);
        let filesReverted = false;
        let filesError = null;
        if (revertFiles) {
          if (!userMsg.snapBefore) {
            filesError = userMsg.snapshotError || '该消息没有可用的文件快照';
          } else {
            try {
              await snapshotManager.revert(id, userMsg.snapBefore);
              filesReverted = true;
            } catch (err) {
              filesError = err?.message || String(err);
            }
          }
        }
        if (filesError && body.requireFiles) {
          return sendJson(res, 409, { error: filesError });
        }

        if (adapter.rewindSession) {
          try {
            adapter.rewindSession(session, {
              offset: Number.isFinite(userMsg.rewindPoint) ? userMsg.rewindPoint : undefined,
            });
          } catch (err) {
            return sendJson(res, 500, { error: `回滚对话失败：${err?.message || err}` });
          }
        } else if (session.adapterState) {
          // Provider cannot truncate its transcript; start a fresh upstream session.
          session.adapterState.providerSessionId = null;
        }

        session.messages = session.messages.slice(0, idx);
        session.updatedAt = Date.now();
        scheduleSave();
        emitSSE(id, 'session_rewound', { removedFrom: msgId, filesReverted, filesError }, null);
        return sendJson(res, 200, {
          ok: true,
          filesReverted,
          filesError,
          session: {
            ...session,
            providerSessionId: session.adapterState?.providerSessionId || null,
            running: false,
            activeRunId: null,
          },
        });
      }

      if (action === 'resume' && method === 'POST') {
        if (activeRuns.has(id)) return sendJson(res, 409, { error: 'Agent is busy' });
        if (!session.interruptedRun) {
          return sendJson(res, 400, { error: '当前没有可继续的中断任务' });
        }
        try {
          const result = await startRun(session, RESUME_PROMPT, {
            displayText: '（继续上次中断的任务）',
            autoResumed: false,
          });
          return sendJson(res, 202, result);
        } catch (err) {
          return sendJson(res, 500, { error: err?.message || '继续任务失败' });
        }
      }

      if (action === 'timeline' && method === 'GET') {
        const entries = [];
        for (const m of session.messages) {
          const ts = m.timestamp || session.createdAt;
          if (m.role === 'user') {
            entries.push({
              kind: 'user',
              ts,
              messageId: m.id,
              text: String(m.text || '').slice(0, 180),
            });
          } else if (m.role === 'assistant') {
            const text = (m.blocks || [])
              .filter((b) => b.type === 'text')
              .map((b) => b.text)
              .join('\n')
              .trim();
            const tools = (m.blocks || []).filter((b) => b.type === 'tool');
            entries.push({
              kind: 'assistant',
              ts,
              messageId: m.id,
              durationMs: m.durationMs ?? null,
              phase: m.runPhase || null,
              interrupted: Boolean(m.interrupted),
              error: Boolean(m.error),
              text: text.slice(0, 180),
              toolCount: tools.length,
            });
            for (const t of tools) {
              entries.push({
                kind: 'tool',
                ts,
                messageId: m.id,
                name: t.name,
                status: t.status,
                isError: Boolean(t.isError),
                durationMs: t.durationMs ?? null,
              });
            }
          }
        }
        return sendJson(res, 200, {
          entries,
          totalMessages: session.messages.length,
          interruptedRun: session.interruptedRun || null,
        });
      }

      if (action === 'abort' && method === 'POST') {
        const body = await readBody(req).catch(() => ({}));
        const targetRunId = typeof body.runId === 'string' ? body.runId : null;
        const run = activeRuns.get(id);
        const adapter = getAdapter(session.cli);
        const stopMode = adapter.capabilities?.stop || 'cancel';

        if (!run || (targetRunId && run.runId !== targetRunId)) {
          return sendJson(res, 200, { ok: true, alreadyFinished: true, stopMode });
        }

        run.aborted = true;
        try {
          approvalStore.cancelForRun(id, run.runId, 'aborted');
        } catch {}
        if (typeof run.cancel === 'function') {
          // ACP: cancel the in-flight prompt without tearing down the reusable
          // process; finalize runs when the prompt responds (or after the kill).
          try {
            run.cancel();
          } catch {}
          run.killTimer = setTimeout(() => {
            if (!run.terminal) {
              try { run.proc?.kill('SIGKILL'); } catch {}
            }
          }, 5000);
        } else if (stopMode === 'cancel') {
          try { run.proc?.kill('SIGTERM'); } catch {}
          run.killTimer = setTimeout(() => {
            if (!run.terminal) {
              try { run.proc?.kill('SIGKILL'); } catch {}
            }
          }, 3000);
        }
        return sendJson(res, 200, { ok: true, alreadyFinished: false, runId: run.runId, stopMode });
      }

      if (action === 'queue' && method === 'DELETE') {
        if (actionExtra) {
          session.queue = (session.queue || []).filter((q) => q.id !== actionExtra);
        } else {
          session.queue = [];
        }
        emitQueueEvent(session);
        return sendJson(res, 200, { ok: true, queue: session.queue });
      }

      if (action === 'transcript' && method === 'GET') {
        const lines = [`# ${session.title || 'Conversation'}`, ''];
        for (const m of session.messages || []) {
          if (m.role === 'user') {
            if (m.text) lines.push(`User:\n${m.text}`, '');
          } else if (m.role === 'assistant') {
            for (const b of m.blocks || []) {
              if (b.type === 'text' && b.text && b.text.trim()) {
                lines.push(`Assistant:\n${b.text.trim()}`, '');
              } else if (b.type === 'tool') {
                lines.push(`[Tool: ${b.name}]`);
              }
            }
            if (m.error) lines.push(`[Error: ${m.errorTitle || m.error}]`, '');
          }
        }
        return sendJson(res, 200, { text: lines.join('\n').trim() });
      }
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { error: err?.message || 'Internal error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`${APP_NAME} listening on http://${HOST}:${PORT}`);
  scheduleAutoResume();
  startScheduler();
  runRetention('startup');
  const retentionTimer = setInterval(() => {
    runRetention('daily');
    void runWatchdog();
  }, 24 * 60 * 60 * 1000);
  retentionTimer.unref?.();
  const watchdogTimer = setInterval(() => void runWatchdog(), 60 * 60 * 1000);
  watchdogTimer.unref?.();
  void runWatchdog();
});

function flushSessionsSync() {
  try {
    const list = Array.from(sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    fs.writeFileSync(SESSIONS_FILE + '.tmp', JSON.stringify(list, null, 2));
    fs.renameSync(SESSIONS_FILE + '.tmp', SESSIONS_FILE);
  } catch (err) {
    console.error(`final session flush failed: ${err?.message || err}`);
  }
}

let shuttingDown = false;
function shutdown(signalName) {
  if (shuttingDown) return;
  shuttingDown = true;
  deploying = true;
  console.log(`shutting down (${signalName}): ${activeRuns.size} active run(s)`);
  try {
    approvalStore.cancelAll('deploy');
  } catch {}
  const hardExit = setTimeout(() => process.exit(0), 8000);
  hardExit.unref?.();
  try {
    server.close();
  } catch {}
  // Block new work and persist the interrupted-run markers before killing children
  // so the next boot resumes each run exactly once.
  for (const [sid, run] of activeRuns) {
    const session = sessions.get(sid);
    if (session) {
      session.interruptedRun = {
        runId: run.runId,
        prompt: session.activeRun?.prompt || '',
        startedAt: session.activeRun?.startedAt || Date.now(),
        autoResumed: false,
        attempts: 0,
      };
      session.updatedAt = Date.now();
    }
    run.deployStop = true;
    try {
      run.cancel?.();
    } catch {}
    try {
      run.proc?.kill('SIGTERM');
    } catch {}
  }
  // Close idle managed transports (ACP keeps a process per session between turns).
  for (const session of sessions.values()) {
    if (activeRuns.has(session.id)) continue;
    try {
      getAdapter(session.cli).cleanupSession?.(session);
    } catch {}
  }
  flushSessionsSync();
  if (scheduleTimer) clearInterval(scheduleTimer);
  const forceKill = setTimeout(() => {
    for (const run of activeRuns.values()) {
      try {
        run.proc?.kill('SIGKILL');
      } catch {}
    }
    flushSessionsSync();
    setTimeout(() => process.exit(0), 200);
  }, 5000);
  forceKill.unref?.();
  if (activeRuns.size === 0) {
    void browserManager.browser?.close().catch(() => {});
    setTimeout(() => process.exit(0), 100);
  }
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
