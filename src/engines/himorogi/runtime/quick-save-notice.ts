import type {HimorogiCanvas, HimorogiImage} from './host.js';

const GROW = 300,
  STAY = 1200;
const WIDTH = 222,
  HEIGHT = 46;

/** The bubble that grows out of the button after a quick save (0x1001FCA0). */
export class QuickSaveNotice {
  private started: number | null = null;

  show(now: number): void {
    this.started = now;
  }
  get shown(): boolean {
    return this.started !== null;
  }

  draw(canvas: HimorogiCanvas, parts: HimorogiImage, now: number): void {
    if (this.started === null) return;
    const elapsed = now - this.started;
    const size =
      elapsed < GROW
        ? elapsed / GROW
        : elapsed < GROW + STAY
          ? 1
          : 1 - (elapsed - GROW - STAY) / GROW;
    if (size <= 0 && elapsed > GROW) {
      this.started = null;
      return;
    }
    const width = Math.trunc(WIDTH * size),
      height = Math.trunc(HEIGHT * size);
    canvas.draw(
      parts,
      931 - Math.trunc((WIDTH / 2) * size),
      701 - height,
      width,
      height,
      0,
      0,
      WIDTH,
      height,
      Math.trunc(255 * size),
    );
  }
}
