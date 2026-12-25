/**
 * Read-only External Session Discovery & Lazy Importer.
 * Scans native session stores on this host (Antigravity, Claude Code, Codex, Pi)
 * without ever mutating external files, so users can view and resume any
 * external session inside Elsewhere.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function parseFileUri(uri) {
  if (!uri || typeof uri !== 'string') return '';
  const first = uri.split(/[\n,]/)[0].trim();
  if (first.startsWith('file://')) {
    try {
      return decodeURIComponent(new URL(first).pathname);
    } catch {
      return first.slice('file://'.length);
    }
  }
  return first.startsWith('/') ? first : '';
}

function safeParseJsonLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function readHeadAndTailLines(filePath, maxLines = 40) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return [];
    const fd = fs.openSync(filePath, 'r');
    try {
      const readSize = Math.min(stat.size, 65536);
      const buf = Buffer.alloc(readSize);
      fs.readSync(fd, buf, 0, readSize, 0);
      return buf.toString('utf8').split('\n').filter(Boolean).slice(0, maxLines);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
}

function walkJsonlFiles(rootDir, { maxDepth = 4, skipSubagents = true } = {}) {
  const out = [];
  if (!fs.existsSync(rootDir)) return out;
  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (skipSubagents && ent.isDirectory() && ent.name === 'subagents') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
        try {
          const st = fs.statSync(full);
          out.push({ path: full, mtimeMs: st.mtimeMs, size: st.size });
        } catch {}
      }
    }
  }
  walk(rootDir, 0);
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function discoverAntigravitySessions({ homeDir = os.homedir(), limit = 30 } = {}) {
  const dbPath = path.join(homeDir, '.gemini', 'antigravity', 'conversation_summaries.db');
  if (!fs.existsSync(dbPath)) return [];
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare(`
      SELECT conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status, project_id
      FROM conversation_summaries
      WHERE (parent_conversation_id IS NULL OR parent_conversation_id = '')
      ORDER BY last_modified_time DESC
      LIMIT ?
    `).all(limit);

    return rows.map((r) => {
      const updatedAt = Date.parse(String(r.last_modified_time || '')) || Date.now();
      const cwd = parseFileUri(r.workspace_uris) || homeDir;
      const title = String(r.title || r.preview || '').trim() || `Antigravity ${String(r.conversation_id).slice(0, 8)}`;
      return {
        source: 'antigravity',
        cli: 'antigravity',
        externalId: String(r.conversation_id),
        title: title.slice(0, 80),
        preview: String(r.preview || '').slice(0, 160),
        cwd,
        updatedAt,
        messageCount: Number(r.step_count || 0),
        status: String(r.status || 'IDLE').replace(/^CASCADE_RUN_STATUS_/, '').toLowerCase(),
        filePath: null,
        resumable: true,
      };
    });
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch {}
  }
}

export function discoverClaudeSessions({ homeDir = os.homedir(), limit = 30 } = {}) {
  const root = path.join(homeDir, '.claude', 'projects');
  const files = walkJsonlFiles(root, { maxDepth: 3, skipSubagents: true }).slice(0, limit * 2);
  const results = [];
  for (const f of files) {
    if (results.length >= limit) break;
    const lines = readHeadAndTailLines(f.path, 30);
    let sessionId = path.basename(f.path, '.jsonl');
    let cwd = '';
    let firstPrompt = '';
    for (const line of lines) {
      const obj = safeParseJsonLine(line);
      if (!obj) continue;
      if (obj.sessionId) sessionId = obj.sessionId;
      if (!cwd && obj.attachment?.snapshot?.workingDirectory) {
        cwd = obj.attachment.snapshot.workingDirectory;
      }
      if (!cwd && typeof obj.cwd === 'string' && obj.cwd) {
        cwd = obj.cwd;
      }
      if (!firstPrompt && obj.type === 'user' && obj.message) {
        const c = obj.message.content;
        if (typeof c === 'string' && c.trim()) firstPrompt = c.trim();
        else if (Array.isArray(c)) {
          const txt = c.map((x) => (typeof x === 'string' ? x : x?.text || '')).join(' ').trim();
          if (txt) firstPrompt = txt;
        }
      }
      if (!firstPrompt && obj.type === 'queue-operation' && typeof obj.content === 'string' && obj.content.trim()) {
        firstPrompt = obj.content.trim();
      }
    }
    results.push({
      source: 'claude',
      cli: 'claude',
      externalId: sessionId,
      title: (firstPrompt || `Claude ${sessionId.slice(0, 8)}`).replace(/\s+/g, ' ').slice(0, 80),
      preview: firstPrompt.replace(/\s+/g, ' ').slice(0, 160),
      cwd: cwd || homeDir,
      updatedAt: Math.round(f.mtimeMs),
      messageCount: lines.length,
      status: 'idle',
      filePath: f.path,
      resumable: true,
    });
  }
  return results;
}

export function discoverPiSessions({ homeDir = os.homedir(), limit = 30 } = {}) {
  const root = path.join(homeDir, '.pi', 'agent', 'sessions');
  const files = walkJsonlFiles(root, { maxDepth: 3 }).slice(0, limit * 2);
  const results = [];
  for (const f of files) {
    if (results.length >= limit) break;
    const lines = readHeadAndTailLines(f.path, 30);
    let sessionId = path.basename(f.path, '.jsonl');
    let cwd = '';
    let model = '';
    let firstPrompt = '';
    for (const line of lines) {
      const obj = safeParseJsonLine(line);
      if (!obj) continue;
      if (obj.type === 'session') {
        if (obj.id) sessionId = obj.id;
        if (obj.cwd) cwd = obj.cwd;
      }
      if (obj.type === 'model_change' && obj.modelId) {
        model = obj.modelId;
      }
      if (!firstPrompt && obj.type === 'message' && obj.message?.role === 'user') {
        const c = obj.message.content;
        if (typeof c === 'string') firstPrompt = c.trim();
        else if (Array.isArray(c)) {
          firstPrompt = c.map((x) => x?.text || '').join(' ').trim();
        }
      }
    }
    results.push({
      source: 'pi',
      cli: 'pi',
      externalId: sessionId,
      model: model || undefined,
      title: (firstPrompt || `Pi ${sessionId.slice(0, 8)}`).replace(/\s+/g, ' ').slice(0, 80),
      preview: firstPrompt.replace(/\s+/g, ' ').slice(0, 160),
      cwd: cwd || homeDir,
      updatedAt: Math.round(f.mtimeMs),
      messageCount: lines.length,
      status: 'idle',
      filePath: f.path,
      resumable: true,
    });
  }
  return results;
}

export function discoverCodexSessions({ homeDir = os.homedir(), limit = 30 } = {}) {
  const root = path.join(homeDir, '.codex', 'sessions');
  const files = walkJsonlFiles(root, { maxDepth: 5 }).slice(0, limit * 2);
  const results = [];
  for (const f of files) {
    if (results.length >= limit) break;
    const lines = readHeadAndTailLines(f.path, 30);
    let threadId = path.basename(f.path, '.jsonl');
    let cwd = '';
    let firstPrompt = '';
    for (const line of lines) {
      const obj = safeParseJsonLine(line);
      if (!obj) continue;
      if (obj.thread_id) threadId = obj.thread_id;
      if (obj.payload?.id && obj.type === 'session_meta') threadId = obj.payload.id;
      if (!cwd && (obj.cwd || obj.payload?.cwd)) cwd = obj.cwd || obj.payload.cwd;
      if (!firstPrompt && obj.type === 'response_item' && obj.payload?.role === 'user') {
        const c = obj.payload.content;
        if (Array.isArray(c)) firstPrompt = c.map((x) => x?.text || '').join(' ').trim();
      }
    }
    results.push({
      source: 'codex',
      cli: 'codex',
      externalId: threadId,
      title: (firstPrompt || `Codex ${threadId.slice(0, 8)}`).replace(/\s+/g, ' ').slice(0, 80),
      preview: firstPrompt.replace(/\s+/g, ' ').slice(0, 160),
      cwd: cwd || homeDir,
      updatedAt: Math.round(f.mtimeMs),
      messageCount: lines.length,
      status: 'idle',
      filePath: f.path,
      resumable: true,
    });
  }
  return results;
}

export function discoverExternalSessions({
  sources = ['antigravity', 'claude', 'codex', 'pi'],
  limit = 40,
  query = '',
  homeDir = os.homedir(),
} = {}) {
  const wanted = new Set(sources);
  const perSourceLimit = Math.max(15, limit);
  const agy = wanted.has('antigravity') ? discoverAntigravitySessions({ homeDir, limit: perSourceLimit }) : [];
  const claude = wanted.has('claude') ? discoverClaudeSessions({ homeDir, limit: perSourceLimit }) : [];
  const codex = wanted.has('codex') ? discoverCodexSessions({ homeDir, limit: perSourceLimit }) : [];
  const pi = wanted.has('pi') ? discoverPiSessions({ homeDir, limit: perSourceLimit }) : [];

  let all = [...agy, ...claude, ...codex, ...pi];
  const q = String(query || '').trim().toLowerCase();
  if (q) {
    all = all.filter((s) =>
      s.title.toLowerCase().includes(q)
      || s.cwd.toLowerCase().includes(q)
      || s.source.toLowerCase().includes(q)
      || s.externalId.toLowerCase().includes(q)
    );
  }
  all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  return {
    sessions: all.slice(0, limit),
    counts: {
      antigravity: agy.length,
      claude: claude.length,
      codex: codex.length,
      pi: pi.length,
    },
  };
}

export function extractTranscriptPreview(filePath, source, maxMessages = 20) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    const msgs = [];
    for (const line of lines) {
      const obj = safeParseJsonLine(line);
      if (!obj) continue;
      if (source === 'claude') {
        if (obj.type === 'user' && obj.message) {
          const text = typeof obj.message.content === 'string'
            ? obj.message.content
            : Array.isArray(obj.message.content)
              ? obj.message.content.map((c) => c?.text || '').filter(Boolean).join('\n')
              : '';
          if (text.trim()) msgs.push({ role: 'user', text: text.trim().slice(0, 4000), timestamp: Date.parse(obj.timestamp) || Date.now() });
        } else if (obj.type === 'assistant' && Array.isArray(obj.message?.content)) {
          const text = obj.message.content.filter((c) => c?.type === 'text').map((c) => c.text || '').join('\n');
          if (text.trim()) msgs.push({ role: 'assistant', text: text.trim().slice(0, 4000), timestamp: Date.parse(obj.timestamp) || Date.now() });
        }
      } else if (source === 'pi' && obj.type === 'message' && obj.message) {
        const role = obj.message.role;
        if (role === 'user' || role === 'assistant') {
          const c = obj.message.content;
          const text = typeof c === 'string'
            ? c
            : Array.isArray(c)
              ? c.filter((x) => x?.type === 'text').map((x) => x.text || '').join('\n')
              : '';
          if (text.trim()) msgs.push({ role, text: text.trim().slice(0, 4000), timestamp: Date.parse(obj.timestamp) || Date.now() });
        }
      }
    }
    return msgs.slice(-maxMessages);
  } catch {
    return [];
  }
}
