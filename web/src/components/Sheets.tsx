import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  Check,
  Clock,
  Folder,
  GitBranch as GitBranchIcon,
  Hand,
  Info,
  ListOrdered,
  Mic,
  Play,
  Settings as SettingsIcon,
  ShieldAlert,
  ShieldCheck,
  Timer,
  Trash2,
  User,
  Wrench,
} from 'lucide-react';
import type {
  AdapterInfo,
  AppSettings,
  PermissionMode,
  PublicHook,
  ScheduleEntry,
  TimelineEntry,
  WorktreeInfo,
} from '../types';
import { api, copyToClipboard, shortPath } from '../api';
import { tr } from '../i18n';

function cap(s: string) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

function SheetShell({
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

export function ModelSheet({
  open,
  onClose,
  adapters,
  activeCli,
  activeModel,
  activeThinking,
  onSelectCli,
  onSelectModel,
  onSelectThinking,
}: {
  open: boolean;
  onClose: () => void;
  adapters: AdapterInfo[];
  activeCli: string;
  activeModel: string;
  activeThinking: string;
  onSelectCli: (cli: string) => void;
  onSelectModel: (model: string) => void;
  onSelectThinking: (thinking: string) => void;
}) {
  const adapter = adapters.find((a) => a.id === activeCli) || adapters[0];
  const thinkOpts = adapter?.capabilities?.thinking || [];

  return (
    <SheetShell open={open} onClose={onClose} title="Agent & Model">
      <div>
        <div className="mb-1.5 text-[11.5px] uppercase tracking-wider text-zinc-500">CLI Agent</div>
        <div className="flex flex-wrap gap-1.5">
          {adapters.map((a) => (
            <button
              key={a.id}
              type="button"
              disabled={!a.available}
              onClick={() => onSelectCli(a.id)}
              className={`min-w-[80px] flex-1 rounded-xl border px-3 py-2 text-[13px] transition ${
                activeCli === a.id
                  ? 'border-[#eceef2] bg-[#eceef2] font-semibold text-black'
                  : 'border-white/10 bg-[#16181d] text-zinc-300 active:bg-white/10'
              } ${!a.available ? 'cursor-not-allowed opacity-40' : ''}`}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>

      {thinkOpts.length > 0 && (
        <div>
          <div className="mb-1.5 text-[11.5px] uppercase tracking-wider text-zinc-500">
            Thinking Effort
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {thinkOpts.map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => onSelectThinking(lvl)}
                className={`rounded-xl border py-2 text-[13px] transition ${
                  activeThinking === lvl
                    ? 'border-[#eceef2] bg-[#eceef2] font-semibold text-black'
                    : 'border-white/10 bg-[#16181d] text-zinc-300 active:bg-white/10'
                }`}
              >
                {cap(lvl)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="mb-1.5 text-[11.5px] uppercase tracking-wider text-zinc-500">
          {adapter?.label || activeCli} Models
        </div>
        <div className="flex max-h-[40vh] flex-col gap-1.5 overflow-y-auto">
          {(adapter?.models || []).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                onSelectModel(m.id);
                onClose();
              }}
              className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left text-[14px] transition ${
                activeModel === m.id
                  ? 'border-white/40 bg-[#20232d] text-white'
                  : 'border-white/10 bg-[#16181d] text-zinc-200 active:bg-white/10'
              }`}
            >
              <span className="font-medium">{m.id}</span>
              <span className="truncate text-[12px] text-zinc-400">{m.name}</span>
            </button>
          ))}
        </div>
      </div>
    </SheetShell>
  );
}

export function PermissionSheet({
  open,
  onClose,
  value,
  onChange,
  supportsRemoteApproval = false,
}: {
  open: boolean;
  onClose: () => void;
  value: PermissionMode;
  onChange: (mode: PermissionMode) => void;
  supportsRemoteApproval?: boolean;
}) {
  const options: {
    id: PermissionMode;
    icon: typeof Hand;
    title: string;
    desc: string;
    accent: string;
  }[] = [
    {
      id: 'ask',
      icon: Hand,
      title: 'Ask every time',
      desc: supportsRemoteApproval
        ? tr('每一次需要确认的工具调用都会以审批卡片发到这里（含手机通知），超时 120 秒自动拒绝。', 'Every tool call that needs confirmation becomes an approval card here (with a phone push), auto-denied after 120 seconds.')
        : tr('只放行只读操作。需要写文件、执行命令或联网时会被拒绝，而不是弹窗确认。', 'Read-only operations only. Writes, commands, and network access are refused instead of prompting for confirmation.'),
      accent: 'text-amber-300',
    },
    {
      id: 'auto',
      icon: ShieldCheck,
      title: 'Auto approve',
      desc: supportsRemoteApproval
        ? tr('只读类工具自动放行；写文件与执行命令仍会发审批卡片。', 'Read-only tools run automatically; writes and commands still ask for approval.')
        : tr('Agent 可自行执行工具，但受各 CLI 自身的自动审批或沙箱策略约束（Copilot assisted review、Codex 工作区沙箱、Claude auto）。', 'The agent runs tools on its own, bounded by each CLI auto-approval or sandbox policy (Copilot assisted review, Codex workspace sandbox, Claude auto).'),
      accent: 'text-blue-300',
    },
    {
      id: 'full',
      icon: ShieldAlert,
      title: 'Full access',
      desc: tr('跳过所有审批与沙箱：任意路径写入、命令执行和网络访问。仅在你信任当前任务时使用。', 'Skips all approvals and sandboxes: writes anywhere, command execution, and network access. Only use when you trust the current task.'),
      accent: 'text-red-300',
    },
  ];

  return (
    <SheetShell open={open} onClose={onClose} title="Permission Mode">
      <div className="flex flex-col gap-1.5">
        {options.map((o) => {
          const Icon = o.icon;
          const active = value === o.id;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => {
                onChange(o.id);
                onClose();
              }}
              className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition ${
                active
                  ? 'border-white/40 bg-[#20232d]'
                  : 'border-white/10 bg-[#16181d] active:bg-white/10'
              }`}
            >
              <Icon className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${o.accent}`} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-[14px] font-medium text-zinc-100">
                  {o.title}
                  {active && <Check className="h-3.5 w-3.5 text-emerald-400" />}
                </span>
                <span className="mt-0.5 block text-[12px] leading-snug text-zinc-500">
                  {o.desc}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="m-0 pb-1 text-[11.5px] leading-relaxed text-zinc-500">
        {supportsRemoteApproval
          ? tr('当前 CLI 通过 ACP 长连接运行，工具请求可以在聊天里远程审批；拒绝或超时不会终止整轮对话。', 'This CLI runs over a long-lived ACP connection, so tool requests can be approved remotely in chat; denying or timing out does not end the turn.')
          : tr('这些 CLI 以非交互模式运行，无法像本地终端那样实时弹窗逐项确认，因此“Ask”会直接拒绝需要确认的操作。权限在启动时作为参数传入，切换后从下一条消息生效。', 'These CLIs run non-interactively and cannot prompt item by item like a local terminal, so “Ask” refuses operations that need confirmation. The mode is passed as a launch flag and applies from the next message.')}
      </p>
    </SheetShell>
  );
}

export function CwdSheet({
  open,
  onClose,
  currentCwd,
  quickDirs,
  onApply,
  showIsolate,
  isolate,
  onToggleIsolate,
}: {
  open: boolean;
  onClose: () => void;
  currentCwd: string;
  quickDirs: string[];
  onApply: (cwd: string) => void;
  showIsolate?: boolean;
  isolate?: boolean;
  onToggleIsolate?: (value: boolean) => void;
}) {
  const [val, setVal] = useState(currentCwd);
  useEffect(() => {
    if (open) setVal(currentCwd);
  }, [open, currentCwd]);

  return (
    <SheetShell open={open} onClose={onClose} title="Working Directory (jsyh)">
      {showIsolate && onToggleIsolate && (
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(isolate)}
          onClick={() => onToggleIsolate(!isolate)}
          className="flex items-start gap-3 rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3 text-left transition active:bg-white/10"
        >
          <span
            className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border ${
              isolate ? 'border-emerald-400/60 bg-emerald-400/20 text-emerald-300' : 'border-white/20 text-transparent'
            }`}
          >
            <Check className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] text-zinc-100">
              {tr('隔离工作树', 'Isolated worktree')}
            </span>
            <span className="mt-0.5 block text-[12px] leading-snug text-zinc-500">
              {tr(
                '在 git worktree 中运行，改动与主工作目录隔离；合并需手动完成。',
                'Run in a git worktree so changes stay isolated; merging stays manual.',
              )}
            </span>
          </span>
          <GitBranchIcon className={`h-4 w-4 shrink-0 ${isolate ? 'text-emerald-300' : 'text-zinc-500'}`} />
        </button>
      )}
      <div className="flex max-h-[38vh] flex-col gap-1.5 overflow-y-auto">
        {quickDirs.map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => {
              onApply(d);
              onClose();
            }}
            className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-left font-mono text-[13px] transition ${
              currentCwd === d
                ? 'border-white/40 bg-[#20232d] text-white'
                : 'border-white/10 bg-[#16181d] text-zinc-300 active:bg-white/10'
            }`}
          >
            <Folder className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
            <span className="truncate">{d}</span>
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              onApply(val);
              onClose();
            }
          }}
          placeholder="/home/jsyh/..."
          className="flex-1 rounded-xl border border-white/15 bg-black px-3 py-2.5 font-mono text-[13px] text-white outline-none focus:border-white/35"
        />
        <button
          type="button"
          onClick={() => {
            onApply(val);
            onClose();
          }}
          className="rounded-xl bg-[#eceef2] px-4 font-semibold text-black transition active:scale-95"
        >
          Set
        </button>
      </div>
    </SheetShell>
  );
}

export function ChatMenuSheet({
  open,
  onClose,
  cwd,
  homeDir,
  onChangeCwd,
  onOpenSettings,
  onOpenTimeline,
  onOpenAutomations,
  onOpenChanges,
  onOpenWorktree,
  worktree,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  cwd: string;
  homeDir?: string;
  onChangeCwd: () => void;
  onOpenSettings: () => void;
  onOpenTimeline: () => void;
  onOpenAutomations: () => void;
  onOpenChanges: () => void;
  onOpenWorktree?: () => void;
  worktree?: WorktreeInfo | null;
  onDelete: () => void;
}) {
  return (
    <SheetShell open={open} onClose={onClose} title="Conversation">
      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenSettings();
          }}
          className="flex items-center justify-between rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3 text-[14px] text-zinc-200 active:bg-white/10"
        >
          <span>{tr('设置', 'Settings')}</span>
          <SettingsIcon className="h-4 w-4 text-zinc-400" />
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenAutomations();
          }}
          className="flex items-center justify-between rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3 text-[14px] text-zinc-200 active:bg-white/10"
        >
          <span>{tr('自动化', 'Automations')}</span>
          <Timer className="h-4 w-4 text-zinc-400" />
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenTimeline();
          }}
          className="flex items-center justify-between rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3 text-[14px] text-zinc-200 active:bg-white/10"
        >
          <span>{tr('时间线', 'Timeline')}</span>
          <Clock className="h-4 w-4 text-zinc-400" />
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenChanges();
          }}
          className="flex items-center justify-between rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3 text-[14px] text-zinc-200 active:bg-white/10"
        >
          <span>{tr('审阅改动', 'Review changes')}</span>
          <GitBranchIcon className="h-4 w-4 text-zinc-400" />
        </button>
        {worktree && onOpenWorktree && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenWorktree();
            }}
            className="flex items-center justify-between rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3 text-[14px] text-zinc-200 active:bg-white/10"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span>{tr('隔离工作树', 'Isolated worktree')}</span>
              <span className="truncate font-mono text-[11px] text-zinc-500">{worktree.branch}</span>
            </span>
            <GitBranchIcon className="h-4 w-4 shrink-0 text-emerald-300" />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            onClose();
            onChangeCwd();
          }}
          className="flex items-center justify-between rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3 text-[14px] text-zinc-200 active:bg-white/10"
        >
          <span>{tr('更改工作目录', 'Change Working Directory')}</span>
          <span className="font-mono text-[12px] text-zinc-400">{shortPath(cwd, homeDir)}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onDelete();
          }}
          className="flex items-center justify-between rounded-xl border border-red-400/20 bg-red-500/10 px-3.5 py-3 text-[14px] text-red-300 active:bg-red-500/20"
        >
          <span>{tr('删除会话', 'Delete Conversation')}</span>
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </SheetShell>
  );
}

export function WorktreeSheet({
  open,
  onClose,
  worktree,
  onDelete,
  busy,
}: {
  open: boolean;
  onClose: () => void;
  worktree: WorktreeInfo | null;
  onDelete: () => void;
  busy?: boolean;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!open) setCopied(null);
  }, [open]);
  if (!open || !worktree) return null;

  const mergeCommand = `git -C ${worktree.repoRoot} merge ${worktree.branch}`;
  const removed = Boolean(worktree.removedAt);
  const copy = (key: string, text: string) => {
    void copyToClipboard(text).then((ok) => {
      if (!ok) return;
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
    });
  };

  const row = (label: string, value: string, mono = true) => (
    <div className="flex items-start gap-3 border-b border-white/[0.06] py-2.5 last:border-0">
      <span className="w-14 shrink-0 text-[11.5px] uppercase tracking-wider text-zinc-500">{label}</span>
      <span className={`min-w-0 flex-1 break-all text-[12.5px] ${mono ? 'font-mono' : ''} text-zinc-200`}>
        {value}
      </span>
    </div>
  );

  return (
    <SheetShell open={open} onClose={onClose} title={tr('隔离工作树', 'Isolated Worktree')}>
      <div className="flex items-center gap-2">
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] ${
            removed ? 'bg-white/[0.06] text-zinc-400' : 'bg-emerald-400/15 text-emerald-300'
          }`}
        >
          {removed ? tr('已移除', 'Removed') : tr('进行中', 'Active')}
        </span>
        <span className="truncate font-mono text-[12px] text-zinc-400">{worktree.branch}</span>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#16181d] px-3.5">
        {row(tr('分支', 'Branch'), worktree.branch)}
        {row(tr('主仓库', 'Repo'), worktree.repoRoot)}
        {row(tr('工作树', 'Worktree'), worktree.path)}
      </div>

      <p className="m-0 text-[12.5px] leading-relaxed text-zinc-400">
        {removed
          ? tr(
              '工作树已移除，会话已回到主仓库。分支仍然保留，提交不会丢失。',
              'The worktree was removed and the session is back on the main repo. The branch is kept, so commits are not lost.',
            )
          : tr(
              '此会话的改动只存在于工作树，主工作目录不受影响。确认改动后先手动合并，再移除工作树；分支会被保留。',
              'Changes in this session live only in the worktree. Merge manually when ready, then remove the worktree; the branch is kept.',
            )}
      </p>

      {!removed && (
        <>
          <button
            type="button"
            onClick={() => copy('merge', mergeCommand)}
            className="flex items-center justify-between gap-3 rounded-xl border border-white/15 bg-[#16181d] px-3.5 py-3 text-left transition active:bg-white/10"
          >
            <span className="min-w-0">
              <span className="block text-[13px] text-zinc-200">{tr('复制合并命令', 'Copy merge command')}</span>
              <span className="mt-0.5 block truncate font-mono text-[11px] text-zinc-500">{mergeCommand}</span>
            </span>
            {copied === 'merge' ? (
              <Check className="h-4 w-4 shrink-0 text-emerald-300" />
            ) : (
              <GitBranchIcon className="h-4 w-4 shrink-0 text-zinc-400" />
            )}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onDelete}
            className="flex items-center justify-between rounded-xl border border-red-400/20 bg-red-500/10 px-3.5 py-3 text-[14px] text-red-300 transition active:bg-red-500/20 disabled:opacity-50"
          >
            <span>
              {busy ? tr('正在移除…', 'Removing…') : tr('移除工作树（保留分支）', 'Remove worktree (keep branch)')}
            </span>
            <Trash2 className="h-4 w-4" />
          </button>
        </>
      )}
    </SheetShell>
  );
}

