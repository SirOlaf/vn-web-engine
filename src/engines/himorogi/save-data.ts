import {ByteView, byteDataView} from '../../core/binary.js';
import {BMP_HEADER_SIZE, encodeBmp32} from '../../formats/bmp.js';
import {decodeCp932, encodeCp932} from '../../text/cp932.js';
import {isOptionLine} from './runtime/backlog.js';

export const SLOTS_PER_PAGE = 10;
/** The slot of `savedataNN.dat` that holds the quick save. */
export const QUICK_SLOT = 0;
export const THUMBNAIL_WIDTH = 142,
  THUMBNAIL_HEIGHT = 80;

/** Name of a slot in the save storage. */
export function saveFileName(slot: number): string {
  return `SAVEDATA${`${slot}`.padStart(2, '0')}.DAT`;
}
/** Whether a file has the name of a slot. The original writes it in lower case. */
export function isSaveFileName(name: string): boolean {
  return /^savedata\d\d\.dat$/i.test(name);
}

/** A line of the backlog, in the bytes of the script. */
export interface BacklogLine {
  readonly text: Uint8Array;
  readonly name: Uint8Array;
  /** Voice file without its extension, or empty. */
  readonly voice: string;
}

/** Position, size and opacity of a sprite, in pixels and 0 to 255. */
export interface SpritePlacement {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly alpha: number;
}
/** A movement of opcodes 72 and 73. Its places are centres, `halfWidth` right of the left edge. */
export interface SavedMovement {
  readonly active: boolean;
  readonly prepared: boolean;
  readonly endless: boolean;
  readonly repeat: number;
  readonly angle: number;
  readonly halfWidth: number;
  readonly easing: number;
  readonly from: SpritePlacement;
  readonly to: SpritePlacement;
  readonly duration: number;
}

export interface SavedSprite {
  readonly name: string;
  /** Operands of opcode 13. */
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  /** Where it is drawn. A sprite that waits for its movement has no size. */
  readonly drawn: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly picture: {readonly width: number; readonly height: number};
  /** Its movement, where a save keeps it. */
  readonly movement: SavedMovement | null;
}

export interface SavedOption {
  readonly text: Uint8Array;
  readonly target: number;
}

/** Local time in the order of the file. */
export type SaveDate = readonly [
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
];

/** The scenario while the player chooses, which the window can return to. */
export interface ChoiceState {
  readonly script: string;
  readonly position: number;
  readonly background: string;
  /** A colour of opcode 16 is shown instead of a picture. The colour itself is not saved. */
  readonly solid: boolean;
  readonly sprites: readonly SavedSprite[];
  readonly face: string;
  readonly message: Uint8Array;
  readonly speaker: Uint8Array;
  readonly variables: Int32Array;
  readonly backlog: readonly BacklogLine[];
  readonly bgm: string;
  readonly effects: readonly [string, string];
  /** Chapter title shown for the slot, set by opcode B8. */
  readonly chapter: number;
  readonly choice: number;
  readonly options: readonly SavedOption[];
}

/** Everything a save restores: a snapshot of the scenario, not a point to replay it from. */
export interface SaveState extends ChoiceState {
  /** What the game waited for. Anything else resumes the script at its position. */
  readonly mode: 'message' | 'choice' | 'script';
  readonly windowStyle: number;
  readonly windowShown: boolean;
  /** How many of the latest backlog lines are on the page of vertical text. */
  readonly pageMessages: number;
  readonly bgmLoops: boolean;
  /** Percentages of the player's volumes, for the music and the second effect channel. */
  readonly levels: readonly [bgm: number, effect: number];
  /** The choices taken so far, the latest last. */
  readonly history: readonly ChoiceState[];
  readonly date: SaveDate;
}

/** The scenario when it was captured. It gets its date when it is written. */
export interface Snapshot {
  readonly state: Omit<SaveState, 'date'>;
  /** RGBA pixels from the top row, `THUMBNAIL_WIDTH` by `THUMBNAIL_HEIGHT`. */
  readonly thumbnail: Uint8ClampedArray;
}

const SPRITES = 10,
  VARIABLES = 256,
  OPTIONS = 4,
  OPTION = 128,
  MESSAGE = 256,
  BACKLOG = 256,
  MODE_MESSAGE = 3,
  MODE_CHOICE = 7;

