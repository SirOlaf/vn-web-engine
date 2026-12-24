import assert from 'node:assert/strict';
import test from 'node:test';
import {BlobSource} from '../dist/core/source.js';
import {ByteView} from '../dist/core/binary.js';
import {HimorogiConfig, CONFIG_SIZE} from '../dist/engines/himorogi/config.js';
import {himorogiSelectedPath} from '../dist/engines/himorogi/installation-markers.js';
import {HimorogiGame} from '../dist/engines/himorogi/runtime/game.js';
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
  set: (index, value) => [0x04, 8, ...u16(index), ...u32(value)],
  ifEqual: (index, value, target) => [6, 16, 0, 0, ...u32(index), ...u32(value), ...u32(target)],
  number: (value) => [0x0c, 8, 0, 0, ...u32(value)],
  wait: (ms) => [0x0e, 8, 0, 0, ...u32(ms)],
  background: (name) => [0x0f, 4, 1, name.length, ...ascii(name)],
  windowFade: (show, ms) => [0x4d, 8, 0, show, ...u32(ms)],
  window: (style) => [0xb6, 4, style, 0],
  movie: () => [0xb2, 8, 0, 0, ...u32(0)],
  credits: (version) => [0xb3, 4, 0, version],
  cleared: (flag) => [0x21, 4, flag, 0],
  scene: (ms) => [0x14, 8, 0, 0, ...u32(ms)],
  choice: (id) => [0x1b, 4, id, 0],
  options: () => [0x1c, 4, 0, 0],
  history: (text) => [0x3f, 4, 0, jis(text).length, ...jis(text)],
  voice: (name) => [0x27, 8, 0, 0, 0, 0, 0, name.length, ...ascii(name)],
  effect: (channel, loop, name) => [0x28, 8, channel, loop, 0, 0, 0, name.length, ...ascii(name)],
  option: (text, target) => [0x1d, 8, ...u16(jis(text).length), ...u32(target), ...jis(text)],
};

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
  const plain = new MessageLayout(encodeCp932('あ'.repeat(30)), false).rest();
  assert.deepEqual(
    lines(plain).map((line) => line.length - 1),
    [22, 8],
  );
  assert.equal(plain[22].y, 42);
  const hanging = new MessageLayout(encodeCp932(`${'あ'.repeat(22)}。い`), false).rest();
  assert.deepEqual(lines(hanging), [`|${'あ'.repeat(22)}。`, '|い']);
  const forced = new MessageLayout(encodeCp932('あ＄い'), false).rest();
  assert.deepEqual(lines(forced), ['|あ', '|い']);
});

test('ruby is centred over its base text and does not advance the line', () => {
  const placed = new MessageLayout(encodeCp932('<漢字<かんじ>だ'), false).rest();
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

test('vertical pages write columns from right to left', () => {
  const placed = new MessageLayout(encodeCp932('あ'.repeat(23)), true, 1200, 0).rest();
  assert.deepEqual([placed[1].x, placed[1].y], [1200, 24]);
  assert.deepEqual([placed[22].x, placed[22].y], [1158, 0]);
});

test('sprite tweens ease position and fade linearly', () => {
  const start = new ByteView(
    new Uint8Array([
      0x72,
      20,
      0,
      0,
      ...u16(100),
      ...u16(0),
      ...u16(100),
      ...u16(100),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(90),
    ]),
    {littleEndian: true},
  );
  const end = new ByteView(
    new Uint8Array([
      0x73,
      20,
      0,
      1,
      ...u16(300),
      ...u16(0),
      ...u16(100),
      ...u16(100),
      ...u32(200),
      ...u32(1000),
    ]),
    {littleEndian: true},
  );
  const tween = new SpriteTween();
  tween.setStart(start, 40, 60);
  tween.setEnd(end, 40, 60);
  tween.start(0);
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

const REVISION = {
  id: 'test',
  title: 'Test',
  voices: ['suo'],
  gauge: [32, 255],
  movies: {1: 'video/op.mpg'},
  pictures: [['bg.bmp']],
  credits: {pages: 16, pagesPerBackground: 5, backgrounds: 3, music: 'eds'},
};

/** Runs scripts in a host without output. `step` advances native frames. */
async function play(scripts, {movie = true, config = new HimorogiConfig()} = {}) {
  const log = [],
    drawn = [],
    layers = [];
  let ended = false;
  const layer = (width, height) => {
    const made = {
      width,
      height,
      text: '',
      clear: () => (made.text = ''),
      add: (glyph) => (made.text += character(glyph)),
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
    },
    loadImage: async (path) => (log.push(path), {path, width: 1280, height: 720}),
    prefetchImage() {},
    readScript: async (name) => (scripts[name] ? new Uint8Array(scripts[name]) : null),
    createTextLayer: layer,
    playSound: (path, loop) => (
      log.push(`+${path}${loop ? ' loop' : ''}`),
      {setVolume() {}, ended: () => true, stop: () => log.push(`-${path}`)}
    ),
    playMovie: async (path) => (log.push(path), movie),
    saveConfig: () => log.push('save'),
    unavailable: (command) => log.push(command),
    diagnostic: (message) => log.push(message),
    ended: () => (ended = true),
    random: () => 0,
  };
  const game = new HimorogiGame(host, REVISION, config);
  await game.start();
  let now = 0;
  const step = async (frames = 1) => {
    for (let i = 0; i < frames; i++) {
      drawn.length = 0;
      game.frame((now += 1000 / 55));
      game.draw();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return {game, config, log, drawn, layers, step, ended: () => ended};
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
    ...op.end(),
  ];
  const run = await play({'start.s': script});
  await run.step(6);
  assert.equal(run.game.snapshot().mode, 'choice');
  // The second option's area.
  run.game.input.move(300, 300);
  await run.step(2);
  run.game.input.press('left');
  await run.step(80);
  assert.ok(run.ended());
  assert.deepEqual([run.game.variables[1], run.game.variables[2]], [0, 20]);
  assert.ok(run.config.isChosen(2, 1));
  assert.ok(!run.config.isChosen(2, 0));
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
  const run = await play({'start.s': [0x5e, 4, 0, 0]});
  await assert.rejects(run.step(1), /Opcode 5e at start\.s:0/);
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

test('a fast-forward resumes the second effect channel with its own loop flag', async () => {
  for (const loop of [0, 1]) {
    const config = new HimorogiConfig();
    config.markRead(1);
    const run = await play(
      {
        'start.s': [
          ...op.number(1),
          ...op.message('あ'),
          ...op.effect(1, loop, 'bell'),
          ...op.number(2),
          ...op.message('い'),
        ],
      },
      {config},
    );
    await run.step(3);
    run.game.input.move(880, 708);
    run.game.input.press('left');
    await run.step(6);
    assert.equal(run.game.snapshot().message, 2);
    assert.deepEqual(
      run.log.filter((entry) => entry.includes('bell')),
      [loop ? '+se/bell.ogg loop' : '+se/bell.ogg'],
    );
  }
});
