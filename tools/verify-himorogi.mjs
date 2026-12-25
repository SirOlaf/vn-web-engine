/**
 * Checks a Himorogi installation without displaying anything: every archive entry is recognized
 * by its beginning, every script is parsed, and the scenario is played from start.s to its end
 * in a host without output, taking each choice in turn. Saves are written along the way and
 * restored in another game, as are the saves of the original found in its save folder. Then every
 * script is played by itself, as are those that the title and the list of endings start, and every
 * screen is used at random, though in the same way every time.
 *
 *   npm run verify:himorogi -- "/path/to/game" [options to take, in turn, default 0]
 *     [clear flags of an earlier playthrough, separated by commas]
 */
import {openAsBlob} from 'node:fs';
import {readdir, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {BlobSource} from '../dist/core/source.js';
import {HimorogiConfig, pictureIndex} from '../dist/engines/himorogi/config.js';
import {HimorogiFiles, himorogiPathKey} from '../dist/engines/himorogi/files.js';
import {identifyHimorogi} from '../dist/engines/himorogi/revision.js';
import {AREAS} from '../dist/engines/himorogi/runtime/choice.js';
import {FRAME_RATE, HimorogiGame} from '../dist/engines/himorogi/runtime/game.js';
import {Investigation} from '../dist/engines/himorogi/runtime/investigation.js';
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
const exists = (path) => {
  const slash = path.indexOf('/');
  const archive = names.get(path.slice(0, slash).toLowerCase());
  return archive?.has(path.slice(slash + 1).toLowerCase()) ?? false;
};
const has = (path) => {
  const found = exists(path);
  if (!found) missing.add(path);
  return found;
};
function fail(message) {
  failures++;
  console.log(message);
}

// Names that only the data of the volume has. The gallery knows from which archive a picture was seen.
const SEEN_AS = ['', 'bgimage', 'fgimage'];
const seenAs = (picture) =>
  SEEN_AS.findIndex((archive) => archive && exists(`${archive}/${picture}`));
for (const picture of revision.pictures.flat())
  if (picture && seenAs(picture) < 0) missing.add(`bgimage/${picture}`);
for (const track of revision.tracks) has(`bgm/${track}.ogg`);
const {samples, comments, comicVoices = []} = revision;
const voices = [
  ...[samples.first, samples.cleared ?? [], comments].flat(2),
  ...comicVoices.flat(2).map(({voice}) => voice),
  ...(revision.hidden ? [revision.hidden.sample] : []),
];
for (const voice of voices) if (voice) has(`voice/${voice}.ogg`);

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
/** Numbers that seem random and are the same in every run. */
let seed = 1;
const random = () => (seed = (seed * 48271) % 0x7fffffff) / 0x7fffffff;
/** The canvas refuses what a browser would draw wrongly or not at all. */
function checkDrawing(image, ...numbers) {
  const [, , , , x, y, width, height] = numbers;
  if (!numbers.every((value) => value === undefined || Number.isFinite(value)))
    throw new Error(`Drawn at ${numbers}`);
  if (x < 0 || y < 0 || x + width > image.width || y + height > image.height)
    throw new Error(`Drawn from ${[x, y, width, height]} of ${image.width}x${image.height}`);
}
/** A game without output, whose saves stay in `saves`. */
function createGame(saves, {onScript = () => {}, quit = () => {}} = {}) {
  const config = new HimorogiConfig(null, revision);
  for (const flag of clearedFlags.split(',').filter(Boolean)) config.setCleared(Number(flag));
  return new HimorogiGame(
    {
      canvas: {
        fill() {},
        draw: checkDrawing,
        capture() {},
        drawCaptured() {},
        thumbnail: (width, height) => new Uint8ClampedArray(width * height * 4),
      },
      cursor: {setVisible() {}},
      display: {fullScreen: false, setFullScreen() {}, stretch: false, setStretch() {}},
      loadImage: async (path) => (has(path) ? pictureSize(path) : null),
      decodeImage: async () => ({width: THUMBNAIL_WIDTH, height: THUMBNAIL_HEIGHT}),
      prefetchImage() {},
      readScript: async (name) => (
        onScript(name),
        has(`script/${name}`) ? files.read(`script/${name}`) : null
      ),
      readFile: async (path) => (has(path) ? files.read(path) : null),
      createTextLayer: (width, height) => ({width, height, clear() {}, add() {}}),
      playSound: (path) => (has(path), {setVolume() {}, ended: () => true, stop() {}}),
      playMovie: async (path) => Boolean(has(path)),
      async saveConfig() {},
      readSave: async (name) => saves.get(name) ?? null,
      writeSave: async (name, bytes) => void saves.set(name, bytes),
      localTime: () => new Date(2025, 0, 1),
      notice: (message) => {
        throw new Error(message);
      },
      diagnostic: (message) => fail(`The engine reports: ${message}`),
      quit,
      random,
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
function examinable(mask) {
  let points = maskPoints.get(mask);
  if (points) return points;
  const found = new Map();
  mask.forEach((region, at) => {
    const x = at % 1280,
      y = Math.floor(at / 1280);
    if (region && !found.has(region) && Investigation.covers({x, y})) found.set(region, [x, y]);
  });
  points = [...found].sort(([a], [b]) => a - b).map(([, point]) => point);
  maskPoints.set(mask, points);
  return points;
}

let now = 0;
const advance = (game) => {
  game.frame((now += 1000 / FRAME_RATE));
  game.draw();
};
/** Lets the files that the game waits for arrive, while its time stands still. */
async function load(game) {
  for (let i = 0; game.snapshot().mode === 'loading'; i++) {
    if (i > 1e6) throw new Error('The game waits forever');
    await settle();
  }
}
async function click(game, point) {
  game.input.move(...point);
  game.input.press('left');
  advance(game);
  game.input.clear();
  await load(game);
}
/** Moves the game on by a frame, with a click in every other one. */
let examined = 0;
async function proceed(game, frame, option) {
  const {mode} = game.snapshot();
  if (mode === 'loading') return load(game);
  if (mode === 'choice') {
    // The first option stands in for one the choice does not offer.
    const offered = option < game.mode.screen.areas.length;
    game.input.move(...middle(AREAS[offered ? option : 0]));
  } else if (mode === 'search') {
    // Everything in the scene is examined in turn.
    const places = examinable(game.mode.screen.mask);
    game.input.move(...places[examined % places.length]);
    if (frame % 2) examined++;
  } else game.input.move(0, 0);
  if (mode !== 'script' && frame % 2) game.input.press('left');
  advance(game);
  game.input.release();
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
const originals = await readdir(join(root, 'save')).catch((error) => {
  if (error.code === 'ENOENT') return [];
  throw error;
});
if (!originals.some(isSaveFileName)) console.log('No saves of the original.');
for (const name of originals) {
  if (!isSaveFileName(name)) continue;
  const bytes = new Uint8Array(await readFile(join(root, 'save', name)));
  const save = decodeSave(bytes, revision.save);
  if (!save) {
    fail(`${name}: not a save of this volume`);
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

/** The fields of a save that are not as the game has them, apart from its time. */
function differences({date, history, ...saved}, live) {
  const plain = (field, value) => {
    // Where the picture of an empty slot was does not matter.
    if (field === 'sprites')
      value = value.map((slot) => (slot.name ? slot : {...slot, drawn: null}));
    const list = (_, part) => (ArrayBuffer.isView(part) ? [...part] : part);
    return JSON.parse(JSON.stringify(value, list));
  };
  // Not every volume saves every field.
  const found = Object.keys(saved).filter(
    (field) =>
      saved[field] !== undefined &&
      !isDeepStrictEqual(plain(field, saved[field]), plain(field, live[field])),
  );
  // Of the choices taken, it keeps no movements, and not in every volume their backlogs.
  const choice = ({backlog, sprites, ...kept}) => ({
    ...{...kept, history: []},
    sprites: sprites.map((slot) => ({...slot, movement: null})),
  });
  const taken = live.history.slice(live.history.length - history.length);
  if (
    (live.history.length && revision.rewinds && !history.length) ||
    history.some((state, i) => differences(choice(state), choice(taken[i])).length)
  )
    found.push('history');
  return found;
}

const saves = new Map();
let choices = 0,
  frames = 0,
  reloads = 0,
  rewinds = 0,
  lastChoice = null,
  lastState = null;
const game = createGame(saves, {onScript: (name) => visited.push(name)});
await game.start('scenario');
let messages = 0,
  last = -1,
  lastMode = '',
  due = false;
/** The end of the scenario leads to the title, maybe through its logos. */
const ended = (played) => ['title', 'startup'].includes(played.snapshot().screen);
while (!ended(game) && visited.length < 500 && frames < 2e6) {
  const {mode, message} = game.snapshot();
  const newChoice = mode === 'choice' && lastMode !== 'choice';
  if (newChoice) choices++;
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
    const {script, position} = game.snapshot();
    if (!saved) {
      // Some waits only take a click, but messages and choices can always be saved.
      if (!newWait) fail(`No save at ${script}:${position}`);
    } else {
      reloads++;
      lastState = game.captureSave().state;
      const wrong = differences(decodeSave(saved, revision.save).state, lastState);
      if (wrong.length) fail(`The save at ${script}:${position} has another ${wrong.join(', ')}`);
      const again = await reload(saved);
      if (!again || Buffer.compare(withoutDate(again), withoutDate(saved)) !== 0) {
        fail(`The save at ${script}:${position} is restored differently`);
      }
      if (newChoice && revision.rewinds) {
        if (lastChoice) {
          rewinds++;
          const back = await reload(saved, true);
          if (!back || !returnsTo(back, lastChoice)) {
            fail(`The choice before ${script} is restored differently`);
          }
        }
        lastChoice = saved;
      }
      saves.clear();
    }
    game.notice.started = null;
  }
  await proceed(game, frames++, Number(option[Math.max(0, choices - 1) % option.length]));
}
console.log(
  `Played ${visited.length} scripts, ${messages} messages and ${choices} choices in ${frames} frames; ended: ${ended(game)}.`,
);
if (!ended(game)) fail('The scenario does not end.');
if (examined) console.log(`Examined ${examined} things.`);
console.log(`Saved and restored ${reloads} times, returned to ${rewinds} choices.`);
if (!reloads || (revision.rewinds && choices > 1 && !rewinds)) fail('Nothing was restored.');
const lastSave = encodeSave(
  {...lastState, date: [2025, 1, 1, 0, 0, 0]},
  new Uint8ClampedArray(THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT * 4),
  revision.save,
);
game.dispose();

/** Starts something by itself and plays it until `done`, which has to happen. */
async function playAlone(action, option, done) {
  const single = createGame(new Map());
  await single.start('scenario');
  single.follow(action);
  let steps = 0,
    chose = 0,
    before = '';
  try {
    do {
      const {mode} = single.snapshot();
      if (mode === 'choice' && before !== 'choice') chose++;
      before = mode;
      await proceed(single, steps, option);
    } while (++steps < 200000 && (steps < 10 || !done(single)));
    if (!done(single)) fail(`${action.script} does not end`);
  } catch (error) {
    fail(`${action.script}: ${error.stack}`);
  }
  const {screen} = single.snapshot();
  single.dispose();
  return {screen, chose};
}

// Every script by itself, with every option, until the next one: a route only leads through some.
// Those of investigations are parts of others.
let alone = 0;
const parts = Object.values(revision.investigations ?? {}).map((name) => name.toLowerCase());
const whole = [...names.get('script')].filter((script) => !parts.includes(script));
for (const script of whole)
  for (let option = 0; option < AREAS.length; option++) {
    const next = (single) =>
      single.snapshot().screen !== null || single.snapshot().script.toLowerCase() !== script;
    const {chose} = await playAlone({kind: 'new-game', script}, option, next);
    alone++;
    if (!chose) break;
  }
console.log(`Played ${whole.length} scripts by themselves, ${alone} times.`);

// Scripts that the volume starts by themselves: the epilogue, and the endings the player has reached.
for (const [kind, script] of [
  ['new-game', revision.epilogue?.script],
  ...revision.endings.map(({replay}) => ['replay', replay]),
]) {
  if (!script) continue;
  const {screen} = await playAlone(
    {kind, script},
    0,
    (single) => single.snapshot().screen !== null,
  );
  const expected = kind === 'replay' ? 'endings' : 'title';
  if (screen !== expected) fail(`${script} ended at ${screen} instead of ${expected}`);
}

// The logos and the title, and every other screen above the end of the scenario.
const {pages} = revision.layout.extras;
const SCREENS = ['save', 'load', 'configuration', 'backlog', 'exit', 'extras'];
const used = new Set();
for (const name of ['logos', ...SCREENS, ...pages.map(({page}) => page)]) {
  let left = false;
  const stored = new Map([[QUICK_FILE, lastSave]]);
  const menu = createGame(stored, {quit: () => (left = true)});
  for (let flag = 0; flag < 20; flag++) menu.config.setCleared(flag);
  revision.pictures.forEach((variants, i) =>
    variants.forEach((picture, variant) => {
      if (picture && seenAs(picture) > 0)
        menu.config.markPicture(pictureIndex(i, variant), seenAs(picture));
    }),
  );
  try {
    await menu.start(name === 'logos' ? 'logos' : 'scenario');
    if (name !== 'logos') {
      await menu.restore(decodeSave(lastSave, revision.save).state, 1);
      menu.openScreen(name);
      await load(menu);
      if (menu.snapshot().screen !== name) fail(`The screen ${name} does not open`);
    }
    for (let frame = 0; frame < 6000 && !left; frame++) {
      await load(menu);
      used.add(menu.snapshot().screen);
      const {input} = menu;
      if (random() < 0.5) input.move(Math.floor(random() * 1280), Math.floor(random() * 720));
      const what = random();
      if (what < 0.25) input.press('left');
      else if (what < 0.26) input.press('right');
      else if (what < 0.3) input.scroll(what < 0.28 ? 1 : -1);
      advance(menu);
      input.release();
    }
  } catch (error) {
    fail(`The screen ${name}: ${error.stack}`);
  }
  menu.dispose();
}
used.delete(null);
console.log(`Used the screens ${[...used].sort().join(', ')}.`);

console.log(`Missing resources: ${[...missing].join(', ') || 'none'}.`);
if (failures || missing.size) process.exitCode = 1;
