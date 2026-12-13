const FAILURE_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_FAILURES = 20;

function queuePreview(session) {
  return (session.queue || [])
    .slice(0, 2)
    .map((q) => String(q.text || '').slice(0, 140));
}

export function buildMissionSnapshot({
  sessions,
  activeRuns,
  schedules = [],
  approvals = [],
  now = Date.now(),
  failureWindowMs = FAILURE_WINDOW_MS,
}) {
  const list = Array.from(sessions.values());
  const since = now - failureWindowMs;
  const pendingApprovals = Array.isArray(approvals) ? approvals : [];

  const runs = [];
  for (const session of list) {
    const active = activeRuns.get(session.id);
    if (!active) continue;
    const msg = active.assistantMsg || {};
    runs.push({
      sessionId: session.id,
      runId: active.runId,
      title: session.title,
      cwd: session.cwd,
      cli: session.cli || 'pi',
      model: session.model,
      permissionMode: session.permissionMode || 'full',
      phase: msg.runPhase || null,
      statusText: msg.statusText || null,
      startedAt: msg.startedAt || session.activeRun?.startedAt || now,
      queueLength: Array.isArray(session.queue) ? session.queue.length : 0,
      autoResumed: Boolean(session.activeRun?.autoResumed),
    });
  }
  runs.sort((a, b) => a.startedAt - b.startedAt);

  const queues = list
    .filter((s) => Array.isArray(s.queue) && s.queue.length > 0)
    .map((s) => ({
      sessionId: s.id,
      title: s.title,
      cwd: s.cwd,
      count: s.queue.length,
      preview: queuePreview(s),
      running: activeRuns.has(s.id),
    }))
    .sort((a, b) => b.count - a.count);

  const failures = [];
  let failureCount = 0;
  for (const session of list) {
    const messages = session.messages || [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== 'assistant') continue;
      const ts = m.timestamp || m.startedAt || 0;
      if (ts < since) continue;
      if (m.runPhase !== 'failed' && m.runPhase !== 'interrupted') continue;
      failureCount += 1;
      if (failures.length >= MAX_FAILURES * 3) continue;
      failures.push({
        sessionId: session.id,
        title: session.title,
        cwd: session.cwd,
        cli: m.cli || session.cli || 'pi',
        msgId: m.id,
        ts,
        phase: m.runPhase,
        reason: m.interruptedReason || m.error || m.errorTitle || null,
      });
    }
  }
  failures.sort((a, b) => b.ts - a.ts);
  failures.splice(MAX_FAILURES);

  const scheduleList = schedules
    .map((s) => ({ ...s }))
    .sort((a, b) => {
      if (Boolean(a.enabled) !== Boolean(b.enabled)) return a.enabled ? -1 : 1;
      return (a.nextRunAt || Number.MAX_SAFE_INTEGER) - (b.nextRunAt || Number.MAX_SAFE_INTEGER);
    });

  return {
    now,
    stats: {
      sessions: list.length,
      unread: list.filter((s) => s.unread && !s.archived).length,
      archived: list.filter((s) => s.archived).length,
      running: runs.length,
      queued: queues.reduce((sum, q) => sum + q.count, 0),
      failures24h: failureCount,
      schedulesEnabled: scheduleList.filter((s) => s.enabled).length,
      pendingApprovals: pendingApprovals.length,
    },
    runs,
    queues,
    failures,
    schedules: scheduleList,
    approvals: pendingApprovals,
  };
}
