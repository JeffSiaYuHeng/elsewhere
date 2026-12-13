import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HOME = os.homedir();
const ADAPTERS_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(ADAPTERS_DIR, '..');
const APP_BIN_DIR = path.join(APP_ROOT, 'bin');

export const BROWSER_MCP_PATH = path.join(APP_ROOT, 'browser-mcp.mjs');
export const BROWSER_SKILL_PATH = path.join(APP_ROOT, 'skills', 'workbench-browser', 'SKILL.md');

export function readBrowserSkillText() {
  try {
    return fs.readFileSync(BROWSER_SKILL_PATH, 'utf8').trim();
  } catch {
    return '';
  }
}

export function buildBrowserEnv(session, runToken) {
  return {
    WB_SESSION_ID: session.id,
    WB_RUN_TOKEN: runToken || '',
    WB_API_BASE: `http://${process.env.HOST || '100.80.13.37'}:${process.env.PORT || 4020}`,
  };
}

export const DEFAULT_PATH = [
  APP_BIN_DIR,
  path.join(HOME, '.local', 'share', 'mise', 'shims'),
  path.join(HOME, '.local', 'bin'),
  process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
].join(':');

/**
 * Resolve a CLI binary from env override or PATH directories.
 */
export function resolveBin(name, envOverride) {
  if (envOverride && fs.existsSync(envOverride)) return envOverride;
  for (const dir of DEFAULT_PATH.split(':')) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // continue
    }
  }
  return null;
}

/**
 * Attach an NDJSON line reader to a readable stream.
 */
export function attachJsonLines(stream, onJson, onRawLine) {
  let buf = '';
  stream.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        onJson(JSON.parse(line));
      } catch {
        if (onRawLine) onRawLine(line);
      }
    }
  });
}

/**
 * Build a clean environment for child CLI processes.
 */
export function buildChildEnv(extra = {}) {
  return {
    ...process.env,
    PATH: DEFAULT_PATH,
    NO_COLOR: '1',
    ...extra,
  };
}

/**
 * Redact potential API keys, bearer tokens, and secrets before sending diagnostics to UI.
 */
export function sanitizeDiagnostics(text) {
  if (!text) return '';
  return String(text)
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\b(sk|pk|rk|ghp|gho|xoxb|xoxp|AIza)[A-Za-z0-9_\-]{10,}\b/g, '$1-[REDACTED]')
    .replace(/(API_KEY|TOKEN|SECRET|PASSWORD|AUTHORIZATION)\s*[:=]\s*['"]?[^\s'"]{6,}['"]?/gi, '$1=[REDACTED]');
}

/**
 * Map raw upstream / CLI error text into a structured UI error category + concise message.
 */
export function classifyError(rawText, exitCode = null) {
  const clean = sanitizeDiagnostics(rawText || '').trim();
  const lower = clean.toLowerCase();

  if (
    lower.includes('not logged in') ||
    lower.includes('no_credential') ||
    lower.includes('authentication_failed') ||
    lower.includes('invalid api key') ||
    lower.includes('unauthorized') ||
    /\b401\b/.test(lower) ||
    /\b403\b/.test(lower)
  ) {
    return {
      code: 'auth_invalid',
      title: '凭据无效或未登录',
      message: clean || '上游 provider 认证失败，请在本机检查登录态或 API 凭据。',
    };
  }

  if (
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('too many requests') ||
    lower.includes('quota') ||
    /\b429\b/.test(lower)
  ) {
    return {
      code: 'rate_limit',
      title: '触发限流',
      message: clean || '上游 provider 返回限流，请稍后重试。',
    };
  }

  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('etimedout') ||
    lower.includes('deadline exceeded')
  ) {
    return {
      code: 'timeout',
      title: '请求超时',
      message: clean || '上游响应超时，请稍后重试。',
    };
  }

  if (
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('econnreset') ||
    lower.includes('network') ||
    lower.includes('fetch failed') ||
    lower.includes('socket hang up')
  ) {
    return {
      code: 'connection_failed',
      title: '连接失败',
      message: clean || '无法连接到上游服务，请检查网络或服务状态。',
    };
  }

  return {
    code: 'process_error',
    title: exitCode !== null ? `执行失败 (退出码 ${exitCode})` : '执行失败',
    message: clean || (exitCode !== null ? `进程异常退出 (exit ${exitCode})` : '发生未知错误'),
  };
}
