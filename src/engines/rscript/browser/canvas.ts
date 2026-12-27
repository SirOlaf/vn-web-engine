import type {RScriptRect, RScriptSurface} from '../graphics/pixels.js';
import type {RScriptPresenter} from '../runtime/display.js';

/** Presents native frames on a 2D canvas the size of the game screen. */
export class CanvasPresenter implements RScriptPresenter {
  private readonly context: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private shifted = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d', {alpha: false});
    if (!context) throw new Error('A 2D canvas is required');
    this.context = context;
    this.image = context.createImageData(canvas.width, canvas.height);
  }

  present(frame: RScriptSurface, rect: RScriptRect, offsetX: number, offsetY: number): void {
    const {width, height} = this.image;
    const shifted = offsetX !== 0 || offsetY !== 0;
    // A shake presents the whole frame; the first unshifted frame after it does too.
    const area =
      shifted || this.shifted
        ? {
            left: 0,
            top: 0,
            right: Math.min(width, frame.width),
            bottom: Math.min(height, frame.height),
          }
        : rect;
    const out = this.image.data,
      source = frame.data;
    for (let y = area.top; y < area.bottom; y++) {
      let i = y * frame.width + area.left,
        o = (y * width + area.left) * 4;
      for (let x = area.left; x < area.right; x++, i++, o += 4) {
        const pixel = source[i]!;
        out[o] = (pixel >>> 16) & 0xff;
        out[o + 1] = (pixel >>> 8) & 0xff;
        out[o + 2] = pixel & 0xff;
        out[o + 3] = 255;
      }
    }
    if (shifted) {
      this.context.fillStyle = '#000';
      this.context.fillRect(0, 0, width, height);
      this.context.putImageData(this.image, offsetX, offsetY);
    } else
      this.context.putImageData(
        this.image,
        0,
        0,
        area.left,
        area.top,
        area.right - area.left,
        area.bottom - area.top,
      );
    this.shifted = shifted;
  }

  fill(colorref: number): void {
    const r = colorref & 0xff,
      g = (colorref >>> 8) & 0xff,
      b = (colorref >>> 16) & 0xff;
    this.context.fillStyle = `rgb(${r} ${g} ${b})`;
    this.context.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.shifted = true;
  }
}
