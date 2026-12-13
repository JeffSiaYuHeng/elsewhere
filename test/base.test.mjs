import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import {
  attachJsonLines,
  sanitizeDiagnostics,
  classifyError,
} from '../adapters/base.mjs';

function collectLines(chunks) {
  const stream = new PassThrough();
  const json = [];
  const raw = [];
  attachJsonLines(stream, (v) => json.push(v), (line) => raw.push(line));
  for (const chunk of chunks) stream.write(chunk);
  stream.end();
  return { json, raw };
}

test('attachJsonLines reassembles split chunks and multiple lines', () => {
  const { json, raw } = collectLines([
    '{"type":"a","n":1}\n{"type":"b',
    '","n":2}\n\n',
    'not-json\n',
    '{"type":"c"}\n',
  ]);
  assert.deepEqual(json.map((j) => j.type), ['a', 'b', 'c']);
  assert.deepEqual(raw, ['not-json']);
});

test('sanitizeDiagnostics redacts credentials', () => {
  const input =
    'Authorization: Bearer abcdefghijklmnop\napiKey=sk-1234567890abcdef\nAPI_KEY: supersecretvalue';
  const out = sanitizeDiagnostics(input);
  assert.ok(!out.includes('abcdefghijklmnop'));
  assert.ok(!out.includes('sk-1234567890abcdef'));
  assert.ok(!out.includes('supersecretvalue'));
  assert.ok(out.includes('[REDACTED]'));
});

test('classifyError maps auth, rate limit, timeout, network', () => {
  assert.equal(classifyError('401 Unauthorized').code, 'auth_invalid');
  assert.equal(classifyError('HTTP 429 too many requests').code, 'rate_limit');
  assert.equal(classifyError('request timed out').code, 'timeout');
  assert.equal(classifyError('fetch failed: ECONNREFUSED').code, 'connection_failed');
  assert.equal(classifyError('boom', 2).code, 'process_error');
});

test('classifyError never leaks the raw token', () => {
  const res = classifyError('401 with token sk-abcdef1234567890');
  assert.ok(!JSON.stringify(res).includes('sk-abcdef1234567890'));
});
