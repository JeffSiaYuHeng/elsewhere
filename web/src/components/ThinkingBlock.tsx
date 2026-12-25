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
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="taste-row inline-flex items-center gap-2 self-start rounded-[8px] px-2 py-1 text-[13px] text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
      >
        {active && <span className="active-beacon h-1.5 w-1.5 rounded-full bg-amber-400" />}
        <span className="tabular-nums">{label}</span>
        <ChevronRight
          className={`h-3.5 w-3.5 text-zinc-500 transition-transform duration-200 ease-out ${
            open ? 'rotate-90 text-zinc-300' : ''
          }`}
        />
      </button>
      <div className="smooth-collapse" data-open={open ? 'true' : 'false'}>
        <div className="smooth-collapse-inner">
          <div className="ml-2 mt-1.5 max-h-72 overflow-y-auto whitespace-pre-wrap break-words border-l border-white/15 pl-3 text-[13px] leading-relaxed text-zinc-400">
            {block.text}
          </div>
        </div>
      </div>
    </div>
  );
}
