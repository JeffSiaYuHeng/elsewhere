import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_STT_MODEL = 'gemini-3.5-flash-lite';

export const STT_MODEL_CATALOG = [
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    protocol: 'gemini-chat',
    provider: '2MDB Vertex',
    note: 'Ultra-fast, uses existing 2mdb-token credits, Chinese/English mixed',
    recommended: true,
  },
  {
    id: 'gemini-3.5-flash',
    label: 'Gemini 3.5 Flash',
    protocol: 'gemini-chat',
    provider: '2MDB Vertex',
    note: 'Higher accuracy for technical terms & accents',
    recommended: false,
  },
  {
    id: 'gemini-3-flash-preview',
    label: 'Gemini 3 Flash Preview',
    protocol: 'gemini-chat',
    provider: '2MDB Vertex',
    note: 'Flagship multimodal transcription',
    recommended: false,
  },
  {
    id: 'whisper-large-v3-turbo',
    label: 'Whisper Large v3 Turbo',
    protocol: 'whisper',
    provider: 'Groq / OpenAI-compatible',
    note: 'Requires /audio/transcriptions endpoint (e.g. Groq)',
    recommended: false,
  },
  {
    id: 'gpt-4o-mini-transcribe',
    label: 'GPT-4o Mini Transcribe',
    protocol: 'whisper',
    provider: 'OpenAI',
    note: 'Requires OpenAI /audio/transcriptions endpoint',
    recommended: false,
  },
];

export function detectSttProtocol(model, baseUrl = '') {
  const m = String(model || '').toLowerCase();
  if (m.startsWith('gemini-') || m.includes('/gemini-')) return 'gemini-chat';
  if (m.startsWith('whisper') || m.includes('transcribe')) return 'whisper';
  if (String(baseUrl).includes('llm.onotape.one')) return 'gemini-chat';
  return 'whisper';
}

function inferAudioFormat(mimeType = '', filename = '') {
  const s = `${mimeType} ${filename}`.toLowerCase();
  if (s.includes('wav')) return 'wav';
  if (s.includes('mp3') || s.includes('mpeg')) return 'mp3';
  if (s.includes('mp4') || s.includes('m4a')) return 'mp4';
  if (s.includes('ogg') || s.includes('opus')) return 'ogg';
  if (s.includes('flac')) return 'flac';
  return 'webm';
}

async function maybeTranscodeToWav(audioBytes, format) {
  if (format === 'wav' || format === 'mp3') return { bytes: audioBytes, format };
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'elsewhere-stt-'));
  const inFile = path.join(tmpDir, `in.${format}`);
  const outFile = path.join(tmpDir, 'out.wav');
  try {
    await fs.writeFile(inFile, audioBytes);
    await execFileAsync('ffmpeg', ['-y', '-i', inFile, '-ac', '1', '-ar', '16000', '-f', 'wav', outFile], {
      timeout: 15_000,
    });
    const wavBytes = await fs.readFile(outFile);
    if (wavBytes.length > 44) return { bytes: wavBytes, format: 'wav' };
  } catch {
    // ffmpeg not available or failed; fall back to original format
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
  return { bytes: audioBytes, format };
}

export async function transcribeAudio({
  baseUrl,
  apiKey,
  model = DEFAULT_STT_MODEL,
  language = 'auto',
  audioBytes,
  mimeType = 'audio/webm',
  filename = 'speech.webm',
  fetchImpl = globalThis.fetch,
}) {
  if (!baseUrl || !apiKey) {
    throw Object.assign(new Error('未配置 STT Base URL 或 API Key'), { status: 400 });
  }
  const cleanBase = String(baseUrl).replace(/\/+$/, '');
  const protocol = detectSttProtocol(model, cleanBase);

  if (protocol === 'gemini-chat') {
    const origFmt = inferAudioFormat(mimeType, filename);
    const { bytes, format } = await maybeTranscodeToWav(audioBytes, origFmt);
    const langHint = language && language !== 'auto'
      ? `The speaker is likely using language: ${language}.`
      : 'Preserve the original language(s) (e.g. Chinese, English, or code-mixed).';
    const prompt = `Transcribe the following speech audio verbatim. Output ONLY the transcribed text with natural punctuation. Do not add commentary, timestamps, quotes, or prefixes. If the audio is silent or unintelligible, return an empty string. ${langHint}`;

    const upstream = await fetchImpl(`${cleanBase}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || DEFAULT_STT_MODEL,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              {
                type: 'input_audio',
                input_audio: {
                  data: bytes.toString('base64'),
                  format,
                },
              },
            ],
          },
        ],
        temperature: 0.0,
        max_tokens: 1024,
      }),
      signal: AbortSignal.timeout(60_000),
    });

    const raw = await upstream.text();
    let data = {};
    try { data = JSON.parse(raw); } catch {}
    if (!upstream.ok) {
      const detail = data?.error?.message || data?.message || raw.slice(0, 300) || `HTTP ${upstream.status}`;
      throw Object.assign(new Error(`Gemini STT 返回 ${upstream.status}：${detail}`), { status: 502 });
    }
    const text = String(data?.choices?.[0]?.message?.content || '')
      .replace(/^\[silence\]$/i, '')
      .trim();
    return { text, model, protocol };
  }

  // Standard Whisper / OpenAI /audio/transcriptions
  const form = new FormData();
  form.append('file', new Blob([audioBytes], { type: mimeType }), filename);
  form.append('model', model || 'whisper-large-v3-turbo');
  if (language && language !== 'auto') form.append('language', language);

  const upstream = await fetchImpl(`${cleanBase}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(90_000),
  });
  const raw = await upstream.text();
  let data = {};
  try { data = JSON.parse(raw); } catch {}
  if (!upstream.ok) {
    const detail = data?.error?.message || data?.message || raw.slice(0, 300) || `HTTP ${upstream.status}`;
    throw Object.assign(new Error(`STT 服务返回 ${upstream.status}：${detail}`), { status: 502 });
  }
  return { text: String(data.text || '').trim(), model, protocol };
}
