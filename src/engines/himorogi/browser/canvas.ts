import type {CanvasGlyphRasterizer} from '../../../text/browser-gdi-glyphs.js';
import type {HimorogiCanvas, HimorogiImage, HimorogiTextLayer} from '../runtime/host.js';
import type {PlacedGlyph} from '../runtime/text-layout.js';

function context2d(canvas: HTMLCanvasElement, alpha: boolean): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', {alpha});
  if (!context) throw new Error('A 2D canvas is required');
  return context;
}

/** A picture backed by something a canvas can draw. */
export class BrowserPicture implements HimorogiImage {
  readonly width: number;
  readonly height: number;
  /** Nothing is on it, so drawing it changes nothing. */
  blank = false;

  constructor(readonly source: ImageBitmap | HTMLCanvasElement) {
    this.width = source.width;
    this.height = source.height;
  }
}

/**
 * The native device draws quads with vertex alpha and source-over blending of straight
 * colours, which a 2D canvas reproduces on its opaque frame.
 */
export class BrowserCanvas implements HimorogiCanvas {
  private readonly context: CanvasRenderingContext2D;
  private readonly captured: HTMLCanvasElement;
  private readonly capturedContext: CanvasRenderingContext2D;

  constructor(readonly element: HTMLCanvasElement) {
    this.context = context2d(element, false);
    this.context.imageSmoothingEnabled = true;
    this.context.imageSmoothingQuality = 'low';
    this.captured = element.ownerDocument.createElement('canvas');
    this.captured.width = element.width;
    this.captured.height = element.height;
    this.capturedContext = context2d(this.captured, false);
  }

  fill(color: number, alpha = 255): void {
    const {context, element} = this;
    context.globalAlpha = alpha / 255;
    context.fillStyle = `rgb(${(color >> 16) & 0xff} ${(color >> 8) & 0xff} ${color & 0xff})`;
    context.fillRect(0, 0, element.width, element.height);
  }

  draw(
    image: HimorogiImage,
    x: number,
    y: number,
    width: number,
    height: number,
    sourceX: number,
    sourceY: number,
    sourceWidth: number,
    sourceHeight: number,
    alpha = 255,
  ): void {
    if (alpha <= 0 || !width || !height || !(image instanceof BrowserPicture) || image.blank)
      return;
    this.context.globalAlpha = Math.min(255, alpha) / 255;
    this.context.drawImage(
      image.source,
      sourceX,
      sourceY,
      sourceWidth,
      sourceHeight,
      x,
      y,
      width,
      height,
    );
  }

  /** Replaces the frame with a movie picture, in its own proportions on black. */
  showMovie(movie: HTMLCanvasElement): void {
    const {width, height} = this.element;
    const scale = Math.min(width / movie.width, height / movie.height);
    const w = movie.width * scale,
      h = movie.height * scale;
    this.fill(0);
    this.context.drawImage(movie, (width - w) / 2, (height - h) / 2, w, h);
  }

  capture(): void {
    this.capturedContext.drawImage(this.element, 0, 0);
  }
  thumbnail(width: number, height: number): Uint8ClampedArray {
    const small = this.element.ownerDocument.createElement('canvas');
    small.width = width;
    small.height = height;
    const context = context2d(small, false);
    context.imageSmoothingQuality = 'high';
    context.drawImage(this.element, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
  }
  drawCaptured(alpha: number): void {
    this.context.globalAlpha = alpha / 255;
    this.context.drawImage(this.captured, 0, 0);
  }
}

/**
 * Ascent of the fonts for a size of 1. The engine places the baseline of a turned glyph, which is
 * its upper edge, this far below its position.
 */
const ASCENT = 220 / 256;
/** Code of the full-width space. */
const SPACE = 0x8140;

/** A text layer: glyph cells overwrite what is below them, as in 0x10002310 of D3D9Font. */
export class BrowserTextLayer extends BrowserPicture implements HimorogiTextLayer {
  private readonly context: CanvasRenderingContext2D;

  constructor(
    document: Document,
    private readonly rasterizer: CanvasGlyphRasterizer,
    width: number,
    height: number,
  ) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    super(canvas);
    this.context = context2d(canvas, true);
    this.blank = true;
  }

  clear(): void {
    if (this.blank) return;
    this.context.clearRect(0, 0, this.width, this.height);
    this.blank = true;
  }

  add(glyph: PlacedGlyph, color: number): void {
    const {code, size, vertical} = glyph;
    if (code === SPACE) return;
    const cell = this.rasterizer.rasterize(code, size, 0, false, false, vertical);
    const image = this.context.createImageData(cell.width, cell.height);
    const {data} = image;
    for (let i = 0, o = 0; i < cell.levels.length; i++, o += 4) {
      data[o] = (color >> 16) & 0xff;
      data[o + 1] = (color >> 8) & 0xff;
      data[o + 2] = color & 0xff;
      // 65 grey levels become opacities 0, 3, 7, ... 255 (0x1000FC40).
      data[o + 3] = Math.max(0, cell.levels[i]! * 4 - 1);
    }
    const drop = vertical ? Math.round(ASCENT * size) : 0;
    this.context.putImageData(image, glyph.x, glyph.y + drop);
    this.blank = false;
  }
}
