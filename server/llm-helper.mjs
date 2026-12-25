/**
 * Lightweight LLM helper backed by 2mdb-token (https://llm.onotape.one/v1).
 * Used for automatic session titling and concise per-run / mobile push summaries.
 * Includes deprecated model migration and automatic fallback across Vertex flash-lite models.
 */

export const DEFAULT_TITLE_MODEL = 'gemini-3.5-flash-lite';

export const FALLBACK_TITLE_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
];

const DEPRECATED_MODELS = new Set([
  'gemini-flash-lite-latest',
  'gemini-2.0-flash-lite',
  'gemini-1.5-flash',
]);

export function normalizeTitleModel(model) {
  const trimmed = typeof model === 'string' ? model.trim() : '';
  if (!trimmed || DEPRECATED_MODELS.has(trimmed)) {
    return DEFAULT_TITLE_MODEL;
  }
  return trimmed;
}

export async function chatCompletion({
  baseUrl,
  apiKey,
  model = DEFAULT_TITLE_MODEL,
  fallbackModels = FALLBACK_TITLE_MODELS,
  messages,
  maxTokens = 64,
  temperature = 0.2,
  timeoutMs = 15_000,
  fetchImpl = globalThis.fetch,
}) {
  if (!baseUrl || !apiKey) {
    throw new Error('LLM baseUrl and apiKey are required');
  }
  const primary = normalizeTitleModel(model);
  const candidates = [primary, ...fallbackModels.filter((m) => m !== primary)];
  const endpoint = `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`;

  let lastErr = null;
  for (const candidate of candidates) {
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: candidate,
          messages,
          max_tokens: maxTokens,
          temperature,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} (${candidate})`);
        err.status = res.status;
        lastErr = err;
        // Retry next fallback on model-not-found / bad-request / rate-limit / server-error
        if ([400, 404, 429, 500, 502, 503, 504].includes(res.status)) continue;
        throw err;
      }
      const data = await res.json();
      const content = String(data?.choices?.[0]?.message?.content || '').trim();
      if (!content) {
        lastErr = new Error(`Empty response (${candidate})`);
        continue;
      }
      return { content, modelUsed: candidate };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('All LLM candidates failed');
}

export function sanitizeTitle(raw) {
  let title = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”「」『』]+|["'“”「」『』]+$/g, '')
    .replace(/[。.!！?？:：;；]+$/g, '')
    .trim();
  if (title.length > 48) title = title.slice(0, 48).trim();
  return title;
}

export async function generateSessionTitle({
  baseUrl,
  apiKey,
  model,
  userText,
  assistantText,
  fetchImpl,
}) {
  const instruction = `You write short chat titles. Given the exchange below, reply with ONLY a concise title in the language of the user (2-6 words, or 4-12 Chinese characters). No quotes, no trailing punctuation, no explanation.\n\nUser: ${String(userText || '').slice(0, 800)}\n\nAssistant: ${String(assistantText || '').slice(0, 800)}`;
  const { content, modelUsed } = await chatCompletion({
    baseUrl,
    apiKey,
    model,
    messages: [{ role: 'user', content: instruction }],
    maxTokens: 48,
    temperature: 0.3,
    fetchImpl,
  });
  const title = sanitizeTitle(content);
  if (!title) throw new Error('empty title');
  return { title, modelUsed };
}

export async function generateRunSummary({
  baseUrl,
  apiKey,
  model,
  transcriptLines,
  fetchImpl,
}) {
  const body = Array.isArray(transcriptLines) ? transcriptLines.join('\n').slice(0, 4000) : String(transcriptLines || '').slice(0, 4000);
  if (!body.trim()) throw new Error('empty transcript');
  const instruction = `Summarize what changed in the last turn in 1-2 short sentences. Mention files/tools only if evident. Reply in the language the user is using. No markdown, no quotes, no preamble.\n\n${body}`;
  const { content, modelUsed } = await chatCompletion({
    baseUrl,
    apiKey,
    model,
    messages: [{ role: 'user', content: instruction }],
    maxTokens: 120,
    temperature: 0.2,
    fetchImpl,
  });
  const summary = content.replace(/\s+/g, ' ').trim().slice(0, 280);
  if (!summary) throw new Error('empty summary');
  return { summary, modelUsed };
}
