import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

export const GIT_DIFF_MAX_BYTES = 200 * 1024;

export function runGit(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-C', cwd, ...args],
      { timeout: 15_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err && typeof err.code === 'number' && err.code === 1 && stdout) {
          resolve(stdout); // git diff exits 1 when differences exist
          return;
        }
        if (err) {
          reject(Object.assign(new Error(String(stderr || err.message).trim().split('\n')[0] || 'git failed'), {
            gitCode: err.code,
          }));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

export function safeRelPath(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) return null;
  const abs = path.resolve(root, rel);
  const normalizedRoot = path.resolve(root);
  if (abs !== normalizedRoot && !abs.startsWith(normalizedRoot + path.sep)) return null;
  return abs;
}

export async function listGitChanges(session) {
  const cwd = session.cwd;
  if (!fs.existsSync(cwd)) throw Object.assign(new Error('工作目录不存在'), { status: 400 });
  let porcelain;
  try {
    porcelain = await runGit(cwd, ['status', '--porcelain=v1', '-z']);
  } catch {
    return { isGit: false, cwd, branch: null, files: [], stat: '', diff: '' };
  }
  const parts = porcelain.split('\0').filter(Boolean);
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    const xy = entry.slice(0, 2);
    const filePath = entry.slice(3);
    if (xy.includes('R') || xy.includes('C')) i++;
    if (!filePath) continue;
    files.push({ path: filePath, status: xy.trim(), untracked: xy === '??', additions: null, deletions: null });
    if (files.length >= 200) break;
  }
  try {
    const numstat = await runGit(cwd, ['diff', '--numstat', 'HEAD']);
    const map = new Map();
    for (const line of numstat.split('\n')) {
      const [add, del, ...rest] = line.split('\t');
      if (!rest.length) continue;
      map.set(rest.join('\t'), {
        additions: add === '-' ? null : Number(add),
        deletions: del === '-' ? null : Number(del),
      });
    }
    for (const f of files) {
      const hit = map.get(f.path);
      if (hit) {
        f.additions = hit.additions;
        f.deletions = hit.deletions;
      } else if (!f.untracked) {
        f.additions = 0;
        f.deletions = 0;
      }
    }
  } catch {}
  let stat = await runGit(cwd, ['diff', '--stat', 'HEAD']).catch(() => '');
  let diff = await runGit(cwd, ['diff', '--no-color', 'HEAD']).catch(() => '');
  if (Buffer.byteLength(stat) > GIT_DIFF_MAX_BYTES) stat = stat.slice(0, GIT_DIFF_MAX_BYTES);
  if (Buffer.byteLength(diff) > GIT_DIFF_MAX_BYTES) diff = diff.slice(0, GIT_DIFF_MAX_BYTES);
  const branch = await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).then((x) => x.trim()).catch(() => null);
  return { isGit: true, cwd, branch, files, stat, diff };
}

export async function fileDiff(session, rel) {
  const abs = safeRelPath(session.cwd, rel);
  if (!abs) throw Object.assign(new Error('非法路径'), { status: 400 });
  if (!fs.existsSync(session.cwd)) throw Object.assign(new Error('工作目录不存在'), { status: 400 });
  try {
    const realRoot = fs.realpathSync(session.cwd);
    if (fs.existsSync(abs)) {
      const realAbs = fs.realpathSync(abs);
      if (realAbs !== realRoot && !realAbs.startsWith(realRoot + path.sep)) {
        throw Object.assign(new Error('非法路径'), { status: 400 });
      }
    }
  } catch (err) {
    if (err.status) throw err;
  }
  let diff = '';
  try {
    diff = await runGit(session.cwd, ['diff', '--no-color', 'HEAD', '--', rel]);
  } catch (err) {
    throw Object.assign(new Error(err.message), { status: 400 });
  }
  if (!diff && fs.existsSync(abs)) {
    try {
      if (fs.statSync(abs).size > 1024 * 1024) {
        return '（文件超过 1MB，已跳过内容预览）';
      }
      const body = fs.readFileSync(abs, 'utf8');
      diff = `--- /dev/null\n+++ b/${rel}\n${body.split('\n').map((l) => `+${l}`).join('\n')}`;
    } catch {}
  }
  if (Buffer.byteLength(diff) > GIT_DIFF_MAX_BYTES) diff = diff.slice(0, GIT_DIFF_MAX_BYTES);
  return diff;
}
