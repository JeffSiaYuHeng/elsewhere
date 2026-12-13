import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

/**
 * Per-session shadow git repositories used to capture the working tree before
 * every agent run, so a run (and everything after it) can be reverted.
 *
 * The shadow repo lives outside the user's directory (separate git-dir), so a
 * non-git working folder needs no init and a real git repo is never touched.
 */

const GIT_TIMEOUT_MS = 90_000;
const DISK_ESTIMATE_TIMEOUT_MS = 12_000;
const MAX_SNAPSHOT_BYTES = 400 * 1024 * 1024;
const MAX_SHADOW_REPO_BYTES = 2 * 1024 * 1024 * 1024;

// Derived / heavy directories that are never worth snapshotting.
const IGNORED_DIRS = [
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.venv',
  'venv',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache',
  '.tox',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.parcel-cache',
  '.cache',
  '.gradle',
  '.idea',
  'target',
  'coverage',
  '.nyc_output',
];

function run(cmd, args, { cwd, timeout = GIT_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, {
        cwd,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: err?.message || String(err), timedOut: false });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    let killedByTimeout = false;
    const timer = setTimeout(() => {
      if (settled) return;
      killedByTimeout = true;
      try {
        child.kill('SIGKILL');
      } catch {}
    }, timeout);
    child.stdout.on('data', (c) => {
      if (stdout.length < 4 * 1024 * 1024) stdout += c.toString('utf8');
    });
    child.stderr.on('data', (c) => {
      if (stderr.length < 256 * 1024) stderr += c.toString('utf8');
    });
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    child.on('error', (err) =>
      finish({ code: -1, stdout, stderr: `${stderr}${err?.message || ''}`, timedOut: killedByTimeout }),
    );
    child.on('close', (code) => {
      finish({ code: code ?? -1, stdout, stderr, timedOut: killedByTimeout });
    });
  });
}

function safeKey(sessionId) {
  return String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '_');
}

function estimateWorktreeSize(cwd) {
  const args = ['-skx', `--exclude=${IGNORED_DIRS[0]}`];
  for (const dir of IGNORED_DIRS.slice(1)) args.push(`--exclude=${dir}`);
  for (const meta of ['.DS_Store', '*.pyc', '*.pyo', '*.class', '*.o']) args.push(`--exclude=${meta}`);
  args.push(cwd);
  return run('du', args, { timeout: DISK_ESTIMATE_TIMEOUT_MS });
}

function parseKb(stdout) {
  const first = String(stdout || '').trim().split(/\s+/)[0];
  const kb = Number(first);
  return Number.isFinite(kb) && kb > 0 ? kb * 1024 : 0;
}

