import type {CanvasGlyphRasterizer} from '../../../text/browser-gdi-glyphs.js';
import type {HimorogiCanvas, HimorogiImage, HimorogiTextLayer} from '../runtime/host.js';
import type {PlacedGlyph} from '../runtime/text-layout.js';
import {SPACE, verticalDrop, type DrawnText, type LayerGlyph} from './text-slots.js';

function context2d(canvas: HTMLCanvasElement, alpha: boolean): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', {alpha});
  if (!context) throw new Error('A 2D canvas is required');
  return context;
}

let pictures = 0;

/** A picture backed by something a canvas can draw. */
export class BrowserPicture implements HimorogiImage {
  readonly id = ++pictures;
  readonly width: number;
  readonly height: number;
  /** Nothing is on it, so drawing it changes nothing. */
  blank = false;

  /** The opacity of every pixel, once something asked for it. */
  private opacities: Uint8Array | null = null;

  constructor(readonly source: ImageBitmap | HTMLCanvasElement) {
    this.width = source.width;
    this.height = source.height;
  }

  /** How opaque the picture is at a place, from 0 to 1. */
  opacity(x: number, y: number, document: Document): number {
    const {width, height} = this;
    if (!this.opacities) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = context2d(canvas, true);
      context.drawImage(this.source, 0, 0);
      const {data} = context.getImageData(0, 0, width, height);
      this.opacities = new Uint8Array(width * height);
      for (let i = 0; i < this.opacities.length; i++) this.opacities[i] = data[4 * i + 3]!;
    }
    return (this.opacities[width * Math.floor(y) + Math.floor(x)] ?? 0) / 255;
  }
}

/** A text layer of a frame, or something that was drawn over one. */
interface Drawn {
  /** Without it, a colour or the captured frame covers everything. */
  readonly picture: BrowserPicture | null;
  /** The upper left corner of the frame's part, and of the picture's. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly sourceX: number;
  readonly sourceY: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  /** 0 to 255. */
  readonly alpha: number;
  /** Text it has as well, in the same place, and does not cover. */
  readonly shows?: ReadonlySet<string>;
}

/**
 * The native device draws quads with vertex alpha and source-over blending of straight
 * colours, which a 2D canvas reproduces on its opaque frame.
 */
