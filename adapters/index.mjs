import { piAdapter } from './pi.mjs';
import { claudeAdapter } from './claude.mjs';
import { codexAdapter } from './codex.mjs';
import { copilotAdapter } from './copilot.mjs';
import { copilotAcpAdapter } from './acp.mjs';
import { antigravityAdapter } from './antigravity.mjs';

// Register new CLI adapters here — server.mjs and the UI pick them up automatically.
const ALL_ADAPTERS = [
  piAdapter,
  claudeAdapter,
  codexAdapter,
  copilotAdapter,
  copilotAcpAdapter,
  antigravityAdapter,
];

const BY_ID = new Map(ALL_ADAPTERS.map((a) => [a.id, a]));

export function getAdapter(id) {
  return BY_ID.get(id) || piAdapter;
}

export function getDefaultAdapterId() {
  for (const a of ALL_ADAPTERS) {
    if (a.isAvailable()) return a.id;
  }
  return ALL_ADAPTERS[0].id;
}

export function listAdapters() {
  return ALL_ADAPTERS.map((a) => ({
    id: a.id,
    label: a.label,
    description: a.description,
    transport: a.transport || 'cli-json',
    available: a.isAvailable(),
    capabilities: a.capabilities,
    defaultModel: a.getDefaultModel(),
    defaultThinking: a.getDefaultThinking(),
    models: a.getModels(),
  }));
}
