import type {HimorogiCredits} from '../revision.js';
import {loadPicture, type HimorogiHost, type HimorogiImage} from './host.js';
import type {HimorogiInput} from './input.js';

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
function timeline(credits: HimorogiCredits): Stage[] {
  const {pages, pagesPerBackground, appear, fade, hold, change, lastHold} = credits;
  const backgrounds = credits.backgrounds.length;
  const stages: Stage[] = [];
  for (let page = 0; page < pages; page++) {
    const background = Math.min(backgrounds - 1, Math.floor(page / pagesPerBackground));
    const last = page === pages - 1;
    const add = (
      duration: number,
      pageAlpha: readonly [number, number],
      whiteAlpha: readonly [number, number] = [0, 0],
    ): void => void stages.push({duration, background, page, pageAlpha, whiteAlpha});
    if (page === background * pagesPerBackground) add(appear, [0, 0], [255, 0]);
    add(fade, [0, 255]);
    if (last) {
      add(lastHold, [255, 255]);
      add(5000, [255, 255], [0, 255]);
      break;
    }
    add(hold, [255, 255]);
    add(fade, [255, 0]);
    if (page + 1 === (background + 1) * pagesPerBackground && background < backgrounds - 1)
      add(change, [0, 0], [0, 255]);
  }
  return stages;
}

const number = (value: number): string => `${value}`.padStart(2, '0');

/** The credits of modes 39 and 41 (0x10013BA0). */
export class CreditsScreen {
  private readonly stages: readonly Stage[];
  private stage = 0;
  private started: number | null = null;
  private progress = 0;

  private constructor(
    private readonly host: HimorogiHost,
    credits: HimorogiCredits,
    private readonly backgrounds: readonly (HimorogiImage | null)[],
    private readonly pages: readonly (HimorogiImage | null)[],
  ) {
    this.stages = timeline(credits);
  }

  static async load(host: HimorogiHost, credits: HimorogiCredits): Promise<CreditsScreen> {
    const load = (names: readonly string[]) =>
      Promise.all(names.map((name) => loadPicture(host, `system/${name}`)));
    const {pages: count, pageSuffix} = credits;
    const [backgrounds, pages] = await Promise.all([
      load(credits.backgrounds.map((name) => `${name}.bmp`)),
      load(Array.from({length: count}, (_, i) => `credit${number(i + 1)}${pageSuffix}.png`)),
    ]);
    return new CreditsScreen(host, credits, backgrounds, pages);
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
