import { useEffect, useState } from 'react';
import { Check, KeyRound, Loader2, RefreshCw, ShieldCheck, Trash2, Zap } from 'lucide-react';

export interface ProviderCredentialItem {
  id: string;
  label: string;
  description: string;
  configPath: string;
  baseUrl?: string;
  model?: string;
  providerKey?: string;
  hasKey: boolean;
  keyHint: string | null;
}

export function ProviderKeysPanel() {
  const [providers, setProviders] = useState<ProviderCredentialItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, { baseUrl: string; model: string; apiKey: string }>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const hydrateDrafts = (list: ProviderCredentialItem[]) => {
    const next: Record<string, { baseUrl: string; model: string; apiKey: string }> = {};
    for (const p of list) {
      next[p.id] = {
        baseUrl: p.baseUrl || '',
        model: p.model || '',
        apiKey: '',
      };
    }
    setDrafts(next);
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/credentials');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list = Array.isArray(data.providers) ? data.providers : [];
      setProviders(list);
      hydrateDrafts(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load provider credentials');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const updateDraft = (id: string, field: 'baseUrl' | 'model' | 'apiKey', value: string) => {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || { baseUrl: '', model: '', apiKey: '' }), [field]: value },
    }));
  };

  const handleSave = async (p: ProviderCredentialItem, clearKey = false) => {
    setSavingId(p.id);
    setError(null);
    const d = drafts[p.id] || { baseUrl: '', model: '', apiKey: '' };
    try {
      const res = await fetch(`/api/credentials/${encodeURIComponent(p.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: d.baseUrl,
          model: d.model,
          providerKey: p.providerKey,
          ...(clearKey ? { clearKey: true } : d.apiKey.trim() ? { apiKey: d.apiKey.trim() } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      if (Array.isArray(data.providers)) {
        setProviders(data.providers);
        hydrateDrafts(data.providers);
      }
      setSavedId(p.id);
      setTimeout(() => setSavedId((cur) => (cur === p.id ? null : cur)), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingId(null);
    }
  };

  const handleTestGateway = async () => {
    setTesting(true);
    setTestResult(null);
    const d = drafts.elsewhere || { baseUrl: '', apiKey: '' };
    try {
      const res = await fetch('/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: d.baseUrl || undefined,
          apiKey: d.apiKey.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setTestResult({
          ok: true,
          text: `Connected · ${data.modelCount ?? 0} models · ${data.latencyMs ?? 0}ms`,
        });
      } else {
        setTestResult({ ok: false, text: data.error || `HTTP ${data.status || 500}` });
      }
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setTesting(false);
    }
  };

  if (loading && providers.length === 0) {
    return (
      <div className="space-y-2.5 py-2">
        {[1, 2, 3].map((n) => (
          <div key={n} className="skeleton-shimmer h-28 rounded-xl border border-white/10" />
        ))}
      </div>
    );
  }

  const inputCls =
    'w-full rounded-lg border border-white/12 bg-[#141414] px-2.5 py-1.5 font-mono text-[12px] text-zinc-100 placeholder-zinc-600 outline-none focus:border-sky-400/50';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between rounded-xl border border-sky-500/20 bg-sky-500/[0.07] px-3 py-2 text-[12px] text-sky-200/90">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-sky-400" />
          <span>Keys are stored locally with mode 0600 and never sent back in plaintext.</span>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="ml-2 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-sky-300 hover:bg-white/10"
          title="Reload"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">
          {error}
        </div>
      )}

      {providers.map((p, idx) => {
        const d = drafts[p.id] || { baseUrl: '', model: '', apiKey: '' };
        const saving = savingId === p.id;
        const justSaved = savedId === p.id;
        return (
          <div
            key={p.id}
            style={{ "--stagger-i": idx } as React.CSSProperties}
            className="stagger-reveal flex flex-col gap-2.5 rounded-[14px] border border-white/10 bg-[#0c0c0c] p-3.5 transition duration-150 hover:border-white/16"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-3.5 w-3.5 text-zinc-400" />
                  <span className="text-[13.5px] font-medium text-white">{p.label}</span>
                </div>
                <div className="mt-0.5 text-[11.5px] text-zinc-400">{p.description}</div>
                <div className="mt-0.5 font-mono text-[10.5px] text-zinc-500">{p.configPath}</div>
              </div>
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10.5px] ${
                  p.hasKey
                    ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                    : 'border-white/10 bg-white/5 text-zinc-400'
                }`}
              >
                {p.hasKey ? `••••${p.keyHint || ''}` : 'Not set'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {p.id !== 'codex' && (
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-zinc-400">Base URL</span>
                  <input
                    value={d.baseUrl}
                    onChange={(e) => updateDraft(p.id, 'baseUrl', e.target.value)}
                    placeholder={p.id === 'claude' ? 'https://api.anthropic.com' : 'https://llm.onotape.one/v1'}
                    className={inputCls}
                    spellCheck={false}
                  />
                </label>
              )}
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-zinc-400">API Key / Token</span>
                <input
                  type="password"
                  value={d.apiKey}
                  onChange={(e) => updateDraft(p.id, 'apiKey', e.target.value)}
                  placeholder={p.hasKey ? `Saved ••••${p.keyHint || ''} (leave blank to keep)` : 'Paste new API key…'}
                  className={inputCls}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-2">
                {p.id === 'elsewhere' && (
                  <button
                    type="button"
                    disabled={testing}
                    onClick={() => void handleTestGateway()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[12px] text-zinc-200 transition hover:bg-white/12 disabled:opacity-50"
                  >
                    {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5 text-amber-300" />}
                    <span>Test Gateway</span>
                  </button>
                )}
                {p.id === 'elsewhere' && testResult && (
                  <span className={`text-[11.5px] ${testResult.ok ? 'text-emerald-300' : 'text-red-300'}`}>
                    {testResult.ok ? '✓ ' : '✗ '}
                    {testResult.text}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {p.hasKey && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave(p, true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-500/25 px-2 py-1 text-[11.5px] text-red-300 transition hover:bg-red-500/15 disabled:opacity-50"
                    title="Clear stored key"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Clear</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(p, false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#eceef2] px-3 py-1 text-[12px] font-medium text-black transition hover:bg-white disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : justSaved ? (
                    <Check className="h-3.5 w-3.5 text-emerald-700" />
                  ) : null}
                  <span>{justSaved ? 'Saved' : 'Save'}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
