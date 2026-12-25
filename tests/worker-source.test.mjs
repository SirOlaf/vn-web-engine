import assert from 'node:assert/strict';
import test from 'node:test';
import {BlobSource, SliceSource, XorSource} from '../dist/core/source.js';
import {openWorkerSource, workerSourceOf} from '../dist/core/worker-source.js';

const bytes = Uint8Array.from({length: 1000}, (_, i) => (i * 7) & 0xff);
const key = Uint8Array.from({length: 256}, (_, i) => (i + 2) & 0xff);

test('a source with a key decodes any range from its place', async () => {
  const source = new XorSource(new SliceSource(new BlobSource(new Blob([bytes])), 100, 700), key);
  assert.equal(source.size, 700);
  const expected = bytes.slice(100, 800).map((byte, i) => byte ^ key[i % 256]);
  for (const [offset, length] of [
    [0, 700],
    [1, 5],
    [255, 258],
    [699, 1],
    [3, 0],
  ])
    assert.deepEqual(await source.read(offset, length), expected.slice(offset, offset + length));
  // What is read from bytes that someone else holds leaves them alone.
  const shared = {
    size: 1000,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
  };
  const before = bytes.slice();
  await new XorSource(shared, key).read(0, 1000);
  assert.deepEqual(bytes, before);
  assert.throws(() => new XorSource(source, new Uint8Array(3)));
});

test('a worker reads part of a local file with a key without a copy of it', async () => {
  const blob = new Blob([bytes]);
  let reads = 0;
  const local = new BlobSource(blob);
  local.read = () => {
    reads++;
    throw new Error('The page read the file');
  };
  const described = await workerSourceOf(new XorSource(new SliceSource(local, 100, 700), key));
  assert.equal(reads, 0);
  assert.equal(described.source.blob, blob);
  const opened = openWorkerSource(structuredClone(described));
  assert.equal(opened.size, 700);
  assert.deepEqual(
    await opened.read(10, 20),
    bytes.slice(110, 130).map((byte, i) => byte ^ key[i + 10]),
  );
});
