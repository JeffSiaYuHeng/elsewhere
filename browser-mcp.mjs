#!/usr/bin/env node
/**
 * Unified Stdio MCP Server for the Workbench Built-in Browser.
 * Scoped strictly to the current run via WB_RUN_TOKEN (or WB_SESSION_ID).
 */
import { BROWSER_TOOL_DEFINITIONS } from './browser-tools.mjs';

const API_BASE = process.env.WB_API_BASE || 'http://100.80.13.37:4020';
const RUN_TOKEN = process.env.WB_RUN_TOKEN || '';
const SESSION_ID = process.env.WB_SESSION_ID || '';

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function callBackend(subPath, method = 'GET', body = undefined) {
  if (!RUN_TOKEN && !SESSION_ID) {
    return {
      ok: false,
      error: 'BROWSER_NOT_BOUND',
      message: 'No active workbench run/session bound (WB_RUN_TOKEN / WB_SESSION_ID missing).',
    };
  }
  const url = RUN_TOKEN
    ? `${API_BASE}/api/browser/run/${encodeURIComponent(RUN_TOKEN)}${subPath}`
    : `${API_BASE}/api/sessions/${encodeURIComponent(SESSION_ID)}/browser${subPath}`;

  try {
    const res = await fetch(url, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(RUN_TOKEN ? { 'X-WB-Run-Token': RUN_TOKEN } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: data.error || 'BROWSER_ERROR',
        message: data.message || `HTTP ${res.status}`,
        details: data.details || null,
      };
    }
    return { ok: true, ...data };
  } catch (err) {
    return {
      ok: false,
      error: 'BROWSER_UNAVAILABLE',
      message: `Cannot reach workbench browser backend (${API_BASE}): ${err.message}`,
    };
  }
}

async function executeTool(name, args = {}) {
  switch (name) {
    case 'browser_open':
      if (args.newTab) {
        return callBackend('/action', 'POST', { type: 'new_tab', url: args.url, source: 'agent' });
      }
      return callBackend('/action', 'POST', {
        type: 'navigate',
        url: args.url,
        tabId: args.tabId,
        source: 'agent',
      });

    case 'browser_read': {
      const res = await callBackend('/snapshot', 'POST', { tabId: args.tabId, source: 'agent' });
      if (!res.ok) return res;
      return {
        ok: true,
        tabId: res.snapshot?.tabId,
        url: res.snapshot?.url,
        title: res.snapshot?.title,
        observationVersion: res.snapshot?.observationVersion,
        status: res.browser?.status,
        tabs: res.browser?.tabs,
        lastCheckpoint: res.browser?.lastCheckpoint,
        takeover: res.browser?.takeover,
        headings: res.snapshot?.headings,
        visibleText: res.snapshot?.visibleText,
        elements: res.snapshot?.elements,
      };
    }

    case 'browser_click':
      return callBackend('/action', 'POST', {
        type: 'click',
        target: args.target,
        tabId: args.tabId,
        observationVersion: args.observationVersion,
        precondition: args.precondition,
        waitFor: args.waitFor,
        isCommit: Boolean(args.isCommit),
        label: args.label,
        source: 'agent',
      });

    case 'browser_fill':
      return callBackend('/action', 'POST', {
        type: args.select ? 'select' : 'fill',
        target: args.target,
        value: args.value,
        tabId: args.tabId,
        observationVersion: args.observationVersion,
        precondition: args.precondition,
        source: 'agent',
      });

    case 'browser_wait':
      return callBackend('/action', 'POST', {
        type: 'wait',
        url: args.url,
        text: args.text,
        target: args.target,
        ms: args.ms,
        timeout: args.timeout,
        tabId: args.tabId,
        source: 'agent',
      });

    case 'browser_verify':
      return callBackend('/verify', 'POST', {
        type: args.type,
        expected: args.expected,
        target: args.target,
        tabId: args.tabId,
        recordId: args.recordId,
        stepId: args.stepId,
        source: 'agent',
      });

    case 'browser_switch_tab':
      return callBackend('/action', 'POST', {
        type: 'switch_tab',
        tabId: args.tabId,
        source: 'agent',
      });

    case 'browser_screenshot':
      return callBackend('/action', 'POST', {
        type: 'screenshot',
        tabId: args.tabId,
        source: 'agent',
      });

    case 'browser_request_takeover':
      return callBackend('/takeover', 'POST', {
        reason: args.reason || '需要用户手动操作',
      });

    default:
      return { ok: false, error: 'UNKNOWN_TOOL', message: `Unknown tool: ${name}` };
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', async (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) !== -1) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;

    let req;
    try {
      req = JSON.parse(line);
    } catch {
      continue;
    }

    const id = req.id;
    const method = req.method;

    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'workbench-browser', version: '1.0.0' },
        },
      });
    } else if (method === 'notifications/initialized') {
      // no response needed
    } else if (method === 'tools/list') {
      send({
        jsonrpc: '2.0',
        id,
        result: { tools: BROWSER_TOOL_DEFINITIONS },
      });
    } else if (method === 'tools/call') {
      const { name, arguments: toolArgs } = req.params || {};
      const out = await executeTool(name, toolArgs || {});
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
          isError: !out.ok,
        },
      });
    } else if (id !== undefined) {
      send({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    }
  }
});
