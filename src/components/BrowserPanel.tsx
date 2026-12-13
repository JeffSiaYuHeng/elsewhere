import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  Globe,
  Hand,
  ListTree,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type { BrowserState } from '../types';
import { api } from '../api';
import { tr } from '../i18n';

export function BrowserPanel({
  open,
  onClose,
  returnFocusRef,
  sessionId,
  browser,
  liveFrameUrl,
  onStateChange,
}: {
  open: boolean;
  onClose: () => void;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
  sessionId: string | null;
  browser: BrowserState | null;
  liveFrameUrl: string | null;
  onStateChange: (next: BrowserState) => void;
}) {
  const [urlInput, setUrlInput] = useState('');
  const [typeInput, setTypeInput] = useState('');
  const [verifyType, setVerifyType] = useState<'url' | 'text'>('text');
  const [verifyExpected, setVerifyExpected] = useState('');
  const [dialogInput, setDialogInput] = useState('');
  const [subTab, setSubTab] = useState<'timeline' | 'dom'>('timeline');
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const prevOpenRef = useRef(false);

  useEffect(() => {
    if (browser?.url && browser.url !== 'about:blank') {
      setUrlInput(browser.url);
    }
  }, [browser?.url]);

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

  const runAction = async (payload: Record<string, unknown>) => {
    if (!sessionId) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const res = await api.browser.action(sessionId, { ...payload, source: 'user' });
      onStateChange(res.state);
    } catch (err) {
      setErrMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTakeover = async () => {
    if (!sessionId) return;
    setBusy(true);
    setErrMsg(null);
    try {
      if (browser?.takeover.active) {
        const res = await api.browser.releaseTakeover(sessionId);
        onStateChange(res.browser);
      } else {
        const res = await api.browser.startTakeover(sessionId, tr('用户手动接管', 'Manual takeover by user'));
        onStateChange(res.browser);
      }
    } catch (err) {
      setErrMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleViewportClick = async (e: React.MouseEvent<HTMLImageElement>) => {
    if (!sessionId || !browser?.takeover.active || !imgRef.current) return;
    const rect = imgRef.current.getBoundingClientRect();
    const vw = browser.viewport?.width || 1280;
    const vh = browser.viewport?.height || 800;
    const x = Math.round(((e.clientX - rect.left) / rect.width) * vw);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * vh);
    try {
      await api.browser.interact(sessionId, { type: 'click', x, y });
    } catch (err) {
      setErrMsg((err as Error).message);
    }
  };

  const handleViewportWheel = async (e: React.WheelEvent<HTMLImageElement>) => {
    if (!sessionId || !browser?.takeover.active) return;
    try {
      await api.browser.interact(sessionId, { type: 'wheel', deltaX: e.deltaX, deltaY: e.deltaY });
    } catch {}
  };

  const handleSendText = async () => {
    if (!sessionId || !typeInput) return;
    const txt = typeInput;
    setTypeInput('');
    try {
      await api.browser.interact(sessionId, { type: 'type', text: txt });
    } catch (err) {
      setErrMsg((err as Error).message);
    }
  };

  const handleVerify = async () => {
    if (!sessionId || !verifyExpected.trim()) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const res = await api.browser.verify(sessionId, {
        type: verifyType,
        expected: verifyExpected.trim(),
      });
      onStateChange(res.state);
      setVerifyExpected('');
    } catch (err) {
      setErrMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSnapshot = async () => {
    if (!sessionId) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const res = await api.browser.snapshot(sessionId);
      onStateChange(res.browser);
    } catch (err) {
      setErrMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const previewSrc =
    browser?.takeover.active && liveFrameUrl
      ? liveFrameUrl
      : sessionId && browser?.screenshotTs
        ? `/api/sessions/${encodeURIComponent(sessionId)}/browser/screenshot?v=${browser.screenshotTs}`
        : null;

  const takeoverActive = Boolean(browser?.takeover.active);

  const panelBody = (
    <div className="flex h-full flex-col bg-[#08090c] text-[#eceef2]">
      {/* Header */}
      <div className="safe-top flex min-h-[54px] shrink-0 items-center justify-between gap-2 border-b border-white/10 px-3 pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Globe className="h-4 w-4 shrink-0 text-blue-400" />
          <span className="truncate text-[14px] font-medium">{tr('内置浏览器', 'Built-in browser')}</span>
          {takeoverActive && (
            <span className="shrink-0 rounded-full border border-amber-400/40 bg-amber-500/20 px-2 py-0.5 text-[11px] text-amber-200">
              {tr('接管中', 'In control')}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!sessionId || busy}
            onClick={handleToggleTakeover}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[12.5px] font-medium transition disabled:opacity-40 ${
              takeoverActive
                ? 'border-amber-400/50 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30'
                : 'border-white/15 bg-white/5 text-zinc-200 hover:bg-white/10'
            }`}
          >
            <Hand className="h-3.5 w-3.5" />
            <span>{takeoverActive ? tr('交还给 Agent', 'Hand back to agent') : tr('手动接管', 'Take control')}</span>
          </button>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close browser panel"
            className="grid h-9 w-9 place-items-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-[18px] w-[18px]" />
          </button>
        </div>
      </div>

      {/* Tabs Strip */}
      {browser?.tabs && browser.tabs.length > 0 && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-white/10 bg-[#0d0f14] px-2 py-1.5">
          {browser.tabs.map((t) => (
            <div
              key={t.id}
              className={`group flex max-w-[160px] shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11.5px] ${
                t.active
                  ? 'border-white/20 bg-[#1a1d26] text-white'
                  : 'border-transparent bg-transparent text-zinc-400 hover:bg-white/5'
              }`}
            >
              <button
                type="button"
                onClick={() => runAction({ type: 'switch_tab', tabId: t.id })}
                className="min-w-0 flex-1 truncate text-left"
              >
                {t.agentBound && (
                  <span title={tr('Agent 绑定标签页', 'Tab controlled by the agent')} className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-blue-400" />
                )}
                {t.title || t.url || t.id}
                {typeof t.observationVersion === 'number' && t.observationVersion > 0 && (
                  <span className="ml-1 font-mono text-[10px] text-zinc-500">v{t.observationVersion}</span>
                )}
              </button>
              {browser.tabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => runAction({ type: 'close_tab', tabId: t.id })}
                  aria-label={`Close tab ${t.id}`}
                  className="text-zinc-500 hover:text-zinc-200"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() => runAction({ type: 'new_tab' })}
            aria-label="New browser tab"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Address Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (urlInput.trim()) runAction({ type: 'navigate', url: urlInput.trim() });
        }}
        className="flex shrink-0 items-center gap-1.5 border-b border-white/10 px-2.5 py-2"
      >
        <button
          type="button"
          disabled={!sessionId || busy}
          onClick={() => runAction({ type: 'back' })}
          aria-label="Back"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-40"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          disabled={!sessionId || busy}
          onClick={() => runAction({ type: 'reload' })}
          aria-label="Reload page"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-40"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
        </button>
        <input
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder={tr('输入网址，如 https://example.com', 'Enter a URL, e.g. https://example.com')}
          aria-label="Browser URL"
          className="h-8 min-w-0 flex-1 rounded-lg border border-white/15 bg-[#12141b] px-2.5 font-mono text-[12.5px] text-zinc-100 placeholder-zinc-500 outline-none focus:border-blue-400/50"
        />
        <button
          type="button"
          disabled={!sessionId || busy}
          onClick={handleSnapshot}
          title={tr('读取页面结构', 'Read page structure')}
          aria-label="Read page structure"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 text-zinc-300 hover:bg-white/10 disabled:opacity-40"
        >
          <Eye className="h-3.5 w-3.5" />
        </button>
      </form>

      {/* Pending JS Dialog (alert / confirm / prompt) */}
      {browser?.pendingDialog && (
        <div className="shrink-0 space-y-2 border-b border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-100">
          <div className="font-medium">
            {tr('页面弹窗', 'Page dialog')} ({browser.pendingDialog.type}): {browser.pendingDialog.message}
          </div>
          <div className="flex items-center gap-1.5">
            {browser.pendingDialog.type === 'prompt' && (
              <input
                type="text"
                value={dialogInput}
                onChange={(e) => setDialogInput(e.target.value)}
                placeholder={tr('输入弹窗回复…', 'Enter a dialog reply…')}
                className="h-7 flex-1 rounded border border-amber-400/30 bg-black/50 px-2 text-[12px] text-white outline-none"
              />
            )}
            <button
              type="button"
              onClick={() => runAction({ type: 'dialog', accept: true, promptText: dialogInput })}
              className="rounded-lg bg-amber-500/30 px-2.5 py-1 text-amber-100 hover:bg-amber-500/40"
            >
              {tr('确定', 'OK')}
            </button>
            <button
              type="button"
              onClick={() => runAction({ type: 'dialog', accept: false })}
              className="rounded-lg border border-amber-400/30 px-2.5 py-1 text-amber-200 hover:bg-amber-500/20"
            >
              {tr('取消', 'Cancel')}
            </button>
          </div>
        </div>
      )}

      {errMsg && (
        <div className="shrink-0 border-b border-red-400/30 bg-red-500/10 px-3 py-1.5 text-[12px] text-red-200">
          {errMsg}
        </div>
      )}

      {/* Viewport Preview / Interactive Takeover Surface */}
      <div className="relative shrink-0 border-b border-white/10 bg-black">
        {takeoverActive && (
          <div className="flex items-center justify-between bg-amber-500/20 px-3 py-1 text-[11.5px] text-amber-200">
            <span>{tr('手动接管中 — 直接点击下方画面操作（Agent 已暂停）', 'Manual control — click directly on the view below (the agent is paused)')}</span>
          </div>
        )}
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0e1015]">
          {previewSrc ? (
            <img
              ref={imgRef}
              src={previewSrc}
              alt="Built-in browser viewport"
              onClick={handleViewportClick}
              onWheel={handleViewportWheel}
              className={`h-full w-full object-contain select-none ${
                takeoverActive ? 'cursor-crosshair' : 'cursor-default'
              }`}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-[12.5px] text-zinc-500">
              <Globe className="h-7 w-7 opacity-40" />
              <span>{tr('输入网址或在聊天中让 Agent 打开网页', 'Enter a URL, or ask the agent in chat to open a page')}</span>
            </div>
          )}
        </div>

        {/* Takeover Keyboard / Mobile Input Bar */}
        {takeoverActive && (
          <div className="flex items-center gap-1.5 border-t border-white/10 bg-[#101218] px-2.5 py-2">
            <input
              type="text"
              value={typeInput}
              onChange={(e) => setTypeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSendText();
                }
              }}
              placeholder={tr('向焦点输入框发送文字（适配手机键盘）…', 'Type into the focused field (works with the on-screen keyboard)…')}
              className="h-8 min-w-0 flex-1 rounded-lg border border-white/15 bg-black/60 px-2.5 text-[12.5px] text-white outline-none focus:border-amber-400/50"
            />
            <button
              type="button"
              onClick={handleSendText}
              aria-label="Send text to page"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-500/25 text-amber-100 hover:bg-amber-500/35"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => sessionId && api.browser.interact(sessionId, { type: 'key', key: 'Enter' })}
              className="h-8 shrink-0 rounded-lg border border-white/15 px-2 text-[11.5px] text-zinc-300 hover:bg-white/10"
            >
              Enter
            </button>
            <button
              type="button"
              onClick={() => sessionId && api.browser.interact(sessionId, { type: 'key', key: 'Backspace' })}
              className="h-8 shrink-0 rounded-lg border border-white/15 px-2 text-[11.5px] text-zinc-300 hover:bg-white/10"
            >
              ⌫
            </button>
          </div>
        )}
      </div>

      {/* Lower Inspector: Timeline & Verification vs DOM Structure */}
      <div className="flex shrink-0 items-center gap-1 border-b border-white/10 px-2.5 py-1.5 text-[12px]">
        <button
          type="button"
          onClick={() => setSubTab('timeline')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 ${
            subTab === 'timeline' ? 'bg-white/15 text-white' : 'text-zinc-400 hover:bg-white/5'
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>{tr('操作与验证', 'Actions & verification')}</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('dom')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 ${
            subTab === 'dom' ? 'bg-white/15 text-white' : 'text-zinc-400 hover:bg-white/5'
          }`}
        >
          <ListTree className="h-3.5 w-3.5" />
          <span>{tr('页面结构', 'Page structure')} ({browser?.snapshot?.elements?.length || 0})</span>
        </button>
      </div>

      <div className="safe-bottom flex-1 overflow-y-auto px-3 py-2.5 text-[12px]">
        {subTab === 'timeline' ? (
          <div className="space-y-3">
            {/* Independent Verify Bar */}
            <div className="flex items-center gap-1.5">
              <select
                value={verifyType}
                onChange={(e) => setVerifyType(e.target.value as 'url' | 'text')}
                aria-label="Verification type"
                className="h-8 rounded-lg border border-white/15 bg-[#12141b] px-2 text-[12px] text-zinc-200 outline-none"
              >
                <option value="text">{tr('验证文字', 'Verify text')}</option>
                <option value="url">{tr('验证 URL', 'Verify URL')}</option>
              </select>
              <input
                type="text"
                value={verifyExpected}
                onChange={(e) => setVerifyExpected(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleVerify();
                  }
                }}
                placeholder={tr('输入预期内容…', 'Enter the expected content…')}
                className="h-8 min-w-0 flex-1 rounded-lg border border-white/15 bg-[#12141b] px-2.5 text-[12px] text-zinc-100 outline-none"
              />
              <button
                type="button"
                disabled={!sessionId || !verifyExpected.trim() || busy}
                onClick={handleVerify}
                className="h-8 shrink-0 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 text-[12px] text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
              >
                {tr('验证', 'Verify')}
              </button>
            </div>

            {/* Step checkpoints (separated: action dispatched / page condition / business verified) */}
            {browser?.steps && browser.steps.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] uppercase tracking-wider text-zinc-500">{tr('任务步骤与检查点', 'Task steps & checkpoints')}</div>
                {[...browser.steps].reverse().slice(0, 12).map((s) => (
                  <div
                    key={s.id}
                    className="space-y-1 rounded-lg border border-white/10 bg-[#101218] p-2 text-[11.5px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-zinc-200">
                        {s.summary}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                          s.phase === 'verified'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : s.phase === 'needs_verification'
                              ? 'bg-amber-500/20 text-amber-200'
                              : s.phase === 'failed'
                                ? 'bg-red-500/20 text-red-300'
                                : 'bg-white/10 text-zinc-300'
                        }`}
                      >
                        {s.phase === 'verified'
                          ? tr('已验证', 'Verified')
                          : s.phase === 'needs_verification'
                            ? tr('结果待核实', 'Needs verification')
                            : s.phase === 'waiting_page'
                              ? tr('等待页面', 'Waiting for page')
                              : s.phase === 'failed'
                                ? tr('失败', 'Failed')
                                : tr('已执行', 'Executed')}
                      </span>
                    </div>
                    <div className="font-mono text-[10.5px] text-zinc-500">
                      {s.tabId} · obs v{s.observationVersion}
                      {s.needsVerificationReason ? ` · ${s.needsVerificationReason}` : ''}
                    </div>
                    {s.pageCondition && (
                      <div className="text-[11px] text-blue-200/85">
                        {tr('页面条件：', 'Page condition: ')}{s.pageCondition.expected} → {s.pageCondition.observed}
                      </div>
                    )}
                    {s.businessVerified && (
                      <div className="break-words font-mono text-[11px] text-emerald-200/90 [overflow-wrap:anywhere]">
                        {tr('业务证据', 'Business evidence')}{s.businessVerified.recordId ? ` [${s.businessVerified.recordId}]` : ''}: {s.businessVerified.observed}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Verifications with observed evidence */}
            {browser?.verifications && browser.verifications.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] uppercase tracking-wider text-zinc-500">{tr('独立验证结果', 'Independent verification')}</div>
                {[...browser.verifications].reverse().map((v) => (
                  <div
                    key={v.id}
                    className={`rounded-lg border p-2 ${
                      v.passed
                        ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-100'
                        : 'border-red-400/30 bg-red-500/10 text-red-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-medium">
                      <span className="inline-flex items-center gap-1">
                        {v.passed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                        {v.passed ? tr('通过', 'Pass') : tr('失败', 'Fail')} ({v.type})
                      </span>
                      <span className="font-mono text-[10.5px] opacity-75">{tr('预期: ', 'Expected: ')}{v.expected}</span>
                    </div>
                    <div className="mt-1 break-words font-mono text-[11px] opacity-85 [overflow-wrap:anywhere]">
                      {tr('证据: ', 'Evidence: ')}{v.observed}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Recent Actions */}
            {browser?.actions && browser.actions.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-zinc-500">{tr('最近步骤', 'Recent steps')}</div>
                {[...browser.actions].reverse().map((a) => (
                  <div
                    key={a.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-white/10 bg-[#101218] px-2.5 py-1.5"
                  >
                    <span className="min-w-0 flex-1 break-words text-zinc-200 [overflow-wrap:anywhere]">
                      {a.summary}
                      {a.error && <span className="block text-red-300">{a.error}</span>}
                    </span>
                    <span
                      className={`shrink-0 text-[10.5px] ${
                        a.status === 'ok' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {a.status === 'ok' ? 'OK' : 'ERR'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            {browser?.snapshot?.elements?.length ? (
              browser.snapshot.elements.map((el) => (
                <div
                  key={el.ref}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#101218] px-2.5 py-1.5 font-mono text-[11.5px]"
                >
                  <span className="shrink-0 rounded bg-blue-500/20 px-1.5 py-0.5 text-blue-300">
                    {el.ref}
                  </span>
                  <span className="shrink-0 text-zinc-400">{el.role}</span>
                  <span className="min-w-0 flex-1 truncate text-zinc-200">
                    {el.name || el.placeholder || el.href || el.tag}
                  </span>
                  {el.value && (
                    <span className="max-w-[90px] truncate text-emerald-300">={el.value}</span>
                  )}
                </div>
              ))
            ) : (
              <div className="py-6 text-center text-zinc-500">{tr('点击地址栏右侧眼睛图标读取当前页面结构', 'Tap the eye icon by the address bar to read the page structure')}</div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Side Panel (>= 1280px) */}
      {open && (
        <aside className="hidden h-full w-[460px] shrink-0 border-l border-white/10 xl:block">
          {panelBody}
        </aside>
      )}

      {/* Mobile & Tablet Fullscreen Panel (< 1280px) */}
      <div
        className={`fixed inset-0 z-45 xl:hidden ${
          open ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        aria-hidden={!open}
        inert={!open ? true : undefined}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Built-in browser"
          className={`drawer-panel fixed inset-0 z-50 bg-[#08090c] ${
            open ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0'
          }`}
        >
          {panelBody}
        </div>
      </div>
    </>
  );
}
