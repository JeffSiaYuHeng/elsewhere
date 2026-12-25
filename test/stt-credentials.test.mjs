import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectSttProtocol, transcribeAudio } from '../server/services/stt.mjs';
import { listProviderCredentials, updateProviderCredential } from '../server/services/credentials.mjs';

test('detectSttProtocol picks gemini-chat for Gemini models and whisper for Whisper models', () => {
  assert.equal(detectSttProtocol('gemini-3.5-flash-lite'), 'gemini-chat');
  assert.equal(detectSttProtocol('gemini-3.5-flash'), 'gemini-chat');
  assert.equal(detectSttProtocol('whisper-large-v3-turbo', 'https://api.groq.com/openai/v1'), 'whisper');
});

test('transcribeAudio sends input_audio to /chat/completions for Gemini models', async () => {
  let calledUrl = '';
  let sentBody = null;
  const mockFetch = async (url, opts) => {
    calledUrl = url;
    sentBody = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: '你好世界' } }] }),
    };
  };

  const out = await transcribeAudio({
    baseUrl: 'https://llm.onotape.one/v1',
    apiKey: 'k-test',
    model: 'gemini-3.5-flash-lite',
    audioBytes: Buffer.from('RIFF....WAVE'),
    mimeType: 'audio/wav',
    filename: 'test.wav',
    fetchImpl: mockFetch,
  });

  assert.equal(calledUrl, 'https://llm.onotape.one/v1/chat/completions');
  assert.equal(sentBody.model, 'gemini-3.5-flash-lite');
  assert.equal(sentBody.messages[0].content[1].type, 'input_audio');
  assert.equal(out.text, '你好世界');
  assert.equal(out.protocol, 'gemini-chat');
});

test('credentials manager masks secrets and updates Pi/Claude/Codex/Copilot configs securely', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-creds-'));
  try {
    updateProviderCredential('pi', { baseUrl: 'https://llm.onotape.one/v1', apiKey: 'sk-pi-secret-9988' }, { homeDir: tmp });
    updateProviderCredential('claude', { baseUrl: 'https://api.anthropic.com', apiKey: 'sk-ant-1234' }, { homeDir: tmp });
    updateProviderCredential('codex', { apiKey: 'sk-codex-5678' }, { homeDir: tmp });
    updateProviderCredential('copilot', { model: 'claude-sonnet-4.5', apiKey: 'gho_copilot_4321' }, { homeDir: tmp });

    const listed = listProviderCredentials({ homeDir: tmp });
    const byId = Object.fromEntries(listed.providers.map((p) => [p.id, p]));

    assert.equal(byId.pi.hasKey, true);
    assert.equal(byId.pi.keyHint, '9988');
    assert.equal(byId.claude.keyHint, '1234');
    assert.equal(byId.codex.keyHint, '5678');
    assert.equal(byId.copilot.keyHint, '4321');
    // Ensure raw secrets are NEVER leaked
    const serialized = JSON.stringify(listed);
    assert.ok(!serialized.includes('sk-pi-secret-9988'));
    assert.ok(!serialized.includes('sk-ant-1234'));
    assert.ok(!serialized.includes('gho_copilot_4321'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
