import { normalizeNotify } from './settings-store.mjs';

export function createNotifier({
  appName,
  publicOrigin,
  getSettings,
  getSchedules,
  getSession,
  emitSSE,
  publicApproval,
  webPush = null,
  timeoutMs = 5000,
  minGapMs = 10_000,
}) {
  const notifySeen = new Set();
  const notifyLastAt = new Map();

  function notifyStatusEvent(phase) {
    if (phase === 'failed') return 'failure';
    if (phase === 'interrupted') return 'interrupted';
    if (phase === 'completed') return 'success';
    return null;
  }

  function shortPreview(assistantMsg) {
    const text = (assistantMsg.blocks || [])
      .filter((b) => b.type === 'text' && b.text)
      .map((b) => b.text)
      .join('\n')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) return text.slice(0, 280);
    if (assistantMsg.error) return String(assistantMsg.error).slice(0, 280);
    return '';
  }

  async function maybeNotify(session, assistantMsg, runId) {
    const cfg = normalizeNotify(getSettings().notify);
    const phase = assistantMsg.runPhase;
    const eventName = notifyStatusEvent(phase);
    if (eventName && webPush && !notifySeen.has('wp:' + runId)) {
      notifySeen.add('wp:' + runId);
      if (notifySeen.size > 500) notifySeen.clear();
      const statusLabel = phase === 'failed' ? '执行失败' : phase === 'interrupted' ? '已中断' : '已完成';
      const preview = shortPreview(assistantMsg);
      void webPush.sendToAll({
        title: `${session.title || 'Session'} · ${statusLabel}`,
        body: preview || statusLabel,
        url: `/#s=${session.id}`,
        tag: `run-${session.id}`,
      });
    }
    if (!cfg.enabled || !cfg.url) return;
    if (!eventName) return;
    if (!cfg.events[eventName]) return;
    if (session.scheduleId) {
      if (!cfg.events.schedule) return;
      const sg = getSchedules().find((x) => x.id === session.scheduleId);
      if (sg && sg.notify === false) return;
    }
    if (notifySeen.has(runId)) return;
    const last = notifyLastAt.get(session.id) || 0;
    if (Date.now() - last < minGapMs) return;

    notifySeen.add(runId);
    if (notifySeen.size > 500) {
      for (const id of notifySeen) {
        notifySeen.delete(id);
        if (notifySeen.size <= 400) break;
      }
    }
    notifyLastAt.set(session.id, Date.now());

    const statusLabel =
      phase === 'failed' ? 'failed' : phase === 'interrupted' ? 'interrupted' : 'completed';
    const title = `${session.title || 'Session'} · ${statusLabel}`;
    const deepLink = `${publicOrigin}/#s=${session.id}`;
    const preview = cfg.includePreview ? shortPreview(assistantMsg) : '';

    try {
      if (cfg.provider === 'ntfy') {
        const base = cfg.url.replace(/\/+$/, '');
        const endpoint = cfg.topic ? `${base}/${encodeURIComponent(cfg.topic)}` : base;
        await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            Title: title,
            Priority: phase === 'failed' ? '4' : '3',
            Tags: phase === 'failed' ? 'warning' : 'white_check_mark',
            Click: deepLink,
          },
          body: preview || `${session.cli || ''} ${session.model || ''}`.trim() || title,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } else {
        await fetch(cfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            app: appName,
            event: eventName,
            status: statusLabel,
            sessionId: session.id,
            sessionTitle: session.title,
            runId,
            cli: session.cli,
            model: session.model,
            cwd: session.cwd,
            scheduleId: session.scheduleId || null,
            preview,
            url: deepLink,
            timestamp: new Date().toISOString(),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      }
    } catch (err) {
      console.error(`notify failed (${cfg.provider}): ${err?.name || err?.message || err}`);
    }
  }

  async function sendTestNotification() {
    const cfg = normalizeNotify(getSettings().notify);
    if (!cfg.enabled || !cfg.url) throw new Error('notify not configured');
    const title = `${appName} · test notification`;
    const deepLink = `${publicOrigin}/`;
    if (cfg.provider === 'ntfy') {
      const base = cfg.url.replace(/\/+$/, '');
      const endpoint = cfg.topic ? `${base}/${encodeURIComponent(cfg.topic)}` : base;
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain; charset=utf-8', Title: title, Click: deepLink },
        body: 'Test notification from Elsewhere.',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!r.ok) throw new Error(`ntfy returned HTTP ${r.status}`);
      return { ok: true, status: r.status };
    }
    const r = await fetch(cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app: appName,
        event: 'test',
        title,
        url: deepLink,
        timestamp: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) throw new Error(`webhook returned HTTP ${r.status}`);
    return { ok: true, status: r.status };
  }

  async function notifyApproval(session, record) {
    const cfg = normalizeNotify(getSettings().notify);
    if (webPush) {
      const wpBody = [record.title || record.kind || '需要审批', (record.preview || '').slice(0, 180)]
        .filter(Boolean)
        .join(' — ');
      void webPush.sendToAll({
        title: `${session.title || 'Session'} · 需要审批`,
        body: wpBody,
        url: `/#s=${session.id}`,
        tag: `approval-${record.id}`,
      });
    }
    if (!cfg.enabled || !cfg.url) return;
    const title = `${session.title || 'Session'} · approval needed`;
    const deepLink = `${publicOrigin}/#s=${session.id}`;
    const preview = cfg.includePreview ? record.preview || '' : '';
    const bodyText = [record.title || record.kind || 'Tool request', preview.slice(0, 240)]
      .filter(Boolean)
      .join('\n');
    try {
      if (cfg.provider === 'ntfy') {
        const base = cfg.url.replace(/\/+$/, '');
        const endpoint = cfg.topic ? `${base}/${encodeURIComponent(cfg.topic)}` : base;
        await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            Title: title,
            Priority: '4',
            Tags: 'hand',
            Click: deepLink,
          },
          body: bodyText || title,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } else {
        await fetch(cfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            app: appName,
            event: 'approval_requested',
            approvalId: record.id,
            sessionId: session.id,
            sessionTitle: session.title,
            runId: record.runId,
            toolTitle: record.title,
            kind: record.kind,
            preview,
            url: deepLink,
            timestamp: new Date().toISOString(),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      }
    } catch (err) {
      console.error(`approval notify failed (${cfg.provider}): ${err?.name || err?.message || err}`);
    }
  }

  function handleApprovalChange(kind, record) {
    if (!record?.sessionId) return;
    const eventName = kind === 'requested' ? 'approval_requested' : 'approval_resolved';
    emitSSE(record.sessionId, eventName, { approval: publicApproval(record) }, record.runId || null);
    if (kind === 'requested') {
      const session = getSession(record.sessionId);
      if (session) void notifyApproval(session, record);
    }
  }

  return {
    maybeNotify,
    sendTestNotification,
    notifyApproval,
    handleApprovalChange,
  };
}
