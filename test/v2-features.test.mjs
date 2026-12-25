import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AgentHookRegistry } from '../server/services/agent-hooks.mjs';
import { buildProjectSpaces } from '../server/routes/v2-routes.mjs';
import { createWorktree, mergeWorktree, removeWorktree } from '../server/worktree.mjs';

test('AgentHookRegistry tracks external terminal states and expires stale records', () => {
  const reg = new AgentHookRegistry({ ttlMs: 10_000 });
  reg.report({ id: 'pane-1', agent: 'claude', state: 'working', title: 'Auth', cwd: '/tmp/app', now: 1000 });
  reg.report({ id: 'pane-2', agent: 'codex', state: 'blocked', title: 'DB', cwd: '/tmp/db', now: 5000 });

  const all = reg.list(6000);
  assert.equal(all.length, 2);
  assert.equal(all[0].id, 'pane-2');

  // After TTL for pane-1 (1000 + 10000 = 11000 < 12000), only pane-2 remains
  const afterTtl = reg.list(12000);
  assert.equal(afterTtl.length, 1);
  assert.equal(afterTtl[0].id, 'pane-2');
});

test('buildProjectSpaces groups sessions by workspaceRoot/cwd with counts', () => {
  const sessions = new Map([
    ['s1', { id: 's1', title: 'Task A', cwd: '/repo/a', cli: 'claude', updatedAt: 100 }],
    ['s2', { id: 's2', title: 'Task B', cwd: '/wt/a', workspaceRoot: '/repo/a', worktree: { branch: 'elsewhere/2', path: '/wt/a' }, cli: 'codex', updatedAt: 200 }],
    ['s3', { id: 's3', title: 'Archived', cwd: '/repo/a', archived: true, updatedAt: 300 }],
  ]);
  const activeRuns = new Map([['s2', { runId: 'r1' }]]);

  const spaces = buildProjectSpaces(sessions, activeRuns);
  assert.equal(spaces.length, 1);
  assert.equal(spaces[0].root, '/repo/a');
  assert.equal(spaces[0].sessionCount, 2);
  assert.equal(spaces[0].runningCount, 1);
  assert.equal(spaces[0].worktreeCount, 1);
});

test('mergeWorktree auto-commits, merges into main branch, and cleans up worktree', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-wt-merge-'));
  const repo = path.join(tmp, 'repo');
  const wtRoot = path.join(tmp, 'worktrees');
  fs.mkdirSync(repo, { recursive: true });
  try {
    execFileSync('git', ['init'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
    fs.writeFileSync(path.join(repo, 'README.md'), 'init\n');
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo });

    const wt = await createWorktree({ repoCwd: repo, id: '12345678-test', rootDir: wtRoot });
    fs.writeFileSync(path.join(wt.path, 'feature.txt'), 'hello from worktree\n');

    const res = await mergeWorktree({
      repoRoot: wt.repoRoot,
      worktreePath: wt.path,
      branch: wt.branch,
      commitMessage: 'feat: add feature.txt',
      deleteAfter: true,
    });

    assert.equal(res.ok, true);
    assert.equal(res.autoCommitted, true);
    assert.equal(res.cleaned, true);
    assert.equal(fs.existsSync(path.join(repo, 'feature.txt')), true);
    assert.equal(fs.existsSync(wt.path), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
