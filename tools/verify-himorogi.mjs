/**
 * Checks a Himorogi installation without displaying anything: every archive entry is decoded
 * and recognized, every script is parsed, and the scenario is played from start.s to its end
 * in a host without output, taking each choice in turn. Saves are written along the way and
 * restored in another game, as are the saves of the original found in its save folder. Scripts the
 * title and the list of endings start by themselves are played last.
 *
 *   npm run verify:himorogi -- "/path/to/game" [options to take, in turn, default 0]
 *     [clear flags of an earlier playthrough, separated by commas]
 */
import {openAsBlob} from 'node:fs';
import {readdir, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {BlobSource} from '../dist/core/source.js';
import {HimorogiConfig} from '../dist/engines/himorogi/config.js';
import {HimorogiFiles, himorogiPathKey} from '../dist/engines/himorogi/files.js';
import {identifyHimorogi} from '../dist/engines/himorogi/revision.js';
import {AREAS} from '../dist/engines/himorogi/runtime/choice.js';
import {FRAME_RATE, HimorogiGame} from '../dist/engines/himorogi/runtime/game.js';
import {
  decodeSave,
  encodeSave,
  isSaveFileName,
  QUICK_SLOT,
  saveFileName,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_WIDTH,
} from '../dist/engines/himorogi/save-data.js';
import {IgaArchive} from '../dist/formats/himorogi/iga.js';
import {readScriptRecord} from '../dist/formats/himorogi/script.js';

const [root, option = '0', clearedFlags = ''] = process.argv.slice(2);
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

/** Beginnings of files. A mask of an investigation has a byte for every pixel and no header. */
const SIGNATURES = {msk: '', bmp: 'BM', png: '\x89PNG', ogg: 'OggS', mpg: '\0\0\x01\xba'};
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
    if (expected === undefined || !String.fromCharCode(...head).startsWith(expected)) bad++;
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
const sizes = new Map();
/** The size in the header of a PNG or BMP picture. */
async function pictureSize(path) {
  let size = sizes.get(path);
  if (!size) {
    const header = Buffer.from(await (await files.open(path)).read(0, 26));
    size = path.toLowerCase().endsWith('.png')
      ? {width: header.readUInt32BE(16), height: header.readUInt32BE(20)}
      : {width: header.readInt32LE(18), height: Math.abs(header.readInt32LE(22))};
    sizes.set(path, size);
  }
  return size;
}
/** A game without output, whose saves stay in `saves`. */
function createGame(saves, onScript = () => {}) {
  const config = new HimorogiConfig(null, revision);
  for (const flag of clearedFlags.split(',').filter(Boolean)) config.setCleared(Number(flag));
  return new HimorogiGame(
    {
      canvas: {
        fill() {},
        draw() {},
        capture() {},
        drawCaptured() {},
        thumbnail: (width, height) => new Uint8ClampedArray(width * height * 4),
      },
      cursor: {setVisible() {}},
      display: {fullScreen: false, setFullScreen() {}, stretch: false, setStretch() {}},
      loadImage: async (path) => (has(path) ? pictureSize(path) : null),
      decodeImage: async () => ({width: THUMBNAIL_WIDTH, height: THUMBNAIL_HEIGHT}),
      prefetchImage() {},
      readScript: async (name) => (onScript(name), files.read(`script/${name}`)),
      readFile: (path) => files.read(path),
      createTextLayer: (width, height) => ({width, height, clear() {}, add() {}}),
      playSound: (path) => (has(path), {setVolume() {}, ended: () => true, stop() {}}),
      playMovie: async (path) => Boolean(has(path)),
      saveConfig() {},
      readSave: async (name) => saves.get(name) ?? null,
      writeSave: async (name, bytes) => void saves.set(name, bytes),
      localTime: () => new Date(2025, 0, 1),
      notice: (message) => {
        throw new Error(message);
      },
      diagnostic() {},
      quit() {},
      random: Math.random,
    },
    revision,
    config,
  );
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
/** The middle of an area. */
const middle = ([left, top, right, bottom]) => [(left + right) >> 1, (top + bottom) >> 1];
/** The middle of a button of the message window. */
const button = (command) => {
  const {area} = revision.layout.menu.buttons.find((candidate) => candidate.command === command);
  return middle(area);
};
const QUICK_SAVE = button('quick-save');
const QUICK_FILE = saveFileName(QUICK_SLOT);

const maskPoints = new Map();
/** A point in every region of a mask. */
async function examinable(mask) {
  let cached = maskPoints.get(mask);
  if (cached) return cached;
  const regions = await files.read(`system/search${String(mask).padStart(2, '0')}mask.msk`);
  const points = new Map();
  const start = 16 * 1280,
    end = Math.min(regions.length, 701 * 1280);
  for (let at = start; at < end; at++) {
    const region = regions[at];
    if (region && !points.has(region)) points.set(region, [at % 1280, Math.floor(at / 1280)]);
  }
  cached = [...points].sort(([a], [b]) => a - b).map(([, point]) => point);
  maskPoints.set(mask, cached);
  return cached;
}

let now = 0;
const advance = (game) => game.frame((now += 1000 / FRAME_RATE));
async function click(game, point) {
  game.input.move(...point);
  game.input.press('left');
  advance(game);
  game.input.clear();
  while (game.snapshot().mode === 'loading') await settle();
}
/** Restores a save in a new game, maybe returns to a choice, and returns the save it writes. */
async function reload(bytes, rewind = false) {
  const written = new Map();
  const game = createGame(written);
  await game.start('scenario');
  // The screens that load saves restore them the same way.
  await game.restore(decodeSave(bytes, revision.save).state, 1);
  // A choice accepts input from its second frame on.
  advance(game);
  advance(game);
  if (rewind) {
    await click(game, button('rewind'));
    advance(game);
    advance(game);
  }
  await click(game, QUICK_SAVE);
  game.dispose();
  return written.get(QUICK_FILE);
}
/** Whether a save is at the choice of another one, after returning to it. */
function returnsTo(save, original) {
  const [[choice, lines], [expected, all]] = [save, original].map((bytes) => {
    const {state} = decodeSave(bytes, revision.save);
    const {windowStyle, windowShown, bgmLoops, levels, history, search, date, ...kept} = state;
    const {backlog, sprites, ...choice} = kept;
    const places = sprites.map((sprite) => ({...sprite, movement: null}));
    return [JSON.stringify([choice, places]), JSON.stringify(backlog).slice(1)];
  });
  // Of a long backlog, the lines dropped since the choice are lost.
  return choice === expected && all.endsWith(lines);
}

// Saves of the original: their fields survive being read and written again.
for (const name of await readdir(join(root, 'save')).catch(() => [])) {
  if (!isSaveFileName(name)) continue;
  const bytes = new Uint8Array(await readFile(join(root, 'save', name)));
  const save = decodeSave(bytes, revision.save);
  if (!save) {
    failures++;
    console.log(`${name}: not a save of this volume`);
    continue;
  }
  const written = encodeSave(
    save.state,
    new Uint8ClampedArray(THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT * 4),
    revision.save,
  );
  const reloaded = await reload(bytes);
  const same = Buffer.compare(withoutDate(reloaded), withoutDate(written)) === 0;
  if (!same) failures++;
  console.log(
    `${name}: ${save.state.script} at ${save.state.position}, restored ${same ? 'exactly' : 'differently'}`,
  );
}
function withoutDate(save) {
  const block = Buffer.from(save.subarray(save.length - revision.save.size));
  const {date} = revision.save.at;
  block.fill(0, date, date + 12);
  return block;
}

const saves = new Map();
let choices = 0,
  frames = 0,
  reloads = 0,
  rewinds = 0,
  lastChoice = null;
const game = createGame(saves, (name) => visited.push(name));
await game.start('scenario');
let messages = 0,
  last = -1,
  lastMode = '',
  examinations = 0,
  choosing = false,
  due = false;
const ended = () => game.snapshot().screen !== null;
while (!ended() && visited.length < 500) {
  const {mode, message} = game.snapshot();
  const newChoice = mode === 'choice' && !choosing;
  if (newChoice) choices++;
  choosing = mode === 'choice';
  if (message !== last) messages++;
  // Now and then, and at every choice, the game is saved and restored by another one.
  if (message !== last && messages % 20 === 0) due = true;
  last = message;
  const newWait =
    ['search', 'click'].includes(mode) && mode !== lastMode && game.mode.window !== false;
  lastMode = mode;
  if ((due && mode === 'message') || newChoice || newWait) {
    due = false;
    while (mode === 'choice' && !game.mode.screen.ready) advance(game);
    game.interfaceShown = true;
    await click(game, QUICK_SAVE);
    const saved = saves.get(QUICK_FILE);
    if (saved) {
      reloads++;
      const again = await reload(saved);
      if (!again || Buffer.compare(withoutDate(again), withoutDate(saved)) !== 0) {
        failures++;
        console.log(
          `Save at ${game.snapshot().script}:${game.snapshot().position} is restored differently`,
        );
      }
      if (newChoice && revision.rewinds) {
        if (lastChoice) {
          rewinds++;
          const back = await reload(saved, true);
          if (!back || !returnsTo(back, lastChoice)) {
            failures++;
            console.log(`The choice before ${game.snapshot().script} is restored differently`);
          }
        }
        lastChoice = saved;
      }
      saves.clear();
    }
    game.notice.started = null;
  }
  if (mode === 'choice') {
    game.input.move(...middle(AREAS[Number(option[(choices - 1) % option.length])]));
    // The first option stands in for one the choice does not offer.
    if (frames % 200 === 199) game.input.move(...middle(AREAS[0]));
  } else if (mode === 'search') {
    // Everything in the scene is examined in turn.
    const places = await examinable(game.mask);
    game.input.move(...places[examinations % places.length]);
    if (frames % 2) examinations++;
  } else game.input.move(0, 0);
  if (mode !== 'script' && mode !== 'loading' && frames % 2) game.input.press('left');
  advance(game);
  game.input.release();
  frames++;
  if (mode === 'loading') await settle();
}
console.log(
  `Played ${visited.length} scripts, ${messages} messages and ${choices} choices in ${frames} frames; ended: ${ended()}.`,
);
if (examinations) console.log(`Examined ${examinations} things.`);
console.log(`Saved and restored ${reloads} times, returned to ${rewinds} choices.`);
console.log(
  `Last script: ${visited.at(-1)}. Missing resources: ${[...missing].join(', ') || 'none'}.`,
);
// Scripts that are played by themselves: the epilogue, and the endings the player has reached.
let alone = 0;
for (const [action, script] of [
  ['new-game', revision.epilogue?.script],
  ...revision.endings.map(({replay}) => ['replay', replay]),
]) {
  if (!script) continue;
  const single = createGame(new Map());
  await single.start('scenario');
  single.follow({kind: action, script});
  let steps = 0;
  do {
    if (single.snapshot().mode === 'loading') await settle();
    if (steps % 2) single.input.press('left');
    advance(single);
    single.input.release();
  } while (++steps < 100000 && (steps < 10 || single.snapshot().screen === null));
  const expected = action === 'replay' ? 'endings' : 'title';
  const {screen} = single.snapshot();
  if (screen === expected) alone++;
  else {
    failures++;
    console.log(`${script} ended at ${screen} instead of ${expected}`);
  }
  single.dispose();
}
if (alone) console.log(`Played ${alone} scripts by themselves.`);
if (failures || !ended()) process.exitCode = 1;
