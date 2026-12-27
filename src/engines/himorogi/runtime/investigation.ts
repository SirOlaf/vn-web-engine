import {SEARCH_REGIONS} from '../save-data.js';
import {
  requirePicture,
  type HimorogiCanvas,
  type HimorogiHost,
  type HimorogiImage,
} from './host.js';
import type {HimorogiInput} from './input.js';

const WIDTH = 1280;
/** Rows of the frame that can be examined. The buttons of the message window are below them. */
const TOP = 16,
  BOTTOM = 700;
/** The pointer's picture, which has another one to its right for something to examine. */
const POINTER_WIDTH = 70,
  POINTER_HEIGHT = 56;
/** From the upper left corner of the picture to the place it points at. */
const POINTER_X = 10,
  POINTER_Y = 50;

/** A scene the player examines with the pointer (0x1002FDE0 of Hiver). */
export class Investigation {
  /** What is under the pointer: a number from 1, or 0. */
  private region = 0;

  private constructor(
    /** Tells its mask from others. */
    readonly number: number,
    /** A region for every pixel of the frame. */
    private readonly mask: Uint8Array,
    private readonly pointer: HimorogiImage,
  ) {}

  static async load(host: HimorogiHost, number: number): Promise<Investigation> {
    const path = `system/search${`${number}`.padStart(2, '0')}mask.msk`;
    const [pointer, regions] = await Promise.all([
      requirePicture(host, 'system/search_p.png'),
      host.readFile(path),
    ]);
    if (!regions) throw new Error(`The mask ${path} is missing.`);
    return new Investigation(number, regions, pointer);
  }

  /** Whether the pointer is where the scene can be examined, and has another picture. */
  static covers({x, y}: HimorogiInput): boolean {
    return x >= 0 && x < WIDTH && y >= TOP && y <= BOTTOM;
  }

  /** Returns what the player examines, from 0, or null. */
  update(input: HimorogiInput): number | null {
    const covered = Investigation.covers(input);
    this.region = covered ? (this.mask[WIDTH * input.y + input.x] ?? 0) : 0;
    if (!covered || !input.left) return null;
    input.clear();
    return this.region && this.region <= SEARCH_REGIONS ? this.region - 1 : null;
  }

  draw(canvas: HimorogiCanvas, input: HimorogiInput): void {
    if (!Investigation.covers(input)) return;
    const x = input.x - POINTER_X,
      y = input.y - POINTER_Y;
    const sourceX = this.region ? POINTER_WIDTH : 0;
    const width = POINTER_WIDTH,
      height = POINTER_HEIGHT;
    canvas.draw(this.pointer, x, y, width, height, sourceX, 0, width, height);
  }
}
