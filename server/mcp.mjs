/**
 * Elsewhere MCP Server (JSON-RPC 2.0 over Streamable HTTP / Stdio bridge).
 * Exposes task orchestration, worktree delegation, mobile approvals,
 * Mission Control, and takeover-capable Playwright browser sessions
 * so any external agent (Claude Code, Codex, Copilot, Pi, Antigravity)
 * can discover and reuse Elsewhere.
 */

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export const ELSEWHERE_MCP_TOOLS = [
  {
    name: 'elsewhere_list_adapters',
    description: 'List all available coding CLI adapters on this host (pi, claude, codex, copilot, copilot-acp), their models, transport, and capabilities.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'elsewhere_list_sessions',
    description: 'List recent or active Elsewhere sessions with their status, CLI adapter, working directory, and web/mobile URL.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Max sessions to return (default 15).' },
        active_only: { type: 'boolean', description: 'Only return sessions with an active running task.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'elsewhere_run_task',
    description: 'Delegate an asynchronous coding/research task to an Elsewhere CLI adapter on this host. Supports continuing an existing session or spawning an isolated Git worktree for safe parallel work.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Clear task prompt for the delegated agent.' },
        cli: { type: 'string', description: 'Adapter ID (pi, claude, codex, copilot, copilot-acp). Defaults to host default adapter.' },
        cwd: { type: 'string', description: 'Absolute working directory path on host.' },
        model: { type: 'string', description: 'Optional model ID supported by the chosen adapter.' },
        title: { type: 'string', description: 'Short session title shown in Elsewhere UI & mobile notifications.' },
        session_id: { type: 'string', description: 'Optional existing session ID to continue.' },
        use_worktree: { type: 'boolean', description: 'Create an isolated Git worktree for this session (requires cwd to be a Git repo).' },
        branch_name: { type: 'string', description: 'Optional branch name when use_worktree is true.' },
        permission_mode: { type: 'string', enum: ['ask', 'auto', 'full'], description: 'Permission mode for the delegated run (default: auto).' },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'elsewhere_get_task',
    description: 'Inspect the live status, phase, latest assistant text output, tool summary, usage, and pending approvals of an Elsewhere session.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Elsewhere session ID.' },
      },
      required: ['session_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'elsewhere_abort_task',
    description: 'Abort an active running task in an Elsewhere session.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Elsewhere session ID to abort.' },
      },
      required: ['session_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'elsewhere_list_missions',
    description: 'Get the live Mission Control snapshot: running tasks, queued tasks, pending mobile approvals, recent failures, and scheduled cron jobs.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'elsewhere_request_approval',
    description: 'Send a real-time interactive approval request to the user on their Elsewhere mobile/web PWA and wait for their decision before performing a sensitive action.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short summary of the action requiring approval.' },
        detail: { type: 'string', description: 'Detailed preview (command, diff summary, target URL, etc.).' },
        session_id: { type: 'string', description: 'Optional existing session ID to attach this approval to.' },
        cwd: { type: 'string', description: 'Optional working directory context.' },
        kind: { type: 'string', description: 'Category (e.g., shell, deploy, payment, external).' },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'elsewhere_browser_open',
    description: 'Open or reuse a takeover-capable Playwright browser session managed by Elsewhere and navigate to a URL. Returns a takeover_url the user can open on mobile/web to manually complete logins, 2FA, or CAPTCHAs.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Target HTTP(S) URL to open.' },
        session_id: { type: 'string', description: 'Optional existing session ID to reuse its browser context and cookies.' },
        title: { type: 'string', description: 'Optional label when creating a new standalone browser session.' },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'elsewhere_browser_action',
    description: 'Perform an action in an Elsewhere takeover-capable browser session (read, click, fill, wait, verify, screenshot, switch_tab, request_takeover).',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Session ID returned by elsewhere_browser_open.' },
        action: {
          type: 'string',
          enum: ['read', 'click', 'fill', 'wait', 'verify', 'screenshot', 'switch_tab', 'request_takeover'],
          description: 'Browser action to execute.',
        },
        args: {
          type: 'object',
          description: 'Action-specific parameters (e.g. ref, selector, text, value, ms, reason, tabIndex, goal).',
        },
      },
      required: ['session_id', 'action'],
      additionalProperties: false,
    },
  },
  {
    name: 'elsewhere_list_external_sessions',
    description: 'Discover existing sessions from Antigravity, Claude Code, Codex, and Pi on this host so they can be inspected or imported into Elsewhere.',
    inputSchema: {
      type: 'object',
      properties: {
        sources: { type: 'array', items: { type: 'string', enum: ['antigravity', 'claude', 'codex', 'pi'] } },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        query: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'elsewhere_import_session',
    description: 'Import an external Antigravity/Claude/Codex/Pi session into Elsewhere (read-only) so you can view its history and resume it from web/mobile or MCP.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', enum: ['antigravity', 'claude', 'codex', 'pi'] },
        external_id: { type: 'string' },
        title: { type: 'string' },
        cwd: { type: 'string' },
        file_path: { type: 'string' },
      },
      required: ['source', 'external_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'elsewhere_browser_close',
    description: 'Close a Playwright browser session to free host memory once browsing is complete.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Session ID whose browser context should be closed.' },
      },
      required: ['session_id'],
      additionalProperties: false,
    },
  },
];

function okResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function errResult(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function toolPayload(obj, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

export function createMcpHandler(ctx) {
  const {
    publicOrigin,
    listAdapters,
    getDefaultAdapterId,
    listSessions,
    getSession,
    createSession,
    startRun,
    abortSessionRun,
    getMissionSnapshot,
    requestApproval,
    browserOpen,
    browserAction,
    browserClose,
    listExternalSessions,
    importExternalSession,
  } = ctx;

  const sessionUrl = (sid) => `${String(publicOrigin || '').replace(/\/$/, '')}/#s=${encodeURIComponent(sid)}`;
  const takeoverUrl = (sid) => `${String(publicOrigin || '').replace(/\/$/, '')}/#s=${encodeURIComponent(sid)}&browser=1`;

  async function callTool(name, args = {}) {
    switch (name) {
      case 'elsewhere_list_adapters': {
        return toolPayload({
          defaultAdapter: getDefaultAdapterId(),
          adapters: listAdapters(),
        });
      }

      case 'elsewhere_list_sessions': {
        const limit = Math.min(50, Math.max(1, Number(args.limit) || 15));
        const activeOnly = Boolean(args.active_only);
        const items = listSessions({ limit, activeOnly }).map((s) => ({
          ...s,
          url: sessionUrl(s.id),
        }));
        return toolPayload({ count: items.length, sessions: items });
      }

      case 'elsewhere_run_task': {
        const prompt = String(args.prompt || '').trim();
        if (!prompt) return toolPayload({ error: 'prompt is required' }, true);
        let session = args.session_id ? getSession(args.session_id) : null;
        if (args.session_id && !session) {
          return toolPayload({ error: `Session '${args.session_id}' not found` }, true);
        }
        if (!session) {
          session = await createSession({
            title: args.title || prompt.slice(0, 48),
            cwd: args.cwd,
            cli: args.cli || getDefaultAdapterId(),
            model: args.model,
            permissionMode: args.permission_mode || 'auto',
            useWorktree: Boolean(args.use_worktree),
            branchName: args.branch_name,
          });
        }
        const runInfo = await startRun(session, prompt, {
          permissionMode: args.permission_mode || session.permissionMode || 'auto',
        });
        return toolPayload({
          ok: true,
          sessionId: session.id,
          runId: runInfo?.runId || null,
          cli: session.cli,
          model: session.model,
          cwd: session.cwd,
          worktree: session.worktree || null,
          url: sessionUrl(session.id),
        });
      }

      case 'elsewhere_get_task': {
        const sid = String(args.session_id || '').trim();
        if (!sid) return toolPayload({ error: 'session_id is required' }, true);
        const info = getSession(sid, { detailed: true });
        if (!info) return toolPayload({ error: `Session '${sid}' not found` }, true);
        return toolPayload({
          ...info,
          url: sessionUrl(sid),
          takeover_url: takeoverUrl(sid),
        });
      }

      case 'elsewhere_abort_task': {
        const sid = String(args.session_id || '').trim();
        if (!sid) return toolPayload({ error: 'session_id is required' }, true);
        const res = await abortSessionRun(sid);
        return toolPayload(res, !res.ok);
      }

      case 'elsewhere_list_missions': {
        return toolPayload(getMissionSnapshot());
      }

      case 'elsewhere_request_approval': {
        const title = String(args.title || '').trim();
        if (!title) return toolPayload({ error: 'title is required' }, true);
        const outcome = await requestApproval({
          title,
          detail: args.detail || '',
          sessionId: args.session_id || null,
          cwd: args.cwd || null,
          kind: args.kind || 'external',
        });
        return toolPayload(outcome);
      }

      case 'elsewhere_browser_open': {
        const targetUrl = String(args.url || '').trim();
        if (!targetUrl) return toolPayload({ error: 'url is required' }, true);
        const res = await browserOpen({
          url: targetUrl,
          sessionId: args.session_id || null,
          title: args.title || `Browser: ${targetUrl.slice(0, 40)}`,
        });
        return toolPayload({
          ...res,
          takeover_url: takeoverUrl(res.sessionId),
        });
      }

      case 'elsewhere_browser_action': {
        const sid = String(args.session_id || '').trim();
        const action = String(args.action || '').trim();
        if (!sid || !action) return toolPayload({ error: 'session_id and action are required' }, true);
        const res = await browserAction({
          sessionId: sid,
          action,
          args: args.args || {},
        });
        return toolPayload({
          ...res,
          takeover_url: takeoverUrl(sid),
        });
      }

      case 'elsewhere_list_external_sessions': {
        if (typeof listExternalSessions !== 'function') {
          return toolPayload({ error: 'External session discovery not enabled' }, true);
        }
        return toolPayload(listExternalSessions({
          sources: args.sources,
          limit: args.limit || 25,
          query: args.query || '',
        }));
      }

      case 'elsewhere_import_session': {
        if (typeof importExternalSession !== 'function') {
          return toolPayload({ error: 'External session import not enabled' }, true);
        }
        const out = importExternalSession({
          source: args.source,
          externalId: args.external_id,
          title: args.title,
          cwd: args.cwd,
          filePath: args.file_path,
        });
        return toolPayload({
          ok: true,
          alreadyImported: Boolean(out.alreadyImported),
          sessionId: out.session.id,
          cli: out.session.cli,
          title: out.session.title,
          url: sessionUrl(out.session.id),
        });
      }

      case 'elsewhere_browser_close': {
        const sid = String(args.session_id || '').trim();
        if (!sid) return toolPayload({ error: 'session_id is required' }, true);
        const res = await browserClose(sid);
        return toolPayload(res);
      }

      default:
        return toolPayload({ error: `Unknown tool: ${name}` }, true);
    }
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return errResult(null, -32600, 'Invalid JSON-RPC request');
    }
    const { id, method, params } = msg;

    // Notifications (no id) require no response
    if (method === 'notifications/initialized' || (id === undefined && method?.startsWith('notifications/'))) {
      return null;
    }

    try {
      if (method === 'initialize') {
        return okResult(id, {
          protocolVersion: params?.protocolVersion || MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'elsewhere', version: '1.1.0' },
        });
      }
      if (method === 'ping') {
        return okResult(id, {});
      }
      if (method === 'tools/list') {
        return okResult(id, { tools: ELSEWHERE_MCP_TOOLS });
      }
      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        if (!toolName) return errResult(id, -32602, 'Missing params.name');
        const result = await callTool(toolName, toolArgs);
        return okResult(id, result);
      }
      return errResult(id, -32601, `Method not found: ${method}`);
    } catch (err) {
      return errResult(id ?? null, -32603, err?.message || String(err));
    }
  }

  return { handleMessage, tools: ELSEWHERE_MCP_TOOLS };
}
