import test from 'node:test';
import assert from 'node:assert/strict';
import { createMcpHandler, ELSEWHERE_MCP_TOOLS, MCP_PROTOCOL_VERSION } from '../server/mcp.mjs';

function makeMockHandler() {
  const sessions = new Map([
    ['s-1', { id: 's-1', title: 'Existing Session', cwd: '/tmp/repo', cli: 'codex', model: 'gpt-5.4', running: false, updatedAt: 1000 }],
  ]);
  const calls = [];

  const handler = createMcpHandler({
    publicOrigin: 'https://elsewhere.example.ts.net:8445',
    listAdapters: () => [{ id: 'codex', label: 'Codex' }, { id: 'claude', label: 'Claude Code' }],
    getDefaultAdapterId: () => 'codex',
    listSessions: ({ limit, activeOnly }) => {
      let arr = Array.from(sessions.values());
      if (activeOnly) arr = arr.filter((s) => s.running);
      return arr.slice(0, limit);
    },
    getSession: (id, { detailed } = {}) => {
      const s = sessions.get(id);
      if (!s) return null;
      return detailed ? { ...s, latestAssistantText: 'Done!' } : s;
    },
    createSession: async (opts) => {
      calls.push({ fn: 'createSession', opts });
      const s = { id: 's-new', title: opts.title, cwd: opts.cwd || '/tmp', cli: opts.cli || 'codex', model: opts.model || 'default', running: false };
      sessions.set(s.id, s);
      return s;
    },
    startRun: async (session, prompt, opts) => {
      calls.push({ fn: 'startRun', sessionId: session.id, prompt, opts });
      session.running = true;
      return { runId: 'run-42' };
    },
    abortSessionRun: async (sid) => {
      calls.push({ fn: 'abortSessionRun', sid });
      return sessions.has(sid) ? { ok: true, alreadyFinished: false } : { ok: false, error: 'not found' };
    },
    getMissionSnapshot: () => ({ summary: { running: 1, attention: 0 }, cards: [] }),
    requestApproval: async (opts) => {
      calls.push({ fn: 'requestApproval', opts });
      return { approvalId: 'app-1', sessionId: 's-1', decision: 'allow_once' };
    },
    browserOpen: async ({ url, sessionId }) => {
      calls.push({ fn: 'browserOpen', url, sessionId });
      return { sessionId: sessionId || 's-browser', url, title: 'Login Page', takeoverActive: false };
    },
    browserAction: async ({ sessionId, action, args }) => {
      calls.push({ fn: 'browserAction', sessionId, action, args });
      return { sessionId, action, ok: true };
    },
    browserClose: async (sid) => {
      calls.push({ fn: 'browserClose', sid });
      return { ok: true, sessionId: sid };
    },
  });

  return { handler, calls };
}

test('MCP initialize, ping, notifications, and tools/list', async () => {
  const { handler } = makeMockHandler();

  const init = await handler.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(init.result.protocolVersion, MCP_PROTOCOL_VERSION);
  assert.equal(init.result.serverInfo.name, 'elsewhere');

  const notif = await handler.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notif, null);

  const ping = await handler.handleMessage({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.deepEqual(ping.result, {});

  const list = await handler.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  assert.equal(list.result.tools.length, ELSEWHERE_MCP_TOOLS.length);
  assert.ok(list.result.tools.some((t) => t.name === 'elsewhere_run_task'));
  assert.ok(list.result.tools.some((t) => t.name === 'elsewhere_browser_open'));
});

test('MCP tools/call list adapters, sessions, run task, get task, abort', async () => {
  const { handler, calls } = makeMockHandler();

  const adaptersRes = await handler.handleMessage({
    jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'elsewhere_list_adapters', arguments: {} },
  });
  const adaptersData = JSON.parse(adaptersRes.result.content[0].text);
  assert.equal(adaptersData.defaultAdapter, 'codex');
  assert.equal(adaptersData.adapters.length, 2);

  const runRes = await handler.handleMessage({
    jsonrpc: '2.0', id: 11, method: 'tools/call',
    params: { name: 'elsewhere_run_task', arguments: { prompt: 'Fix tests', cli: 'claude', cwd: '/tmp/app', use_worktree: true } },
  });
  const runData = JSON.parse(runRes.result.content[0].text);
  assert.equal(runData.ok, true);
  assert.equal(runData.sessionId, 's-new');
  assert.equal(runData.runId, 'run-42');
  assert.equal(runData.url, 'https://elsewhere.example.ts.net:8445/#s=s-new');
  assert.equal(calls[0].opts.useWorktree, true);

  const getRes = await handler.handleMessage({
    jsonrpc: '2.0', id: 12, method: 'tools/call',
    params: { name: 'elsewhere_get_task', arguments: { session_id: 's-new' } },
  });
  const getData = JSON.parse(getRes.result.content[0].text);
  assert.equal(getData.latestAssistantText, 'Done!');
  assert.match(getData.takeover_url, /#s=s-new&browser=1$/);

  const abortRes = await handler.handleMessage({
    jsonrpc: '2.0', id: 13, method: 'tools/call',
    params: { name: 'elsewhere_abort_task', arguments: { session_id: 's-new' } },
  });
  assert.equal(JSON.parse(abortRes.result.content[0].text).ok, true);
});

test('MCP browser tools and error handling', async () => {
  const { handler } = makeMockHandler();

  const openRes = await handler.handleMessage({
    jsonrpc: '2.0', id: 20, method: 'tools/call',
    params: { name: 'elsewhere_browser_open', arguments: { url: 'https://example.com' } },
  });
  const openData = JSON.parse(openRes.result.content[0].text);
  assert.equal(openData.sessionId, 's-browser');
  assert.match(openData.takeover_url, /#s=s-browser&browser=1$/);

  const actRes = await handler.handleMessage({
    jsonrpc: '2.0', id: 21, method: 'tools/call',
    params: { name: 'elsewhere_browser_action', arguments: { session_id: 's-browser', action: 'request_takeover', args: { reason: '2FA' } } },
  });
  assert.equal(JSON.parse(actRes.result.content[0].text).ok, true);

  const missingPrompt = await handler.handleMessage({
    jsonrpc: '2.0', id: 22, method: 'tools/call',
    params: { name: 'elsewhere_run_task', arguments: {} },
  });
  assert.equal(missingPrompt.result.isError, true);

  const unknownTool = await handler.handleMessage({
    jsonrpc: '2.0', id: 23, method: 'tools/call',
    params: { name: 'nonexistent_tool', arguments: {} },
  });
  assert.equal(unknownTool.result.isError, true);
});
