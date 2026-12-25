export interface AdapterModel {
  id: string;
  name: string;
  reasoning?: boolean;
  imageInput?: boolean;
}

export interface Attachment {
  id: string;
  kind: 'image';
  name: string;
  mimeType: string;
  size: number;
  path?: string;
  url: string;
}

export interface AdapterCapabilities {
  thinking: string[];
  models: boolean;
  sessionResume: boolean;
  stop?: 'cancel' | 'detach';
  tools?: boolean;
  attachments?: boolean;
  interactiveInput?: boolean;
  interactiveApproval?: boolean;
  logs?: boolean;
  rewind?: boolean;
}

export interface AdapterInfo {
  id: string;
  label: string;
  description: string;
  transport?: string;
  available: boolean;
  capabilities: AdapterCapabilities;
  defaultModel: string;
  defaultThinking: string;
  models: AdapterModel[];
}

export interface AppConfig {
  appName?: string;
  hostname: string;
  defaultCli: string;
  defaultModel: string;
  defaultThinking: string;
  adapters: AdapterInfo[];
  quickDirs: string[];
  homeDir: string;
  sttEnabled?: boolean;
}

export interface SttSettings {
  enabled: boolean;
  baseUrl: string;
  model: string;
  language: string;
  hasApiKey?: boolean;
  apiKeyHint?: string | null;
}

export interface NotifySettings {
  enabled: boolean;
  provider: 'ntfy' | 'webhook';
  url: string;
  hasUrl: boolean;
  topic: string;
  hasTopic: boolean;
  includePreview: boolean;
  events: {
    success: boolean;
    failure: boolean;
    interrupted: boolean;
    schedule: boolean;
  };
}

export interface AppSettings {
  stt: SttSettings;
  autoResume: boolean;
  autoTitle: boolean;
  titleModel: string;
  queueMode: 'queue' | 'interrupt';
  theme: 'light' | 'dark' | 'system';
  detailLevel: 'compact' | 'standard' | 'detailed';
  language: 'en' | 'zh';
  pinnedProjects: string[];
  maxConcurrentRuns: number;
  notify: NotifySettings;
  runSummary: boolean;
}

export interface ScheduleEntry {
  id: string;
  name: string;
  enabled: boolean;
  cron: string;
  timezone: string;
  cwd: string;
  cli: string;
  model: string;
  thinking?: string;
  permissionMode?: PermissionMode;
  prompt: string;
  notify: boolean;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastSessionId: string | null;
  nextRunAt: number | null;
  nextRunAtIso: string | null;
  cronValid: boolean;
}

export interface MissionRun {
  sessionId: string;
  runId: string;
  title: string;
  cwd: string;
  cli: string;
  model: string;
  permissionMode: PermissionMode;
  phase: RunPhase | null;
  statusText: string | null;
  startedAt: number;
  queueLength: number;
  autoResumed: boolean;
}

export interface MissionQueue {
  sessionId: string;
  title: string;
  cwd: string;
  count: number;
  preview: string[];
  running: boolean;
}

export interface MissionFailure {
  sessionId: string;
  title: string;
  cwd: string;
  cli: string;
  msgId: string;
  ts: number;
  phase: 'failed' | 'interrupted';
  reason: string | null;
}

export interface ApprovalRequest {
  id: string;
  sessionId: string;
  runId: string | null;
  messageId: string | null;
  toolCallId: string | null;
  cli: string | null;
  cwd: string | null;
  title: string;
  kind: string;
  preview: string;
  locations: { path?: string; line?: number }[] | string[];
  options: { optionId: string; kind: string; name?: string }[];
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired';
  createdAt: number;
  expiresAt: number;
  resolvedAt: number | null;
  resolution: string | null;
  optionKind: string | null;
  reason: string | null;
}

export type ApprovalDecision = 'approve' | 'reject' | 'cancel';

export interface MissionSchedule {
  id: string;
  name: string;
  enabled: boolean;
  cron: string;
  timezone: string;
  cwd: string;
  cli: string;
  model: string;
  nextRunAt: number | null;
  nextRunAtIso: string | null;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastSessionId: string | null;
}

export interface ExternalAgentState {
  id: string;
  agent: string;
  state: "working" | "blocked" | "waiting_approval" | "idle" | string;
  title?: string;
  cwd?: string;
  detail?: string;
  updatedAt: number;
}