/** Where a block keeps the state of a choice. */
interface ChoiceOffsets {
  readonly position: number;
  readonly background: number;
  readonly sprites: number;
  readonly face: number;
  readonly script: number;
  readonly message: number;
  readonly speaker: number;
  readonly variables: number;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  /** Arrays for all sprites: the area on screen, the part of the picture, and the opacity. */
  readonly drawn: number;
  readonly solid: number;
  readonly chapter: number;
  readonly bgm: number;
  readonly effects: number;
  readonly optionText: number;
  readonly optionTarget: number;
  readonly choice: number;
  readonly options: number;
}
/** Arrays of a value for every sprite. */
interface MovementOffsets {
  readonly active: number;
  readonly prepared: number;
  readonly halfWidth: number;
  readonly endless: number;
  readonly repeat: number;
  readonly angle: number;
  readonly from: number;
  readonly easing: number;
  readonly to: number;
  readonly duration: number;
  readonly current: number;
}

/**
 * The block that follows the thumbnail in the saves of a volume. Fields without a name here belong
 * to opcodes no script of the volume uses and stay zero, as the engine leaves them.
 */
export interface SaveLayout {
  readonly size: number;
  /** Bytes for the name of a file. */
  readonly name: number;
  /** Bytes for a place of opcode 13. */
  readonly place: 2 | 4;
  /** Arrays at `drawn`: the opacity is the ninth. */
  readonly drawnArrays: 8 | 9;
  readonly at: ChoiceOffsets & {
    readonly mode: number;
    readonly window: number;
    readonly count: number;
    readonly text: number;
    readonly names: number;
    readonly voices: number;
    readonly page: number;
    readonly choiceStage: number;
    readonly interface: number;
    readonly date: number;
  };
  readonly movement?: MovementOffsets;
  /** Percentages of both volumes, and whether the music loops. */
  readonly levels?: number;
  /** The choices taken: their number, and arrays with an element for each of them. */
  readonly history?: {readonly count: number; readonly length: number; readonly at: ChoiceOffsets};
}

/** 0x100176E0. */
export const PRINTEMPS_SAVE: SaveLayout = {
  size: 207152,
  name: 256,
  place: 2,
  drawnArrays: 8,
  at: {
    position: 0,
    mode: 4,
    background: 5,
    sprites: 0x105,
    face: 0xb05,
    script: 0xc05,
    message: 0xc85,
    speaker: 0xd85,
    variables: 0xe08,
    window: 0x1208,
    x: 0x120a,
    y: 0x121e,
    scale: 0x1232,
    drawn: 0x123c,
    count: 0x14d4,
    text: 0x14d8,
    names: 0x114d8,
    voices: 0x214d8,
    solid: 0x314de,
    chapter: 0x314df,
    bgm: 0x314e1,
    effects: 0x315e1,
    page: 0x32704,
    choiceStage: 0x32708,
    optionText: 0x3270a,
    optionTarget: 0x3290c,
    choice: 0x3291c,
    options: 0x3291d,
    interface: 0x3291e,
    date: 0x32924,
  },
};
/** 0x10016C60 of Été. */
export const ETE_SAVE: SaveLayout = {
  size: 486316,
  name: 128,
  place: 4,
  drawnArrays: 9,
  at: {
    position: 0,
    mode: 4,
    background: 5,
    sprites: 0x85,
    face: 0x585,
    script: 0x605,
    message: 0x685,
    speaker: 0x785,
    variables: 0x808,
    window: 0xc08,
    x: 0xc0c,
    y: 0xc34,
    scale: 0xc5c,
    drawn: 0xc68,
    count: 0x1164,
    text: 0x1168,
    names: 0x11168,
    voices: 0x21168,
    solid: 0x3116e,
    chapter: 0x3116f,
    bgm: 0x31171,
    effects: 0x311f1,
    page: 0x312f4,
    choiceStage: 0x312f8,
    optionText: 0x312fa,
    optionTarget: 0x314fc,
    choice: 0x3150c,
    options: 0x3150d,
    interface: 0x3150e,
    date: 0x76ba0,
  },
  movement: {
    active: 0xdd0,
    halfWidth: 0xe04,
    prepared: 0xe2c,
    endless: 0xe38,
    repeat: 0xe60,
    angle: 0xe88,
    from: 0xeb0,
    easing: 0xf78,
    to: 0xf84,
    duration: 0x104c,
    current: 0x1074,
  },
  levels: 0x31514,
  history: {
    count: 0x3151d,
    length: 64,
    at: {
      position: 0x31520,
      background: 0x31620,
      sprites: 0x33620,
      face: 0x47620,
      script: 0x49620,
      variables: 0x4b620,
      solid: 0x5b620,
      x: 0x5b660,
      y: 0x5c060,
      scale: 0x5ca60,
      optionText: 0x5cce0,
      optionTarget: 0x64ce0,
      choice: 0x650e0,
      options: 0x65120,
      drawn: 0x65160,
      bgm: 0x6ab60,
      effects: 0x6cb60,
      message: 0x70b60,
      speaker: 0x74b60,
      chapter: 0x76b60,
    },
  },
};

