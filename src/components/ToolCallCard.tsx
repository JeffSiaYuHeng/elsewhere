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
  const dur =
    typeof block.durationMs === 'number'
      ? `${(block.durationMs / 1000).toFixed(block.durationMs < 1000 ? 2 : 1)}s`
      : block.status === 'running'
        ? 'running…'
        : '';

  return (
    <div className="w-full overflow-hidden rounded-xl border border-white/10 bg-[#0e0f12]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-zinc-300 transition active:bg-white/5"
      >
        {block.status === 'running' ? (
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-400" />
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
        {dur && <span className="shrink-0 text-[11.5px] text-zinc-500">{dur}</span>}
        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform ${open ? 'rotate-90' : ''}`}
        />
      </button>
      {open && (
        <div className="max-h-72 overflow-auto border-t border-white/10 bg-[#090a0d] p-3 font-mono text-[12px] leading-relaxed text-zinc-300">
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
      )}
    </div>
  );
}
