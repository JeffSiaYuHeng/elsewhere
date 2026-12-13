import { useEffect, useState } from 'react';
import { Check, Clock, ShieldAlert, X } from 'lucide-react';
import type { ApprovalDecision, ApprovalRequest } from '../types';
import { tr } from '../i18n';

function remaining(expiresAt: number): number {
  return Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
}

export function ApprovalCard({
  approval,
  busy,
  onDecide,
}: {
  approval: ApprovalRequest;
  busy?: boolean;
  onDecide: (decision: ApprovalDecision) => void;
}) {
  const [left, setLeft] = useState(() => remaining(approval.expiresAt));

  useEffect(() => {
    setLeft(remaining(approval.expiresAt));
    const timer = window.setInterval(() => setLeft(remaining(approval.expiresAt)), 1000);
    return () => window.clearInterval(timer);
  }, [approval.expiresAt]);

  const locations = (approval.locations || [])
    .map((loc) => (typeof loc === 'string' ? loc : loc.path))
    .filter(Boolean)
    .slice(0, 3);

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="mx-3 mb-1.5 overflow-hidden rounded-xl border border-amber-400/30 bg-amber-400/[0.07]"
    >
      <div className="flex items-start gap-2 px-3 pt-2.5">
        <ShieldAlert className="mt-0.5 h-[18px] w-[18px] shrink-0 text-amber-300" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-amber-50">
              {tr('需要你批准工具调用', 'Tool call needs your approval')}
            </span>
            <span className="shrink-0 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[10.5px] uppercase tracking-wide text-amber-200">
              {approval.kind || 'tool'}
            </span>
          </div>
          <div className="mt-0.5 truncate font-mono text-[12.5px] text-amber-100/90">
            {approval.title || tr('工具请求', 'Tool request')}
          </div>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1 pt-0.5 text-[11px] tabular-nums ${
            left <= 20 ? 'text-red-300' : 'text-amber-300/80'
          }`}
        >
          <Clock className="h-3 w-3" />
          {left}s
        </span>
      </div>

      {approval.preview && (
        <pre className="mx-3 mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-white/10 bg-black/40 px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-zinc-300 [overflow-wrap:anywhere]">
          {approval.preview}
        </pre>
      )}

      {locations.length > 0 && (
        <div className="mx-3 mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[11px] text-zinc-500">
          {locations.map((path, i) => (
            <span key={`${path}-${i}`} className="truncate">
              {path}
            </span>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2 px-3 pb-2.5 pt-2.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecide('approve')}
          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500/90 px-3 text-[13px] font-medium text-emerald-950 transition hover:bg-emerald-400 active:scale-[0.98] disabled:opacity-50"
        >
          <Check className="h-4 w-4" />
          {tr('批准', 'Approve')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecide('reject')}
          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-red-400/40 bg-red-400/10 px-3 text-[13px] font-medium text-red-200 transition hover:bg-red-400/20 active:scale-[0.98] disabled:opacity-50"
        >
          <X className="h-4 w-4" />
          {tr('拒绝', 'Deny')}
        </button>
      </div>
    </div>
  );
}
