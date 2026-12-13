import fs from 'node:fs';
import crypto from 'node:crypto';
import { sanitizeDiagnostics } from '../adapters/base.mjs';

export const DEFAULT_APPROVAL_TIMEOUT_MS = 120_000;
const MAX_RECORDS = 200;
const ALLOW_KINDS = ['allow_once', 'allow_always'];
const DENY_KINDS = ['reject_once', 'reject_always'];

/**
 * Choose the ACP permission option for a decision. Returns `cancelled` when the
 * agent did not offer a matching option so the caller never invents an optionId.
 */
export function pickApprovalOutcome(options, decision) {
  const list = Array.isArray(options) ? options : [];
  const findFirst = (kinds) => {
    for (const kind of kinds) {
      const hit = list.find((o) => o && o.kind === kind);
      if (hit) return hit;
    }
    const prefix = decision === 'approve' ? 'allow' : 'reject';
    return list.find((o) => o && String(o.kind || '').startsWith(prefix)) || null;
  };
  const chosen = findFirst(decision === 'approve' ? ALLOW_KINDS : DENY_KINDS);
  if (!chosen || !chosen.optionId) return { outcome: 'cancelled' };
  return { outcome: 'selected', optionId: chosen.optionId, optionKind: chosen.kind };
}

export function formatApprovalPreview(rawInput) {
  if (rawInput === null || rawInput === undefined) return '';
  let text;
  if (typeof rawInput === 'string') {
    text = rawInput;
  } else {
    try {
      text = JSON.stringify(rawInput, null, 2);
    } catch {
      text = String(rawInput);
    }
  }
  return sanitizeDiagnostics(text).slice(0, 2000);
}

export function publicApproval(record) {
  if (!record) return null;
  return {
    id: record.id,
    sessionId: record.sessionId,
    runId: record.runId,
    messageId: record.messageId,
    toolCallId: record.toolCallId,
    cli: record.cli,
    cwd: record.cwd,
    title: record.title,
    kind: record.kind,
    preview: record.preview,
    locations: record.locations,
    options: record.options,
    status: record.status,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    resolvedAt: record.resolvedAt,
    resolution: record.resolution,
    optionKind: record.optionKind,
    reason: record.reason,
  };
}

/**
 * Pending approval requests live in memory (a resolver promise per request) and
 * are mirrored to a 0600 JSON file for audit. A pending record found on boot is
 * marked expired: the ACP process that asked for it did not survive the restart.
 */
export class ApprovalStore {
  constructor({ file = null, timeoutMs = DEFAULT_APPROVAL_TIMEOUT_MS, now = () => Date.now(), onChange = () => {} } = {}) {
    this.file = file;
    this.timeoutMs = timeoutMs;
    this.now = now;
    this.onChange = onChange;
    this.records = new Map();
    this.live = new Map();
    this.load();
  }

  load() {
    if (!this.file) return;
    let list;
    try {
      list = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return;
    }
    if (!Array.isArray(list)) return;
    for (const record of list.slice(-MAX_RECORDS)) {
      if (!record || typeof record.id !== 'string') continue;
      if (record.status === 'pending') {
        record.status = 'expired';
        record.resolution = 'server_restart';
        record.reason = 'server_restart';
        record.resolvedAt = record.resolvedAt || this.now();
      }
      this.records.set(record.id, record);
    }
    this.persist();
  }

  persist() {
    if (!this.file) return;
    try {
      const list = [...this.records.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
      try {
        fs.chmodSync(tmp, 0o600);
      } catch {}
      fs.renameSync(tmp, this.file);
    } catch {}
  }

  prune() {
    if (this.records.size <= MAX_RECORDS) return;
    const sorted = [...this.records.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    for (const record of sorted) {
      if (this.records.size <= MAX_RECORDS) break;
      if (record.status === 'pending') continue;
      this.records.delete(record.id);
    }
  }

  create({ sessionId, runId, messageId, toolCallId, cli, cwd, title, kind, preview, locations, options }) {
    const id = crypto.randomUUID();
    const createdAt = this.now();
    const record = {
      id,
      sessionId,
      runId: runId || null,
      messageId: messageId || null,
      toolCallId: toolCallId || null,
      cli: cli || null,
      cwd: cwd || null,
      title: title || kind || 'Tool request',
      kind: kind || 'tool',
      preview: preview || '',
      locations: Array.isArray(locations) ? locations : [],
      options: (Array.isArray(options) ? options : []).map((o) => ({
        optionId: o.optionId,
        kind: o.kind,
        name: o.name,
      })),
      status: 'pending',
      createdAt,
      expiresAt: createdAt + this.timeoutMs,
      resolvedAt: null,
      resolution: null,
      optionKind: null,
      reason: null,
    };
    let settle;
    const promise = new Promise((resolve) => {
      settle = resolve;
    });
    const timer = setTimeout(() => {
      this.resolve(id, { decision: 'timeout', reason: 'timeout' });
    }, this.timeoutMs);
    timer.unref?.();
    record.settle = settle;
    this.live.set(id, { timer, settle });
    this.records.set(id, record);
    this.prune();
    this.persist();
    this.onChange('created', publicApproval(record));
    return { approval: publicApproval(record), promise };
  }

  resolve(id, { decision, reason = null } = {}) {
    const record = this.records.get(id);
    if (!record || record.status !== 'pending') return null;
    const live = this.live.get(id);
    if (live?.timer) clearTimeout(live.timer);
    this.live.delete(id);

    let outcome;
    let status;
    if (decision === 'approve') {
      outcome = pickApprovalOutcome(record.options, 'approve');
      status = outcome.outcome === 'selected' ? 'approved' : 'cancelled';
    } else if (decision === 'reject' || decision === 'timeout') {
      outcome = pickApprovalOutcome(record.options, 'reject');
      status = decision === 'timeout' ? 'expired' : 'rejected';
    } else {
      outcome = { outcome: 'cancelled' };
      status = 'cancelled';
    }

    record.status = status;
    record.resolution = decision;
    record.reason = reason;
    record.resolvedAt = this.now();
    record.optionId = outcome.optionId || null;
    record.optionKind = outcome.optionKind || null;
    delete record.settle;
    this.persist();
    live?.settle?.(outcome);
    this.onChange('resolved', publicApproval(record));
    return { approval: publicApproval(record), outcome };
  }

  cancelForRun(sessionId, runId, reason = 'run_ended') {
    let cancelled = 0;
    for (const record of this.records.values()) {
      if (record.status !== 'pending') continue;
      if (record.sessionId !== sessionId) continue;
      if (runId && record.runId && record.runId !== runId) continue;
      if (this.resolve(record.id, { decision: 'cancel', reason })) cancelled += 1;
    }
    return cancelled;
  }

  cancelAll(reason = 'shutdown') {
    let cancelled = 0;
    for (const record of this.records.values()) {
      if (record.status !== 'pending') continue;
      if (this.resolve(record.id, { decision: 'cancel', reason })) cancelled += 1;
    }
    return cancelled;
  }

  get(id) {
    return publicApproval(this.records.get(id));
  }

  pending() {
    return [...this.records.values()]
      .filter((r) => r.status === 'pending')
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
      .map(publicApproval);
  }

  pendingForSession(sessionId) {
    return this.pending().filter((r) => r.sessionId === sessionId);
  }

  pendingForRun(sessionId, runId) {
    return this.pending().filter((r) => r.sessionId === sessionId && (!runId || r.runId === runId));
  }
}
