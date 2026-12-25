import crypto from 'node:crypto';
import path from 'node:path';
import { discoverExternalSessions, extractTranscriptPreview } from '../services/discovery.mjs';
import { mergeWorktree, removeWorktree, worktreeStatus } from '../worktree.mjs';
import { STT_MODEL_CATALOG } from '../services/stt.mjs';
import { listProviderCredentials, updateProviderCredential } from '../services/credentials.mjs';

export function buildProjectSpaces(sessionsMap, activeRunsMap) {
  const groups = new Map();
  for (const s of sessionsMap.values()) {
    if (s.archived) continue;
    const root = s.workspaceRoot || s.cwd || 'Unknown';
    let g = groups.get(root);
    if (!g) {
      g = {
        root,
        name: path.basename(root) || root,
        sessionCount: 0,
        runningCount: 0,
        worktreeCount: 0,
        latestUpdatedAt: 0,
        sessions: [],
      };
      groups.set(root, g);
    }
    const running = activeRunsMap.has(s.id);
    g.sessionCount += 1;
    if (running) g.runningCount += 1;
    if (s.worktree) g.worktreeCount += 1;
    if (s.updatedAt > g.latestUpdatedAt) g.latestUpdatedAt = s.updatedAt;
    g.sessions.push({
      id: s.id,
      title: s.title,
      cli: s.cli,
      model: s.model,
      cwd: s.cwd,
      running,
      worktree: s.worktree ? { branch: s.worktree.branch, path: s.worktree.path } : null,
      updatedAt: s.updatedAt,
    });
  }
  const spaces = Array.from(groups.values()).sort((a, b) => b.latestUpdatedAt - a.latestUpdatedAt);
  for (const sp of spaces) {
    sp.sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return spaces;
}

export function createV2RouteHandler({
  sessions,
  activeRuns,
  createSession,
  scheduleSave,
  agentHooks,
  sendJson,
  readBody,
  homeDir,
  getAppSettings,
  updateElsewhereCredentials,
  webPush = null,
}) {
  function importExternalSession({ source, externalId, title, cwd, model, filePath }) {
    const cleanSource = String(source || '').trim();
    const cleanExtId = String(externalId || '').trim();
    if (!cleanSource || !cleanExtId) {
      throw Object.assign(new Error('source and externalId are required'), { status: 400 });
    }

    // Reuse if already imported
    for (const existing of sessions.values()) {
      if (existing.adapterState?.providerSessionId === cleanExtId && existing.cli === cleanSource) {
        return { session: existing, alreadyImported: true };
      }
    }

    const previewMsgs = filePath ? extractTranscriptPreview(filePath, cleanSource, 20) : [];
    const mappedMessages = previewMsgs.map((m) => (
      m.role === 'user'
        ? { id: crypto.randomUUID(), role: 'user', text: m.text, timestamp: m.timestamp }
        : { id: crypto.randomUUID(), role: 'assistant', blocks: [{ type: 'text', text: m.text }], text: m.text, timestamp: m.timestamp }
    ));

    const session = createSession({
      title: title || `[${cleanSource}] ${cleanExtId.slice(0, 12)}`,
      cwd: cwd || homeDir,
      cli: cleanSource,
      model: model || undefined,
      permissionMode: 'auto',
      messages: mappedMessages,
    });
    session.adapterState = {
      ...(session.adapterState || {}),
      providerSessionId: cleanExtId,
      importedFrom: cleanSource,
      importedFilePath: filePath || null,
    };
    session.providerSessionId = cleanExtId;
    scheduleSave();
    return { session, alreadyImported: false };
  }

  async function handle(req, res, { method, pathname, url }) {
    // 0. STT model catalog & Unified Provider / API Key Management
    if (method === 'GET' && pathname === '/api/stt/models') {
      sendJson(res, 200, { models: STT_MODEL_CATALOG });
      return true;
    }

    if (method === 'GET' && pathname === '/api/credentials') {
      const data = listProviderCredentials({
        homeDir,
        elsewhereSettings: typeof getAppSettings === 'function' ? getAppSettings() : null,
      });
      sendJson(res, 200, data);
      return true;
    }

    if (method === 'POST' && pathname === '/api/credentials/test') {
      const body = await readBody(req).catch(() => ({}));
      const stt = typeof getAppSettings === 'function' ? getAppSettings()?.stt : {};
      const baseUrl = String(body.baseUrl || stt?.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const apiKey = String(body.apiKey || stt?.apiKey || '').trim();
      if (!apiKey) {
        sendJson(res, 400, { ok: false, error: 'No API key configured for test' });
        return true;
      }
      try {
        const t0 = Date.now();
        const r = await fetch(`${baseUrl}/models`, {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(8000),
        });
        const latencyMs = Date.now() - t0;
        if (!r.ok) {
          sendJson(res, 200, { ok: false, status: r.status, latencyMs, error: `Upstream HTTP ${r.status}` });
          return true;
        }
        const json = await r.json().catch(() => ({}));
        const count = Array.isArray(json?.data) ? json.data.length : 0;
        sendJson(res, 200, { ok: true, status: r.status, latencyMs, modelCount: count });
      } catch (err) {
        sendJson(res, 200, { ok: false, error: err?.message || 'Connection failed' });
      }
      return true;
    }

    const credMatch = pathname.match(/^\/api\/credentials\/([a-z0-9_-]+)$/);
    if (credMatch && (method === 'PATCH' || method === 'PUT')) {
      const providerId = decodeURIComponent(credMatch[1]);
      const body = await readBody(req).catch(() => ({}));
      try {
        const out = updateProviderCredential(providerId, body, {
          homeDir,
          updateElsewhere: updateElsewhereCredentials,
        });
        const refreshed = listProviderCredentials({
          homeDir,
          elsewhereSettings: typeof getAppSettings === 'function' ? getAppSettings() : null,
        });
        sendJson(res, 200, { ...out, ...refreshed });
      } catch (err) {
        sendJson(res, err.status || 400, { error: err.message });
      }
      return true;
    }

    // 1. Discover external sessions (Antigravity, Claude, Codex, Pi)
    if (method === 'GET' && pathname === '/api/external-sessions') {
      const sourcesParam = url.searchParams.get('sources');
      const sources = sourcesParam
        ? sourcesParam.split(',').map((s) => s.trim()).filter(Boolean)
        : ['antigravity', 'claude', 'codex', 'pi'];
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 40));
      const query = url.searchParams.get('q') || '';
      const discovered = discoverExternalSessions({ sources, limit, query, homeDir });
      // Mark which ones are already imported into Elsewhere
      const importedMap = new Map();
      for (const s of sessions.values()) {
        const pid = s.adapterState?.providerSessionId;
        if (pid) importedMap.set(`${s.cli}:${pid}`, s.id);
      }
      const enriched = discovered.sessions.map((item) => ({
        ...item,
        importedSessionId: importedMap.get(`${item.cli}:${item.externalId}`) || null,
      }));
      sendJson(res, 200, { sessions: enriched, counts: discovered.counts });
      return true;
    }

    // 2. Import an external session into Elsewhere for unified viewing & resuming
    if (method === 'POST' && pathname === '/api/external-sessions/import') {
      const body = await readBody(req).catch(() => ({}));
      try {
        const result = importExternalSession(body);
        sendJson(res, result.alreadyImported ? 200 : 201, {
          ok: true,
          alreadyImported: result.alreadyImported,
          session: {
            ...result.session,
            providerSessionId: result.session.adapterState?.providerSessionId || null,
            running: activeRuns.has(result.session.id),
          },
        });
      } catch (err) {
        sendJson(res, err.status || 400, { error: err.message });
      }
      return true;
    }

    // 3. Project Spaces (Orca/Herdr-style repo grouping)
    if (method === 'GET' && pathname === '/api/spaces') {
      const spaces = buildProjectSpaces(sessions, activeRuns);
      sendJson(res, 200, { spaces });
      return true;
    }

    // 4. Herdr-style external agent state reporting
    if (method === 'GET' && pathname === '/api/agent-states') {
      sendJson(res, 200, { agents: agentHooks.list() });
      return true;
    }
    if (method === 'POST' && pathname === '/api/agent-state') {
      const body = await readBody(req).catch(() => ({}));
      try {
        const record = agentHooks.report(body);
        sendJson(res, 200, { ok: true, agent: record });
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
      return true;
    }

    // 5. Orca-style Worktree Merge & Cleanup lifecycle
    const wtMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/worktree\/(status|merge|cleanup)$/);
    if (wtMatch) {
      const sid = decodeURIComponent(wtMatch[1]);
      const action = wtMatch[2];
      const session = sessions.get(sid);
      if (!session) {
        sendJson(res, 404, { error: 'Session not found' });
        return true;
      }
      if (!session.worktree?.path || !session.worktree?.repoRoot) {
        sendJson(res, 400, { error: 'Session does not have an isolated worktree' });
        return true;
      }
      try {
        if (action === 'status' && method === 'GET') {
          const st = await worktreeStatus(session.worktree.repoRoot, session.worktree.path);
          sendJson(res, 200, { ok: true, worktree: session.worktree, status: st });
          return true;
        }
        if (action === 'merge' && method === 'POST') {
          const body = await readBody(req).catch(() => ({}));
          const out = await mergeWorktree({
            repoRoot: session.worktree.repoRoot,
            worktreePath: session.worktree.path,
            branch: session.worktree.branch,
            commitMessage: body.commitMessage || null,
            deleteAfter: Boolean(body.deleteAfter),
          });
          if (out.cleaned) {
            session.cwd = session.worktree.repoRoot;
            session.worktree = null;
            scheduleSave();
          }
          sendJson(res, 200, out);
          return true;
        }
        if (action === 'cleanup' && method === 'POST') {
          const body = await readBody(req).catch(() => ({}));
          await removeWorktree(session.worktree.repoRoot, session.worktree.path, {
            force: Boolean(body.force),
            deleteBranch: body.deleteBranch !== false ? session.worktree.branch : null,
          });
          session.cwd = session.worktree.repoRoot;
          session.worktree = null;
          scheduleSave();
          sendJson(res, 200, { ok: true, cleaned: true });
          return true;
        }
      } catch (err) {
        sendJson(res, 400, { error: err.message, code: err.code || 'WORKTREE_ERROR' });
        return true;
      }
    }

    // 6. Native PWA Web Push (VAPID)
    if (webPush && method === 'GET' && pathname === '/api/push/vapid-public-key') {
      sendJson(res, 200, webPush.getStatus());
      return true;
    }
    if (webPush && method === 'POST' && pathname === '/api/push/subscribe') {
      const body = await readBody(req).catch(() => ({}));
      try {
        const status = webPush.subscribe(body.subscription || body, req.headers['user-agent'] || '');
        sendJson(res, 200, { ok: true, ...status });
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
      return true;
    }
    if (webPush && method === 'POST' && pathname === '/api/push/unsubscribe') {
      const body = await readBody(req).catch(() => ({}));
      const status = webPush.unsubscribe(body.endpoint || body.subscription?.endpoint || '');
      sendJson(res, 200, { ok: true, ...status });
      return true;
    }
    if (webPush && method === 'POST' && pathname === '/api/push/test') {
      const result = await webPush.sendTest();
      sendJson(res, result.ok ? 200 : 400, result);
      return true;
    }

    return false;
  }

  return { handle, importExternalSession };
}
