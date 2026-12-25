import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowDown, Check, Copy, Link2, RotateCcw, Undo2 } from 'lucide-react';
import type { AssistantMessage, SessionDetail } from '../types';
import { copyToClipboard, relTime, shortPath } from '../api';
import { MarkdownView } from './MarkdownView';
import { ThinkingBlock } from './ThinkingBlock';
import { ToolCallCard } from './ToolCallCard';
import { ErrorCard } from './ErrorCard';
import { WorktreeBar } from './WorktreeBar';
import { tr } from '../i18n';

/**
 * Low-key waiting indicator that only appears if waiting lasts > 160ms
 * so fast responses never flash a spinner for a single frame.
 */
function DelayedWaitingHint({ text, startedAt }: { text: string; startedAt: number }) {
  const [visible, setVisible] = useState(() => Date.now() - startedAt > 160);
  const [elapsed, setElapsed] = useState(() => Math.max(0, (Date.now() - startedAt) / 1000));

  useEffect(() => {
    const remaining = Math.max(0, 160 - (Date.now() - startedAt));
    const showTimer = window.setTimeout(() => setVisible(true), remaining);
    const tick = window.setInterval(() => {
      setElapsed(Math.max(0, (Date.now() - startedAt) / 1000));
    }, 250);
    return () => {
      window.clearTimeout(showTimer);
      window.clearInterval(tick);
    };
  }, [startedAt]);

  if (!visible) return <div className="h-7" aria-hidden="true" />;

  return (
    <div className="msg-enter inline-flex items-center gap-2.5 self-start rounded-full border border-white/[0.08] bg-[#0c0c0c] px-3 py-1.5 text-[12.5px] text-zinc-300">
      <span className="inline-flex items-center gap-1" aria-hidden="true">
        <span className="wait-dot h-1.5 w-1.5 rounded-full bg-zinc-200" />
        <span className="wait-dot h-1.5 w-1.5 rounded-full bg-zinc-200" />
        <span className="wait-dot h-1.5 w-1.5 rounded-full bg-zinc-200" />
      </span>
      <span>{text}</span>
      {elapsed >= 1.0 && (
        <span className="font-mono text-[11px] tabular-nums text-zinc-500">{elapsed.toFixed(1)}s</span>
      )}
    </div>
  );
}

function HistorySkeleton() {
  return (
    <div
      className="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-4 py-6"
      aria-busy="true"
      aria-label="Loading conversation history"
    >
      <div className="flex justify-end">
        <div className="skeleton-shimmer h-10 w-48 rounded-[14px]" />
      </div>
      <div className="flex flex-col gap-2.5">
        <div className="skeleton-shimmer h-3.5 w-5/6 rounded-[6px]" />
        <div className="skeleton-shimmer h-3.5 w-3/4 rounded-[6px]" />
        <div className="skeleton-shimmer h-3.5 w-1/2 rounded-[6px]" />
      </div>
      <div className="flex justify-end">
        <div className="skeleton-shimmer h-10 w-60 rounded-[14px]" />
      </div>
      <div className="flex flex-col gap-2.5">
        <div className="skeleton-shimmer h-3.5 w-4/5 rounded-[6px]" />
        <div className="skeleton-shimmer h-3.5 w-2/3 rounded-[6px]" />
      </div>
    </div>
  );
}

function CopyMsgButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    if (await copyToClipboard(text)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1300);
    }
  };
  return (
    <button
      type="button"
      onClick={onCopy}
      title="Copy response"
      aria-label="Copy response"
      className={`grid h-8 w-8 place-items-center rounded-lg transition hover:bg-white/10 active:bg-white/15 ${
        copied ? 'text-emerald-400' : 'text-zinc-500 hover:text-zinc-200'
      }`}
    >
      {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
    </button>
  );
}

function LinkMsgButton({ sessionId, msgId }: { sessionId: string; msgId: string }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    const link = `${window.location.origin}${window.location.pathname}#s=${encodeURIComponent(sessionId)}&m=${encodeURIComponent(msgId)}`;
    if (await copyToClipboard(link)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1300);
    }
  };
  return (
    <button
      type="button"
      onClick={onCopy}
      title={tr('复制指向这条消息的链接', 'Copy link to this message')}
      aria-label="Copy link to this message"
      className={`grid h-8 w-8 place-items-center rounded-lg transition hover:bg-white/10 active:bg-white/15 ${
        copied ? 'text-emerald-400' : 'text-zinc-500 hover:text-zinc-200'
      }`}
    >
      {copied ? <Check className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
    </button>
  );
}

