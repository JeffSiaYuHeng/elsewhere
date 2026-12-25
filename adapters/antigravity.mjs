import { spawn } from 'node:child_process';
import {
  resolveBin,
  attachJsonLines,
  buildChildEnv,
  buildBrowserEnv,
} from './base.mjs';

const ANTIGRAVITY_MODELS = [
  { id: 'flash', name: 'Gemini Flash (Default)', reasoning: true },
  { id: 'pro', name: 'Gemini Pro', reasoning: true },
  { id: 'flash_lite', name: 'Gemini Flash Lite', reasoning: false },
];

export const antigravityAdapter = {
  id: 'antigravity',
  label: 'Antigravity',
  description: 'Google Antigravity CLI (agy stream-json)',
  transport: 'cli-stream-json',
  defaultModel: 'flash',
  defaultThinking: 'medium',
  capabilities: {
    models: true,
    thinking: ['none', 'low', 'medium', 'high'],
    sessionResume: true,
    tools: true,
    logs: true,
    interactiveInput: false,
    interactiveApproval: false,
    rewind: true,
    attachments: false,
    stop: 'cancel',
  },

  isAvailable() {
    return Boolean(resolveBin('agy', process.env.AGY_BIN));
  },

  getDefaultModel() {
    return 'flash';
  },

  getDefaultThinking() {
    return 'medium';
  },

  getModels() {
    return ANTIGRAVITY_MODELS;
  },

  rewindSession(session) {
    if (session.adapterState) session.adapterState.providerSessionId = null;
    session.providerSessionId = null;
    return { ok: true, reset: true };
  },

  runTurn({ session, prompt, emit, runToken, permissionMode = 'auto' }) {
    const bin = resolveBin('agy', process.env.AGY_BIN);
    if (!bin) throw new Error('agy binary not found in PATH');

    const browserEnv = buildBrowserEnv(session, runToken);
    const args = ['--output-format', 'stream-json'];

    if (session.model) {
      args.push('--model', session.model);
    }
    if (session.thinking && ['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(session.thinking)) {
      args.push('--effort', session.thinking);
    }
    if (permissionMode === 'full') {
      args.push('--dangerously-skip-permissions');
    } else if (permissionMode === 'auto') {
      args.push('--mode', 'auto');
    } else {
      args.push('--mode', 'plan');
    }
    if (session.adapterState?.providerSessionId) {
      args.push('--resume', session.adapterState.providerSessionId);
    }
    args.push(`-p=${prompt}`);

    const proc = spawn(bin, args, {
      cwd: session.cwd,
      env: buildChildEnv(browserEnv),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const startedAt = Date.now();
    let streamedText = false;

    attachJsonLines(
      proc.stdout,
      (ev) => {
        if (!ev || typeof ev !== 'object') return;

        const convId = ev.conversation_id || ev.result?.conversation_id;
        if (convId) {
          emit.meta({ providerSessionId: convId });
        }

        // Streaming text / thinking deltas (forward-compatible with agy stream-json event shapes)
        if (ev.event === 'text_delta' || ev.type === 'text_delta') {
          const chunk = ev.text || ev.delta || '';
          if (chunk) {
            if (!streamedText) { emit.textStart(); streamedText = true; }
            emit.textDelta(chunk);
          }
          return;
        }
        if (ev.event === 'thinking_delta' || ev.type === 'thinking_delta') {
          const chunk = ev.thinking || ev.delta || ev.text || '';
          if (chunk) emit.thinkingDelta(chunk);
          return;
        }
        if (ev.event === 'tool_start' || ev.event === 'tool_call') {
          emit.toolStart({
            id: ev.id || ev.tool_call_id || `agy-tool-${Date.now()}`,
            name: ev.name || ev.tool || 'tool',
            args: ev.args || ev.arguments || {},
          });
          return;
        }
        if (ev.event === 'tool_end' || ev.event === 'tool_result') {
          emit.toolEnd({
            id: ev.id || ev.tool_call_id || '',
            output: typeof ev.output === 'string' ? ev.output : JSON.stringify(ev.output || ev.result || ''),
            isError: Boolean(ev.is_error || ev.error),
            durationMs: ev.duration_ms || null,
          });
          return;
        }

        if (ev.event === 'result' && ev.result) {
          const r = ev.result;
          if (r.status === 'ERROR' || r.error) {
            emit.error(String(r.error || 'Antigravity execution error'));
          } else if (r.response && !streamedText) {
            emit.textStart();
            emit.textDelta(String(r.response));
            emit.textEnd();
            streamedText = true;
          } else if (streamedText) {
            emit.textEnd();
          }
          emit.meta({
            durationMs: typeof r.duration_seconds === 'number'
              ? Math.round(r.duration_seconds * 1000)
              : (Date.now() - startedAt),
            usage: r.usage || null,
          });
        }
      },
      (rawLine) => emit.log(rawLine, 'stdout'),
    );

    return { proc };
  },
};
