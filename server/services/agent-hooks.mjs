/**
 * Herdr-inspired External Agent State Registry.
 * Allows external terminal agents (Claude Code, Codex, Agy, Pi, tmux panes)
 * to report live state (working / idle / blocked / waiting_approval) into
 * Elsewhere's Mission Control without needing to be spawned by Elsewhere.
 */
const VALID_STATES = new Set(['working', 'idle', 'blocked', 'waiting_approval', 'done', 'error']);

export class AgentHookRegistry {
  constructor({ ttlMs = 15 * 60 * 1000 } = {}) {
    this.ttlMs = ttlMs;
    this.agents = new Map(); // id -> record
  }

  report({ id, agent = 'cli', state = 'working', title = '', cwd = '', detail = '', sessionId = null, now = Date.now() } = {}) {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw new Error('id is required');
    const cleanState = VALID_STATES.has(state) ? state : 'working';
    const existing = this.agents.get(cleanId);
    const record = {
      id: cleanId,
      agent: String(agent || existing?.agent || 'cli').slice(0, 40),
      state: cleanState,
      title: String(title || existing?.title || cleanId).slice(0, 120),
      cwd: String(cwd || existing?.cwd || '').slice(0, 300),
      detail: String(detail || '').slice(0, 300),
      sessionId: sessionId || existing?.sessionId || null,
      firstSeenAt: existing?.firstSeenAt || now,
      updatedAt: now,
    };
    this.agents.set(cleanId, record);
    return record;
  }

  remove(id) {
    return this.agents.delete(String(id || ''));
  }

  list(now = Date.now()) {
    const active = [];
    for (const [id, rec] of this.agents.entries()) {
      if (now - rec.updatedAt > this.ttlMs) {
        this.agents.delete(id);
        continue;
      }
      active.push(rec);
    }
    return active.sort((a, b) => b.updatedAt - a.updatedAt);
  }
}
