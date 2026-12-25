import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createSSEHub } from '../server/services/sse-hub.mjs';
import { createWebPushService } from '../server/services/web-push.mjs';
import { replayReset } from '../server/events.mjs';

test('SSE hub emits retry, connected, replays missed events, and sends named heartbeats', async () => {
  const hub = createSSEHub({ replayReset });
  const sid = 'sess-sse-1';
  const seq1 = hub.emitSSE(sid, 'delta', { text: 'hello' }, 'run-1');
  const seq2 = hub.emitSSE(sid, 'delta', { text: ' world' }, 'run-1');
  assert.equal(seq1, 1);
  assert.equal(seq2, 2);

  const chunks = [];
  const req = new EventEmitter();
  req.socket = { setKeepAlive() {}, setNoDelay() {} };
  const res = {
    writableEnded: false,
    destroyed: false,
    writeHead() {},
    flushHeaders() {},
    write(chunk) {
      chunks.push(chunk);
    },
    end() {
      this.writableEnded = true;
    },
  };

  hub.handleStreamRequest({
    req,
    res,
    sessionId: sid,
    session: { adapterState: { providerSessionId: 'prov-1' } },
    since: 1,
    activeRuns: new Map(),
    heartbeatMs: 30,
  });

  await new Promise((r) => setTimeout(r, 55));
  req.emit('close');

  const out = chunks.join('');
  assert.match(out, /retry: 2000/);
  assert.match(out, /event: connected/);
  assert.match(out, /id: 2\nevent: delta/);
  assert.doesNotMatch(out, /id: 1\nevent: delta/);
  assert.match(out, /event: heartbeat/);
});

test('WebPushService generates VAPID keys, stores subscriptions atomically, and unsubscribes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-push-'));
  const storeFile = path.join(tmpDir, 'web-push.json');
  try {
    const svc = createWebPushService({ storeFile, appName: 'Elsewhere' });
    const st0 = svc.getStatus();
    assert.equal(st0.supported, true);
    assert.ok(st0.publicKey && st0.publicKey.length > 20);
    assert.equal(st0.subscriptionCount, 0);

    const st1 = svc.subscribe({
      endpoint: 'https://push.example.com/sub/123',
      keys: { p256dh: 'abc123', auth: 'xyz789' },
    });
    assert.equal(st1.subscriptionCount, 1);

    // Reload from disk preserves keys & subscription
    const svc2 = createWebPushService({ storeFile, appName: 'Elsewhere' });
    assert.equal(svc2.getStatus().publicKey, st0.publicKey);
    assert.equal(svc2.getStatus().subscriptionCount, 1);

    const st2 = svc2.unsubscribe('https://push.example.com/sub/123');
    assert.equal(st2.subscriptionCount, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
