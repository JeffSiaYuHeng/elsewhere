import { useMobileWakeLock } from './hooks/useMobileWakeLock';
import { useEdgeSwipe } from './hooks/useEdgeSwipe';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ChevronDown, Folder, Globe, ListOrdered, Menu, MoreVertical, PanelRight, Plus, X } from 'lucide-react';
import type {
  AppConfig,
  AppSettings,
  ApprovalDecision,
  ApprovalRequest,
  AssistantMessage,
  Attachment,
  BrowserState,
  ContentBlock,
  LogEntry,
  PermissionMode,
  QueuedMessage,
  SessionDetail,
  SessionSummary,
  UserMessage,
} from './types';
import { ApiError, api, copyToClipboard, shortPath } from './api';
import { setLang, tr } from './i18n';
import { Sidebar, type SessionAction } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { Composer, type ComposerCommandId, type PendingImage } from './components/Composer';
import { RunDetailsPanel } from './components/RunDetailsPanel';
import { BrowserPanel } from './components/BrowserPanel';
import { BrowserStatusBar } from './components/BrowserStatusBar';
import { MissionControl } from './components/MissionControl';
import { ApprovalCard } from './components/ApprovalCard';
import {
  AutomationsSheet,
  ChangesSheet,
  ChatMenuSheet,
  CwdSheet,
  ModelSheet,
  PermissionSheet,
  ProviderSwitchSheet,
  RewindSheet,
  SettingsSheet,
  TimelineSheet,
  WorktreeSheet,
} from './components/Sheets';

const PAGE_LIMIT = 30;
const NEW_DRAFT_KEY = '__new__';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error(tr('读取图片失败', 'Failed to read image')));
    reader.readAsDataURL(file);
  });
}

function cap(s: string) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

