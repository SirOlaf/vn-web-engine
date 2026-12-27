import assert from 'node:assert/strict';
import test from 'node:test';
import {BlobSource} from '../dist/core/source.js';
import {ByteView} from '../dist/core/binary.js';
import {HimorogiConfig, CONFIG_SIZE} from '../dist/engines/himorogi/config.js';
import {himorogiSelectedPath} from '../dist/engines/himorogi/installation-markers.js';
import {
  decodeSave,
  encodeSave,
  isSave,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_WIDTH,
} from '../dist/engines/himorogi/save-data.js';
import {textSlots} from '../dist/engines/himorogi/browser/text-slots.js';
import {HimorogiGame} from '../dist/engines/himorogi/runtime/game.js';
import {AUTOMNE} from '../dist/engines/himorogi/volumes/automne.js';
import {ETE} from '../dist/engines/himorogi/volumes/ete.js';
import {HIVER} from '../dist/engines/himorogi/volumes/hiver.js';
import {PRINTEMPS} from '../dist/engines/himorogi/volumes/printemps.js';
import {ScriptSound} from '../dist/engines/himorogi/runtime/sound.js';
import {MessageLayout} from '../dist/engines/himorogi/runtime/text-layout.js';
import {SpriteTween} from '../dist/engines/himorogi/runtime/tween.js';
import {IgaArchive} from '../dist/formats/himorogi/iga.js';
import {readScriptRecord} from '../dist/formats/himorogi/script.js';
import {InstallationSelectionFiles} from '../dist/platform/installation-picker.js';
import {decodeCp932Code, encodeCp932} from '../dist/text/cp932.js';

const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
const u16 = (value) => [value & 0xff, (value >> 8) & 0xff];
const u32 = (value) => [...u16(value & 0xffff), ...u16(value >>> 16)];
const jis = (text) => [...encodeCp932(text)];

/** The final byte holds a stop bit and seven bits; earlier bytes hold seven bits and a zero. */
function varint(value) {
  const bytes = [((value & 0x7f) << 1) | 1];
  for (let rest = value >>> 7; rest; rest >>>= 7) bytes.unshift((rest & 0x7f) << 1);
  return bytes;
}

function archive(files, complemented = false) {
  const names = [],
    table = [],
    data = [];
  for (const [name, bytes] of files) {
    table.push(...varint(names.length), ...varint(data.length), ...varint(bytes.length));
    names.push(...ascii(name));
    data.push(...bytes.map((byte, i) => byte ^ ((i + 2) & 0xff) ^ (complemented ? 0xff : 0)));
  }
  const encodedNames = names.flatMap(varint);
  return new BlobSource(
    new Blob([
      new Uint8Array([
        ...ascii('IGA0'),
        ...new Array(12).fill(0),
        ...varint(table.length),
        ...table,
        ...varint(encodedNames.length),
        ...encodedNames,
        ...data,
      ]),
    ]),
  );
}

test('IGA archives decode names, contents and ranges', async () => {
  const long = Array.from({length: 700}, (_, i) => i & 0xff);
  const opened = await IgaArchive.open(
    archive([
      ['a.bmp', [1, 2, 3]],
      ['Voice.ogg', long],
    ]),
  );
  assert.deepEqual(
    opened.entries.map((entry) => entry.name),
    ['a.bmp', 'Voice.ogg'],
  );
  assert.deepEqual([...(await opened.read(opened.find('A.BMP')))], [1, 2, 3]);
  const source = opened.open(opened.find('voice.ogg'));
  assert.deepEqual([...(await source.read(300, 5))], long.slice(300, 305));
  assert.equal(opened.find('missing.ogg'), null);
  const scripts = await IgaArchive.open(archive([['start.s', [9, 8]]], true), true);
  assert.deepEqual([...(await scripts.read(scripts.find('start.s')))], [9, 8]);
  await assert.rejects(IgaArchive.open(new BlobSource(new Blob(['no archive here']))));
});

const op = {
  message: (text) => [0x00, 4, 0, jis(text).length, ...jis(text)],
  end: () => [0x01, 4, 0, 0],
  load: (name) => [0x02, 4, 0, name.length, ...ascii(name)],
  set: (index, value) => [0x04, 8, ...u16(index), ...u32(value)],
  ifEqual: (index, value, target) => [6, 16, 0, 0, ...u32(index), ...u32(value), ...u32(target)],
  number: (value) => [0x0c, 8, 0, 0, ...u32(value)],
  wait: (ms) => [0x0e, 8, 0, 0, ...u32(ms)],
  background: (name) => [0x0f, 4, 1, name.length, ...ascii(name)],
  windowFade: (show, ms) => [0x4d, 8, 0, show, ...u32(ms)],
  window: (style) => [0xb6, 4, style, 0],
  showWindow: () => [0x40, 4, 1, 0],
  movie: () => [0xb2, 8, 0, 0, ...u32(0)],
  credits: (version) => [0xb3, 4, 0, version],
  ending: (number) => [0x3a, 4, number, 0],
  cleared: (flag) => [0x21, 4, flag, 0],
  complete: () => [0x57, 4, 0, 0],
  scene: (ms) => [0x14, 8, 0, 0, ...u32(ms)],
  choice: (id) => [0x1b, 4, id, 0],
  options: () => [0x1c, 4, 0, 0],
  history: (text) => [0x3f, 4, 0, jis(text).length, ...jis(text)],
  voice: (name) => [0x27, 8, 0, 0, 0, 0, 0, name.length, ...ascii(name)],
  effect: (channel, loop, name) => [0x28, 8, channel, loop, 0, 0, 0, name.length, ...ascii(name)],
  option: (text, target) => [0x1d, 8, ...u16(jis(text).length), ...u32(target), ...jis(text)],
};

/** Opcodes 72, 73, 74 and 75: a movement of a slot that is prepared, started and given up. */
const movement = {
  from: (x, y, alpha, endless = 0, slot = 1) => [
    ...[0x72, 20, 0, slot],
    ...[x, y, 100, 100, alpha, endless, 0, 90].flatMap(u16),
  ],
  to: (x, y, alpha, ms, easing = 3, slot = 1) => [
    ...[0x73, 20, slot, easing],
    ...[x, y, 100, 100].flatMap(u16),
    ...u32(alpha),
    ...u32(ms),
  ],
  start: () => [0x74, 4, 0, 0],
  end: () => [0x75, 4, 0, 0],
};
const view = (bytes) => new ByteView(new Uint8Array(bytes), {littleEndian: true});

test('script records carry their operands and strings', () => {
  const script = new Uint8Array([
    ...op.number(7),
    ...op.option('はい', 0x1234),
    0x2d,
    12,
    1,
    0,
    ...u32(2000),
    2,
    0,
    0,
    0,
    ...ascii('se'),
    0x51,
    5,
    0,
    0,
    0,
  ]);
  const records = [];
  for (let at = 0; at < script.length;) {
    const record = readScriptRecord(script, at);
    records.push([record.opcode, record.text.length]);
    at = record.next;
  }
  assert.deepEqual(records, [
    [0x0c, 0],
    [0x1d, 4],
    [0x2d, 2],
    [0x51, 0],
  ]);
  assert.throws(() => readScriptRecord(script.subarray(0, 5), 0), RangeError);
});

const character = ({code}) => String.fromCharCode(decodeCp932Code(code));
const lines = (glyphs) => {
  const rows = new Map();
  for (const glyph of glyphs)
    rows.set(glyph.y, `${rows.get(glyph.y) ?? ''}${glyph.x === 0 ? '|' : ''}${character(glyph)}`);
  return [...rows.values()];
};

test('messages break after 22 characters and hang closing punctuation', () => {
  const plain = new MessageLayout(encodeCp932('あ'.repeat(30))).rest();
  assert.deepEqual(
    lines(plain).map((line) => line.length - 1),
    [22, 8],
  );
  assert.equal(plain[22].y, 42);
  const hanging = new MessageLayout(encodeCp932(`${'あ'.repeat(22)}。い`)).rest();
  assert.deepEqual(lines(hanging), [`|${'あ'.repeat(22)}。`, '|い']);
  const forced = new MessageLayout(encodeCp932('あ＄い')).rest();
  assert.deepEqual(lines(forced), ['|あ', '|い']);
  // Later volumes let more characters hang.
  const quoted = encodeCp932(`${'あ'.repeat(22)}”い`);
  assert.deepEqual(lines(new MessageLayout(quoted).rest())[1], '|”い');
  assert.deepEqual(lines(new MessageLayout(quoted, '”》').rest())[1], '|い');
});

test('ruby is centred over its base text and does not advance the line', () => {
  const placed = new MessageLayout(encodeCp932('<漢字<かんじ>だ')).rest();
  const ruby = placed.filter(({size}) => size === 12);
  assert.deepEqual(
    ruby.map((glyph) => [character(glyph), glyph.x, glyph.y]),
    [
      ['か', 8, -12],
      ['ん', 20, -12],
      ['じ', 32, -12],
    ],
  );
  assert.deepEqual(
    placed.filter(({size}) => size === 26).map((glyph) => [character(glyph), glyph.x]),
    [
      ['漢', 0],
      ['字', 26],
      ['だ', 52],
    ],
  );
});

test('selectable text keeps paragraphs together and ruby apart', () => {
  const shown = (glyphs, more = {}) => [
    ...textSlots([
      {
        ...{id: 7, family: 'serif', button: false, x: 340, y: 572, opacity: () => 1, ...more},
        glyphs: glyphs.map((glyph) => ({...glyph, color: 0x123456})),
      },
    ]),
  ];
  const textOf = ({slot}) => slot.glyphs.map(({text}) => text).join('');
  const rest = (text, ...page) => new MessageLayout(encodeCp932(text), '', ...page).rest();

  // A full line goes on in the next one, but the line after a break of the script does not.
  const [wrapped, broken, ...others] = shown(rest(`${'あ'.repeat(22)}いう＄え　お`));
  assert.equal(others.length, 0);
  assert.equal(textOf(wrapped), `${'あ'.repeat(22)}いう`);
  assert.equal(textOf(broken), 'え　お');
  assert.deepEqual(
    wrapped.slot.glyphs.slice(20, 24).map(({x, y, line}) => [x, y, line]),
    [
      [860, 572, 0],
      [886, 572, 0],
      [340, 614, 1],
      [366, 614, 1],
    ],
  );
  assert.equal(wrapped.slot.glyphs[0].color, 0x123456);
  // That also holds for a line that was full before the break.
  assert.deepEqual(shown(rest(`${'あ'.repeat(22)}＄い`)).map(textOf), ['あ'.repeat(22), 'い']);

  // Lines that only keep a distance have nothing to select.
  assert.equal(shown(rest('　')).length, 0);

  // Ruby cannot be selected, wherever it was written, and leaves the text around it whole.
  const layers = rest('この<漢字<かんじ>だ');
  const body = shown(layers.filter(({size}) => size === 26)),
    ruby = shown(layers.filter(({size}) => size === 12));
  assert.deepEqual(body.map(textOf), ['この漢字だ']);
  assert.deepEqual(ruby.map(textOf), ['かんじ']);
  assert.deepEqual([body[0].slot.interactive, ruby[0].slot.interactive], [true, false]);

  // Columns of a page: two messages, the first of which fills more than one column.
  const page = {x: 1200, top: 48};
  const first = new MessageLayout(encodeCp932('あ'.repeat(24)), '', page);
  const glyphs = first.rest();
  glyphs.push(...rest('いい', {x: first.x - 42, top: 48}));
  const columns = shown(glyphs, {x: 0, y: 0});
  assert.deepEqual(columns.map(textOf), ['あ'.repeat(24), 'いい']);
  assert.ok(columns.every(({slot}) => slot.vertical));
  const full = new MessageLayout(encodeCp932('あ'.repeat(22)), '', page);
  const both = [...full.rest(), ...rest('いい', {x: full.x - 42, top: 48})];
  assert.deepEqual(shown(both).map(textOf), ['あ'.repeat(22), 'いい']);
  assert.deepEqual(
    [0, 22].map((i) => [columns[0].slot.glyphs[i].x, columns[0].slot.glyphs[i].y]),
    [
      [1200, 69],
      [1158, 69],
    ],
  );

  // An option can be clicked.
  const [option] = shown(rest('ああ'), {button: true, opacity: () => 0.6});
  assert.ok(option.slot.interactive && option.slot.classes.includes('game-text-button'));
  // What covers a part of the text takes the clicks. The hidden part keeps its place.
  const [covered] = shown(rest('ああ'), {opacity: (x) => (x < 366 ? 1 : 0)});
  assert.equal(covered.slot.interactive, false);
  assert.deepEqual(
    covered.slot.glyphs.map(({alpha}) => alpha),
    [255, 1],
  );
  assert.equal(shown(rest('ああ'), {opacity: () => 0}).length, 0);
});

test('vertical pages write columns from right to left', () => {
  const placed = new MessageLayout(encodeCp932('あ'.repeat(23)), '', {x: 1200, top: 0}).rest();
  assert.deepEqual([placed[1].x, placed[1].y], [1200, 24]);
  assert.deepEqual([placed[22].x, placed[22].y], [1158, 0]);
});

/** A movement of a picture between the operands of `movement.from` and `movement.to`. */
function startTween(width, height, from, to) {
  const tween = new SpriteTween();
  tween.picture = {width, height};
  tween.setStart(view(movement.from(...from)));
  tween.setEnd(view(movement.to(...to)));
  tween.start(0);
  return tween;
}

test('sprite tweens ease position and fade linearly', () => {
  const tween = startTween(40, 60, [100, 0, 0], [300, 0, 200, 1000, 1]);
  assert.equal(tween.current.x, 80);
  assert.equal(tween.update(500, false), false);
  assert.equal(tween.current.alpha, 100);
  assert.equal(tween.current.x, Math.trunc(200 * Math.sin(Math.PI / 4) + 100) - 20);
  assert.equal(tween.update(1000, false), true);
  assert.deepEqual(tween.end(), {x: 280, y: 0, width: 40, height: 60, alpha: 200});
});

test('the configuration keeps the native layout and defaults', () => {
  const config = new HimorogiConfig();
  assert.equal(config.bytes.length, CONFIG_SIZE);
  assert.deepEqual([config.textSpeed, config.bgmVolume, config.windowOpacity], [50, 30, 60]);
  config.markRead(3);
  assert.equal(config.bytes[2658], 1);
  assert.ok(new HimorogiConfig(config.bytes).isRead(3));
  // Files of another size are not a configuration.
  assert.equal(new HimorogiConfig(new Uint8Array(10)).textSpeed, 50);
});

/** Names of files that every volume has under its own. */
const NAMES = {
  pictures: [['bg.bmp']],
  openings: [
    {
      startup: {pictures: ['logo1.bmp', 'logo2.bmp'], crossfade: 3000, ends: 'black'},
      music: 'bgm14',
    },
    {startup: {pictures: ['logo3.bmp'], crossfade: 5000, ends: 'white'}, music: 'bgm15'},
  ],
  tracks: ['bgm01', 'bgm14', 'bgm15'],
  comments: Array.from({length: 8}, (_, i) => `comment${i}`),
};
const samples = (name) => Array.from({length: 10}, (_, i) => `${name}${i}`);
const REVISION = {
  ...PRINTEMPS,
  ...NAMES,
  samples: {first: samples('sample')},
  hidden: {...PRINTEMPS.hidden, sample: 'hidden'},
};
/** A volume that keeps the choices taken and whose movements are independent. */
const SECOND = {
  ...ETE,
  ...NAMES,
  samples: {first: samples('sample'), cleared: samples('later')},
};
/** A volume that loads the quick save without asking, and whose comics speak. */
const THIRD = {...AUTOMNE, ...NAMES, samples: SECOND.samples};
/** A volume that is finished in two ways, shows a sequence of pictures, and has more pages. */
const FOURTH = {
  ...HIVER,
  ...NAMES,
  openings: [
    NAMES.openings[0],
    {
      startup: {
        pages: [
          {picture: 'one.bmp', appear: 1000, hold: 500},
          {picture: 'two.bmp', appear: 500, voice: 'spoken'},
        ],
        overlays: [{picture: 'over.png', hold: 300}],
        end: 1000,
      },
      music: 'bgm15',
    },
    {
      startup: {pages: [{picture: 'three.bmp', appear: 1, hold: 1}], overlays: [], end: 1},
      music: 'last',
    },
  ],
  samples: {first: [...samples('sample'), ['others']]},
  comments: Array.from({length: 9}, (_, i) => `comment${i}`),
};

/** Opacity of the white that covers the last frame. */
const whiteOf = (run) =>
  run.drawn.findLast(([name, color]) => name === 'fill' && color === 0xffffff)?.[2] ?? 0;

