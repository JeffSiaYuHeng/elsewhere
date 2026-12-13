import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replayReset } from '../server/events.mjs';

test('replayReset ignores first connections', () => {
  assert.equal(replayReset(0, [{ id: 1 }], 5), false);
  assert.equal(replayReset(-1, [{ id: 1 }], 5), false);
  assert.equal(replayReset(NaN, [], 0), false);
});

test('replayReset treats a lower server seq as a restart', () => {
  assert.equal(replayReset(42, [], 0), true);
  assert.equal(replayReset(42, [{ id: 1 }], 3), true);
});

test('replayReset resets when the buffer is empty', () => {
  assert.equal(replayReset(7, [], 7), true);
});

test('replayReset resets only when the gap was evicted', () => {
  const log = [{ id: 3 }, { id: 4 }, { id: 5 }];
  assert.equal(replayReset(2, log, 5), false);
  assert.equal(replayReset(1, log, 5), true);
  assert.equal(replayReset(5, log, 5), false);
});
