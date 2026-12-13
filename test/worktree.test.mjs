import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWorktree, worktreeStatus, removeWorktree } from '../server/worktree.mjs';

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-wt-'));
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com']);
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(dir, 'README.md'), 'hello\n');
  execFileSync('git', ['-C', dir, 'add', '.']);
  execFileSync('git', ['-C', dir, 'commit', '-qm', 'init']);
  return dir;
}

test('createWorktree checks out a new branch and reports status', async () => {
  const repo = makeRepo();
  const root = path.join(repo, '.worktrees');
  const wt = await createWorktree({ repoCwd: repo, id: 'abcdef12-3456', rootDir: root });
  assert.equal(wt.repoRoot, fs.realpathSync(repo));
  assert.ok(fs.existsSync(wt.path));
  assert.equal(fs.readFileSync(path.join(wt.path, 'README.md'), 'utf8'), 'hello\n');
  assert.equal(wt.branch, 'elsewhere/abcdef12');

  const clean = await worktreeStatus(wt.repoRoot, wt.path);
  assert.equal(clean.dirty, false);

  fs.writeFileSync(path.join(wt.path, 'README.md'), 'changed\n');
  const dirty = await worktreeStatus(wt.repoRoot, wt.path);
  assert.equal(dirty.dirty, true);
  assert.equal(dirty.files, 1);

  await removeWorktree(wt.repoRoot, wt.path, { force: true });
  assert.equal(fs.existsSync(wt.path), false);
});

test('createWorktree rejects non-git directories', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-plain-'));
  await assert.rejects(
    createWorktree({ repoCwd: dir, id: 'deadbeef', rootDir: path.join(dir, 'w') }),
    /不是 git 仓库/,
  );
});