/** The volume at which every sound plays. */
const listen = (run) => {
  const volumes = {};
  const {playSound} = run.host;
  run.host.playSound = (path, loop, volume) => {
    volumes[path] = volume;
    const sound = playSound(path, loop, volume);
    return {...sound, setVolume: (value) => (volumes[path] = value)};
  };
  return volumes;
};
const numbered = (number, text) => [...op.number(number), ...op.message(text)];
/** Lines that only have voices, and no message number. */
const UNNUMBERED = [...op.voice('eri0001'), ...op.history('ここ'), ...op.wait(3000)];
const FIRST = [...op.window(0), ...op.showWindow(), ...numbered(1, 'ああ')];

/** Runs scripts in a host without output. `step` advances native frames. */
async function play(
  scripts,
  {
    movie = true,
    revision = REVISION,
    config = new HimorogiConfig(null, revision),
    saves = new Map(),
    opening = false,
    files = {},
  } = {},
) {
  const log = [],
    drawn = [],
    layers = [];
  let quit = false,
    pointer = true;
  const layer = (width, height) => {
    const made = {
      width,
      height,
      text: '',
      clear: () => (made.text = ''),
      add: (glyph) => {
        made.text += character(glyph);
        made.first ??= glyph;
        made.last = glyph;
      },
    };
    layers.push(made);
    return made;
  };
  const host = {
    canvas: {
      fill: (color, alpha = 255) => drawn.push(['fill', color, alpha]),
      draw: (image, ...rest) => drawn.push([image.path, rest[8] ?? 255]),
      capture: () => log.push('capture'),
      drawCaptured: (alpha) => drawn.push(['captured', alpha]),
      thumbnail: (width, height) => new Uint8ClampedArray(width * height * 4).fill(7),
    },
    cursor: {setVisible: (shown) => (pointer = shown)},
    display: {
      fullScreen: false,
      setFullScreen: (on) => void (host.display.fullScreen = on),
      stretch: false,
      setStretch: (on) => void (host.display.stretch = on),
    },
    decodeImage: async () => ({path: 'thumbnail', width: 142, height: 80}),
    readSave: async (name) => saves.get(name) ?? null,
    writeSave: async (name, bytes) => void saves.set(name, bytes),
    localTime: () => new Date(2025, 10, 16, 19, 47, 10),
    notice: (message) => log.push(message),
    loadImage: async (path) => (log.push(path), {path, width: 1280, height: 720}),
    prefetchImage() {},
    readFile: async (path) => files[path] ?? null,
    readScript: async (name) => (scripts[name] ? new Uint8Array(scripts[name]) : null),
    createTextLayer: layer,
    playSound: (path, loop) => (
      log.push(`+${path}${loop ? ' loop' : ''}`),
      {setVolume() {}, ended: () => true, stop: () => log.push(`-${path}`)}
    ),
    playMovie: async (path) => (log.push(path), movie),
    saveConfig: async () => void log.push('save'),
    diagnostic: (message) => log.push(message),
    quit: () => (quit = true),
    random: () => 0,
  };
  const game = new HimorogiGame(host, revision, config);
  await game.start(opening ? 'logos' : 'scenario');
  let now = 0;
  const step = async (frames = 1) => {
    for (let i = 0; i < frames; i++) {
      drawn.length = 0;
      game.frame((now += 1000 / 55));
      game.draw();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const screen = () => game.snapshot().screen;
  /** Clicks a point, as the original's button areas give it. */
  const click = async (x, y) => {
    game.input.move(x, y);
    await step(1);
    game.input.press('left');
    await step(1);
    game.input.release();
    await step(1);
  };
  /** Advances until `done`, which has to happen within `seconds`, and returns the frames it took. */
  const until = async (done, seconds = 20) => {
    let frames = 0;
    for (; frames < seconds * 55 && !done(); frames++) await step(1);
    assert.ok(done(), `still ${JSON.stringify(game.snapshot())}`);
    return frames;
  };
  /** Loads the quick save, as the question after it is answered with yes. */
  const quickLoad = async () => {
    await click(...at.quickLoad);
    await step(30);
    await click(...at.yes);
    await until(() => screen() === null);
  };
  return {
    ...{game, host, config, log, drawn, layers, saves, step, click, until, quickLoad, screen},
    /** The scenario gave way to the logos or the title. */
    ended: () => screen() === 'startup' || screen() === 'title',
    quit: () => quit,
    pointer: () => pointer,
  };
}

test('the script machine waits for messages and marks them read', async () => {
  const run = await play({
    'start.s': [...op.set(3, 5), ...op.number(9), ...op.message('ああ'), ...op.end()],
  });
  await run.step(3);
  assert.equal(run.game.snapshot().mode, 'message');
  assert.equal(run.game.variables[3], 5);
  await run.step(20);
  assert.equal(run.game.snapshot().mode, 'message');
  assert.equal(run.config.isRead(9), false);
  run.game.input.press('left');
  await run.step(2);
  assert.equal(run.config.isRead(9), true);
  await run.step(2);
  assert.ok(run.ended());
});

test('scenes load before the crossfade and input ends it', async () => {
  const run = await play({
    'start.s': [...op.background('bg.bmp'), ...op.scene(60000), ...op.end()],
  });
  await run.step(4);
  assert.ok(run.log.indexOf('bgimage/bg.bmp') < run.log.indexOf('capture'));
  assert.equal(run.game.snapshot().mode, 'crossfade');
  run.game.input.press('left');
  await run.step(3);
  assert.ok(run.ended());
  assert.equal(run.config.bytes[351], 1);
});

test('a choice jumps to its option and remembers it', async () => {
  const head = [...op.options()];
  const body = 4 + 2 * (8 + 4) + 4;
  const script = [
    ...head,
    ...op.option('はい', body),
    ...op.option('いえ', body + 8),
    ...op.choice(2),
    ...op.set(1, 10),
    ...op.set(2, 20),
    ...op.wait(60000),
  ];
  const run = await play({'start.s': script});
  await run.step(6);
  assert.equal(run.game.snapshot().mode, 'choice');
  // The second option's area.
  run.game.input.move(300, 300);
  await run.step(2);
  run.game.input.press('left');
  await run.step(80);
  assert.equal(run.game.snapshot().mode, 'wait');
  assert.deepEqual([run.game.variables[1], run.game.variables[2]], [0, 20]);
  assert.ok(run.config.isChosen(2, 1));
  assert.ok(!run.config.isChosen(2, 0));

  // The option flashes before, unless effects are skipped.
  const config = new HimorogiConfig();
  config.skipEffects = true;
  const quick = await play({'start.s': script}, {config});
  await quick.step(6);
  await quick.click(300, 300);
  await quick.step(4);
  assert.equal(quick.game.snapshot().mode, 'wait');
});

test('fast-forwarding stops at an unread message', async () => {
  const run = await play({
    'start.s': [
      ...op.number(1),
      ...op.message('あ'),
      ...op.wait(60000),
      ...op.number(2),
      ...op.message('い'),
      ...op.end(),
    ],
  });
  run.config.markRead(1);
  await run.step(3);
  run.game.input.move(880, 708);
  await run.step(1);
  run.game.input.press('left');
  await run.step(6);
  assert.deepEqual([run.game.snapshot().mode, run.game.snapshot().message], ['message', 2]);
});

test('an unseen opening ends fast-forwarding even when movies are disabled', async () => {
  for (const seen of [false, true]) {
    const run = await play({
      'start.s': [
        ...op.number(1),
        ...op.message('あ'),
        ...op.movie(),
        ...op.wait(60000),
        ...op.end(),
      ],
    });
    run.config.bytes[207] = 1;
    run.config.markRead(1);
    if (seen) run.config.markMovieSeen(1);
    await run.step(3);
    run.game.input.move(880, 708);
    run.game.input.press('left');
    await run.step(6);
    assert.equal(run.ended(), seen);
  }
});

test('unsupported opcodes stop the game with their location', async () => {
  const run = await play({'start.s': [0x5c, 4, 0, 0]});
  await assert.rejects(run.step(1), /Opcode 5c at start\.s:0/);
});

/** The opacity a picture was drawn with in the last frame, or undefined. */
const alphaOf = (run, path) => run.drawn.find(([name]) => name === path)?.[1];

test('the credits play their pages, then the script records the cleared route', async () => {
  const script = [...op.credits(1), ...op.cleared(1), ...op.end()];
  const run = await play({'start.s': script});
  await run.step(2);
  assert.equal(run.game.snapshot().mode, 'credits');
  assert.ok(run.log.includes('+bgm/eds.ogg'));
  // White over the first background, before any page.
  assert.ok(run.drawn.some(([name, color]) => name === 'fill' && color === 0xffffff));
  assert.equal(alphaOf(run, 'system/creditbase01.bmp'), 255);
  assert.equal(alphaOf(run, 'system/credit01.png'), 0);
  // Input does not skip the first showing.
  run.game.input.press('left');
  await run.step(1);
  assert.equal(run.game.snapshot().mode, 'credits');
  const shown = new Set(),
    backgrounds = new Set();
  let frames = 0;
  for (; !run.ended() && frames < 12000; frames++) {
    await run.step(1);
    for (const [name, alpha] of run.drawn)
      if (/creditbase/.test(name)) backgrounds.add(name);
      else if (/credit\d/.test(name) && alpha === 255) shown.add(name);
  }
  assert.ok(run.ended());
  assert.deepEqual([shown.size, backgrounds.size], [16, 3]);
  // 3 openings, 16 pages, 15 holds and exits, 2 changes, the last hold and the closing.
  const seconds = 3 * 2.5 + 16 * 1.2 + 15 * 7.2 + 2 * 2 + 10 + 5;
  assert.ok(Math.abs(frames / 55 - seconds) < 2, `${frames / 55} s instead of ${seconds} s`);
  assert.ok(run.config.isCleared(1));
  assert.ok(run.log.includes('-bgm/eds.ogg'));

  // Once the route is cleared, a click passes them.
  const again = await play({'start.s': script}, {config: run.config});
  await again.step(3);
  again.game.input.press('left');
  await again.step(4);
  assert.ok(again.ended());
});

test('a movie fades from its last picture and is only remembered when it played', async () => {
  const script = [...op.movie(), ...op.wait(60000), ...op.end()];
  const played = await play({'start.s': script});
  await played.step(3);
  assert.ok(played.log.indexOf('capture') > played.log.indexOf('video/op.mpg'));
  assert.ok(alphaOf(played, 'captured') > 200);
  assert.ok(played.config.hasSeenMovie(1));

  const failed = await play({'start.s': script}, {movie: false});
  await failed.step(3);
  assert.equal(failed.game.snapshot().mode, 'wait');
  assert.ok(!failed.log.includes('capture'));
  assert.equal(alphaOf(failed, 'captured'), undefined);
  assert.ok(!failed.config.hasSeenMovie(1));
});

test('a page window fades in from nothing', async () => {
  const run = await play({
    'start.s': [...op.window(1), ...op.windowFade(1, 500), ...op.wait(60000), ...op.end()],
  });
  const alphas = [];
  for (let i = 0; i < 40; i++) {
    await run.step(1);
    const alpha = alphaOf(run, 'system/window1.png');
    if (alpha !== undefined) alphas.push(alpha);
  }
  assert.equal(alphas[0], 0);
  assert.deepEqual(
    alphas,
    alphas.toSorted((a, b) => a - b),
  );
  assert.equal(alphas.at(-1), Math.trunc(255 * 0.6));
});

test('fast-forwarding does not wait for window fades', async () => {
  const config = new HimorogiConfig();
  config.markRead(1);
  const run = await play(
    {
      'start.s': [
        ...op.number(1),
        ...op.message('あ'),
        ...op.windowFade(0, 60000),
        ...op.windowFade(1, 60000),
        ...op.number(2),
        ...op.message('い'),
        ...op.end(),
      ],
    },
    {config},
  );
  await run.step(3);
  run.game.input.move(880, 708);
  run.game.input.press('left');
  await run.step(6);
  assert.deepEqual([run.game.snapshot().mode, run.game.snapshot().message], ['message', 2]);
  assert.equal(alphaOf(run, 'system/window.png'), Math.trunc(255 * 0.6));
});

test('read messages are saved when the scenario ends and when the player closes', async () => {
  const script = [...op.number(5), ...op.message('あ'), ...op.wait(60000), ...op.end()];
  const saves = (run) => run.log.filter((entry) => entry === 'save').length;
  const read = async (run) => {
    await run.step(6);
    run.game.input.press('left');
    await run.step(3);
    assert.ok(run.config.isRead(5));
  };
  const closed = await play({'start.s': script});
  closed.game.saveProgress();
  assert.equal(saves(closed), 0);
  await read(closed);
  assert.equal(saves(closed), 0);
  closed.game.dispose();
  closed.game.dispose();
  assert.equal(saves(closed), 1);

  const finished = await play({'start.s': script});
  await read(finished);
  finished.game.input.press('left');
  await finished.step(4);
  assert.ok(finished.ended());
  assert.equal(saves(finished), 1);
});

test('an engine library added without its folder is placed in plugin', () => {
  const files = new InstallationSelectionFiles((path) => path.toLowerCase(), himorogiSelectedPath);
  const file = (path) => ({path, file: new Blob([])});
  files.add({directory: false, files: [file('/script.iga')]});
  const added = files.add({directory: false, files: [file('/Script.dll')]});
  assert.deepEqual(
    added.files.map(({path}) => path),
    ['/script.iga', '/plugin/Script.dll'],
  );
  // Folder selections keep their paths.
  const folder = files.add({directory: true, files: [file('/plugin/Script.dll')]});
  assert.deepEqual(
    folder.files.map(({path}) => path),
    ['/plugin/Script.dll'],
  );
  assert.equal(himorogiSelectedPath('/Script.dll', true), '/Script.dll');
});

test('the question and its speaker stay in the window behind a choice', async () => {
  const head = [...op.message('＃蘇芳'), ...op.message('どう'), ...op.options()];
  const body = head.length + op.option('はい', 0).length + op.choice(0).length;
  const run = await play({
    'start.s': [
      ...head,
      ...op.option('はい', body),
      ...op.choice(0),
      // Another choice without a message in between: its latest line is the chosen option.
      ...op.options(),
      ...op.option('いえ', 0),
      ...op.choice(1),
    ],
  });
  /** What the text and speaker layers of the window show. */
  const shown = () => {
    const window = run.layers.filter(({width}) => width === 640);
    return window.map(({text}) => text).toSorted();
  };
  await run.step(8);
  assert.deepEqual(shown(), ['どう', '蘇芳']);
  run.game.input.press('left');
  // The question is back before the options are complete.
  await run.step(2);
  assert.equal(run.game.snapshot().mode, 'script');
  assert.deepEqual(shown(), ['どう', '蘇芳']);
  await run.step(4);
  assert.equal(run.game.snapshot().mode, 'choice');
  assert.deepEqual(shown(), ['どう', '蘇芳']);
  run.game.input.move(300, 220);
  run.game.input.press('left');
  await run.step(80);
  assert.equal(run.game.snapshot().mode, 'choice');
  assert.deepEqual(shown(), ['', 'どう']);
});

test('a backlog line takes the voice that precedes it', async () => {
  const run = await play({
    'start.s': [...op.voice('suo001'), ...op.history('ああ'), ...op.message('いい')],
  });
  await run.step(8);
  assert.equal(run.game.snapshot().mode, 'message');
  // The voice button has nothing to repeat.
  run.game.input.move(650, 708);
  run.game.input.press('left');
  await run.step(1);
  assert.equal(run.log.filter((entry) => entry === '+voice/suo001.ogg').length, 1);
});

test('skipping effects ends crossfades but not the waits of a script', async () => {
  const config = new HimorogiConfig();
  config.bytes[208] = 1;
  const run = await play({'start.s': [...op.scene(60000), ...op.wait(500), ...op.end()]}, {config});
  await run.step(6);
  assert.equal(run.game.snapshot().mode, 'wait');
  await run.step(15);
  assert.equal(run.game.snapshot().mode, 'wait');
  run.game.input.press('left');
  await run.step(3);
  assert.ok(run.ended());
});

/** Points on the buttons of the screens, from the areas in Script.dll. */
const at = {
  forward: [884, 709],
  quickSave: [930, 708],
  quickLoad: [970, 708],
  save: [1010, 708],
  load: [1060, 708],
  configuration: [1120, 708],
  exit: [1180, 708],
  backlog: [720, 708],
  yes: [560, 396],
  no: [720, 396],
  closeSlots: [1220, 666],
  slot: (index) => [553 * Math.floor(index / 5) + 300, 103 * (index % 5) + 90],
  titleItem: (index) => [1150, 102 * index + 175],
  extra: (index) => [78 + 231 * index + 100, 300],
  closeExtra: [1210, 666],
};
/** A script that shows a message over a scene, then goes on. */
const STORY = {
  'start.s': [
    ...op.background('bg.bmp'),
    ...[0x12, 4, 1, 7, ...ascii('suo.png')],
    ...[0x13, 8, 1, 50, ...u16(640), ...u16(20)],
    ...op.scene(1),
    ...op.window(0),
    ...op.showWindow(),
    ...[0xb8, 4, 0, 3],
    ...op.set(100, 130),
    ...op.number(7),
    ...op.message('＃蘇芳'),
    ...op.voice('suo001'),
    ...op.message('ああ'),
    ...op.number(8),
    ...op.message('いい'),
    ...op.wait(60000),
  ],
};
/** The text of the message window: the speaker's layer comes first, the current text last. */
const windowText = ({layers}) => {
  const window = layers.filter(({width}) => width === 640);
  return [window[0].text, window.at(-1).text];
};
/** The text of a vertical page. */
const pageText = ({layers}) => layers.findLast(({width, text}) => width === 1280 && text)?.text;

test('a save keeps the native layout', () => {
  const state = {
    script: '01a_00001.s',
    position: 0x20ea,
    mode: 'message',
    background: 'bg015c.bmp',
    solid: false,
    sprites: Array.from({length: 10}, (_, i) => ({
      name: i === 1 ? 'srik0113c.png' : '',
      x: i < 2 ? 640 : 0,
      y: 0,
      scale: i === 1 ? 100 : 0,
      drawn: i === 1 ? {x: 390, y: 0, width: 500, height: 720} : {x: 0, y: 0, width: 0, height: 0},
      picture: i === 1 ? {width: 500, height: 720} : {width: 0, height: 0},
      movement: null,
    })),
    face: '',
    message: encodeCp932('ああ'),
    speaker: encodeCp932('蘇芳'),
    variables: Int32Array.from({length: 256}, (_, i) => (i === 100 ? 128 : 0)),
    windowStyle: 0,
    windowShown: true,
    backlog: [{text: encodeCp932('ああ'), name: encodeCp932('蘇芳'), voice: 'suo001'}],
    pageMessages: 0,
    bgm: 'bgm01a',
    effects: ['', 'bell'],
    chapter: 1,
    choice: 0,
    options: [],
    bgmLoops: true,
    levels: [100, 100],
    history: [],
    date: [2025, 11, 16, 19, 47, 10],
  };
  const pixels = new Uint8ClampedArray(THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT * 4);
  pixels.set([1, 2, 3, 255]);
  const bytes = encodeSave(state, pixels, PRINTEMPS.save);
  // 0x100176E0 writes these places, and a save of the original has the same values in them.
  assert.equal(bytes.length, 45494 + 207152);
  const view = new ByteView(bytes, {littleEndian: true});
  assert.deepEqual([view.u32(2), view.u32(10), view.i32(18), view.i32(22)], [45494, 54, 142, 80]);
  // The bitmap starts with its bottom row.
  assert.deepEqual([...bytes.subarray(54 + 79 * 142 * 4).subarray(0, 4)], [3, 2, 1, 255]);
  const block = new ByteView(bytes.subarray(45494), {littleEndian: true});
  assert.deepEqual([block.u32(0), block.u8(4)], [0x20ea, 3]);
  assert.equal(block.i32(0xe08 + 400), 128);
  assert.deepEqual([block.i16(0x120c), block.i8(0x1233)], [640, 100]);
  assert.deepEqual([block.i32(0x1240), block.i32(0x1290), block.i32(0x12b8)], [390, 500, 720]);
  assert.deepEqual([block.i32(0x1330), block.i32(0x1358)], [500, 720]);
  assert.deepEqual([block.u32(0x14d4), block.u8(0x314df)], [1, 1]);
  assert.equal(String.fromCharCode(...block.cString(0x314e1, 256)), 'bgm01a');
  assert.equal(block.u16(0x32924), 2025);
  assert.deepEqual(decodeSave(bytes, PRINTEMPS.save).state, state);
  assert.ok(isSave(bytes, PRINTEMPS.save));
  assert.ok(!isSave(bytes.subarray(0, bytes.length - 1), PRINTEMPS.save));
  assert.equal(decodeSave(new Uint8Array(100), PRINTEMPS.save), null);
  // A save of another volume is not taken for one of this one.
  assert.ok(!isSave(bytes, ETE.save));
});

test('a saved message comes back with its scene, speaker and voice', async () => {
  const run = await play(STORY);
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.step(20);
  await run.click(...at.save);
  assert.equal(run.screen(), 'save');
  await run.step(60);
  // The quick slot cannot be chosen here.
  await run.click(...at.slot(0));
  await run.step(40);
  await run.click(...at.slot(3));
  await run.step(40);
  await run.click(...at.yes);
  assert.ok(run.saves.has('SAVEDATA03.DAT'));
  assert.equal(run.config.lastSave, 3);
  await run.step(40);
  await run.click(...at.closeSlots);
  await run.until(() => run.screen() === null);
  // The message is still there, and the story goes on.
  assert.equal(run.game.snapshot().mode, 'message');
  await run.click(500, 300);
  await run.step(5);
  assert.equal(run.game.snapshot().message, 8);

  const again = await play({...STORY, 'other.s': []}, {saves: run.saves});
  await again.until(() => again.game.snapshot().mode === 'message');
  again.game.variables[100] = 1;
  again.log.length = 0;
  await again.click(...at.load);
  await again.step(60);
  // An empty slot does not react.
  await again.click(...at.slot(4));
  await again.click(...at.yes);
  assert.equal(again.log.filter((entry) => /sys_ok/.test(entry)).length, 0);
  await again.click(...at.slot(3));
  await again.step(40);
  await again.click(...at.yes);
  await again.until(() => again.screen() === null);
  assert.deepEqual(
    {...again.game.snapshot(), position: 0},
    {script: 'start.s', position: 0, mode: 'message', message: 7, screen: null},
  );
  assert.equal(again.game.variables[100], 130);
  assert.deepEqual(windowText(again), ['蘇芳', 'ああ']);
  assert.equal(alphaOf(again, 'bgimage/bg.bmp'), 255);
  assert.equal(alphaOf(again, 'fgimage/suo.png'), 255);
  // The voice button repeats the line.
  await again.click(650, 708);
  assert.ok(again.log.includes('+voice/suo001.ogg'));
  await again.click(500, 300);
  await again.step(5);
  assert.ok(again.config.isRead(7));
  assert.equal(again.game.snapshot().message, 8);
});

test('a choice can be saved, and quick loading returns to it', async () => {
  const head = [...op.window(0), ...op.showWindow(), ...op.message('どう')];
  const body = head.length + 4 + 2 * (8 + 4) + 4;
  const script = {
    'start.s': [
      ...head,
      ...op.options(),
      ...op.option('はい', body),
      ...op.option('いえ', body + 8),
      ...op.choice(2),
      ...op.set(1, 10),
      ...op.set(2, 20),
      ...op.wait(60000),
    ],
  };
  const run = await play(script);
  await run.until(() => run.game.snapshot().mode === 'message');
  // There is no quick save to load yet.
  await run.click(...at.quickLoad);
  assert.equal(run.screen(), null);
  await run.step(10);
  await run.click(500, 300);
  await run.until(() => run.game.snapshot().mode === 'choice');
  await run.step(2);
  await run.click(...at.quickSave);
  assert.ok(run.saves.has('SAVEDATA00.DAT'));
  assert.ok(run.drawn.some(([name]) => name === 'system/q_save_menu.png'));
  await run.click(300, 300);
  await run.until(() => run.game.snapshot().mode === 'wait');
  assert.deepEqual([run.game.variables[1], run.game.variables[2]], [0, 20]);

  // Loaded in another session, the other option can be taken.
  assert.equal(run.saves.size, 1);
  const story = await play(script, {saves: run.saves, opening: true});
  story.config.bytes[208] = 1; // Skip effects, to pass the logos.
  await story.until(() => story.screen() === 'title');
  story.config.bytes[208] = 0;
  await story.step(5);
  await story.until(() => alphaOf(story, 'system/title_parts.png') === 255);
  await story.step(80);
  await story.click(...at.titleItem(1));
  await story.until(() => story.screen() === 'load');
  await story.step(60);
  await story.click(...at.slot(0));
  await story.step(40);
  await story.click(...at.yes);
  await story.until(() => story.screen() === null);
  assert.equal(story.game.snapshot().mode, 'choice');
  await story.step(3);
  await story.click(300, 220);
  await story.until(() => story.game.snapshot().mode === 'wait');
  assert.deepEqual([story.game.variables[1], story.game.variables[2]], [10, 20]);
});

test('quick loading asks first and crossfades to the save', async () => {
  const run = await play(STORY);
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(...at.quickSave);
  await run.until(() => alphaOf(run, 'system/q_save_menu.png') === undefined);
  await run.click(500, 300);
  await run.until(() => run.game.snapshot().message === 8);
  await run.click(...at.quickLoad);
  assert.equal(run.screen(), 'quick-load');
  await run.step(30);
  await run.click(...at.no);
  await run.until(() => run.screen() === null);
  assert.equal(run.game.snapshot().message, 8);
  await run.click(...at.quickLoad);
  await run.step(30);
  await run.click(...at.yes);
  await run.until(() => run.game.snapshot().message === 7);
  await run.step(1);
  assert.ok(alphaOf(run, 'captured') > 200);
  // A click ends the crossfade, and does not reach the message.
  await run.click(500, 300);
  assert.equal(alphaOf(run, 'captured'), undefined);
  assert.deepEqual([run.screen(), run.game.snapshot().message], [null, 7]);
});

test('a page of vertical text comes back with all its messages', async () => {
  const script = {
    'start.s': [
      ...op.window(1),
      ...op.showWindow(),
      ...op.message('ああ'),
      ...op.history('ここ'),
      ...op.message('いい'),
      ...op.wait(60000),
    ],
  };
  const run = await play(script);
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.step(10);
  await run.click(500, 300);
  await run.step(10);
  assert.equal(pageText(run), 'ああいい');
  await run.click(...at.quickSave);
  const again = await play(script, {saves: run.saves});
  await again.until(() => again.game.snapshot().mode === 'message');
  await again.quickLoad();
  assert.equal(pageText(again), 'ああいい');
});

test('the background colour of a save is taken from the script before it', async () => {
  const script = {
    'start.s': [
      ...[0x16, 8, 0, 0, ...u32(0x336699)],
      ...op.scene(1),
      ...op.message('ああ'),
      ...op.wait(60000),
    ],
  };
  const run = await play(script);
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(...at.quickSave);
  await run.step(110);
  await run.quickLoad();
  assert.ok(run.drawn.some(([name, color]) => name === 'fill' && color === 0x336699));
});

test('the backlog shows the lines before the current one, taken options and voices', async () => {
  const messages = Array.from({length: 6}, (_, i) => [
    ...op.voice(`suo00${i}`),
    ...op.message('一二三四五六'[i].repeat(2)),
  ]).flat();
  const run = await play({'start.s': [...op.window(0), ...op.showWindow(), ...messages]});
  for (let i = 0; i < 5; i++) {
    await run.until(() => run.game.snapshot().mode === 'message');
    await run.step(10);
    await run.click(500, 300);
    await run.step(4);
  }
  const rows = () =>
    run.layers.filter(({width, height}) => width === 680 && height === 187).map(({text}) => text);
  // The wheel opens it as well.
  run.game.input.scroll(1);
  await run.step(2);
  assert.equal(run.screen(), 'backlog');
  assert.deepEqual(rows(), ['三三', '四四', '五五']);
  await run.step(60);
  run.game.input.scroll(1);
  await run.step(1);
  assert.deepEqual(rows(), ['二二', '三三', '四四']);
  await run.click(1220, 590);
  assert.deepEqual(rows(), ['三三', '四四', '五五']);
  await run.click(230, 70);
  assert.ok(run.log.includes('+voice/suo002.ogg'));
  run.game.input.press('right');
  await run.until(() => run.screen() === null);
  assert.equal(run.game.snapshot().mode, 'message');
});

test('settings change what they name and are saved when the screen closes', async () => {
  const run = await play(STORY);
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(...at.configuration);
  run.log.length = 0;
  assert.equal(run.screen(), 'configuration');
  await run.step(90);
  // Text speed, by a point in its bar; all messages can be skipped; no more effects.
  await run.click(576 + 11 * 8 + 5, 180);
  assert.equal(run.config.textSpeed, 80);
  await run.click(870, 220);
  assert.ok(run.config.skipUnread);
  // Ticking the same box again changes nothing.
  await run.click(870, 220);
  assert.equal(run.log.filter((entry) => entry === '+se/sys_check.ogg').length, 1);
  // The page of the characters.
  await run.click(890, 270);
  await run.step(60);
  await run.click(477 + 11 * 3 + 2, 170);
  assert.equal(run.config.characterVolume(0), 30);
  await run.click(450, 100);
  assert.ok(run.log.includes('+voice/sample0.ogg'));
  await run.click(1070, 660);
  await run.step(90);
  assert.equal(run.screen(), 'configuration');
  await run.click(1180, 660);
  assert.equal(run.config.textSpeed, 50);
  assert.ok(!run.config.skipUnread);
  assert.equal(run.config.characterVolume(0), 30);
  await run.click(1070, 660);
  await run.until(() => run.screen() === null);
  assert.ok(run.log.includes('save'));
});

test('the exit screen returns to the title or closes the game', async () => {
  const run = await play(STORY);
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(...at.exit);
  await run.step(50);
  await run.click(780, 396);
  await run.until(() => run.screen() === null);
  await run.click(...at.exit);
  await run.step(50);
  await run.click(580, 333);
  await run.step(100);
  await run.click(...at.no);
  await run.step(100);
  assert.equal(run.screen(), 'exit');
  await run.click(580, 333);
  await run.step(100);
  await run.click(...at.yes);
  await run.until(() => run.screen() === 'title');
  assert.ok(run.log.includes('+bgm/bgm14.ogg loop'));

  const closed = await play(STORY);
  await closed.until(() => closed.game.snapshot().mode === 'message');
  await closed.click(...at.exit);
  await closed.step(50);
  await closed.click(580, 396);
  await closed.step(100);
  await closed.click(...at.yes);
  await closed.until(() => closed.quit());
});

test('the title follows the logos and starts the story', async () => {
  const run = await play(STORY, {opening: true});
  assert.equal(run.screen(), 'startup');
  await run.step(60);
  assert.ok(alphaOf(run, 'system/logo1.bmp') < 255);
  // Two pictures of six seconds each, and the fade to black.
  await run.until(() => run.screen() === 'title', 15);
  assert.ok(run.log.includes('+bgm/bgm14.ogg loop'));
  const logo = () => alphaOf(run, 'system/title_logo.png');
  // A click ends the crossfade, the next one completes the logo, and one more the menu.
  for (let i = 0; i < 3; i++) await run.click(100, 100);
  assert.equal(logo(), 255);
  // The extras are closed until a route is cleared.
  await run.click(...at.titleItem(3));
  await run.step(100);
  assert.equal(run.screen(), 'title');
  await run.click(...at.titleItem(0));
  await run.until(() => run.game.snapshot().mode === 'message');
  assert.equal(run.screen(), null);
  assert.ok(run.log.includes('-bgm/bgm14.ogg'));
});

test('a cleared route changes the title and opens the extras', async () => {
  const config = new HimorogiConfig();
  config.setCleared(1);
  config.markPicture(0, 1);
  const run = await play(STORY, {config, opening: true});
  await run.until(() => run.screen() === 'title', 15);
  assert.ok(run.log.includes('system/logo3.bmp'));
  assert.ok(run.log.includes('+bgm/bgm15.ogg loop'));
  for (let i = 0; i < 3; i++) await run.click(100, 100);
  await run.click(...at.titleItem(3));
  await run.until(() => run.screen() === 'extras');
  await run.step(60);
  // The music is for those who finished the last route.
  await run.click(...at.extra(1));
  assert.equal(run.screen(), 'extras');
  await run.click(...at.extra(0));
  assert.equal(run.screen(), 'graphics');
  await run.step(90);
  await run.click(150, 200);
  await run.step(40);
  assert.equal(alphaOf(run, 'bgimage/bg.bmp'), 255);
  // The only picture closes with the next click.
  await run.click(150, 200);
  await run.until(() => alphaOf(run, 'bgimage/bg.bmp') === undefined);
  await run.click(...at.closeExtra);
  await run.until(() => run.screen() === 'extras');
  config.setCleared(7);
  await run.click(...at.extra(1));
  await run.step(90);
  await run.click(200, 150);
  assert.equal(run.log.at(-1), '+bgm/bgm01.ogg loop');
  // Leaving brings the music of the title back.
  run.game.input.press('right');
  await run.until(() => run.screen() === 'extras');
  assert.equal(
    run.log.findLast((entry) => entry.startsWith('+bgm')),
    '+bgm/bgm15.ogg loop',
  );
  await run.click(...at.closeExtra);
  await run.until(() => run.screen() === 'title');
});

test('a volume change keeps a fade going and does not bring back faded music', () => {
  const volumes = [];
  const sound = new ScriptSound({setVolume: (value) => volumes.push(value)}, 80);
  sound.fadeOut(0, 1000);
  sound.update(500);
  sound.setVolume(40);
  assert.deepEqual(volumes, [80, 40, 20]);
  sound.update(750);
  sound.update(1000);
  sound.setVolume(100);
  sound.update(2000);
  assert.deepEqual(volumes.slice(3), [10, 0, 0]);
  sound.fadeIn(2000, 1000);
  sound.update(2500);
  sound.setVolume(60);
  sound.update(3000);
  sound.setVolume(70);
  assert.deepEqual(volumes.slice(6), [0, 50, 30, 60, 70]);
});

test('nothing is saved before the stored configuration has been read', async () => {
  const saved = [];
  const host = {
    createTextLayer: () => ({}),
    display: {fullScreen: true, stretch: true},
    saveConfig: async (bytes) => void saved.push(bytes),
  };
  // The player opens the game in full screen and leaves while its files are still loading.
  const game = new HimorogiGame(host, REVISION, new HimorogiConfig());
  game.saveProgress();
  game.dispose();
  assert.equal(saved.length, 0);

  const run = await play(STORY);
  run.log.length = 0;
  run.host.display.fullScreen = true;
  run.game.saveProgress();
  assert.ok(run.config.fullScreen);
  assert.deepEqual(run.log, ['save']);
});

test('a save that does not match its script leaves the game running', async () => {
  const run = await play(STORY);
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(...at.quickSave);
  await run.step(110);
  const good = run.saves.get('SAVEDATA00.DAT');
  const {state} = decodeSave(good, PRINTEMPS.save);
  const pixels = new Uint8ClampedArray(THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT * 4);
  const option = {text: encodeCp932('はい'), target: 1};
  const damaged = [
    {...state, script: 'gone.s'},
    {...state, position: state.position + 1},
    {...state, position: 0xffffff},
    {...state, mode: 'choice', options: [option]},
    {...state, mode: 'choice', options: []},
  ];
  await run.click(500, 300);
  await run.until(() => run.game.snapshot().message === 8);
  await run.step(10);
  const before = run.game.snapshot();
  for (const bad of damaged) {
    run.saves.set('SAVEDATA00.DAT', encodeSave(bad, pixels, PRINTEMPS.save));
    run.log.length = 0;
    await run.quickLoad();
    assert.equal(run.log.filter((entry) => /could not be loaded/.test(entry)).length, 1);
    assert.deepEqual(run.game.snapshot(), before);
  }
  // The slot screen gives way to the scenario as well.
  await run.click(...at.load);
  await run.step(60);
  await run.click(...at.slot(0));
  await run.step(40);
  await run.click(...at.yes);
  await run.until(() => run.screen() === null);
  assert.deepEqual(run.game.snapshot(), before);
  run.saves.set('SAVEDATA00.DAT', good);
  await run.step(60);
  await run.quickLoad();
  assert.equal(run.game.snapshot().message, 7);

  // From the title, the menu comes back.
  run.saves.set('SAVEDATA00.DAT', encodeSave(damaged[0], pixels, PRINTEMPS.save));
  const title = await play(STORY, {saves: run.saves, opening: true});
  await title.until(() => title.screen() === 'title', 15);
  for (let i = 0; i < 3; i++) await title.click(100, 100);
  await title.click(...at.titleItem(1));
  await title.until(() => title.screen() === 'load');
  await title.step(60);
  await title.click(...at.slot(0));
  await title.step(40);
  await title.click(...at.yes);
  await title.until(() => title.screen() === 'title');
  await title.step(60);
  await title.click(...at.titleItem(0));
  await title.until(() => title.game.snapshot().mode === 'message');
});

test('the stretch setting follows the display of the page', async () => {
  const run = await play(STORY);
  await run.until(() => run.game.snapshot().mode === 'message');
  run.host.display.stretch = true;
  await run.click(...at.configuration);
  await run.step(90);
  // Its box for off can be ticked, although the configuration did not know of the page's choice.
  await run.click(768, 483);
  assert.ok(!run.host.display.stretch);
  await run.click(873, 483);
  assert.ok(run.host.display.stretch);
  // Changed by the page while the game runs, it is recorded; starting again keeps the page's choice.
  run.host.display.stretch = false;
  run.game.saveProgress();
  assert.ok(!run.config.stretch);
  const config = new HimorogiConfig();
  config.stretch = true;
  const again = await play(STORY, {config, opening: true});
  assert.ok(!again.host.display.stretch);
});

test('a quick save that cannot be read leaves the game running', async () => {
  const run = await play(STORY);
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(...at.quickSave);
  await run.step(110);
  const {readSave} = run.host;
  run.host.readSave = () => Promise.reject(new Error('Storage is closed'));
  await run.click(...at.quickLoad);
  await run.step(5);
  assert.ok(run.log.includes('The save could not be loaded: Storage is closed'));
  assert.deepEqual([run.screen(), run.game.snapshot().mode], [null, 'message']);
  // The button still works once the storage does.
  run.host.readSave = readSave;
  await run.click(...at.quickLoad);
  assert.equal(run.screen(), 'quick-load');

  const damaged = await play(STORY, {saves: new Map([['SAVEDATA00.DAT', new Uint8Array(9)]])});
  await damaged.until(() => damaged.game.snapshot().mode === 'message');
  await damaged.click(...at.quickLoad);
  assert.ok(damaged.log.includes('The save could not be loaded: It is damaged.'));
  assert.deepEqual([damaged.screen(), damaged.game.snapshot().mode], [null, 'message']);
});

/** The configuration of a player who has cleared every route. */
function allCleared() {
  const config = new HimorogiConfig();
  for (const {flag} of REVISION.endings) config.setCleared(flag);
  config.markPicture(0, 1);
  return config;
}
/** Opens a page of the extras (or settings when `index` is null). `extras` is where the title offers it. */
async function openExtra(
  index,
  {scripts = STORY, config = allCleared(), revision, extras = at.titleItem(3)} = {},
) {
  const run = await play(scripts, {config, opening: true, revision});
  await run.until(() => {
    run.game.input.press('left');
    return run.screen() === 'title';
  }, 15);
  run.game.input.clear();
  for (let i = 0; i < 4; i++) await run.click(100, 100);
  await run.step(90);
  await run.click(...extras);
  await run.until(() => ['extras', 'configuration'].includes(run.screen()));
  await run.step(100);
  if (index === null) return run;
  const [left, top] = (revision ?? REVISION).layout.extras.pages[index].at;
  await run.click(left + 50, top + 50);
  await run.until(() => run.screen() !== 'extras');
  await run.step(100);
  return run;
}

test('a comment of the cast ends when its page is gone', async () => {
  const run = await openExtra(2);
  assert.equal(run.screen(), 'voices');
  const {playSound} = run.host;
  run.host.playSound = (...sound) => ({...playSound(...sound), ended: () => false});
  await run.click(250, 200);
  await run.step(10);
  assert.ok(run.log.includes('+voice/comment0.ogg'));
  await run.click(...at.closeExtra);
  assert.ok(!run.log.includes('-voice/comment0.ogg'));
  await run.until(() => run.screen() === 'extras');
  assert.ok(run.log.includes('-voice/comment0.ogg'));
});

test('a finger drags a picture that is larger than the screen', async () => {
  const run = await openExtra(0);
  assert.equal(run.screen(), 'graphics');
  const {loadImage, canvas} = run.host;
  const picture = {path: 'tall', width: 1280, height: 1440};
  run.host.loadImage = async (path) => (path === 'bgimage/bg.bmp' ? picture : loadImage(path));
  let top = null;
  const {draw} = canvas;
  canvas.draw = (image, ...rest) => {
    if (image === picture) top = rest[5];
    draw(image, ...rest);
  };
  assert.equal(run.game.pans, false);
  await run.click(150, 200);
  await run.step(40);
  assert.deepEqual([run.game.pans, top], [true, 0]);
  run.game.input.pan(0, -300);
  await run.step(1);
  assert.equal(top, 300);
  run.game.input.pan(0, -900);
  await run.step(1);
  assert.equal(top, 720);
  run.game.input.pan(0, 100);
  await run.step(2);
  assert.equal(top, 620);
  await run.click(150, 200);
  assert.equal(run.game.pans, false);
});

const sprite = (name, x, slot = 1) => [
  ...[0x12, 4, slot, name.length, ...ascii(name)],
  ...[0x13, 8, slot, 100, ...u16(x), ...u16(0)],
];

test('a moving sprite rounds its centre, also when its left edge is off the screen', () => {
  // The centre is eased to 639.3 and 612.2. A steady movement rounds the way it has come, which is
  // 0.8 and then 19.6.
  for (const [easing, places] of [
    [1, [639, 612]],
    [3, [640, 621]],
  ]) {
    const tween = startTween(1280, 720, [640, 0, 255], [600, 0, 255, 1000, easing]);
    tween.update(20, false);
    const first = tween.current.x;
    tween.update(490, false);
    assert.deepEqual([first, tween.current.x], [places[0] - 640, places[1] - 640]);
  }
});

test('a swinging movement returns to where it began on one axis', () => {
  for (const [easing, middle, end] of [
    [4, [80, 200], [180, 0]],
    [5, [180, 141], [-20, 200]],
  ]) {
    const tween = startTween(40, 60, [0, 0, 255], [200, 200, 255, 1000, easing]);
    tween.update(500, false);
    assert.deepEqual([tween.current.x, tween.current.y], middle);
    tween.update(999.9, false);
    assert.ok(Math.abs(tween.current[easing === 4 ? 'y' : 'x'] - end[easing === 4 ? 1 : 0]) < 8);
  }
});

test('skipping effects ends movements, but not those without an end', () => {
  const start = (endless) => startTween(40, 60, [0, 0, 0, endless], [0, 0, 255, 1000]);
  assert.ok(start(0).update(500, true));
  const endless = start(1);
  for (const [now, alpha] of [
    [500, 127],
    [750, 191],
  ]) {
    assert.ok(!endless.update(now, true));
    assert.equal(endless.current.alpha, alpha);
  }
});

test('independent movements outlast messages, and what they hide is taken away', async () => {
  const script = {
    'start.s': [
      ...sprite('suo.png', 640),
      ...op.scene(1),
      ...movement.from(640, 0, 255),
      ...movement.to(1000, 0, 0, 4000),
      ...movement.start(),
      ...op.message('ああ'),
      ...op.message('いい'),
      ...movement.end(),
      ...op.message('うう'),
      ...op.wait(60000),
    ],
  };
  const fades = async (revision) => {
    const run = await play(script, {revision});
    await run.until(() => run.game.snapshot().mode === 'message');
    await run.step(20);
    await run.click(500, 300);
    await run.step(20);
    const during = alphaOf(run, 'fgimage/suo.png');
    await run.click(500, 300);
    await run.step(5);
    return [during > 100 && during < 255, alphaOf(run, 'fgimage/suo.png')];
  };
  assert.deepEqual(await fades(SECOND), [true, undefined]);
  // Elsewhere the first message ends it.
  assert.deepEqual(await fades(REVISION), [false, undefined]);
});

test('a fast-forward leaves sprites at the end of their movements', async () => {
  /** Where a sprite of 1280 pixels is drawn, given frames to wait before the fast-forward. */
  const place = async ({passed, easing = 3, wait = 0}) => {
    const config = new HimorogiConfig();
    config.markRead(1);
    const moves = [
      ...movement.from(640, 0, 255),
      ...movement.to(1000, 40, 255, 500, easing),
      ...movement.start(),
    ];
    const run = await play(
      {
        'start.s': [
          ...[...sprite('suo.png', 640), ...op.scene(1), ...op.number(1)],
          ...(passed ? [...op.message('ああ'), ...moves] : [...moves, ...op.message('ああ')]),
          ...[...op.number(2), ...op.message('いい'), ...op.wait(60000)],
        ],
      },
      {config, revision: SECOND},
    );
    await run.until(() => run.game.snapshot().mode === 'message');
    await run.step(wait);
    await run.click(...summer.forward);
    await run.until(() => run.game.snapshot().message === 2);
    await run.step(5);
    await run.click(...at.quickSave);
    const {drawn} = decodeSave(run.saves.get('SAVEDATA00.DAT'), ETE.save).state.sprites[1];
    assert.equal(alphaOf(run, 'fgimage/suo.png'), 255);
    return [drawn.x, drawn.y];
  };
  assert.deepEqual(await place({passed: true}), [360, 40]);
  // This one comes back up to where it began.
  assert.deepEqual(await place({passed: true, easing: 4}), [360, 0]);
  // It runs, or is over by itself, when the fast-forward begins.
  assert.deepEqual(await place({passed: false, wait: 5}), [360, 40]);
  assert.deepEqual(await place({passed: false, wait: 60}), [360, 40]);
});

test('a fast-forward shows the page of vertical text it stopped on', async () => {
  const script = {
    'start.s': [
      ...op.window(1),
      ...op.showWindow(),
      ...op.number(1),
      ...op.message('ああ'),
      ...op.history('ここ'),
      ...op.message('いい'),
      ...op.number(2),
      ...op.message('うう'),
      ...op.wait(60000),
    ],
  };
  for (const [revision, forward] of [
    [REVISION, at.forward],
    [SECOND, summer.forward],
  ]) {
    const config = new HimorogiConfig();
    config.markRead(1);
    const run = await play(script, {config, revision});
    await run.until(() => run.game.snapshot().mode === 'message');
    await run.click(...forward);
    await run.until(() => run.game.snapshot().message === 2);
    await run.step(30);
    // The line that only the backlog holds is not on the page.
    assert.equal(pageText(run), 'ああいいうう');
  }
});

/** Buttons that only the second volume has, or has in another place. */
const summer = {
  skip: [740, 709],
  auto: [790, 709],
  backlog: [680, 709],
  forward: [840, 709],
  rewind: [887, 709],
  extras: [1150, 430],
  configuration: [1150, 340],
};
/** Two questions, each of which records its answer. */
const QUESTIONS = (() => {
  const question = (start, variable, text) => {
    const head = [...op.window(0), ...op.showWindow(), ...op.message(text)];
    const body = start + head.length + 4 + 2 * (8 + 4) + 4;
    const answer = op.set(variable, 1);
    return [
      ...[...head, ...op.options()],
      ...[...op.option('はい', body), ...op.option('いえ', body + answer.length)],
      ...[...op.choice(variable), ...answer],
    ];
  };
  const first = question(0, 1, 'どう');
  return {
    'story.s': [
      ...first,
      ...question(first.length, 2, 'なぜ'),
      ...op.message('ああ'),
      ...op.wait(60000),
    ],
    'start.s': op.load('story.s'),
  };
})();
const answer = async (run, option) => {
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.step(10);
  await run.click(500, 300);
  await run.until(() => run.game.snapshot().mode === 'choice');
  await run.step(2);
  await run.click(300, option ? 300 : 220);
  await run.until(() => run.game.snapshot().mode === 'message');
};

test('the window returns to the choices taken, also those of a save', async () => {
  const run = await play(QUESTIONS, {revision: SECOND});
  await run.until(() => run.game.snapshot().mode === 'message');
  // Nothing has been chosen yet.
  await run.click(...summer.rewind);
  assert.equal(run.game.snapshot().mode, 'message');
  await answer(run, 0);
  await answer(run, 0);
  assert.deepEqual([...run.game.variables.subarray(1, 3)], [1, 1]);
  await run.click(...at.quickSave);

  const returns = async (game) => {
    await game.click(...summer.rewind);
    await game.until(() => game.game.snapshot().mode === 'choice');
    assert.deepEqual([...game.game.variables.subarray(1, 3)], [1, 0]);
    assert.equal(windowText(game)[1], 'なぜ');
    await game.step(2);
    await game.click(...summer.rewind);
    await game.step(5);
    assert.deepEqual([...game.game.variables.subarray(1, 3)], [0, 0]);
    // The other answer leads on, and the way back is gone.
    await game.click(300, 300);
    await game.until(() => game.game.snapshot().mode === 'message');
    assert.deepEqual([...game.game.variables.subarray(1, 3)], [0, 0]);
  };
  await returns(run);

  const again = await play(QUESTIONS, {revision: SECOND, saves: run.saves});
  await again.until(() => again.game.snapshot().mode === 'message');
  await again.quickLoad();
  await returns(again);
});

test('a save of the second volume keeps movements, levels and the choices taken', () => {
  const place = (x, alpha) => ({x, y: 5, width: 500, height: 360, alpha});
  const nothing = {x: 0, y: 0, width: 0, height: 0};
  const sprites = Array.from({length: 10}, (_, i) => ({
    name: i === 1 ? 'srik.png' : '',
    x: i === 1 ? 640 : 0,
    y: 0,
    scale: i === 1 ? 50 : 0,
    drawn: i === 1 ? {x: 390, y: 0, width: 500, height: 360} : nothing,
    picture: i === 1 ? {width: 1000, height: 720} : {width: 0, height: 0},
    movement: null,
  }));
  const moving = {
    ...{active: true, prepared: true, endless: true, repeat: 2, angle: 90, easing: 1},
    ...{duration: 1500, from: place(640, 255), to: place(700, 0)},
  };
  const still = {
    ...{active: false, prepared: false, endless: false, repeat: 0, angle: 0, easing: 0},
    ...{duration: 0, from: {...nothing, alpha: 0}, to: {...nothing, alpha: 0}},
  };
  const line = (text) => ({text: encodeCp932(text), name: new Uint8Array(), voice: ''});
  const choice = (index) => ({
    ...{script: `s${index}.s`, position: 100 + index, background: `bg${index}.bmp`, solid: false},
    ...{
      sprites,
      face: `face${index}.bmp`,
      message: encodeCp932('どう'),
      speaker: encodeCp932('蘇芳'),
    },
    variables: Int32Array.from({length: 256}, (_, i) => i * index),
    backlog: [line('ああ')],
    ...{bgm: `bgm${index}`, effects: ['', `bell${index}`], chapter: index, choice: 10 + index},
    options: [
      {text: encodeCp932('はい'), target: 7 * index},
      {text: encodeCp932('いえ'), target: 9 * index},
    ],
  });
  const backlog = [line('ああ'), line('※　はい　※'), line('いい'), line('※　いえ　※')];
  const state = {
    ...choice(3),
    ...{mode: 'message', windowStyle: 0, windowShown: true, pageMessages: 0, backlog},
    sprites: sprites.map((entry, i) => ({...entry, movement: i === 1 ? moving : still})),
    ...{bgmLoops: false, levels: [50, 30], date: [2025, 1, 2, 3, 4, 5]},
    // The backlog of a choice ends where its answer follows.
    history: [choice(1), {...choice(2), backlog: backlog.slice(0, 3)}],
  };
  const pixels = new Uint8ClampedArray(THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT * 4);
  const bytes = encodeSave(state, pixels, ETE.save);
  assert.equal(bytes.length, 45494 + 486316);
  assert.deepEqual(decodeSave(bytes, ETE.save).state, state);
  const block = new ByteView(bytes.subarray(45494), {littleEndian: true});
  // Places 0x10016C60 of the second volume writes.
  assert.deepEqual([block.i32(0xc0c + 4), block.u8(0xdd1), block.i32(0x104c + 4)], [640, 1, 1500]);
  // Half the width of the picture, and the left edge the movement begins at.
  assert.deepEqual([block.i32(0xe04 + 4), block.i32(0x1074 + 4)], [500, 140]);
  assert.deepEqual([block.u32(0x31514), block.u32(0x31518), block.u8(0x3151c)], [50, 30, 0]);
  assert.deepEqual([block.u8(0x3151d), block.u32(0x31524), block.u8(0x650e1)], [2, 102, 12]);
  assert.equal(String.fromCharCode(...block.cString(0x6ab60 + 128, 128)), 'bgm2');
});

const music = (name, loop) => [0x22, 5, 0, loop, name.length, ...ascii(name)];
/** Opcodes BB to BE: the volume of the music or of the second effect channel, down and up. */
const level = (opcode, percent, ms) => [opcode, 8, percent, percent, ...u32(ms)];

test('a script lowers and raises the music, which can play once', async () => {
  const volumes = [];
  const run = await play(
    {
      'start.s': [
        ...op.wait(100),
        ...music('one', 0),
        ...music('two', 1),
        ...level(0xbb, 50, 200),
        ...op.wait(500),
        ...level(0xbc, 100, 200),
        ...op.wait(60000),
      ],
    },
    {revision: SECOND},
  );
  run.config.bgmVolume = 80;
  const {playSound} = run.host;
  run.host.playSound = (...args) => ({...playSound(...args), setVolume: (v) => volumes.push(v)});
  await run.step(90);
  assert.ok(run.log.includes('+bgm/one.ogg') && run.log.includes('+bgm/two.ogg loop'));
  assert.equal(Math.min(...volumes), 40);
  assert.equal(volumes.at(-1), 80);
});

test('lowered sounds stay lowered through a fast-forward and a save', async () => {
  const settings = () => {
    const config = new HimorogiConfig();
    config.bgmVolume = config.effectVolume = 80;
    config.markRead(1);
    return config;
  };
  const sounds = [
    ...[...music('one', 1), ...level(0xbb, 50, 2000)],
    ...[...op.effect(1, 1, 'bell'), ...level(0xbd, 30, 2000)],
  ];
  const lowered = [40, 24];
  const scripts = {
    'start.s': [...[...FIRST, ...sounds, ...numbered(2, 'いい'), ...op.wait(60000)]],
  };
  const heard = (volumes) => [volumes['bgm/one.ogg'], volumes['se/bell.ogg']];

  const fast = await play(scripts, {config: settings(), revision: SECOND});
  const passed = listen(fast);
  await fast.until(() => fast.game.snapshot().mode === 'message');
  await fast.click(...summer.forward);
  await fast.until(() => fast.game.snapshot().message === 2);
  await fast.step(5);
  assert.deepEqual(heard(passed), lowered);

  // Saved while the volumes still change.
  const run = await play(scripts, {config: settings(), revision: SECOND});
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.step(10);
  await run.click(500, 300);
  await run.until(() => run.game.snapshot().message === 2);
  await run.step(10);
  await run.click(...at.quickSave);
  const again = await play(scripts, {config: settings(), revision: SECOND, saves: run.saves});
  const loaded = listen(again);
  await again.until(() => again.game.snapshot().mode === 'message');
  await again.quickLoad();
  assert.deepEqual(heard(loaded), lowered);
});

test('music is lowered while its setting is at zero too', async () => {
  const run = await play(
    {'start.s': [...music('one', 1), ...level(0xbb, 50, 100), ...op.message('ああ')]},
    {revision: SECOND},
  );
  run.config.bgmVolume = 0;
  await run.step(30);
  await run.click(...at.quickSave);
  const {levels} = decodeSave(run.saves.get('SAVEDATA00.DAT'), ETE.save).state;
  assert.deepEqual(levels, [50, 100]);
});

test('the other credits have pictures and music of their own', async () => {
  const run = await play({'start.s': [...op.credits(3), ...op.end()]}, {revision: SECOND});
  await run.step(3);
  assert.equal(run.game.snapshot().mode, 'credits');
  assert.ok(run.log.includes('+bgm/eds_a.ogg'));
  assert.ok(run.log.includes('system/credit15_a.png'));
  assert.ok(run.log.includes('system/creditbase05.bmp'));
});

test('a finished volume offers its epilogue', async () => {
  const config = new HimorogiConfig();
  for (const flag of SECOND.completion.all.slice(1)) config.setCleared(flag);
  const finish = {
    'start.s': [...op.complete(), ...op.cleared(1), ...op.complete(), ...op.end()],
    [SECOND.epilogue.script]: op.message('ああ'),
  };
  config.recordCompletion(SECOND);
  assert.equal(config.completion(SECOND), 0);
  const run = await play(finish, {config, revision: SECOND});
  await run.until(() => run.screen() !== null);
  assert.equal(config.completion(SECOND), 1);
  await run.until(() => run.screen() === 'title');
  for (let i = 0; i < 3; i++) await run.click(100, 100);
  await run.click(1150, 610);
  await run.until(() => run.game.snapshot().mode === 'message');
  assert.equal(run.game.snapshot().script, SECOND.epilogue.script);
});

test('a volume offers its epilogue once finished, or for clear flags of its own', async () => {
  const offers = async (revision, flags, finished = false) => {
    const {script} = revision.epilogue;
    const config = new HimorogiConfig();
    for (const flag of flags) config.setCleared(flag);
    if (finished) config.recordCompletion(revision);
    const scripts = {...STORY, [script]: op.message('ああ')};
    const run = await play(scripts, {config, revision, opening: true});
    await run.until(() => run.screen() === 'title', 30);
    for (let i = 0; i < 3; i++) await run.click(100, 100);
    await run.click(1150, 610);
    await run.step(600);
    return run.game.snapshot().script === script;
  };
  assert.equal(await offers(SECOND, [1, 2, 3, 4, 5]), false);
  assert.equal(await offers(SECOND, [1, 2, 3, 4, 5], true), true);
  assert.equal(await offers(THIRD, [1], true), false);
  assert.equal(await offers(THIRD, [1, 2, 3, 4], true), true);
});

test('the message window and the backlog let the characters of a volume hang', async () => {
  /** Where the text layers place the character after a line that ends with `mark`. */
  const next = async (mark) => {
    const text = `${'あ'.repeat(22)}${mark}い`;
    const run = await play(
      {'start.s': [...op.window(0), ...op.showWindow(), ...op.message(text)]},
      {revision: THIRD},
    );
    await run.until(() => run.game.snapshot().mode === 'message');
    await run.step(200);
    await run.click(...summer.backlog);
    await run.until(() => run.screen() === 'backlog');
    return run.layers.filter((made) => made.text.endsWith('い')).map(({last: {x, y}}) => [x, y]);
  };
  const places = await next('。');
  assert.equal(places.length, 2);
  assert.deepEqual(await next('”'), places);
});

test('an ending is played again by itself, and the endings follow', async () => {
  const config = new HimorogiConfig();
  config.setCleared(2);
  const [unreached, replay] = SECOND.endings.map((ending) => ending.replay);
  const scripts = {
    'start.s': op.message('いい'),
    [unreached]: op.message('うう'),
    // The script that would follow is not part of the ending.
    [replay]: [...op.message('ああ'), ...op.load('start.s'), ...op.end()],
  };
  const open = async () => {
    const run = await openExtra(4, {scripts, config, revision: SECOND, extras: summer.extras});
    await run.click(400, 220);
    assert.equal(run.screen(), 'endings');
    await run.click(400, 280);
    await run.until(() => run.game.snapshot().mode === 'message');
    assert.equal(run.game.snapshot().script, replay);
    await run.step(10);
    return run;
  };
  const run = await open();
  // It cannot be saved.
  await run.click(...at.save);
  assert.equal(run.screen(), null);
  await run.click(500, 300);
  await run.until(() => run.screen() === 'endings');
  await run.until(() => run.log.at(-1) === '+bgm/bgm14.ogg loop');
  await run.click(...at.closeExtra);
  await run.until(() => run.screen() === 'extras');

  const left = await open();
  await left.click(...at.exit);
  await left.step(50);
  assert.ok(left.log.includes('system/exit_04_base.png'));
  await left.click(580, 333);
  await left.step(100);
  await left.click(...at.yes);
  await left.until(() => left.screen() === 'endings');
});

/** Opcodes BF and C0: the movements of the listed slots begin or end. */
const listed = (opcode, ...slots) => [
  opcode,
  8,
  slots.length,
  ...slots,
  ...Array(5 - slots.length).fill(0),
];

test('a script starts and ends the movements of single sprites', async () => {
  const script = {
    'start.s': [
      ...sprite('suo.png', 640),
      ...sprite('mayuri.png', 640, 2),
      ...op.scene(1),
      ...movement.from(640, 0, 255),
      ...movement.to(640, 0, 55, 1000),
      ...movement.from(640, 0, 255, 0, 2),
      ...movement.to(640, 0, 55, 1000, 3, 2),
      ...listed(0xbf, 1),
      ...op.wait(500),
      ...listed(0xbf, 2),
      ...listed(0xc0, 1),
      ...op.wait(60000),
    ],
  };
  const run = await play(script, {revision: THIRD});
  const alphas = () => ['suo', 'mayuri'].map((name) => alphaOf(run, `fgimage/${name}.png`));
  await run.until(() => run.game.snapshot().mode === 'wait');
  await run.step(20);
  const [moving, still] = alphas();
  assert.ok(moving < 255 && moving > 55);
  assert.equal(still, 255);
  await run.step(12);
  // The first is at the end of its movement, where it is shown in full, and the second has begun.
  const [ended, begun] = alphas();
  assert.equal(ended, 255);
  assert.ok(begun < 255 && begun > 55);
});

test('the options of a saved choice appear with it', async () => {
  const run = await play(QUESTIONS, {revision: THIRD});
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(500, 300);
  await run.click(500, 300);
  await run.until(() => run.game.snapshot().mode === 'choice');
  await run.step(2);
  await run.click(...at.quickSave);
  await run.click(300, 220);
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(...at.quickLoad);
  await run.until(() => alphaOf(run, 'captured') !== undefined);
  assert.ok(alphaOf(run, 'captured') > 200);
  assert.equal(alphaOf(run, 'system/select_p.png'), 255);
  await run.until(() => run.screen() === null);
  await run.click(300, 220);
  await run.until(() => run.game.snapshot().mode === 'message');
});

test('a quick load shows a notice instead of a question where a volume has one', async () => {
  const run = await play(STORY, {revision: THIRD});
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(...at.quickSave);
  // It grows and shrinks for 0.3 s and stays for 0.8 s.
  const lasts = (frames) => assert.ok(Math.abs(frames / 55 - 1.4) < 0.1, `${frames / 55} s`);
  lasts(await run.until(() => alphaOf(run, 'system/q_save_menu.png') === undefined));
  await run.click(500, 300);
  await run.until(() => run.game.snapshot().message === 8);
  await run.click(...at.quickLoad);
  assert.equal(run.screen(), 'quick-load');
  await run.step(25);
  assert.equal(alphaOf(run, 'system/q_save_menu.png'), 255);
  assert.equal(run.game.snapshot().message, 8);
  // Nothing reacts to the player until the save is there.
  await run.click(500, 300);
  assert.equal(run.game.snapshot().message, 8);
  lasts(28 + (await run.until(() => run.game.snapshot().message === 7)));
  await run.step(1);
  assert.ok(alphaOf(run, 'captured') > 200);
  await run.until(() => run.screen() === null, 0.6);
  assert.equal(run.game.snapshot().message, 7);
});

test('the credits of an ending can be skipped once that ending is cleared', async () => {
  const script = {'start.s': [...op.ending(3), ...op.credits(3), ...op.end()]};
  const show = async (...flags) => {
    const config = new HimorogiConfig();
    for (const flag of flags) config.setCleared(flag);
    const run = await play(script, {config, revision: THIRD});
    await run.step(4);
    assert.equal(run.game.snapshot().mode, 'credits');
    run.game.input.press('left');
    await run.step(4);
    return run;
  };
  assert.ok((await show(3)).ended());
  const run = await show(1, 2, 4);
  assert.equal(run.game.snapshot().mode, 'credits');
  run.game.input.scroll(1);
  // The music fades out on the last page. Everything turns white and stays so for a second.
  const volumes = [];
  const {bgm} = run.game;
  const {fadeOut} = bgm;
  bgm.fadeOut = (now, ms) => (volumes.push(ms), fadeOut.call(bgm, now, ms));
  const toLastPage = await run.until(() => volumes.length > 0, 160);
  assert.deepEqual(volumes, [9500]);
  assert.equal(alphaOf(run, 'system/credit15_a.png'), 255);
  const white = () => run.drawn.some((call) => `${call}` === `fill,${0xffffff},255`);
  const toWhite = await run.until(white, 160);
  const whiteFrames = await run.until(run.ended, 160);
  assert.ok(Math.abs(whiteFrames / 55 - 1) < 0.1);
  // What the player did meanwhile does not act on what follows.
  assert.equal(run.game.input.wheel, 0);
  const frames = toLastPage + toWhite + whiteFrames;
  // An opening, 15 pages, 14 holds and exits, the last hold, the closing and the white.
  const seconds = 2 + 15 * 1.5 + 14 * (6.5 + 1.5) + 10 + 4.5 + 1;
  assert.ok(Math.abs(frames / 55 - seconds) < 2, `${frames / 55} s instead of ${seconds} s`);
});

test('music that fades in loops as the music before it', async () => {
  const fading = (name) => [0x25, 12, 1, 0, ...u32(500), name.length, 0, 0, 0, ...ascii(name)];
  const run = await play(
    {'start.s': [...music('one', 1), ...fading('two'), ...op.wait(60000)]},
    {revision: THIRD},
  );
  await run.step(5);
  assert.ok(run.log.includes('+bgm/two.ogg loop'));
});

test('the characters of a comic speak', async () => {
  const config = new HimorogiConfig();
  for (const {flag} of THIRD.endings) config.setCleared(flag);
  const run = await openExtra(3, {config, revision: THIRD, extras: summer.extras});
  assert.equal(run.screen(), 'comics');
  const [[, [first]]] = THIRD.comicVoices;
  const [left, top] = first.area;
  const speak = () => run.click(left + 5, top + 5);
  // Without a comic there is nothing to hear.
  await speak();
  assert.ok(!run.log.some((entry) => entry.startsWith('+voice')));
  await run.click(100, 225);
  await run.click(710, 100);
  await speak();
  assert.equal(run.log.at(-1), `+voice/${first.voice}.ogg`);
  // The next panel ends the line.
  await run.click(710, 100);
  assert.ok(run.log.includes(`-voice/${first.voice}.ogg`));
});

/** Two pictures that take turns without end, as a character that moves. */
const TURNS = [
  ...sprite('suo.png', 640),
  ...sprite('mayuri.png', 640, 2),
  ...op.scene(1),
  ...movement.from(640, 0, 0, 1),
  ...movement.to(640, 0, 255, 300, 4),
  ...movement.from(640, 0, 255, 1, 2),
  ...movement.to(640, 0, 0, 300, 4, 2),
  ...listed(0xbf, 1, 2),
];

test('a scene change leaves an endless movement running', async () => {
  const script = [
    ...TURNS,
    ...op.wait(500),
    ...[0xb4, 4, 0, 8, ...ascii('face.png')],
    ...op.scene(250),
    ...op.wait(500),
    ...listed(0xc0, 1, 2),
    ...op.wait(60000),
  ];
  const run = await play({'start.s': script}, {revision: THIRD});
  /** How many opacities the first picture has within a movement. */
  const changes = async () => {
    const seen = new Set();
    for (let i = 0; i < 16; i++) {
      await run.step(1);
      seen.add(alphaOf(run, 'fgimage/suo.png'));
    }
    return seen.size;
  };
  await run.until(() => run.game.snapshot().mode === 'wait');
  assert.ok((await changes()) > 10);
  await run.until(() => run.game.snapshot().mode === 'crossfade');
  await run.until(() => run.game.snapshot().mode === 'wait');
  assert.ok((await changes()) > 10);
  await run.step(40);
  assert.equal(await changes(), 1);
});

test('a movement that a fast-forward passed does not act on a later sprite', async () => {
  const script = [
    ...[...TURNS, ...FIRST, 0x11, 8, 0, 0, 0, 0, 0, 0, ...numbered(2, 'いい')],
    ...[...sprite('mayuri.png', 640), ...op.scene(1), ...op.wait(60000)],
  ];
  const config = new HimorogiConfig();
  config.markRead(1);
  const run = await play({'start.s': script}, {config, revision: THIRD});
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(...summer.forward);
  await run.until(() => run.game.snapshot().message === 2);
  await run.step(5);
  await run.click(500, 300);
  await run.click(500, 300);
  await run.until(() => run.game.snapshot().mode === 'wait');
  for (let i = 0; i < 20; i++) {
    await run.step(1);
    assert.equal(alphaOf(run, 'fgimage/mayuri.png'), 255);
  }
});

test('a sprite whose movement ended invisible, or did not begin, is taken away', async () => {
  const preload = [0x9c, 4, 1, 7, ...ascii('suo.png')];
  const moves = [...movement.from(640, 0, 255), ...movement.to(640, 0, 0, 5000)];
  for (const start of [movement.start(), []]) {
    const script = [...preload, ...moves, ...start, ...op.wait(100), ...movement.end()];
    const run = await play(
      {'start.s': [...script, ...op.scene(1), ...op.wait(60000)]},
      {revision: SECOND},
    );
    await run.until(() => run.game.snapshot().mode === 'crossfade');
    await run.until(() => run.game.snapshot().mode === 'wait');
    await run.step(2);
    assert.equal(alphaOf(run, 'fgimage/suo.png'), undefined);
  }
});

test('a sprite that never moved stays when movements are given up', async () => {
  const script = {
    'start.s': [
      ...FIRST,
      ...sprite('suo.png', 640),
      ...op.scene(1),
      ...movement.end(),
      ...numbered(2, 'いい'),
      ...op.wait(60000),
    ],
  };
  for (const passes of [false, true]) {
    const config = new HimorogiConfig();
    config.markRead(1);
    const run = await play(script, {config, revision: SECOND});
    await run.until(() => run.game.snapshot().mode === 'message');
    if (passes) await run.click(...summer.forward);
    else for (let i = 0; i < 2; i++) await run.click(500, 300);
    await run.until(() => run.game.snapshot().message === 2);
    await run.step(5);
    assert.equal(alphaOf(run, 'fgimage/suo.png'), 255);
  }
});

test('voices play with the volume of their character, and all others share the last one', async () => {
  for (const [revision, prefixes] of [
    [REVISION, ['suo', 'may', 'rik', 'ich', 'rin', 'ner', 'yuz', 'dal', 'eri', 'etc']],
    [SECOND, ['eri', 'suo', 'rik', 'ich', 'dal', 'chi', 'ner', 'yuz', 'rin', 'stu']],
    [THIRD, ['yuz', 'rin', 'suo', 'eri', 'dal', 'ner', 'ich', 'rik', 'chi', 'osc']],
  ]) {
    const config = new HimorogiConfig();
    config.allVoicesVolume = 100;
    prefixes.forEach((_, i) => config.setCharacterVolume(i, 10 * i));
    const script = prefixes.flatMap((prefix) => op.voice(`${prefix}0001`));
    const run = await play({'start.s': [...script, ...op.wait(60000)]}, {config, revision});
    const volumes = listen(run);
    await run.step(20);
    assert.deepEqual(
      volumes,
      Object.fromEntries(prefixes.map((prefix, i) => [`voice/${prefix}0001.ogg`, 10 * i])),
    );
  }
});

test('effects play again after a fast-forward and after loading', async () => {
  // Only loops do.
  for (const [channel, loop, expected] of [
    [0, 1, ['+se/rain.ogg loop']],
    [0, 0, []],
    [1, 1, ['+se/rain.ogg loop']],
    [1, 0, []],
  ]) {
    const script = {
      'start.s': [
        ...FIRST,
        ...op.effect(channel, loop, 'rain'),
        ...numbered(2, 'いい'),
        ...op.wait(60000),
      ],
    };
    const heard = (run) => run.log.filter((entry) => entry.startsWith('+se/rain'));
    const config = new HimorogiConfig();
    config.markRead(1);
    const run = await play(script, {config, revision: SECOND});
    await run.until(() => run.game.snapshot().mode === 'message');
    await run.click(...summer.forward);
    await run.until(() => run.game.snapshot().message === 2);
    assert.deepEqual(heard(run), expected);
    await run.step(5);
    await run.click(...at.quickSave);
    const again = await play(script, {saves: run.saves, revision: SECOND});
    await again.until(() => again.game.snapshot().mode === 'message');
    await again.quickLoad();
    assert.deepEqual(heard(again), expected);
  }
});

test('a fast-forward ends the voice of the message it starts from', async () => {
  const config = new HimorogiConfig();
  config.stopVoice = false;
  config.markRead(1);
  const script = [
    ...[...op.window(0), ...op.showWindow(), ...op.number(1), ...op.voice('eri0001')],
    ...[...op.message('ああ'), ...numbered(2, 'いい'), ...op.wait(60000)],
  ];
  const run = await play({'start.s': script}, {config, revision: SECOND});
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(...summer.forward);
  await run.until(() => run.game.snapshot().message === 2);
  assert.ok(run.log.includes('-voice/eri0001.ogg'));
});

test('fast-forwarding and skip mode stop at lines without a number that were not seen', async () => {
  const next = [...numbered(2, 'いい'), ...numbered(3, 'うう'), ...op.end()];
  const passed = numbered(9, 'ええ');
  const target = FIRST.length + UNNUMBERED.length + 8 + passed.length;
  const cases = {
    'before a jump': {
      'start.s': [...FIRST, ...UNNUMBERED, 0x0d, 8, 0, 0, ...u32(target), ...passed, ...next],
    },
    'before a message': {'start.s': [...FIRST, ...UNNUMBERED, ...next]},
    'at the end of a script': {
      'start.s': [...FIRST, ...UNNUMBERED, ...op.load('next.s')],
      'next.s': next,
    },
    'at the start of a script': {
      'start.s': [...FIRST, ...op.load('next.s')],
      'next.s': [...UNNUMBERED, ...next],
    },
  };
  const start = async (scripts, button, ...read) => {
    const config = new HimorogiConfig();
    for (const number of [1, ...read]) config.markRead(number);
    const run = await play(scripts, {config, revision: SECOND});
    await run.until(() => run.game.snapshot().mode === 'message');
    await run.click(...button);
    await run.step(30);
    return run;
  };
  for (const [name, scripts] of Object.entries(cases))
    for (const button of [summer.forward, summer.skip]) {
      const run = await start(scripts, button);
      assert.equal(run.game.snapshot().mode, 'wait', name);
      assert.ok(run.log.includes('+voice/eri0001.ogg'), name);
      const again = await start(scripts, button, 2);
      assert.equal(again.game.snapshot().message, 3, name);
      assert.ok(!again.log.includes('+voice/eri0001.ogg'), name);
    }
  // The player may allow skipping what was not seen.
  const config = new HimorogiConfig();
  config.skipUnread = true;
  const run = await play(cases['before a message'], {config, revision: SECOND});
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.click(...summer.forward);
  await run.until(run.ended);
  assert.ok(!run.log.includes('+voice/eri0001.ogg'));
});

test('scenes without numbers are looked for after every message, and start as in normal play', async () => {
  const script = {
    'start.s': [
      ...[...op.background('one.bmp'), ...op.scene(1), ...music('one', 1), ...FIRST],
      ...[...op.background('two.bmp'), ...op.scene(1), ...music('two', 1), ...numbered(2, 'いい')],
      ...[...UNNUMBERED, ...numbered(3, 'うう'), ...op.end()],
    ],
  };
  for (const button of [summer.forward, summer.skip]) {
    const config = new HimorogiConfig();
    for (const number of [1, 2]) config.markRead(number);
    const run = await play(script, {config, revision: SECOND});
    await run.until(() => run.game.snapshot().mode === 'message');
    await run.click(...button);
    await run.until(() => run.game.snapshot().mode === 'wait' && run.game.snapshot().message === 2);
    await run.step(1);
    assert.equal(alphaOf(run, 'bgimage/two.bmp'), 255);
    assert.ok(run.log.includes('+bgm/two.ogg loop'));
    assert.ok(run.log.includes('+voice/eri0001.ogg'));
  }
});

test('Control hurries lines without a number only when they were seen', async () => {
  const script = {'start.s': [...FIRST, ...UNNUMBERED, ...numbered(2, 'いい'), ...op.end()]};
  for (const seen of [false, true]) {
    const config = new HimorogiConfig();
    config.markRead(1);
    if (seen) config.markRead(2);
    const run = await play(script, {config, revision: SECOND});
    await run.until(() => run.game.snapshot().mode === 'message');
    let frames = 0;
    for (; run.game.snapshot().message === 1 && frames < 400; frames++) {
      // As if the key repeated in every frame.
      run.game.input.releaseControl();
      run.game.input.holdControl();
      await run.step(1);
    }
    // They wait for three seconds.
    assert.equal(frames < 60, seen);
    assert.equal(run.log.includes('+voice/eri0001.ogg'), !seen);
  }
});

test('lines that end a scenario count as seen once its clear flag is set', async () => {
  for (const cleared of [false, true]) {
    const config = new HimorogiConfig();
    config.markRead(1);
    if (cleared) config.setCleared(3);
    const run = await play(
      {'start.s': [...FIRST, ...UNNUMBERED, ...op.cleared(3), ...op.end()]},
      {config, revision: SECOND},
    );
    await run.until(() => run.game.snapshot().mode === 'message');
    await run.click(...summer.forward);
    await run.step(20);
    assert.equal(run.ended(), cleared);
  }
});

test('auto mode ends when a screen opens, which gets the first click', async () => {
  const run = await play(STORY, {revision: SECOND});
  const {playSound} = run.host;
  run.host.playSound = (...sound) => ({...playSound(...sound), ended: () => false});
  await run.until(() => run.game.snapshot().mode === 'message');
  await run.step(5);
  await run.click(...summer.auto);
  run.game.input.scroll(1);
  await run.until(() => run.screen() === 'backlog');
  await run.step(80);
  await run.click(...at.closeSlots);
  await run.until(() => run.screen() === null, 3);
});

test('wide ruby at the start of a line lies inside its layer', async () => {
  const text = '<人<ながい>だ';
  const run = await play({
    'start.s': [...op.window(0), ...op.showWindow(), ...op.message(text), ...op.wait(60000)],
  });
  await run.until(() => run.game.snapshot().mode === 'message');
  const placed = new MessageLayout(encodeCp932(text)).rest();
  assert.ok(placed.some(({size, x}) => size === 12 && x < 0));
  await run.step(60);
  const ruby = run.layers.find((layer) => layer.text === 'ながい');
  assert.ok(ruby.first.x >= 0);
});

/** Opcodes 5E, 5D, 60, 61 and 8B: a scene the player examines. */
const search = {
  clear: () => [0x5e, 4, 0, 0],
  begin: (mask) => [0x5d, 4, mask, 0],
  targets: (...places) => [
    ...[0x60, 84, 0, 0],
    ...Array.from({length: 20}, (_, i) => places[i] ?? 0).flatMap(u32),
  ],
  seen: (index, value, target) => [0x5f, 8, index, value, ...u32(target)],
  see: (index, value) => [0x61, 4, index, value],
  resume: () => [0x8b, 4, 0, 0],
};
const lastMask = (() => {
  // The second thing is a square around (300, 200).
  const mask = new Uint8Array(1280 * 720);
  for (let y = 180; y < 220; y++) mask.fill(2, 1280 * y + 280, 1280 * y + 320);
  return mask;
})();
const EXAMINED = (() => {
  const first = numbered(5, 'ひとつ');
  const table = 84;
  const second = table + first.length + 4;
  const again = second + 8 + numbered(6, 'ふたつ').length + 4 + 4;
  return {
    'start.s': [...FIRST, ...search.clear(), ...search.begin(1), ...op.end()],
    [HIVER.investigations[1]]: [
      ...[...search.targets(table, second), ...first, ...search.resume()],
      ...[...search.seen(1, 1, again), ...numbered(6, 'ふたつ'), ...search.see(1, 1)],
      ...[...search.resume(), ...numbered(7, 'また'), ...search.resume()],
    ],
  };
})();
const SEARCH = {revision: FOURTH, files: {'system/search01mask.msk': lastMask}};
const modeOf = (run) => run.game.snapshot().mode;

test('the player examines a scene, and what was examined is remembered and saved', async () => {
  const run = await play(EXAMINED, SEARCH);
  await run.until(() => modeOf(run) === 'message');
  await run.click(500, 300);
  await run.click(500, 300);
  await run.until(() => modeOf(run) === 'search');
  // The pointer has a picture over the scene, and is itself over the buttons.
  run.game.input.move(600, 300);
  await run.step(1);
  assert.equal(run.pointer(), false);
  assert.equal(alphaOf(run, 'system/search_p.png'), 255);
  run.game.input.move(600, 710);
  await run.step(1);
  assert.equal(run.pointer(), true);
  // Nothing is there.
  await run.click(600, 300);
  assert.equal(modeOf(run), 'search');
  await run.click(300, 200);
  await run.until(() => run.game.snapshot().message === 6);
  assert.equal(run.pointer(), true);
  await run.click(500, 300);
  await run.click(500, 300);
  await run.until(() => modeOf(run) === 'search');
  await run.click(...at.quickSave);
  await run.until(() => run.saves.size > 0);

  const again = await play(
    {...EXAMINED, 'start.s': STORY['start.s']},
    {...SEARCH, saves: run.saves},
  );
  await again.until(() => modeOf(again) === 'message');
  await again.click(...at.quickLoad);
  await again.until(() => modeOf(again) === 'search' && again.screen() === null);
  await again.click(300, 200);
  await again.until(() => again.game.snapshot().message === 7);
  // The final 0x8b ends the script: saving and restoring at position === script.length still works.
  await again.click(500, 300);
  await again.click(500, 300);
  await again.until(() => modeOf(again) === 'search');
  await again.click(...at.quickSave);
  await again.until(() => again.saves.size > 0);
  const third = await play(
    {...EXAMINED, 'start.s': STORY['start.s']},
    {...SEARCH, saves: new Map(again.saves)},
  );
  await third.until(() => modeOf(third) === 'message');
  await third.click(...at.quickLoad);
  await third.until(() => modeOf(third) === 'search' && third.screen() === null);
});

test('a fast-forward shows the scene before the player examines it', async () => {
  const run = await play(
    {
      ...EXAMINED,
      'start.s': [
        ...[...FIRST, ...op.background('bg.bmp'), ...op.scene(1), ...numbered(2, 'いい')],
        ...[...search.begin(1), ...op.end()],
      ],
    },
    SEARCH,
  );
  for (const number of [1, 2]) run.config.markRead(number);
  await run.until(() => modeOf(run) === 'message');
  await run.click(...summer.forward);
  await run.until(() => modeOf(run) === 'search');
  await run.step(1);
  assert.equal(alphaOf(run, 'bgimage/bg.bmp'), 255);
});

test('a save of the fourth volume keeps its loops, the white background and what was examined', () => {
  const run = (state) => encodeSave(state, new Uint8ClampedArray(142 * 80 * 4), HIVER.save);
  const place = {x: 0, y: 0, width: 0, height: 0};
  const still = {
    ...{active: false, prepared: false, endless: false, repeat: 0, angle: 0, easing: 0},
    ...{duration: 0, from: {...place, alpha: 0}, to: {...place, alpha: 0}},
  };
  const choice = {
    ...{script: '04a.s', position: 40, background: '', solid: true, color: 0xffffff, face: ''},
    sprites: Array.from({length: 10}, () => ({
      ...{name: '', x: 0, y: 0, scale: 0, drawn: place, picture: {width: 0, height: 0}},
      movement: null,
    })),
    ...{message: encodeCp932('どう'), speaker: new Uint8Array(), variables: new Int32Array(256)},
    ...{backlog: [], bgm: '', effects: ['', 'rain'], effectLoops: [false, true]},
    ...{chapter: 1, choice: 0, options: []},
  };
  const examined = Uint8Array.from({length: 20}, (_, i) => i);
  const state = {
    ...choice,
    sprites: choice.sprites.map((sprite) => ({...sprite, movement: still})),
    ...{mode: 'search', windowStyle: 0, windowShown: false, pageMessages: 0, bgmLoops: true},
    ...{levels: [100, 40], date: [2025, 1, 2, 3, 4, 5]},
    history: [choice, {...choice, color: 0, position: 77}],
    search: {mask: 1, region: 3, examined},
  };
  const bytes = run(state);
  assert.equal(bytes.length, 45494 + 486468);
  assert.deepEqual(decodeSave(bytes, HIVER.save).state, state);
  // Places 0x1001A120 of the fourth volume writes.
  const block = new ByteView(bytes.subarray(45494), {littleEndian: true});
  assert.deepEqual([block.u8(4), block.u8(0x3116e), block.u8(0x312f2)], [37, 2, 1]);
  assert.deepEqual([block.u8(0x312f3), block.u8(0x312f4), block.u8(0x312f6 + 19)], [1, 3, 19]);
  assert.deepEqual([block.u32(0x31530), block.u8(0x31535), block.u32(0x3153c)], [40, 2, 77]);
  assert.deepEqual([block.u8(0x5b638), block.u8(0x5b639), block.u8(0x70b7b)], [2, 1, 1]);
  assert.equal(block.u16(0x76c38), 2025);
  assert.equal(decodeSave(run({...state, mode: 'click'}), HIVER.save).state.mode, 'click');
});

test('some waits let the player use the window, and a save returns to them', async () => {
  const wait = (kind) => ({
    'start.s': [...FIRST, ...op.window(2), ...[0x54, 4, 0, kind], ...numbered(2, 'いい')],
  });
  const reachWait = async (kind) => {
    const run = await play(wait(kind), {revision: FOURTH});
    await run.until(() => modeOf(run) === 'message');
    await run.click(500, 300);
    await run.click(500, 300);
    await run.until(() => modeOf(run) === 'click');
    return run;
  };
  // Kind 1: a click on a button is one like any other.
  const plain = await reachWait(1);
  await plain.click(...at.quickSave);
  assert.equal(plain.saves.size, 0);
  assert.equal(plain.game.snapshot().message, 2);

  // Kind 2: this style of the window cannot be hidden.
  const first = await reachWait(2);
  await first.click(570, 709);
  await first.until(() => first.game.snapshot().message === 2);

  const second = await reachWait(2);
  await second.click(...at.quickSave);
  assert.equal(modeOf(second), 'click');
  const again = await play(wait(2), {revision: FOURTH, saves: second.saves});
  await again.until(() => modeOf(again) === 'message');
  await again.click(...at.quickLoad);
  await again.until(() => modeOf(again) === 'click' && again.screen() === null);
  assert.equal(again.game.snapshot().message, 1);
});

test('a colour flashes over the scene, unless the player skips', async () => {
  const script = {'start.s': [...FIRST, ...[0x83, 8, 0, 2, ...u32(400)], ...numbered(2, 'いい')]};
  const run = await play(script, {revision: FOURTH});
  await run.until(() => modeOf(run) === 'message');
  await run.click(500, 300);
  await run.click(500, 300);
  await run.until(() => modeOf(run) === 'flash');
  const alphas = [];
  while (modeOf(run) === 'flash') {
    await run.step(1);
    const [, color, alpha] = run.drawn.findLast(([name]) => name === 'fill');
    assert.ok(color === 0xffffff || modeOf(run) !== 'flash');
    alphas.push(alpha);
  }
  // Two flashes, each of which comes and goes in 400 ms.
  assert.equal(alphas.filter((alpha, i) => alpha === 255 && alphas[i + 1] < 255).length, 2);
  assert.ok(alphas.length > 80 && alphas.length < 100, `${alphas.length}`);
  const config = new HimorogiConfig(null, FOURTH);
  config.markRead(1);
  const passed = await play(script, {revision: FOURTH, config});
  await passed.until(() => modeOf(passed) === 'message');
  await passed.click(...summer.forward);
  await passed.until(() => passed.game.snapshot().message === 2, 0.2);
  // The setting that skips effects leaves flashes alone; the switch against shaking does not.
  for (const [setting, flashes] of [
    [208, true],
    [209, false],
  ]) {
    const set = new HimorogiConfig(null, FOURTH);
    set.bytes[setting] = 1;
    const shown = await play(
      {'start.s': [0x83, 8, 0, 2, ...u32(400), ...FIRST]},
      {revision: FOURTH, config: set},
    );
    const frames = await shown.until(() => modeOf(shown) === 'message');
    assert.equal(frames > 80, flashes, `${setting}: ${frames}`);
  }
});

test('in a choice the modes are switched and survive screens where a volume allows it', async () => {
  for (const [revision, full] of [
    [THIRD, false],
    [FOURTH, true],
  ]) {
    const run = await play(QUESTIONS, {revision});
    await answer(run, 0);
    await run.step(10);
    await run.click(500, 300);
    await run.until(() => modeOf(run) === 'choice');
    await run.step(2);
    const lit = () => run.drawn.filter(([name]) => name === 'system/window_menu.png').length;
    const plain = lit();
    // The pointer is not on a button when the lit ones are counted.
    const press = async (point) => {
      await run.click(...point);
      run.game.input.move(100, 600);
      await run.step(2);
    };
    await press(summer.auto);
    assert.equal(lit(), plain + 1);
    await press(at.configuration);
    await run.until(() => run.screen() === 'configuration');
    await run.step(90);
    await press([1070, 666]);
    await run.until(() => run.screen() === null);
    await run.step(1);
    assert.equal(lit(), full ? plain + 1 : plain);
    if (full) {
      await press(summer.auto);
      assert.equal(lit(), plain);
    }
    // Space hides the window.
    run.game.pressSpace();
    await run.step(2);
    assert.equal(lit(), full ? 0 : plain);
  }
});

test('the configuration of the fourth volume has room for a sequence that was watched', () => {
  const config = new HimorogiConfig(null, HIVER);
  config.markRead(3);
  config.setCleared(4);
  config.markMovieSeen(4);
  config.setFlag(0, 1);
  // 0x1001F960 and 0x10021A30 of Hiver: only what is between the settings and the saves moved.
  assert.deepEqual(
    [2659, 336, 68196, 68264].map((at) => config.bytes[at]),
    [1, 1, 1, 1],
  );
  assert.deepEqual(
    [config.isRead(3), config.isCleared(4), config.hasSeenMovie(4)],
    [true, true, true],
  );
  assert.equal(config.completion(FOURTH), 0);
  config.recordCompletion(FOURTH, 2);
  assert.equal(config.completion(FOURTH), 2);
  config.markSequenceWatched();
  assert.deepEqual([...config.bytes.subarray(210, 212)], [2, 2]);
});

test('a sequence before the title waits for its voices, and can be skipped once watched', async () => {
  const config = new HimorogiConfig(null, FOURTH);
  config.recordCompletion(FOURTH, 1);
  // The setting would leave nothing of it to see.
  config.skipEffects = true;
  const run = await play({}, {config, revision: FOURTH, opening: true});
  const {playSound} = run.host;
  let speaking = true;
  run.host.playSound = (path, ...rest) => ({
    ...playSound(path, ...rest),
    ended: () => !speaking,
  });
  await run.click(100, 100);
  assert.equal(run.screen(), 'startup');
  assert.equal(alphaOf(run, 'system/one.bmp'), 255);
  const white = () => whiteOf(run);
  // The voice is heard as its picture begins to appear, and the picture stays until it has spoken.
  await run.until(() => run.log.includes('+se/spoken.ogg'), 8);
  assert.equal(alphaOf(run, 'system/two.bmp'), 255);
  assert.ok(white() > 200, `${white()}`);
  await run.step(200);
  assert.equal(white(), 0);
  assert.equal(alphaOf(run, 'system/over.png'), undefined);
  speaking = false;
  await run.until(() => alphaOf(run, 'system/over.png') === 255);
  assert.equal(config.sequenceWatched, false);
  // The last picture is still there while white covers it.
  await run.until(() => white() > 200);
  assert.equal(alphaOf(run, 'system/over.png'), 255);
  await run.until(() => run.screen() === 'title');
  assert.ok(config.sequenceWatched);
  assert.ok(run.log.includes('+bgm/bgm15.ogg loop'));
  assert.ok(run.log.includes('system/title_base2.png'));

  const again = await play({}, {config, revision: FOURTH, opening: true});
  await again.step(80);
  again.game.input.press('left');
  await again.step(1);
  // The title appears out of white.
  assert.deepEqual(again.drawn.at(-1), ['fill', 0xffffff, 255]);
  await again.step(2);
  assert.equal(again.screen(), 'title');
});

test('a sequence goes on below the crossfade that follows an ending', async () => {
  const config = new HimorogiConfig(null, FOURTH);
  config.recordCompletion(FOURTH, 1);
  const run = await play({'start.s': op.end()}, {config, revision: FOURTH});
  await run.until(() => run.screen() === 'startup');
  await run.step(1);
  // White for a second and the first picture in another one, of the three the crossfade takes.
  const frames = await run.until(() => whiteOf(run) === 0, 4);
  assert.ok(frames > 100 && frames < 120, `${frames}`);
  assert.ok(run.drawn.some(([name]) => name === 'captured'));
});

test('a script names how the volume is finished, but not while an ending is played again', async () => {
  const script = {'start.s': [...FIRST, ...[0x57, 4, 2, 0], ...op.end()]};
  const run = await play(script, {revision: FOURTH});
  await run.until(() => modeOf(run) === 'message');
  await run.click(500, 300);
  await run.click(500, 300);
  await run.until(() => run.screen() === 'title');
  assert.ok(run.log.includes('system/title_base3.png'));
  assert.ok(run.log.includes('system/title_logo3.png'));
  assert.ok(run.log.includes('+bgm/last.ogg loop'));
  const replay = await play({...script, 'again.s': script['start.s']}, {revision: FOURTH});
  replay.game.follow({kind: 'replay', script: 'again.s'});
  await replay.until(() => modeOf(replay) === 'message');
  await replay.click(500, 300);
  await replay.click(500, 300);
  await replay.until(() => replay.screen() === 'endings');
  assert.equal(replay.config.completion(FOURTH), 0);
});

test('every movie of the fourth volume has to be seen, and the opening changes', async () => {
  const script = {
    'start.s': [
      ...FIRST,
      ...op.movie(),
      ...[0xb2, 8, 0, 0, ...u32(1)],
      ...numbered(2, 'いい'),
      ...op.end(),
    ],
  };
  const forward = async (config) => {
    config.markRead(1);
    const run = await play(script, {config, revision: FOURTH});
    await run.until(() => modeOf(run) === 'message');
    await run.click(...summer.forward);
    await run.until(() => run.game.snapshot().message === 2);
    return run.log.filter((entry) => entry.startsWith('video/'));
  };
  const config = new HimorogiConfig(null, FOURTH);
  assert.deepEqual(await forward(config), ['video/op.mpg', 'video/gf.mpg']);
  config.setCleared(4);
  // The fast-forward ended at the new opening, after which the other movie plays again.
  assert.deepEqual(await forward(config), ['video/op2.mpg', 'video/gf.mpg']);
  assert.deepEqual(await forward(config), []);
  const disabled = new HimorogiConfig(null, FOURTH);
  disabled.skipMovies = true;
  assert.deepEqual(await forward(disabled), []);
  assert.deepEqual([disabled.hasSeenMovie(1), disabled.hasSeenMovie(2)], [true, true]);
});

test('credits scroll over backgrounds that change, and end with a picture', async () => {
  const run = await play({'start.s': [...op.credits(1), ...op.end()]}, {revision: FOURTH});
  await run.until(() => modeOf(run) === 'credits');
  await run.until(() => alphaOf(run, 'system/credit01_ge.png') !== undefined, 6);
  assert.equal(alphaOf(run, 'system/creditbase01.bmp'), 255);
  await run.until(() => alphaOf(run, 'system/creditbase02.bmp') === 255, 21);
  // Names stay in front of the white between the backgrounds.
  const names = run.drawn.findIndex(([name]) => name === 'system/credit01_ge.png');
  assert.ok(names > run.drawn.findIndex(([name, color]) => name === 'fill' && color === 0xffffff));
  await run.until(() => alphaOf(run, 'system/credit20_ge.png') === 255, 115);
  await run.until(run.ended, 14);
});

/** Opens a page of the fourth volume's extras (or settings when `index` is null). */
const openFourth = (index, config = new HimorogiConfig(null, FOURTH)) => {
  for (let flag = 1; flag <= 8; flag++) config.setCleared(flag);
  return openExtra(index, {
    scripts: {},
    config,
    revision: FOURTH,
    extras: index === null ? summer.configuration : summer.extras,
  });
};

test('the movies can be played from the extras', async () => {
  const run = await openFourth(3);
  assert.equal(run.screen(), 'movies');
  run.log.length = 0;
  await run.click(930, 300);
  await run.until(() => run.log.includes('video/gf.mpg'), 3);
  assert.ok(run.log.indexOf('-bgm/bgm14.ogg') < run.log.indexOf('video/gf.mpg'));
  // The music returns once the last picture of the movie is gone.
  const frames = await run.until(() => run.log.includes('+bgm/bgm14.ogg loop'), 2);
  assert.ok(frames > 50, `${frames}`);
  await run.step(130);
  await run.click(...at.closeExtra);
  await run.until(() => run.screen() === 'extras');
});

test('a track that the music room does not list is played there until another one is chosen', async () => {
  const config = new HimorogiConfig(null, FOURTH);
  config.recordCompletion(FOURTH, 2);
  config.markSequenceWatched();
  const run = await openFourth(1, config);
  assert.equal(run.screen(), 'music');
  run.log.length = 0;
  const [previous, toggle] = [530, 640];
  // It stops, and plays again.
  await run.click(toggle, 490);
  assert.ok(run.log.includes('-bgm/last.ogg'));
  await run.click(toggle, 490);
  assert.ok(run.log.includes('+bgm/last.ogg loop'));
  await run.click(previous, 490);
  assert.ok(run.log.includes('+bgm/bgm15.ogg loop'));
});

test('a page of volumes shows ten characters once two of them are known', async () => {
  for (const known of [false, true]) {
    const config = new HimorogiConfig(null, FOURTH);
    if (known) config.setFlag(0, 1);
    const run = await openFourth(null, config);
    await run.click(890, 271);
    await run.step(80);
    run.log.length = 0;
    // Everyone else is heard from the last picture.
    const others = known ? [790, 600] : [450, 500];
    await run.click(...others);
    assert.ok(run.log.includes('+voice/others.ogg'), `${known}`);
    await run.click(790, 500);
    assert.equal(run.log.includes('+voice/sample9.ogg'), known);
    // The volume of one of the two counts from then on.
    config.setCharacterVolume(9, 20);
    config.setCharacterVolume(10, 80);
    config.allVoicesVolume = 100;
    const speech = await play(
      {'start.s': [...op.voice('ner0001'), ...op.message('ああ')]},
      {revision: FOURTH, config},
    );
    const volumes = listen(speech);
    await speech.until(() => modeOf(speech) === 'message');
    assert.equal(volumes['voice/ner0001.ogg'], known ? 20 : 80);
  }
});

test('a chosen slot is heard, and its save appears behind black', async () => {
  const first = await play(STORY, {revision: FOURTH});
  await first.until(() => modeOf(first) === 'message');
  await first.step(20);
  await first.click(...at.quickSave);
  await first.until(() => first.saves.size > 0);
  const run = await play(STORY, {revision: FOURTH, saves: first.saves});
  await run.until(() => modeOf(run) === 'message');
  await run.click(...at.load);
  await run.step(60);
  const {playSound} = run.host;
  let sounding = true;
  run.host.playSound = (...sound) => ({...playSound(...sound), ended: () => !sounding});
  await run.click(...at.slot(0));
  await run.step(40);
  assert.ok(run.log.includes('+se/sys_check.ogg'));
  await run.click(...at.yes);
  assert.equal(run.screen(), 'load');
  assert.ok(!run.log.includes('+se/sys_ok.ogg'));
  sounding = false;
  await run.step(40);
  await run.click(...at.yes);
  // Black covers the page, then leaves the scene of the save.
  const black = () => run.drawn.findLast(([name]) => name === 'fill')[2];
  await run.until(() => black() === 255 && alphaOf(run, 'system/load_base.png') !== undefined);
  await run.until(() => alphaOf(run, 'system/load_base.png') === undefined);
  assert.ok(black() > 200);
  await run.until(() => run.screen() === null, 3);
  assert.equal(modeOf(run), 'message');
});

test('a stopped effect loops no more, and a save cannot search in a volume without searches', async () => {
  // Stopping a looping effect clears its loop flag before a subsequent save.
  const loopStop = await play(
    {
      'start.s': [...op.effect(1, 1, 'rain'), ...[0x29, 4, 1, 0], ...FIRST, ...op.end()],
    },
    {revision: FOURTH},
  );
  await loopStop.until(() => modeOf(loopStop) === 'message');
  await loopStop.click(...at.quickSave);
  await loopStop.until(() => loopStop.saves.size > 0);
  const saved = decodeSave(loopStop.saves.get('SAVEDATA00.DAT'), HIVER.save);
  assert.deepEqual(saved.state.effectLoops, [false, false]);

  // A corrupt mode 37 (search) in a volume without search falls back to script mode.
  const priBytes = encodeSave(
    saved.state,
    new Uint8ClampedArray(THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT * 4),
    PRINTEMPS.save,
  );
  priBytes[45494 + PRINTEMPS.save.at.mode] = 37;
  assert.equal(decodeSave(priBytes, PRINTEMPS.save).state.mode, 'script');
});

test('nothing goes on in a game that ended while it waited', async () => {
  const waits = ['loadImage', 'decodeImage', 'readScript', 'readFile', 'playMovie', 'readSave'];
  /** Ends the game during the wait that `begin` leads to, then lets it have what it asked for. */
  const endDuring = async (name, run, begin) => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    let asked = false;
    for (const wait of waits) {
      const answer = run.host[wait];
      run.host[wait] = async (...request) => {
        asked = true;
        await held;
        return answer(...request);
      };
    }
    run.host.prefetchImage = (path) => run.log.push(`prefetched ${path}`);
    await begin(run);
    await run.until(() => asked, 5);
    run.game.dispose();
    const {length} = run.layers;
    const state = run.game.snapshot();
    // The host may still answer, which it logs itself.
    const own = (entry) => /^(\+|capture|prefetched|save)/.test(entry);
    run.log.length = 0;
    release();
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(run.log.filter(own), [], name);
    assert.deepEqual([run.layers.length, run.screen()], [length, null], name);
    assert.equal(run.game.snapshot().script, state.script, name);
    // Only the work that never finished tells that the game was waiting.
    assert.equal(state.mode, 'loading', name);
  };
  const story = async (records, options = {}) => {
    const config = new HimorogiConfig(null, FOURTH);
    config.markRead(1);
    const scripts = {
      'start.s': [...FIRST, ...records, ...numbered(2, 'いい'), ...op.end()],
      'next.s': [...op.background('next.bmp'), ...op.scene(10), ...op.end()],
    };
    const run = await play(scripts, {revision: FOURTH, config, ...options});
    await run.until(() => modeOf(run) === 'message');
    return run;
  };
  const leave = async (run) => {
    await run.click(500, 300);
    run.game.input.press('left');
  };
  const forward = (run) => run.click(...summer.forward);
  const scene = [...op.background('bg.bmp'), ...op.scene(1000)];
  const target = FIRST.length;
  const choice = [...op.options(), ...op.option('はい', target), ...op.choice(2)];
  await endDuring('a scene', await story(scene), leave);
  await endDuring('a script', await story(op.load('next.s')), leave);
  await endDuring('a movie', await story(op.movie()), leave);
  await endDuring('credits', await story(op.credits(0)), leave);
  await endDuring('the title', await story(op.end()), leave);
  await endDuring('a passed choice', await story([...scene, ...choice]), forward);
  await endDuring('a page', await story([]), (run) => run.click(...at.load));
  const saved = await story([]);
  await saved.click(...at.quickSave);
  await saved.until(() => saved.saves.size > 0);
  await endDuring('a quick load', saved, (run) => run.click(...at.quickLoad));
  await endDuring('the movie of a page', await openFourth(3), (run) => run.click(930, 300));
});

test('a save that is stored as the game ends is remembered', async () => {
  const run = await play(STORY);
  await run.until(() => modeOf(run) === 'message');
  let store;
  run.config.rememberSave(15);
  run.host.writeSave = () => new Promise((resolve) => (store = resolve));
  await run.click(...at.quickSave);
  await run.until(() => Boolean(store), 3);
  run.game.dispose();
  run.log.length = 0;
  store();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(run.log, ['save']);
});

test('a text speed without a delay shows a character every frame, and on a page every other', async () => {
  for (const [style, speed, frames] of [
    [0, 90, 20],
    [1, 90, 40],
    [1, 100, 1],
  ]) {
    const config = new HimorogiConfig();
    config.textSpeed = speed;
    const script = [...op.window(style), ...op.showWindow(), ...numbered(1, 'あ'.repeat(20))];
    const run = await play({'start.s': [...script, ...op.end()]}, {config});
    await run.until(() => modeOf(run) === 'message');
    const shown = () => run.layers.map(({text}) => text).join('').length;
    let taken = 0;
    for (; shown() < 20; taken++) await run.step(1);
    assert.ok(Math.abs(taken - frames) <= 2, `${taken} frames for ${style} at ${speed}`);
  }
});

test('a message that fills its last column leaves the next one empty', async () => {
  const page = {x: 1200, top: 48};
  const after = (text) => {
    const layout = new MessageLayout(encodeCp932(text), '', page);
    layout.rest();
    return [layout.x, layout.y];
  };
  assert.deepEqual(after('あ'.repeat(22)), [1158, 48]);
  // A character that hangs below the column ends the message there.
  assert.deepEqual(after(`${'あ'.repeat(22)}。`), [1200, 48 + 23 * 24]);
  assert.deepEqual(after('あ'.repeat(21)), [1200, 48 + 21 * 24]);

  // The icon that waits for the player follows, and so does the next message.
  const run = await play({
    'start.s': [
      ...[...op.window(1), ...op.showWindow(), ...op.message('あ'.repeat(22))],
      ...[...op.message('い'), ...op.wait(60000)],
    ],
  });
  const icons = [];
  const {draw} = run.host.canvas;
  run.host.canvas.draw = (image, ...rest) => {
    if (image.path === 'system/click_wait.png') icons.push(rest.slice(0, 2));
    draw(image, ...rest);
  };
  await run.until(() => modeOf(run) === 'message');
  await run.click(500, 300);
  await run.step(1);
  const [x, y] = icons.at(-1);
  await run.click(500, 300);
  await run.until(() => modeOf(run) === 'message');
  await run.click(500, 300);
  const text = run.layers.findLast(({width, text}) => width === 1280 && text);
  assert.equal(text.last.x, text.first.x - 84);
  assert.deepEqual([x, y], [text.first.x - 42 - 3, text.first.y + 21]);
});

test('an effect starts at full volume after the one before it was lowered', async () => {
  const run = await play(
    {
      'start.s': [
        ...[...op.wait(100), ...op.effect(1, 1, 'bell'), ...level(0xbd, 30, 100), ...op.wait(500)],
        ...[...op.effect(1, 1, 'rain'), ...op.wait(60000)],
      ],
    },
    {revision: SECOND},
  );
  run.config.effectVolume = 80;
  const volumes = listen(run);
  await run.step(90);
  assert.deepEqual([volumes['se/bell.ogg'], volumes['se/rain.ogg']], [24, 80]);
});

test('the window does not skip lines without a number that were not seen', async () => {
  const line = (name) => [...op.voice(name), ...op.history('ここ'), ...[0x54, 4, 0, 2]];
  const script = {
    'start.s': [
      ...[...FIRST, ...op.window(2), ...line('eri0001'), ...line('eri0002')],
      ...[...numbered(2, 'いい'), ...op.end()],
    ],
  };
  for (const command of ['forward', 'skip'])
    for (const seen of [false, true]) {
      const config = new HimorogiConfig(null, FOURTH);
      config.markRead(1);
      if (seen) config.markRead(2);
      const run = await play(script, {revision: FOURTH, config});
      await run.until(() => modeOf(run) === 'message');
      await run.click(500, 300);
      await run.click(500, 300);
      await run.until(() => modeOf(run) === 'click');
      const {area} = FOURTH.layout.menu.buttons.find((button) => button.command === command);
      await run.click((area[0] + area[2]) >> 1, (area[1] + area[3]) >> 1);
      await run.step(20);
      assert.equal(run.game.snapshot().message === 1, !seen, command);
    }
});

test('a game starts although its quick save cannot be read', async () => {
  const saves = {get: () => Promise.reject(new Error('Storage is closed'))};
  const run = await play(STORY, {saves});
  await run.until(() => modeOf(run) === 'message');
  await run.click(...at.quickLoad);
  await run.step(2);
  assert.ok(run.log.includes('The save could not be loaded: Storage is closed'));
});

test('progress that could not be stored is stored later', async () => {
  const run = await play(STORY);
  await run.until(() => modeOf(run) === 'message');
  const {saveConfig} = run.host;
  run.host.saveConfig = () => Promise.reject(new Error('No space'));
  run.config.markRead(1);
  run.game.saveProgress();
  await run.step(1);
  assert.ok(run.log.includes('The settings and the progress could not be saved: No space'));
  run.host.saveConfig = saveConfig;
  run.log.length = 0;
  run.game.saveProgress();
  run.game.saveProgress();
  assert.deepEqual(run.log, ['save']);
});

test('a fast-forward through something examined leaves the music alone', async () => {
  const run = await play(
    {...EXAMINED, 'start.s': [...music('one', 1), ...EXAMINED['start.s']]},
    SEARCH,
  );
  for (const number of [1, 5, 6]) run.config.markRead(number);
  await run.until(() => modeOf(run) === 'message');
  await run.click(500, 300);
  await run.click(500, 300);
  await run.until(() => modeOf(run) === 'search');
  await run.click(300, 200);
  await run.until(() => run.game.snapshot().message === 6);
  run.log.length = 0;
  const {area} = FOURTH.layout.menu.buttons.find(({command}) => command === 'forward');
  await run.click((area[0] + area[2]) >> 1, (area[1] + area[3]) >> 1);
  await run.until(() => modeOf(run) === 'search');
  assert.ok(!run.log.some((entry) => entry.includes('bgm/')), run.log.join());
});

test('nothing interrupts a choice once an option was taken', async () => {
  const run = await play(QUESTIONS, {revision: SECOND});
  await run.until(() => modeOf(run) === 'message');
  await run.click(500, 300);
  await run.click(500, 300);
  await run.until(() => modeOf(run) === 'choice');
  await run.step(2);
  // Before, the buttons work.
  await run.click(...summer.backlog);
  assert.equal(run.screen(), 'backlog');
  await run.step(100);
  run.game.input.press('right');
  await run.until(() => run.screen() === null);
  await run.click(300, 220);
  await run.click(...summer.backlog);
  assert.equal(run.screen(), null);
  run.game.input.press('right');
  await run.step(1);
  run.game.input.scroll(1);
  await run.step(1);
  assert.equal(run.screen(), null);
  await run.until(() => modeOf(run) === 'message', 2);
  assert.equal(run.game.variables[1], 1);
});

test('a wait of a script takes two frames more than its time', async () => {
  const run = await play({'start.s': [...op.wait(990), ...op.set(3, 1), ...op.wait(60000)]});
  await run.until(() => modeOf(run) === 'wait');
  const frames = await run.until(() => run.game.variables[3] === 1);
  // 990 ms are 55 frames, and the next record runs a frame later.
  assert.equal(frames, 58);
});

test('a page of the gallery only shows its own pictures', async () => {
  const pictures = Array.from({length: 12}, (_, i) => [`picture${i}.bmp`]);
  const revision = {...REVISION, pictures};
  const config = allCleared();
  config.markPicture(100, 1); // Only the first picture of the second page was seen,
  config.bytes[351] = 0; // and not that of the first.
  const run = await openExtra(0, {revision, config});
  const thumbnails = () =>
    run.drawn.map(([name]) => name).filter((name) => /cg_thu/.test(name ?? ''));
  assert.deepEqual(thumbnails(), []);
  const {loadImage} = run.host;
  const waiting = [];
  run.host.loadImage = (path) =>
    new Promise((resolve) => waiting.push(() => resolve(loadImage(path))));
  const seen = new Set();
  await run.click(1145, 609);
  assert.ok(waiting.length > 0);
  for (let i = 0; i < 5; i++) {
    await run.step(1);
    for (const name of thumbnails()) seen.add(name);
  }
  assert.deepEqual([...seen], []);
  for (const finish of waiting) finish();
  await run.step(3);
  assert.ok(thumbnails().every((name) => name.includes('cg_thu_02')) && thumbnails().length);
});

test('a page of saves appears with its number once it has been read', async () => {
  const run = await play(STORY);
  await run.until(() => modeOf(run) === 'message');
  await run.click(...at.load);
  await run.until(() => run.screen() === 'load');
  await run.step(100);
  const numbers = [];
  const {draw} = run.host.canvas;
  run.host.canvas.draw = (image, ...rest) => {
    if (image.path === 'system/file.png') numbers.push(rest.join());
    draw(image, ...rest);
  };
  const shown = async () => {
    numbers.length = 0;
    await run.step(1);
    return numbers.join(' ');
  };
  const before = await shown();
  assert.ok(before);
  const waiting = [];
  run.host.readSave = () => new Promise((resolve) => waiting.push(() => resolve(null)));
  await run.click(955 + 25, 590);
  assert.equal(waiting.length, 10);
  assert.equal(await shown(), before);
  for (const finish of waiting) finish();
  await run.step(1);
  assert.notEqual(await shown(), before);
});

test('only the close button of the settings ends the voice of the message', async () => {
  for (const closes of [false, true]) {
    const run = await play(STORY);
    await run.until(() => modeOf(run) === 'message');
    const {playSound} = run.host;
    run.host.playSound = (...sound) => ({...playSound(...sound), ended: () => false});
    run.game.voice.say('suo001');
    await run.click(...at.configuration);
    await run.step(90);
    if (closes) await run.click(1070, 660);
    else {
      run.game.input.press('right');
      await run.step(2);
    }
    assert.equal(run.game.voice.playing, !closes);
    await run.until(() => run.screen() === null);
    assert.equal(run.game.voice.playing, !closes);
  }
});

test('Control repeats while it is held, without further events', async () => {
  const lines = Array.from({length: 40}, (_, i) => numbered(i + 1, 'ああ')).flat();
  const config = new HimorogiConfig();
  config.skipUnread = true;
  const run = await play(
    {'start.s': [...op.window(0), ...op.showWindow(), ...lines, ...op.wait(60000)]},
    {config},
  );
  await run.until(() => modeOf(run) === 'message');
  run.game.input.holdControl();
  await run.step(20);
  const first = run.game.snapshot().message;
  assert.ok(first <= 2, `${first} at once`);
  await run.step(100);
  const later = run.game.snapshot().message;
  assert.ok(later > first + 5, `${later} after ${first}`);
  // The event may come again, as on Windows.
  run.game.input.holdControl();
  run.game.input.releaseControl();
  await run.step(1);
  const last = run.game.snapshot().message;
  await run.step(60);
  assert.ok(run.game.snapshot().message <= last + 1);
});

test('an archive whose index would not fit into it is refused at once', async () => {
  const bytes = new Uint8Array([...ascii('IGA0'), ...new Array(12).fill(0), ...varint(1e9)]);
  let read = 0;
  const source = {
    size: 5e8,
    read: async (offset, length) => {
      read += length;
      const part = new Uint8Array(length);
      if (!offset) part.set(bytes);
      return part;
    },
  };
  await assert.rejects(IgaArchive.open(source), /Invalid IGA index/);
  assert.ok(read < 1e6, `${read} bytes read`);
});

test('the slot saved last is marked, but not the quick save', async () => {
  const config = new HimorogiConfig();
  config.rememberSave(15);
  assert.deepEqual([config.lastSave, config.savePage], [15, 1]);
  const run = await play(STORY, {config});
  await run.until(() => modeOf(run) === 'message');
  await run.click(...at.quickSave);
  assert.deepEqual([config.lastSave, config.savePage], [-1, 0]);
});

test('Control hurries an unseen scene once the player allows skipping it', async () => {
  const run = await play(
    {'start.s': [...FIRST, ...UNNUMBERED, ...numbered(2, 'いい'), ...op.end()]},
    {revision: SECOND},
  );
  run.config.markRead(1);
  await run.until(() => modeOf(run) === 'message');
  await run.click(500, 300);
  await run.click(500, 300);
  await run.until(() => modeOf(run) === 'wait');
  run.game.input.holdControl();
  await run.step(35);
  assert.equal(modeOf(run), 'wait');
  run.config.skipUnread = true;
  await run.step(3);
  assert.notEqual(modeOf(run), 'wait');
});