function readHashSessionId(): string | null {
  const m = window.location.hash.match(/^#(?:s|session)=([a-zA-Z0-9_-]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

function readHashMessageId(): string | null {
  const m = window.location.hash.match(/^#(?:s|session)=[^&]+&m=([a-zA-Z0-9_-]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

function writeHashSessionId(id: string | null) {
  const nextHash = id ? `#s=${encodeURIComponent(id)}` : '';
  if (window.location.hash !== nextHash) {
    window.history.replaceState(null, '', nextHash || window.location.pathname);
  }
}

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);

  const [selectedId, setSelectedId] = useState<string | null>(() => readHashSessionId());
  const [sessionsById, setSessionsById] = useState<Record<string, SessionDetail>>({});
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null);
  const [earlierLoading, setEarlierLoading] = useState(false);
  const [streamingBySession, setStreamingBySession] = useState<Record<string, boolean>>({});
  const [activeRunBySession, setActiveRunBySession] = useState<Record<string, string | null>>({});
  const [draftsBySession, setDraftsBySession] = useState<Record<string, string>>({});
  const [imagesBySession, setImagesBySession] = useState<Record<string, PendingImage[]>>({});
  const [rewindTargetId, setRewindTargetId] = useState<string | null>(null);
  const [rewindBusy, setRewindBusy] = useState(false);
  const [scrollBySession, setScrollBySession] = useState<
    Record<string, { scrollTop: number; atBottom: boolean }>
  >({});

  const [draftCli, setDraftCli] = useState('pi');
  const [draftModel, setDraftModel] = useState('najib');
  const [draftThinking, setDraftThinking] = useState('medium');
  const [draftCwd, setDraftCwd] = useState('~');
  const [draftPermissionMode, setDraftPermissionMode] = useState<PermissionMode>('ask');
  const [draftIsolate, setDraftIsolate] = useState(false);
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  const [worktreeBusy, setWorktreeBusy] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [missionOpen, setMissionOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browserBySession, setBrowserBySession] = useState<Record<string, BrowserState>>({});
  const [liveFrameBySession, setLiveFrameBySession] = useState<Record<string, string>>({});
  const [sheet, setSheet] = useState<
    | 'none'
    | 'model'
    | 'cwd'
    | 'menu'
    | 'settings'
    | 'timeline'
    | 'permission'
    | 'automations'
    | 'changes'
  >('none');
  const [focusMsgId, setFocusMsgId] = useState<string | null>(null);
  const [pendingSwitchCli, setPendingSwitchCli] = useState<string | null>(null);

  const [connState, setConnState] = useState<'connected' | 'reconnecting' | 'offline'>('connected');
  const [connBanner, setConnBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [srStatus, setSrStatus] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [forceScrollSignal, setForceScrollSignal] = useState(0);
  const [queuedBySession, setQueuedBySession] = useState<Record<string, QueuedMessage[]>>({});
  const [approvalsBySession, setApprovalsBySession] = useState<Record<string, ApprovalRequest[]>>({});
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const detailsBtnRef = useRef<HTMLButtonElement>(null);
  const browserBtnRef = useRef<HTMLButtonElement>(null);

  const esMapRef = useRef<Map<string, EventSource>>(new Map());
  const lastSeqRef = useRef<Map<string, number>>(new Map());
  const reconnectTimerRef = useRef<Map<string, number>>(new Map());
  const lastEventAtRef = useRef<Map<string, number>>(new Map());
  const reconnectAttemptRef = useRef<Map<string, number>>(new Map());
  const hiddenAtRef = useRef<number | null>(null);
  const finishedRunIdsRef = useRef<Set<string>>(new Set());
  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const sendAbortRef = useRef<Map<string, AbortController>>(new Map());
  const locallyAbortedRunRef = useRef<Set<string>>(new Set());
  const submittingRef = useRef(false);
  const selectedIdRef = useRef<string | null>(selectedId);
  const sessionsByIdRef = useRef<Record<string, SessionDetail>>({});
  const streamingBySessionRef = useRef<Record<string, boolean>>({});
  const activeRunBySessionRef = useRef<Record<string, string | null>>({});
  const sessionsRef = useRef<SessionSummary[]>([]);
  const abortRunRef = useRef<() => void>(() => {});
  const resyncSessionRef = useRef<(id: string) => void>(() => {});
  const queueModeRef = useRef<'queue' | 'interrupt'>('queue');
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    selectedIdRef.current = selectedId;
    writeHashSessionId(selectedId);
  }, [selectedId]);
  useEffect(() => {
    sessionsByIdRef.current = sessionsById;
  }, [sessionsById]);
  useEffect(() => {
    streamingBySessionRef.current = streamingBySession;
  }, [streamingBySession]);
  useEffect(() => {
    activeRunBySessionRef.current = activeRunBySession;
  }, [activeRunBySession]);
  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  const announce = useCallback((msg: string) => {
    setSrStatus('');
    requestAnimationFrame(() => setSrStatus(msg));
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3500);
  }, []);

  const updateSession = useCallback(
    (sid: string, updater: (prev: SessionDetail) => SessionDetail) => {
      setSessionsById((prev) => {
        const cur = prev[sid];
        if (!cur) return prev;
        return { ...prev, [sid]: updater(cur) };
      });
    },
    [],
  );

  const refreshSessions = useCallback(async () => {
    try {
      const { sessions: list } = await api.listSessions();
      setSessions(list);
      setConnState('connected');
      setConnBanner(null);
    } catch (err) {
      setConnState('offline');
      setConnBanner(tr(`无法连接后端服务：${(err as Error).message}`, `Cannot reach the backend: ${(err as Error).message}`));
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const closeStream = useCallback((sid: string) => {
    const t = reconnectTimerRef.current.get(sid);
    if (t) {
      window.clearTimeout(t);
      reconnectTimerRef.current.delete(sid);
    }
    const es = esMapRef.current.get(sid);
    if (es) {
      es.close();
      esMapRef.current.delete(sid);
    }
  }, []);

  const closeIdleStreamsExcept = useCallback(
    (keepId: string | null) => {
      for (const sid of Array.from(esMapRef.current.keys())) {
        if (sid !== keepId && !streamingBySessionRef.current[sid]) {
          closeStream(sid);
        }
      }
    },
    [closeStream],
  );

  const ensureStream = useCallback(
    (sessionId: string, opts?: { forceReconnect?: boolean }) => {
      if (opts?.forceReconnect) {
        closeStream(sessionId);
      } else if (esMapRef.current.has(sessionId)) {
        return;
      }

      const since = lastSeqRef.current.get(sessionId) || 0;
      const qs = since > 0 ? `?since=${since}` : '';
      const es = new EventSource(`/api/sessions/${encodeURIComponent(sessionId)}/stream${qs}`);
      esMapRef.current.set(sessionId, es);
      lastEventAtRef.current.set(sessionId, Date.now());

      // Deduplicate & order events strictly by monotonic server seq
      const acceptEvent = (d: { seq?: number; runId?: string | null }): boolean => {
        lastEventAtRef.current.set(sessionId, Date.now());
        if (typeof d.seq === 'number') {
          const prevSeq = lastSeqRef.current.get(sessionId) || 0;
          if (d.seq <= prevSeq) return false;
          lastSeqRef.current.set(sessionId, d.seq);
        }
        if (d.runId && (finishedRunIdsRef.current.has(d.runId) || locallyAbortedRunRef.current.has(d.runId))) {
          return false;
        }
        return true;
      };

      es.addEventListener('heartbeat', (e) => {
        lastEventAtRef.current.set(sessionId, Date.now());
        reconnectAttemptRef.current.set(sessionId, 0);
        if (selectedIdRef.current === sessionId) {
          setConnState('connected');
          setConnBanner(null);
        }
        try {
          const d = JSON.parse((e as MessageEvent).data) as { seq?: number; running?: boolean };
          const prevSeq = lastSeqRef.current.get(sessionId) || 0;
          if (typeof d.seq === 'number' && d.seq > prevSeq && selectedIdRef.current === sessionId) {
            resyncSessionRef.current(sessionId);
          } else if (typeof d.running === 'boolean' && Boolean(streamingBySessionRef.current[sessionId]) !== d.running) {
            if (!d.running && !sendAbortRef.current.has(sessionId) && selectedIdRef.current === sessionId) {
              resyncSessionRef.current(sessionId);
            }
          }
        } catch {}
      });

      es.addEventListener('connected', (e) => {
        lastEventAtRef.current.set(sessionId, Date.now());
        reconnectAttemptRef.current.set(sessionId, 0);
        const d = JSON.parse((e as MessageEvent).data);
        // The server lost or evicted the events we asked for (restart or cap):
        // incremental replay is impossible, so rebuild from a session snapshot.
        if (d.reset) {
          try {
            es.close();
          } catch {}
          esMapRef.current.delete(sessionId);
          if (selectedIdRef.current === sessionId) resyncSessionRef.current(sessionId);
          return;
        }
        if (selectedIdRef.current === sessionId) {
          setConnState('connected');
          setConnBanner(null);
        }
        if (typeof d.latestSeq === 'number' && !lastSeqRef.current.get(sessionId)) {
          lastSeqRef.current.set(sessionId, d.latestSeq);
        }
        if (d.running || !sendAbortRef.current.has(sessionId)) {
          setStreamingBySession((prev) => ({ ...prev, [sessionId]: Boolean(d.running) }));
          setActiveRunBySession((prev) => ({ ...prev, [sessionId]: d.activeRunId || null }));
        }
        if (d.providerSessionId) {
          updateSession(sessionId, (prev) => ({
            ...prev,
            providerSessionId: d.providerSessionId,
            activeRunId: d.activeRunId || prev.activeRunId,
            runPhase: d.runPhase || prev.runPhase,
          }));
        }
      });

      es.addEventListener('status', (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        if (!acceptEvent(d)) return;
        updateSession(sessionId, (prev) => ({
          ...prev,
          runPhase: d.runPhase || prev.runPhase,
          messages: prev.messages.map((m) =>
            m.id === d.msgId && m.role === 'assistant'
              ? { ...m, runPhase: d.runPhase || m.runPhase, statusText: d.statusText }
              : m,
          ),
        }));
      });

      es.addEventListener('log', (e) => {
        const d = JSON.parse((e as MessageEvent).data) as {
          seq?: number;
          runId?: string | null;
          msgId: string;
          entry: LogEntry;
        };
        if (!acceptEvent(d)) return;
        updateSession(sessionId, (prev) => ({
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === d.msgId && m.role === 'assistant'
              ? { ...m, logs: [...(m.logs || []), d.entry].slice(-200) }
              : m,
          ),
        }));
      });

      es.addEventListener('run_start', (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        if (!acceptEvent(d)) return;
        if (d.runId) {
          locallyAbortedRunRef.current.delete(d.runId);
          setActiveRunBySession((prev) => ({ ...prev, [sessionId]: d.runId }));
        }
        setStreamingBySession((prev) => ({ ...prev, [sessionId]: true }));
        updateSession(sessionId, (prev) => {
          const clean = prev.messages.filter((m) => !m._optimistic);
          const next = [...clean];

          if (d.replaceAssistantId) {
            const idx = next.findIndex((m) => m.id === d.replaceAssistantId);
            const prevAsst = idx >= 0 ? next[idx] : null;
            const backup = prevAsst?.role === 'assistant' ? prevAsst._retryBackup : null;
            const newAsst: AssistantMessage = {
              ...d.assistantMsg,
              _isNew: true,
              ...(backup ? { _retryBackup: backup } : {}),
            };
            if (idx >= 0) next.splice(idx, 1, newAsst);
            else if (!next.some((m) => m.id === newAsst.id)) next.push(newAsst);
          } else {
            if (d.userMsg && !next.some((m) => m.id === d.userMsg.id)) {
              next.push({ ...d.userMsg, _isNew: false });
            }
            if (d.assistantMsg && !next.some((m) => m.id === d.assistantMsg.id)) {
              next.push({ ...d.assistantMsg, _isNew: true });
            }
          }
          return {
            ...prev,
            title: d.title || prev.title,
            activeRunId: d.runId || prev.activeRunId,
            providerSessionId: d.providerSessionId || prev.providerSessionId,
            runPhase: 'waiting',
            interruptedRun: null,
            messages: next,
          };
        });
        if (d.title) {
          setSessions((prev) =>
            prev.map((s) => (s.id === sessionId ? { ...s, title: d.title, running: true } : s)),
          );
        }
      });

      es.addEventListener('session_title', (e) => {
        const d = JSON.parse((e as MessageEvent).data) as { seq?: number; title?: string };
        if (typeof d.seq === 'number') {
          const prevSeq = lastSeqRef.current.get(sessionId) || 0;
          if (d.seq > prevSeq) lastSeqRef.current.set(sessionId, d.seq);
        }
        if (!d.title) return;
        updateSession(sessionId, (prev) => ({ ...prev, title: d.title! }));
        setSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, title: d.title! } : s)));
      });

      es.addEventListener('block_start', (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        if (!acceptEvent(d)) return;
        updateSession(sessionId, (prev) => ({
          ...prev,
          messages: prev.messages.map((m) => {
            if (m.id !== d.msgId || m.role !== 'assistant') return m;
            const blocks = [...m.blocks];
            blocks[d.index] = d.block as ContentBlock;
            return { ...m, blocks };
          }),
        }));
      });

      es.addEventListener('delta', (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        if (!acceptEvent(d)) return;
        updateSession(sessionId, (prev) => ({
          ...prev,
          messages: prev.messages.map((m) => {
            if (m.id !== d.msgId || m.role !== 'assistant') return m;
            const blocks = [...m.blocks];
            const target = blocks[d.blockIndex];
            if (!target || target.type === 'tool') return m;
            blocks[d.blockIndex] = { ...target, text: target.text + d.delta };
            return { ...m, blocks };
          }),
        }));
      });

      es.addEventListener('thinking_end', (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        if (!acceptEvent(d)) return;
        updateSession(sessionId, (prev) => ({
          ...prev,
          messages: prev.messages.map((m) => {
            if (m.id !== d.msgId || m.role !== 'assistant') return m;
            const blocks = [...m.blocks];
            const target = blocks[d.blockIndex];
            if (!target || target.type !== 'thinking') return m;
            blocks[d.blockIndex] = { ...target, done: true, durationMs: d.durationMs };
            return { ...m, blocks };
          }),
        }));
      });

      es.addEventListener('tool_update', (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        if (!acceptEvent(d)) return;
        updateSession(sessionId, (prev) => ({
          ...prev,
          messages: prev.messages.map((m) => {
            if (m.id !== d.msgId || m.role !== 'assistant') return m;
            return {
              ...m,
              blocks: m.blocks.map((b) =>
                b.type === 'tool' && b.id === d.toolId ? { ...b, output: d.output } : b,
              ),
            };
          }),
        }));
      });

      es.addEventListener('tool_end', (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        if (!acceptEvent(d)) return;
        updateSession(sessionId, (prev) => ({
          ...prev,
          messages: prev.messages.map((m) => {
            if (m.id !== d.msgId || m.role !== 'assistant') return m;
            return {
              ...m,
              blocks: m.blocks.map((b) =>
                b.type === 'tool' && b.id === d.toolId
                  ? {
                      ...b,
                      output: d.output,
                      status: d.status,
                      isError: d.isError,
                      durationMs: d.durationMs,
                    }
                  : b,
              ),
            };
          }),
        }));
      });

      es.addEventListener('run_summary', (e) => {
        const d = JSON.parse((e as MessageEvent).data) as {
          seq?: number;
          text?: string;
          msgId?: string;
          runId?: string | null;
        };
        if (typeof d.seq === 'number') {
          const prevSeq = lastSeqRef.current.get(sessionId) || 0;
          if (d.seq > prevSeq) lastSeqRef.current.set(sessionId, d.seq);
        }
        if (!d.text) return;
        updateSession(sessionId, (prev) => ({
          ...prev,
          runSummary: {
            text: d.text!,
            ts: Date.now(),
            runId: d.runId || null,
            msgId: d.msgId || null,
          },
        }));
      });

      es.addEventListener('queue_updated', (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        if (!acceptEvent(d)) return;
        setQueuedBySession((prev) => ({ ...prev, [sessionId]: d.queue || [] }));
      });

      // Approval events share the session seq space but must not be filtered by
      // run bookkeeping: a locally-aborted run still needs its card removed.
      const acceptApprovalEvent = (d: { seq?: number }): boolean => {
        if (typeof d.seq === 'number') {
          const prevSeq = lastSeqRef.current.get(sessionId) || 0;
          if (d.seq <= prevSeq) return false;
          lastSeqRef.current.set(sessionId, d.seq);
        }
        return true;
      };

      es.addEventListener('approval_request', (e) => {
        const d = JSON.parse((e as MessageEvent).data) as {
          seq?: number;
          approval?: ApprovalRequest;
        };
        if (!acceptApprovalEvent(d) || !d.approval) return;
        const approval = d.approval;
        setApprovalsBySession((prev) => {
          const list = prev[sessionId] || [];
          return { ...prev, [sessionId]: [...list.filter((a) => a.id !== approval.id), approval] };
        });
        if (selectedIdRef.current === sessionId) {
          announce(tr('需要批准工具调用', 'Tool call needs approval'));
        }
      });

      es.addEventListener('approval_resolved', (e) => {
        const d = JSON.parse((e as MessageEvent).data) as {
          seq?: number;
          approval?: ApprovalRequest;
        };
        if (!acceptApprovalEvent(d) || !d.approval) return;
        setApprovalsBySession((prev) => ({
          ...prev,
          [sessionId]: (prev[sessionId] || []).filter((a) => a.id !== d.approval!.id),
        }));
      });

      es.addEventListener('run_end', (e) => {
        const d = JSON.parse((e as MessageEvent).data);
        if (typeof d.seq === 'number') {
          const prevSeq = lastSeqRef.current.get(sessionId) || 0;
          if (d.seq > prevSeq) lastSeqRef.current.set(sessionId, d.seq);
        }
        const runId = d.runId as string | undefined;
        const wasLocallyAborted = runId ? locallyAbortedRunRef.current.has(runId) : false;
        if (runId) {
          finishedRunIdsRef.current.add(runId);
          locallyAbortedRunRef.current.delete(runId);
        }

        setStreamingBySession((prev) => ({ ...prev, [sessionId]: false }));
        setActiveRunBySession((prev) => ({ ...prev, [sessionId]: null }));
        setApprovalsBySession((prev) => ({
          ...prev,
          [sessionId]: (prev[sessionId] || []).filter((a) => !runId || a.runId !== runId),
        }));

        // Unread follows the server flag; clear it immediately when this session is
        // on screen and the tab is visible, otherwise surface the dot.
        const unread = d.unread === true;
        setSessions((prev) =>
          prev.map((s) => (s.id === sessionId ? { ...s, unread } : s)),
        );
        if (unread && selectedIdRef.current === sessionId && document.visibilityState === 'visible') {
          setSessions((prev) =>
            prev.map((s) => (s.id === sessionId ? { ...s, unread: false } : s)),
          );
          api.patchSession(sessionId, { unread: false }).catch(() => {});
        }
        // Whether this run will fall back to the answer saved by "retry"
        const endingFailed =
          Boolean(d.assistantMsg?.error) || Boolean(d.assistantMsg?.interrupted) || wasLocallyAborted;
        const willRestore = Boolean(
          endingFailed &&
            d.msgId &&
            sessionsByIdRef.current[sessionId]?.messages.some(
              (m) => m.id === d.msgId && m.role === 'assistant' && m._retryBackup?.blocks?.length,
            ),
        );

        updateSession(sessionId, (prev) => ({
          ...prev,
          activeRunId: null,
          runPhase: d.assistantMsg?.runPhase || 'completed',
          providerSessionId: d.assistantMsg?.providerSessionId || prev.providerSessionId,
          messages: prev.messages.map((m) => {
            if (m.id !== d.msgId || m.role !== 'assistant') return m;
            const failed = Boolean(d.assistantMsg?.error) || Boolean(d.assistantMsg?.interrupted) || wasLocallyAborted;
            const backup = m._retryBackup || null;
            if (failed && backup && backup.blocks.length > 0) {
              return {
                ...m,
                blocks: backup.blocks,
                logs: backup.logs || [],
                error: backup.error || null,
                errorCode: backup.errorCode || null,
                errorTitle: backup.errorTitle || null,
                errorDetail: backup.errorDetail || null,
                interrupted: Boolean(backup.interrupted),
                interruptedReason: backup.interruptedReason || null,
                streaming: false,
                runPhase: 'completed',
                statusText: null,
                _retryBackup: null,
                _retryRestored: true,
                _isNew: false,
              };
            }
            return {
              ...d.assistantMsg,
              interrupted: Boolean(d.assistantMsg.interrupted || wasLocallyAborted),
              _retryBackup: null,
              _isNew: false,
            };
          }),
        }));

        if (selectedIdRef.current === sessionId) {
          if (willRestore) {
            showToast(tr('重试未完成，已恢复上一次回复', 'Retry did not finish; previous reply restored'));
            announce(tr('重试失败，已恢复上一次回复', 'Retry failed; previous reply restored'));
          } else if (d.assistantMsg?.interrupted || wasLocallyAborted) {
            announce(tr('已停止生成', 'Generation stopped'));
          } else if (d.assistantMsg?.error) {
            announce(tr('回复失败', 'Reply failed'));
          } else {
            announce(tr('回复已完成', 'Reply complete'));
          }
        } else {
          closeStream(sessionId);
        }
        refreshSessions();
      });

      es.addEventListener('session_rewound', (e) => {
        const d = JSON.parse((e as MessageEvent).data) as {
          seq?: number;
          removedFrom?: string;
          filesReverted?: boolean;
        };
        if (typeof d.seq === 'number') {
          const prevSeq = lastSeqRef.current.get(sessionId) || 0;
          if (d.seq > prevSeq) lastSeqRef.current.set(sessionId, d.seq);
        }
        updateSession(sessionId, (prev) => {
          const idx = d.removedFrom ? prev.messages.findIndex((m) => m.id === d.removedFrom) : -1;
          const messages = idx >= 0 ? prev.messages.slice(0, idx) : prev.messages;
          return { ...prev, messages, runPhase: 'completed', activeRunId: null };
        });
        setStreamingBySession((prev) => ({ ...prev, [sessionId]: false }));
        setActiveRunBySession((prev) => ({ ...prev, [sessionId]: null }));
        setApprovalsBySession((prev) => ({ ...prev, [sessionId]: [] }));
        lastSeqRef.current.delete(sessionId);
        refreshSessions();
      });

      es.addEventListener('browser_state', (e) => {
        const d = JSON.parse((e as MessageEvent).data) as BrowserState & { seq?: number };
        if (typeof d.seq === 'number') {
          const prevSeq = lastSeqRef.current.get(sessionId) || 0;
          if (d.seq > prevSeq) lastSeqRef.current.set(sessionId, d.seq);
        }
        setBrowserBySession((prev) => ({ ...prev, [sessionId]: d }));
      });

      es.addEventListener('browser_frame', (e) => {
        const d = JSON.parse((e as MessageEvent).data) as { dataUrl?: string };
        if (d.dataUrl) {
          setLiveFrameBySession((prev) => ({ ...prev, [sessionId]: d.dataUrl! }));
        }
      });

      es.addEventListener('browser_error', (e) => {
        const d = JSON.parse((e as MessageEvent).data) as { error?: string; message?: string };
        if (selectedIdRef.current === sessionId) {
          showToast(tr(`内置浏览器异常 (${d.error || 'ERROR'}): ${d.message || '连接失败'}`, `Built-in browser error (${d.error || 'ERROR'}): ${d.message || 'connection failed'}`));
        }
      });

      // Browser <-> backend disconnect: exponential backoff + jitter, pause when offline
      es.onerror = () => {
        closeStream(sessionId);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          if (selectedIdRef.current === sessionId) {
            setConnState('offline');
            setConnBanner(tr('当前设备处于离线状态，网络恢复后将自动续接…', 'Device is offline; will resume automatically when back online…'));
          }
          return;
        }
        const attempt = (reconnectAttemptRef.current.get(sessionId) || 0) + 1;
        reconnectAttemptRef.current.set(sessionId, attempt);
        const baseDelay = Math.min(15_000, 1000 * Math.pow(2, Math.min(attempt - 1, 4)));
        const jitter = Math.round(Math.random() * 400);
        if (selectedIdRef.current === sessionId) {
          setConnState('reconnecting');
          setConnBanner(tr('页面连接已断开，正在重连（后台任务不受影响）…', 'Page connection lost; reconnecting (background tasks keep running)…'));
        }
        if (selectedIdRef.current === sessionId || streamingBySessionRef.current[sessionId]) {
          const timer = window.setTimeout(() => {
            reconnectTimerRef.current.delete(sessionId);
            ensureStream(sessionId, { forceReconnect: true });
          }, baseDelay + jitter);
          reconnectTimerRef.current.set(sessionId, timer);
        }
      };
    },
    [announce, closeStream, refreshSessions, showToast, updateSession],
  );

  const selectSession = useCallback(
    async (id: string, opts?: { forceReload?: boolean; focusMsgId?: string }) => {
      setSelectedId(id);
      setDrawerOpen(false);
      setFocusMsgId(opts?.focusMsgId || null);
      closeIdleStreamsExcept(id);

      if (sessionsRef.current.find((s) => s.id === id)?.unread) {
        setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, unread: false } : s)));
        api.patchSession(id, { unread: false }).catch(() => {});
      }

      const cached = sessionsByIdRef.current[id];
      if (cached && !opts?.forceReload) {
        setDraftCwd(cached.cwd);
        setLoadingSessionId(null);
        ensureStream(id);
        return;
      }

      loadAbortRef.current?.abort();
      const ac = new AbortController();
      loadAbortRef.current = ac;
      const seq = ++loadSeqRef.current;

      setLoadingSessionId(id);
      try {
        const res = await api.getSession(id, { limit: PAGE_LIMIT, signal: ac.signal });
        if (seq !== loadSeqRef.current || selectedIdRef.current !== id) return;

        if (typeof res.latestSeq === 'number') {
          lastSeqRef.current.set(id, res.latestSeq);
        }
        const detail: SessionDetail = {
          ...res.session,
          messages: (res.session.messages || []).map((m) => ({ ...m, _isNew: false })),
          hasMore: res.hasMore,
          nextBefore: res.nextBefore,
          totalMessages: res.totalMessages,
          latestSeq: res.latestSeq,
        };
        setSessionsById((prev) => ({ ...prev, [id]: detail }));
        setDraftCwd(res.session.cwd);
        setQueuedBySession((prev) => ({ ...prev, [id]: res.session.queue || [] }));
        setApprovalsBySession((prev) => ({ ...prev, [id]: res.approvals || [] }));
        if (res.browser) {
          setBrowserBySession((prev) => ({ ...prev, [id]: res.browser! }));
        }
        setStreamingBySession((prev) => ({ ...prev, [id]: Boolean(detail.running) }));
        setActiveRunBySession((prev) => ({ ...prev, [id]: detail.activeRunId || null }));
        ensureStream(id, { forceReconnect: opts?.forceReload });
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        if (seq === loadSeqRef.current) {
          if (err instanceof ApiError && err.status === 404) {
            setSelectedId(null);
          } else {
            showToast(tr(`打开会话失败：${(err as Error).message}`, `Failed to open session: ${(err as Error).message}`));
          }
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoadingSessionId(null);
        }
      }
    },
    [closeIdleStreamsExcept, ensureStream, showToast],
  );

  useEffect(() => {
    resyncSessionRef.current = (id) => {
      void selectSession(id, { forceReload: true });
    };
  }, [selectSession]);

  // setLang runs before setSettings so the same render pass already uses the new locale
  const applySettings = useCallback((next: AppSettings) => {
    setLang(next.language === 'en' ? 'en' : 'zh');
    setSettings(next);
  }, []);

  // Initial load: config + sessions + restore session from URL hash on refresh
  useEffect(() => {
    const esMap = esMapRef.current;
    const timers = reconnectTimerRef.current;
    (async () => {
      try {
        const cfg = await api.getConfig();
        setConfig(cfg);
        setDraftCli(cfg.defaultCli || 'pi');
        setDraftModel(cfg.defaultModel || 'najib');
        setDraftThinking(cfg.defaultThinking || 'medium');
        setDraftCwd(cfg.homeDir || '~');
      } catch (err) {
        setConnState('offline');
        setConnBanner(tr(`加载配置失败：${(err as Error).message}`, `Failed to load config: ${(err as Error).message}`));
      }
      try {
        const s = await api.getSettings();
        applySettings(s.settings);
      } catch {
        // settings are optional; STT stays hidden if unavailable
      }
      await refreshSessions();
      const initialSid = readHashSessionId();
      if (initialSid) {
        selectSession(initialSid, { forceReload: true, focusMsgId: readHashMessageId() || undefined });
      }
    })();
    return () => {
      loadAbortRef.current?.abort();
      for (const t of timers.values()) window.clearTimeout(t);
      timers.clear();
      for (const es of esMap.values()) es.close();
      esMap.clear();
    };
  }, [refreshSessions, selectSession]);

  // Mobile & PWA resilience: online/offline, foreground visibility resume, bfcache pageshow,
  // and a 10s stale-heartbeat watchdog to recover silent zombie TCP sockets on iOS/Android.
  useEffect(() => {
    const resumeActive = (forceReload = false) => {
      refreshSessions();
      const sid = selectedIdRef.current;
      if (!sid) return;
      reconnectAttemptRef.current.set(sid, 0);
      if (forceReload) {
        resyncSessionRef.current(sid);
      } else {
        ensureStream(sid, { forceReconnect: true });
      }
      for (const [runningSid, isRunning] of Object.entries(streamingBySessionRef.current)) {
        if (isRunning && runningSid !== sid) {
          ensureStream(runningSid, { forceReconnect: true });
        }
      }
    };

    const onOnline = () => resumeActive(false);
    const onOffline = () => {
      setConnState('offline');
      setConnBanner(tr('当前设备处于离线状态，网络恢复后将自动续接…', 'Device is offline; will resume automatically when back online…'));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }
      const hiddenMs = hiddenAtRef.current ? Date.now() - hiddenAtRef.current : 0;
      hiddenAtRef.current = null;
      if (hiddenMs > 2500) {
        resumeActive(hiddenMs > 30_000);
      }
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) resumeActive(true);
    };

    const watchdog = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const now = Date.now();
      for (const [sid] of esMapRef.current.entries()) {
        const last = lastEventAtRef.current.get(sid) || 0;
        if (last > 0 && now - last > 35_000) {
          ensureStream(sid, { forceReconnect: true });
        }
      }
    }, 10_000);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.clearInterval(watchdog);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [ensureStream, refreshSessions]);

  const startNewSessionView = useCallback(
    (cliOverride?: string) => {
      loadAbortRef.current?.abort();
      if (cliOverride) {
        const a = config?.adapters.find((x) => x.id === cliOverride);
        setDraftCli(cliOverride);
        if (a) {
          setDraftModel(a.defaultModel);
          setDraftThinking(a.defaultThinking);
        }
      }
      setSelectedId(null);
      setLoadingSessionId(null);
      setDrawerOpen(false);
      closeIdleStreamsExcept(null);
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [closeIdleStreamsExcept, config],
  );

  const current = selectedId ? sessionsById[selectedId] || null : null;
  const selectedSummary = useMemo(
    () => (selectedId ? sessions.find((s) => s.id === selectedId) || null : null),
    [selectedId, sessions],
  );
  const isSessionLoading = Boolean(selectedId && loadingSessionId === selectedId && !current);
  const isStreaming = Boolean(selectedId && streamingBySession[selectedId]);
  useMobileWakeLock(isStreaming);
  useEdgeSwipe({
    enabled: sheet === 'none' && !missionOpen && !browserOpen && !detailsOpen,
    isOpen: drawerOpen,
    onOpen: () => setDrawerOpen(true),
    onClose: () => setDrawerOpen(false),
  });
  const queueMode: 'queue' | 'interrupt' = settings?.queueMode === 'interrupt' ? 'interrupt' : 'queue';
  const selectedQueue = selectedId ? queuedBySession[selectedId] || [] : [];
  const selectedApprovals = selectedId ? approvalsBySession[selectedId] || [] : [];
  const runningCount = useMemo(() => sessions.filter((s) => s.running).length, [sessions]);

  useEffect(() => {
    queueModeRef.current = queueMode;
  }, [queueMode]);

  // Theme: apply the persisted preference and follow OS changes for "system".
  const themeMode = settings?.theme || 'dark';
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      const resolved = themeMode === 'system' ? (mq.matches ? 'light' : 'dark') : themeMode;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
    };
    apply();
    if (themeMode !== 'system') return;
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themeMode]);

  useEffect(() => {
    setLang(settings?.language === 'en' ? 'en' : 'zh');
  }, [settings?.language]);

  // Returning to a visible tab clears the unread dot for the session on screen.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      const sid = selectedIdRef.current;
      if (!sid) return;
      if (sessionsRef.current.find((s) => s.id === sid)?.unread) {
        setSessions((prev) => prev.map((s) => (s.id === sid ? { ...s, unread: false } : s)));
        api.patchSession(sid, { unread: false }).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const activeCli = current?.cli || selectedSummary?.cli || draftCli;
  const activeAdapter =
    config?.adapters.find((a) => a.id === activeCli) || config?.adapters[0] || null;
  const activeModel = current?.model || selectedSummary?.model || draftModel;
  const activeThinking = current?.thinking || selectedSummary?.thinking || draftThinking;
  const activeCwd = current?.cwd || selectedSummary?.cwd || draftCwd;
  const activePermissionMode: PermissionMode =
    current?.permissionMode || selectedSummary?.permissionMode || draftPermissionMode;

  const draftKey = selectedId || NEW_DRAFT_KEY;
  const currentDraft = draftsBySession[draftKey] || '';

  const setCurrentDraft = useCallback((val: string) => {
    const k = selectedIdRef.current || NEW_DRAFT_KEY;
    setDraftsBySession((prev) => ({ ...prev, [k]: val }));
  }, []);

  const appendDraft = useCallback((text: string) => {
    const k = selectedIdRef.current || NEW_DRAFT_KEY;
    setDraftsBySession((prev) => {
      const cur = prev[k] || '';
      const next = cur.trim() ? `${cur.replace(/\s*$/, ' ')}${text}` : text;
      return { ...prev, [k]: next };
    });
  }, []);

  const handleSaveSettings = useCallback(
    async (patch: {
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
    }) => {
      setSettingsSaving(true);
      try {
        const res = await api.saveSettings(patch);
        applySettings(res.settings);
        showToast(tr('设置已保存', 'Settings saved'));
      } catch (err) {
        showToast(tr(`保存设置失败：${(err as Error).message}`, `Failed to save settings: ${(err as Error).message}`));
      } finally {
        setSettingsSaving(false);
      }
    },
    [showToast],
  );

  const handleResume = useCallback(async () => {
    if (!selectedId) return;
    try {
      await api.resumeSession(selectedId);
      setFocusMsgId(null);
      ensureStream(selectedId, { forceReconnect: true });
    } catch (err) {
      showToast(tr(`继续任务失败：${(err as Error).message}`, `Failed to resume task: ${(err as Error).message}`));
    }
  }, [ensureStream, selectedId, showToast]);

  const currentImages = imagesBySession[draftKey] || [];
  const imagesSupported = Boolean(activeAdapter?.capabilities?.attachments);
  const imageModelSupported = useMemo(() => {
    if (!activeAdapter) return true;
    const m = activeAdapter.models?.find((x) => x.id === activeModel);
    return m ? m.imageInput !== false : true;
  }, [activeAdapter, activeModel]);
  const warnImageUnsupported = useCallback(() => {
    showToast(
      !imagesSupported
        ? tr('当前 Agent 不支持上传图片，请在模型菜单里切换到 Pi', 'This agent does not support image uploads; switch to Pi in the model menu')
        : tr(`模型 ${activeModel} 不支持读图，请切换到支持图片的模型`, `Model ${activeModel} cannot read images; switch to an image-capable model`),
    );
  }, [activeModel, imageModelSupported, imagesSupported, showToast]);

  const addImages = useCallback(
    (files: File[]) => {
      const k = selectedIdRef.current || NEW_DRAFT_KEY;
      const accepted = files.filter((f) => f.type.startsWith('image/') && f.size <= MAX_IMAGE_BYTES);
      const rejected = files.length - accepted.length;
      if (rejected > 0) {
        showToast(tr(`已跳过 ${rejected} 个文件（仅支持 10MB 以内的图片）`, `Skipped ${rejected} file(s) (only images up to 10MB are supported)`));
      }
      if (!accepted.length) return;
      void (async () => {
        for (const file of accepted) {
          const key = `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          try {
            const dataUrl = await readFileAsDataUrl(file);
            setImagesBySession((prev) => ({
              ...prev,
              [k]: [
                ...(prev[k] || []),
                { key, name: file.name || 'image', mimeType: file.type, dataUrl },
              ],
            }));
          } catch (err) {
            showToast(tr(`读取图片失败：${(err as Error).message}`, `Failed to read image: ${(err as Error).message}`));
          }
        }
      })();
    },
    [showToast],
  );

  const removeImage = useCallback((key: string) => {
    const k = selectedIdRef.current || NEW_DRAFT_KEY;
    setImagesBySession((prev) => ({
      ...prev,
      [k]: (prev[k] || []).filter((i) => i.key !== key),
    }));
  }, []);

  const clearImages = useCallback((key: string) => {
    setImagesBySession((prev) => ({ ...prev, [key]: [] }));
  }, []);

  const handleSaveScroll = useCallback(
    (sid: string, pos: { scrollTop: number; atBottom: boolean }) => {
      setScrollBySession((prev) => ({ ...prev, [sid]: pos }));
    },
    [],
  );

  const handleLoadEarlier = useCallback(async () => {
    const sid = selectedIdRef.current;
    if (!sid) return;
    const cur = sessionsByIdRef.current[sid];
    if (!cur || !cur.hasMore || typeof cur.nextBefore !== 'number' || earlierLoading) return;

    setEarlierLoading(true);
    try {
      const res = await api.getSession(sid, { before: cur.nextBefore, limit: PAGE_LIMIT });
      const older = (res.session.messages || []).map((m) => ({ ...m, _isNew: false }));
      updateSession(sid, (prev) => {
        const existingIds = new Set(prev.messages.map((m) => m.id));
        const uniqueOlder = older.filter((m) => !existingIds.has(m.id));
        return {
          ...prev,
          messages: [...uniqueOlder, ...prev.messages],
          hasMore: res.hasMore,
          nextBefore: res.nextBefore,
          totalMessages: res.totalMessages,
        };
      });
    } catch (err) {
      showToast(tr(`加载历史失败：${(err as Error).message}`, `Failed to load history: ${(err as Error).message}`));
    } finally {
      setEarlierLoading(false);
    }
  }, [earlierLoading, showToast, updateSession]);

  const createSessionNow = useCallback(async (opts?: { isolate?: boolean }): Promise<SessionDetail | null> => {
    try {
      const { session, latestSeq } = await api.createSession({
        cwd: activeCwd,
        cli: activeCli,
        model: activeModel,
        thinking: activeThinking,
        permissionMode: activePermissionMode,
        isolate: opts?.isolate === true,
      });
      lastSeqRef.current.set(session.id, latestSeq || 0);
      const detail: SessionDetail = {
        ...session,
        messages: [],
        hasMore: false,
        nextBefore: 0,
        totalMessages: 0,
        latestSeq,
      };
      setSessionsById((prev) => ({ ...prev, [detail.id]: detail }));
      setSelectedId(detail.id);
      ensureStream(detail.id);
      refreshSessions();
      return detail;
    } catch (err) {
      showToast(tr(`创建会话失败：${(err as Error).message}`, `Failed to create session: ${(err as Error).message}`));
      return null;
    }
  }, [activeCli, activeCwd, activeModel, activePermissionMode, activeThinking, ensureStream, refreshSessions, showToast]);

  const sendMessage = useCallback(
    async (textOverride?: string, opts?: { skipAttachments?: boolean }) => {
      if (submittingRef.current) return;
      const fromKey = selectedIdRef.current || NEW_DRAFT_KEY;
      const raw = textOverride ?? (draftsBySession[fromKey] || '');
      const text = raw.trim();
      const pending = opts?.skipAttachments
        ? []
        : (imagesBySession[fromKey] || []).filter((i) => !i.error);
      if (!text && pending.length === 0) return;
      if (pending.some((i) => i.uploading)) return;

      const curSid = selectedIdRef.current;
      if (curSid && streamingBySessionRef.current[curSid]) {
        if (pending.length) {
          showToast(tr('任务运行中，排队消息暂不支持图片附件', 'While a task runs, queued messages cannot include images'));
          return;
        }
        submittingRef.current = true;
        setSubmitting(true);
        try {
          const res = await api.sendMessage(curSid, text, []);
          if (res.queued) {
            setQueuedBySession((prev) => ({ ...prev, [curSid]: res.queue || [] }));
            if (textOverride === undefined) {
              setDraftsBySession((prev) => ({ ...prev, [fromKey]: '' }));
            }
            if (queueModeRef.current === 'interrupt') {
              showToast(tr('已打断当前任务，消息将在任务停止后发送', 'Current task interrupted; the message will be sent once it stops'));
              abortRunRef.current();
            } else {
              showToast(tr(`已加入队列（${res.queueLength || (res.queue || []).length}）`, `Added to queue (${res.queueLength || (res.queue || []).length})`));
            }
          }
        } catch (err) {
          showToast(tr(`排队失败：${(err as Error).message}`, `Failed to queue: ${(err as Error).message}`));
        } finally {
          submittingRef.current = false;
          setSubmitting(false);
        }
        return;
      }

      submittingRef.current = true;
      setSubmitting(true);

      try {
        let target: SessionDetail | null = curSid ? sessionsByIdRef.current[curSid] || null : null;
        if (!target) {
          target = await createSessionNow({ isolate: draftIsolate });
          if (!target) return;
        }
        const targetId = target.id;

        if (textOverride === undefined) {
          setDraftsBySession((prev) => ({ ...prev, [fromKey]: '', [targetId]: '' }));
        }
        requestAnimationFrame(() => inputRef.current?.focus());

        // Upload images first so the message carries real server-side file paths.
        let attachments: Attachment[] = [];
        if (pending.length) {
          setImagesBySession((prev) => ({
            ...prev,
            [fromKey]: (prev[fromKey] || []).map((i) => ({ ...i, uploading: true, error: undefined })),
          }));
          const results = await Promise.all(
            pending.map(async (img) => {
              if (img.attachment) return img.attachment;
              try {
                const comma = img.dataUrl.indexOf(',');
                const res = await api.uploadImage(targetId!, {
                  name: img.name,
                  mimeType: img.mimeType,
                  data: comma >= 0 ? img.dataUrl.slice(comma + 1) : img.dataUrl,
                });
                return res.attachment;
              } catch (err) {
                setImagesBySession((prev) => ({
                  ...prev,
                  [fromKey]: (prev[fromKey] || []).map((i) =>
                    i.key === img.key ? { ...i, uploading: false, error: (err as Error).message } : i,
                  ),
                }));
                return null;
              }
            }),
          );
          attachments = results.filter((a): a is Attachment => Boolean(a));
          if (!attachments.length && !text) {
            showToast(tr('图片上传失败，未发送消息', 'Image upload failed; message not sent'));
            return;
          }
          if (attachments.length < pending.length) {
            showToast(tr(`${pending.length - attachments.length} 张图片上传失败，其余已发送`, `${pending.length - attachments.length} image(s) failed to upload; the rest were sent`));
          }
          setImagesBySession((prev) => ({ ...prev, [fromKey]: [] }));
        }

        const now = Date.now();
        const optUser: UserMessage = {
          id: `opt-u-${now}`,
          role: 'user',
          text,
          timestamp: now,
          ...(attachments.length ? { attachments } : {}),
          _optimistic: true,
          _isNew: true,
        };
        const optAsst: AssistantMessage = {
          id: `opt-a-${now}`,
          role: 'assistant',
          cli: target.cli,
          blocks: [],
          model: target.model,
          runPhase: 'sent',
          statusText: tr('已发送，等待响应…', 'Sent, waiting for response…'),
          startedAt: now,
          streaming: true,
          timestamp: now,
          _optimistic: true,
          _isNew: true,
        };

        setStreamingBySession((prev) => ({ ...prev, [targetId]: true }));
        updateSession(targetId, (prev) => ({
          ...prev,
          runPhase: 'sent',
          messages: [...prev.messages, optUser, optAsst],
        }));
        setForceScrollSignal((n) => n + 1);
        announce(tr('已发送，等待响应', 'Sent, waiting for response'));

        const ac = new AbortController();
        sendAbortRef.current.set(targetId, ac);

        try {
          const res = await api.sendMessage(targetId, text, attachments, ac.signal);
          const asst = res.assistantMsg;
          const umsg = res.userMsg;
          if (!asst || !umsg) return;
          setActiveRunBySession((prev) => ({ ...prev, [targetId]: res.runId || null }));
          updateSession(targetId, (prev) => {
            if (prev.messages.some((m) => m.id === asst.id)) return prev;
            const clean = prev.messages.filter((m) => !m._optimistic);
            const next = [...clean];
            if (!next.some((m) => m.id === umsg.id)) {
              next.push({ ...umsg, _isNew: false });
            }
            next.push({ ...asst, _isNew: true });
            return { ...prev, activeRunId: res.runId || null, messages: next };
          });
        } catch (err) {
          if ((err as Error).name === 'AbortError') return;
          const msg = (err as Error).message;
          setStreamingBySession((prev) => ({ ...prev, [targetId]: false }));
          updateSession(targetId, (prev) => ({
            ...prev,
            runPhase: 'failed',
            messages: prev.messages.map((m) =>
              m.id === optAsst.id && m.role === 'assistant'
                ? {
                    ...m,
                    streaming: false,
                    runPhase: 'failed',
                    statusText: null,
                    errorCode: 'connection_failed',
                    errorTitle: tr('发送失败', 'Send failed'),
                    error: msg,
                    errorDetail: `Endpoint: POST /api/sessions/${targetId}/message\nCLI: ${target!.cli} | Model: ${target!.model}`,
                  }
                : m,
            ),
          }));
          if (selectedIdRef.current === targetId) announce(tr('发送失败', 'Send failed'));
        } finally {
          sendAbortRef.current.delete(targetId);
        }
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [announce, createSessionNow, draftIsolate, draftsBySession, imagesBySession, showToast, updateSession],
  );

  const abortRun = useCallback(async () => {
    const sid = selectedIdRef.current;
    if (!sid) return;
    const runId = activeRunBySessionRef.current[sid];
    const stopMode = activeAdapter?.capabilities?.stop || 'cancel';
    const reason =
      stopMode === 'detach'
        ? tr('已停止接收（上游任务可能仍在运行）', 'Detached (the upstream task may still be running)')
        : tr('已由用户停止', 'Stopped by user');

    if (runId) {
      locallyAbortedRunRef.current.add(runId);
      finishedRunIdsRef.current.add(runId);
    }
    sendAbortRef.current.get(sid)?.abort();
    sendAbortRef.current.delete(sid);

    setStreamingBySession((prev) => ({ ...prev, [sid]: false }));
    setActiveRunBySession((prev) => ({ ...prev, [sid]: null }));
    setApprovalsBySession((prev) => ({ ...prev, [sid]: [] }));
    updateSession(sid, (prev) => ({
      ...prev,
      activeRunId: null,
      runPhase: 'interrupted',
      messages: prev.messages.map((m) =>
        m.role === 'assistant' && m.streaming
          ? {
              ...m,
              streaming: false,
              interrupted: true,
              interruptedReason: reason,
              runPhase: 'interrupted',
              statusText: null,
            }
          : m,
      ),
    }));
    announce(tr('已停止生成', 'Generation stopped'));

    try {
      await api.abortSession(sid, runId);
    } catch (err) {
      showToast(tr(`停止失败：${(err as Error).message}`, `Failed to stop: ${(err as Error).message}`));
    }
  }, [activeAdapter, announce, showToast, updateSession]);

  useEffect(() => {
    abortRunRef.current = abortRun;
  }, [abortRun]);

  const decideApproval = useCallback(
    async (sessionId: string, approvalId: string, decision: ApprovalDecision) => {
      if (approvalBusyId) return;
      setApprovalBusyId(approvalId);
      try {
        await api.resolveApproval(approvalId, decision);
        setApprovalsBySession((prev) => ({
          ...prev,
          [sessionId]: (prev[sessionId] || []).filter((a) => a.id !== approvalId),
        }));
        if (decision === 'approve') {
          announce(tr('已批准，任务继续', 'Approved; the task will continue'));
        } else if (decision === 'reject') {
          announce(tr('已拒绝该工具调用', 'Tool call denied'));
        } else {
          announce(tr('已取消审批', 'Approval cancelled'));
        }
      } catch (err) {
        showToast(tr(`审批失败：${(err as Error).message}`, `Approval failed: ${(err as Error).message}`));
      } finally {
        setApprovalBusyId(null);
      }
    },
    [announce, approvalBusyId, showToast],
  );

  const removeQueued = useCallback((sid: string, qid: string) => {
    setQueuedBySession((prev) => ({
      ...prev,
      [sid]: (prev[sid] || []).filter((q) => q.id !== qid),
    }));
    api.queue.remove(sid, qid).catch((err) => {
      showToast(tr(`移除排队消息失败：${(err as Error).message}`, `Failed to remove queued message: ${(err as Error).message}`));
    });
  }, [showToast]);

  const clearQueue = useCallback((sid: string) => {
    setQueuedBySession((prev) => ({ ...prev, [sid]: [] }));
    api.queue.clear(sid).catch((err) => {
      showToast(tr(`清空队列失败：${(err as Error).message}`, `Failed to clear queue: ${(err as Error).message}`));
    });
  }, [showToast]);

  const handleRetry = useCallback(
    async (assistantMsgId: string) => {
      const sid = selectedIdRef.current;
      if (!sid || streamingBySessionRef.current[sid] || submittingRef.current) return;
      const cur = sessionsByIdRef.current[sid];
      if (!cur) return;

      const idx = cur.messages.findIndex((m) => m.id === assistantMsgId);
      if (idx < 0) return;
      const targetMsg = cur.messages[idx];

      if (targetMsg._optimistic) {
        let userText = '';
        for (let i = idx - 1; i >= 0; i--) {
          const m = cur.messages[i];
          if (m.role === 'user') {
            userText = m.text;
            break;
          }
        }
        if (!userText) return;
        updateSession(sid, (prev) => ({
          ...prev,
          messages: prev.messages.filter((m) => !m._optimistic),
        }));
        sendMessage(userText);
        return;
      }

      submittingRef.current = true;
      setSubmitting(true);
      setStreamingBySession((prev) => ({ ...prev, [sid]: true }));

      updateSession(sid, (prev) => ({
        ...prev,
        runPhase: 'waiting',
        messages: prev.messages.map((m) =>
          m.id === assistantMsgId && m.role === 'assistant'
            ? {
                ...m,
                _retryBackup: {
                  blocks: m.blocks || [],
                  logs: m.logs || [],
                  error: m.error,
                  errorCode: m.errorCode,
                  errorTitle: m.errorTitle,
                  errorDetail: m.errorDetail,
                  interrupted: m.interrupted,
                  interruptedReason: m.interruptedReason,
                },
                blocks: [],
                logs: [],
                error: null,
                errorCode: null,
                errorTitle: null,
                errorDetail: null,
                interrupted: false,
                interruptedReason: null,
                runPhase: 'waiting',
                streaming: true,
                statusText: tr('等待响应…', 'Waiting for response…'),
                startedAt: Date.now(),
              }
            : m,
        ),
      }));
      announce(tr('正在重试，等待响应', 'Retrying, waiting for response'));

      const ac = new AbortController();
      sendAbortRef.current.set(sid, ac);

      try {
        const res = await api.retryMessage(sid, assistantMsgId, ac.signal);
        setActiveRunBySession((prev) => ({ ...prev, [sid]: res.runId }));
        updateSession(sid, (prev) => {
          if (prev.messages.some((m) => m.id === res.assistantMsg.id)) return prev;
          const idx2 = prev.messages.findIndex((m) => m.id === assistantMsgId);
          if (idx2 < 0) return prev;
          const next = [...prev.messages];
          next.splice(idx2, 1, { ...res.assistantMsg, _isNew: true });
          return { ...prev, activeRunId: res.runId, messages: next };
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        const msg = (err as Error).message;
        setStreamingBySession((prev) => ({ ...prev, [sid]: false }));
        updateSession(sid, (prev) => ({
          ...prev,
          runPhase: 'failed',
          messages: prev.messages.map((m) =>
            m.id === assistantMsgId && m.role === 'assistant'
              ? {
                  ...m,
                  streaming: false,
                  runPhase: 'failed',
                  statusText: null,
                  errorTitle: tr('重试失败', 'Retry failed'),
                  error: msg,
                }
              : m,
          ),
        }));
        if (selectedIdRef.current === sid) announce(tr('重试失败', 'Retry failed'));
      } finally {
        sendAbortRef.current.delete(sid);
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [announce, sendMessage, updateSession],
  );

  const rewindTarget = useMemo(() => {
    if (!rewindTargetId || !current) return null;
    const m = current.messages.find((x) => x.id === rewindTargetId);
    return m && m.role === 'user' ? m : null;
  }, [rewindTargetId, current]);

  const handleComposerCommand = useCallback(
    (id: ComposerCommandId) => {
      switch (id) {
        case 'new':
          startNewSessionView(activeCli);
          break;
        case 'model':
          setSheet('model');
          break;
        case 'permission':
          setSheet('permission');
          break;
        case 'cwd':
          setSheet('cwd');
          break;
        case 'settings':
          setSheet('settings');
          break;
        case 'timeline':
          if (selectedIdRef.current) setSheet('timeline');
          else showToast(tr('发送一条消息后才有时间线', 'Send a message first to build a timeline'));
          break;
        case 'retry': {
          const sid = selectedIdRef.current;
          const cur = sid ? sessionsByIdRef.current[sid] : null;
          const lastAsst = cur
            ? ([...cur.messages].reverse().find((m) => m.role === 'assistant') as
                | AssistantMessage
                | undefined)
            : undefined;
          if (lastAsst) void handleRetry(lastAsst.id);
          else showToast(tr('没有可重试的回复', 'No reply to retry'));
          break;
        }
        case 'stop':
          void abortRun();
          break;
      }
    },
    [abortRun, activeCli, handleRetry, showToast, startNewSessionView],
  );

  const openRewind = useCallback((userMsgId: string) => {
    setRewindTargetId(userMsgId);
  }, []);

  const confirmRewind = useCallback(
    async (revertFiles: boolean) => {
      const sid = selectedIdRef.current;
      if (!sid || !rewindTargetId) return;
      setRewindBusy(true);
      try {
        const res = await api.rewindSession(sid, { msgId: rewindTargetId, revertFiles });
        lastSeqRef.current.delete(sid);
        setRewindTargetId(null);
        updateSession(sid, (prev) => ({ ...prev, ...res.session }));
        setForceScrollSignal((n) => n + 1);
        if (res.filesError) {
          showToast(tr(`对话已回滚，但文件未还原：${res.filesError}`, `Chat rewound, but files were not restored: ${res.filesError}`));
          announce(tr('对话已回滚，文件还原失败', 'Chat rewound; file restore failed'));
        } else if (res.filesReverted) {
          showToast(tr('已回滚对话并还原文件', 'Chat rewound and files restored'));
          announce(tr('已回滚并还原文件', 'Rewound and files restored'));
        } else {
          showToast(tr('已回滚对话', 'Chat rewound'));
          announce(tr('已回滚对话', 'Chat rewound'));
        }
        void refreshSessions();
      } catch (err) {
        showToast(tr(`回滚失败：${(err as Error).message}`, `Rewind failed: ${(err as Error).message}`));
      } finally {
        setRewindBusy(false);
      }
    },
    [announce, refreshSessions, rewindTargetId, showToast, updateSession],
  );

  const patchActive = useCallback(
    async (patch: {
      cli?: string;
      model?: string;
      thinking?: string;
      cwd?: string;
      permissionMode?: PermissionMode;
    }) => {
      const sid = selectedIdRef.current;
      const cur = sid ? sessionsByIdRef.current[sid] : null;

      if (patch.cwd && sid && streamingBySessionRef.current[sid]) {
        showToast(tr('任务运行中，停止后才能切换工作目录', 'Stop the running task before changing the working directory'));
        return;
      }

      // Guard: switching provider on a non-empty conversation prompts New vs Branch
      if (patch.cli && cur && cur.cli !== patch.cli && cur.messages.length > 0) {
        setSheet('none');
        setPendingSwitchCli(patch.cli);
        return;
      }

      if (patch.cli) {
        const nextA = config?.adapters.find((a) => a.id === patch.cli);
        setDraftCli(patch.cli);
        setDraftModel(patch.model || nextA?.defaultModel || draftModel);
        setDraftThinking(patch.thinking ?? nextA?.defaultThinking ?? 'off');
      } else {
        if (patch.model) setDraftModel(patch.model);
        if (patch.thinking) setDraftThinking(patch.thinking);
        if (patch.cwd) setDraftCwd(patch.cwd);
        if (patch.permissionMode) setDraftPermissionMode(patch.permissionMode);
      }

      if (sid && cur) {
        try {
          const { session } = await api.patchSession(sid, patch);
          updateSession(sid, (prev) => ({
            ...prev,
            cli: session.cli,
            model: session.model,
            thinking: session.thinking,
            cwd: session.cwd,
            permissionMode: session.permissionMode,
          }));
          if (patch.cwd) setDraftCwd(session.cwd);
        } catch (err) {
          if (err instanceof ApiError && err.code === 'PROVIDER_SWITCH_INCOMPATIBLE' && patch.cli) {
            setSheet('none');
            setPendingSwitchCli(patch.cli);
            return;
          }
          showToast((err as Error).message);
        }
      }
    },
    [config, draftModel, showToast, updateSession],
  );

  const handleBranchToProvider = useCallback(
    async (toCli: string) => {
      const sid = selectedIdRef.current;
      if (!sid) {
        startNewSessionView(toCli);
        return;
      }
      const nextA = config?.adapters.find((a) => a.id === toCli);
      try {
        const { session, latestSeq } = await api.branchSession(sid, {
          cli: toCli,
          model: nextA?.defaultModel,
          thinking: nextA?.defaultThinking,
        });
        lastSeqRef.current.set(session.id, latestSeq || 0);
        const detail: SessionDetail = {
          ...session,
          messages: (session.messages || []).map((m) => ({ ...m, _isNew: false })),
          hasMore: false,
          nextBefore: 0,
          totalMessages: session.messages?.length || 0,
          latestSeq,
        };
        setSessionsById((prev) => ({ ...prev, [detail.id]: detail }));
        // Inherit live browser state when branching across providers
        const prevBrowser = browserBySession[sid];
        if (prevBrowser) {
          setBrowserBySession((prev) => ({ ...prev, [detail.id]: prevBrowser }));
        }
        setSelectedId(detail.id);
        ensureStream(detail.id);
        refreshSessions();
        showToast(tr(`已基于当前记录创建 ${nextA?.label || toCli} 分支`, `Created a ${nextA?.label || toCli} branch from this chat`));
      } catch (err) {
        showToast(tr(`创建分支失败：${(err as Error).message}`, `Failed to create branch: ${(err as Error).message}`));
      }
    },
    [config, ensureStream, refreshSessions, showToast, startNewSessionView],
  );

  const patchSummaryLocal = useCallback((sid: string, patch: Partial<SessionSummary>) => {
    setSessions((prev) => prev.map((s) => (s.id === sid ? { ...s, ...patch } : s)));
  }, []);

  const handleRenameSession = useCallback(
    async (s: SessionSummary, title: string) => {
      patchSummaryLocal(s.id, { title });
      updateSession(s.id, (prev) => ({ ...prev, title }));
      try {
        await api.patchSession(s.id, { title });
      } catch (err) {
        patchSummaryLocal(s.id, { title: s.title });
        updateSession(s.id, (prev) => ({ ...prev, title: s.title }));
        showToast(tr(`重命名失败：${(err as Error).message}`, `Rename failed: ${(err as Error).message}`));
      }
    },
    [patchSummaryLocal, showToast, updateSession],
  );

  const handleDeleteWorktree = useCallback(async () => {
    const sid = selectedIdRef.current;
    const session = sid ? sessionsByIdRef.current[sid] : null;
    if (!sid || !session?.worktree || session.worktree.removedAt) return;
    setWorktreeBusy(true);
    try {
      const probe = await api.removeWorktree(sid);
      if (probe.requiresConfirm) {
        const message = probe.dirty
          ? tr(
              `工作树里还有 ${probe.files} 个未提交改动，移除会丢弃这些文件（分支会保留）。继续？`,
              `The worktree has ${probe.files} uncommitted change(s). Removing discards them (the branch is kept). Continue?`,
            )
          : tr(
              '移除工作树？分支会保留，工作树中的文件会被删除。',
              'Remove this worktree? The branch is kept, but its working files are deleted.',
            );
        if (!window.confirm(message)) return;
        const done = await api.removeWorktree(sid, { confirm: true });
        if (done.session) {
          updateSession(sid, (prev) => ({
            ...prev,
            cwd: done.session!.cwd,
            worktree: done.session!.worktree,
          }));
          patchSummaryLocal(sid, { cwd: done.session.cwd, worktree: done.session.worktree });
        }
      }
      setWorktreeOpen(false);
      showToast(tr('工作树已移除，分支保留', 'Worktree removed; branch kept'));
    } catch (err) {
      showToast(tr(`移除工作树失败：${(err as Error).message}`, `Remove worktree failed: ${(err as Error).message}`));
    } finally {
      setWorktreeBusy(false);
    }
  }, [patchSummaryLocal, showToast, updateSession]);

  const handleSessionAction = useCallback(
    async (action: SessionAction, s: SessionSummary) => {
      const sid = s.id;
      try {
        switch (action) {
          case 'pin':
          case 'unpin': {
            const pinned = action === 'pin';
            patchSummaryLocal(sid, { pinned });
            await api.patchSession(sid, { pinned });
            break;
          }
          case 'pinProject':
          case 'unpinProject': {
            const cwd = s.cwd;
            const cur = settings?.pinnedProjects || [];
            const next =
              action === 'pinProject'
                ? Array.from(new Set([...cur, cwd]))
                : cur.filter((p) => p !== cwd);
            const res = await api.patchSettings({ pinnedProjects: next });
            applySettings(res.settings);
            break;
          }
          case 'unread': {
            patchSummaryLocal(sid, { unread: true });
            await api.patchSession(sid, { unread: true });
            showToast(tr('已标记为未读', 'Marked as unread'));
            break;
          }
          case 'archive':
          case 'unarchive': {
            const archived = action === 'archive';
            patchSummaryLocal(sid, { archived });
            await api.patchSession(sid, { archived });
            showToast(archived ? tr('已归档会话', 'Session archived') : tr('已取消归档', 'Session unarchived'));
            break;
          }
          case 'delete': {
            await api.deleteSession(sid);
            setSessions((prev) => prev.filter((x) => x.id !== sid));
            setSessionsById((prev) => {
              const next = { ...prev };
              delete next[sid];
              return next;
            });
            setQueuedBySession((prev) => {
              const next = { ...prev };
              delete next[sid];
              return next;
            });
            if (selectedIdRef.current === sid) {
              closeStream(sid);
              setSelectedId(null);
              startNewSessionView();
            }
            showToast(tr('已删除会话', 'Session deleted'));
            break;
          }
          case 'copy': {
            const res = await api.transcript(sid);
            const ok = await copyToClipboard(res.text);
            showToast(ok ? tr('已复制会话内容', 'Transcript copied') : tr('复制失败', 'Copy failed'));
            break;
          }
          case 'fork': {
            const { session, latestSeq } = await api.branchSession(sid, {
              cli: s.cli,
              model: s.model,
              thinking: s.thinking,
              cwd: s.cwd,
            });
            lastSeqRef.current.set(session.id, latestSeq || 0);
            const detail: SessionDetail = {
              ...session,
              messages: (session.messages || []).map((m) => ({ ...m, _isNew: false })),
              hasMore: false,
              nextBefore: 0,
              totalMessages: session.messages?.length || 0,
              latestSeq,
            };
            setSessionsById((prev) => ({ ...prev, [detail.id]: detail }));
            setSelectedId(detail.id);
            ensureStream(detail.id);
            refreshSessions();
            showToast(tr('已创建会话分支', 'Session branch created'));
            break;
          }
        }
      } catch (err) {
        showToast(tr(`操作失败：${(err as Error).message}`, `Operation failed: ${(err as Error).message}`));
      }
    },
    [
      closeStream,
      ensureStream,
      patchSummaryLocal,
      refreshSessions,
      setSettings,
      settings?.pinnedProjects,
      showToast,
      startNewSessionView,
    ],
  );

  const deleteCurrent = useCallback(async () => {
    const sid = selectedIdRef.current;
    if (!sid) return;
    try {
      await api.deleteSession(sid);
      closeStream(sid);
      lastSeqRef.current.delete(sid);
      setSessionsById((prev) => {
        const next = { ...prev };
        delete next[sid];
        return next;
      });
      setStreamingBySession((prev) => {
        const next = { ...prev };
        delete next[sid];
        return next;
      });
      setSelectedId(null);
      await refreshSessions();
    } catch (err) {
      showToast(tr(`删除失败：${(err as Error).message}`, `Delete failed: ${(err as Error).message}`));
    }
  }, [closeStream, refreshSessions, showToast]);

  const currentBrowser = selectedId ? browserBySession[selectedId] || null : null;
  const currentLiveFrame = selectedId ? liveFrameBySession[selectedId] || null : null;

  const handleOpenBrowser = useCallback(async () => {
    setDetailsOpen(false);
    if (browserOpen) {
      setBrowserOpen(false);
      return;
    }
    let sid = selectedIdRef.current;
    if (!sid) {
      const created = await createSessionNow();
      if (!created) return;
      sid = created.id;
    }
    setBrowserOpen(true);
    try {
      const { browser } = await api.browser.getState(sid);
      setBrowserBySession((prev) => ({ ...prev, [sid!]: browser }));
    } catch {}
  }, [browserOpen, createSessionNow]);

  const handleToggleTakeoverQuick = useCallback(async () => {
    const sid = selectedIdRef.current;
    if (!sid) return;
    const cur = browserBySession[sid];
    try {
      if (cur?.takeover.active) {
        const res = await api.browser.releaseTakeover(sid);
        setBrowserBySession((prev) => ({ ...prev, [sid]: res.browser }));
      } else {
        setDetailsOpen(false);
        setBrowserOpen(true);
        const res = await api.browser.startTakeover(sid, tr('用户手动接管', 'Manual takeover by user'));
        setBrowserBySession((prev) => ({ ...prev, [sid]: res.browser }));
      }
    } catch (err) {
      showToast((err as Error).message);
    }
  }, [browserBySession, showToast]);

  const supportsThink = (activeAdapter?.capabilities?.thinking || []).length > 0;
  const thinkingLabel = supportsThink && activeThinking !== 'off' ? cap(activeThinking) : '';
  const headerTitle = current?.title || selectedSummary?.title || 'New Conversation';

  const hasRunActivity = useMemo(() => {
    if (!current) return false;
    return current.messages.some(
      (m) =>
        m.role === 'assistant' &&
        ((m.blocks || []).some((b) => b.type === 'tool') || (m.logs || []).length > 0),
    );
  }, [current]);

  const pendingToAdapter = pendingSwitchCli
    ? config?.adapters.find((a) => a.id === pendingSwitchCli) || null
    : null;

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-black text-[#eceef2]">
      {/* Screen-reader live region for milestone announcements only */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {srStatus}
      </div>

      {/* Responsive Sidebar (persistent on >=1024px, slide-over drawer on mobile/tablet) */}
      <Sidebar
        sessions={sessions}
        selectedId={selectedId}
        streamingBySession={streamingBySession}
        loading={sessionsLoading}
        drawerOpen={drawerOpen}
        onCloseDrawer={() => setDrawerOpen(false)}
        returnFocusRef={menuBtnRef}
        appName={config?.appName}
        hostname={config?.hostname}
        homeDir={config?.homeDir}
        pinnedProjects={settings?.pinnedProjects || []}
        onSelectSession={(id, messageId) => selectSession(id, { focusMsgId: messageId })}
        onNewSession={() => startNewSessionView()}
        onRefresh={refreshSessions}
        onSessionAction={handleSessionAction}
        onRenameSession={handleRenameSession}
      />

      {/* Main Chat Column */}
      <div className="relative flex min-w-0 flex-1 flex-col bg-black">
        {/* Top Bar */}
        <header className="safe-top z-15 flex min-h-[54px] shrink-0 items-center gap-1 border-b border-white/10 bg-black/90 px-2.5 pb-2.5 backdrop-blur-md sm:px-4">
          <button
            ref={menuBtnRef}
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open conversations"
            aria-expanded={drawerOpen}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-zinc-300 hover:bg-white/10 hover:text-white active:bg-white/15 lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>

          <h1 className="min-w-0 flex-1 truncate px-1 text-[15.5px] font-medium text-[#eceef2]">
            {headerTitle}
          </h1>

          <button
            type="button"
            onClick={() => setMissionOpen(true)}
            aria-label={tr('任务控制台', 'Mission Control')}
            aria-expanded={missionOpen}
            className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white active:bg-white/15"
          >
            <Activity className="h-[18px] w-[18px]" />
            {runningCount > 0 && (
              <span className="absolute top-2 right-2 h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
            )}
          </button>

          {!selectedId && (
            <button
              type="button"
              onClick={() => setSheet('cwd')}
              aria-label="Change working directory"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white active:bg-white/15"
            >
              <Folder className="h-[17px] w-[17px]" />
            </button>
          )}

          <button
            ref={browserBtnRef}
            type="button"
            onClick={handleOpenBrowser}
            aria-label="Toggle built-in browser"
            aria-expanded={browserOpen}
            className={`relative grid h-10 w-10 shrink-0 place-items-center rounded-xl transition ${
              browserOpen
                ? 'bg-white/15 text-white'
                : 'text-zinc-400 hover:bg-white/10 hover:text-white active:bg-white/15'
            }`}
          >
            <Globe className="h-[18px] w-[18px]" />
            {currentBrowser?.active && (
              <span
                className={`absolute top-2 right-2 h-1.5 w-1.5 rounded-full ${
                  currentBrowser.takeover.active ? 'animate-pulse bg-amber-400' : 'bg-blue-400'
                }`}
              />
            )}
          </button>

          <button
            ref={detailsBtnRef}
            type="button"
            onClick={() => {
              setBrowserOpen(false);
              setDetailsOpen((o) => !o);
            }}
            aria-label="Toggle run details"
            aria-expanded={detailsOpen}
            className={`relative grid h-10 w-10 shrink-0 place-items-center rounded-xl transition ${
              detailsOpen
                ? 'bg-white/15 text-white'
                : 'text-zinc-400 hover:bg-white/10 hover:text-white active:bg-white/15'
            }`}
          >
            <PanelRight className="h-[18px] w-[18px]" />
            {(isStreaming || hasRunActivity) && (
              <span
                className={`absolute top-2 right-2 h-1.5 w-1.5 rounded-full ${
                  isStreaming ? 'animate-pulse bg-blue-400' : 'bg-emerald-400'
                }`}
              />
            )}
          </button>

          {selectedId && (
            <button
              type="button"
              onClick={() => setSheet('menu')}
              aria-label="Conversation options"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white active:bg-white/15"
            >
              <MoreVertical className="h-[18px] w-[18px]" />
            </button>
          )}

          <button
            type="button"
            onClick={() => startNewSessionView()}
            aria-label="New conversation"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white active:bg-white/15"
          >
            <Plus className="h-[19px] w-[19px]" />
          </button>
        </header>

        {/* Subtle 2px top shimmer bar when loading or streaming */}
        <div
          className={`relative z-14 h-[2px] w-full shrink-0 overflow-hidden ${
            isSessionLoading || isStreaming ? 'progress-shimmer' : ''
          }`}
        />

        {/* Independent Browser Connection Banner (never wipes visible messages) */}
        {connBanner && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-400/25 bg-amber-400/10 px-3.5 py-2 text-[12.5px] text-amber-200">
            <span className="truncate">{connBanner}</span>
            <button
              type="button"
              onClick={() => {
                if (selectedId) selectSession(selectedId, { forceReload: true });
                else refreshSessions();
              }}
              className="shrink-0 rounded-lg border border-amber-400/35 bg-amber-400/15 px-2.5 py-1 text-[12px] text-amber-100"
            >
              {tr('立即重连', 'Reconnect now')}
            </button>
          </div>
        )}

        {/* Built-in Browser Inline Status Card (current site, last step, verification, takeover) */}
        {currentBrowser?.active && (
          <BrowserStatusBar
            browser={currentBrowser}
            onOpenPanel={() => {
              setDetailsOpen(false);
              setBrowserOpen(true);
            }}
            onToggleTakeover={handleToggleTakeoverQuick}
          />
        )}

        {/* Messages / Welcome / Skeleton */}
        <ChatView
          session={current}
          sessionLoading={isSessionLoading}
          earlierLoading={earlierLoading}
          appName={config?.appName || 'Elsewhere'}
          hostname={config?.hostname || 'jsyh'}
          homeDir={config?.homeDir || '~'}
          streaming={isStreaming}
          savedScroll={selectedId ? scrollBySession[selectedId] : undefined}
          onSaveScroll={handleSaveScroll}
          onLoadEarlier={handleLoadEarlier}
          onQuickPrompt={(p) => sendMessage(p)}
          onRetry={handleRetry}
          onRewind={openRewind}
          onResume={handleResume}
          onSessionRefresh={() => {
            void refreshSessions();
            if (selectedId) void selectSession(selectedId, { forceReload: true });
          }}
          focusMsgId={focusMsgId}
          forceScrollSignal={forceScrollSignal}
          detailLevel={settings?.detailLevel || 'standard'}
        />

        {/* Pending ACP tool approvals for the open session */}
        {selectedApprovals.map((a) => (
          <ApprovalCard
            key={a.id}
            approval={a}
            busy={approvalBusyId === a.id}
            onDecide={(decision) => void decideApproval(a.sessionId, a.id, decision)}
          />
        ))}

        {/* Queued messages */}
        {selectedId && selectedQueue.length > 0 && (
          <div className="mx-3 mb-1.5 flex flex-col gap-1 rounded-xl border border-white/10 bg-[#0e0f12] px-2.5 py-2">
            <div className="flex items-center justify-between text-[11.5px] text-zinc-500">
              <span className="inline-flex items-center gap-1.5">
                <ListOrdered className="h-3.5 w-3.5" />
                {tr('排队中', 'Queued')} · {selectedQueue.length}
                {queueMode === 'interrupt' && <span className="text-zinc-600">{tr('（打断模式）', '(interrupt mode)')}</span>}
              </span>
              <button
                type="button"
                onClick={() => clearQueue(selectedId)}
                className="rounded px-1 text-[11.5px] text-zinc-400 hover:text-white"
              >
                {tr('清空', 'Clear')}
              </button>
            </div>
            {selectedQueue.map((q, i) => (
              <div
                key={q.id}
                className="flex items-center gap-2 rounded-lg bg-white/[0.04] px-2 py-1.5"
              >
                <span className="w-4 shrink-0 text-center text-[11px] tabular-nums text-zinc-500">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-zinc-300">
                  {q.text}
                </span>
                <button
                  type="button"
                  aria-label="Remove queued message"
                  onClick={() => removeQueued(selectedId, q.id)}
                  className="grid h-5 w-5 shrink-0 place-items-center rounded text-zinc-500 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Workspace picker belongs to a new conversation only: an existing
            session is already bound to the cwd it was created in. */}
        {!selectedId && (
          <div className="mx-3 mb-1 flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSheet('cwd')}
              aria-label={tr('更改工作目录', 'Change working directory')}
              className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-[11.5px] text-zinc-500 transition hover:bg-white/5 hover:text-zinc-200"
            >
              <Folder className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate font-mono">{shortPath(activeCwd, config?.homeDir)}</span>
              {draftIsolate && (
                <span className="shrink-0 rounded-full bg-emerald-400/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                  {tr('隔离', 'worktree')}
                </span>
              )}
              <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
            </button>
          </div>
        )}

        {/* Composer */}
        <Composer
          inputRef={inputRef}
          value={currentDraft}
          onChange={setCurrentDraft}
          onSend={() => sendMessage()}
          onAbort={abortRun}
          streaming={isStreaming}
          submitting={submitting}
          cliLabel={activeAdapter?.label || activeCli}
          modelLabel={activeModel}
          thinkingLabel={thinkingLabel}
          permissionMode={activePermissionMode}
          onOpenModelSheet={() => setSheet('model')}
          onOpenPermissionSheet={() => setSheet('permission')}
          images={currentImages}
          onAddImages={addImages}
          onRemoveImage={removeImage}
          imageInputEnabled={imagesSupported}
          onImageUnsupported={warnImageUnsupported}
          sttEnabled={Boolean(settings?.stt.enabled)}
          onAppendText={appendDraft}
          onToast={showToast}
          cwd={activeCwd}
          hasSession={Boolean(selectedId)}
          onCommand={handleComposerCommand}
        />
      </div>

      <MissionControl
        open={missionOpen}
        onClose={() => setMissionOpen(false)}
        onOpenSession={(id, messageId) => {
          setMissionOpen(false);
          selectSession(id, { focusMsgId: messageId });
        }}
        hostname={config?.hostname}
        homeDir={config?.homeDir}
      />

      <RewindSheet
        open={Boolean(rewindTarget)}
        onClose={() => setRewindTargetId(null)}
        messageText={rewindTarget?.text || ''}
        canRevertFiles={Boolean(rewindTarget?.snapBefore)}
        filesDisabledReason={rewindTarget?.snapshotError || null}
        providerRewindSupported={Boolean(activeAdapter?.capabilities?.rewind)}
        onConfirm={confirmRewind}
        busy={rewindBusy}
      />

      {/* On-demand Run Details Panel (3rd column on >=1280px, drawer on <1280px) */}
      <RunDetailsPanel
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        returnFocusRef={detailsBtnRef}
        session={current}
        adapter={activeAdapter}
        streaming={isStreaming}
        connState={connState}
        homeDir={config?.homeDir}
        onOpenChanges={() => {
          setDetailsOpen(false);
          setSheet('changes');
        }}
      />

      {/* On-demand Built-in Browser Panel (desktop side panel >=1280px, mobile fullscreen <1280px) */}
      <BrowserPanel
        open={browserOpen}
        onClose={() => setBrowserOpen(false)}
        returnFocusRef={browserBtnRef}
        sessionId={selectedId}
        browser={currentBrowser}
        liveFrameUrl={currentLiveFrame}
        onStateChange={(next) => {
          if (selectedId) {
            setBrowserBySession((prev) => ({ ...prev, [selectedId]: next }));
          }
        }}
      />

      {/* Toast */}
      {toast && (
        <div
          role="alert"
          className="fixed top-16 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 rounded-xl border border-white/15 bg-[#1b1d24] px-3.5 py-2 text-[13px] text-zinc-100 shadow-2xl"
        >
          {toast}
        </div>
      )}

      {/* Bottom Sheets */}
      <ModelSheet
        open={sheet === 'model'}
        onClose={() => setSheet('none')}
        adapters={config?.adapters || []}
        activeCli={activeCli}
        activeModel={activeModel}
        activeThinking={activeThinking}
        onSelectCli={(cli) => patchActive({ cli })}
        onSelectModel={(model) => patchActive({ model })}
        onSelectThinking={(thinking) => patchActive({ thinking })}
      />

      <PermissionSheet
        open={sheet === 'permission'}
        onClose={() => setSheet('none')}
        value={activePermissionMode}
        onChange={(permissionMode) => patchActive({ permissionMode })}
        supportsRemoteApproval={Boolean(activeAdapter?.capabilities?.interactiveApproval)}
      />

      <CwdSheet
        open={sheet === 'cwd'}
        onClose={() => setSheet('none')}
        currentCwd={activeCwd}
        quickDirs={config?.quickDirs || []}
        onApply={(cwd) => patchActive({ cwd })}
        showIsolate={!selectedId}
        isolate={draftIsolate}
        onToggleIsolate={setDraftIsolate}
      />

      <ChatMenuSheet
        open={sheet === 'menu'}
        onClose={() => setSheet('none')}
        cwd={activeCwd}
        homeDir={config?.homeDir}
        onChangeCwd={() => setSheet('cwd')}
        onOpenSettings={() => setSheet('settings')}
        onOpenTimeline={() => setSheet('timeline')}
        onOpenAutomations={() => setSheet('automations')}
        onOpenChanges={() => setSheet('changes')}
        worktree={current?.worktree || selectedSummary?.worktree || null}
        onOpenWorktree={() => setWorktreeOpen(true)}
        onDelete={deleteCurrent}
      />

      <WorktreeSheet
        open={worktreeOpen}
        onClose={() => setWorktreeOpen(false)}
        worktree={current?.worktree || selectedSummary?.worktree || null}
        onDelete={handleDeleteWorktree}
        busy={worktreeBusy}
      />

      <AutomationsSheet
        open={sheet === 'automations'}
        onClose={() => setSheet('none')}
        homeDir={config?.homeDir}
      />

      <ChangesSheet
        open={sheet === 'changes'}
        onClose={() => setSheet('none')}
        sessionId={selectedId}
      />

      <SettingsSheet
        open={sheet === 'settings'}
        onClose={() => setSheet('none')}
        settings={settings}
        saving={settingsSaving}
        onSave={handleSaveSettings}
      />

      <TimelineSheet
        open={sheet === 'timeline'}
        onClose={() => setSheet('none')}
        sessionId={selectedId}
        onJump={(messageId) => selectSession(selectedId!, { focusMsgId: messageId })}
      />

      <ProviderSwitchSheet
        open={Boolean(pendingSwitchCli)}
        onClose={() => setPendingSwitchCli(null)}
        fromLabel={activeAdapter?.label || activeCli}
        toLabel={pendingToAdapter?.label || pendingSwitchCli || ''}
        onNewConversation={() => {
          if (pendingSwitchCli) startNewSessionView(pendingSwitchCli);
          setPendingSwitchCli(null);
        }}
        onBranchConversation={() => {
          if (pendingSwitchCli) handleBranchToProvider(pendingSwitchCli);
          setPendingSwitchCli(null);
        }}
      />
    </div>
  );
}