export interface MissionControlData {
  now: number;
  stats: {
    sessions: number;
    unread: number;
    archived: number;
    running: number;
    queued: number;
    failures24h: number;
    schedulesEnabled: number;
    pendingApprovals: number;
  };
  runs: MissionRun[];
  queues: MissionQueue[];
  failures: MissionFailure[];
  schedules: MissionSchedule[];
  approvals: ApprovalRequest[];
  externalAgents?: ExternalAgentState[];
  health: {
    uptimeSec: number;
    rssBytes: number;
    disk: { freeBytes: number; totalBytes: number } | null;
    deploying: boolean;
    maxConcurrentRuns: number;
    hostname: string;
  };
}

export interface PublicHook {
  id: string;
  name: string;
  enabled: boolean;
  cwd: string;
  cli: string;
  model: string;
  thinking?: string;
  permissionMode?: PermissionMode;
  promptTemplate: string;
  tokenHint: string | null;
  url: string;
  lastRunAt: number | null;
  createdAt: number;
}

export interface QueuedMessage {
  id: string;
  text: string;
  ts?: number;
}

export interface InterruptedRun {
  runId: string;
  prompt: string;
  startedAt: number;
  autoResumed?: boolean;
  attempts?: number;
}

export interface SearchHit {
  sessionId: string;
  title: string;
  role: 'user' | 'assistant';
  messageId: string;
  snippet: string;
  ts: number;
}

export interface MentionItem {
  path: string;
  name: string;
  dir: string;
}

export interface TimelineEntry {
  kind: 'user' | 'assistant' | 'tool';
  ts: number;
  messageId: string;
  text?: string;
  name?: string;
  status?: string;
  isError?: boolean;
  durationMs?: number | null;
  phase?: string | null;
  interrupted?: boolean;
  error?: boolean;
  toolCount?: number;
}

export type PermissionMode = 'ask' | 'auto' | 'full';

export type RunPhase =
  | 'sent'
  | 'waiting'
  | 'answering'
  | 'running_tool'
  | 'waiting_input'
  | 'completed'
  | 'interrupted'
  | 'failed';

export interface LogEntry {
  ts: number;
  stream: 'stdout' | 'stderr';
  text: string;
}

export interface WorktreeInfo {
  path: string;
  branch: string;
  baseRef: string;
  repoRoot: string;
  createdAt: number;
  removedAt?: number | null;
}

export interface SessionSummary {
  id: string;
  title: string;
  cwd: string;
  workspaceRoot?: string | null;
  worktree?: WorktreeInfo | null;
  cli: string;
  model: string;
  thinking: string;
  permissionMode: PermissionMode;
  pinned?: boolean;
  unread?: boolean;
  archived?: boolean;
  queueLength?: number;
  providerSessionId?: string | null;
  branchedFrom?: string | null;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  running: boolean;
  activeRunId?: string | null;
  runPhase?: RunPhase | null;
  interruptedRun?: InterruptedRun | null;
}

export interface ThinkingBlockData {
  type: 'thinking';
  text: string;
  startedAt?: number;
  durationMs?: number | null;
  done?: boolean;
}

export interface TextBlockData {
  type: 'text';
  text: string;
}

export interface ToolBlockData {
  type: 'tool';
  id: string;
  name: string;
  args: Record<string, unknown>;
  output: string;
  status: 'running' | 'done' | 'error';
  isError: boolean;
  durationMs?: number | null;
}

export type ContentBlock = ThinkingBlockData | TextBlockData | ToolBlockData;

export interface UserMessage {
  id: string;
  role: 'user';
  text: string;
  timestamp: number;
  attachments?: Attachment[];
  snapBefore?: { tree: string; cwd: string; ts: number } | null;
  snapshotError?: string | null;
  rewindPoint?: number | null;
  _optimistic?: boolean;
  _isNew?: boolean;
}

export interface AssistantMessage {
  id: string;
  runId?: string | null;
  role: 'assistant';
  cli?: string;
  blocks: ContentBlock[];
  logs?: LogEntry[];
  model?: string;
  responseModel?: string | null;
  providerSessionId?: string | null;
  durationMs?: number | null;
  usage?: Record<string, unknown> | null;
  error?: string | null;
  errorCode?: string | null;
  errorTitle?: string | null;
  errorDetail?: string | null;
  interrupted?: boolean;
  interruptedReason?: string | null;
  runPhase?: RunPhase | null;
  statusText?: string | null;
  startedAt?: number;
  streaming?: boolean;
  timestamp: number;
  _optimistic?: boolean;
  _isNew?: boolean;
  _retryBackup?: {
    blocks: ContentBlock[];
    logs?: LogEntry[];
    error?: string | null;
    errorCode?: string | null;
    errorTitle?: string | null;
    errorDetail?: string | null;
    interrupted?: boolean;
    interruptedReason?: string | null;
  } | null;
  _retryRestored?: boolean;
}

