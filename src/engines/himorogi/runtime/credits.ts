import type {HimorogiHost, HimorogiImage} from './host.js';
import type {HimorogiInput} from './input.js';

const PAGES = 16,
  PAGES_PER_BACKGROUND = 5,
  BACKGROUNDS = 3;
const WHITE = 0xffffff;

/** Opacities change linearly from the first to the second value. */
interface Stage {
  readonly duration: number;
  readonly background: number;
  readonly page: number;
  readonly pageAlpha: readonly [number, number];
  readonly whiteAlpha: readonly [number, number];
}

/** The sequence of 0x10013D00: pages fade over a background, which changes behind white. */
function timeline(): Stage[] {
  const stages: Stage[] = [];
  for (let page = 0; page < PAGES; page++) {
    const background = Math.min(BACKGROUNDS - 1, Math.floor(page / PAGES_PER_BACKGROUND));
    const last = page === PAGES - 1;
    const add = (
      duration: number,
      pageAlpha: readonly [number, number],
      whiteAlpha: readonly [number, number] = [0, 0],
    ): void => void stages.push({duration, background, page, pageAlpha, whiteAlpha});
    if (page === background * PAGES_PER_BACKGROUND) add(2500, [0, 0], [255, 0]);
    add(1200, [0, 255]);
    if (last) {
      add(10000, [255, 255]);
      add(5000, [255, 255], [0, 255]);
      break;
    }
    add(6000, [255, 255]);
    add(1200, [255, 0]);
    if (page + 1 === (background + 1) * PAGES_PER_BACKGROUND && background < BACKGROUNDS - 1)
      add(2000, [0, 0], [0, 255]);
  }
  return stages;
}

const number = (value: number): string => `${value}`.padStart(2, '0');

/** The credits of mode 39 (0x10013BA0). */
export class CreditsScreen {
  private readonly stages = timeline();
  private stage = 0;
  private started: number | null = null;
  private progress = 0;

  private constructor(
    private readonly host: HimorogiHost,
    private readonly backgrounds: readonly (HimorogiImage | null)[],
    private readonly pages: readonly (HimorogiImage | null)[],
  ) {}

  static async load(host: HimorogiHost): Promise<CreditsScreen> {
    const load = (count: number, path: (index: number) => string) =>
      Promise.all(
        Array.from({length: count}, async (_, i) => {
          const name = path(i + 1);
          const image = await host.loadImage(name);
          if (!image) host.diagnostic(`Missing picture ${name}`);
          return image;
        }),
      );
    const [backgrounds, pages] = await Promise.all([
      load(BACKGROUNDS, (i) => `system/creditbase${number(i)}.bmp`),
      load(PAGES, (i) => `system/credit${number(i)}.png`),
    ]);
    return new CreditsScreen(host, backgrounds, pages);
  }

  /** Returns true once the credits are over or skipped. */
  update(input: HimorogiInput, now: number, skippable: boolean, skipEffects: boolean): boolean {
    if (skippable && (input.left || input.right || input.control || skipEffects)) {
      input.clear();
      return true;
    }
    this.started ??= now;
    const elapsed = now - this.started;
    const {duration} = this.stages[this.stage]!;
    this.progress = Math.min(1, elapsed / duration);
    if (elapsed < duration) return false;
    if (this.stage === this.stages.length - 1) return true;
    this.stage++;
    this.started = now;
    this.progress = 0;
    return false;
  }

  draw(): void {
    const {canvas} = this.host;
    const {background, page, pageAlpha, whiteAlpha} = this.stages[this.stage]!;
    const mix = ([from, to]: readonly [number, number]): number =>
      Math.trunc(from + (to - from) * this.progress);
    const draw = (image: HimorogiImage | null | undefined, alpha: number): void => {
      if (image) canvas.draw(image, 0, 0, 1280, 720, 0, 0, 1280, 720, alpha);
    };
    draw(this.backgrounds[background], 255);
    draw(this.pages[page], mix(pageAlpha));
    const white = mix(whiteAlpha);
    if (white > 0) canvas.fill(WHITE, white);
  }
}
