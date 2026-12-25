import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TITLE_MODEL,
  normalizeTitleModel,
  sanitizeTitle,
  generateSessionTitle,
  generateRunSummary,
} from '../server/llm-helper.mjs';

test('normalizeTitleModel migrates deprecated aliases to gemini-3.5-flash-lite', () => {
  assert.equal(normalizeTitleModel(''), DEFAULT_TITLE_MODEL);
  assert.equal(normalizeTitleModel('gemini-flash-lite-latest'), 'gemini-3.5-flash-lite');
  assert.equal(normalizeTitleModel('gemini-3.1-flash-lite'), 'gemini-3.1-flash-lite');
});

test('sanitizeTitle strips quotes, trailing punctuation, and caps length', () => {
  assert.equal(sanitizeTitle('「修复登录接口！」'), '修复登录接口');
  assert.equal(sanitizeTitle('  "Refactor auth middleware."  '), 'Refactor auth middleware');
  assert.ok(sanitizeTitle('a'.repeat(100)).length <= 48);
});

test('generateSessionTitle falls back to secondary Vertex model on HTTP 404', async () => {
  const seenModels = [];
  const mockFetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    seenModels.push(body.model);
    if (seenModels.length === 1) {
      return { ok: false, status: 404, json: async () => ({}) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '“部署 MCP 服务。”' } }] }),
    };
  };

  const res = await generateSessionTitle({
    baseUrl: 'https://llm.onotape.one/v1',
    apiKey: 'test-key',
    model: 'gemini-3.5-flash-lite',
    userText: '帮我把 Elsewhere 做成 MCP',
    assistantText: '已完成 MCP 服务部署',
    fetchImpl: mockFetch,
  });

  assert.equal(res.title, '部署 MCP 服务');
  assert.equal(res.modelUsed, 'gemini-3.1-flash-lite');
  assert.deepEqual(seenModels, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
});

test('generateRunSummary formats concise summary', async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: 'Added MCP server and 39 passing unit tests.' } }] }),
  });

  const res = await generateRunSummary({
    baseUrl: 'https://llm.onotape.one/v1',
    apiKey: 'test-key',
    transcriptLines: ['User: add mcp', 'Assistant: done'],
    fetchImpl: mockFetch,
  });

  assert.equal(res.summary, 'Added MCP server and 39 passing unit tests.');
});
