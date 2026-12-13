import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listAdapters, getAdapter, getDefaultAdapterId } from '../adapters/index.mjs';

test('every adapter satisfies the shared contract', () => {
  const adapters = listAdapters();
  assert.ok(adapters.length >= 1);
  for (const a of adapters) {
    assert.equal(typeof a.id, 'string', `${a.id}: id`);
    assert.ok(a.id.length > 0);
    assert.equal(typeof a.label, 'string');
    assert.ok(a.label.length > 0);
    assert.equal(typeof a.description, 'string');
    assert.equal(typeof a.transport, 'string');
    assert.equal(typeof a.available, 'boolean');
    assert.equal(typeof a.defaultModel, 'string');
    assert.ok(a.defaultModel.length > 0);
    assert.equal(typeof a.defaultThinking, 'string');
    assert.ok(Array.isArray(a.models) && a.models.length > 0, `${a.id}: models`);
    for (const m of a.models) {
      assert.equal(typeof m.id, 'string');
      assert.equal(typeof m.name, 'string');
    }
    const c = a.capabilities;
    assert.ok(c && typeof c === 'object');
    assert.ok(['cancel', 'detach'].includes(c.stop), `${a.id}: stop mode`);
    assert.ok(Array.isArray(c.thinking));
    if (c.thinking.length) {
      assert.ok(c.thinking.includes(a.defaultThinking), `${a.id}: default thinking in list`);
    }
    for (const key of [
      'models',
      'sessionResume',
      'tools',
      'logs',
      'interactiveInput',
      'rewind',
      'attachments',
    ]) {
      assert.equal(typeof c[key], 'boolean', `${a.id}: capabilities.${key}`);
    }
    if ('interactiveApproval' in c) {
      assert.equal(typeof c.interactiveApproval, 'boolean', `${a.id}: capabilities.interactiveApproval`);
    }
  }
});

test('registry resolves ids and falls back safely', () => {
  const ids = listAdapters().map((a) => a.id);
  assert.ok(ids.includes(getDefaultAdapterId()));
  assert.equal(getAdapter(ids[0]).id, ids[0]);
  assert.equal(getAdapter('does-not-exist').id, 'pi');
});