export function ProviderSwitchSheet({
  open,
  onClose,
  fromLabel,
  toLabel,
  onNewConversation,
  onBranchConversation,
}: {
  open: boolean;
  onClose: () => void;
  fromLabel: string;
  toLabel: string;
  onNewConversation: () => void;
  onBranchConversation: () => void;
}) {
  return (
    <SheetShell open={open} onClose={onClose} title={tr(`切换到 ${toLabel}`, `Switch to ${toLabel}`)}>
      <p className="text-[13.5px] leading-relaxed text-zinc-300">
        {tr('当前会话由 ', 'This session is driven by ')}<span className="font-semibold text-white">{fromLabel}</span>{tr(' 驱动，切换为 ', ', switching to ')}{' '}
        <span className="font-semibold text-white">{toLabel}</span>{tr(' 无法直接延续原上游会话上下文。', ' cannot continue the existing upstream conversation directly.')}
      </p>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => {
            onClose();
            onBranchConversation();
          }}
          className="rounded-xl border border-blue-400/35 bg-blue-500/15 px-3.5 py-3 text-left transition hover:bg-blue-500/25"
        >
          <div className="text-[14px] font-medium text-blue-100">{tr('从当前记录开启新分支', 'Start a new branch from this chat')}</div>
          <div className="mt-0.5 text-[12px] text-blue-200/75">
            {tr('保留现有聊天记录并在下次发送时将上下文带给 ', 'Keep this chat and carry its context to ')}{toLabel}
          </div>
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onNewConversation();
          }}
          className="rounded-xl border border-white/15 bg-[#16181d] px-3.5 py-3 text-left transition hover:bg-white/10"
        >
          <div className="text-[14px] font-medium text-zinc-100">{tr('直接开新会话', 'Start a new session instead')}</div>
          <div className="mt-0.5 text-[12px] text-zinc-400">
            {tr('以 ', 'Start a blank session with ')}{toLabel}
          </div>
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl px-3.5 py-2 text-[13px] text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
        >
          {tr('取消，继续使用 ', 'Cancel and keep using ')}{fromLabel}
        </button>
      </div>
    </SheetShell>
  );
}

