import { spawn } from 'node:child_process';
import readline from 'node:readline';
import crypto from 'node:crypto';
import {
  resolveBin,
  buildChildEnv,
  buildBrowserEnv,
  BROWSER_MCP_PATH,
} from './base.mjs';

const HANDSHAKE_TIMEOUT_MS = 30_000;
const IDLE_CLOSE_MS = 10 * 60 * 1000;
const MAX_STDERR = 8000;

function pickOption(options, decision) {
  const list = Array.isArray(options) ? options : [];
  const preferred =
    decision === 'approve'
      ? ['allow_once', 'allow_always']
      : ['reject_once', 'reject_always'];
  for (const kind of preferred) {
    const hit = list.find((o) => o && o.kind === kind);
    if (hit) return hit;
  }
  const prefix = decision === 'approve' ? 'allow' : 'reject';
  return list.find((o) => o && String(o.kind || '').startsWith(prefix)) || null;
}

function autoOutcome(options, decision) {
  const chosen = pickOption(options, decision);
  if (!chosen || !chosen.optionId) return { outcome: 'cancelled' };
  return { outcome: 'selected', optionId: chosen.optionId, optionKind: chosen.kind };
}

function renderContent(content) {
  if (!content) return '';
  const items = Array.isArray(content) ? content : [content];
  const out = [];
  for (const item of items) {
    if (!item) continue;
    if (typeof item === 'string') {
      out.push(item);
      continue;
    }
    if (item.type === 'text' && item.text) {
      out.push(item.text);
      continue;
    }
    if (item.type === 'diff') {
      out.push(`--- ${item.path || ''}\n${item.newText || item.oldText || ''}`.trim());
      continue;
    }
    if (item.content) {
      const nested = renderContent(item.content);
      if (nested) out.push(nested);
    }
  }
  return out.filter(Boolean).join('\n').trim();
}

function renderToolOutput(update) {
  const raw = update?.rawOutput;
  if (typeof raw === 'string' && raw.trim()) return raw;
  if (raw && typeof raw === 'object') {
    if (typeof raw.formatted_output === 'string' && raw.formatted_output.trim()) return raw.formatted_output;
    if (typeof raw.stdout === 'string' && raw.stdout.trim()) return raw.stdout;
    try {
      return JSON.stringify(raw, null, 2);
    } catch {}
  }
  return renderContent(update?.content);
}

function isReadOnlyKind(kind) {
  return ['read', 'fetch', 'search', 'think'].includes(String(kind || '').toLowerCase());
}

class AcpConn {
  constructor(session, runToken) {
    this.session = session;
    this.runToken = runToken || '';
    this.proc = null;
    this.dead = false;
    this.startPromise = null;
    this.pending = new Map();
    this.nextId = 1;
    this.turn = null;
    this.acpSessionId = null;
    this.idleTimer = null;
    this.stderrTail = '';
    this.respondedPermissions = new Set();
    this.onExit = null;
    this.initializedResult = null;
  }

  get mcpServers() {
    const browserEnv = buildBrowserEnv(this.session, this.runToken);
    return [
      {
        name: 'workbench-browser',
        command: process.execPath,
        args: [BROWSER_MCP_PATH],
        env: Object.entries(browserEnv).map(([name, value]) => ({ name, value: String(value) })),
      },
    ];
  }

  spawnProcess() {
    const bin = resolveBin('copilot', process.env.COPILOT_BIN);
    if (!bin) throw new Error('copilot binary not found in PATH');
    const proc = spawn(bin, ['--acp', '--stdio'], {
      cwd: this.session.cwd,
      env: buildChildEnv({ ...buildBrowserEnv(this.session, this.runToken) }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = proc;
    proc.on('error', (err) => this.handleExit(err));
    proc.on('exit', (code, signal) => {
      this.handleExit(new Error(`ACP process exited (${code ?? signal ?? 'unknown'})`));
    });
    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      this.stderrTail = `${this.stderrTail}${text}`.slice(-MAX_STDERR);
      if (this.turn) {
        for (const line of text.split('\n')) {
          if (line.trim()) this.turn.emit.log(line, 'stderr');
        }
      }
    });
    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => this.handleLine(line));
  }

