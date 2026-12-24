import {ByteView, byteDataView} from '../../core/binary.js';
import {decodeCp932, encodeCp932} from '../../text/cp932.js';

/** Slots of `savedataNN.dat`; slot 0 is the quick save. */
export const SAVE_SLOTS = 100;
export const SLOTS_PER_PAGE = 10;
export const QUICK_SLOT = 0;
export const THUMBNAIL_WIDTH = 142,
  THUMBNAIL_HEIGHT = 80;

/** Name of a slot in the save storage. */
export function saveFileName(slot: number): string {
  return `SAVEDATA${`${slot}`.padStart(2, '0')}.DAT`;
}

/** A line of the backlog, in the bytes of the script. */
export interface BacklogLine {
  readonly text: Uint8Array;
  readonly name: Uint8Array;
  /** Voice file without its extension, or empty. */
  readonly voice: string;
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
}

export interface SavedOption {
  readonly text: Uint8Array;
  readonly target: number;
}

export interface SaveDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

/** Everything a save restores: a snapshot of the scenario, not a point to replay it from. */
export interface SaveState {
  readonly script: string;
  readonly position: number;
  /** What the game waited for. Anything else resumes the script at its position. */
  readonly mode: 'message' | 'choice' | 'script';
  readonly background: string;
  /** A colour of opcode 16 is shown instead of a picture. The colour itself is not saved. */
  readonly solid: boolean;
  readonly sprites: readonly SavedSprite[];
  readonly face: string;
  readonly message: Uint8Array;
  readonly speaker: Uint8Array;
  readonly variables: Int32Array;
  readonly windowStyle: number;
  readonly windowShown: boolean;
  readonly backlog: readonly BacklogLine[];
  /** How many of the latest backlog lines are on the page of vertical text. */
  readonly pageMessages: number;
  readonly bgm: string;
  readonly effects: readonly [string, string];
  /** Chapter title shown for the slot, set by opcode B8. */
  readonly chapter: number;
  readonly choice: number;
  readonly options: readonly SavedOption[];
  readonly date: SaveDate;
}

/**
 * Block that follows the thumbnail in Printemps (0x100176E0). Fields without a name here belong
 * to opcodes no script of the volume uses and stay zero, as the engine leaves them.
 */
const BLOCK = 207152,
  AT = {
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
    name: 0x114d8,
    voice: 0x214d8,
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
  } as const;
const NAME = 256,
  OPTION = 128,
  BACKLOG = 256,
  MODE_MESSAGE = 3,
  MODE_CHOICE = 7;
const BMP_HEADER = 54;

/** Top-down RGBA pixels as the 32-bit bottom-up bitmap the engine writes. */
function writeThumbnail(bytes: Uint8Array, rgba: Uint8ClampedArray): void {
  const view = byteDataView(bytes);
  view.setUint16(0, 0x4d42, true);
  view.setUint32(2, BMP_HEADER + rgba.length, true);
  view.setUint32(10, BMP_HEADER, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, THUMBNAIL_WIDTH, true);
  view.setInt32(22, THUMBNAIL_HEIGHT, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 32, true);
  const stride = THUMBNAIL_WIDTH * 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const row = THUMBNAIL_HEIGHT - 1 - Math.floor(i / stride);
    const o = BMP_HEADER + row * stride + (i % stride);
    bytes[o] = rgba[i + 2]!;
    bytes[o + 1] = rgba[i + 1]!;
    bytes[o + 2] = rgba[i]!;
    bytes[o + 3] = 255;
  }
}

