import assert from 'node:assert/strict';
import test from 'node:test';
import {claimGame} from '../dist/platform/game-lock.js';

const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

// Node has Web Locks only since a later release than the oldest one that runs the tests.
const skip = !globalThis.navigator?.locks;
test('one page at a time has the saves of a game', {skip}, async () => {
  const release = await claimGame(['engine', 'one']);
  assert.ok(release);
  assert.equal(await claimGame(['engine', 'one']), null);
  const other = await claimGame(['engine', 'two']);
  assert.ok(other);
  release();
  await settled();
  const again = await claimGame(['engine', 'one']);
  assert.ok(again);
  // Letting go twice does not take it from the next one.
  release();
  await settled();
  assert.equal(await claimGame(['engine', 'one']), null);
  again();
  other();
});
