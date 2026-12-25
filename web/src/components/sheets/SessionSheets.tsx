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
} from '../../types';
import { api, copyToClipboard, shortPath } from '../../api';
import { tr } from '../../i18n';

import { cap, SheetShell } from './SheetShared';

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
          placeholder="~/Projects/..."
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
