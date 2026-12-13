import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Globe,
  Hand,
  Loader2,
  XCircle,
} from 'lucide-react';
import type { BrowserExecutionStatus, BrowserState } from '../types';
import { tr } from '../i18n';

function formatHost(url: string): string {
  if (!url || url === 'about:blank') return tr('空白页', 'Blank page');
  try {
    const u = new URL(url);
    return u.host + (u.pathname !== '/' ? u.pathname.slice(0, 28) : '');
  } catch {
    return url.slice(0, 36);
  }
}

function getStatusBadge(status: BrowserExecutionStatus | undefined, takeoverActive: boolean) {
  if (takeoverActive || status === 'user_control') {
    return {
      label: tr('你正在控制', 'You have control'),
      cls: 'border-amber-400/45 bg-amber-500/20 text-amber-200',
      icon: <Hand className="h-3 w-3 shrink-0" />,
    };
  }
  if (status === 'operating') {
    return {
      label: tr('正在操作', 'Operating'),
      cls: 'border-blue-400/35 bg-blue-500/15 text-blue-200',
      icon: <Loader2 className="h-3 w-3 shrink-0 animate-spin" />,
    };
  }
  if (status === 'waiting_page') {
    return {
      label: tr('等待页面', 'Waiting for page'),
      cls: 'border-blue-400/30 bg-blue-500/10 text-blue-200',
      icon: <Loader2 className="h-3 w-3 shrink-0 animate-spin" />,
    };
  }
  if (status === 'needs_verification') {
    return {
      label: tr('结果待核实', 'Awaiting verification'),
      cls: 'border-amber-400/40 bg-amber-500/15 text-amber-200',
      icon: <AlertTriangle className="h-3 w-3 shrink-0" />,
    };
  }
  if (status === 'verified') {
    return {
      label: tr('验证完成', 'Verified'),
      cls: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200',
      icon: <CheckCircle2 className="h-3 w-3 shrink-0" />,
    };
  }
  return null;
}

export function BrowserStatusBar({
  browser,
  onOpenPanel,
  onToggleTakeover,
}: {
  browser: BrowserState;
  onOpenPanel: () => void;
  onToggleTakeover: () => void;
}) {
  const [evidenceOpen, setEvidenceOpen] = useState(false);

  if (!browser.active) return null;

  const lv = browser.lastVerification;
  const la = browser.lastAction;
  const cp = browser.lastCheckpoint;
  const latestStep = browser.steps?.[browser.steps.length - 1] || null;
  const badge = getStatusBadge(browser.status, browser.takeover.active);
  const hasEvidence = Boolean(lv || cp || latestStep);

  return (
    <div className="shrink-0 border-b border-white/10 bg-[#0b0d12] px-3 py-2 sm:px-4">
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-1.5 text-[12px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {badge && (
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}
            >
              {badge.icon}
              <span>{badge.label}</span>
            </span>
          )}

          <button
            type="button"
            onClick={onOpenPanel}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-left transition hover:bg-white/5"
          >
            <Globe className="h-3.5 w-3.5 shrink-0 text-blue-400" />
            <span className="truncate font-medium text-zinc-200">{formatHost(browser.url)}</span>
            {browser.tabs.length > 1 && (
              <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10.5px] text-zinc-300">
                {browser.tabs.length} {tr('标签页', 'tabs')}
              </span>
            )}
            {la && <span className="hidden truncate text-zinc-400 sm:inline">· {la.summary}</span>}
          </button>

          {hasEvidence && (
            <button
              type="button"
              onClick={() => setEvidenceOpen((o) => !o)}
              aria-expanded={evidenceOpen}
              className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
            >
              {evidenceOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              <span>{tr('证据', 'Evidence')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTakeover}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition ${
              browser.takeover.active
                ? 'border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                : 'border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10'
            }`}
          >
            <Hand className="h-3 w-3" />
            <span>{browser.takeover.active ? tr('交还给 Agent', 'Hand back to agent') : tr('接管', 'Take over')}</span>
          </button>
        </div>

        {/* Expandable 3-layer evidence details right inside chat */}
        {evidenceOpen && hasEvidence && (
          <div className="space-y-1.5 rounded-xl border border-white/10 bg-[#10131a] p-2.5 text-[11.5px] text-zinc-300">
            {latestStep?.actionDispatched && (
              <div className="flex items-start gap-2">
                <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-300">
                  {tr('动作已执行', 'Action sent')}
                </span>
                <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                  {latestStep.actionDispatched.summary} ({latestStep.tabId} · v{latestStep.observationVersion})
                </span>
              </div>
            )}
            {latestStep?.pageCondition && (
              <div className="flex items-start gap-2">
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                    latestStep.pageCondition.met
                      ? 'bg-blue-500/20 text-blue-200'
                      : 'bg-amber-500/20 text-amber-200'
                  }`}
                >
                  {tr('页面条件', 'Page condition')}
                </span>
                <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                  {tr('预期 ', 'Expected ')}{latestStep.pageCondition.expected} → {tr('观察 ', 'Observed ')}{latestStep.pageCondition.observed}
                </span>
              </div>
            )}
            {lv && (
              <div className="flex items-start gap-2">
                <span
                  className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] ${
                    lv.passed
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : 'bg-red-500/20 text-red-200'
                  }`}
                >
                  {lv.passed ? <CheckCircle2 className="h-2.5 w-2.5" /> : <XCircle className="h-2.5 w-2.5" />}
                  {lv.passed ? tr('业务已验证', 'Business verified') : tr('验证未通过', 'Verification failed')}
                </span>
                <div className="min-w-0 flex-1 break-words font-mono text-[11px] text-zinc-200 [overflow-wrap:anywhere]">
                  {lv.recordId && <span className="mr-1.5 text-emerald-300">[{lv.recordId}]</span>}
                  {lv.observed}
                  <div className="mt-0.5 text-[10.5px] text-zinc-500">{lv.url}</div>
                </div>
              </div>
            )}
            {cp && !lv && (
              <div className="font-mono text-[11px] text-zinc-400">
                {tr('检查点：', 'Checkpoint: ')}{cp.recordId ? `[${cp.recordId}] ` : ''}{cp.evidence}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