export class SnapshotManager {
  constructor({ rootDir }) {
    this.rootDir = rootDir;
    this.sessionState = new Map(); // sessionId -> { gitDir, cwd, disabledReason, queue }
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  excludesFor(sessionId) {
    return path.join(this.rootDir, `${safeKey(sessionId)}.excludes`);
  }

  writeExcludes(sessionId, extraPatterns) {
    const lines = [
      ...IGNORED_DIRS.map((d) => `${d}/`),
      '.DS_Store',
      '*.pyc',
      '*.pyo',
      '*.class',
      '*.o',
      ...extraPatterns,
    ];
    try {
      fs.writeFileSync(this.excludesFor(sessionId), `${lines.join('\n')}\n`);
    } catch {}
  }

  stateFor(sessionId) {
    let st = this.sessionState.get(sessionId);
    if (!st) {
      st = {
        gitDir: path.join(this.rootDir, `${safeKey(sessionId)}.git`),
        cwd: null,
        disabledReason: null,
        queue: Promise.resolve(),
      };
      this.sessionState.set(sessionId, st);
    }
    return st;
  }

  /** Serialize git work per session so capture and revert never interleave. */
  withLock(sessionId, fn) {
    const st = this.stateFor(sessionId);
    const next = st.queue.then(fn, fn);
    st.queue = next.catch(() => {});
    return next;
  }

  git(sessionId, args, opts = {}) {
    const st = this.stateFor(sessionId);
    return run(
      'git',
      [
        `--git-dir=${st.gitDir}`,
        `--work-tree=${opts.cwd || st.cwd}`,
        '-c',
        `core.excludesFile=${this.excludesFor(sessionId)}`,
        '-c',
        'core.autocrlf=false',
        '-c',
        'gc.auto=0',
        ...args,
      ],
      { cwd: opts.cwd || st.cwd },
    );
  }

  async ensureRepo(sessionId, cwd) {
    const st = this.stateFor(sessionId);
    if (st.cwd && st.cwd !== cwd) {
      // Working directory changed: old trees no longer describe this tree.
      st.disabledReason = '工作目录已变更，文件快照已重置';
      st.cwd = null;
      try {
        fs.rmSync(st.gitDir, { recursive: true, force: true });
      } catch {}
    }
    if (st.disabledReason) throw new Error(st.disabledReason);
    st.cwd = cwd;
    if (!fs.existsSync(this.excludesFor(sessionId))) this.writeExcludes(sessionId, []);

    if (!fs.existsSync(path.join(st.gitDir, 'HEAD'))) {
      const est = await estimateWorktreeSize(cwd);
      if (est.timedOut) {
        st.disabledReason = '目录过大或不可访问，已跳过文件快照';
        throw new Error(st.disabledReason);
      }
      const bytes = parseKb(est.stdout);
      if (bytes > MAX_SNAPSHOT_BYTES) {
        st.disabledReason = `目录约 ${(bytes / 1024 / 1024 / 1024).toFixed(1)}GB，超过快照上限，已跳过文件快照`;
        throw new Error(st.disabledReason);
      }
      try {
        fs.rmSync(st.gitDir, { recursive: true, force: true });
        fs.mkdirSync(st.gitDir, { recursive: true });
      } catch {}
      const init = await run('git', ['init', '--bare', '--quiet', st.gitDir], { cwd });
      if (init.code !== 0) {
        st.disabledReason = `初始化快照仓库失败：${init.stderr.trim() || 'git init failed'}`;
        throw new Error(st.disabledReason);
      }
      fs.writeFileSync(path.join(st.gitDir, 'pi-remote-worktree'), `${cwd}\n`);
      try {
        fs.writeFileSync(
          path.join(st.gitDir, 'info', 'exclude'),
          `${IGNORED_DIRS.map((d) => `${d}/`).join('\n')}\n`,
        );
      } catch {}
    } else {
      const marker = path.join(st.gitDir, 'pi-remote-worktree');
      const recorded = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : null;
      if (recorded && recorded !== cwd) {
        st.disabledReason = '工作目录已变更，文件快照已重置';
        throw new Error(st.disabledReason);
      }
    }
    return st.gitDir;
  }

  /** Nested git repos cannot be indexed; exclude them so `git add -A` succeeds. */
  async refreshExcludes(sessionId, cwd) {
    const patterns = [];
    let found = { stdout: '' };
    try {
      found = await run(
        'find',
        [cwd, '-xdev', '-name', '.git', '-prune', '-print'],
        { cwd, timeout: DISK_ESTIMATE_TIMEOUT_MS },
      );
    } catch {}
    for (const line of String(found.stdout || '').split('\n')) {
      const p = line.trim();
      if (!p) continue;
      const rel = path.relative(cwd, path.dirname(p));
      if (!rel || rel.startsWith('..')) continue;
      const posix = rel.split(path.sep).join('/');
      if (posix) patterns.push(`/${posix}/`);
    }
    this.writeExcludes(sessionId, patterns);
  }

  async capture(sessionId, cwd) {
    if (!fs.existsSync(cwd)) throw new Error(`工作目录不存在：${cwd}`);
    return this.withLock(sessionId, async () => {
      const st = this.stateFor(sessionId);
      try {
        await this.ensureRepo(sessionId, cwd);
        await this.refreshExcludes(sessionId, cwd);
        const add = await this.git(sessionId, ['add', '-A', '--', '.'], { cwd });
        if (add.code !== 0) {
          st.disabledReason = `文件快照失败：${(add.stderr.trim() || 'git add failed').slice(0, 200)}`;
          throw new Error(st.disabledReason);
        }
        const treeRes = await this.git(sessionId, ['write-tree'], { cwd });
        if (treeRes.code !== 0) {
          st.disabledReason = `文件快照失败：${treeRes.stderr.trim().slice(0, 200)}`;
          throw new Error(st.disabledReason);
        }
        const tree = treeRes.stdout.trim();
        if (!tree) throw new Error('文件快照失败：空的 tree');
        const size = await run('du', ['-sk', st.gitDir], { cwd, timeout: 8000 });
        if (parseKb(size.stdout) > MAX_SHADOW_REPO_BYTES) {
          st.disabledReason = '快照仓库体积超过上限，已停止新的文件快照';
        }
        return { tree, cwd, ts: Date.now() };
      } catch (err) {
        throw err instanceof Error ? err : new Error(String(err));
      }
    });
  }

  async revert(sessionId, snapshot) {
    if (!snapshot?.tree) throw new Error('没有可用的文件快照');
    return this.withLock(sessionId, async () => {
      const st = this.stateFor(sessionId);
      if (!fs.existsSync(st.gitDir)) throw new Error('快照仓库不存在（可能已被清理）');
      const cwd = snapshot.cwd || st.cwd;
      if (!cwd || !fs.existsSync(cwd)) throw new Error('工作目录不存在，无法还原文件');
      const recorded = (() => {
        try {
          return fs.readFileSync(path.join(st.gitDir, 'pi-remote-worktree'), 'utf8').trim();
        } catch {
          return null;
        }
      })();
      if (recorded && recorded !== cwd) throw new Error('工作目录已变更，无法还原该快照');
      st.cwd = cwd;
      await this.refreshExcludes(sessionId, cwd);

      const read = await this.git(sessionId, ['read-tree', snapshot.tree], { cwd });
      if (read.code !== 0) throw new Error(`读取快照失败：${read.stderr.trim().slice(0, 200)}`);
      const checkout = await this.git(sessionId, ['checkout-index', '-a', '-f'], { cwd });
      if (checkout.code !== 0) {
        throw new Error(`还原文件失败：${checkout.stderr.trim().slice(0, 200)}`);
      }
      // Remove files created after the snapshot; ignored paths (node_modules, .git…) survive.
      const clean = await this.git(sessionId, ['clean', '-f', '-d', '-q'], { cwd });
      if (clean.code !== 0) {
        throw new Error(`清理新增文件失败：${clean.stderr.trim().slice(0, 200)}`);
      }
      return { ok: true, cwd };
    });
  }

  isDisabled(sessionId) {
    return Boolean(this.stateFor(sessionId).disabledReason);
  }

  disabledReason(sessionId) {
    return this.stateFor(sessionId).disabledReason || null;
  }

  dispose(sessionId) {
    const st = this.sessionState.get(sessionId);
    if (!st) return;
    try {
      fs.rmSync(st.gitDir, { recursive: true, force: true });
      fs.rmSync(this.excludesFor(sessionId), { force: true });
    } catch {}
    this.sessionState.delete(sessionId);
  }
}

