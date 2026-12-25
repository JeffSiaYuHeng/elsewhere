import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';

const HOME = os.homedir();

function findChromiumExecutable() {
  if (process.env.CHROMIUM_BIN && fs.existsSync(process.env.CHROMIUM_BIN)) {
    return process.env.CHROMIUM_BIN;
  }
  const cacheDir = path.join(HOME, '.cache', 'ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const dirs = fs.readdirSync(cacheDir).filter((d) => d.startsWith('chromium-')).sort().reverse();
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const candidate = path.join(cacheDir, d, sub);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

function resolveLocator(page, target = {}) {
  if (typeof target === 'string') {
    if (/^e\d+$/.test(target)) return page.locator(`[data-wb-ref="${target}"]`).first();
    return page.locator(target).first();
  }
  if (target.ref) return page.locator(`[data-wb-ref="${target.ref}"]`).first();
  if (target.role) {
    return page.getByRole(target.role, target.name ? { name: target.name } : undefined).first();
  }
  if (target.label) return page.getByLabel(target.label).first();
  if (target.placeholder) return page.getByPlaceholder(target.placeholder).first();
  if (target.text) return page.getByText(target.text, { exact: Boolean(target.exact) }).first();
  if (target.selector) return page.locator(target.selector).first();
  throw new Error('Missing locator target (provide ref, role, label, placeholder, text, or selector)');
}

function summarizeTarget(target) {
  if (!target) return '';
  if (typeof target === 'string') return target;
  if (target.ref) return `[${target.ref}]`;
  if (target.role) return `${target.role}${target.name ? ` "${target.name}"` : ''}`;
  if (target.label) return `label "${target.label}"`;
  if (target.placeholder) return `placeholder "${target.placeholder}"`;
  if (target.text) return `"${target.text}"`;
  if (target.selector) return target.selector;
  return '';
}

function diffSnapshots(before, after) {
  if (!before || !after) return null;
  const changes = [];
  if (before.url !== after.url) {
    changes.push(`页面已跳转: ${before.url} -> ${after.url}`);
  }
  const prevVals = new Map();
  for (const el of before.elements || []) {
    if (el.value !== undefined) prevVals.set(`${el.role}:${el.name || el.placeholder || el.ref}`, el.value);
  }
  for (const el of after.elements || []) {
    if (el.value !== undefined) {
      const k = `${el.role}:${el.name || el.placeholder || el.ref}`;
      const oldV = prevVals.get(k);
      if (oldV !== el.value && el.value) {
        changes.push(`字段 "${el.name || el.placeholder || el.ref}" 已更新为 "${el.value}"`);
      }
    }
  }
  return {
    urlChanged: before.url !== after.url,
    fromUrl: before.url,
    toUrl: after.url,
    changes,
  };
}

export class BrowserManager {
  constructor({ onEvent, idleTimeoutMs, reapIntervalMs, isSessionBusy } = {}) {
    this.onEvent = onEvent || (() => {});
    this.browser = null;
    this.launching = null;
    this.sessions = new Map(); // browserKey -> SessionBrowserState
    this.keyToSessionIds = new Map(); // browserKey -> Set<sessionId>
    this.idleTimeoutMs = Number.isFinite(idleTimeoutMs)
      ? idleTimeoutMs
      : (Number(process.env.ELSEWHERE_BROWSER_IDLE_MS) || 15 * 60 * 1000);
    this.reapIntervalMs = Number.isFinite(reapIntervalMs) ? reapIntervalMs : 60 * 1000;
    this.isSessionBusy = typeof isSessionBusy === 'function' ? isSessionBusy : () => false;
    this.reaperTimer = null;
    this.reapedCount = 0;
  }

  touch(st) {
    if (st) st.lastActivityAt = Date.now();
  }

  startIdleReaper() {
    if (this.reaperTimer || this.idleTimeoutMs <= 0) return;
    this.reaperTimer = setInterval(() => {
      void this.reapIdleSessions();
    }, this.reapIntervalMs);
    if (typeof this.reaperTimer.unref === 'function') this.reaperTimer.unref();
  }

  stopIdleReaper() {
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
  }

  getStats() {
    return {
      activeContexts: this.sessions.size,
      browserConnected: Boolean(this.browser && this.browser.isConnected?.()),
      reapedCount: this.reapedCount,
      idleTimeoutMs: this.idleTimeoutMs,
    };
  }

  async reapIdleSessions(now = Date.now()) {
    if (this.idleTimeoutMs <= 0) return [];
    const reaped = [];
    for (const [key, st] of Array.from(this.sessions.entries())) {
      if (!st || st.closed) continue;
      if (st.takeover?.active) continue;
      if (st.status === 'operating' || st.inFlightStepId) continue;
      if (this.isSessionBusy(key, this.keyToSessionIds.get(key))) continue;
      const idleMs = now - (st.lastActivityAt || 0);
      if (idleMs < this.idleTimeoutMs) continue;

      st.closed = true;
      try { await this.stopScreencast(st); } catch {}
      try { await st.context?.close?.(); } catch {}
      this.sessions.delete(key);
      this.emitToBound(key, 'browser_closed', { reason: 'idle_timeout', idleMs });
      this.keyToSessionIds.delete(key);
      this.reapedCount += 1;
      reaped.push(key);
    }

    // Release Chromium process completely when no contexts remain (0 MB idle footprint)
    if (reaped.length > 0 && this.sessions.size === 0 && this.browser) {
      const b = this.browser;
      this.browser = null;
      try { await b.close(); } catch {}
    }
    return reaped;
  }

  bindSession(sessionId, browserKey) {
    const key = browserKey || sessionId;
    if (!this.keyToSessionIds.has(key)) this.keyToSessionIds.set(key, new Set());
    this.keyToSessionIds.get(key).add(sessionId);
    return key;
  }

  emitToBound(browserKey, eventName, data) {
    const sids = this.keyToSessionIds.get(browserKey);
    if (!sids) return;
    for (const sid of sids) {
      this.onEvent(sid, eventName, data);
    }
  }

  async ensureBrowser() {
    if (this.browser && this.browser.isConnected()) return this.browser;
    if (this.launching) return this.launching;
    const executablePath = findChromiumExecutable();
    this.launching = chromium
      .launch({
        executablePath,
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      })
      .then((b) => {
        this.browser = b;
        this.launching = null;
        b.on('disconnected', () => {
          this.browser = null;
        });
        return b;
      })
      .catch((err) => {
        this.launching = null;
        throw err;
      });
    return this.launching;
  }

  getExisting(browserKey) {
    return this.sessions.get(browserKey) || null;
  }

  async ensureSession(sessionId, browserKey) {
    const key = this.bindSession(sessionId, browserKey);
    const existing = this.sessions.get(key);
    if (existing && !existing.closed) { this.touch(existing); return existing; }

    const browser = await this.ensureBrowser();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      ignoreHTTPSErrors: true,
    });

    const st = {
      key,
      context,
      pages: new Map(), // tabId -> Page
      tabMeta: new Map(), // tabId -> { observationVersion, validSnapshotVersion, lastSnapshot, lastUrl }
      pageToId: new WeakMap(),
      tabCounter: 0,
      activeTabId: null, // User's currently viewed tab in UI
      agentTabId: null, // Agent's bound task tab (unaffected by user manually switching tabs)
      pendingDialog: null,
      status: 'idle', // 'idle' | 'operating' | 'waiting_page' | 'needs_verification' | 'user_control' | 'verified'
      inFlightStepId: null,
      takeover: {
        active: false,
        reason: null,
        startedAt: null,
        beforeSnapshot: null,
        lastReleaseDiff: null,
        interruptedStepId: null,
      },
      screencastCdp: null,
      screencastTimer: null,
      lastScreenshot: null,
      lastScreenshotTs: 0,
      lastSnapshot: null,
      steps: [], // StepRecord[] (authoritative per-step state & 3-layer evidence)
      lastCheckpoint: null,
      actions: [],
      verifications: [],
      lastActivityAt: Date.now(),
      closed: false,
    };

    const invalidateTab = (tabId, reason) => {
      const meta = st.tabMeta.get(tabId);
      if (!meta) return;
      meta.observationVersion += 1;
      meta.validSnapshotVersion = null;
      meta.invalidatedReason = reason;
    };

    const registerPage = (page, makeActive = true) => {
      if (st.pageToId.has(page)) return st.pageToId.get(page);
      const tabId = `t${++st.tabCounter}`;
      st.pages.set(tabId, page);
      st.pageToId.set(page, tabId);
      st.tabMeta.set(tabId, {
        observationVersion: 0,
        validSnapshotVersion: null,
        lastSnapshot: null,
        lastUrl: page.url(),
        invalidatedReason: null,
      });
      if (makeActive || !st.activeTabId) st.activeTabId = tabId;
      if (!st.agentTabId) st.agentTabId = tabId;

      page.on('dialog', (dialog) => {
        st.pendingDialog = {
          id: crypto.randomUUID(),
          tabId,
          type: dialog.type(),
          message: dialog.message(),
          defaultValue: dialog.defaultValue(),
          dialog,
          ts: Date.now(),
        };
        this.emitToBound(key, 'browser_dialog', {
          id: st.pendingDialog.id,
          tabId,
          type: st.pendingDialog.type,
          message: st.pendingDialog.message,
          defaultValue: st.pendingDialog.defaultValue,
        });
        this.emitState(st);
      });

      page.on('close', () => {
        st.pages.delete(tabId);
        st.tabMeta.delete(tabId);
        const remaining = Array.from(st.pages.keys());
        if (st.activeTabId === tabId) st.activeTabId = remaining[remaining.length - 1] || null;
        if (st.agentTabId === tabId) st.agentTabId = remaining[remaining.length - 1] || null;
        this.emitState(st);
      });

      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) {
          const meta = st.tabMeta.get(tabId);
          if (meta && meta.lastUrl !== page.url()) {
            meta.lastUrl = page.url();
            invalidateTab(tabId, 'navigated');
          }
          this.emitState(st);
        }
      });

      return tabId;
    };

    context.on('page', async (newPage) => {
      const tabId = registerPage(newPage, true);
      try {
        await newPage.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
      } catch {}
      await this.capturePreview(st).catch(() => {});
      this.pushAction(st, {
        type: 'new_tab_opened',
        tabId,
        summary: `打开新标签页 ${tabId}: ${newPage.url()}`,
        status: 'ok',
        url: newPage.url(),
      });
      if (st.takeover.active) {
        await this.restartScreencast(st).catch(() => {});
      }
      this.emitState(st);
    });

    const firstPage = await context.newPage();
    registerPage(firstPage, true);

    st.invalidateTab = invalidateTab;
    this.sessions.set(key, st);
    return st;
  }

  resolveTargetTab(st, requestedTabId, source = 'agent') {
    if (requestedTabId) {
      if (!st.pages.has(requestedTabId)) {
        const err = new Error(`Tab ${requestedTabId} not found`);
        err.code = 'TAB_NOT_FOUND';
        err.status = 404;
        throw err;
      }
      return { tabId: requestedTabId, page: st.pages.get(requestedTabId) };
    }
    // Agent sticks to its bound agentTabId even if user manually switched UI activeTabId!
    const preferred = source === 'agent' ? st.agentTabId || st.activeTabId : st.activeTabId || st.agentTabId;
    if (preferred && st.pages.has(preferred)) {
      return { tabId: preferred, page: st.pages.get(preferred) };
    }
    const first = st.pages.entries().next().value;
    if (!first) return { tabId: null, page: null };
    return { tabId: first[0], page: first[1] };
  }

  getActivePage(st) {
    return this.resolveTargetTab(st, null, 'user').page;
  }

  computeStatus(st) {
    if (st.takeover.active) return 'user_control';
    if (st.inFlightStepId && (st.status === 'operating' || st.status === 'waiting_page')) {
      return st.status;
    }
    if (st.steps.some((s) => s.phase === 'needs_verification')) return 'needs_verification';
    const lastStep = st.steps[st.steps.length - 1];
    if (lastStep?.phase === 'verified' || st.verifications[st.verifications.length - 1]?.passed) {
      return 'verified';
    }
    return 'idle';
  }

  pushAction(st, entry) {
    const rec = {
      id: crypto.randomUUID(),
      ts: Date.now(),
      ...entry,
    };
    st.actions.push(rec);
    if (st.actions.length > 60) st.actions.splice(0, st.actions.length - 60);
    this.emitToBound(st.key, 'browser_action', rec);
    return rec;
  }

  recordStep(st, step) {
    const idx = st.steps.findIndex((s) => s.id === step.id);
    if (idx >= 0) st.steps[idx] = step;
    else st.steps.push(step);
    if (st.steps.length > 60) st.steps.splice(0, st.steps.length - 60);
    return step;
  }

  async capturePreview(st, tabId = null) {
    const { page } = this.resolveTargetTab(st, tabId || st.activeTabId, 'user');
    if (!page || page.isClosed()) return null;
    try {
      const buf = await page.screenshot({ type: 'jpeg', quality: 68, timeout: 4000 });
      st.lastScreenshot = buf;
      st.lastScreenshotTs = Date.now();
      return buf;
    } catch {
      return null;
    }
  }

  async getPublicState(browserKey) {
    const st = this.sessions.get(browserKey);
    if (!st || st.closed) {
      return {
        active: false,
        status: 'idle',
        url: '',
        title: '',
        tabs: [],
        activeTabId: null,
        agentTabId: null,
        observationVersion: 0,
        pendingDialog: null,
        takeover: { active: false, reason: null, startedAt: null, lastReleaseDiff: null, interruptedStepId: null },
        lastAction: null,
        lastVerification: null,
        lastCheckpoint: null,
        steps: [],
        actions: [],
        verifications: [],
        snapshot: null,
        screenshotTs: 0,
        viewport: { width: 1280, height: 800 },
      };
    }

    const tabs = [];
    for (const [tabId, p] of st.pages.entries()) {
      if (p.isClosed()) continue;
      let title = '';
      try { title = await p.title(); } catch {}
      const meta = st.tabMeta.get(tabId);
      tabs.push({
        id: tabId,
        url: p.url(),
        title,
        active: tabId === st.activeTabId,
        agentBound: tabId === st.agentTabId,
        observationVersion: meta?.observationVersion || 0,
      });
    }

    const activeTab = tabs.find((t) => t.id === st.activeTabId) || tabs[0] || null;
    const activeMeta = activeTab ? st.tabMeta.get(activeTab.id) : null;

    return {
      active: true,
      status: this.computeStatus(st),
      url: activeTab?.url || '',
      title: activeTab?.title || '',
      tabs,
      activeTabId: activeTab?.id || null,
      agentTabId: st.agentTabId,
      observationVersion: activeMeta?.observationVersion || 0,
      pendingDialog: st.pendingDialog
        ? {
            id: st.pendingDialog.id,
            tabId: st.pendingDialog.tabId,
            type: st.pendingDialog.type,
            message: st.pendingDialog.message,
            defaultValue: st.pendingDialog.defaultValue,
            ts: st.pendingDialog.ts,
          }
        : null,
      takeover: {
        active: st.takeover.active,
        reason: st.takeover.reason,
        startedAt: st.takeover.startedAt,
        lastReleaseDiff: st.takeover.lastReleaseDiff,
        interruptedStepId: st.takeover.interruptedStepId,
      },
      lastAction: st.actions[st.actions.length - 1] || null,
      lastVerification: st.verifications[st.verifications.length - 1] || null,
      lastCheckpoint: st.lastCheckpoint,
      steps: st.steps.slice(-25),
      actions: st.actions.slice(-25),
      verifications: st.verifications.slice(-20),
      snapshot: activeMeta?.lastSnapshot || st.lastSnapshot,
      screenshotTs: st.lastScreenshotTs,
      viewport: { width: 1280, height: 800 },
    };
  }

  async emitState(st) {
    const pub = await this.getPublicState(st.key);
    this.emitToBound(st.key, 'browser_state', pub);
    return pub;
  }

  async snapshot(sessionId, browserKey, { tabId = null, source = 'agent' } = {}) {
    const st = await this.ensureSession(sessionId, browserKey);
    const target = this.resolveTargetTab(st, tabId, source);
    if (!target.page || target.page.isClosed()) throw new Error('No active browser tab');

    const meta = st.tabMeta.get(target.tabId);
    const nextVersion = (meta?.observationVersion || 0) + 1;

    const data = await target.page.evaluate((ver) => {
      document.querySelectorAll('[data-wb-ref]').forEach((el) => {
        el.removeAttribute('data-wb-ref');
        el.removeAttribute('data-wb-obs');
      });

      const isVisible = (el) => {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        const style = window.getComputedStyle(el);
        return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
      };

      const getAccessibleName = (el) => {
        const aria = el.getAttribute('aria-label');
        if (aria) return aria.trim();
        if (el.id) {
          const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (lbl) return (lbl.textContent || '').trim();
        }
        const parentLbl = el.closest('label');
        if (parentLbl) return (parentLbl.textContent || '').trim();
        const title = el.getAttribute('title');
        if (title) return title.trim();
        const placeholder = el.getAttribute('placeholder');
        if (placeholder) return placeholder.trim();
        const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        return txt.slice(0, 120);
      };

      const selector =
        'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="tab"], [role="textbox"], [contenteditable="true"]';
      const nodes = Array.from(document.querySelectorAll(selector));
      const elements = [];
      let idx = 0;

      for (const el of nodes) {
        if (elements.length >= 80) break;
        if (!isVisible(el)) continue;
        const ref = `e${++idx}`;
        el.setAttribute('data-wb-ref', ref);
        el.setAttribute('data-wb-obs', String(ver));
        const tag = el.tagName.toLowerCase();
        const role =
          el.getAttribute('role') ||
          (tag === 'a'
            ? 'link'
            : tag === 'button'
              ? 'button'
              : tag === 'select'
                ? 'combobox'
                : tag === 'textarea'
                  ? 'textbox'
                  : tag === 'input'
                    ? el.type === 'checkbox'
                      ? 'checkbox'
                      : el.type === 'radio'
                        ? 'radio'
                        : el.type === 'submit' || el.type === 'button'
                          ? 'button'
                          : 'textbox'
                    : tag);
        const isPassword = tag === 'input' && el.type === 'password';
        elements.push({
          ref,
          tag,
          role,
          name: getAccessibleName(el),
          type: el.getAttribute('type') || undefined,
          placeholder: el.getAttribute('placeholder') || undefined,
          value:
            tag === 'input' || tag === 'textarea' || tag === 'select'
              ? isPassword
                ? el.value
                  ? '••••••'
                  : ''
                : String(el.value || '').slice(0, 200)
              : undefined,
          checked: tag === 'input' && (el.type === 'checkbox' || el.type === 'radio') ? Boolean(el.checked) : undefined,
          disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
          href: tag === 'a' ? el.getAttribute('href') || undefined : undefined,
        });
      }

      const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
        .filter(isVisible)
        .slice(0, 12)
        .map((h) => (h.innerText || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);

      const visibleText = (document.body?.innerText || '')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, 2500);

      return {
        url: window.location.href,
        title: document.title,
        headings,
        visibleText,
        elements,
      };
    }, nextVersion);

    const snap = {
      ...data,
      tabId: target.tabId,
      observationVersion: nextVersion,
      ts: Date.now(),
    };

    if (meta) {
      meta.observationVersion = nextVersion;
      meta.validSnapshotVersion = nextVersion;
      meta.lastSnapshot = snap;
      meta.lastUrl = snap.url;
      meta.invalidatedReason = null;
    }
    st.lastSnapshot = snap;
    await this.capturePreview(st, target.tabId);
    await this.emitState(st);
    return snap;
  }

  /**
   * Read-only condition evaluator used both for pre-action preconditions and independent verifications.
   */
  async evaluateCheck(page, check) {
    const type = check.type;
    const url = page.url();
    let title = '';
    try { title = await page.title(); } catch {}

    let passed = false;
    const expected = check.expected;
    let observed = null;

    if (type === 'url') {
      observed = url;
      const exp = String(expected || '');
      if (check.match === 'exact') passed = url === exp;
      else if (check.match === 'regex') passed = new RegExp(exp).test(url);
      else passed = url.includes(exp);
    } else if (type === 'text') {
      const exp = String(expected || '');
      const bodyText = await page.evaluate(() => (document.body?.innerText || '').replace(/\s+/g, ' ').trim());
      const idx = bodyText.indexOf(exp);
      passed = idx >= 0;
      observed = passed
        ? bodyText.slice(Math.max(0, idx - 40), idx + exp.length + 60)
        : bodyText.slice(0, 220) || '(页面无可见文字)';
    } else if (type === 'elementState') {
      const loc = resolveLocator(page, check.target);
      const exp = String(expected || 'visible');
      const count = await loc.count();
      if (count === 0) {
        observed = 'not_found';
        passed = exp === 'hidden';
      } else {
        const isVis = await loc.isVisible().catch(() => false);
        const isEn = await loc.isEnabled().catch(() => false);
        const isChk = await loc.isChecked().catch(() => false);
        if (exp === 'visible') {
          passed = isVis;
          observed = isVis ? 'visible' : 'hidden';
        } else if (exp === 'hidden') {
          passed = !isVis;
          observed = isVis ? 'visible' : 'hidden';
        } else if (exp === 'enabled') {
          passed = isEn;
          observed = isEn ? 'enabled' : 'disabled';
        } else if (exp === 'disabled') {
          passed = !isEn;
          observed = isEn ? 'enabled' : 'disabled';
        } else if (exp === 'checked') {
          passed = isChk;
          observed = isChk ? 'checked' : 'unchecked';
        } else if (exp === 'unchecked') {
          passed = !isChk;
          observed = isChk ? 'checked' : 'unchecked';
        }
      }
    } else if (type === 'formValue') {
      const loc = resolveLocator(page, check.target);
      const count = await loc.count();
      if (count === 0) {
        observed = '(元素未找到)';
        passed = false;
      } else {
        const actual = await loc.inputValue().catch(async () => (await loc.textContent()) || '');
        observed = actual;
        const exp = String(expected ?? '');
        passed = check.match === 'contains' ? actual.includes(exp) : actual === exp;
      }
    } else {
      throw new Error(`Unsupported check type: ${type}`);
    }

    return { passed, expected: String(expected ?? ''), observed: String(observed ?? ''), url, title };
  }

  async performAction(sessionId, browserKey, payload) {
    const st = await this.ensureSession(sessionId, browserKey);
    const source = payload.source || 'agent';

    if (source === 'agent' && st.takeover.active) {
      const err = new Error('浏览器当前正由用户手动接管，已暂停 Agent 自动化操作。请等待用户交还后再继续。');
      err.code = 'TAKEOVER_ACTIVE';
      err.status = 409;
      throw err;
    }

    const type = payload.type;
    const requestedTabId = payload.tabId || null;
    const targetTab = this.resolveTargetTab(st, requestedTabId, source);
    let page = targetTab.page;
    let tabId = targetTab.tabId;

    if (!page) {
      page = await st.context.newPage();
      tabId = st.pageToId.get(page);
    }

    // 1. Validate observationVersion binding for agent operations
    const meta = st.tabMeta.get(tabId);
    const usesRef =
      (typeof payload.target === 'string' && /^e\d+$/.test(payload.target)) ||
      Boolean(payload.target && typeof payload.target === 'object' && payload.target.ref);

    if (source === 'agent' && !['navigate', 'new_tab', 'switch_tab', 'close_tab', 'dialog', 'screenshot'].includes(type)) {
      if (typeof payload.observationVersion === 'number') {
        if (meta && payload.observationVersion !== meta.observationVersion) {
          const err = new Error(
            `页面观察版本已过期（请求版本 v${payload.observationVersion}，当前版本 v${meta.observationVersion}，原因：${meta.invalidatedReason || '页面已变化'}），请先重新读取页面结构。`,
          );
          err.code = 'STALE_OBSERVATION';
          err.status = 409;
          err.details = {
            tabId,
            requestedVersion: payload.observationVersion,
            currentVersion: meta.observationVersion,
            currentUrl: page.url(),
            reason: meta.invalidatedReason || 'changed',
          };
          throw err;
        }
      } else if (usesRef && meta && meta.validSnapshotVersion !== meta.observationVersion) {
        const err = new Error('页面已导航或变更，旧元素引用已失效，请重新读取页面后再操作。');
        err.code = 'STALE_OBSERVATION';
        err.status = 409;
        err.details = { tabId, currentVersion: meta.observationVersion, currentUrl: page.url() };
        throw err;
      }
    }

    // 2. Check business-object precondition BEFORE executing mutating action
    if (payload.precondition) {
      const pre = await this.evaluateCheck(page, payload.precondition);
      if (!pre.passed) {
        const err = new Error(
          `执行前置条件未满足（${payload.precondition.type}）：预期 "${pre.expected}"，实际观察到 "${pre.observed}"`,
        );
        err.code = 'PRECONDITION_FAILED';
        err.status = 409;
        err.details = {
          tabId,
          url: pre.url,
          type: payload.precondition.type,
          expected: pre.expected,
          observed: pre.observed,
        };
        throw err;
      }
    }

    const stepId = payload.stepId || crypto.randomUUID();
    const isCommit = Boolean(payload.isCommit);
    const step = this.recordStep(st, {
      id: stepId,
      tabId,
      observationVersion: meta?.observationVersion || 0,
      type,
      summary: payload.label || type,
      isCommit,
      phase: type === 'wait' ? 'waiting_page' : 'executing',
      actionDispatched: null,
      pageCondition: null,
      businessVerified: null,
      ts: Date.now(),
    });

    st.status = type === 'wait' ? 'waiting_page' : 'operating';
    st.inFlightStepId = stepId;
    await this.emitState(st);

    let summary = payload.label || type;
    let result = {};

    try {
      if (type === 'navigate') {
        const targetUrl = String(payload.url || '').trim();
        if (!targetUrl) throw new Error('Missing url');
        const normalized = /^https?:\/\//i.test(targetUrl) ? targetUrl : `https://${targetUrl}`;
        summary = `访问 ${normalized}`;
        await page.goto(normalized, { waitUntil: payload.waitUntil || 'domcontentloaded', timeout: payload.timeout || 25000 });
        result = { url: page.url(), title: await page.title(), tabId };
      } else if (type === 'click') {
        const loc = resolveLocator(page, payload.target);
        summary = `点击 ${summarizeTarget(payload.target)}`;
        await loc.click({ timeout: payload.timeout || 12000 });
        await page.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {});
        result = { url: page.url(), title: await page.title(), tabId };
      } else if (type === 'fill' || type === 'type') {
        const loc = resolveLocator(page, payload.target);
        const val = String(payload.value ?? payload.text ?? '');
        summary = `输入 ${summarizeTarget(payload.target)}`;
        if (type === 'fill') await loc.fill(val, { timeout: payload.timeout || 12000 });
        else await loc.type(val, { timeout: payload.timeout || 12000 });
        result = { filled: true, tabId };
      } else if (type === 'select') {
        const loc = resolveLocator(page, payload.target);
        summary = `选择 ${summarizeTarget(payload.target)} = ${payload.value}`;
        const selected = await loc.selectOption(payload.value, { timeout: payload.timeout || 12000 });
        result = { selected, tabId };
      } else if (type === 'scroll') {
        const dx = Number(payload.deltaX || 0);
        const dy = Number(payload.deltaY ?? 500);
        summary = `滚动 (${dx}, ${dy})`;
        await page.evaluate(([x, y]) => window.scrollBy(x, y), [dx, dy]);
        result = { scrolled: true, tabId };
      } else if (type === 'wait') {
        const timeout = Number(payload.timeout || 15000);
        if (payload.url) {
          summary = `等待 URL 包含 ${payload.url}`;
          await page.waitForURL((u) => u.toString().includes(payload.url), { timeout });
          step.pageCondition = { expected: `URL 包含 ${payload.url}`, observed: page.url(), met: true, ts: Date.now() };
        } else if (payload.text) {
          summary = `等待文字 "${payload.text}"`;
          await page.getByText(payload.text).first().waitFor({ state: 'visible', timeout });
          step.pageCondition = { expected: `可见文字 "${payload.text}"`, observed: payload.text, met: true, ts: Date.now() };
        } else if (payload.selector || payload.target) {
          summary = `等待元素 ${summarizeTarget(payload.target || payload.selector)}`;
          await resolveLocator(page, payload.target || payload.selector).waitFor({
            state: payload.state || 'visible',
            timeout,
          });
          step.pageCondition = { expected: `元素 ${summarizeTarget(payload.target || payload.selector)}`, observed: payload.state || 'visible', met: true, ts: Date.now() };
        } else {
          const ms = Math.min(Number(payload.ms || 1000), 10000);
          summary = `等待 ${ms}ms`;
          await page.waitForTimeout(ms);
        }
        result = { waited: true, url: page.url(), tabId };
      } else if (type === 'switch_tab') {
        const nextTabId = String(payload.tabId || '');
        if (!st.pages.has(nextTabId)) throw new Error(`Tab ${nextTabId} not found`);
        if (source === 'agent') {
          st.agentTabId = nextTabId;
        }
        st.activeTabId = nextTabId;
        tabId = nextTabId;
        page = st.pages.get(nextTabId);
        await page.bringToFront().catch(() => {});
        summary = `切换标签页 ${nextTabId}`;
        if (st.takeover.active) await this.restartScreencast(st).catch(() => {});
        result = { tabId: nextTabId, url: page.url(), title: await page.title() };
      } else if (type === 'new_tab') {
        const newPage = await st.context.newPage();
        tabId = st.pageToId.get(newPage);
        if (source === 'agent') st.agentTabId = tabId;
        if (payload.url) {
          const normalized = /^https?:\/\//i.test(payload.url) ? payload.url : `https://${payload.url}`;
          await newPage.goto(normalized, { waitUntil: 'domcontentloaded', timeout: 25000 });
        }
        page = newPage;
        summary = `新建标签页 ${tabId}`;
        result = { tabId, url: page.url() };
      } else if (type === 'close_tab') {
        const closeId = String(payload.tabId || tabId || '');
        const p = st.pages.get(closeId);
        if (!p) throw new Error(`Tab ${closeId} not found`);
        await p.close();
        summary = `关闭标签页 ${closeId}`;
        result = { closed: closeId, activeTabId: st.activeTabId, agentTabId: st.agentTabId };
      } else if (type === 'dialog') {
        if (!st.pendingDialog) throw new Error('No pending dialog');
        const dlg = st.pendingDialog;
        st.pendingDialog = null;
        if (payload.accept === false || payload.action === 'dismiss') {
          await dlg.dialog.dismiss();
          summary = `取消弹窗 (${dlg.type})`;
        } else {
          await dlg.dialog.accept(payload.promptText !== undefined ? String(payload.promptText) : undefined);
          summary = `确认弹窗 (${dlg.type})`;
        }
        result = { handled: true, type: dlg.type, message: dlg.message };
      } else if (type === 'back') {
        summary = '后退';
        await page.goBack({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {});
        result = { url: page.url(), tabId };
      } else if (type === 'reload') {
        summary = '刷新页面';
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
        result = { url: page.url(), tabId };
      } else if (type === 'press') {
        const key = String(payload.key || 'Enter');
        summary = `按键 ${key}`;
        await page.keyboard.press(key);
        result = { key, tabId };
      } else if (type === 'screenshot') {
        summary = '截取页面预览';
        await this.capturePreview(st, tabId);
        result = { screenshotTs: st.lastScreenshotTs, tabId };
      } else {
        throw new Error(`Unsupported browser action: ${type}`);
      }

      // Layer 1: Action Dispatched
      step.summary = summary;
      step.actionDispatched = {
        status: 'ok',
        summary,
        ts: Date.now(),
        url: page && !page.isClosed() ? page.url() : '',
      };

      // Optional Layer 2: Explicit post-action waitFor condition
      if (payload.waitFor) {
        st.status = 'waiting_page';
        step.phase = 'waiting_page';
        await this.emitState(st);
        const w = payload.waitFor;
        const wTimeout = Number(w.timeout || 10000);
        try {
          if (w.url) {
            await page.waitForURL((u) => u.toString().includes(w.url), { timeout: wTimeout });
            step.pageCondition = { expected: `URL 包含 ${w.url}`, observed: page.url(), met: true, ts: Date.now() };
          } else if (w.text) {
            await page.getByText(w.text).first().waitFor({ state: 'visible', timeout: wTimeout });
            step.pageCondition = { expected: `页面显示 "${w.text}"`, observed: w.text, met: true, ts: Date.now() };
          } else if (w.target || w.selector) {
            await resolveLocator(page, w.target || w.selector).waitFor({ state: w.state || 'visible', timeout: wTimeout });
            step.pageCondition = { expected: `元素就绪 ${summarizeTarget(w.target || w.selector)}`, observed: w.state || 'visible', met: true, ts: Date.now() };
          }
        } catch (waitErr) {
          step.pageCondition = {
            expected: w.text || w.url || summarizeTarget(w.target || w.selector),
            observed: `等待超时 (${page.url()})`,
            met: false,
            ts: Date.now(),
          };
          step.phase = isCommit ? 'needs_verification' : 'failed';
          await this.capturePreview(st, tabId).catch(() => {});
          st.status = isCommit ? 'needs_verification' : 'idle';
          st.inFlightStepId = null;
          this.recordStep(st, step);
          await this.emitState(st);
          const e2 = new Error(`动作已发出，但等待页面条件超时：${waitErr.message}`);
          e2.code = isCommit ? 'NEEDS_VERIFICATION' : 'WAIT_TIMEOUT';
          e2.status = 408;
          e2.step = step;
          throw e2;
        }
      }

      // If this was a commit action and not yet independently verified, mark needs_verification if requested or action_done
      step.phase = isCommit ? 'needs_verification' : 'executing';
      if (!isCommit) step.phase = 'action_done';
      if (st.takeover.active && st.takeover.interruptedStepId === stepId) {
        step.phase = 'needs_verification';
      }

      this.recordStep(st, step);

      if (page && !page.isClosed()) {
        await this.capturePreview(st, tabId);
        if (['navigate', 'click', 'switch_tab', 'new_tab', 'back', 'reload', 'dialog'].includes(type)) {
          await this.snapshot(sessionId, browserKey, { tabId, source }).catch(() => {});
        }
      }

      const rec = this.pushAction(st, {
        stepId,
        tabId,
        type,
        summary,
        status: 'ok',
        url: page && !page.isClosed() ? page.url() : '',
      });

      st.inFlightStepId = null;
      st.status = this.computeStatus(st);
      const state = await this.emitState(st);
      return {
        step,
        action: rec,
        result,
        observationVersion: st.tabMeta.get(tabId)?.observationVersion || 0,
        state,
      };
    } catch (err) {
      if (!err.step) {
        step.summary = summary;
        step.actionDispatched = {
          status: isCommit ? 'timeout' : 'error',
          summary,
          error: err.message,
          ts: Date.now(),
          url: page && !page.isClosed() ? page.url() : '',
        };
        step.phase = isCommit ? 'needs_verification' : 'failed';
        this.recordStep(st, step);
      }
      st.inFlightStepId = null;
      st.status = this.computeStatus(st);
      const rec = this.pushAction(st, {
        stepId,
        tabId,
        type,
        summary,
        status: 'error',
        error: err.message,
        url: page && !page.isClosed() ? page.url() : '',
      });
      await this.emitState(st);
      err.actionRecord = rec;
      err.step = step;
      throw err;
    }
  }

  /**
   * Batch deterministic steps (e.g. fill multiple fields) on a bound tab.
   * Stops immediately on takeover, precondition failure, stale observation, or error,
   * reporting completed, paused, and remaining steps.
   */
  async performBatch(sessionId, browserKey, { tabId = null, observationVersion = undefined, steps = [], source = 'agent' }) {
    const st = await this.ensureSession(sessionId, browserKey);
    if (!Array.isArray(steps) || steps.length === 0) {
      throw new Error('Batch requires a non-empty steps array');
    }

    const completed = [];
    let paused = null;
    const remaining = [];
    let currentObs = observationVersion;
    const resolved = this.resolveTargetTab(st, tabId, source);
    const boundTabId = resolved.tabId;

    for (let i = 0; i < steps.length; i++) {
      const item = steps[i];
      if (source === 'agent' && st.takeover.active) {
        paused = { index: i, step: item, reason: 'TAKEOVER_ACTIVE' };
        remaining.push(...steps.slice(i + 1));
        break;
      }
      try {
        const res = await this.performAction(sessionId, browserKey, {
          ...item,
          tabId: item.tabId || boundTabId,
          observationVersion: currentObs,
          source,
        });
        completed.push({ index: i, step: res.step, result: res.result });
        currentObs = res.observationVersion;
      } catch (err) {
        paused = {
          index: i,
          step: item,
          code: err.code || 'BATCH_STEP_FAILED',
          reason: err.message,
          details: err.details || null,
        };
        remaining.push(...steps.slice(i + 1));
        break;
      }
    }

    const snap = await this.snapshot(sessionId, browserKey, { tabId: boundTabId, source }).catch(() => null);
    const state = await this.emitState(st);
    return {
      tabId: boundTabId,
      observationVersion: snap?.observationVersion || currentObs,
      completed,
      paused,
      remaining,
      snapshot: snap,
      state,
    };
  }

  /**
   * Mark a specific step as needs_verification (e.g. client detected disconnect during commit).
   */
  async markStepNeedsVerification(sessionId, browserKey, { stepId, reason = '提交后连接中断，结果待只读核实' }) {
    const st = await this.ensureSession(sessionId, browserKey);
    const target = stepId
      ? st.steps.find((s) => s.id === stepId)
      : [...st.steps].reverse().find((s) => s.isCommit || s.type === 'click');
    if (target) {
      target.phase = 'needs_verification';
      target.needsVerificationReason = reason;
      this.recordStep(st, target);
    }
    st.status = this.computeStatus(st);
    return this.emitState(st);
  }

  /**
   * Independent read-only verification — attaches Layer 3 business evidence & updates checkpoint.
   */
  async verify(sessionId, browserKey, check) {
    const st = await this.ensureSession(sessionId, browserKey);
    const source = check.source || 'agent';
    const { tabId, page } = this.resolveTargetTab(st, check.tabId || null, source);
    if (!page || page.isClosed()) throw new Error('No active browser tab');

    const ev = await this.evaluateCheck(page, check);
    await this.capturePreview(st, tabId);

    const record = {
      id: crypto.randomUUID(),
      ts: Date.now(),
      tabId,
      stepId: check.stepId || null,
      recordId: check.recordId || null,
      type: check.type,
      target: summarizeTarget(check.target),
      passed: ev.passed,
      expected: ev.expected,
      observed: ev.observed,
      url: ev.url,
      title: ev.title,
      screenshotTs: st.lastScreenshotTs,
    };

    st.verifications.push(record);
    if (st.verifications.length > 40) st.verifications.splice(0, st.verifications.length - 40);

    // Link Layer 3 business verification back to the target or pending step
    const linkedStep = check.stepId
      ? st.steps.find((s) => s.id === check.stepId)
      : [...st.steps].reverse().find((s) => s.phase === 'needs_verification') || st.steps[st.steps.length - 1];

    if (linkedStep) {
      linkedStep.businessVerified = {
        passed: record.passed,
        type: record.type,
        expected: record.expected,
        observed: record.observed,
        recordId: record.recordId,
        tabId,
        url: record.url,
        ts: record.ts,
        screenshotTs: record.screenshotTs,
      };
      if (record.passed) {
        linkedStep.phase = 'verified';
      } else if (check.cannotVerify) {
        linkedStep.phase = 'paused';
        linkedStep.missingEvidence = check.missingEvidence || `未找到预期证据: ${record.expected}`;
      }
      this.recordStep(st, linkedStep);
    }

    if (record.passed) {
      st.lastCheckpoint = {
        stepId: linkedStep?.id || record.id,
        tabId,
        url: record.url,
        recordId: record.recordId,
        evidence: record.observed,
        ts: record.ts,
      };
    }

    st.status = this.computeStatus(st);
    this.emitToBound(st.key, 'browser_verify', record);
    const state = await this.emitState(st);
    return { verification: record, checkpoint: st.lastCheckpoint, state };
  }

  async startScreencast(st) {
    await this.stopScreencast(st);
    const page = this.getActivePage(st);
    if (!page || page.isClosed()) return;
    try {
      const cdp = await st.context.newCDPSession(page);
      st.screencastCdp = cdp;
      cdp.on('Page.screencastFrame', async (ev) => {
        try {
          await cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId });
        } catch {}
        if (!st.takeover.active) return;
        st.lastScreenshot = Buffer.from(ev.data, 'base64');
        st.lastScreenshotTs = Date.now();
        this.emitToBound(st.key, 'browser_frame', {
          dataUrl: `data:image/jpeg;base64,${ev.data}`,
          width: ev.metadata?.deviceWidth || 1280,
          height: ev.metadata?.deviceHeight || 800,
          ts: st.lastScreenshotTs,
        });
      });
      await cdp.send('Page.startScreencast', {
        format: 'jpeg',
        quality: 65,
        maxWidth: 1280,
        maxHeight: 800,
        everyNthFrame: 1,
      });
    } catch {
      st.screencastTimer = setInterval(async () => {
        if (!st.takeover.active) return;
        const buf = await this.capturePreview(st);
        if (buf) {
          this.emitToBound(st.key, 'browser_frame', {
            dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`,
            width: 1280,
            height: 800,
            ts: st.lastScreenshotTs,
          });
        }
      }, 450);
    }
  }

  async stopScreencast(st) {
    if (st.screencastTimer) {
      clearInterval(st.screencastTimer);
      st.screencastTimer = null;
    }
    if (st.screencastCdp) {
      try { await st.screencastCdp.send('Page.stopScreencast'); } catch {}
      try { await st.screencastCdp.detach(); } catch {}
      st.screencastCdp = null;
    }
  }

  async restartScreencast(st) {
    if (!st.takeover.active) return;
    await this.startScreencast(st);
  }

  async startTakeover(sessionId, browserKey, reason = '用户手动接管（登录 / MFA / 验证码）') {
    const st = await this.ensureSession(sessionId, browserKey);
    const activeTabId = st.activeTabId || st.agentTabId;
    const beforeSnap = await this.snapshot(sessionId, browserKey, { tabId: activeTabId, source: 'user' }).catch(() => null);

    // If an agent step was in-flight when user took over, mark it needs_verification
    let interruptedStepId = null;
    if (st.inFlightStepId) {
      interruptedStepId = st.inFlightStepId;
      const s = st.steps.find((x) => x.id === interruptedStepId);
      if (s) {
        s.phase = 'needs_verification';
        s.needsVerificationReason = '动作发出期间用户接管，交还后需先核对结果';
        this.recordStep(st, s);
      }
    }

    st.takeover = {
      active: true,
      reason,
      startedAt: Date.now(),
      beforeSnapshot: beforeSnap,
      lastReleaseDiff: null,
      interruptedStepId,
    };
    st.status = 'user_control';
    if (activeTabId) st.invalidateTab(activeTabId, 'user_takeover');

    this.pushAction(st, {
      type: 'takeover_start',
      tabId: activeTabId,
      summary: `已开启手动接管：${reason}`,
      status: 'ok',
      url: this.getActivePage(st)?.url() || '',
    });
    await this.capturePreview(st);
    await this.startScreencast(st);
    this.emitToBound(st.key, 'browser_takeover', {
      active: true,
      reason,
      interruptedStepId,
    });
    return this.emitState(st);
  }

  async releaseTakeover(sessionId, browserKey) {
    const st = await this.ensureSession(sessionId, browserKey);
    await this.stopScreencast(st);
    const beforeSnap = st.takeover.beforeSnapshot;
    const interruptedStepId = st.takeover.interruptedStepId;

    st.takeover = {
      active: false,
      reason: null,
      startedAt: null,
      beforeSnapshot: null,
      lastReleaseDiff: null,
      interruptedStepId,
    };

    const targetTabId = st.activeTabId || st.agentTabId;
    if (targetTabId) st.invalidateTab(targetTabId, 'takeover_released');
    const afterSnap = await this.snapshot(sessionId, browserKey, { tabId: targetTabId, source: 'user' }).catch(() => null);
    const diff = diffSnapshots(beforeSnap, afterSnap);
    st.takeover.lastReleaseDiff = diff;
    st.status = this.computeStatus(st);

    this.pushAction(st, {
      type: 'takeover_release',
      tabId: targetTabId,
      summary: diff?.changes?.length
        ? `已交还给 Agent（识别到用户变更：${diff.changes.slice(0, 2).join('；')}）`
        : `已交还给 Agent 并重新读取页面：${afterSnap?.url || ''}`,
      status: 'ok',
      url: afterSnap?.url || '',
    });
    this.emitToBound(st.key, 'browser_takeover', {
      active: false,
      diff,
      interruptedStepId,
    });
    const state = await this.emitState(st);
    return { state, snapshot: afterSnap, diff, interruptedStepId };
  }

  async interact(sessionId, browserKey, input) {
    const st = await this.ensureSession(sessionId, browserKey);
    const page = this.getActivePage(st);
    if (!page || page.isClosed()) throw new Error('No active browser tab');

    if (input.type === 'click') {
      await page.mouse.click(Number(input.x), Number(input.y));
    } else if (input.type === 'dblclick') {
      await page.mouse.dblclick(Number(input.x), Number(input.y));
    } else if (input.type === 'wheel') {
      await page.mouse.wheel(Number(input.deltaX || 0), Number(input.deltaY || 0));
    } else if (input.type === 'type') {
      await page.keyboard.insertText(String(input.text || ''));
    } else if (input.type === 'key') {
      await page.keyboard.press(String(input.key || 'Enter'));
    } else if (input.type === 'navigate') {
      const normalized = /^https?:\/\//i.test(input.url) ? input.url : `https://${input.url}`;
      await page.goto(normalized, { waitUntil: 'domcontentloaded', timeout: 25000 });
    } else if (input.type === 'back') {
      await page.goBack({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {});
    } else if (input.type === 'reload') {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
    }

    if (st.activeTabId) st.invalidateTab(st.activeTabId, 'user_interact');

    const buf = await this.capturePreview(st);
    if (buf) {
      this.emitToBound(st.key, 'browser_frame', {
        dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`,
        width: 1280,
        height: 800,
        ts: st.lastScreenshotTs,
      });
    }
    await this.emitState(st);
    return { ok: true, url: page.url(), screenshotTs: st.lastScreenshotTs };
  }

  getScreenshotBuffer(browserKey) {
    return this.sessions.get(browserKey)?.lastScreenshot || null;
  }

  async closeSession(sessionId, browserKey) {
    const key = browserKey || sessionId;
    const set = this.keyToSessionIds.get(key);
    if (set) {
      set.delete(sessionId);
      if (set.size > 0) return;
      this.keyToSessionIds.delete(key);
    }
    const st = this.sessions.get(key);
    if (!st) return;
    st.closed = true;
    await this.stopScreencast(st);
    try { await st.context.close(); } catch {}
    this.sessions.delete(key);
  }
}
