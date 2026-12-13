import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { ThinkingBlockData } from '../types';

export function ThinkingBlock({
  block,
  streaming,
  defaultOpen = false,
}: {
  block: ThinkingBlockData;
  streaming?: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const active = Boolean(streaming && !block.done);
  const label =
    block.done && typeof block.durationMs === 'number'
      ? `Thought for ${(block.durationMs / 1000).toFixed(1)}s`
      : active
        ? 'Thinking…'
        : 'Thought process';

  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 self-start py-0.5 text-[13.5px] text-zinc-400 transition hover:text-zinc-200"
      >
        {active && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />}
        <span>{label}</span>
        <ChevronRight
          className={`h-3.5 w-3.5 text-zinc-500 transition-transform ${open ? 'rotate-90' : ''}`}
        />
      </button>
      {open && (
        <div className="ml-1 max-h-72 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-white/15 pl-3 text-[13px] leading-relaxed text-zinc-400">
          {block.text}
        </div>
      )}
    </div>
  );
}
