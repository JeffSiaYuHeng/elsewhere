import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ApprovalStore,
  formatApprovalPreview,
  pickApprovalOutcome,
  publicApproval,
} from '../server/approvals.mjs';

const OPTIONS = [
  { optionId: 'a1', kind: 'allow_once', name: 'Allow once' },
  { optionId: 'a2', kind: 'allow_always', name: 'Always allow' },
  { optionId: 'r1', kind: 'reject_once', name: 'Reject' },
];

function tmpFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-approvals-')), 'approvals.json');
}

test('pickApprovalOutcome prefers once options and cancels when missing', () => {
  assert.deepEqual(pickApprovalOutcome(OPTIONS, 'approve'), {
    outcome: 'selected',
    optionId: 'a1',
    optionKind: 'allow_once',
  });
  assert.deepEqual(pickApprovalOutcome(OPTIONS, 'reject'), {
    outcome: 'selected',
    optionId: 'r1',
    optionKind: 'reject_once',
  });
  assert.deepEqual(pickApprovalOutcome([{ optionId: 'x', kind: 'other' }], 'approve'), {
    outcome: 'cancelled',
  });
  assert.deepEqual(pickApprovalOutcome(null, 'reject'), { outcome: 'cancelled' });
});

test('formatApprovalPreview redacts secrets and caps length', () => {
  const out = formatApprovalPreview({ command: 'curl -H "Authorization: Bearer abcdefghijklmnop" x' });
  assert.ok(!out.includes('abcdefghijklmnop'));
  assert.match(out, /REDACTED/);
  assert.equal(formatApprovalPreview(null), '');
  assert.ok(formatApprovalPreview({ data: 'x'.repeat(5000) }).length <= 2000);
});

test('approve resolves the pending promise and persists a decision', async () => {
  const file = tmpFile();
  const events = [];
  const store = new ApprovalStore({ file, onChange: (kind, rec) => events.push([kind, rec.status]) });
  const { approval, promise } = store.create({
    sessionId: 's1',
    runId: 'r1',
    title: 'Run tests',
    kind: 'execute',
    preview: 'npm test',
    options: OPTIONS,
  });
  assert.equal(approval.status, 'pending');
  assert.equal(store.pending().length, 1);

  const resolved = store.resolve(approval.id, { decision: 'approve' });
  assert.equal(resolved.outcome.optionKind, 'allow_once');
  assert.equal(resolved.approval.status, 'approved');
  assert.equal((await promise).optionId, 'a1');
  assert.equal(store.pending().length, 0);
  assert.deepEqual(events, [
    ['created', 'pending'],
    ['resolved', 'approved'],
  ]);

  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(onDisk.length, 1);
  assert.equal(onDisk[0].status, 'approved');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('timeout denies with the reject option and marks the record expired', async () => {
  const store = new ApprovalStore({ timeoutMs: 25 });
  const { approval, promise } = store.create({
    sessionId: 's1',
    runId: 'r1',
    kind: 'execute',
    options: OPTIONS,
  });
  const outcome = await promise;
  assert.equal(outcome.outcome, 'selected');
  assert.equal(outcome.optionKind, 'reject_once');
  const rec = store.get(approval.id);
  assert.equal(rec.status, 'expired');
  assert.equal(rec.resolution, 'timeout');
});

test('cancelForRun settles pending approvals with cancelled and ignores other runs', async () => {
  const store = new ApprovalStore();
  const a = store.create({ sessionId: 's1', runId: 'r1', kind: 'execute', options: OPTIONS });
  const b = store.create({ sessionId: 's1', runId: 'r2', kind: 'execute', options: OPTIONS });
  assert.equal(store.cancelForRun('s1', 'r1', 'aborted'), 1);
  assert.deepEqual(await a.promise, { outcome: 'cancelled' });
  assert.equal(store.get(a.approval.id).status, 'cancelled');
  assert.equal(store.get(b.approval.id).status, 'pending');
  store.cancelAll('shutdown');
  assert.deepEqual(await b.promise, { outcome: 'cancelled' });
});

test('reload marks pending records from a dead process as expired', () => {
  const file = tmpFile();
  const first = new ApprovalStore({ file });
  first.create({ sessionId: 's1', runId: 'r1', kind: 'execute', options: OPTIONS });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))[0].status, 'pending');

  const second = new ApprovalStore({ file });
  assert.equal(second.pending().length, 0);
  const loaded = JSON.parse(fs.readFileSync(file, 'utf8'))[0];
  assert.equal(loaded.status, 'expired');
  assert.equal(loaded.resolution, 'server_restart');
});

test('publicApproval never leaks the resolver', () => {
  const store = new ApprovalStore();
  const { approval } = store.create({ sessionId: 's1', runId: 'r1', kind: 'execute', options: OPTIONS });
  const pub = publicApproval(store.records.get(approval.id));
  assert.equal(pub.id, approval.id);
  assert.ok(!('settle' in pub));
  assert.ok(!('promise' in pub));
});
