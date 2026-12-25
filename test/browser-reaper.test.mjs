import test from 'node:test';
import assert from 'node:assert/strict';
import { BrowserManager } from '../browser-manager.mjs';

function makeFakeState(key, overrides = {}) {
  let contextClosed = false;
  return {
    state: {
      key,
      context: { close: async () => { contextClosed = true; } },
      status: 'idle',
      inFlightStepId: null,
      takeover: { active: false },
      lastActivityAt: 1000,
      closed: false,
      ...overrides,
    },
    isClosed: () => contextClosed,
  };
}

test('reapIdleSessions closes idle contexts and releases Chromium when empty', async () => {
  const events = [];
  let browserClosed = false;
  const bm = new BrowserManager({
    onEvent: (sid, ev, data) => events.push({ sid, ev, data }),
    idleTimeoutMs: 60_000,
  });
  bm.browser = { isConnected: () => !browserClosed, close: async () => { browserClosed = true; } };
  bm.bindSession('s-idle', 's-idle');
  const fake = makeFakeState('s-idle', { lastActivityAt: 1000 });
  bm.sessions.set('s-idle', fake.state);

  const reaped = await bm.reapIdleSessions(1000 + 61_000);
  assert.deepEqual(reaped, ['s-idle']);
  assert.equal(fake.isClosed(), true);
  assert.equal(browserClosed, true);
  assert.equal(bm.sessions.size, 0);
  assert.equal(bm.getStats().reapedCount, 1);
  assert.equal(events[0].ev, 'browser_closed');
});

test('reapIdleSessions skips takeover and busy sessions', async () => {
  const bm = new BrowserManager({
    idleTimeoutMs: 60_000,
    isSessionBusy: (key) => key === 's-busy',
  });
  bm.bindSession('s-takeover', 's-takeover');
  bm.bindSession('s-busy', 's-busy');
  const f1 = makeFakeState('s-takeover', { lastActivityAt: 1000, takeover: { active: true } });
  const f2 = makeFakeState('s-busy', { lastActivityAt: 1000 });
  bm.sessions.set('s-takeover', f1.state);
  bm.sessions.set('s-busy', f2.state);

  const reaped = await bm.reapIdleSessions(1000 + 120_000);
  assert.deepEqual(reaped, []);
  assert.equal(f1.isClosed(), false);
  assert.equal(f2.isClosed(), false);
  assert.equal(bm.sessions.size, 2);
});
