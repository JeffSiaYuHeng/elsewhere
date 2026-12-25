import fs from 'node:fs';
import * as webpushMod from 'web-push';
const webpush = webpushMod.default || webpushMod;
import { writeJsonAtomic } from '../json-store.mjs';

/**
 * Native PWA Web Push (VAPID) store and dispatcher.
 * Persists auto-generated VAPID keys and device subscriptions in a 0600 JSON file
 * inside DATA_DIR (never committed to git).
 */
export function createWebPushService({
  storeFile,
  subject = 'mailto:elsewhere@localhost',
  appName = 'Elsewhere',
} = {}) {
  let state = { vapid: null, subscriptions: [] };

  function load() {
    try {
      if (storeFile && fs.existsSync(storeFile)) {
        const raw = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
        if (raw && typeof raw === 'object') {
          state = {
            vapid: raw.vapid?.publicKey && raw.vapid?.privateKey ? raw.vapid : null,
            subscriptions: Array.isArray(raw.subscriptions) ? raw.subscriptions : [],
          };
        }
      }
    } catch {
      state = { vapid: null, subscriptions: [] };
    }
    if (!state.vapid) {
      state.vapid = webpush.generateVAPIDKeys();
      persist();
    }
    try {
      webpush.setVapidDetails(subject, state.vapid.publicKey, state.vapid.privateKey);
    } catch {}
  }

  function persist() {
    if (!storeFile) return;
    try {
      writeJsonAtomic(storeFile, state, 0o600);
    } catch (err) {
      console.error(`failed to persist web-push store: ${err?.message || err}`);
    }
  }

  load();

  function getStatus() {
    return {
      supported: true,
      publicKey: state.vapid.publicKey,
      subscriptionCount: state.subscriptions.length,
    };
  }

  function subscribe(sub, userAgent = '') {
    if (!sub || typeof sub.endpoint !== 'string' || !sub.endpoint.startsWith('https://')) {
      throw new Error('Invalid push subscription endpoint');
    }
    if (!sub.keys?.p256dh || !sub.keys?.auth) {
      throw new Error('Invalid push subscription keys');
    }
    const clean = {
      endpoint: sub.endpoint,
      keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) },
      userAgent: String(userAgent || '').slice(0, 160),
      updatedAt: Date.now(),
    };
    const idx = state.subscriptions.findIndex((s) => s.endpoint === clean.endpoint);
    if (idx >= 0) state.subscriptions[idx] = clean;
    else state.subscriptions.push(clean);
    if (state.subscriptions.length > 32) {
      state.subscriptions = state.subscriptions.slice(-32);
    }
    persist();
    return getStatus();
  }

  function unsubscribe(endpoint) {
    if (!endpoint) return getStatus();
    const before = state.subscriptions.length;
    state.subscriptions = state.subscriptions.filter((s) => s.endpoint !== endpoint);
    if (state.subscriptions.length !== before) persist();
    return getStatus();
  }

  async function sendToAll({ title, body, url = '/', tag = 'elsewhere' } = {}) {
    if (!state.subscriptions.length) return { sent: 0, failed: 0, removed: 0 };
    const payload = JSON.stringify({
      title: title || appName,
      body: body || '',
      url,
      tag,
      ts: Date.now(),
    });
    let sent = 0;
    let failed = 0;
    const stale = new Set();

    await Promise.all(
      state.subscriptions.map(async (sub) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: sub.keys },
            payload,
            { TTL: 300, urgency: 'high' },
          );
          sent += 1;
        } catch (err) {
          failed += 1;
          const code = err?.statusCode || err?.status;
          if (code === 404 || code === 410) {
            stale.add(sub.endpoint);
          }
        }
      }),
    );

    if (stale.size > 0) {
      state.subscriptions = state.subscriptions.filter((s) => !stale.has(s.endpoint));
      persist();
    }
    return { sent, failed, removed: stale.size };
  }

  async function sendTest() {
    if (!state.subscriptions.length) {
      return { ok: false, error: 'No subscribed devices yet' };
    }
    const res = await sendToAll({
      title: `${appName} · 测试推送`,
      body: '手机原生 PWA 推送已打通，锁屏也能收到审批与完成提醒。',
      url: '/',
      tag: 'elsewhere-test',
    });
    return { ok: res.sent > 0, ...res };
  }

  return {
    getStatus,
    subscribe,
    unsubscribe,
    sendToAll,
    sendTest,
  };
}
