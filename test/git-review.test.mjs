import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safeRelPath } from '../server/git-review.mjs';
import { maskSecret, tokenEquals, writeJsonAtomic, readJsonArray } from '../server/json-store.mjs';

test('safeRelPath blocks path traversal and null bytes', () => {
  const root = '/tmp/demo-repo';
  assert.equal(safeRelPath(root, 'src/index.js'), '/tmp/demo-repo/src/index.js');
  assert.equal(safeRelPath(root, '../etc/passwd'), null);
  assert.equal(safeRelPath(root, '/etc/passwd'), null);
  assert.equal(safeRelPath(root, 'foo\0bar'), null);
});

test('json-store helpers mask secrets, compare tokens, and persist atomically', () => {
  assert.equal(maskSecret(''), '');
  assert.equal(maskSecret('short'), '••••');
  assert.equal(maskSecret('sk-1234567890abcd'), 'sk-1••••abcd');
  assert.equal(tokenEquals('abc', 'abc'), true);
  assert.equal(tokenEquals('abc', 'abd'), false);
  assert.equal(tokenEquals('', ''), false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-store-'));
  const file = path.join(dir, 'items.json');
  writeJsonAtomic(file, [{ id: 1 }]);
  assert.deepEqual(readJsonArray(file), [{ id: 1 }]);
  fs.rmSync(dir, { recursive: true, force: true });
});