/**
 * The fields of a choice in a block. In a history, every field is an array for its `length`
 * choices, of which this is the one at `index`.
 */
class ChoiceBlock {
  readonly view: ByteView;
  private readonly data: DataView;
  constructor(
    private readonly bytes: Uint8Array,
    private readonly layout: SaveLayout,
    private readonly at: ChoiceOffsets,
    private readonly index = 0,
    private readonly length = 1,
  ) {
    this.view = new ByteView(bytes, {littleEndian: true});
    this.data = byteDataView(bytes);
  }

  /** Strings keep a final zero. */
  text(offset: number, value: Uint8Array | string, size: number): void {
    this.bytes.set(
      (typeof value === 'string' ? encodeCp932(value) : value).subarray(0, size - 1),
      offset,
    );
  }
  raw(offset: number, size: number): Uint8Array {
    return this.view.cString(offset, size).slice();
  }
  string(offset: number, size: number): string {
    return decodeCp932(this.view.cString(offset, size));
  }
  /** Four bytes for every sprite. */
  private sprite(offset: number, sprite: number): number {
    return offset + (this.index * SPRITES + sprite) * 4;
  }
  /** One of the arrays at `drawn`; the arrays of a history each hold all of its choices. */
  private drawn(array: number, sprite: number): number {
    return this.sprite(this.at.drawn + array * SPRITES * 4 * this.length, sprite);
  }

  write(state: ChoiceState): void {
    const {at, index, layout, bytes, data} = this;
    const {name: size, place} = layout;
    data.setUint32(at.position + index * 4, state.position, true);
    this.text(at.background + index * size, state.background, size);
    this.text(at.face + index * size, state.face, size);
    this.text(at.script + index * 128, state.script, 128);
    this.text(at.message + index * MESSAGE, state.message, MESSAGE);
    this.text(at.speaker + index * 128, state.speaker, 128);
    state.variables.forEach((value, i) =>
      data.setInt32(at.variables + (index * VARIABLES + i) * 4, value, true),
    );
    state.sprites.forEach(({name, x, y, scale, drawn, picture}, i) => {
      const slot = index * SPRITES + i;
      this.text(at.sprites + slot * size, name, size);
      const set = place === 2 ? data.setInt16.bind(data) : data.setInt32.bind(data);
      set(at.x + slot * place, x, true);
      set(at.y + slot * place, y, true);
      data.setInt8(at.scale + slot, scale);
      if (!name) return;
      const {width, height} = picture;
      [drawn.x, drawn.y, drawn.width, drawn.height, 0, 0, width, height, 255]
        .slice(0, layout.drawnArrays)
        .forEach((value, array) => data.setInt32(this.drawn(array, i), value, true));
    });
    bytes[at.solid + index] = state.solid ? 1 : 0;
    bytes[at.chapter + index] = state.chapter;
    this.text(at.bgm + index * size, state.bgm, size);
    state.effects.forEach((name, i) => this.text(at.effects + (index * 2 + i) * size, name, size));
    state.options.forEach((option, i) => {
      const slot = index * OPTIONS + i;
      this.text(at.optionText + slot * OPTION, option.text, OPTION);
      data.setUint32(at.optionTarget + slot * 4, option.target, true);
    });
    bytes[at.choice + index] = state.choice;
    bytes[at.options + index] = state.options.length;
  }

