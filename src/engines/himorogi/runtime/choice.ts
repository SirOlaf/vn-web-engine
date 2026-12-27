import type {HimorogiImage} from './host.js';
import {blit, blitWhole, hoveredArea, type Rect, type ScreenContext} from './screens/screen.js';
import {layoutLine, optionStart} from './text-layout.js';
import {radians} from './tween.js';

/** Areas of the options: left, top, right, bottom (0x10022940). */
export const AREAS = [
  [132, 186, 1039, 260],
  [229, 264, 1136, 338],
  [325, 342, 1232, 416],
  [36, 108, 943, 182],
] as const;
const WIDTH = 907,
  HEIGHT = 74;
const PETALS = 48,
  PETAL_FRAME_MS = 33;
/** Colour of an option the player has taken before. */
const TAKEN = 0xff0080;

export interface ChoicePictures {
  readonly select: HimorogiImage;
  readonly flower: HimorogiImage;
}

interface Petal {
  kind: number;
  x: number;
  y: number;
  size: number;
  angle: number;
}

/** Up to four options over the scene, with petals around the one under the pointer. */
export class ChoiceScreen {
  private hovered = -1;
  private selected: {started: number; blinks: number} | null = null;
  private petals: Petal[] = [];
  private petalsMoved = 0;
  private readonly texts;
  private readonly areas: readonly Rect[];

  constructor(
    private readonly context: ScreenContext,
    private readonly pictures: ChoicePictures,
    options: readonly {readonly text: Uint8Array}[],
    private readonly taken: readonly boolean[],
    /** The options are shown. A save shows them at once (0x10029A70), a script a frame later. */
    public ready: boolean,
  ) {
    this.areas = AREAS.slice(0, options.length);
    this.texts = options.map(({text}, i) => {
      const layer = context.host.createTextLayer(908, 26, {button: true});
      for (const glyph of layoutLine(text, optionStart(text, 454), 0))
        layer.add(glyph, taken[i] ? TAKEN : 0);
      return layer;
    });
  }

  /** The player can still choose. */
  get asks(): boolean {
    return this.ready && !this.selected;
  }

  /** Returns the option once its selection has been shown, which the player can cut short. */
  update(now: number): number | null {
    const {host, input, config, play} = this.context;
    if (!this.ready) {
      this.ready = true;
      return null;
    }
    if (this.selected) {
      if (now - this.selected.started > 100) {
        this.selected.started = now;
        this.selected.blinks++;
      }
      return this.selected.blinks > 8 || input.control || config.skipEffects ? this.hovered : null;
    }
    const before = this.hovered;
    this.hovered = hoveredArea(input, this.areas);
    if (this.hovered !== before) {
      this.petals = Array.from({length: PETALS}, () => {
        const size = Math.floor(host.random() * 32);
        return {...this.petal(), size, angle: Math.trunc((90 * size) / 32)};
      });
      this.petalsMoved = now;
      if (this.hovered >= 0) play('sys_102');
    }
    if (input.left) {
      input.clear();
      if (this.hovered >= 0) {
        play('sys_title');
        this.selected = {started: now, blinks: 0};
        return null;
      }
    }
    if (this.hovered >= 0 && now - this.petalsMoved > PETAL_FRAME_MS) {
      this.petalsMoved = now;
      this.petals = this.petals.map((petal) => {
        const angle = petal.angle + 4 - Math.trunc(petal.kind / 2);
        return angle >= 180 ? this.petal() : {...petal, angle, size: Math.min(32, petal.size + 1)};
      });
    }
    return null;
  }

  private petal(): Petal {
    const {host} = this.context;
    const kind = Math.floor(host.random() * 8);
    const inset = [21, 20, 19, 18, 11, 10, 8, 6][kind]!;
    const span = [846, 848, 850, 852, 856, 858, 870, 872][kind]!;
    const top = 9 - kind;
    const rise = [23, 25, 29, 31, 34, 35, 36, 38][kind]!;
    return {
      kind,
      x: Math.floor(host.random() * span) + inset,
      y: Math.floor(host.random() * rise) + top,
      size: 0,
      angle: 0,
    };
  }

  draw(): void {
    if (!this.ready) return;
    const {context} = this;
    const {select, flower} = this.pictures;
    this.areas.forEach(([x, y], i) => {
      blit(context, select, [x, y], WIDTH, HEIGHT, 0, 0);
      if (this.taken[i] && i !== this.hovered)
        blit(context, select, [x - 12, y - 7], 72, 64, 20, 150);
    });
    const area = this.areas[this.hovered];
    if (area) {
      const [x, y] = area;
      for (const petal of this.petals) {
        const half = Math.trunc(petal.size / 2);
        context.host.canvas.draw(
          flower,
          petal.x + x - half + 16,
          petal.y + y - half + 16,
          petal.size,
          petal.size,
          33 * petal.kind,
          0,
          32,
          32,
          Math.trunc(Math.sin(radians(petal.angle)) * 255),
        );
      }
      blit(context, select, [x, y], WIDTH, HEIGHT, 0, HEIGHT);
      if (this.taken[this.hovered]) blit(context, select, [x - 12, y - 7], 72, 64, 92, 150);
    }
    this.areas.forEach(([x, y], i) => blitWhole(context, this.texts[i]!, x, y + 23));
  }
}
