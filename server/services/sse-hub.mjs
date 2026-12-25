/**
 * Per-session SSE client registry, bounded event replay buffer,
 * and mobile-resilient stream handler (TCP keepalive + 15s named heartbeats).
 */
export function createSSEHub({
  maxEventLog = 1200,
  maxEventLogBytes = 4 * 1024 * 1024,
  appendJournal = () => {},
  replayReset,
} = {}) {
  const streamClients = new Map(); // sessionId -> Set<res>
  const sessionEvents = new Map(); // sessionId -> { seq: number, log: Array, bytes: number }

  function getEventStore(sessionId) {
    let st = sessionEvents.get(sessionId);
    if (!st) {
      st = { seq: 0, log: [], bytes: 0 };
      sessionEvents.set(sessionId, st);
    }
    return st;
  }

  function emitEphemeralSSE(sessionId, eventName, data) {
    const clients = streamClients.get(sessionId);
    if (!clients || clients.size === 0) return;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) {
      try {
        res.write(frame);
      } catch {
        clients.delete(res);
      }
    }
  }

  function emitSSE(sessionId, eventName, data, runId = null, opts = null) {
    const store = getEventStore(sessionId);
    const seq = ++store.seq;
    const payloadObj = { ...data, seq, runId: runId || data?.runId || null };
    const entrySize = JSON.stringify(payloadObj).length + 64;
    store.log.push({ id: seq, event: eventName, data: payloadObj, ts: Date.now(), size: entrySize });
    store.bytes = (store.bytes || 0) + entrySize;
    while (store.log.length > maxEventLog || (store.bytes > maxEventLogBytes && store.log.length > 50)) {
      const dropped = store.log.shift();
      store.bytes -= dropped?.size || 0;
    }
    if (!opts?.skipJournal) appendJournal(sessionId, eventName, payloadObj);

    const clients = streamClients.get(sessionId);
    if (!clients || clients.size === 0) return seq;
    const frame = `id: ${seq}\nevent: ${eventName}\ndata: ${JSON.stringify(payloadObj)}\n\n`;
    for (const res of clients) {
      try {
        res.write(frame);
      } catch {
        clients.delete(res);
      }
    }
    return seq;
  }

  function handleStreamRequest({ req, res, sessionId, session, since, activeRuns, heartbeatMs = 15_000 }) {
    const store = getEventStore(sessionId);
    const active = activeRuns.get(sessionId);

    try {
      req.socket?.setKeepAlive?.(true, 10_000);
      req.socket?.setNoDelay?.(true);
    } catch {}

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    res.write('retry: 2000\n\n');

    res.write(
      `event: connected\ndata: ${JSON.stringify({
        sessionId,
        running: Boolean(active),
        activeRunId: active?.runId || null,
        runPhase: active?.assistantMsg?.runPhase || null,
        latestSeq: store.seq,
        oldestSeq: store.log[0]?.id || 0,
        reset: replayReset(since, store.log, store.seq),
        providerSessionId: session.adapterState?.providerSessionId || null,
      })}\n\n`,
    );

    if (since > 0 && store.log.length > 0) {
      for (const entry of store.log) {
        if (entry.id > since) {
          res.write(`id: ${entry.id}\nevent: ${entry.event}\ndata: ${JSON.stringify(entry.data)}\n\n`);
        }
      }
    }

    if (!streamClients.has(sessionId)) streamClients.set(sessionId, new Set());
    streamClients.get(sessionId).add(res);

    const hb = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        clearInterval(hb);
        streamClients.get(sessionId)?.delete(res);
        return;
      }
      try {
        const cur = getEventStore(sessionId);
        res.write(
          `event: heartbeat\ndata: ${JSON.stringify({
            ts: Date.now(),
            seq: cur.seq,
            running: activeRuns.has(sessionId),
          })}\n\n`,
        );
      } catch {
        clearInterval(hb);
        streamClients.get(sessionId)?.delete(res);
      }
    }, heartbeatMs);

    req.on('close', () => {
      clearInterval(hb);
      streamClients.get(sessionId)?.delete(res);
    });
  }

  function deleteSession(sessionId) {
    const clients = streamClients.get(sessionId);
    if (clients) {
      for (const res of clients) {
        try { res.end(); } catch {}
      }
      streamClients.delete(sessionId);
    }
    sessionEvents.delete(sessionId);
  }

  return {
    streamClients,
    sessionEvents,
    getEventStore,
    emitEphemeralSSE,
    emitSSE,
    handleStreamRequest,
    deleteSession,
  };
}