function getFullText(m: AssistantMessage): string {
  return (m.blocks || [])
    .filter((b) => b.type === 'text' && b.text)
    .map((b) => (b.type === 'text' ? b.text : ''))
    .join('\n\n');
}

export function ChatView({
  session,
  sessionLoading,
  earlierLoading,
  appName,
  hostname,
  homeDir,
  streaming,
  savedScroll,
  onSaveScroll,
  onLoadEarlier,
  onQuickPrompt,
  onRetry,
  onRewind,
  onResume,
  onSessionRefresh,
  focusMsgId,
  forceScrollSignal,
  detailLevel = 'standard',
}: {
  session: SessionDetail | null;
  sessionLoading: boolean;
  earlierLoading: boolean;
  appName: string;
  hostname: string;
  homeDir: string;
  streaming: boolean;
  detailLevel?: 'compact' | 'standard' | 'detailed';
  savedScroll?: { scrollTop: number; atBottom: boolean };
  onSaveScroll: (sessionId: string, pos: { scrollTop: number; atBottom: boolean }) => void;
  onLoadEarlier: () => Promise<void>;
  onQuickPrompt: (text: string) => void;
  onRetry: (assistantMsgId: string) => void;
  onRewind: (userMsgId: string) => void;
  onResume: () => void;
  onSessionRefresh?: () => void;
  focusMsgId?: string | null;
  forceScrollSignal: number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(false);

  // Track prepend height so loading earlier history preserves reading position
  const prependAnchorRef = useRef<{ prevHeight: number; prevTop: number } | null>(null);
  const prevSessionIdRef = useRef<string | null>(null);

  const messages = session?.messages || [];
  const sessionId = session?.id || '';

  // Delay skeleton 180ms so fast cached/local loads never flash
  useEffect(() => {
    if (!sessionLoading) {
      setShowSkeleton(false);
      return;
    }
    const t = window.setTimeout(() => setShowSkeleton(true), 180);
    return () => window.clearTimeout(t);
  }, [sessionLoading]);

  // Restore scroll position on session switch
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const sid = session?.id || null;
    if (!el || sid === prevSessionIdRef.current) return;
    prevSessionIdRef.current = sid;

    if (savedScroll && !savedScroll.atBottom) {
      el.scrollTop = savedScroll.scrollTop;
      atBottomRef.current = false;
      setShowJump(el.scrollHeight - el.scrollTop - el.clientHeight > 140);
    } else {
      el.scrollTop = el.scrollHeight;
      atBottomRef.current = true;
      setShowJump(false);
    }
  }, [session?.id, savedScroll]);

  // Preserve reading position after prepending earlier history messages
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const anchor = prependAnchorRef.current;
    if (el && anchor) {
      const delta = el.scrollHeight - anchor.prevHeight;
      el.scrollTop = anchor.prevTop + delta;
      prependAnchorRef.current = null;
    }
  }, [messages.length]);

  // Force scroll to bottom when user submits a new message
  useEffect(() => {
    if (forceScrollSignal === 0) return;
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = true;
    setShowJump(false);
    el.scrollTop = el.scrollHeight;
  }, [forceScrollSignal]);

  // Auto-follow during streaming ONLY when user is at bottom (direct snap, no per-token smooth chase)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !atBottomRef.current || prependAnchorRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  // Keep bottom anchored when mobile soft keyboard opens/closes
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      const el = scrollRef.current;
      if (el && atBottomRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  // Jump to a message selected from search / timeline
  useEffect(() => {
    if (!focusMsgId) return;
    const el = scrollRef.current;
    if (!el) return;
    const target = el.querySelector<HTMLElement>(`[data-msg-id="${focusMsgId}"]`);
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    target.classList.add('msg-flash');
    const t = window.setTimeout(() => target.classList.remove('msg-flash'), 1800);
    return () => window.clearTimeout(t);
  }, [focusMsgId, messages.length]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = dist < 48;
    atBottomRef.current = nearBottom;
    setShowJump(dist > 140);
    if (session?.id) {
      onSaveScroll(session.id, { scrollTop: el.scrollTop, atBottom: nearBottom });
    }
  };

  const jumpToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = true;
    setShowJump(false);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
  };

  const triggerLoadEarlier = async () => {
    const el = scrollRef.current;
    if (el) {
      prependAnchorRef.current = { prevHeight: el.scrollHeight, prevTop: el.scrollTop };
    }
    await onLoadEarlier();
  };

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <WorktreeBar session={session} streaming={streaming} onSessionRefresh={onSessionRefresh} />
      <main
        ref={scrollRef}
        onScroll={onScroll}
        className="flex-1 overflow-y-auto overflow-x-hidden px-3 pt-4 pb-6 sm:px-5"
      >
        {showSkeleton ? (
          <HistorySkeleton />
        ) : !sessionLoading && messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-sm flex-col items-center justify-center gap-3 px-3 py-6 text-center">
            <img
              src="/icon.svg"
              alt=""
              aria-hidden
              className="h-12 w-12 rounded-[13px] shadow-lg shadow-black/40"
            />
            <h1 className="m-0 text-[18px] font-medium text-white">
              {appName} · {hostname}
            </h1>
            {session && (
              <p className="m-0 font-mono text-[13px] text-zinc-500">
                {shortPath(session.cwd, homeDir)}
              </p>
            )}
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {[
                { label: tr('查看系统状态', 'System status'), prompt: '检查这台机器的 CPU、内存和磁盘占用' },
                { label: tr('查看当前目录', 'Current directory'), prompt: '列出当前目录的文件并简要说明' },
                { label: tr('检查 Docker', 'Check Docker'), prompt: '检查本机正在运行的 Docker 容器' },
              ].map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => onQuickPrompt(c.prompt)}
                  className="rounded-full border border-white/15 bg-[#0e0f12] px-3.5 py-2 text-[13px] text-zinc-300 transition hover:bg-white/10 active:bg-white/15 active:text-white"
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5">
            {/* Load Earlier History Trigger */}
            {session?.hasMore && (
              <div className="flex justify-center pb-1">
                <button
                  type="button"
                  disabled={earlierLoading}
                  onClick={triggerLoadEarlier}
                  className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#0e0f12] px-3.5 py-1.5 text-[12.5px] text-zinc-300 transition hover:bg-white/10 disabled:opacity-60"
                >
                  {earlierLoading && (
                    <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/20 border-t-zinc-200" />
                  )}
                  <span>{earlierLoading ? 'Loading earlier messages…' : 'Load earlier messages'}</span>
                </button>
              </div>
            )}

            {messages.map((m) => {
              const enterCls = m._isNew ? 'msg-enter' : '';
              if (m.role === 'user') {
                const imgs = m.attachments || [];
                const canRewind = !streaming && !m._optimistic;
                return (
                  <div key={m.id} data-msg-id={m.id} className={`group flex flex-col items-end gap-1.5 ${enterCls}`}>
                    {imgs.length > 0 && (
                      <div className="flex max-w-[88%] flex-wrap justify-end gap-1.5">
                        {imgs.map((att) => (
                          <a
                            key={att.id}
                            href={att.url}
                            target="_blank"
                            rel="noreferrer"
                            className="block h-[104px] w-[104px] overflow-hidden rounded-[14px] border border-white/12 bg-black"
                          >
                            <img
                              src={att.url}
                              alt={att.name}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          </a>
                        ))}
                      </div>
                    )}
                    {Boolean(m.text) && (
                      <div className="max-w-[88%] whitespace-pre-wrap break-words rounded-[18px] rounded-br-[4px] border border-white/10 bg-[#16181d] px-3.5 py-2.5 text-[15px] text-[#eceef2] [overflow-wrap:anywhere]">
                        {m.text}
                      </div>
                    )}
                    <div className="flex items-center gap-1">
                      <LinkMsgButton sessionId={sessionId} msgId={m.id} />
                      {canRewind && (
                        <button
                          type="button"
                          onClick={() => onRewind(m.id)}
                          title={tr('回滚到此消息，并可同时还原文件改动', 'Rewind to this message and optionally restore file changes')}
                          aria-label="Rewind to this message"
                          className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#0e0f12] px-2.5 py-1 text-[12px] text-zinc-300 transition hover:border-white/30 hover:bg-white/10 hover:text-white active:scale-95"
                        >
                          <Undo2 className="h-3.5 w-3.5" />
                          <span>{tr('撤销', 'Undo')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              const fullText = getFullText(m);
              const hasVisibleContent = (m.blocks || []).some(
                (b) =>
                  (b.type === 'text' && b.text) ||
                  (b.type === 'thinking' && b.text) ||
                  b.type === 'tool',
              );
              const metaParts: string[] = [];
              if (m.responseModel) metaParts.push(m.responseModel);
              if (m.timestamp) {
                const t = relTime(m.timestamp);
                metaParts.push(t === 'now' ? 'just now' : `${t} ago`);
              }

              return (
                <article
                  key={m.id}
                  data-msg-id={m.id}
                  className={`flex min-w-0 w-full flex-col items-start gap-2.5 ${enterCls}`}
                >
                  {(m.blocks || []).map((b, idx) => {
                    if (b.type === 'thinking') {
                      if (detailLevel === 'compact') return null;
                      return (
                        <ThinkingBlock
                          key={`${m.id}-th-${idx}`}
                          block={b}
                          streaming={m.streaming}
                          defaultOpen={detailLevel === 'detailed'}
                        />
                      );
                    }
                    if (b.type === 'tool') {
                      return (
                        <ToolCallCard
                          key={`${m.id}-tl-${b.id}`}
                          block={b}
                          homeDir={homeDir}
                          defaultOpen={detailLevel === 'detailed'}
                        />
                      );
                    }
                    if (b.type === 'text' && b.text) {
                      return <MarkdownView key={`${m.id}-tx-${idx}`} text={b.text} />;
                    }
                    return null;
                  })}

                  {/* Delayed waiting hint before first visible content */}
                  {m.streaming && !hasVisibleContent && (
                    <DelayedWaitingHint
                      text={m.statusText || 'Waiting for response…'}
                      startedAt={m.startedAt || m.timestamp || Date.now()}
                    />
                  )}

                  {/* Subtle active status while streaming after content started */}
                  {m.streaming && hasVisibleContent && m.statusText && (
                    <div className="inline-flex items-center gap-1.5 text-[12px] text-zinc-500">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-400" />
                      <span>{m.statusText}</span>
                    </div>
                  )}

                  {/* Interrupted notice (preserves received content) */}
                  {m._retryRestored && !m.streaming && (
                    <div className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[12px] text-zinc-300">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>{tr('重试未成功，已恢复上一次回复', 'Retry failed; previous reply restored')}</span>
                    </div>
                  )}

                  {!m.streaming && m.interrupted && !m.error && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-400/10 px-2.5 py-1 text-[12.5px] text-amber-200">
                      <span className="inline-flex items-center gap-1.5">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{m.interruptedReason || tr('已中断', 'Interrupted')}</span>
                      </span>
                      {session?.interruptedRun && (
                        <button
                          type="button"
                          onClick={onResume}
                          className="inline-flex items-center gap-1 rounded-full border border-amber-300/40 bg-amber-300/10 px-2.5 py-0.5 text-[12px] font-medium text-amber-100 transition hover:bg-amber-300/20 active:scale-95"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {tr('继续任务', 'Resume task')}
                        </button>
                      )}
                    </div>
                  )}

                  {m.error && (
                    <ErrorCard
                      error={m.error}
                      errorTitle={m.errorTitle}
                      errorCode={m.errorCode}
                      detail={m.errorDetail}
                      onRetry={!streaming ? () => onRetry(m.id) : undefined}
                    />
                  )}

                  {/* Reserved height action row so buttons appearing on completion never shift layout */}
                  <div className="flex min-h-[32px] items-center gap-1">
                    {!m.streaming && (
                      <>
                        {fullText && <CopyMsgButton text={fullText} />}
                        <LinkMsgButton sessionId={sessionId} msgId={m.id} />
                        <button
                          type="button"
                          disabled={streaming}
                          onClick={() => onRetry(m.id)}
                          title="Retry"
                          aria-label="Retry response"
                          className="grid h-8 w-8 place-items-center rounded-lg text-zinc-500 transition hover:bg-white/10 hover:text-zinc-200 active:bg-white/15 disabled:opacity-30"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        {metaParts.length > 0 && (
                          <span className="ml-1.5 truncate text-[12px] text-zinc-500">
                            {metaParts.join(' · ')}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {showJump && (
        <button
          type="button"
          onClick={jumpToBottom}
          aria-label="Jump to bottom"
          className="absolute right-4 bottom-4 z-10 grid h-11 w-11 place-items-center rounded-full border border-white/15 bg-[#16181d] text-zinc-100 shadow-xl transition hover:bg-[#22252e] active:scale-95"
        >
          <ArrowDown className="h-4.5 w-4.5" />
        </button>
      )}
    </section>
  );
}
