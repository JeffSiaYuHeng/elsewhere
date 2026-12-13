import { spawn } from 'node:child_process';
import {
  resolveBin,
  attachJsonLines,
  buildChildEnv,
  buildBrowserEnv,
  BROWSER_MCP_PATH,
  readBrowserSkillText,
} from './base.mjs';

const CLAUDE_MODELS = [
  { id: 'sonnet', name: 'Claude Sonnet (Default)', reasoning: true },
  { id: 'opus', name: 'Claude Opus (Flagship)', reasoning: true },
  { id: 'haiku', name: 'Claude Haiku (Fast)', reasoning: false },
];

export const claudeAdapter = {
  id: 'claude',
  label: 'Claude',
  description: 'Claude Code CLI',
  transport: 'cli-stream-json',
  capabilities: {
    thinking: [],
    models: true,
    sessionResume: true,
    stop: 'cancel',
    tools: true,
    attachments: false,
    interactiveInput: false,
    logs: true,
    rewind: false,
  },

  isAvailable() {
    return Boolean(resolveBin('claude', process.env.CLAUDE_BIN));
  },

  getModels() {
    return CLAUDE_MODELS;
  },

  getDefaultModel() {
    return 'sonnet';
  },

  getDefaultThinking() {
    return 'off';
  },

  rewindSession(session) {
    if (session.adapterState) session.adapterState.providerSessionId = null;
    session.providerSessionId = null;
    return { ok: true, reset: true };
  },

  runTurn({ session, prompt, emit, runToken, permissionMode = 'full' }) {
    const bin = resolveBin('claude', process.env.CLAUDE_BIN);
    if (!bin) throw new Error('claude binary not found in PATH');

    const browserEnv = buildBrowserEnv(session, runToken);
    const mcpConfig = JSON.stringify({
      mcpServers: {
        'workbench-browser': {
          command: process.execPath,
          args: [BROWSER_MCP_PATH],
          env: browserEnv,
        },
      },
    });
    const skillText = readBrowserSkillText();

    const args = [
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--mcp-config', mcpConfig,
    ];
    if (skillText) args.push('--append-system-prompt', skillText);
    if (session.model) args.push('--model', session.model);
    if (permissionMode === 'full') {
      args.push('--dangerously-skip-permissions');
    } else if (permissionMode === 'auto') {
      args.push('--permission-mode', 'auto', '--permission-prompts', 'none');
    } else {
      // Read-only tools run; anything that would prompt is denied in -p mode.
      args.push('--permission-mode', 'manual', '--permission-prompts', 'none');
    }
    if (session.adapterState?.providerSessionId) {
      args.push('--resume', session.adapterState.providerSessionId);
    }
    args.push('--', prompt);

    const proc = spawn(bin, args, {
      cwd: session.cwd,
      env: buildChildEnv(browserEnv),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const toolStartTimes = new Map();

    attachJsonLines(
      proc.stdout,
      (ev) => {
        if (!ev || typeof ev !== 'object') return;

        if (ev.session_id) {
          emit.meta({ providerSessionId: ev.session_id });
        }

        // Streaming partial events from Anthropic stream-json
        if (ev.type === 'stream_event' && ev.event) {
          const se = ev.event;
          if (se.type === 'content_block_start') {
            if (se.content_block?.type === 'thinking') emit.thinkingStart();
            else if (se.content_block?.type === 'text') emit.textStart();
          } else if (se.type === 'content_block_delta') {
            if (se.delta?.type === 'thinking_delta' && se.delta.thinking) emit.thinkingDelta(se.delta.thinking);
            else if (se.delta?.type === 'text_delta' && se.delta.text) emit.textDelta(se.delta.text);
          } else if (se.type === 'content_block_stop') {
            emit.thinkingEnd();
            emit.textEnd();
          }
          return;
        }

        // Synthetic API error emitted as assistant message (e.g. authentication_failed / no_credential)
        if (ev.type === 'assistant' && ev.is_api_error_message) {
          const errText = Array.isArray(ev.message?.content)
            ? ev.message.content.map((c) => c.text || '').join(' ').trim()
            : '';
          emit.error(errText || ev.api_error || ev.error || 'Claude API error');
          return;
        }

        // Tool calls emitted on assistant messages
        if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
          if (ev.message.model && ev.message.model !== '<synthetic>') {
            emit.meta({ responseModel: ev.message.model });
          }
          for (const block of ev.message.content) {
            if (block.type === 'tool_use') {
              toolStartTimes.set(block.id, Date.now());
              emit.toolStart({ id: block.id, name: block.name || 'tool', args: block.input || {} });
            }
          }
          return;
        }

        // Tool results emitted on user messages
        if (ev.type === 'user' && Array.isArray(ev.message?.content)) {
          for (const block of ev.message.content) {
            if (block.type === 'tool_result') {
              const started = toolStartTimes.get(block.tool_use_id);
              const out = typeof block.content === 'string'
                ? block.content
                : Array.isArray(block.content)
                  ? block.content.map((c) => c.text || '').join('\n')
                  : '';
              emit.toolEnd({
                id: block.tool_use_id,
                output: out,
                isError: Boolean(block.is_error),
                durationMs: started ? Date.now() - started : null,
              });
            }
          }
          return;
        }

        if (ev.type === 'result') {
          if (ev.is_error) {
            emit.error(String(ev.result || ev.api_error || 'Claude execution error'));
            emit.meta({
              durationMs: typeof ev.duration_ms === 'number' ? ev.duration_ms : null,
              usage: ev.usage || null,
            });
          } else {
            emit.meta({
              durationMs: typeof ev.duration_ms === 'number' ? ev.duration_ms : null,
              usage: ev.usage || null,
              fallbackContent: typeof ev.result === 'string' ? [{ type: 'text', text: ev.result }] : undefined,
            });
          }
        }
      },
      (rawLine) => emit.log(rawLine, 'stdout'),
    );

    return { proc };
  },
};
