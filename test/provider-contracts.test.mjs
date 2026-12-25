import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeAdapter } from '../adapters/claude.mjs';
import { codexAdapter } from '../adapters/codex.mjs';
import { piAdapter } from '../adapters/pi.mjs';
import { copilotAdapter } from '../adapters/copilot.mjs';

function createMockBin(dir, name, lines, exitCode = 0) {
  const scriptPath = path.join(dir, name);
  const body = `#!/usr/bin/env node
const lines = ${JSON.stringify(lines)};
for (const l of lines) {
  process.stdout.write((typeof l === 'string' ? l : JSON.stringify(l)) + '\\n');
}
process.exit(${exitCode});
`;
  fs.writeFileSync(scriptPath, body, { mode: 0o755 });
  return scriptPath;
}

function makeCollector() {
  const events = {
    meta: [],
    thinking: [],
    text: [],
    toolStarts: [],
    toolEnds: [],
    errors: [],
    logs: [],
  };

  const emit = {
    meta: (m) => events.meta.push(m),
    thinkingStart: () => {},
    thinkingDelta: (t) => events.thinking.push(t),
    thinkingEnd: () => {},
    textStart: () => {},
    textDelta: (t) => events.text.push(t),
    textEnd: () => {},
    toolStart: (t) => events.toolStarts.push(t),
    toolUpdate: () => {},
    toolEnd: (t) => events.toolEnds.push(t),
    error: (e) => events.errors.push(e),
    log: (l) => events.logs.push(l),
  };
  return { events, emit };
}

function waitProc(proc) {
  return new Promise((resolve, reject) => {
    proc.on('error', reject);
    proc.on('close', (code) => resolve(code));
  });
}

