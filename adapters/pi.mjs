import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import {
  resolveBin,
  attachJsonLines,
  buildChildEnv,
  buildBrowserEnv,
  BROWSER_MCP_PATH,
  BROWSER_SKILL_PATH,
} from './base.mjs';

const HOME = os.homedir();
const LOGS_DIR = path.join(HOME, '.pi', 'pi-remote', 'logs');
const PI_MCP_CONFIG = path.join(HOME, '.pi', 'agent', 'mcp.json');
fs.mkdirSync(LOGS_DIR, { recursive: true });

function ensurePiBrowserMcp(browserEnv) {
  try {
    fs.mkdirSync(path.dirname(PI_MCP_CONFIG), { recursive: true });
    let cfg = {};
    if (fs.existsSync(PI_MCP_CONFIG)) {
      cfg = JSON.parse(fs.readFileSync(PI_MCP_CONFIG, 'utf8')) || {};
    }
    if (!cfg.mcpServers) cfg.mcpServers = {};
    cfg.mcpServers['workbench-browser'] = {
      command: process.execPath,
      args: [BROWSER_MCP_PATH],
      env: browserEnv,
    };
    fs.writeFileSync(PI_MCP_CONFIG, JSON.stringify(cfg, null, 2));
  } catch {
    // non-fatal; shell wb-browser remains available
  }
}

function readModels() {
  try {
    const raw = fs.readFileSync(path.join(HOME, '.pi', 'agent', 'models.json'), 'utf8');
    const parsed = JSON.parse(raw);
    const provider = parsed?.providers?.['2mdb'];
    if (provider?.models?.length) {
      return provider.models.map((m) => ({
        id: m.id,
        name: m.name || m.id,
        reasoning: Boolean(m.reasoning),
        imageInput: Array.isArray(m.input) && m.input.includes('image'),
      }));
    }
  } catch {
    // fallback
  }
  return [
    { id: 'najib', name: 'NAJIB Tier (Balanced / Coding)', reasoning: false },
    { id: 'anwar', name: 'ANWAR Tier (Flagship / Auto Failover)', reasoning: true },
    { id: 'mahadir', name: 'MAHADIR Tier (Fast / High-Volume)', reasoning: false },
  ];
}

