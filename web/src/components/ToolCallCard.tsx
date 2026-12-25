import { useState } from 'react';
import { Check, ChevronRight, X } from 'lucide-react';
import type { ToolBlockData } from '../types';
import { shortPath } from '../api';

function summarize(block: ToolBlockData, homeDir?: string): string {
  const a = block.args || {};
  if (typeof a.command === 'string') return a.command;
  if (typeof a.path === 'string') return shortPath(a.path, homeDir);
  if (typeof a.file_path === 'string') return shortPath(a.file_path, homeDir);
  const keys = Object.keys(a);
  return keys.length ? JSON.stringify(a) : '';
}

export function ToolCallCard({
  block,
  homeDir,
  defaultOpen = false,
}: {
  block: ToolBlockData;
  homeDir?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const running = block.status === 'running';
  const dur =
    typeof block.durationMs === 'number'
      ? `${(block.durationMs / 1000).toFixed(block.durationMs < 1000 ? 2 : 1)}s`
      : running
        ? 'running…'
        : '';

  return (
    <div
      className={`taste-row w-full overflow-hidden rounded-[10px] border bg-[#0c0c0c] ${
        running
          ? 'border-amber-400/25'
          : block.isError
            ? 'border-red-500/25'
            : 'border-white/[0.09] hover:border-white/[0.15]'
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] text-zinc-300 transition-colors duration-150 hover:bg-white/[0.03] active:bg-white/[0.06]"
      >
        {running ? (
          <span className="active-beacon h-2 w-2 shrink-0 rounded-full bg-amber-400" />
        ) : block.isError ? (
          <X className="h-3.5 w-3.5 shrink-0 text-red-400" />
        ) : (
          <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        )}
        <span className="shrink-0 font-mono text-[12px] font-medium text-[#93c5fd]">
          {block.name}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-zinc-400">
          {summarize(block, homeDir)}
        </span>
        {dur && (
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500">{dur}</span>
        )}
        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform duration-200 ease-out ${
            open ? 'rotate-90 text-zinc-300' : ''
          }`}
        />
      </button>
      <div className="smooth-collapse" data-open={open ? 'true' : 'false'}>
        <div className="smooth-collapse-inner">
          <div className="max-h-72 overflow-auto border-t border-white/[0.08] bg-[#070708] p-3 font-mono text-[12px] leading-relaxed text-zinc-300">
            <div className="mb-1 text-[10.5px] uppercase tracking-wider text-zinc-500">Args</div>
            <pre className="m-0 mb-2.5 whitespace-pre-wrap break-words last:mb-0">
              {JSON.stringify(block.args || {}, null, 2)}
            </pre>
            {block.output && (
              <>
                <div className="mb-1 text-[10.5px] uppercase tracking-wider text-zinc-500">
                  Output
                </div>
                <pre className="m-0 whitespace-pre-wrap break-words">{block.output}</pre>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