export class BrowserCanvas implements HimorogiCanvas {
  private readonly context: CanvasRenderingContext2D;
  private readonly captured: HTMLCanvasElement;
  private readonly capturedContext: CanvasRenderingContext2D;
  /** Keeps track of the text that a frame shows. */
  recordsText = false;
  /** Something else shows the text. */
  hidesText = false;
  private drawn: Drawn[] = [];
  private capturedText: ReadonlySet<string> = new Set();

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
    this.cover(alpha);
  }
  /** Something without a picture was drawn over the whole frame. */
  private cover(alpha: number, shows?: ReadonlySet<string>): void {
    if (alpha >= 255 && !shows?.size) this.forgetText();
    else if (alpha > 0 && this.drawn.length) {
      const {width, height} = this.element;
      this.drawn.push({
        ...{picture: null, x: 0, y: 0, width, height, alpha},
        ...{sourceX: 0, sourceY: 0, sourceWidth: width, sourceHeight: height, shows},
      });
    }
  }
  /** Something else than the frame is shown. */
  forgetText(): void {
    this.drawn = [];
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
    const writes = image instanceof BrowserTextLayer;
    if (this.recordsText && (writes || this.coversText(x, y, width, height)))
      this.drawn.push({
        ...{picture: image, x, y, width, height, alpha: Math.min(255, alpha)},
        ...{sourceX, sourceY, sourceWidth, sourceHeight},
      });
    if (writes && this.hidesText) return;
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

  private coversText(x: number, y: number, width: number, height: number): boolean {
    return this.drawn.filter(isText).some(({picture: {bounds}, x: left, y: top}) => {
      return (
        x < left + bounds.right &&
        y < top + bounds.bottom &&
        x + width > left + bounds.left &&
        y + height > top + bounds.top
      );
    });
  }
  /** Changes whenever the text of the frame does, or what covers it. */
  get textKey(): string {
    return this.drawn
      .map(({picture, x, y, width, height, sourceX, sourceY, alpha}) => {
        const id =
          picture instanceof BrowserTextLayer
            ? `${picture.id}.${picture.changes}`
            : (picture?.id ?? '');
        return `${id}:${x},${y},${width},${height},${sourceX},${sourceY},${alpha}`;
      })
      .join(';');
  }
  /** The text of the frame, in drawing order. */
  *texts(): Generator<DrawnText> {
    const {drawn} = this;
    const {ownerDocument} = this.element;
    for (const [i, layer] of drawn.entries()) {
      if (!isText(layer)) continue;
      const {picture, x, y, alpha} = layer;
      const {id, family, button, glyphs} = picture;
      const state = textState(layer);
      const covers = drawn.slice(i + 1).filter((over) => !isText(over) && !over.shows?.has(state));
      const opacity = (px: number, py: number): number =>
        covers.reduce((visible, over) => {
          const u = (px - over.x) / over.width,
            v = (py - over.y) / over.height;
          if (u < 0 || v < 0 || u >= 1 || v >= 1) return visible;
          const opaque =
            over.picture?.opacity(
              over.sourceX + u * over.sourceWidth,
              over.sourceY + v * over.sourceHeight,
              ownerDocument,
            ) ?? 1;
          return visible * (1 - (opaque * over.alpha) / 255);
        }, alpha / 255);
      yield {id, family, button, glyphs, x, y, opacity};
    }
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
    this.capturedText = new Set(this.drawn.filter(isText).map(textState));
  }
  thumbnail(width: number, height: number): Uint8ClampedArray {
    const small = this.element.ownerDocument.createElement('canvas');
    small.width = width;
    small.height = height;
    const context = context2d(small, false);
    context.imageSmoothingQuality = 'high';
    context.drawImage(this.element, 0, 0, width, height);
    // A save has the picture of the whole frame, whoever shows its text.
    if (this.hidesText)
      for (const {picture, x, y, sourceWidth, sourceHeight, alpha} of this.drawn.filter(isText)) {
        const scaleX = width / this.element.width,
          scaleY = height / this.element.height;
        const area = [x * scaleX, y * scaleY, sourceWidth * scaleX, sourceHeight * scaleY] as const;
        context.globalAlpha = alpha / 255;
        context.drawImage(picture.source, 0, 0, sourceWidth, sourceHeight, ...area);
      }
    return context.getImageData(0, 0, width, height).data;
  }
  drawCaptured(alpha: number): void {
    this.context.globalAlpha = alpha / 255;
    this.context.drawImage(this.captured, 0, 0);
    this.cover(alpha, this.capturedText);
  }
}

interface DrawnLayer extends Drawn {
  readonly picture: BrowserTextLayer;
}
const isText = (drawn: Drawn): drawn is DrawnLayer => drawn.picture instanceof BrowserTextLayer;
/** A text layer with what is written on it, and where. */
const textState = ({picture, x, y}: DrawnLayer): string =>
  `${picture.id}.${picture.changes}:${x},${y}`;

const NOTHING = {left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity};

/** A text layer: glyph cells overwrite what is below them, as in 0x10002310 of D3D9Font. */
export class BrowserTextLayer extends BrowserPicture implements HimorogiTextLayer {
  private readonly context: CanvasRenderingContext2D;
  readonly glyphs: LayerGlyph[] = [];
  /** Counts what was written and removed. */
  changes = 0;
  /** What the glyphs cover. */
  bounds = NOTHING;

  constructor(
    document: Document,
    private readonly rasterizer: CanvasGlyphRasterizer,
    width: number,
    height: number,
    /** It lies on something the player clicks. */
    readonly button = false,
  ) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    super(canvas);
    this.context = context2d(canvas, true);
    this.blank = true;
  }

  /** CSS font families that match the glyphs. */
  get family(): string {
    return this.rasterizer.families(0);
  }

  clear(): void {
    if (!this.glyphs.length) return;
    this.context.clearRect(0, 0, this.width, this.height);
    this.blank = true;
    this.glyphs.length = 0;
    this.bounds = NOTHING;
    this.changes++;
  }

  add(glyph: PlacedGlyph, color: number): void {
    const {code, x, y, size, vertical} = glyph;
    // The engine places the baseline of a turned glyph, its upper edge, an ascent below its position.
    const top = y + (vertical ? verticalDrop(size) : 0);
    const {bounds} = this;
    this.glyphs.push({...glyph, color});
    this.bounds = {
      left: Math.min(bounds.left, x),
      top: Math.min(bounds.top, top),
      right: Math.max(bounds.right, x + size),
      bottom: Math.max(bounds.bottom, top + size),
    };
    this.changes++;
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
    this.context.putImageData(image, x, top);
    this.blank = false;
  }
}
