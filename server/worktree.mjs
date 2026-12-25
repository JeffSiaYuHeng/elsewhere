import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function git(cwd, args, timeout = 20000) {
  const { stdout } = await run('git', ['-C', cwd, ...args], {
    timeout,
    maxBuffer: 2 * 1024 * 1024,
  });
  return stdout.trim();
}

export async function createWorktree({ repoCwd, id, rootDir, branchName }) {
  let repoRoot;
  try {
    repoRoot = await git(repoCwd, ['rev-parse', '--show-toplevel']);
  } catch {
    throw Object.assign(new Error('当前目录不是 git 仓库，无法使用隔离工作树'), {
      code: 'NOT_GIT',
    });
  }
  const short = String(id).slice(0, 8);
  const branch = (branchName && String(branchName).trim()) || `elsewhere/${short}`;
  const dir = path.join(rootDir, short);
  await fs.mkdir(rootDir, { recursive: true });
  await git(repoRoot, ['worktree', 'add', '-b', branch, dir, 'HEAD']);
  return { path: dir, branch, baseRef: 'HEAD', repoRoot, createdAt: Date.now() };
}

export async function worktreeStatus(repoRoot, worktreePath) {
  const porcelain = await git(worktreePath, ['status', '--porcelain']);
  const lines = porcelain ? porcelain.split('\n').filter(Boolean) : [];
  return { dirty: lines.length > 0, files: lines.length, sample: lines.slice(0, 5) };
}

export async function removeWorktree(repoRoot, worktreePath, { force = false, deleteBranch = null } = {}) {
  const args = ['worktree', 'remove', worktreePath];
  if (force) args.push('--force');
  await git(repoRoot, args);
  if (deleteBranch) {
    try {
      await git(repoRoot, ['branch', force ? '-D' : '-d', deleteBranch]);
    } catch {}
  }
}

export async function mergeWorktree({
  repoRoot,
  worktreePath,
  branch,
  commitMessage = null,
  deleteAfter = false,
}) {
  if (!repoRoot || !worktreePath || !branch) {
    throw new Error('repoRoot, worktreePath, and branch are required');
  }
  const st = await worktreeStatus(repoRoot, worktreePath);
  let autoCommitted = false;
  if (st.dirty) {
    if (!commitMessage) {
      throw Object.assign(new Error('Worktree has uncommitted changes; provide commitMessage or commit first'), {
        code: 'WORKTREE_DIRTY',
      });
    }
    await git(worktreePath, ['add', '-A']);
    await git(worktreePath, ['commit', '-m', commitMessage]);
    autoCommitted = true;
  }

  const targetBranch = await git(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const mergeOutput = await git(repoRoot, ['merge', '--no-ff', branch, '-m', `Merge ${branch} into ${targetBranch}`]);
  let cleaned = false;
  if (deleteAfter) {
    await removeWorktree(repoRoot, worktreePath, { force: false, deleteBranch: branch });
    cleaned = true;
  }
  return { ok: true, targetBranch, branch, autoCommitted, cleaned, mergeOutput };
}
