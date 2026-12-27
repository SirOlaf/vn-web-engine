import type {HimorogiCredits, HimorogiPagedCredits, HimorogiScrollingCredits} from '../revision.js';
import {loadPicture, type HimorogiImage} from './host.js';
import {
  blitWhole,
  mixOpacity,
  OPACITY_APPEARS as APPEARS,
  OPACITY_HIDDEN as HIDDEN,
  OPACITY_SHOWN as SHOWN,
  OPACITY_VANISHES as VANISHES,
  type Opacity,
  type ScreenContext,
} from './screens/screen.js';

const WHITE = 0xffffff;
const HEIGHT = 720;

interface Stage {
  readonly duration: number;
  readonly background: number;
  readonly page: number;
  readonly pageAlpha: Opacity;
  readonly whiteAlpha: Opacity;
  /** The music fades out from here on. */
  readonly musicFade?: number;
  /** The long pictures begin to scroll. */
  readonly scrolls?: true;
}

/** The sequence of 0x10013D00: pages fade over a background, which changes behind white. */
function pagedTimeline(credits: HimorogiPagedCredits): Stage[] {
  const {pages, pagesPerBackground, appear, fade, fadeOut = fade, hold, change} = credits;
  const backgrounds = credits.backgrounds.length;
  const stages: Stage[] = [];
  for (let page = 0; page < pages; page++) {
    const background = Math.min(backgrounds - 1, Math.floor(page / pagesPerBackground));
    const last = page === pages - 1;
    const add = (duration: number, pageAlpha: Opacity, more: Partial<Stage> = {}): void =>
      void stages.push({duration, background, page, pageAlpha, whiteAlpha: HIDDEN, ...more});
    if (page === background * pagesPerBackground) add(appear, HIDDEN, {whiteAlpha: VANISHES});
    add(fade, APPEARS);
    if (last) {
      const {lastHold, end, white, musicFade} = credits;
      add(lastHold, SHOWN, {musicFade});
      add(end, SHOWN, {whiteAlpha: APPEARS});
      if (white) add(white, SHOWN, {whiteAlpha: SHOWN});
      break;
    }
    add(hold, SHOWN);
    add(fadeOut, VANISHES);
    if (page + 1 === (background + 1) * pagesPerBackground && background < backgrounds - 1)
      add(change, HIDDEN, {whiteAlpha: APPEARS});
  }
  return stages;
}

/** The sequence of 0x10016AD0 of Hiver. Its only page is the picture at the end. */
function scrollingTimeline({sections, last}: HimorogiScrollingCredits): Stage[] {
  const stages: Stage[] = [];
  const add = (
    background: number,
    duration: number,
    whiteAlpha: Opacity,
    pageAlpha = HIDDEN,
    scrolls?: true,
  ): void => void stages.push({duration, background, page: 0, pageAlpha, whiteAlpha, scrolls});
  sections.forEach(({appear, hold, vanish}, i) => {
    add(i, appear, VANISHES);
    add(i, hold, HIDDEN, HIDDEN, i === 0 ? true : undefined);
    if (vanish) add(i, vanish, APPEARS);
  });
  const background = sections.length - 1;
  add(background, last.fade, HIDDEN, APPEARS);
  add(background, last.hold, HIDDEN, SHOWN);
  add(background, last.end, APPEARS, SHOWN);
  add(background, last.white, SHOWN, SHOWN);
  return stages;
}

const number = (value: number): string => `${value}`.padStart(2, '0');

interface LoadedScroll {
  readonly x: number;
  readonly speed: number;
  readonly pictures: readonly (HimorogiImage | null)[];
}

/** The credits of modes 39 and 41 (0x10013BA0). */
export class CreditsScreen {
  private stage = 0;
  private started: number | null = null;
  private progress = 0;
  /** When the long pictures began to scroll, and how far they are. */
  private scrolling: number | null = null;
  private scrolled = 0;

  private constructor(
    private readonly context: ScreenContext,
    private readonly stages: readonly Stage[],
    private readonly backgrounds: readonly (HimorogiImage | null)[],
    private readonly pages: readonly (HimorogiImage | null)[],
    private readonly scroll: LoadedScroll | null,
    private readonly skippable: boolean,
  ) {}

  static async load(
    context: ScreenContext,
    credits: HimorogiCredits,
    skippable: boolean,
  ): Promise<CreditsScreen> {
    const load = (names: readonly string[]) =>
      Promise.all(names.map((name) => loadPicture(context.host, `system/${name}`)));
    if ('pages' in credits) {
      const [backgrounds, pages] = await Promise.all([
        load(credits.backgrounds.map((name) => `${name}.bmp`)),
        load(
          Array.from(
            {length: credits.pages},
            (_, i) => `credit${number(i + 1)}${credits.pageSuffix}.png`,
          ),
        ),
      ]);
      return new CreditsScreen(
        context,
        pagedTimeline(credits),
        backgrounds,
        pages,
        null,
        skippable,
      );
    }
    const [backgrounds, pages, pictures] = await Promise.all([
      load(credits.sections.map(({background}) => `${background}.bmp`)),
      load([credits.last.picture]),
      load(credits.scroll.pictures),
    ]);
    return new CreditsScreen(
      context,
      scrollingTimeline(credits),
      backgrounds,
      pages,
      {x: credits.scroll.x, speed: credits.scroll.speed, pictures},
      skippable,
    );
  }

  /** Returns true once the credits are over or skipped. */
  update(now: number): boolean {
    const {input, config, music} = this.context;
    if (this.skippable && (input.left || input.right || input.control || config.skipEffects)) {
      input.clear();
      return true;
    }
    if (this.scroll && this.scrolling !== null)
      this.scrolled = Math.trunc(this.scroll.speed * (now - this.scrolling));
    this.started ??= now;
    const elapsed = now - this.started;
    const {duration} = this.stages[this.stage]!;
    this.progress = Math.min(1, elapsed / duration);
    if (elapsed < duration) return false;
    if (this.stage === this.stages.length - 1) {
      input.clear();
      return true;
    }
    this.stage++;
    this.started = now;
    this.progress = 0;
    const {musicFade, scrolls} = this.stages[this.stage]!;
    if (musicFade) music.fadeOut(musicFade);
    if (scrolls) this.scrolling = now;
    return false;
  }

  draw(): void {
    const {canvas} = this.context.host;
    const {background, page, pageAlpha, whiteAlpha} = this.stages[this.stage]!;
    const draw = (image: HimorogiImage | null | undefined, alpha: number): void => {
      if (image) canvas.draw(image, 0, 0, 1280, HEIGHT, 0, 0, 1280, HEIGHT, alpha);
    };
    draw(this.backgrounds[background], 255);
    draw(this.pages[page], mixOpacity(pageAlpha, this.progress));
    const white = mixOpacity(whiteAlpha, this.progress);
    if (white > 0) canvas.fill(WHITE, white);
    this.drawRolls();
  }
  /** The names stay readable in front of white. */
  private drawRolls(): void {
    if (!this.scroll) return;
    let top = HEIGHT - this.scrolled;
    for (const image of this.scroll.pictures) {
      if (!image) continue;
      if (top < HEIGHT && top + image.height > 0)
        blitWhole(this.context, image, this.scroll.x, top);
      top += image.height;
    }
  }
}
