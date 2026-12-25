/**
 * Unified Provider & API Key Configuration Manager.
 * Safely reads (with strict secret masking) and updates host CLI config files:
 *   - Pi:        ~/.pi/agent/models.json
 *   - Claude:    ~/.claude/settings.json
 *   - Codex:     ~/.codex/auth.json
 *   - Copilot:   ~/.copilot/config.json
 * Never exposes raw API keys over HTTP; writes atomically with mode 0600.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function maskSecret(val) {
  if (typeof val !== 'string' || !val.trim()) return { hasKey: false, keyHint: null };
  const s = val.trim();
  return { hasKey: true, keyHint: s.length >= 4 ? s.slice(-4) : '••••' };
}

function readJsonSafe(filePath, fallback = {}) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJsonSecure(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, filePath);
  try { fs.chmodSync(filePath, 0o600); } catch {}
}

export function listProviderCredentials({ homeDir = os.homedir(), elsewhereSettings = null } = {}) {
  const piPath = path.join(homeDir, '.pi', 'agent', 'models.json');
  const claudePath = path.join(homeDir, '.claude', 'settings.json');
  const codexAuthPath = path.join(homeDir, '.codex', 'auth.json');
  const copilotPath = path.join(homeDir, '.copilot', 'config.json');

  // Pi providers
  const piJson = readJsonSafe(piPath, { providers: {} });
  const piProviders = Object.entries(piJson.providers || {}).map(([name, cfg]) => ({
    name,
    baseUrl: cfg?.baseUrl || '',
    api: cfg?.api || 'openai-completions',
    modelCount: Array.isArray(cfg?.models) ? cfg.models.length : 0,
    ...maskSecret(cfg?.apiKey),
  }));

  // Claude Code
  const claudeJson = readJsonSafe(claudePath, {});
  const claudeEnv = claudeJson.env || {};
  const claudeMask = maskSecret(claudeEnv.ANTHROPIC_API_KEY || claudeEnv.ANTHROPIC_AUTH_TOKEN || '');

  // Codex
  const codexAuth = readJsonSafe(codexAuthPath, {});
  const codexMask = maskSecret(codexAuth.OPENAI_API_KEY || '');

  // Copilot
  const copilotJson = readJsonSafe(copilotPath, {});
  const copilotMask = maskSecret(copilotJson.github_token || copilotJson.token || copilotJson.apiKey || '');

  // Elsewhere Gateway (2mdb-token for STT / Title / Summary)
  const stt = elsewhereSettings?.stt || {};
  const elsewhereMask = maskSecret(stt.apiKey || '');

  return {
    providers: [
      {
        id: 'elsewhere',
        label: 'Elsewhere Gateway (2MDB)',
        description: 'Used for Voice STT, auto session titles, and run summaries',
        configPath: '~/.pi/pi-remote/settings.json',
        baseUrl: stt.baseUrl || 'https://llm.onotape.one/v1',
        model: stt.model || 'gemini-3.5-flash-lite',
        ...elsewhereMask,
      },
      {
        id: 'pi',
        label: 'Pi Coding Agent',
        description: 'Custom OpenAI-compatible providers in ~/.pi/agent/models.json',
        configPath: '~/.pi/agent/models.json',
        baseUrl: piProviders[0]?.baseUrl || 'https://llm.onotape.one/v1',
        providerKey: piProviders[0]?.name || '2mdb',
        subProviders: piProviders,
        hasKey: piProviders.some((p) => p.hasKey),
        keyHint: piProviders.find((p) => p.hasKey)?.keyHint || null,
      },
      {
        id: 'claude',
        label: 'Claude Code',
        description: 'Anthropic API key & custom endpoint in ~/.claude/settings.json',
        configPath: '~/.claude/settings.json',
        baseUrl: claudeEnv.ANTHROPIC_BASE_URL || '',
        model: claudeEnv.ANTHROPIC_MODEL || '',
        ...claudeMask,
      },
      {
        id: 'codex',
        label: 'Codex CLI',
        description: 'OpenAI / custom API key in ~/.codex/auth.json',
        configPath: '~/.codex/auth.json',
        baseUrl: '',
        ...codexMask,
      },
      {
        id: 'copilot',
        label: 'GitHub Copilot CLI',
        description: 'Copilot CLI preferences & token in ~/.copilot/config.json',
        configPath: '~/.copilot/config.json',
        baseUrl: copilotJson.baseUrl || '',
        model: copilotJson.model || '',
        ...copilotMask,
      },
    ],
  };
}

export function updateProviderCredential(providerId, payload = {}, { homeDir = os.homedir(), updateElsewhere } = {}) {
  const baseUrl = typeof payload.baseUrl === 'string' ? payload.baseUrl.trim() : undefined;
  const apiKey = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : undefined;
  const model = typeof payload.model === 'string' ? payload.model.trim() : undefined;
  const clearKey = payload.clearKey === true;

  if (providerId === 'elsewhere') {
    if (typeof updateElsewhere !== 'function') throw new Error('Elsewhere settings updater unavailable');
    updateElsewhere({ baseUrl, apiKey, model, clearKey });
    return { ok: true, providerId };
  }

  if (providerId === 'pi') {
    const piPath = path.join(homeDir, '.pi', 'agent', 'models.json');
    const data = readJsonSafe(piPath, { providers: {} });
    if (!data.providers || typeof data.providers !== 'object') data.providers = {};
    const targetName = (typeof payload.providerKey === 'string' && payload.providerKey.trim()) || Object.keys(data.providers)[0] || '2mdb';
    const cur = data.providers[targetName] || { api: 'openai-completions', models: [] };
    if (baseUrl !== undefined && baseUrl) cur.baseUrl = baseUrl;
    if (clearKey) delete cur.apiKey;
    else if (apiKey) cur.apiKey = apiKey;
    data.providers[targetName] = cur;
    writeJsonSecure(piPath, data);
    return { ok: true, providerId, providerKey: targetName };
  }

  if (providerId === 'claude') {
    const claudePath = path.join(homeDir, '.claude', 'settings.json');
    const data = readJsonSafe(claudePath, {});
    if (!data.env || typeof data.env !== 'object') data.env = {};
    if (baseUrl !== undefined) {
      if (baseUrl) data.env.ANTHROPIC_BASE_URL = baseUrl;
      else delete data.env.ANTHROPIC_BASE_URL;
    }
    if (model !== undefined) {
      if (model) data.env.ANTHROPIC_MODEL = model;
      else delete data.env.ANTHROPIC_MODEL;
    }
    if (clearKey) delete data.env.ANTHROPIC_API_KEY;
    else if (apiKey) data.env.ANTHROPIC_API_KEY = apiKey;
    writeJsonSecure(claudePath, data);
    return { ok: true, providerId };
  }

  if (providerId === 'codex') {
    const codexAuthPath = path.join(homeDir, '.codex', 'auth.json');
    const data = readJsonSafe(codexAuthPath, {});
    if (clearKey) delete data.OPENAI_API_KEY;
    else if (apiKey) data.OPENAI_API_KEY = apiKey;
    writeJsonSecure(codexAuthPath, data);
    return { ok: true, providerId };
  }

  if (providerId === 'copilot') {
    const copilotPath = path.join(homeDir, '.copilot', 'config.json');
    const data = readJsonSafe(copilotPath, {});
    if (baseUrl !== undefined) {
      if (baseUrl) data.baseUrl = baseUrl;
      else delete data.baseUrl;
    }
    if (model !== undefined) {
      if (model) data.model = model;
      else delete data.model;
    }
    if (clearKey) delete data.github_token;
    else if (apiKey) data.github_token = apiKey;
    writeJsonSecure(copilotPath, data);
    return { ok: true, providerId };
  }

  throw Object.assign(new Error(`Unknown provider: ${providerId}`), { status: 400 });
}
