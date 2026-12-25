import type React from 'react';

export function cap(s: string) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

export function SheetShell({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div className="fixed inset-0 bg-black/70 backdrop-blur-[2px]" onClick={onClose} />
      <div className="safe-sheet-bottom relative z-10 flex max-h-[88dvh] w-full max-w-[560px] flex-col gap-3.5 overflow-y-auto rounded-t-[22px] border-t border-white/15 bg-[#121318] px-4 pt-3.5 shadow-2xl">
        <div className="mx-auto h-1 w-9 rounded-full bg-white/20" />
        <h3 className="m-0 text-[15px] font-semibold text-white">{title}</h3>
        {children}
      </div>
    </div>
  );
}


export function ToggleRow({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string;
  desc: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
      <div className="min-w-0 pr-3">
        <div className="text-[14px] text-zinc-100">{title}</div>
        <div className="mt-0.5 text-[12px] leading-snug text-zinc-500">{desc}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
          checked ? 'bg-emerald-500' : 'bg-white/15'
        }`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
            checked ? 'left-[22px]' : 'left-0.5'
          }`}
        />
      </button>
    </div>
  );
}

