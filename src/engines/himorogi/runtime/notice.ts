import type {HimorogiCanvas, HimorogiImage} from './host.js';

const GROW = 300;
const WIDTH = 222,
  HEIGHT = 46;
/** Lower edge of a bubble, at its button. */
const BOTTOM = 701;

/** Where a bubble is: the middle on the screen, and its upper edge in `q_save_menu.png`. */
export interface NoticePlace {
  readonly x: number;
  readonly sourceY: number;
}
export const QUICK_SAVED: NoticePlace = {x: 931, sourceY: 0},
  QUICK_LOADING: NoticePlace = {x: 971, sourceY: 380};

/** A bubble that grows out of a button of the message window, stays, and shrinks (0x1001FCA0). */
export class Notice {
  private started: number | null = null;
  /** Its size and opacity, from 0 to 1. */
  private size = 0;

  constructor(
    private readonly place: NoticePlace,
    private readonly stay: number,
  ) {}

  show(now: number): void {
    this.started = now;
    this.size = 0;
  }
  get shown(): boolean {
    return this.started !== null;
  }

  update(now: number): void {
    if (this.started === null) return;
    const elapsed = now - this.started;
    const left = 2 * GROW + this.stay - elapsed;
    if (left <= 0) this.started = null;
    this.size = Math.max(0, Math.min(1, elapsed / GROW, left / GROW));
  }

  draw(canvas: HimorogiCanvas, parts: HimorogiImage): void {
    if (!this.shown) return;
    const {place, size} = this;
    const width = Math.trunc(WIDTH * size),
      height = Math.trunc(HEIGHT * size);
    canvas.draw(
      parts,
      place.x - Math.trunc((WIDTH / 2) * size),
      BOTTOM - height,
      width,
      height,
      0,
      place.sourceY,
      WIDTH,
      height,
      Math.trunc(255 * size),
    );
  }
}
