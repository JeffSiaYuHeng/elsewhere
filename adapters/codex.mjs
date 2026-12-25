import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  resolveBin,
  attachJsonLines,
  buildChildEnv,
  buildBrowserEnv,
  BROWSER_MCP_PATH,
} from './base.mjs';

const FALLBACK_CODEX_MODELS = [
  { id: 'default', name: 'Codex Default', reasoning: true },
  { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', reasoning: true },
  { id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol', reasoning: true },
  { id: 'gpt-6.2-astra', name: 'GPT-6.2-Astra', reasoning: true },
  { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', reasoning: true },
  { id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol', reasoning: true },
  { id: 'gpt-6-astra', name: 'GPT-6-Astra', reasoning: true },
  { id: 'gpt-6-sol', name: 'GPT-6-Sol', reasoning: true },
  { id: 'gpt-6-luna', name: 'GPT-6-Luna', reasoning: true },
  { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna', reasoning: true },
];

function loadCodexModels() {
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const cachePath = path.join(codexHome, 'models_cache.json');
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    const list = Array.isArray(raw?.models) ? raw.models : [];
    const visible = list
      .filter((m) => m?.slug && m.visibility === 'list' && m.supported_in_api !== false)
      .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999))
      .map((m) => ({
        id: m.slug,
        name: m.display_name || m.slug,
        reasoning: Array.isArray(m.supported_reasoning_levels)
          ? m.supported_reasoning_levels.length > 0
          : true,
      }));
    if (visible.length > 0) {
      return [{ id: 'default', name: 'Codex Default', reasoning: true }, ...visible];
    }
  } catch {
    // Fall back to static list if models_cache.json is missing or unreadable
  }
  return FALLBACK_CODEX_MODELS;
}

export const codexAdapter = {
  id: 'codex',
  label: 'Codex',
  description: 'OpenAI Codex CLI',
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
    return Boolean(resolveBin('codex', process.env.CODEX_BIN));
  },

  getModels() {
    return loadCodexModels();
  },

  getDefaultModel() {
    return 'default';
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
    const bin = resolveBin('codex', process.env.CODEX_BIN);
    if (!bin) throw new Error('codex binary not found in PATH');

    const browserEnv = buildBrowserEnv(session, runToken);
    const args = [
      'exec',
      ...(permissionMode === 'full'
        ? ['--dangerously-bypass-approvals-and-sandbox']
        : permissionMode === 'auto'
          ? ['--approve-for-me']
          : ['-s', 'read-only']),
      '-c', `mcp_servers.workbench_browser.command=${JSON.stringify(process.execPath)}`,
      '-c', `mcp_servers.workbench_browser.args=${JSON.stringify([BROWSER_MCP_PATH])}`,
      '-c', 'mcp_servers.workbench_browser.env_vars=["WB_RUN_TOKEN","WB_SESSION_ID","WB_API_BASE"]',
    ];
    if (session.adapterState?.providerSessionId) {
      args.push('resume', session.adapterState.providerSessionId);
    }
    args.push('--json', '--skip-git-repo-check');
    if (session.model && session.model !== 'default') {
      args.push('-m', session.model);
    }
    args.push(prompt);

    const proc = spawn(bin, args, {
      cwd: session.cwd,
      env: buildChildEnv(browserEnv),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const startedAt = Date.now();

    attachJsonLines(
      proc.stdout,
      (ev) => {
        if (!ev || typeof ev !== 'object') return;

        if (ev.type === 'thread.started' && ev.thread_id) {
          emit.meta({ providerSessionId: ev.thread_id });
          return;
        }

        if (ev.type === 'item.started' && ev.item) {
          if (ev.item.type === 'command_execution') {
            emit.toolStart({
              id: ev.item.id,
              name: 'bash',
              args: { command: ev.item.command || '' },
            });
          } else if (ev.item.type === 'mcp_tool_call') {
            emit.toolStart({
              id: ev.item.id,
              name: ev.item.server ? `${ev.item.server}:${ev.item.tool}` : (ev.item.tool || 'mcp_tool'),
              args: ev.item.arguments || {},
            });
          } else if (ev.item.type === 'reasoning') {
            emit.thinkingStart();
          }
          return;
        }

        if (ev.type === 'item.completed' && ev.item) {
          if (ev.item.type === 'reasoning' && ev.item.text) {
            emit.thinkingDelta(ev.item.text);
            emit.thinkingEnd();
          } else if (ev.item.type === 'command_execution') {
            emit.toolEnd({
              id: ev.item.id,
              output: ev.item.aggregated_output || '',
              isError: ev.item.exit_code !== 0,
              durationMs: null,
            });
          } else if (ev.item.type === 'mcp_tool_call') {
            const textParts = Array.isArray(ev.item.result?.content)
              ? ev.item.result.content.map((c) => c?.text || '').filter(Boolean).join('\n')
              : (ev.item.error ? JSON.stringify(ev.item.error) : '');
            emit.toolEnd({
              id: ev.item.id,
              output: textParts,
              isError: ev.item.status === 'failed' || Boolean(ev.item.error),
              durationMs: null,
            });
          } else if (ev.item.type === 'agent_message' && ev.item.text) {
            emit.textStart();
            emit.textDelta(ev.item.text);
            emit.textEnd();
          }
          return;
        }

        if (ev.type === 'turn.completed') {
          emit.meta({
            durationMs: Date.now() - startedAt,
            usage: ev.usage || null,
          });
        }

        if (ev.type === 'error' && ev.message) {
          emit.error(ev.message);
        }
      },
      (rawLine) => emit.log(rawLine, 'stdout'),
    );

    return { proc };
  },
};