/** Writes a native save. `thumbnail` holds 142x80 pixels, top row first. */
export function encodeSave(state: SaveState, thumbnail: Uint8ClampedArray): Uint8Array {
  const start = BMP_HEADER + THUMBNAIL_WIDTH * THUMBNAIL_HEIGHT * 4;
  const bytes = new Uint8Array(start + BLOCK);
  writeThumbnail(bytes, thumbnail);
  const block = bytes.subarray(start);
  const view = byteDataView(block);
  /** Strings keep a final zero. */
  const text = (offset: number, value: Uint8Array | string, size = NAME): void =>
    block.set(
      (typeof value === 'string' ? encodeCp932(value) : value).subarray(0, size - 1),
      offset,
    );

  view.setUint32(AT.position, state.position, true);
  block[AT.mode] = {message: MODE_MESSAGE, choice: MODE_CHOICE, script: 2}[state.mode];
  text(AT.background, state.background);
  text(AT.face, state.face);
  text(AT.script, state.script, 128);
  text(AT.message, state.message);
  text(AT.speaker, state.speaker, 128);
  state.variables.forEach((value, i) => view.setInt32(AT.variables + i * 4, value, true));
  block[AT.window] = state.windowStyle;
  state.sprites.forEach(({name, x, y, scale, drawn, picture}, i) => {
    text(AT.sprites + i * NAME, name);
    view.setInt16(AT.x + i * 2, x, true);
    view.setInt16(AT.y + i * 2, y, true);
    view.setInt8(AT.scale + i, scale);
    if (!name) return;
    // Eight arrays: the area on screen, then the part of the picture it shows.
    const {width, height} = picture;
    [drawn.x, drawn.y, drawn.width, drawn.height, 0, 0, width, height].forEach((value, j) =>
      view.setInt32(AT.drawn + j * 40 + i * 4, value, true),
    );
  });
  view.setUint32(AT.count, state.backlog.length, true);
  state.backlog.forEach((line, i) => {
    text(AT.text + i * NAME, line.text);
    text(AT.name + i * NAME, line.name);
    text(AT.voice + i * NAME, line.voice);
  });
  block[AT.solid] = state.solid ? 1 : 0;
  block[AT.chapter] = state.chapter;
  text(AT.bgm, state.bgm);
  state.effects.forEach((name, i) => text(AT.effects + i * NAME, name));
  view.setUint32(AT.page, state.pageMessages, true);
  if (state.mode === 'choice') block.set([2, 1], AT.choiceStage);
  state.options.forEach((option, i) => {
    text(AT.optionText + i * OPTION, option.text, OPTION);
    view.setUint32(AT.optionTarget + i * 4, option.target, true);
  });
  block[AT.choice] = state.choice;
  block[AT.options] = state.options.length;
  const shown = state.windowShown ? 1 : 0;
  // The window, its copy for the next scene, two flags nothing reads, and one that is always set.
  block.set([shown, 0, shown, 0, 1], AT.interface);
  const {year, month, day, hour, minute, second} = state.date;
  [year, month, day, hour, minute, second].forEach((value, i) =>
    view.setUint16(AT.date + i * 2, value, true),
  );
  return bytes;
}

/** The thumbnail of a save and its block, or null when the file is not a save of this volume. */
function split(bytes: Uint8Array): {thumbnail: Uint8Array; block: Uint8Array} | null {
  if (bytes.length <= BMP_HEADER || bytes[0] !== 0x42 || bytes[1] !== 0x4d) return null;
  const start = new ByteView(bytes, {littleEndian: true}).u32(2);
  if (start < BMP_HEADER || bytes.length !== start + BLOCK) return null;
  return {thumbnail: bytes.subarray(0, start), block: bytes.subarray(start)};
}

/** Whether a file is a save of this volume. */
export function isSave(bytes: Uint8Array): boolean {
  return split(bytes) !== null;
}

/** Reads a native save, or returns null when it is not one of this volume. */
export function decodeSave(bytes: Uint8Array): {thumbnail: Uint8Array; state: SaveState} | null {
  const parts = split(bytes);
  if (!parts) return null;
  const {thumbnail, block} = parts;
  const view = new ByteView(block, {littleEndian: true});
  const raw = (offset: number, size = NAME): Uint8Array => view.cString(offset, size).slice();
  const text = (offset: number, size = NAME): string => decodeCp932(view.cString(offset, size));
  const count = Math.min(BACKLOG, view.u32(AT.count));
  const mode = view.u8(AT.mode);
  const date = (i: number): number => view.u16(AT.date + i * 2);
  return {
    thumbnail,
    state: {
      script: text(AT.script, 128),
      position: view.u32(AT.position),
      mode: mode === MODE_MESSAGE ? 'message' : mode === MODE_CHOICE ? 'choice' : 'script',
      background: text(AT.background),
      solid: view.u8(AT.solid) !== 0,
      sprites: Array.from({length: 10}, (_, i) => {
        const drawn = (field: number): number => view.i32(AT.drawn + field * 40 + i * 4);
        return {
          name: text(AT.sprites + i * NAME),
          x: view.i16(AT.x + i * 2),
          y: view.i16(AT.y + i * 2),
          scale: view.i8(AT.scale + i),
          drawn: {x: drawn(0), y: drawn(1), width: drawn(2), height: drawn(3)},
          picture: {width: drawn(6), height: drawn(7)},
        };
      }),
      face: text(AT.face),
      message: raw(AT.message),
      speaker: raw(AT.speaker, 128),
      variables: Int32Array.from({length: 256}, (_, i) => view.i32(AT.variables + i * 4)),
      windowStyle: view.u8(AT.window),
      windowShown: view.u8(AT.interface) !== 0,
      backlog: Array.from({length: count}, (_, i) => ({
        text: raw(AT.text + i * NAME),
        name: raw(AT.name + i * NAME),
        voice: text(AT.voice + i * NAME),
      })),
      pageMessages: Math.min(count, view.u32(AT.page)),
      bgm: text(AT.bgm),
      effects: [text(AT.effects), text(AT.effects + NAME)],
      chapter: view.u8(AT.chapter),
      choice: view.u8(AT.choice),
      options: Array.from({length: Math.min(4, view.u8(AT.options))}, (_, i) => ({
        text: raw(AT.optionText + i * OPTION, OPTION),
        target: view.u32(AT.optionTarget + i * 4),
      })),
      date: {
        year: date(0),
        month: date(1),
        day: date(2),
        hour: date(3),
        minute: date(4),
        second: date(5),
      },
    },
  };
}