function readDefaultModel() {
  try {
    const raw = fs.readFileSync(path.join(HOME, '.pi', 'agent', 'settings.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed?.defaultModel) return parsed.defaultModel;
  } catch {
    // fallback
  }
  return 'najib';
}

export const piAdapter = {
  id: 'pi',
  label: 'Pi',
  description: 'Pi Coding Agent (2MDB)',
  transport: 'cli-json',
  capabilities: {
    thinking: ['off', 'low', 'medium', 'high'],
    models: true,
    sessionResume: true,
    stop: 'cancel',
    tools: true,
    attachments: true,
    interactiveInput: false,
    logs: true,
    rewind: true,
  },

  isAvailable() {
    return Boolean(resolveBin('pi', process.env.PI_BIN));
  },

  getModels() {
    return readModels();
  },

  getDefaultModel() {
    return readDefaultModel();
  },

  getDefaultThinking() {
    return 'medium';
  },

  cleanupSession(session) {
    const sf = session.adapterState?.sessionFile || session.sessionFile;
    if (sf) {
      try { fs.unlinkSync(sf); } catch {}
    }
  },

  sessionFileFor(session) {
    return (
      session.adapterState?.sessionFile ||
      session.sessionFile ||
      path.join(LOGS_DIR, `${session.id}.jsonl`)
    );
  },

  /** Byte offset of the session transcript, i.e. where a rewind would truncate to. */
  getRewindPoint(session) {
    const sf = this.sessionFileFor(session);
    try {
      return fs.statSync(sf).size;
    } catch {
      return 0;
    }
  },

  /** Truncate the transcript back to a previously recorded offset. */
  rewindSession(session, { offset } = {}) {
    const sf = this.sessionFileFor(session);
    if (!sf) return { ok: true, skipped: true };
    if (!Number.isFinite(offset) || offset < 0) return { ok: true, skipped: true };
    if (!fs.existsSync(sf)) return { ok: true };
    const size = fs.statSync(sf).size;
    if (offset >= size) return { ok: true };
    if (offset === 0) {
      fs.unlinkSync(sf);
      session.adapterState.sessionFile = null;
      session.adapterState.providerSessionId = null;
      return { ok: true, reset: true };
    }
    const fd = fs.openSync(sf, 'r+');
    try {
      fs.ftruncateSync(fd, offset);
    } finally {
      fs.closeSync(fd);
    }
    return { ok: true, size: offset };
  },

  runTurn({ session, prompt, emit, runToken, attachments = [], permissionMode = 'full' }) {
    const bin = resolveBin('pi', process.env.PI_BIN);
    if (!bin) throw new Error('pi binary not found in PATH');

    const browserEnv = buildBrowserEnv(session, runToken);
    ensurePiBrowserMcp(browserEnv);

    if (!session.adapterState) session.adapterState = {};
    if (!session.adapterState.sessionFile) {
      session.adapterState.sessionFile = session.sessionFile || path.join(LOGS_DIR, `${session.id}.jsonl`);
    }
    if (!session.adapterState.providerSessionId) {
      session.adapterState.providerSessionId = path.basename(session.adapterState.sessionFile, '.jsonl');
    }
    emit.meta({ providerSessionId: session.adapterState.providerSessionId });

    const imageArgs = (attachments || [])
      .filter((a) => a && typeof a.path === 'string' && a.path)
      .map((a) => `@${a.path}`);

    const args = [
      '-p',
      '--mode', 'json',
      '--session', session.adapterState.sessionFile,
      '--provider', '2mdb',
      '--model', session.model || readDefaultModel(),
      '--thinking', session.thinking || 'medium',
      '--skill', BROWSER_SKILL_PATH,
      ...(permissionMode === 'ask' ? ['--exclude-tools', 'bash,edit,write'] : []),
      '--',
      ...imageArgs,
      prompt,
    ];

    const proc = spawn(bin, args, {
      cwd: session.cwd,
      env: buildChildEnv(buildBrowserEnv(session, runToken)),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    attachJsonLines(
      proc.stdout,
      (ev) => {
        if (!ev || typeof ev !== 'object') return;

        if (ev.type === 'message_update' && ev.assistantMessageEvent) {
          const ame = ev.assistantMessageEvent;
          if (ame.type === 'thinking_start') emit.thinkingStart();
          else if (ame.type === 'thinking_delta' && typeof ame.delta === 'string') emit.thinkingDelta(ame.delta);
          else if (ame.type === 'thinking_end') emit.thinkingEnd();
          else if (ame.type === 'text_start') emit.textStart();
          else if (ame.type === 'text_delta' && typeof ame.delta === 'string') emit.textDelta(ame.delta);
          else if (ame.type === 'text_end') emit.textEnd();
          return;
        }

        if (ev.type === 'tool_execution_start') {
          emit.toolStart({
            id: ev.toolCallId,
            name: ev.toolName || 'tool',
            args: ev.args || {},
          });
          return;
        }

        if (ev.type === 'tool_execution_update') {
          const text = (ev.partialResult?.content || [])
            .filter((c) => c.type === 'text' && typeof c.text === 'string')
            .map((c) => c.text)
            .join('');
          if (text) emit.toolUpdate({ id: ev.toolCallId, output: text });
          return;
        }

        if (ev.type === 'tool_execution_end') {
          const text = (ev.result?.content || [])
            .filter((c) => c.type === 'text' && typeof c.text === 'string')
            .map((c) => c.text)
            .join('');
          emit.toolEnd({
            id: ev.toolCallId,
            output: text,
            isError: Boolean(ev.isError),
            durationMs: typeof ev.durationMs === 'number' ? ev.durationMs : null,
          });
          return;
        }

        if (ev.type === 'message_end' && ev.message?.role === 'assistant') {
          emit.meta({
            responseModel: ev.message.responseModel,
            durationMs: typeof ev.message.durationMs === 'number' ? ev.message.durationMs : null,
            usage: ev.message.usage || null,
            fallbackContent: ev.message.content,
          });
          if (ev.message.errorMessage) emit.error(ev.message.errorMessage);
        }
      },
      (rawLine) => emit.log(rawLine, 'stdout'),
    );

    return { proc };
  },
};
