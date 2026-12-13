import type {
  AppConfig,
  AppSettings,
  ApprovalDecision,
  ApprovalRequest,
  AssistantMessage,
  Attachment,
  BrowserActionRecord,
  BrowserSnapshot,
  BrowserState,
  BrowserVerificationRecord,
  InterruptedRun,
  MentionItem,
  MissionControlData,
  PermissionMode,
  PublicHook,
  QueuedMessage,
  ScheduleEntry,
  SearchHit,
  SessionDetail,
  SessionSummary,
  TimelineEntry,
  UserMessage,
} from './types';

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;
  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = typeof data?.error === 'string' ? data.error : undefined;
    this.data = data;
  }
}

async function request<T>(url: string, opts: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      String(data.message || data.error || `HTTP ${res.status}`),
      res.status,
      data,
    );
  }
  return data as T;
}

export const api = {
  getConfig: (signal?: AbortSignal) => request<AppConfig>('/api/config', { signal }),
  getSettings: (signal?: AbortSignal) =>
    request<{ appName: string; settings: AppSettings }>('/api/settings', { signal }),
  saveSettings: (patch: {
    stt: {
      enabled: boolean;
      baseUrl: string;
      apiKey?: string;
      model: string;
      language: string;
    };
    autoResume?: boolean;
    autoTitle?: boolean;
    titleModel?: string;
    queueMode?: 'queue' | 'interrupt';
    theme?: 'light' | 'dark' | 'system';
    detailLevel?: 'compact' | 'standard' | 'detailed';
    language?: 'en' | 'zh';
    pinnedProjects?: string[];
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
  }) =>
    request<{ ok: boolean; appName: string; settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  patchSettings: (patch: { queueMode?: 'queue' | 'interrupt'; pinnedProjects?: string[] }) =>
    request<{ ok: boolean; appName: string; settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  notifyTest: () => request<{ ok: boolean }>('/api/settings/notify-test', { method: 'POST', body: '{}' }),
  health: () =>
    request<{
      ok: boolean;
      uptimeSec: number;
      sessions: number;
      activeRuns: { sessionId: string; runId: string }[];
      maxConcurrentRuns: number;
    }>('/api/health'),
  getMissionControl: (signal?: AbortSignal) =>
    request<MissionControlData>('/api/mission-control', { signal }),
  listApprovals: (signal?: AbortSignal) =>
    request<{ approvals: ApprovalRequest[]; timeoutMs: number }>('/api/approvals', { signal }),
  resolveApproval: (id: string, decision: ApprovalDecision) =>
    request<{ ok: boolean; approval: ApprovalRequest; outcome: Record<string, unknown> }>(
      `/api/approvals/${encodeURIComponent(id)}`,
      { method: 'POST', body: JSON.stringify({ decision }) },
    ),
  schedules: {
    list: (signal?: AbortSignal) =>
      request<{ schedules: ScheduleEntry[] }>('/api/schedules', { signal }),
    create: (body: {
      name: string;
      cron: string;
      timezone?: string;
      cwd?: string;
      cli?: string;
      model?: string;
      thinking?: string;
      permissionMode?: PermissionMode;
      prompt: string;
      notify?: boolean;
    }) =>
      request<{ schedule: ScheduleEntry }>('/api/schedules', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: (id: string, body: Record<string, unknown>) =>
      request<{ schedule: ScheduleEntry }>(`/api/schedules/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    remove: (id: string) =>
      request<{ ok: boolean }>(`/api/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    run: (id: string) =>
      request<{ ok: boolean; schedule: ScheduleEntry }>(
        `/api/schedules/${encodeURIComponent(id)}/run`,
        { method: 'POST', body: '{}' },
      ),
  },
  hooks: {
    list: (signal?: AbortSignal) => request<{ hooks: PublicHook[] }>('/api/hooks', { signal }),
    create: (body: { name: string; cwd?: string; promptTemplate?: string; cli?: string }) =>
      request<{ hook: PublicHook; token: string }>('/api/hooks', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: (id: string, body: { name?: string; enabled?: boolean; cwd?: string; promptTemplate?: string }) =>
      request<{ hook: PublicHook }>(`/api/hooks/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    remove: (id: string) =>
      request<{ ok: boolean }>(`/api/hooks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    regenerate: (id: string) =>
      request<{ token: string; hook: PublicHook }>(
        `/api/hooks/${encodeURIComponent(id)}/regenerate`,
        { method: 'POST', body: '{}' },
      ),
  },
  transcribe: (body: { audio: string; mimeType: string; filename?: string }) =>
    request<{ text: string; model?: string }>('/api/stt', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listSessions: (signal?: AbortSignal) =>
    request<{ sessions: SessionSummary[] }>('/api/sessions', { signal }),
  search: (q: string, signal?: AbortSignal) =>
    request<{ query: string; hits: SearchHit[] }>(
      `/api/search?q=${encodeURIComponent(q)}`,
      { signal },
    ),
  mentions: (cwd: string, q: string, signal?: AbortSignal) =>
    request<{ items: MentionItem[] }>(
      `/api/mentions?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(q)}`,
      { signal },
    ),
  getTimeline: (id: string, signal?: AbortSignal) =>
    request<{ entries: TimelineEntry[]; totalMessages: number; interruptedRun: InterruptedRun | null }>(
      `/api/sessions/${encodeURIComponent(id)}/timeline`,
      { signal },
    ),
  resumeSession: (id: string) =>
    request<{ runId: string; userMsg: UserMessage; assistantMsg: AssistantMessage }>(
      `/api/sessions/${encodeURIComponent(id)}/resume`,
      { method: 'POST', body: '{}' },
    ),
  createSession: (
    body: {
      cwd?: string;
      cli?: string;
      model?: string;
      thinking?: string;
      permissionMode?: PermissionMode;
      isolate?: boolean;
    },
    signal?: AbortSignal,
  ) =>
    request<{ session: SessionDetail; latestSeq: number }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    }),
  removeWorktree: (id: string, opts?: { confirm?: boolean }) =>
    request<{
      ok?: boolean;
      session?: SessionDetail;
      requiresConfirm?: boolean;
      dirty?: boolean;
      files?: number;
      sample?: string[];
      branch?: string;
      path?: string;
      repoRoot?: string;
    }>(`/api/sessions/${encodeURIComponent(id)}/worktree`, {
      method: 'DELETE',
      body: JSON.stringify(opts?.confirm ? { confirm: true } : {}),
    }),
  getSession: (
    id: string,
    opts?: { before?: number; limit?: number; signal?: AbortSignal },
  ) => {
    const qs = new URLSearchParams();
    if (opts?.limit) qs.set('limit', String(opts.limit));
    if (typeof opts?.before === 'number') qs.set('before', String(opts.before));
    const q = qs.toString();
    return request<{
      session: SessionDetail;
      browser?: BrowserState;
      hasMore: boolean;
      nextBefore: number;
      totalMessages: number;
      latestSeq: number;
      approvals?: ApprovalRequest[];
    }>(`/api/sessions/${encodeURIComponent(id)}${q ? `?${q}` : ''}`, { signal: opts?.signal });
  },
  patchSession: (
    id: string,
    body: {
      title?: string;
      cwd?: string;
      cli?: string;
      model?: string;
      thinking?: string;
      permissionMode?: PermissionMode;
      pinned?: boolean;
      unread?: boolean;
      archived?: boolean;
      force?: boolean;
    },
  ) =>
    request<{ session: SessionDetail }>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  branchSession: (
    id: string,
    body: { cli?: string; model?: string; thinking?: string; cwd?: string },
  ) =>
    request<{ session: SessionDetail; latestSeq: number }>(
      `/api/sessions/${encodeURIComponent(id)}/branch`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  deleteSession: (id: string) =>
    request<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  sendMessage: (id: string, text: string, attachments: Attachment[] = [], signal?: AbortSignal) =>
    request<{
      runId?: string;
      userMsg?: UserMessage;
      assistantMsg?: AssistantMessage;
      queued?: boolean;
      queue?: QueuedMessage[];
      queueLength?: number;
    }>(`/api/sessions/${encodeURIComponent(id)}/message`, {
      method: 'POST',
      body: JSON.stringify({
        text,
        attachments: attachments.map((a) => ({ id: a.id, name: a.name, path: a.path || a.url })),
      }),
      signal,
    }),
  queue: {
    remove: (id: string, itemId: string) =>
      request<{ ok: boolean; queue: QueuedMessage[] }>(
        `/api/sessions/${encodeURIComponent(id)}/queue/${encodeURIComponent(itemId)}`,
        { method: 'DELETE' },
      ),
    clear: (id: string) =>
      request<{ ok: boolean; queue: QueuedMessage[] }>(
        `/api/sessions/${encodeURIComponent(id)}/queue`,
        { method: 'DELETE' },
      ),
  },
  changes: (id: string, signal?: AbortSignal) =>
    request<{
      isGit: boolean;
      cwd: string;
      branch: string | null;
      files: {
        path: string;
        status: string;
        untracked: boolean;
        additions: number | null;
        deletions: number | null;
      }[];
      stat: string;
      diff: string;
    }>(`/api/sessions/${encodeURIComponent(id)}/changes`, { signal }),
  fileDiff: (id: string, path: string, signal?: AbortSignal) =>
    request<{ path: string; diff: string }>(
      `/api/sessions/${encodeURIComponent(id)}/changes/diff?path=${encodeURIComponent(path)}`,
      { signal },
    ),
  revertFile: (id: string, path: string, confirm = false) =>
    request<{ requiresConfirm?: boolean; path?: string; status?: string; diff?: string; ok?: boolean }>(
      `/api/sessions/${encodeURIComponent(id)}/changes/revert`,
      { method: 'POST', body: JSON.stringify({ path, confirm }) },
    ),
  usage: (days = 7, signal?: AbortSignal) =>
    request<{
      days: number;
      buckets: { date: string; runs: number; inputTokens: number; outputTokens: number; durationMs: number; failed: number }[];
      totals: { runs: number; inputTokens: number; outputTokens: number; durationMs: number; failed: number; interrupted: number };
      byCli: Record<string, { runs: number; durationMs: number }>;
      byModel: Record<string, { runs: number; inputTokens: number; outputTokens: number }>;
    }>(`/api/usage?days=${days}`, { signal }),
  transcript: (id: string) =>
    request<{ text: string }>(`/api/sessions/${encodeURIComponent(id)}/transcript`),
  uploadImage: (id: string, body: { name: string; mimeType: string; data: string }) =>
    request<{ attachment: Attachment }>(`/api/sessions/${encodeURIComponent(id)}/upload`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  rewindSession: (id: string, body: { msgId: string; revertFiles: boolean }) =>
    request<{ ok: boolean; filesReverted: boolean; filesError: string | null; session: SessionDetail }>(
      `/api/sessions/${encodeURIComponent(id)}/rewind`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  retryMessage: (id: string, msgId?: string, signal?: AbortSignal) =>
    request<{ runId: string; userMsg: UserMessage; assistantMsg: AssistantMessage }>(
      `/api/sessions/${encodeURIComponent(id)}/retry`,
      {
        method: 'POST',
        body: JSON.stringify({ msgId }),
        signal,
      },
    ),
  abortSession: (id: string, runId?: string | null) =>
    request<{ ok: boolean; alreadyFinished?: boolean; stopMode?: 'cancel' | 'detach' }>(
      `/api/sessions/${encodeURIComponent(id)}/abort`,
      {
        method: 'POST',
        body: JSON.stringify({ runId: runId || undefined }),
      },
    ),
  browser: {
    getState: (id: string) =>
      request<{ browser: BrowserState }>(`/api/sessions/${encodeURIComponent(id)}/browser/state`),
    snapshot: (id: string) =>
      request<{ snapshot: BrowserSnapshot; browser: BrowserState }>(
        `/api/sessions/${encodeURIComponent(id)}/browser/snapshot`,
        { method: 'POST', body: '{}' },
      ),
    action: (id: string, body: Record<string, unknown>) =>
      request<{ action: BrowserActionRecord; result: Record<string, unknown>; state: BrowserState }>(
        `/api/sessions/${encodeURIComponent(id)}/browser/action`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    verify: (id: string, body: Record<string, unknown>) =>
      request<{ verification: BrowserVerificationRecord; state: BrowserState }>(
        `/api/sessions/${encodeURIComponent(id)}/browser/verify`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    startTakeover: (id: string, reason?: string) =>
      request<{ browser: BrowserState }>(
        `/api/sessions/${encodeURIComponent(id)}/browser/takeover`,
        { method: 'POST', body: JSON.stringify({ reason }) },
      ),
    releaseTakeover: (id: string) =>
      request<{ browser: BrowserState; snapshot: BrowserSnapshot | null }>(
        `/api/sessions/${encodeURIComponent(id)}/browser/release`,
        { method: 'POST', body: '{}' },
      ),
    interact: (id: string, body: Record<string, unknown>) =>
      request<{ ok: boolean; url: string; screenshotTs: number }>(
        `/api/sessions/${encodeURIComponent(id)}/browser/interact`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
  },
};

export function shortPath(p: string | undefined, homeDir = '/home/jsyh'): string {
  if (!p) return 'jsyh';
  if (p === homeDir) return 'jsyh';
  if (p.startsWith(homeDir + '/')) return p.slice(homeDir.length + 1);
  return p;
}

export function relTime(ts: number): string {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  }
}