export type ChatMessage = UserMessage | AssistantMessage;

export interface SessionDetail extends SessionSummary {
  messages: ChatMessage[];
  runSummary?: { text: string; ts: number; runId?: string | null; msgId?: string | null } | null;
  queue?: QueuedMessage[];
  hasMore?: boolean;
  nextBefore?: number;
  totalMessages?: number;
  latestSeq?: number;
  approvals?: ApprovalRequest[];
}

export type BrowserExecutionStatus =
  | 'idle'
  | 'operating'
  | 'waiting_page'
  | 'needs_verification'
  | 'user_control'
  | 'verified';

export interface BrowserTab {
  id: string;
  url: string;
  title: string;
  active: boolean;
  agentBound?: boolean;
  observationVersion?: number;
}

export interface BrowserDialog {
  id: string;
  tabId: string;
  type: string;
  message: string;
  defaultValue?: string;
  ts: number;
}

export interface BrowserActionRecord {
  id: string;
  stepId?: string;
  tabId?: string;
  ts: number;
  type: string;
  summary: string;
  status: 'ok' | 'error';
  error?: string;
  url?: string;
}

export interface BrowserVerificationRecord {
  id: string;
  ts: number;
  tabId?: string;
  stepId?: string | null;
  recordId?: string | null;
  type: 'url' | 'text' | 'elementState' | 'formValue';
  target?: string;
  passed: boolean;
  expected: string;
  observed: string;
  url: string;
  title: string;
  screenshotTs?: number;
}

export interface BrowserStepRecord {
  id: string;
  tabId: string;
  observationVersion: number;
  type: string;
  summary: string;
  isCommit?: boolean;
  phase: 'executing' | 'waiting_page' | 'action_done' | 'needs_verification' | 'verified' | 'failed' | 'paused';
  needsVerificationReason?: string;
  missingEvidence?: string;
  actionDispatched?: {
    status: 'ok' | 'timeout' | 'error' | 'aborted';
    summary: string;
    error?: string;
    ts: number;
    url?: string;
  } | null;
  pageCondition?: {
    expected: string;
    observed: string;
    met: boolean;
    ts: number;
  } | null;
  businessVerified?: {
    passed: boolean;
    type: string;
    expected: string;
    observed: string;
    recordId?: string | null;
    tabId?: string;
    url: string;
    ts: number;
    screenshotTs?: number;
  } | null;
  ts: number;
}

export interface BrowserCheckpoint {
  stepId: string;
  tabId: string;
  url: string;
  recordId?: string | null;
  evidence: string;
  ts: number;
}

export interface BrowserElementRef {
  ref: string;
  tag: string;
  role: string;
  name: string;
  type?: string;
  placeholder?: string;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  href?: string;
}

export interface BrowserSnapshot {
  tabId?: string;
  observationVersion?: number;
  url: string;
  title: string;
  headings: string[];
  visibleText: string;
  elements: BrowserElementRef[];
  ts: number;
}

export interface BrowserState {
  active: boolean;
  status?: BrowserExecutionStatus;
  url: string;
  title: string;
  tabs: BrowserTab[];
  activeTabId: string | null;
  agentTabId?: string | null;
  observationVersion?: number;
  pendingDialog: BrowserDialog | null;
  takeover: {
    active: boolean;
    reason: string | null;
    startedAt: number | null;
    lastReleaseDiff?: {
      urlChanged: boolean;
      fromUrl: string;
      toUrl: string;
      changes: string[];
    } | null;
    interruptedStepId?: string | null;
  };
  lastAction: BrowserActionRecord | null;
  lastVerification: BrowserVerificationRecord | null;
  lastCheckpoint?: BrowserCheckpoint | null;
  steps?: BrowserStepRecord[];
  actions: BrowserActionRecord[];
  verifications: BrowserVerificationRecord[];
  snapshot: BrowserSnapshot | null;
  screenshotTs: number;
  viewport: { width: number; height: number };
}