  read(backlog: readonly BacklogLine[]): ChoiceState {
    const {at, index, layout, view} = this;
    const {name: size, place} = layout;
    const effect = (i: number): string => this.string(at.effects + (index * 2 + i) * size, size);
    const options = Math.min(OPTIONS, view.u8(at.options + index));
    return {
      script: this.string(at.script + index * 128, 128),
      position: view.u32(at.position + index * 4),
      background: this.string(at.background + index * size, size),
      solid: view.u8(at.solid + index) !== 0,
      sprites: Array.from({length: SPRITES}, (_, i) => {
        const slot = index * SPRITES + i;
        const drawn = (array: number): number => view.i32(this.drawn(array, i));
        const get = (offset: number): number =>
          place === 2 ? view.i16(offset + slot * 2) : view.i32(offset + slot * 4);
        return {
          name: this.string(at.sprites + slot * size, size),
          x: get(at.x),
          y: get(at.y),
          scale: view.i8(at.scale + slot),
          drawn: {x: drawn(0), y: drawn(1), width: drawn(2), height: drawn(3)},
          picture: {width: drawn(6), height: drawn(7)},
          movement: null,
        };
      }),
      face: this.string(at.face + index * size, size),
      message: this.raw(at.message + index * MESSAGE, MESSAGE),
      speaker: this.raw(at.speaker + index * 128, 128),
      variables: Int32Array.from({length: VARIABLES}, (_, i) =>
        view.i32(at.variables + (index * VARIABLES + i) * 4),
      ),
      backlog,
      bgm: this.string(at.bgm + index * size, size),
      effects: [effect(0), effect(1)],
      chapter: view.u8(at.chapter + index),
      choice: view.u8(at.choice + index),
      options: Array.from({length: options}, (_, i) => {
        const slot = index * OPTIONS + i;
        return {
          text: this.raw(at.optionText + slot * OPTION, OPTION),
          target: view.u32(at.optionTarget + slot * 4),
        };
      }),
    };
  }
}

const PLACEMENT = ['x', 'y', 'width', 'height', 'alpha'] as const;

function writeMovement(
  block: Uint8Array,
  at: MovementOffsets,
  sprite: number,
  movement: SavedMovement,
): void {
  const data = byteDataView(block);
  const set = (offset: number, value: number): void =>
    data.setInt32(offset + sprite * 4, value, true);
  const {active, prepared, endless, repeat, angle, halfWidth, easing, from, to, duration} =
    movement;
  block[at.active + sprite] = active ? 1 : 0;
  block[at.prepared + sprite] = prepared ? 1 : 0;
  block[at.easing + sprite] = easing;
  set(at.halfWidth, halfWidth);
  set(at.endless, endless ? 1 : 0);
  set(at.repeat, repeat);
  set(at.angle, angle);
  set(at.duration, duration);
  PLACEMENT.forEach((key, i) => {
    set(at.from + i * 40, from[key]);
    set(at.to + i * 40, to[key]);
    if (active) set(at.current + i * 40, from[key] - (key === 'x' ? halfWidth : 0));
  });
}
function readMovement(view: ByteView, at: MovementOffsets, sprite: number): SavedMovement {
  const get = (offset: number): number => view.i32(offset + sprite * 4);
  const [from, to] = [at.from, at.to].map((offset) => ({
    x: get(offset),
    y: get(offset + 40),
    width: get(offset + 80),
    height: get(offset + 120),
    alpha: get(offset + 160),
  }));
  return {
    active: view.u8(at.active + sprite) !== 0,
    prepared: view.u8(at.prepared + sprite) !== 0,
    endless: get(at.endless) !== 0,
    repeat: get(at.repeat),
    angle: get(at.angle),
    halfWidth: get(at.halfWidth),
    easing: view.u8(at.easing + sprite),
    from: from!,
    to: to!,
    duration: get(at.duration),
  };
}