export function RewindSheet({
  open,
  onClose,
  messageText,
  canRevertFiles,
  filesDisabledReason,
  providerRewindSupported,
  onConfirm,
  busy,
}: {
  open: boolean;
  onClose: () => void;
  messageText: string;
  canRevertFiles: boolean;
  filesDisabledReason?: string | null;
  providerRewindSupported: boolean;
  onConfirm: (revertFiles: boolean) => void;
  busy: boolean;
}) {
  const [revertFiles, setRevertFiles] = useState(true);

  useEffect(() => {
    if (open) setRevertFiles(canRevertFiles);
  }, [open, canRevertFiles]);

  const preview = messageText.length > 120 ? `${messageText.slice(0, 120)}…` : messageText;

  return (
    <SheetShell open={open} onClose={onClose} title={tr('回滚到此消息', 'Rewind to this message')}>
      <p className="m-0 rounded-xl border border-white/10 bg-[#0e0f12] px-3 py-2.5 text-[13px] whitespace-pre-wrap break-words text-zinc-300 [overflow-wrap:anywhere]">
        {preview || tr('（图片消息）', '(image message)')}
      </p>

      <p className="m-0 text-[12.5px] text-zinc-400">
        {tr('这条消息之后的所有对话都会被删除，Agent 会忘记这部分上下文。', 'All conversation after this message will be deleted, and the agent will forget that context.')}
      </p>

      {!providerRewindSupported && (
        <p className="m-0 rounded-xl border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-[12px] leading-relaxed text-amber-200/90">
          {tr('当前 Agent 无法截断上游会话，回滚后下一轮会开启新的上游会话（此前的对话不会带入）。', 'This agent cannot truncate the upstream session, so the next turn starts a fresh upstream session without the earlier conversation.')}
        </p>
      )}

      <label
        className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 transition ${
          canRevertFiles
            ? 'border-white/12 bg-[#0e0f12]'
            : 'border-white/8 bg-[#0e0f12] opacity-60'
        }`}
      >
        <input
          type="checkbox"
          checked={revertFiles && canRevertFiles}
          disabled={!canRevertFiles}
          onChange={(e) => setRevertFiles(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-blue-500"
        />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[13.5px] text-[#eceef2]">{tr('同时还原文件改动', 'Also restore file changes')}</span>
          <span className="text-[12px] text-zinc-500">
            {canRevertFiles
              ? tr('把工作目录恢复到发送这条消息之前的状态（新增文件会被删除，已修改文件会被还原）。', 'Restore the working directory to its state before this message (new files are deleted, modified files are reverted).')
              : filesDisabledReason || tr('这条消息没有可用的文件快照。', 'No file snapshot is available for this message.')}
          </span>
        </span>
      </label>

      <div className="flex gap-2 pb-1">
        <button
          type="button"
          onClick={onClose}
          className="flex-1 rounded-xl border border-white/15 bg-transparent py-2.5 text-[14px] text-zinc-300 transition hover:bg-white/10"
        >
          {tr('取消', 'Cancel')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onConfirm(revertFiles && canRevertFiles)}
          className="flex-1 rounded-xl bg-red-500 py-2.5 text-[14px] font-medium text-white transition hover:bg-red-400 disabled:opacity-60"
        >
          {busy ? tr('回滚中…', 'Rewinding…') : tr('确认回滚', 'Confirm rewind')}
        </button>
      </div>
    </SheetShell>
  );
}

function ToggleRow({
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


export function ChangesSheet({
  open,
  onClose,
  sessionId,
}: {
  open: boolean;
  onClose: () => void;
  sessionId: string | null;
}) {
  const [data, setData] = useState<{
    isGit: boolean;
    branch: string | null;
    files: {
      path: string;
      status: string;
      untracked: boolean;
      additions: number | null;
      deletions: number | null;
    }[];
    stat: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [diff, setDiff] = useState<{ path: string; text: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    if (!sessionId) return;
    setError(null);
    try {
      setData(await api.changes(sessionId));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    if (!open || !sessionId) return;
    setData(null);
    setActive(null);
    setDiff(null);
    setConfirming(null);
    void load();
  }, [open, sessionId]);

  const openDiff = async (filePath: string) => {
    if (!sessionId) return;
    if (active === filePath) {
      setActive(null);
      return;
    }
    setActive(filePath);
    setDiff(null);
    try {
      const res = await api.fileDiff(sessionId, filePath);
      setDiff({ path: filePath, text: res.diff || '' });
    } catch (err) {
      setDiff({ path: filePath, text: `错误：${(err as Error).message}` });
    }
  };

  const doRevert = async (filePath: string) => {
    if (!sessionId) return;
    setBusy(filePath);
    try {
      await api.revertFile(sessionId, filePath, true);
      setConfirming(null);
      setActive(null);
      setDiff(null);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <SheetShell open={open} onClose={onClose} title={tr('审阅改动', 'Review changes')}>
      {error && (
        <div className="rounded-xl border border-red-400/20 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">
          {error}
        </div>
      )}
      {!error && data === null && (
        <div className="py-8 text-center text-[12.5px] text-zinc-500">{tr('加载中…', 'Loading…')}</div>
      )}
      {data && !data.isGit && (
        <div className="py-8 text-center text-[12.5px] text-zinc-500">
          {tr('当前工作目录不是 Git 仓库，无法审阅改动。', 'This working directory is not a git repository.')}
        </div>
      )}
      {data && data.isGit && data.files.length === 0 && (
        <div className="py-8 text-center text-[12.5px] text-zinc-500">
          {tr('工作区是干净的，没有未提交的改动。', 'The working tree is clean.')}
        </div>
      )}
      {data && data.isGit && data.files.length > 0 && (
        <>
          <div className="flex items-center justify-between text-[12px] text-zinc-500">
            <span className="font-mono">{data.branch || '—'}</span>
            <span>{tr(`${data.files.length} 个文件`, `${data.files.length} file(s)`)}</span>
          </div>
          <div className="max-h-[58vh] overflow-y-auto">
            <div className="flex flex-col gap-1.5">
              {data.files.map((f) => {
                const statusColor =
                  f.status === '??'
                    ? 'text-emerald-300'
                    : f.status.includes('D')
                      ? 'text-red-300'
                      : 'text-amber-300';
                return (
                  <div key={f.path} className="rounded-xl border border-white/10 bg-[#16181d]">
                    <button
                      type="button"
                      onClick={() => void openDiff(f.path)}
                      className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
                    >
                      <span className={`w-6 shrink-0 font-mono text-[11px] ${statusColor}`}>{f.status}</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-zinc-200">{f.path}</span>
                      {f.untracked ? (
                        <span className="shrink-0 text-[11px] text-emerald-300">{tr('新文件', 'new')}</span>
                      ) : (
                        <span className="shrink-0 font-mono text-[11px] text-zinc-500">
                          <span className="text-emerald-300">+{f.additions ?? 0}</span>{' '}
                          <span className="text-red-300">-{f.deletions ?? 0}</span>
                        </span>
                      )}
                      <span className="shrink-0 text-[11px] text-zinc-500">{active === f.path ? '▾' : '▸'}</span>
                    </button>
                    {active === f.path && (
                      <div className="border-t border-white/10 px-3 py-2">
                        {diff?.path === f.path ? (
                          <pre className="m-0 max-h-[34vh] overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-zinc-300">
                            {diff.text || tr('（空 diff）', '(empty diff)')}
                          </pre>
                        ) : (
                          <div className="text-[11.5px] text-zinc-500">{tr('读取 diff…', 'Loading diff…')}</div>
                        )}
                        <div className="mt-2 flex items-center justify-end gap-2">
                          {f.untracked ? (
                            <span className="text-[11px] text-zinc-500">
                              {tr('未跟踪的新文件不支持回退', 'Untracked files cannot be reverted')}
                            </span>
                          ) : confirming === f.path ? (
                            <>
                              <span className="text-[11.5px] text-amber-300">
                                {tr('确认要丢弃这个文件的改动？', 'Discard changes in this file?')}
                              </span>
                              <button
                                type="button"
                                onClick={() => setConfirming(null)}
                                className="rounded-lg border border-white/15 px-2 py-1 text-[11.5px] text-zinc-300"
                              >
                                {tr('取消', 'Cancel')}
                              </button>
                              <button
                                type="button"
                                disabled={busy === f.path}
                                onClick={() => void doRevert(f.path)}
                                className="rounded-lg bg-red-500 px-2 py-1 text-[11.5px] font-medium text-white disabled:opacity-50"
                              >
                                {busy === f.path ? tr('回退中…', 'Reverting…') : tr('确认回退', 'Revert')}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirming(f.path)}
                              className="rounded-lg border border-red-400/25 px-2 py-1 text-[11.5px] text-red-300 hover:bg-red-500/10"
                            >
                              {tr('回退此文件', 'Revert file')}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {data.stat && (
            <details className="text-[11.5px] text-zinc-500">
              <summary className="cursor-pointer">{tr('变更统计', 'Diff stat')}</summary>
              <pre className="m-0 mt-1 max-h-[24vh] overflow-auto whitespace-pre-wrap font-mono text-[11px] text-zinc-400">
                {data.stat}
              </pre>
            </details>
          )}
        </>
      )}
    </SheetShell>
  );
}

export function SettingsSheet({
  open,
  onClose,
  settings,
  saving,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  settings: AppSettings | null;
  saving: boolean;
  onSave: (patch: {
    stt: {
      enabled: boolean;
      baseUrl: string;
      apiKey?: string;
      model: string;
      language: string;
    };
    autoResume: boolean;
    autoTitle: boolean;
    titleModel: string;
    queueMode?: 'queue' | 'interrupt';
    theme?: 'light' | 'dark' | 'system';
    detailLevel?: 'compact' | 'standard' | 'detailed';
    language?: 'en' | 'zh';
    maxConcurrentRuns?: number;
    runSummary?: boolean;
    notify?: {
      enabled?: boolean;
      provider?: 'ntfy' | 'webhook';
      url?: string;
      clearUrl?: boolean;
      topic?: string;
      clearTopic?: boolean;
      includePreview?: boolean;
      events?: Partial<{
        success: boolean;
        failure: boolean;
        interrupted: boolean;
        schedule: boolean;
      }>;
    };
  }) => void;
}) {
  const stt = settings?.stt || null;
  const [enabled, setEnabled] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [settingsTab, setSettingsTab] = useState<'general' | 'keys'>('general');
  const [model, setModel] = useState('whisper-large-v3-turbo');
  const [language, setLanguage] = useState('auto');
  const [autoResume, setAutoResume] = useState(true);
  const [autoTitle, setAutoTitle] = useState(true);
  const [titleModel, setTitleModel] = useState('gemini-3.5-flash-lite');
  const [queueMode, setQueueMode] = useState<'queue' | 'interrupt'>('queue');
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>('dark');
  const [detailLevel, setDetailLevel] = useState<'compact' | 'standard' | 'detailed'>(
    'standard',
  );
  const [uiLang, setUiLang] = useState<'en' | 'zh'>('zh');
  const [maxRuns, setMaxRuns] = useState(4);
  const [nEnabled, setNEnabled] = useState(false);
  const [nProvider, setNProvider] = useState<'ntfy' | 'webhook'>('webhook');
  const [nUrl, setNUrl] = useState('');
  const [nClearUrl, setNClearUrl] = useState(false);
  const [nTopic, setNTopic] = useState('');
  const [nClearTopic, setNClearTopic] = useState(false);
  const [nPreview, setNPreview] = useState(true);
  const [nEvents, setNEvents] = useState({
    success: true,
    failure: true,
    interrupted: false,
    schedule: true,
  });
  const [runSummary, setRunSummary] = useState(true);
  const [usage, setUsage] = useState<{
    totals: { runs: number; inputTokens: number; outputTokens: number; durationMs: number; failed: number; interrupted: number };
    byModel: Record<string, { runs: number; inputTokens: number; outputTokens: number }>;
  } | null>(null);
  const [nTest, setNTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [nTesting, setNTesting] = useState(false);

  useEffect(() => {
    if (!open || !stt) return;
    setEnabled(stt.enabled);
    setBaseUrl(stt.baseUrl);
    setModel(stt.model);
    setLanguage(stt.language);
    setApiKey('');
    setAutoResume(settings?.autoResume !== false);
    setAutoTitle(settings?.autoTitle !== false);
    setTitleModel(settings?.titleModel || 'gemini-3.5-flash-lite');
    setQueueMode(settings?.queueMode === 'interrupt' ? 'interrupt' : 'queue');
    setTheme(settings?.theme || 'dark');
    setDetailLevel(settings?.detailLevel || 'standard');
    setUiLang(settings?.language === 'en' ? 'en' : 'zh');
    setMaxRuns(settings?.maxConcurrentRuns || 4);
    setRunSummary(settings?.runSummary !== false);
    const n = settings?.notify;
    setNEnabled(Boolean(n?.enabled));
    setNProvider(n?.provider === 'ntfy' ? 'ntfy' : 'webhook');
    setNUrl('');
    setNClearUrl(false);
    setNTopic('');
    setNClearTopic(false);
    setNPreview(n?.includePreview !== false);
    setNEvents({
      success: n?.events?.success !== false,
      failure: n?.events?.failure !== false,
      interrupted: n?.events?.interrupted === true,
      schedule: n?.events?.schedule !== false,
    });
    setNTest(null);
    api
      .usage(7)
      .then((u) => setUsage({ totals: u.totals, byModel: u.byModel }))
      .catch(() => setUsage(null));
  }, [open, stt, settings]);

  const inputCls =
    'w-full rounded-xl border border-white/12 bg-[#0e0f12] px-3 py-2.5 text-[13.5px] text-[#eceef2] placeholder-zinc-600 outline-none focus:border-white/30';

  return (
    <SheetShell open={open} onClose={onClose} title="Settings">
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-black/50 p-1">
        <button
          type="button"
          onClick={() => setSettingsTab('general')}
          className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
            settingsTab === 'general' ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
          }`}
        >
          {tr('通用与语音', 'General & Voice')}
        </button>
        <button
          type="button"
          onClick={() => setSettingsTab('keys')}
          className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
            settingsTab === 'keys' ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
          }`}
        >
          {tr('API Key 与服务商', 'API Keys & Providers')}
        </button>
      </div>

      {settingsTab === 'keys' ? (
        <ProviderKeysPanel />
      ) : (
        <>
      <div className="flex flex-col gap-2.5 rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[14px] text-zinc-100">{tr('主题', 'Theme')}</div>
            <div className="mt-0.5 text-[12px] text-zinc-500">{tr('跟随系统会随设备的深浅色切换', 'System follows the device light/dark setting')}</div>
          </div>
          <div className="grid w-[210px] shrink-0 grid-cols-3 gap-1 rounded-xl bg-black/40 p-1">
            {(
              [
                ['dark', tr('深色', 'Dark')],
                ['light', tr('浅色', 'Light')],
                ['system', tr('系统', 'System')],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setTheme(value)}
                aria-pressed={theme === value}
                className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
                  theme === value ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/10 pt-2.5">
          <div className="min-w-0">
            <div className="text-[14px] text-zinc-100">{tr('界面语言', 'Interface language')}</div>
            <div className="mt-0.5 text-[12px] text-zinc-500">{tr('切换应用界面文案的语言', 'Language of the app interface')}</div>
          </div>
          <div className="grid w-[210px] shrink-0 grid-cols-2 gap-1 rounded-xl bg-black/40 p-1">
            {(
              [
                ['zh', '中文'],
                ['en', 'English'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setUiLang(value)}
                aria-pressed={uiLang === value}
                className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
                  uiLang === value ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/10 pt-2.5">
          <div className="min-w-0">
            <div className="text-[14px] text-zinc-100">{tr('详情程度', 'Detail level')}</div>
            <div className="mt-0.5 text-[12px] leading-relaxed text-zinc-500">
              {detailLevel === 'compact'
                ? tr('精简：隐藏思考过程，工具调用折叠显示', 'Compact: hide thinking, keep tool calls collapsed')
                : detailLevel === 'detailed'
                  ? tr('详细：思考与工具输出默认展开', 'Detailed: thinking and tool output expanded by default')
                  : tr('标准：保留思考摘要，工具调用折叠', 'Standard: keep thinking summaries, collapse tool calls')}
            </div>
          </div>
          <div className="grid w-[210px] shrink-0 grid-cols-3 gap-1 rounded-xl bg-black/40 p-1">
            {(
              [
                ['compact', tr('精简', 'Compact')],
                ['standard', tr('标准', 'Standard')],
                ['detailed', tr('详细', 'Detailed')],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setDetailLevel(value)}
                aria-pressed={detailLevel === value}
                className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
                  detailLevel === value
                    ? 'bg-[#eceef2] text-black'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 text-[13px] text-zinc-400">
        <Mic className="h-4 w-4" />
        <span>{tr('语音输入 · 2MDB STT', 'Voice input · 2MDB STT')}</span>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
        <div className="min-w-0">
          <div className="text-[14px] text-zinc-100">{tr('启用语音输入', 'Enable voice input')}</div>
          <div className="mt-0.5 text-[12px] text-zinc-500">{tr('录音后经 2MDB 转写并插入输入框', 'Recordings are transcribed by 2MDB and inserted into the input')}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          onClick={() => setEnabled((v) => !v)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            enabled ? 'bg-emerald-500' : 'bg-white/15'
          }`}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
              enabled ? 'left-[22px]' : 'left-0.5'
            }`}
          />
        </button>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-zinc-400">API Base URL</span>
        <input
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="https://llm.onotape.one/v1"
          className={`${inputCls} font-mono text-[12.5px]`}
          spellCheck={false}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-zinc-400">API Key</span>
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={
            stt?.hasApiKey ? tr(`已保存 ····${stt.apiKeyHint || ''}（留空保持不变）`, `Saved ····${stt.apiKeyHint || ''} (leave blank to keep)`) : '2mdb_live_…'
          }
          className={`${inputCls} font-mono text-[12.5px]`}
          autoComplete="off"
          spellCheck={false}
        />
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-[12.5px] text-zinc-400">{tr('模型', 'Model')}</span>
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="whisper-large-v3-turbo"
            className={`${inputCls} font-mono text-[12.5px]`}
            spellCheck={false}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[12.5px] text-zinc-400">{tr('语言', 'Language')}</span>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className={inputCls}
          >
            <option value="auto">{tr('自动', 'Auto')}</option>
            <option value="zh">中文</option>
            <option value="en">English</option>
            <option value="ja">日本語</option>
          </select>
        </label>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3-flash-preview', 'whisper-large-v3-turbo'].map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setModel(m)}
            className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] transition ${
              model === m
                ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
            }`}
          >
            {m}
          </button>
        ))}
      </div>

      <p className="m-0 text-[11.5px] leading-relaxed text-zinc-500">
        {tr(
          'Gemini 模型走 2MDB 多模态直连（零额外费用，支持中英混合）；Whisper 模型走 /audio/transcriptions。',
          'Gemini models use 2MDB multimodal audio directly (zero extra cost); Whisper models use /audio/transcriptions.'
        )}
      </p>

      <div className="mt-1 flex items-center gap-2 text-[13px] text-zinc-400">
        <Clock className="h-4 w-4" />
        <span>{tr('会话恢复与智能', 'Recovery & intelligence')}</span>
      </div>

      <ToggleRow
        title={tr('重启后自动继续', 'Auto-continue after restart')}
        desc={tr('服务重启时若任务仍在运行，自动让 Agent 检查状态并从中断处继续（每次崩溃仅自动重试一次）。', 'If a task is still running when the service restarts, let the agent inspect state and continue from where it stopped (one automatic retry per crash).')}
        checked={autoResume}
        onChange={setAutoResume}
      />

      <ToggleRow
        title={tr('自动生成标题', 'Auto-generate titles')}
        desc={tr('首轮回复完成后，用 2MDB 生成一个简短标题；手动改过标题的会话不会被覆盖。', 'After the first reply, generate a short title with 2MDB; sessions with manually edited titles are never overwritten.')}
        checked={autoTitle}
        onChange={setAutoTitle}
      />

      <ToggleRow
        title={tr('运行摘要', 'Run summary')}
        desc={tr('每轮完成后用标题模型生成一句「改了什么」，显示在运行详情里（失败时静默）。', 'After each turn, summarize what changed with the title model and show it in run details (silent on failure).')}
        checked={runSummary}
        onChange={setRunSummary}
      />

      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-zinc-400">{tr('标题模型', 'Title model')}</span>
        <input
          value={titleModel}
          onChange={(e) => setTitleModel(e.target.value)}
          disabled={!autoTitle}
          placeholder="gemini-flash-lite-latest"
          className={`${inputCls} font-mono text-[12.5px] disabled:opacity-50`}
          spellCheck={false}
        />
      </label>

      <div className="mt-1 flex items-center gap-2 text-[13px] text-zinc-400">
        <ListOrdered className="h-4 w-4" />
        <span>{tr('排队消息', 'Queued messages')}</span>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
        <div className="text-[14px] text-zinc-100">{tr('任务运行中发送后续消息时', 'When sending while a task is running')}</div>
        <div className="mt-0.5 text-[12px] leading-relaxed text-zinc-500">
          {tr('配置运行中的任务收到新消息时的处理方式', 'Choose how new messages are handled while a task runs')}
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-1 rounded-xl bg-black/40 p-1">
          <button
            type="button"
            onClick={() => setQueueMode('queue')}
            aria-pressed={queueMode === 'queue'}
            className={`rounded-lg py-1.5 text-[13px] font-medium transition ${
              queueMode === 'queue'
                ? 'bg-[#eceef2] text-black'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            {tr('排队', 'Queue')}
          </button>
          <button
            type="button"
            onClick={() => setQueueMode('interrupt')}
            aria-pressed={queueMode === 'interrupt'}
            className={`rounded-lg py-1.5 text-[13px] font-medium transition ${
              queueMode === 'interrupt'
                ? 'bg-[#eceef2] text-black'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            {tr('打断并发送', 'Interrupt & send')}
          </button>
        </div>
        <p className="mb-0 mt-2 text-[12px] leading-relaxed text-zinc-500">
          {queueMode === 'queue'
            ? tr('排队：消息进入队列，当前任务结束（或停止）后按顺序自动发送。', 'Queue: messages wait in line and are sent automatically, in order, once the current task finishes or stops.')
            : tr('打断并发送：立即中止当前任务，再发送这条消息。', 'Interrupt & send: stop the current task immediately, then send this message.')}
        </p>
      </div>

      <div className="mt-1 flex items-center gap-2 text-[13px] text-zinc-400">
        <Bell className="h-4 w-4" />
        <span>{tr('任务通知', 'Notifications')}</span>
      </div>

      <ToggleRow
        title={tr('任务结束时推送通知', 'Notify when a task finishes')}
        desc={tr('通过 ntfy 或自定义 Webhook 推送到你的手机/桌面。用户手动停止的任务默认不推送。', 'Push to your phone/desktop via ntfy or a custom webhook. User-stopped tasks are skipped by default.')}
        checked={nEnabled}
        onChange={setNEnabled}
      />

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/40 p-1">
        {(
          [
            ['webhook', 'Webhook'],
            ['ntfy', 'ntfy'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setNProvider(value)}
            aria-pressed={nProvider === value}
            className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
              nProvider === value ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[12.5px] text-zinc-400">
          {nProvider === 'ntfy' ? tr('ntfy 服务器地址', 'ntfy server URL') : tr('Webhook 地址', 'Webhook URL')}
        </span>
        <div className="flex gap-2">
          <input
            value={nUrl}
            onChange={(e) => {
              setNUrl(e.target.value);
              setNClearUrl(false);
            }}
            placeholder={
              settings?.notify?.hasUrl
                ? tr(`已保存 ${settings.notify.url}（留空保持不变）`, `Saved ${settings.notify.url} (leave blank to keep)`)
                : nProvider === 'ntfy'
                  ? 'https://ntfy.sh'
                  : 'https://example.com/hooks/elsewhere'
            }
            className={`${inputCls} min-w-0 flex-1 font-mono text-[12px]`}
            spellCheck={false}
          />
          {settings?.notify?.hasUrl && (
            <button
              type="button"
              onClick={() => {
                setNUrl('');
                setNClearUrl(true);
              }}
              className={`shrink-0 rounded-xl border px-2.5 text-[12px] transition ${
                nClearUrl
                  ? 'border-red-400/40 bg-red-500/15 text-red-300'
                  : 'border-white/12 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {nClearUrl ? tr('将清除', 'Will clear') : tr('清除', 'Clear')}
            </button>
          )}
        </div>
      </label>

      {nProvider === 'ntfy' && (
        <label className="flex flex-col gap-1.5">
          <span className="text-[12.5px] text-zinc-400">{tr('ntfy 主题 topic', 'ntfy topic')}</span>
          <input
            value={nTopic}
            onChange={(e) => {
              setNTopic(e.target.value);
              setNClearTopic(false);
            }}
            placeholder={
              settings?.notify?.hasTopic
                ? tr(`已保存 ${settings.notify.topic}（留空保持不变）`, `Saved ${settings.notify.topic} (leave blank to keep)`)
                : 'elsewhere'
            }
            className={`${inputCls} font-mono text-[12.5px]`}
            spellCheck={false}
          />
        </label>
      )}

      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['success', tr('成功', 'Success')],
            ['failure', tr('失败', 'Failure')],
            ['interrupted', tr('中断', 'Interrupted')],
            ['schedule', tr('定时任务', 'Scheduled')],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setNEvents((prev) => ({ ...prev, [key]: !prev[key] }))}
            aria-pressed={nEvents[key]}
            className={`rounded-full border px-2.5 py-1 text-[12px] transition ${
              nEvents[key]
                ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                : 'border-white/12 text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <ToggleRow
        title={tr('包含回复摘要', 'Include reply preview')}
        desc={tr('通知里附带回复的前 160 个字符。', 'Attach the first 160 characters of the reply.')}
        checked={nPreview}
        onChange={setNPreview}
      />

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={nTesting || (!nUrl.trim() && !settings?.notify?.hasUrl) || nClearUrl}
          onClick={async () => {
            setNTesting(true);
            setNTest(null);
            try {
              // Persist first so the test uses the same config the server will use.
              await onSave({
                stt: {
                  enabled,
                  baseUrl: baseUrl.trim(),
                  apiKey: apiKey.trim() || undefined,
                  model: model.trim(),
                  language,
                },
                autoResume,
                autoTitle,
                titleModel: titleModel.trim() || 'gemini-3.5-flash-lite',
                queueMode,
                theme,
                detailLevel,
                language: uiLang,
                maxConcurrentRuns: maxRuns,
                runSummary,
                notify: { enabled: nEnabled, provider: nProvider, url: nUrl.trim() || undefined, topic: nTopic.trim() || undefined, includePreview: nPreview, events: nEvents },
              });
              await api.notifyTest();
              setNTest({ ok: true, text: tr('测试通知已发送', 'Test notification sent') });
            } catch (err) {
              setNTest({ ok: false, text: (err as Error).message });
            } finally {
              setNTesting(false);
            }
          }}
          className="rounded-xl border border-white/15 px-3 py-2 text-[12.5px] text-zinc-300 transition hover:bg-white/10 disabled:opacity-40"
        >
          {nTesting ? tr('发送中…', 'Sending…') : tr('发送测试通知', 'Send test')}
        </button>
        {nTest && (
          <span className={`text-[12px] ${nTest.ok ? 'text-emerald-300' : 'text-red-300'}`}>{nTest.text}</span>
        )}
      </div>

      <div className="mt-1 flex items-center gap-2 text-[13px] text-zinc-400">
        <Timer className="h-4 w-4" />
        <span>{tr('并发上限', 'Concurrency limit')}</span>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
        <div className="min-w-0 pr-3">
          <div className="text-[14px] text-zinc-100">{tr('同时运行的任务数', 'Concurrent runs')}</div>
          <div className="mt-0.5 text-[12px] text-zinc-500">
            {tr('超过上限时新消息会被拒绝（429），定时任务会跳过本轮。', 'New messages are rejected with 429 past the limit; schedules skip the round.')}
          </div>
        </div>
        <select
          value={maxRuns}
          onChange={(e) => setMaxRuns(Number(e.target.value))}
          className="shrink-0 rounded-xl border border-white/12 bg-[#0e0f12] px-2.5 py-2 text-[13px] text-[#eceef2] outline-none focus:border-white/30"
        >
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-1 flex items-center gap-2 text-[13px] text-zinc-400">
        <Activity className="h-4 w-4" />
        <span>{tr('用量（近 7 天）', 'Usage (last 7 days)')}</span>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3 text-[12.5px] text-zinc-400">
        {!usage ? (
          <span className="text-zinc-500">{tr('暂无数据或未连接', 'No data or offline')}</span>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <span>
                {tr('运行', 'Runs')} <span className="text-zinc-200">{usage.totals.runs}</span>
              </span>
              <span>
                {tr('输入', 'In')}{' '}
                <span className="text-zinc-200">{usage.totals.inputTokens ? usage.totals.inputTokens.toLocaleString() : 'n/a'}</span>
              </span>
              <span>
                {tr('输出', 'Out')}{' '}
                <span className="text-zinc-200">{usage.totals.outputTokens ? usage.totals.outputTokens.toLocaleString() : 'n/a'}</span>
              </span>
              <span>
                {tr('失败/中断', 'Failed/interrupted')}{' '}
                <span className="text-zinc-200">
                  {usage.totals.failed}/{usage.totals.interrupted}
                </span>
              </span>
            </div>
            <div className="mt-1.5 text-[11.5px] leading-relaxed text-zinc-500">
              {Object.entries(usage.byModel)
                .sort((a, b) => b[1].runs - a[1].runs)
                .slice(0, 4)
                .map(([model, v]) => `${model} × ${v.runs}`)
                .join(' · ') || tr('无模型记录', 'No model usage recorded')}
            </div>
          </>
        )}
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0e0f12] px-3.5 py-2.5 text-[12.5px] text-zinc-400">
        <Info className="h-4 w-4 shrink-0 text-zinc-500" />
        <span>
          {tr('快捷键：', 'Shortcuts: ')}<span className="text-zinc-200">Enter</span>{tr(' 发送 / 排队，', ' to send / queue,')}
          <span className="text-zinc-200"> Shift+Enter</span>{tr(' 换行', ' for a new line')}
        </span>
      </div>

      <div className="flex gap-2 pb-1">
        <button
          type="button"
          onClick={onClose}
          className="flex-1 rounded-xl border border-white/15 bg-transparent py-2.5 text-[14px] text-zinc-300 transition hover:bg-white/10"
        >
          {tr('取消', 'Cancel')}
        </button>
        <button
          type="button"
          disabled={saving || !baseUrl.trim() || !model.trim()}
          onClick={() =>
            onSave({
              stt: {
                enabled,
                baseUrl: baseUrl.trim(),
                apiKey: apiKey.trim() || undefined,
                model: model.trim(),
                language,
              },
              autoResume,
              autoTitle,
              titleModel: titleModel.trim() || 'gemini-3.5-flash-lite',
              queueMode,
              theme,
              detailLevel,
              language: uiLang,
              maxConcurrentRuns: maxRuns,
              runSummary,
              notify: {
                enabled: nEnabled,
                provider: nProvider,
                url: nUrl.trim() || undefined,
                clearUrl: nClearUrl || undefined,
                topic: nTopic.trim() || undefined,
                clearTopic: nClearTopic || undefined,
                includePreview: nPreview,
                events: nEvents,
              },
            })
          }
          className="flex-1 rounded-xl bg-[#eceef2] py-2.5 text-[14px] font-medium text-black transition hover:bg-white disabled:opacity-50"
        >
          {saving ? tr('保存中…', 'Saving…') : tr('保存', 'Save')}
        </button>
      </div>
    </>
      )}
    </SheetShell>
  );
}


function fmtWhen(ts: number | null) {
  if (!ts) return '—';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function AutomationsSheet({
  open,
  onClose,
  homeDir,
}: {
  open: boolean;
  onClose: () => void;
  homeDir?: string;
}) {
  const [tab, setTab] = useState<'schedules' | 'hooks'>('schedules');
  const [schedules, setSchedules] = useState<ScheduleEntry[]>([]);
  const [hooks, setHooks] = useState<PublicHook[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ id: string; token: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const [sName, setSName] = useState('');
  const [sCron, setSCron] = useState('0 9 * * *');
  const [sPrompt, setSPrompt] = useState('');
  const [sCwd, setSCwd] = useState('');
  const [showScheduleForm, setShowScheduleForm] = useState(false);

  const [hName, setHName] = useState('');
  const [hPrompt, setHPrompt] = useState('');
  const [hCwd, setHCwd] = useState('');
  const [showHookForm, setShowHookForm] = useState(false);

  const inputCls =
    'w-full rounded-xl border border-white/12 bg-[#0e0f12] px-3 py-2.5 text-[13px] text-[#eceef2] placeholder-zinc-600 outline-none focus:border-white/30';

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const [sres, hres] = await Promise.all([api.schedules.list(), api.hooks.list()]);
      setSchedules(sres.schedules);
      setHooks(hres.hooks);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void refresh();
  }, [open]);

  const runSchedule = async (id: string) => {
    setBusy(id);
    try {
      await api.schedules.run(id);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <SheetShell open={open} onClose={onClose} title={tr('自动化', 'Automations')}>
      <div className="grid w-full grid-cols-2 gap-1 rounded-xl bg-black/40 p-1">
        {(
          [
            ['schedules', tr('定时任务', 'Schedules')],
            ['hooks', tr('Webhook 触发', 'Webhook triggers')],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            aria-pressed={tab === value}
            className={`rounded-lg py-1.5 text-[12.5px] font-medium transition ${
              tab === value ? 'bg-[#eceef2] text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-red-400/20 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">
          {error}
        </div>
      )}

      {loading && schedules.length === 0 && hooks.length === 0 && (
        <div className="py-8 text-center text-[12.5px] text-zinc-500">{tr('加载中…', 'Loading…')}</div>
      )}

      {tab === 'schedules' && (
        <div className="flex flex-col gap-2">
          {schedules.length === 0 && !loading && (
            <div className="py-6 text-center text-[12.5px] text-zinc-500">
              {tr('还没有定时任务。', 'No scheduled tasks yet.')}
            </div>
          )}
          {schedules.map((sg) => (
            <div key={sg.id} className="rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${sg.enabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                    <span className="truncate text-[13.5px] font-medium text-zinc-100">{sg.name}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-zinc-500">
                    <span className="font-mono">{sg.cron}</span>
                    {sg.timezone && <span>· {sg.timezone}</span>}
                    <span>· {shortPath(sg.cwd, homeDir)}</span>
                  </div>
                  <div className="mt-1 text-[11.5px] text-zinc-500">
                    {sg.cronValid ? (
                      <>
                        {tr('下次 ', 'Next ')}
                        <span className="text-zinc-300">{fmtWhen(sg.nextRunAt)}</span>
                        {sg.lastStatus && <> · {tr('上次 ', 'Last ')}{sg.lastStatus}</>}
                      </>
                    ) : (
                      <span className="text-red-300">{tr('Cron 无效', 'Invalid cron')}</span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={busy === sg.id || !sg.enabled}
                    onClick={() => void runSchedule(sg.id)}
                    title={tr('立即运行', 'Run now')}
                    className="rounded-lg border border-white/12 p-1.5 text-zinc-300 transition hover:bg-white/10 disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.schedules.update(sg.id, { enabled: !sg.enabled }).catch((err) => setError((err as Error).message));
                      await refresh();
                    }}
                    className={`rounded-lg border px-2 py-1 text-[11.5px] transition ${
                      sg.enabled
                        ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-white/12 text-zinc-500'
                    }`}
                  >
                    {sg.enabled ? tr('已启用', 'On') : tr('已暂停', 'Off')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.schedules.remove(sg.id).catch((err) => setError((err as Error).message));
                      await refresh();
                    }}
                    className="rounded-lg border border-red-400/20 p-1.5 text-red-300 transition hover:bg-red-500/15"
                    title={tr('删除', 'Delete')}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="mt-2 line-clamp-2 text-[12px] leading-snug text-zinc-500">{sg.prompt}</div>
            </div>
          ))}

          {showScheduleForm ? (
            <div className="flex flex-col gap-2 rounded-xl border border-white/12 bg-[#16181d] p-3">
              <input value={sName} onChange={(e) => setSName(e.target.value)} placeholder={tr('名称，如 每日巡检', 'Name, e.g. Daily check')} className={inputCls} />
              <input value={sCron} onChange={(e) => setSCron(e.target.value)} placeholder="0 9 * * *" className={`${inputCls} font-mono`} spellCheck={false} />
              <input value={sCwd} onChange={(e) => setSCwd(e.target.value)} placeholder={tr('工作目录（默认主目录）', 'Working directory (default home)')} className={`${inputCls} font-mono text-[12px]`} spellCheck={false} />
              <textarea value={sPrompt} onChange={(e) => setSPrompt(e.target.value)} placeholder={tr('到点后发给 Agent 的提示词', 'Prompt sent to the agent when it fires')} rows={3} className={`${inputCls} resize-none`} />
              <div className="flex gap-2">
                <button type="button" onClick={() => setShowScheduleForm(false)} className="flex-1 rounded-xl border border-white/15 py-2 text-[12.5px] text-zinc-300">{tr('取消', 'Cancel')}</button>
                <button
                  type="button"
                  disabled={!sName.trim() || !sCron.trim() || !sPrompt.trim()}
                  onClick={async () => {
                    setBusy('new-schedule');
                    try {
                      await api.schedules.create({
                        name: sName.trim(),
                        cron: sCron.trim(),
                        cwd: sCwd.trim() || undefined,
                        prompt: sPrompt.trim(),
                      });
                      setSName('');
                      setSPrompt('');
                      setSCwd('');
                      setShowScheduleForm(false);
                      await refresh();
                    } catch (err) {
                      setError((err as Error).message);
                    } finally {
                      setBusy(null);
                    }
                  }}
                  className="flex-1 rounded-xl bg-[#eceef2] py-2 text-[12.5px] font-medium text-black disabled:opacity-40"
                >
                  {busy === 'new-schedule' ? tr('创建中…', 'Creating…') : tr('创建', 'Create')}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowScheduleForm(true)}
              className="rounded-xl border border-dashed border-white/15 py-2.5 text-[13px] text-zinc-400 transition hover:bg-white/5 hover:text-zinc-200"
            >
              + {tr('新增定时任务', 'New scheduled task')}
            </button>
          )}
        </div>
      )}

      {tab === 'hooks' && (
        <div className="flex flex-col gap-2">
          {reveal && (
            <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2.5">
              <div className="text-[12px] text-amber-200/90">{tr('新 Token 只显示一次，请立即保存：', 'The new token is shown once — save it now:')}</div>
              <div className="mt-1 break-all font-mono text-[11.5px] text-amber-100">{reveal.token}</div>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(reveal.token);
                  setCopied(ok ? reveal.id : null);
                }}
                className="mt-1.5 text-[12px] text-amber-200 underline"
              >
                {copied === reveal.id ? tr('已复制', 'Copied') : tr('复制 Token', 'Copy token')}
              </button>
            </div>
          )}
          {hooks.length === 0 && !loading && (
            <div className="py-6 text-center text-[12.5px] text-zinc-500">
              {tr('还没有 Webhook 触发。', 'No webhook triggers yet.')}
            </div>
          )}
          {hooks.map((h) => (
            <div key={h.id} className="rounded-xl border border-white/10 bg-[#16181d] px-3.5 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${h.enabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                    <span className="truncate text-[13.5px] font-medium text-zinc-100">{h.name}</span>
                  </div>
                  <div className="mt-1 break-all font-mono text-[11px] text-zinc-500">{h.url}</div>
                  <div className="mt-1 text-[11.5px] text-zinc-500">
                    {tr('Token 尾号', 'Token ends')} ····{h.tokenHint || '????'} · {shortPath(h.cwd, homeDir)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyToClipboard(h.url);
                      setCopied(ok ? h.id : null);
                    }}
                    className="rounded-lg border border-white/12 px-2 py-1 text-[11.5px] text-zinc-300 transition hover:bg-white/10"
                  >
                    {copied === h.id ? tr('已复制', 'Copied') : tr('复制 URL', 'Copy URL')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await api.hooks.regenerate(h.id);
                        setReveal({ id: h.id, token: res.token });
                        await refresh();
                      } catch (err) {
                        setError((err as Error).message);
                      }
                    }}
                    className="rounded-lg border border-white/12 px-2 py-1 text-[11.5px] text-zinc-300 transition hover:bg-white/10"
                  >
                    {tr('重置 Token', 'New token')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.hooks.update(h.id, { enabled: !h.enabled }).catch((err) => setError((err as Error).message));
                      await refresh();
                    }}
                    className={`rounded-lg border px-2 py-1 text-[11.5px] transition ${
                      h.enabled
                        ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                        : 'border-white/12 text-zinc-500'
                    }`}
                  >
                    {h.enabled ? tr('已启用', 'On') : tr('已暂停', 'Off')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.hooks.remove(h.id).catch((err) => setError((err as Error).message));
                      await refresh();
                    }}
                    className="rounded-lg border border-red-400/20 p-1.5 text-red-300 transition hover:bg-red-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}

          {showHookForm ? (
            <div className="flex flex-col gap-2 rounded-xl border border-white/12 bg-[#16181d] p-3">
              <input value={hName} onChange={(e) => setHName(e.target.value)} placeholder={tr('名称，如 CI 修复', 'Name, e.g. CI fix')} className={inputCls} />
              <input value={hCwd} onChange={(e) => setHCwd(e.target.value)} placeholder={tr('工作目录（默认主目录）', 'Working directory (default home)')} className={`${inputCls} font-mono text-[12px]`} spellCheck={false} />
              <textarea value={hPrompt} onChange={(e) => setHPrompt(e.target.value)} placeholder={tr('提示词模板，可包含 {{prompt}} 占位符', 'Prompt template; may contain {{prompt}}')} rows={3} className={`${inputCls} resize-none`} />
              <div className="flex gap-2">
                <button type="button" onClick={() => setShowHookForm(false)} className="flex-1 rounded-xl border border-white/15 py-2 text-[12.5px] text-zinc-300">{tr('取消', 'Cancel')}</button>
                <button
                  type="button"
                  disabled={!hName.trim() || !hPrompt.trim()}
                  onClick={async () => {
                    setBusy('new-hook');
                    try {
                      const res = await api.hooks.create({
                        name: hName.trim(),
                        cwd: hCwd.trim() || undefined,
                        promptTemplate: hPrompt.trim(),
                      });
                      setReveal({ id: res.hook.id, token: res.token });
                      setHName('');
                      setHPrompt('');
                      setHCwd('');
                      setShowHookForm(false);
                      await refresh();
                    } catch (err) {
                      setError((err as Error).message);
                    } finally {
                      setBusy(null);
                    }
                  }}
                  className="flex-1 rounded-xl bg-[#eceef2] py-2 text-[12.5px] font-medium text-black disabled:opacity-40"
                >
                  {busy === 'new-hook' ? tr('创建中…', 'Creating…') : tr('创建', 'Create')}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowHookForm(true)}
              className="rounded-xl border border-dashed border-white/15 py-2.5 text-[13px] text-zinc-400 transition hover:bg-white/5 hover:text-zinc-200"
            >
              + {tr('新增 Webhook 触发', 'New webhook trigger')}
            </button>
          )}

          <p className="m-0 text-[11.5px] leading-relaxed text-zinc-500">
            {tr(
              '外部系统可 POST 到该地址并携带 Authorization: Bearer <token>，可选 JSON {prompt, cwd} 覆盖内容。',
              'External systems POST to this URL with Authorization: Bearer <token>; an optional JSON body {prompt, cwd} overrides content.',
            )}
          </p>
        </div>
      )}
    </SheetShell>
  );
}

function fmtClock(ts: number) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function fmtDuration(ms?: number | null) {
  if (!ms || ms < 0) return '';
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s % 60)}s`;
}

export function TimelineSheet({
  open,
  onClose,
  sessionId,
  onJump,
}: {
  open: boolean;
  onClose: () => void;
  sessionId: string | null;
  onJump: (messageId: string) => void;
}) {
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !sessionId) return;
    let alive = true;
    const ac = new AbortController();
    setEntries(null);
    setError(null);
    api
      .getTimeline(sessionId, ac.signal)
      .then((res) => {
        if (alive) setEntries(res.entries);
      })
      .catch((err) => {
        if (alive && (err as Error).name !== 'AbortError') setError((err as Error).message);
      });
    return () => {
      alive = false;
      ac.abort();
    };
  }, [open, sessionId]);

  return (
    <SheetShell open={open} onClose={onClose} title="Timeline">
      <div className="max-h-[62vh] overflow-y-auto">
        {error && (
          <div className="rounded-xl border border-red-400/20 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">
            {error}
          </div>
        )}
        {!error && entries === null && (
          <div className="space-y-2 py-1" aria-busy="true">
            <div className="h-11 animate-pulse rounded-xl bg-zinc-900" />
            <div className="h-11 animate-pulse rounded-xl bg-zinc-900" />
            <div className="h-11 animate-pulse rounded-xl bg-zinc-900" />
          </div>
        )}
        {!error && entries && entries.length === 0 && (
          <div className="py-10 text-center text-[13px] text-zinc-500">{tr('还没有可显示的会话事件', 'No session events yet')}</div>
        )}
        {!error && entries && entries.length > 0 && (
          <div className="flex flex-col gap-1">
            {entries.map((e, i) => {
              const isError = e.isError || e.error;
              const Icon =
                e.kind === 'user' ? User : e.kind === 'assistant' ? Bot : isError ? AlertTriangle : Wrench;
              const label =
                e.kind === 'user'
                  ? tr('你', 'You')
                  : e.kind === 'assistant'
                    ? e.interrupted
                      ? tr('回复（中断）', 'Reply (interrupted)')
                      : tr('回复', 'Reply')
                    : tr(`工具 · ${e.name || 'tool'}`, `Tool · ${e.name || 'tool'}`);
              const meta =
                e.kind === 'assistant'
                  ? [fmtDuration(e.durationMs), e.toolCount ? tr(`${e.toolCount} 个工具`, `${e.toolCount} tools`) : '']
                      .filter(Boolean)
                      .join(' · ')
                  : e.kind === 'tool'
                    ? [e.status, fmtDuration(e.durationMs)].filter(Boolean).join(' · ')
                    : '';
              return (
                <button
                  key={`${e.messageId}-${e.kind}-${i}`}
                  type="button"
                  onClick={() => {
                    onJump(e.messageId);
                    onClose();
                  }}
                  className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.06] active:bg-white/[0.09]"
                >
                  <span
                    className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg ${
                      isError ? 'bg-amber-400/15 text-amber-300' : 'bg-white/[0.07] text-zinc-300'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-[12px] text-zinc-400">
                      <span className="font-medium text-zinc-200">{label}</span>
                      <span className="ml-auto shrink-0 tabular-nums">{fmtClock(e.ts)}</span>
                    </span>
                    {e.text ? (
                      <span className="mt-0.5 block truncate text-[12.5px] text-zinc-400">{e.text}</span>
                    ) : null}
                    {meta ? (
                      <span className="mt-0.5 block text-[11.5px] text-zinc-500">{meta}</span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <p className="m-0 pb-1 text-[11.5px] leading-relaxed text-zinc-500">
        {tr('按时间顺序展示用户消息、Agent 回复与工具调用；点击可跳转到聊天中的对应位置。', 'Shows user messages, agent replies, and tool calls in time order; tap one to jump to it in the chat.')}
      </p>
    </SheetShell>
  );
}
