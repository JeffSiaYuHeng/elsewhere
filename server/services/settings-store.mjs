import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_TITLE_MODEL, normalizeTitleModel } from '../llm-helper.mjs';
import { DEFAULT_STT_MODEL } from './stt.mjs';

export const DEFAULT_STT = {
  enabled: true,
  baseUrl: process.env.ELSEWHERE_LLM_BASE_URL || 'https://api.openai.com/v1',
  apiKey: '',
  model: DEFAULT_STT_MODEL,
  language: 'auto',
};

export const DEFAULT_NOTIFY = {
  enabled: false,
  provider: 'webhook',
  url: '',
  topic: '',
  includePreview: true,
  events: { success: true, failure: true, interrupted: false, schedule: true },
};

export function normalizeNotify(stored) {
  const n = stored && typeof stored === 'object' ? stored : {};
  const ev = n.events && typeof n.events === 'object' ? n.events : {};
  return {
    enabled: n.enabled === true,
    provider: n.provider === 'ntfy' ? 'ntfy' : 'webhook',
    url: typeof n.url === 'string' ? n.url.trim() : '',
    topic: typeof n.topic === 'string' ? n.topic.trim() : '',
    includePreview: n.includePreview !== false,
    events: {
      success: ev.success !== false,
      failure: ev.failure !== false,
      interrupted: ev.interrupted === true,
      schedule: ev.schedule !== false,
    },
  };
}

function seedSttKey(stt, homeDir) {
  if (stt.apiKey) return stt;
  try {
    const raw = fs.readFileSync(path.join(homeDir, '.pi', 'agent', 'models.json'), 'utf8');
    const providers = JSON.parse(raw)?.providers || {};
    const first = providers['2mdb'] || Object.values(providers)[0];
    if (typeof first?.apiKey === 'string' && first.apiKey.trim()) {
      stt.apiKey = first.apiKey.trim();
      if (first.baseUrl && (!stt.baseUrl || stt.baseUrl === 'https://api.openai.com/v1')) {
        stt.baseUrl = first.baseUrl;
      }
    }
  } catch {}
  return stt;
}

export function createSettingsStore({ settingsFile, homeDir }) {
  function load() {
    let stored = {};
    try {
      stored = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) || {};
    } catch {}
    return {
      ...stored,
      autoResume: stored.autoResume !== false,
      autoTitle: stored.autoTitle !== false,
      runSummary: stored.runSummary !== false,
      titleModel: normalizeTitleModel(stored.titleModel),
      queueMode: stored.queueMode === 'interrupt' ? 'interrupt' : 'queue',
      theme: ['light', 'dark', 'system'].includes(stored.theme) ? stored.theme : 'dark',
      detailLevel: ['compact', 'standard', 'detailed'].includes(stored.detailLevel)
        ? stored.detailLevel
        : 'standard',
      language: stored.language === 'en' ? 'en' : 'zh',
      pinnedProjects: Array.isArray(stored.pinnedProjects)
        ? stored.pinnedProjects.filter((p) => typeof p === 'string' && p.trim())
        : [],
      maxConcurrentRuns: (() => {
        const n = Number(stored.maxConcurrentRuns);
        return Number.isInteger(n) && n >= 1 && n <= 8 ? n : 4;
      })(),
      notify: normalizeNotify(stored.notify),
      stt: seedSttKey({ ...DEFAULT_STT, ...(stored.stt || {}) }, homeDir),
    };
  }

  let settings = load();

  function persist() {
    try {
      fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2), { mode: 0o600 });
    } catch (err) {
      console.error(`failed to save settings: ${err?.message || err}`);
    }
  }

  function publicNotify() {
    const n = normalizeNotify(settings.notify);
    let urlDisplay = n.url;
    try {
      const u = new URL(n.url);
      if (u.username || u.password) {
        u.username = '';
        u.password = '';
        urlDisplay = u.toString();
      }
    } catch {}
    return { ...n, urlDisplay };
  }

  function publicView() {
    const { apiKey, ...stt } = settings.stt;
    return {
      autoResume: settings.autoResume !== false,
      autoTitle: settings.autoTitle !== false,
      runSummary: settings.runSummary !== false,
      titleModel: settings.titleModel || DEFAULT_TITLE_MODEL,
      queueMode: settings.queueMode === 'interrupt' ? 'interrupt' : 'queue',
      theme: settings.theme || 'dark',
      detailLevel: settings.detailLevel || 'standard',
      language: settings.language || 'zh',
      pinnedProjects: Array.isArray(settings.pinnedProjects) ? settings.pinnedProjects : [],
      maxConcurrentRuns: settings.maxConcurrentRuns || 4,
      notify: publicNotify(),
      stt: {
        ...stt,
        hasApiKey: Boolean(apiKey),
        apiKeyHint: apiKey ? apiKey.slice(-4) : null,
      },
    };
  }

  return {
    get: () => settings,
    persist,
    publicNotify,
    publicSettings: publicView,
    normalizeNotify,
  };
}
