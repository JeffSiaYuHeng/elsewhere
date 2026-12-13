import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMissionSnapshot } from '../server/mission.mjs';

function fixture() {
  const now = 1_700_000_000_000;
  const sessions = new Map();
  sessions.set('a', {
    id: 'a',
    title: 'Alpha',
    cwd: '/repo/a',
    cli: 'claude',
    model: 'sonnet',
    permissionMode: 'ask',
    updatedAt: now,
    unread: true,
    queue: [
      { id: 'q1', text: 'next step' },
      { id: 'q2', text: 'and then' },
      { id: 'q3', text: 'ignored' },
    ],
    activeRun: { runId: 'run-a', startedAt: now - 5000, autoResumed: true },
    messages: [
      {
        id: 'm1',
        role: 'assistant',
        runPhase: 'failed',
        timestamp: now - 1000,
        error: 'boom',
        cli: 'claude',
      },
      {
        id: 'm2',
        role: 'assistant',
        runPhase: 'interrupted',
        timestamp: now - 2 * 24 * 60 * 60 * 1000,
        interruptedReason: 'old',
      },
    ],
  });
  sessions.set('b', {
    id: 'b',
    title: 'Beta',
    cwd: '/repo/b',
    cli: 'pi',
    model: 'najib',
    archived: true,
    messages: [],
  });
  sessions.set('c', {
    id: 'c',
    title: 'Gamma',
    cwd: '/repo/c',
    cli: 'codex',
    model: 'gpt',
    messages: [
      {
        id: 'm3',
        role: 'assistant',
        runPhase: 'interrupted',
        startedAt: now - 2000,
        interruptedReason: 'stopped',
      },
    ],
  });
  const activeRuns = new Map([
    [
      'a',
      {
        runId: 'run-a',
        assistantMsg: {
          runPhase: 'running_tool',
          statusText: 'Editing file',
          startedAt: now - 5000,
        },
      },
    ],
  ]);
  const schedules = [
    { id: 's2', name: 'Later', enabled: true, nextRunAt: now + 9000 },
    { id: 's1', name: 'Off', enabled: false, nextRunAt: now + 1000 },
    { id: 's3', name: 'Sooner', enabled: true, nextRunAt: now + 1000 },
  ];
  return { now, sessions, activeRuns, schedules };
}

test('mission snapshot reports runs, queues and stats', () => {
  const { now, sessions, activeRuns, schedules } = fixture();
  const snap = buildMissionSnapshot({ sessions, activeRuns, schedules, now });
  assert.equal(snap.runs.length, 1);
  assert.equal(snap.runs[0].sessionId, 'a');
  assert.equal(snap.runs[0].phase, 'running_tool');
  assert.equal(snap.runs[0].autoResumed, true);
  assert.equal(snap.queues.length, 1);
  assert.equal(snap.queues[0].count, 3);
  assert.deepEqual(snap.queues[0].preview, ['next step', 'and then']);
  assert.deepEqual(snap.stats, {
    sessions: 3,
    unread: 1,
    archived: 1,
    running: 1,
    queued: 3,
    failures24h: 2,
    schedulesEnabled: 2,
    pendingApprovals: 0,
  });
});

test('mission snapshot surfaces pending approvals', () => {
  const { now, sessions, activeRuns } = fixture();
  const snap = buildMissionSnapshot({
    sessions,
    activeRuns,
    now,
    approvals: [{ id: 'ap1', sessionId: 'a', runId: 'run-a', status: 'pending' }],
  });
  assert.equal(snap.stats.pendingApprovals, 1);
  assert.equal(snap.approvals[0].id, 'ap1');
});

test('mission snapshot windows and sorts failures', () => {
  const { now, sessions, activeRuns } = fixture();
  const snap = buildMissionSnapshot({ sessions, activeRuns, now });
  assert.deepEqual(
    snap.failures.map((f) => f.msgId),
    ['m1', 'm3'],
  );
  assert.equal(snap.failures[0].reason, 'boom');
});

test('mission snapshot puts enabled schedules first by next run', () => {
  const { now, sessions, activeRuns, schedules } = fixture();
  const snap = buildMissionSnapshot({ sessions, activeRuns, schedules, now });
  assert.deepEqual(
    snap.schedules.map((s) => s.id),
    ['s3', 's2', 's1'],
  );
});
