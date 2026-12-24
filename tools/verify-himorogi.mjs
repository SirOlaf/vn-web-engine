/**
 * Checks a Himorogi installation without displaying anything: every archive entry is decoded
 * and recognized, every script is parsed, and the scenario is played from start.s to its end
 * in a host without output, taking each choice in turn.
 *
 *   npm run verify:himorogi -- "/path/to/game" [first option for every choice, default 0]
 */
import {openAsBlob} from 'node:fs';
import {readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {BlobSource} from '../dist/core/source.js';
import {HimorogiConfig} from '../dist/engines/himorogi/config.js';
import {HimorogiFiles, himorogiPathKey} from '../dist/engines/himorogi/files.js';
import {identifyHimorogi} from '../dist/engines/himorogi/revision.js';
import {AREAS} from '../dist/engines/himorogi/runtime/choice.js';
import {FRAME_RATE, HimorogiGame} from '../dist/engines/himorogi/runtime/game.js';
import {IgaArchive} from '../dist/formats/himorogi/iga.js';
import {readScriptRecord} from '../dist/formats/himorogi/script.js';

const [root, option = '0'] = process.argv.slice(2);
if (!root) throw new Error('Pass the game folder.');
const sources = new Map();
for (const name of await readdir(root, {recursive: true})) {
  const key = himorogiPathKey(name);
  if (/\.(iga|dll)$/.test(key))
    sources.set(key, new BlobSource(await openAsBlob(join(root, name))));
}
const library = sources.get('plugin/script.dll');
const revision = await identifyHimorogi(await library.read(0, library.size));
console.log(revision.title);

const SIGNATURES = {bmp: 'BM', png: '\x89PNG', ogg: 'OggS', mpg: '\0\0\x01\xba'};
const names = new Map();
let failures = 0;
for (const [path, source] of sources) {
  if (!path.endsWith('.iga')) continue;
  const archive = await IgaArchive.open(source, path === 'script.iga');
  names.set(path.slice(0, -4), new Set(archive.entries.map(({name}) => name.toLowerCase())));
  let records = 0,
    bad = 0;
  for (const entry of archive.entries) {
    if (path === 'script.iga') {
      const script = await archive.read(entry);
      for (let at = 0; at < script.length; records++) at = readScriptRecord(script, at).next;
      continue;
    }
    const expected = SIGNATURES[entry.name.split('.').pop().toLowerCase()];
    const head = await archive.open(entry).read(0, Math.min(4, entry.size));
    if (!expected || !String.fromCharCode(...head).startsWith(expected)) bad++;
  }
  failures += bad;
  console.log(
    `${path}: ${archive.entries.length} entries${records ? `, ${records} records` : ''}, ${bad} unrecognized`,
  );
}

const missing = new Set(),
  visited = [];
const has = (path) => {
  const slash = path.indexOf('/');
  const found = names
    .get(path.slice(0, slash).toLowerCase())
    ?.has(path.slice(slash + 1).toLowerCase());
  if (!found) missing.add(path);
  return found;
};
const files = new HimorogiFiles((path) => sources.get(path));
let ended = false,
  choices = 0,
  now = 0,
  frames = 0;
const game = new HimorogiGame(
  {
    canvas: {fill() {}, draw() {}, capture() {}, drawCaptured() {}},
    loadImage: async (path) => (has(path) ? {width: 1280, height: 720} : null),
    prefetchImage() {},
    readScript: async (name) => (visited.push(name), files.read(`script/${name}`)),
    createTextLayer: (width, height) => ({width, height, clear() {}, add() {}}),
    playSound: (path) => (has(path), {setVolume() {}, ended: () => true, stop() {}}),
    playMovie: async (path) => Boolean(has(path)),
    saveConfig() {},
    unavailable() {},
    diagnostic() {},
    ended: () => (ended = true),
    random: Math.random,
  },
  revision,
  new HimorogiConfig(),
);
await game.start();
/** The middle of an option. */
const middle = ([left, top, right, bottom]) => [(left + right) >> 1, (top + bottom) >> 1];
let messages = 0,
  last = -1,
  choosing = false;
while (!ended && visited.length < 500) {
  const {mode, message} = game.snapshot();
  if (mode === 'choice') {
    if (!choosing) choices++;
    game.input.move(...middle(AREAS[Number(option)]));
    // The first option stands in for one the choice does not offer.
    if (frames % 200 === 199) game.input.move(...middle(AREAS[0]));
  }
  choosing = mode === 'choice';
  if (message !== last) messages++;
  last = message;
  if (mode !== 'script' && mode !== 'loading' && frames % 2) game.input.press('left');
  game.frame((now += 1000 / FRAME_RATE));
  game.input.release();
  frames++;
  if (mode === 'loading') await new Promise((resolve) => setImmediate(resolve));
}
console.log(
  `Played ${visited.length} scripts, ${messages} messages and ${choices} choices in ${frames} frames; ended: ${ended}.`,
);
console.log(
  `Last script: ${visited.at(-1)}. Missing resources: ${[...missing].join(', ') || 'none'}.`,
);
if (failures || !ended) process.exitCode = 1;