/** Writes a native save. `thumbnail` holds 142x80 pixels, top row first. */
export function encodeSave(
  state: SaveState,
  thumbnail: Uint8ClampedArray,
  layout: SaveLayout,
): Uint8Array {
  const bitmap = encodeBmp32(THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, thumbnail);
  const bytes = new Uint8Array(bitmap.length + layout.size);
  bytes.set(bitmap);
  const block = bytes.subarray(bitmap.length);
  const view = byteDataView(block);
  const {at, movement, levels, history} = layout;
  const current = new ChoiceBlock(block, layout, at);
  current.write(state);
  block[at.mode] = {message: MODE_MESSAGE, choice: MODE_CHOICE, script: 2}[state.mode];
  block[at.window] = state.windowStyle;
  view.setUint32(at.count, state.backlog.length, true);
  state.backlog.forEach((line, i) => {
    current.text(at.text + i * MESSAGE, line.text, MESSAGE);
    current.text(at.names + i * MESSAGE, line.name, MESSAGE);
    current.text(at.voices + i * MESSAGE, line.voice, MESSAGE);
  });
  view.setUint32(at.page, state.pageMessages, true);
  if (state.mode === 'choice') block.set([2, 1], at.choiceStage);
  const shown = state.windowShown ? 1 : 0;
  // The window, its copy for the next scene, two flags nothing reads, and one that is always set.
  block.set([shown, 0, shown, 0, 1], at.interface);
  state.date.forEach((value, i) => view.setUint16(at.date + i * 2, value, true));
  if (movement)
    state.sprites.forEach((sprite, i) => {
      if (sprite.movement) writeMovement(block, movement, i, sprite.movement);
    });
  if (levels !== undefined) {
    state.levels.forEach((level, i) => view.setUint32(levels + i * 4, level, true));
    block[levels + 8] = state.bgmLoops ? 1 : 0;
  }
  if (history) {
    const taken = state.history.slice(-history.length);
    block[history.count] = taken.length;
    taken.forEach((choice, i) =>
      new ChoiceBlock(block, layout, history.at, i, history.length).write(choice),
    );
  }
  return bytes;
}

/** The thumbnail of a save and its block, or null when the file is not a save of this volume. */
function split(
  bytes: Uint8Array,
  layout: SaveLayout,
): {thumbnail: Uint8Array; block: Uint8Array} | null {
  if (bytes.length <= BMP_HEADER_SIZE || bytes[0] !== 0x42 || bytes[1] !== 0x4d) return null;
  const start = new ByteView(bytes, {littleEndian: true}).u32(2);
  if (start < BMP_HEADER_SIZE || bytes.length !== start + layout.size) return null;
  return {thumbnail: bytes.subarray(0, start), block: bytes.subarray(start)};
}

/** Whether a file is a save of the volume with this layout. */
export function isSave(bytes: Uint8Array, layout: SaveLayout): boolean {
  return split(bytes, layout) !== null;
}

/**
 * The backlog at each of the last `count` choices. A save does not hold it, but the line of a
 * taken option marks where the choice was. Nothing is left of those the backlog has dropped.
 */
function backlogsBefore(lines: readonly BacklogLine[], count: number): (readonly BacklogLine[])[] {
  const places = lines.flatMap((line, i) => (isOptionLine(line) ? [i] : []));
  return Array.from({length: count}, (_, i) =>
    lines.slice(0, places[places.length - count + i] ?? 0),
  );
}

/** Reads a native save, or returns null when it is not one of this volume. */
export function decodeSave(
  bytes: Uint8Array,
  layout: SaveLayout,
): {thumbnail: Uint8Array; state: SaveState} | null {
  const parts = split(bytes, layout);
  if (!parts) return null;
  const {thumbnail, block} = parts;
  const {at, movement, levels, history} = layout;
  const current = new ChoiceBlock(block, layout, at);
  const {view} = current;
  const count = Math.min(BACKLOG, view.u32(at.count));
  const mode = view.u8(at.mode);
  const date = (i: number): number => view.u16(at.date + i * 2);
  const backlog = Array.from({length: count}, (_, i) => ({
    text: current.raw(at.text + i * MESSAGE, MESSAGE),
    name: current.raw(at.names + i * MESSAGE, MESSAGE),
    voice: current.string(at.voices + i * MESSAGE, MESSAGE),
  }));
  const state = current.read(backlog);
  const taken = history ? Math.min(history.length, view.u8(history.count)) : 0;
  return {
    thumbnail,
    state: {
      ...state,
      sprites: state.sprites.map((sprite, i) => ({
        ...sprite,
        movement: movement ? readMovement(view, movement, i) : null,
      })),
      mode: mode === MODE_MESSAGE ? 'message' : mode === MODE_CHOICE ? 'choice' : 'script',
      windowStyle: view.u8(at.window),
      windowShown: view.u8(at.interface) !== 0,
      pageMessages: Math.min(count, view.u32(at.page)),
      bgmLoops: levels === undefined || view.u8(levels + 8) !== 0,
      levels: levels === undefined ? [100, 100] : [view.u32(levels), view.u32(levels + 4)],
      history: backlogsBefore(backlog, taken).map((lines, i) =>
        new ChoiceBlock(block, layout, history!.at, i, history!.length).read(lines),
      ),
      date: [date(0), date(1), date(2), date(3), date(4), date(5)],
    },
  };
}