test('claude adapter parses streaming, tool calls, usage, and tolerates unknown future events', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-claude-'));
  const prev = process.env.CLAUDE_BIN;
  try {
    process.env.CLAUDE_BIN = createMockBin(dir, 'claude', [
      { type: 'system', subtype: 'init', session_id: 'claude-sess-1' },
      { type: 'future_event_v9', payload: { unknown: true } },
      'not-json-diagnostic-line',
      { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'thinking' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Checking...' } } },
      { type: 'stream_event', event: { type: 'content_block_stop' } },
      { type: 'assistant', message: { model: 'claude-sonnet-4-6', content: [{ type: 'tool_use', id: 'tu-1', name: 'Bash', input: { command: 'ls' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: 'README.md', is_error: false }] } },
      { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'All good.' } } },
      { type: 'stream_event', event: { type: 'content_block_stop' } },
      { type: 'result', subtype: 'success', is_error: false, duration_ms: 120, usage: { input_tokens: 100, output_tokens: 20 } },
    ]);

    const { events, emit } = makeCollector();
    const { proc } = claudeAdapter.runTurn({
      session: { id: 's1', cwd: dir, model: 'claude-sonnet-4-6', permissionMode: 'auto' },
      prompt: 'hi',
      emit,
    });
    const code = await waitProc(proc);

    assert.equal(code, 0);
    assert.ok(events.meta.some((m) => m.providerSessionId === 'claude-sess-1'));
    assert.equal(events.thinking.join(''), 'Checking...');
    assert.equal(events.text.join(''), 'All good.');
    assert.equal(events.toolStarts.length, 1);
    assert.equal(events.toolStarts[0].name, 'Bash');
    assert.equal(events.toolEnds.length, 1);
    assert.equal(events.toolEnds[0].output, 'README.md');
    assert.equal(events.errors.length, 0);
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_BIN; else process.env.CLAUDE_BIN = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('codex adapter parses thread_id, reasoning, bash/mcp tool calls, agent_message, and future events', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-codex-'));
  const prev = process.env.CODEX_BIN;
  try {
    process.env.CODEX_BIN = createMockBin(dir, 'codex', [
      { type: 'thread.started', thread_id: 'thr-99' },
      { type: 'future.v2.heartbeat', ts: 12345 },
      { type: 'item.started', item: { id: 'r1', type: 'reasoning' } },
      { type: 'item.completed', item: { id: 'r1', type: 'reasoning', text: 'Planning fix' } },
      { type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'npm test' } },
      { type: 'item.completed', item: { id: 'c1', type: 'command_execution', aggregated_output: 'ok', exit_code: 0 } },
      { type: 'item.started', item: { id: 'm1', type: 'mcp_tool_call', server: 'elsewhere', tool: 'list', arguments: {} } },
      { type: 'item.completed', item: { id: 'm1', type: 'mcp_tool_call', status: 'completed', result: { content: [{ text: 'done' }] } } },
      { type: 'item.completed', item: { id: 'a1', type: 'agent_message', text: 'Tests passed.' } },
      { type: 'turn.completed', usage: { input_tokens: 50, output_tokens: 10 } },
    ]);

    const { events, emit } = makeCollector();
    const { proc } = codexAdapter.runTurn({
      session: { id: 's2', cwd: dir, model: 'gpt-5.4', permissionMode: 'auto' },
      prompt: 'run tests',
      emit,
    });
    const code = await waitProc(proc);

    assert.equal(code, 0);
    assert.ok(events.meta.some((m) => m.providerSessionId === 'thr-99'));
    assert.equal(events.thinking.join(''), 'Planning fix');
    assert.equal(events.text.join(''), 'Tests passed.');
    assert.equal(events.toolStarts.length, 2);
    assert.equal(events.toolStarts[1].name, 'elsewhere:list');
    assert.equal(events.toolEnds.length, 2);
    assert.equal(events.toolEnds[1].output, 'done');
  } finally {
    if (prev === undefined) delete process.env.CODEX_BIN; else process.env.CODEX_BIN = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pi adapter parses json stream events and ignores unknown future types', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-pi-'));
  const prev = process.env.PI_BIN;
  try {
    process.env.PI_BIN = createMockBin(dir, 'pi', [
      { type: 'session', id: 'pi-sess-7' },
      { type: 'unknown_future_event', foo: 'bar' },
      { type: 'message_update', assistantMessageEvent: { type: 'text_start' } },
      { type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Hello from Pi' } },
      { type: 'message_update', assistantMessageEvent: { type: 'text_end' } },
      { type: 'tool_execution_start', toolCallId: 'tc-1', toolName: 'read', args: { path: 'a.txt' } },
      { type: 'tool_execution_end', toolCallId: 'tc-1', isError: false, result: { content: [{ type: 'text', text: 'file contents' }] } },
    ]);

    const { events, emit } = makeCollector();
    const { proc } = piAdapter.runTurn({
      session: { id: 's3', cwd: dir, model: 'default', thinking: 'medium', permissionMode: 'full' },
      prompt: 'read a.txt',
      emit,
    });
    const code = await waitProc(proc);

    assert.equal(code, 0);
    assert.equal(events.text.join(''), 'Hello from Pi');
    assert.equal(events.toolStarts.length, 1);
    assert.equal(events.toolStarts[0].name, 'read');
    assert.equal(events.toolEnds.length, 1);
  } finally {
    if (prev === undefined) delete process.env.PI_BIN; else process.env.PI_BIN = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('copilot adapter tolerates unknown future events and completes cleanly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-copilot-'));
  const prev = process.env.COPILOT_BIN;
  try {
    process.env.COPILOT_BIN = createMockBin(dir, 'copilot', [
      { type: 'future_event_type', data: 123 },
      { type: 'assistant.message', data: { content: 'Copilot reply' } },
    ]);

    const { events, emit } = makeCollector();
    const { proc } = copilotAdapter.runTurn({
      session: { id: 's4', cwd: dir, model: 'claude-sonnet-4.5', permissionMode: 'auto' },
      prompt: 'hello',
      emit,
    });
    const code = await waitProc(proc);

    assert.equal(code, 0);
    assert.equal(events.errors.length, 0);
  } finally {
    if (prev === undefined) delete process.env.COPILOT_BIN; else process.env.COPILOT_BIN = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

import { antigravityAdapter } from '../adapters/antigravity.mjs';

test('antigravity adapter parses stream-json result, conversation_id, and tolerates unknown events', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-agy-'));
  const prev = process.env.AGY_BIN;
  try {
    process.env.AGY_BIN = createMockBin(dir, 'agy', [
      { event: 'future_agy_event', payload: 1 },
      { event: 'result', result: { conversation_id: 'agy-999', status: 'OK', response: 'Ready from Antigravity', duration_seconds: 1.2, usage: { total_tokens: 42 } } },
    ]);

    const { events, emit } = makeCollector();
    const { proc } = antigravityAdapter.runTurn({
      session: { id: 's5', cwd: dir, model: 'flash', thinking: 'medium', permissionMode: 'auto' },
      prompt: 'hi agy',
      emit,
    });
    const code = await waitProc(proc);

    assert.equal(code, 0);
    assert.ok(events.meta.some((m) => m.providerSessionId === 'agy-999'));
    assert.equal(events.text.join(''), 'Ready from Antigravity');
    assert.equal(events.errors.length, 0);
  } finally {
    if (prev === undefined) delete process.env.AGY_BIN; else process.env.AGY_BIN = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