  touch() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.turn) this.close();
    }, IDLE_CLOSE_MS);
    this.idleTimer.unref?.();
  }

  ensureSpawned() {
    if (this.proc && !this.dead) return;
    this.dead = false;
    this.spawnProcess();
  }

  async start() {
    this.ensureSpawned();
    if (this.startPromise) return this.startPromise;
    this.startPromise = (async () => {
      const init = await this.request(
        'initialize',
        {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: 'elsewhere', title: 'Elsewhere', version: '1.0.0' },
        },
        HANDSHAKE_TIMEOUT_MS,
      );
      this.initializedResult = init || null;
      await this.openSession();
      this.touch();
    })().catch((err) => {
      this.close();
      throw err;
    });
    return this.startPromise;
  }

  async openSession() {
    const stored = this.session.adapterState?.acpSessionId || null;
    if (stored) {
      try {
        await this.request(
          'session/load',
          { sessionId: stored, cwd: this.session.cwd, mcpServers: this.mcpServers },
          HANDSHAKE_TIMEOUT_MS,
        );
        this.acpSessionId = stored;
        return;
      } catch {
        // The upstream session may be gone after an upgrade; fall through to a new one.
      }
    }
    let created;
    try {
      created = await this.request(
        'session/new',
        { cwd: this.session.cwd, mcpServers: this.mcpServers },
        HANDSHAKE_TIMEOUT_MS,
      );
    } catch (err) {
      if (!this.mcpServers.length) throw err;
      created = await this.request(
        'session/new',
        { cwd: this.session.cwd, mcpServers: [] },
        HANDSHAKE_TIMEOUT_MS,
      );
    }
    const id = created?.sessionId;
    if (!id) throw new Error('ACP session/new returned no sessionId');
    this.acpSessionId = id;
    if (!this.session.adapterState) this.session.adapterState = {};
    this.session.adapterState.acpSessionId = id;
    this.session.adapterState.providerSessionId = id;
  }

  write(msg) {
    if (!this.proc || this.dead) throw new Error('ACP process is not running');
    this.proc.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  request(method, params, timeoutMs = 0) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      let timer = null;
      if (timeoutMs) {
        timer = setTimeout(() => {
          if (this.pending.delete(id)) reject(new Error(`${method} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        timer.unref?.();
      }
      this.pending.set(id, {
        method,
        resolve: (value) => {
          if (timer) clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          if (timer) clearTimeout(timer);
          reject(err);
        },
      });
      try {
        this.write({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        this.pending.delete(id);
        if (timer) clearTimeout(timer);
        reject(err);
      }
    });
  }

  notify(method, params) {
    try {
      this.write({ jsonrpc: '2.0', method, params });
    } catch {}
  }

  respondOnce(id, result) {
    if (this.respondedPermissions.has(id)) return;
    this.respondedPermissions.add(id);
    if (this.respondedPermissions.size > 200) {
      for (const key of this.respondedPermissions) {
        this.respondedPermissions.delete(key);
        if (this.respondedPermissions.size <= 100) break;
      }
    }
    try {
      this.write({ jsonrpc: '2.0', id, result });
    } catch {}
  }

  respondError(id, code, message) {
    try {
      this.write({ jsonrpc: '2.0', id, error: { code, message } });
    } catch {}
  }

  handleLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      this.turn?.emit.log(trimmed.slice(0, 1000), 'stdout');
      return;
    }
    if (msg.id != null && msg.method == null) {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.error) entry.reject(new Error(`${entry.method}: ${msg.error.message || JSON.stringify(msg.error)}`));
      else entry.resolve(msg.result);
      return;
    }
    if (msg.id != null && msg.method != null) {
      this.handleAgentRequest(msg);
      return;
    }
    if (msg.method === 'session/update') {
      this.handleUpdate(msg.params?.update);
      return;
    }
  }

  async handleAgentRequest(msg) {
    const { id, method, params } = msg;
    if (method === 'session/request_permission') {
      await this.handlePermission(id, params || {});
      return;
    }
    this.respondError(id, -32601, `Method not found: ${method}`);
  }

  async handlePermission(id, params) {
    const turn = this.turn;
    const toolCall = params.toolCall || {};
    const options = (Array.isArray(params.options) ? params.options : []).map((o) => ({
      optionId: o.optionId,
      kind: o.kind,
      name: o.name,
    }));

    if (!turn || turn.cancelled) {
      this.respondOnce(id, { outcome: { outcome: 'cancelled' } });
      return;
    }

    let outcome;
    if (turn.permissionMode === 'full') {
      outcome = autoOutcome(options, 'approve');
    } else if (turn.permissionMode === 'auto' && isReadOnlyKind(toolCall.kind)) {
      outcome = autoOutcome(options, 'approve');
    } else {
      try {
        outcome = await turn.requestApproval({
          toolCallId: toolCall.toolCallId,
          title: toolCall.title,
          kind: toolCall.kind,
          name: toolCall.name,
          rawInput: toolCall.rawInput,
          locations: toolCall.locations,
          options,
        });
      } catch {
        outcome = { outcome: 'cancelled' };
      }
    }

    if (turn.cancelled) outcome = { outcome: 'cancelled' };
    if (!outcome || typeof outcome !== 'object' || !['selected', 'cancelled'].includes(outcome.outcome)) {
      outcome = { outcome: 'cancelled' };
    }
    if (outcome.outcome === 'selected' && !options.some((o) => o.optionId === outcome.optionId)) {
      outcome = { outcome: 'cancelled' };
    }
    this.respondOnce(id, { outcome });
  }

  handleUpdate(update) {
    const turn = this.turn;
    if (!turn || !update) return;
    const kind = update.sessionUpdate;

    if (kind === 'agent_message_chunk') {
      const content = update.content;
      if (content?.type === 'text' && content.text) turn.emit.textDelta(content.text);
      return;
    }
    if (kind === 'agent_thought_chunk') {
      const content = update.content;
      if (content?.type === 'text' && content.text) turn.emit.thinkingDelta(content.text);
      return;
    }
    if (kind === 'tool_call') {
      const id = update.toolCallId || crypto.randomUUID();
      if (!turn.tools.has(id)) {
        const block = {
          id,
          name: update.name || update.kind || update.title || 'tool',
          startedAt: Date.now(),
        };
        turn.tools.set(id, block);
        turn.emit.toolStart({
          id,
          name: block.name,
          args: update.rawInput && typeof update.rawInput === 'object' ? update.rawInput : {},
        });
      }
      if (update.status === 'completed' || update.status === 'failed') {
        this.finishTool(turn, id, update);
      }
      return;
    }
    if (kind === 'tool_call_update') {
      const id = update.toolCallId;
      if (!id) return;
      let block = turn.tools.get(id);
      if (!block) {
        block = { id, name: update.name || update.kind || update.title || 'tool', startedAt: Date.now() };
        turn.tools.set(id, block);
        turn.emit.toolStart({
          id,
          name: block.name,
          args: update.rawInput && typeof update.rawInput === 'object' ? update.rawInput : {},
        });
      }
      if (update.status === 'completed' || update.status === 'failed') {
        this.finishTool(turn, id, update);
        return;
      }
      const output = renderToolOutput(update);
      if (output) turn.emit.toolUpdate({ id, output });
      return;
    }
    if (kind === 'usage_update') {
      turn.usage = {
        inputTokens: update.inputTokens ?? update.promptTokens ?? null,
        outputTokens: update.outputTokens ?? update.completionTokens ?? null,
        totalTokens: update.totalTokens ?? null,
        cost: update.cost ?? null,
      };
      return;
    }
  }

  finishTool(turn, id, update) {
    const block = turn.tools.get(id);
    if (!block || block.finished) return;
    block.finished = true;
    const output = renderToolOutput(update);
    turn.emit.toolEnd({
      id,
      output,
      isError: update.status === 'failed' || update.isError === true,
      durationMs: Date.now() - block.startedAt,
    });
  }

  cancelTurn() {
    if (this.turn) this.turn.cancelled = true;
    if (this.acpSessionId) this.notify('session/cancel', { sessionId: this.acpSessionId });
  }

  async prompt({ text, emit, requestApproval, permissionMode }) {
    await this.start();
    if (this.turn) throw new Error('ACP turn already in progress');
    const turn = {
      emit,
      requestApproval,
      permissionMode: permissionMode || 'ask',
      tools: new Map(),
      cancelled: false,
      usage: null,
    };
    this.turn = turn;
    emit.meta({ providerSessionId: this.acpSessionId });
    this.touch();
    try {
      const result = await this.request('session/prompt', {
        sessionId: this.acpSessionId,
        prompt: [{ type: 'text', text }],
      });
      const stopReason = result?.stopReason || 'end_turn';
      emit.thinkingEnd();
      emit.textEnd();
      emit.meta({ durationMs: null, usage: turn.usage });
      if (stopReason === 'refusal') {
        emit.error('Agent refused the request');
      } else if (stopReason === 'max_tokens') {
        emit.error('Response hit the maximum token limit');
      }
      return { stopReason };
    } finally {
      if (this.turn === turn) this.turn = null;
      this.touch();
      this.respondedPermissions.clear();
    }
  }

  handleExit(err) {
    if (this.dead) return;
    this.dead = true;
    this.startPromise = null;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    for (const entry of this.pending.values()) {
      entry.reject(err || new Error('ACP process exited'));
    }
    this.pending.clear();
    this.turn = null;
    this.onExit?.();
  }

  close() {
    this.dead = true;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    try {
      this.proc?.stdin?.end();
    } catch {}
    try {
      this.proc?.kill('SIGTERM');
    } catch {}
    this.onExit?.();
  }
}

const connections = new Map();

function connectionFor(session, runToken) {
  let conn = connections.get(session.id);
  if (conn && (conn.dead || conn.session.cwd !== session.cwd)) {
    conn.close();
    connections.delete(session.id);
    conn = null;
  }
  if (!conn) {
    conn = new AcpConn(session, runToken);
    const sid = session.id;
    conn.onExit = () => {
      if (connections.get(sid) === conn) connections.delete(sid);
    };
    connections.set(session.id, conn);
  }
  conn.runToken = runToken || '';
  return conn;
}

export const copilotAcpAdapter = {
  id: 'copilot-acp',
  label: 'Copilot (ACP)',
  description: 'GitHub Copilot CLI over Agent Client Protocol — remote tool approvals',
  transport: 'acp',
  capabilities: {
    thinking: [],
    models: true,
    sessionResume: true,
    stop: 'cancel',
    tools: true,
    attachments: false,
    interactiveInput: false,
    interactiveApproval: true,
    logs: true,
    rewind: false,
  },

  isAvailable() {
    return Boolean(resolveBin('copilot', process.env.COPILOT_BIN));
  },

  getModels() {
    return [{ id: 'auto', name: 'Auto (ACP server default)' }];
  },

  getDefaultModel() {
    return 'auto';
  },

  getDefaultThinking() {
    return 'off';
  },

  runTurn({ session, prompt, emit, runToken, permissionMode = 'ask', requestApproval }) {
    const conn = connectionFor(session, runToken);
    // Spawn before returning so the server can attach abort/shutdown handling
    // to a real ChildProcess; the handshake continues inside `done`.
    conn.ensureSpawned();
    const proc = conn.proc;
    const done = conn.prompt({
      text: prompt,
      emit,
      permissionMode,
      requestApproval:
        typeof requestApproval === 'function'
          ? requestApproval
          : async () => ({ outcome: 'cancelled' }),
    });
    return {
      proc,
      managed: true,
      done,
      cancel: () => conn.cancelTurn(),
    };
  },

  cleanupSession(session) {
    const conn = connections.get(session.id);
    if (conn) {
      conn.close();
      connections.delete(session.id);
    }
  },

  rewindSession(session) {
    const conn = connections.get(session.id);
    if (conn) {
      conn.close();
      connections.delete(session.id);
    }
    if (session.adapterState) {
      delete session.adapterState.acpSessionId;
      session.adapterState.providerSessionId = null;
    }
    return { ok: true, reset: true };
  },
};
