import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import {
  resolveBin,
  attachJsonLines,
  buildChildEnv,
  buildBrowserEnv,
  BROWSER_MCP_PATH,
} from './base.mjs';

export const copilotAdapter = {
  id: 'copilot',
  label: 'Copilot',
  description: 'GitHub Copilot CLI',
  transport: 'cli-json',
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
    return Boolean(resolveBin('copilot', process.env.COPILOT_BIN));
  },

  getModels() {
    return [
      { id: 'auto', name: 'Auto (DeepSeek v4.1 Flash)', reasoning: true },
      { id: 'deepseek-v4.1-flash', name: 'DeepSeek v4.1 Flash', reasoning: true },
      { id: 'deepseek-v4-pro', name: 'DeepSeek v4 Pro', reasoning: false },
      { id: 'kimi-k2.7-code', name: 'Kimi K2.7 Code', reasoning: true },
      { id: 'gpt-oss:120b', name: 'GPT-OSS 120B', reasoning: true },
      { id: 'mistral-large-4', name: 'Mistral Large 4', reasoning: true },
    ];
  },

  getDefaultModel() {
    return 'auto';
  },

  getDefaultThinking() {
    return 'off';
  },

  rewindSession(session) {
    // Copilot cannot truncate its upstream transcript, so rotate the session id:
    // the next turn starts a fresh conversation without the removed history.
    if (!session.adapterState) session.adapterState = {};
    session.adapterState.sessionId = crypto.randomUUID();
    session.adapterState.providerSessionId = null;
    session.providerSessionId = null;
    return { ok: true, reset: true };
  },

  cleanupSession(session) {
    // No-op
  },

  runTurn({ session, prompt, emit, runToken, permissionMode = 'full' }) {
    const bin = resolveBin('copilot', process.env.COPILOT_BIN);
    if (!bin) throw new Error('copilot binary not found in PATH');

    const browserEnv = buildBrowserEnv(session, runToken);
    
    if (!session.adapterState) session.adapterState = {};
    if (!session.adapterState.sessionId) {
      session.adapterState.sessionId = session.id;
    }

    const mcpConfig = {
      mcpServers: {
        'workbench-browser': {
          command: process.execPath,
          args: [BROWSER_MCP_PATH],
          env: browserEnv,
        },
      },
    };

    const args = [
      '-p', prompt,
      '--output-format', 'json',
      '--session-id', session.adapterState.sessionId,
      '--add-dir', session.cwd || process.cwd(),
      '--additional-mcp-config', JSON.stringify(mcpConfig),
    ];

    // Non-interactive Copilot denies any request that would prompt.
    // ask  => read-only commands run, writes/network are denied
    // auto => allow tools, but route requests through the assisted-approval judge
    // full => allow tools, paths and URLs
    if (permissionMode === 'full') {
      args.push('--allow-all');
    } else if (permissionMode === 'auto') {
      args.push('--allow-all-tools', '--assisted-approval');
    }

    if (session.model && session.model !== 'auto') {
      args.push('--model', session.model);
    }

    const proc = spawn(bin, args, {
      cwd: session.cwd,
      env: buildChildEnv(browserEnv),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const toolStartTimes = new Map();
    const startedTools = new Set();
    const toolOutput = new Map();
    const streamedMessages = new Set();
    let lastUsage = null;
    const startedAt = Date.now();

    const startTool = (id, name, toolArgs) => {
      const toolId = id || Math.random().toString();
      if (startedTools.has(toolId)) return;
      startedTools.add(toolId);
      toolStartTimes.set(toolId, Date.now());
      emit.toolStart({ id: toolId, name: name || 'tool', args: toolArgs || {} });
    };

    attachJsonLines(
      proc.stdout,
      (ev) => {
        if (!ev || typeof ev !== 'object') return;
        const d = ev.data || {};

        if (ev.type === 'session.start' && d.sessionId) {
          emit.meta({ providerSessionId: d.sessionId });
          return;
        }

        if (ev.type === 'assistant.message_start') {
          emit.textStart();
          return;
        }

        if (ev.type === 'assistant.message_delta' && d.deltaContent) {
          streamedMessages.add(d.messageId);
          emit.textDelta(d.deltaContent);
          return;
        }

        // Completed assistant message carries the model, final text and full tool args.
        if (ev.type === 'assistant.message') {
          if (d.model) emit.meta({ responseModel: d.model });
          for (const tr of d.toolRequests || []) {
            startTool(tr.toolCallId, tr.name, tr.arguments);
          }
          if (typeof d.content === 'string' && d.content.trim() && !streamedMessages.has(d.messageId)) {
            emit.textStart();
            emit.textDelta(d.content);
            emit.textEnd();
          }
          return;
        }

        if (ev.type === 'tool.execution_start') {
          startTool(d.toolCallId, d.toolName, d.arguments);
          return;
        }

        if (ev.type === 'tool.shell_output' && d.toolCallId) {
          const prev = toolOutput.get(d.toolCallId) || '';
          const next = `${prev}${d.text || ''}`;
          toolOutput.set(d.toolCallId, next);
          emit.toolUpdate({ id: d.toolCallId, output: next });
          return;
        }

        if (ev.type === 'tool.execution_complete' && d.toolCallId) {
          const started = toolStartTimes.get(d.toolCallId);
          const result = d.result || {};
          const output =
            result.detailedContent ||
            result.content ||
            toolOutput.get(d.toolCallId) ||
            (d.success === false ? 'Tool execution was denied or failed.' : '');
          emit.toolEnd({
            id: d.toolCallId,
            output: typeof output === 'string' ? output : JSON.stringify(output),
            isError: d.success === false,
            durationMs: started ? Date.now() - started : null,
          });
          return;
        }

        if (ev.type === 'session.usage_checkpoint') {
          lastUsage = {
            promptTokens: d.prompt_tokens ?? null,
            cachedTokens: d.cache_read ?? null,
            premiumRequests: d.totalPremiumRequests ?? null,
            totalNanoAiu: d.totalNanoAiu ?? null,
          };
          return;
        }

        if (ev.type === 'result') {
          emit.meta({
            durationMs: Date.now() - startedAt,
            usage: lastUsage,
          });
          if (ev.exitCode && ev.exitCode !== 0) {
            emit.error(`Copilot exited with code ${ev.exitCode}`);
          }
        }
      },
      (rawLine) => {
        if (rawLine.trim()) emit.log(rawLine, 'stdout');
      },
    );

    return { proc };
  },
};
