import { useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Copy, RotateCcw } from 'lucide-react';
import { copyToClipboard } from '../api';
import { tr } from '../i18n';

export function ErrorCard({
  error,
  errorTitle,
  errorCode,
  detail,
  onRetry,
}: {
  error: string;
  errorTitle?: string | null;
  errorCode?: string | null;
  detail?: string | null;
  onRetry?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    const full = `${errorTitle ? `${errorTitle}: ` : ''}${error}${detail ? `\n\n${detail}` : ''}`;
    if (await copyToClipboard(full)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <div className="my-1.5 w-full overflow-hidden rounded-xl border border-red-400/35 bg-red-500/10 text-[13.5px] text-red-200">
      <div className="flex items-start gap-2.5 px-3 py-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-red-200">{errorTitle || tr('执行失败', 'Run failed')}</span>
            {errorCode && (
              <span className="rounded bg-red-500/20 px-1.5 py-0.5 font-mono text-[10.5px] text-red-300">
                {errorCode}
              </span>
            )}
          </div>
          <div className="mt-0.5 break-words text-[13px] leading-relaxed text-red-200/90 [overflow-wrap:anywhere]">
            {error}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-red-400/20 px-3 py-1.5 text-[12px]">
        {detail && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-red-200/80 hover:bg-red-400/15"
          >
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            {open ? tr('收起诊断', 'Hide diagnostics') : tr('查看诊断', 'View diagnostics')}
          </button>
        )}
        <button
          type="button"
          onClick={onCopy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-red-200/80 hover:bg-red-400/15"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? tr('已复制', 'Copied') : tr('复制错误', 'Copy error')}
        </button>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="ml-auto inline-flex items-center gap-1 rounded-md border border-red-400/35 bg-red-400/15 px-2.5 py-1 text-red-100 hover:bg-red-400/25"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {tr('重试', 'Retry')}
          </button>
        )}
      </div>

      {open && detail && (
        <pre className="max-h-56 overflow-auto border-t border-red-400/20 bg-black/50 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-red-200/85">
          {detail}
        </pre>
      )}
    </div>
  );
}
