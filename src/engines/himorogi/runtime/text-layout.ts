import {ByteView} from '../../../core/binary.js';
import {decodeCp932Code} from '../../../text/cp932.js';

/** One character placed on a text layer. */
export interface PlacedGlyph {
  /** Double-byte CP932 code. */
  readonly code: number;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly vertical: boolean;
  /** It begins a message, or follows a line break of the script. */
  readonly starts?: true;
}

/** Columns or rows of a message (0x10023CE0, 0x100248E0). */
export const LINE_PITCH = 42;
const LINE_BYTES = 42;
export const RUBY_SIZE = 12;
const RUBY_MARK = 0x3c,
  RUBY_END = 0x3e,
  LINE_BREAK = 0x8190;

/** Characters that may follow a full line instead of starting the next, in every volume (0x10023B90). */
const HANGING = '、。！）」』☆♪？ぁぃぅぇぉゃゅょっァィゥェォャュョッ';

/** Places a message character by character, with line breaks and ruby. */
export class MessageLayout {
  x: number;
  y: number;
  private index = 0;
  private lineBytes = 0;
  private marks = 0;
  private rubyX = 0;
  private rubyY = 0;
  /** The next character starts a message or a line of its own. */
  private starts = true;
  private readonly vertical: boolean;
  /** Where every column of vertical text starts. */
  private readonly top: number;
  private readonly view: ByteView;

  constructor(
    private readonly bytes: Uint8Array,
    /** More characters that may follow a full line. */
    private readonly extraHanging = '',
    /** The first column on a page of vertical text. Without it, the text is horizontal. */
    page?: {readonly x: number; readonly top: number},
  ) {
    this.vertical = page !== undefined;
    this.x = page?.x ?? 0;
    this.y = this.top = page?.top ?? 0;
    this.view = new ByteView(bytes);
  }

  get size(): number {
    return this.vertical ? 24 : 26;
  }
  get done(): boolean {
    return this.index >= this.bytes.length;
  }

  /** Places the next character, including the ruby or line break that belongs to it. */
  next(): PlacedGlyph[] {
    const placed: PlacedGlyph[] = [];
    if (this.done) return placed;
    if (this.bytes[this.index] === RUBY_MARK) {
      if (this.marks === 0) {
        this.rubyX = this.x;
        this.rubyY = this.y;
      }
      this.marks++;
      this.index++;
    }
    if (this.marks <= 1) {
      this.place(placed);
      if (this.code() === LINE_BREAK) {
        this.index += 2;
        this.newLine();
        this.starts = true;
        return placed;
      }
    } else {
      this.ruby(placed);
      this.marks = 0;
    }
    if (this.lineBytes > LINE_BYTES) {
      const hanging = this.hangs(String.fromCharCode(decodeCp932Code(this.code())));
      if (hanging) this.place(placed);
      // A message that ends with a hanging character stays in its column of a page.
      if (this.vertical && hanging && this.done) this.lineBytes = 0;
      else this.newLine();
    }
    return placed;
  }

  /** Places everything that is left. */
  rest(): PlacedGlyph[] {
    const placed: PlacedGlyph[] = [];
    while (!this.done) placed.push(...this.next());
    return placed;
  }

  private hangs(character: string): boolean {
    return HANGING.includes(character) || this.extraHanging.includes(character);
  }
  /** Messages store every character in two bytes. */
  private code(): number {
    return this.index + 1 < this.bytes.length ? this.view.u16(this.index) : 0;
  }
  private place(placed: PlacedGlyph[]): void {
    const {x, y, size, vertical} = this;
    if (this.done) return;
    placed.push({code: this.code(), x, y, size, vertical, ...(this.starts && {starts: true})});
    this.starts = false;
    if (vertical) this.y += size;
    else this.x += size;
    this.index += 2;
    this.lineBytes += 2;
  }
  private newLine(): void {
    if (this.vertical) {
      this.x -= LINE_PITCH;
      this.y = this.top;
    } else {
      this.x = 0;
      this.y += LINE_PITCH;
    }
    this.lineBytes = 0;
  }
  /** 0x1001F8C0: ruby is centred on the base text it follows. */
  private ruby(placed: PlacedGlyph[]): void {
    let end = this.bytes.indexOf(RUBY_END, this.index);
    if (end < 0) end = this.bytes.length;
    const length = end - this.index;
    const {vertical} = this;
    const start = vertical ? this.rubyY - 12 : this.rubyX;
    const stop = vertical ? this.y : this.x;
    let along = start + ((stop - start) >> 1) - 6 * Math.trunc(length / 2) + (vertical ? 14 : 0);
    const x = this.rubyX + 24,
      y = this.rubyY - 12;
    for (let i = 0; i + 1 < length; i += 2) {
      const code = this.view.u16(this.index + i);
      placed.push(
        vertical
          ? {code, x, y: along, size: RUBY_SIZE, vertical}
          : {code, x: along, y, size: RUBY_SIZE, vertical},
      );
      along += RUBY_SIZE;
    }
    this.index = end + 1;
  }
}

/** Where the engine starts an option so that it is centred at `middle`. */
export function optionStart(text: Uint8Array, middle: number): number {
  return middle - (text.length % 4 ? 12 : 0) - 24 * Math.trunc(text.length / 4);
}

/** A single line of full-width text, such as a name or a choice. */
export function layoutLine(bytes: Uint8Array, x: number, y: number): PlacedGlyph[] {
  const placed: PlacedGlyph[] = [];
  const view = new ByteView(bytes);
  for (let i = 0; i + 1 < bytes.length; i += 2, x += 26)
    placed.push({code: view.u16(i), x, y, size: 26, vertical: false});
  return placed;
}
