import type {HimorogiImage} from '../host.js';
import {radians} from '../tween.js';
import {
  blit,
  blitWhole,
  flash,
  hoveredArea,
  screenPicture,
  Stage,
  type Rect,
  type Screen,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

/** Start, load, configuration, extras, exit (0x1002BA60). */
const ITEMS: readonly Rect[] = [
  [1093, 148, 1230, 201],
  [1093, 250, 1249, 303],
  [1093, 352, 1238, 405],
  [1093, 454, 1258, 507],
  [1093, 556, 1229, 609],
];
const START = 0,
  EXTRAS = 3,
  EXIT = 4;
const ITEM_WIDTH = 166,
  ITEM_HEIGHT = 54;
/** Where the menu's sheet rests, and where it slides in from. */
const SHEET_X = 1080,
  SHEET_FROM = 1280;

/** Pictures of the logo, in drawing order, and when each one follows the one before. */
const LOGO = [
  {name: 'flower02.png', x: 520, y: 75, order: 1},
  {name: 'flower03.png', x: 316, y: 80, order: 2},
  {name: 'flower01.png', x: 370, y: 240, order: 0},
  {name: 'title_logo.png', x: 234, y: 240, order: 3},
] as const;
/** Logo once a route is cleared. */
const CLEARED_LOGO = [{name: 'title_logo2.png', x: 0, y: 0, order: 0}] as const;
const LOGO_FADE = 1800,
  CLEARED_LOGO_FADE = 2000;
/** A picture of the logo starts once the one before it has reached this opacity. */
const LOGO_NEXT = 180;

type Phase =
  /** A crossfade shows the background, then the logo appears and the menu slides in. */
  | 'crossfade'
  | 'logo'
  | 'slide'
  | 'menu'
  /** The chosen item lights up, rests, and fades out with the menu; some end in black. */
  | 'blink'
  | 'rest'
  | 'hide'
  | 'black'
  | 'covered';

/** The title and its menu (0x1002BC80). */
export class TitleScreen implements Screen {
  readonly name = 'title';
  private phase: Phase = 'crossfade';
  private stage: Stage;
  private logoStarted: number | null = null;
  private logoAlphas: number[];
  private menuShown = true;
  private hovered = -1;

  private constructor(
    private readonly context: ScreenContext,
    private readonly base: HimorogiImage,
    private readonly logo: readonly (typeof LOGO | typeof CLEARED_LOGO)[number][],
    private readonly pictures: readonly HimorogiImage[],
    private readonly sheet: HimorogiImage,
    private readonly parts: HimorogiImage,
    private readonly cleared: boolean,
    /** Shows the logo and the menu step by step. */
    private readonly opening: boolean,
  ) {
    this.stage = new Stage(context, 1);
    this.logoAlphas = logo.map(() => (opening ? 0 : 255));
  }

  static async load(context: ScreenContext, opening: boolean): Promise<TitleScreen> {
    const {config, host} = context;
    const cleared = config.isCleared(1);
    const logo = cleared ? CLEARED_LOGO : LOGO;
    const [base, sheet, parts, ...pictures] = await Promise.all([
      screenPicture(host, cleared ? 'title_base2.png' : 'title_base.png'),
      screenPicture(host, 'title_sheet.png'),
      screenPicture(host, 'title_parts.png'),
      ...logo.map(({name}) => screenPicture(host, name)),
    ]);
    return new TitleScreen(context, base, logo, pictures, sheet, parts, cleared, opening);
  }

  private enter(phase: Phase, duration = 1): null {
    this.phase = phase;
    this.stage = new Stage(this.context, duration);
    return null;
  }

  update(now: number): ScreenAction | null {
    const {context, stage} = this;
    switch (this.phase) {
      case 'crossfade':
        if (context.crossfading()) return null;
        return this.opening ? this.enter('logo') : this.enter('menu');
      case 'logo':
        this.updateLogo(now);
        return this.logoAlphas.every((alpha) => alpha === 255) ? this.enter('slide', 1200) : null;
      case 'slide':
        return stage.update(now) ? this.enter('menu') : null;
      case 'menu':
        return this.updateMenu();
      case 'blink':
        return stage.update(now) ? this.enter('rest', 300) : null;
      case 'rest':
        return stage.update(now) ? this.enter('hide', 500) : null;
      case 'hide':
        if (!stage.update(now)) return null;
        if (this.hovered === START || this.hovered === EXIT) return this.enter('black', 2000);
        return {
          kind: 'open',
          screen: (['load', 'configuration', 'extras'] as const)[this.hovered - 1]!,
        };
      case 'black':
        if (!stage.update(now)) return null;
        return {kind: this.hovered === START ? 'new-game' : 'quit'};
      case 'covered':
        return null;
    }
  }

  private updateLogo(now: number): void {
    const {input, config} = this.context;
    if (input.left || input.control || config.skipEffects) {
      input.clear();
      this.logoAlphas.fill(255);
      return;
    }
    this.logoStarted ??= now;
    const duration = this.cleared ? CLEARED_LOGO_FADE : LOGO_FADE;
    const delay = Math.ceil((LOGO_NEXT * duration) / 255);
    const elapsed = now - this.logoStarted;
    this.logoAlphas = this.logo.map(({order}) =>
      Math.min(255, Math.max(0, Math.trunc((255 * (elapsed - order * delay)) / duration))),
    );
  }

  private updateMenu(): null {
    const {context} = this;
    const {input} = context;
    if (this.menuShown) {
      this.hovered = hoveredArea(input, ITEMS);
      if (this.hovered === EXTRAS && !this.cleared) this.hovered = -1;
      if (input.left) {
        input.clear();
        if (this.hovered < 0) return null;
        context.play('sys_title');
        if (this.hovered === START || this.hovered === EXIT) context.music.fadeOut(3000);
        return this.enter('blink', 800);
      }
    }
    if (input.right) {
      input.clear();
      this.menuShown = !this.menuShown;
    }
    return null;
  }

  cover(): void {
    this.phase = 'covered';
  }

  draw(): void {
    const {context, phase} = this;
    blitWhole(context, this.base, 0, 0);
    this.logo.forEach(({x, y}, i) =>
      blitWhole(context, this.pictures[i]!, x, y, this.logoAlphas[i]),
    );
    if (this.menuShown && !['logo', 'black', 'covered'].includes(phase)) {
      // While the crossfade before the opening runs, the sheet is still outside.
      if (phase !== 'crossfade' || !this.opening) this.drawMenu();
    }
    if (phase === 'black') context.host.canvas.fill(0, this.stage.alpha);
  }

  private drawMenu(): void {
    const {context, phase} = this;
    const {progress} = this.stage;
    const eased = Math.log10(Math.sin(radians(Math.trunc(90 * progress))) * 9 + 1);
    const x = phase === 'slide' ? SHEET_FROM - Math.trunc(eased * 200) : SHEET_X;
    const alpha = phase === 'hide' ? 255 - this.stage.alpha : 255;
    blit(context, this.sheet, [x, 0], 200, 720, 0, 0, alpha);
    ITEMS.forEach((_, i) => {
      const y = 102 * i + 148;
      const item = (sourceX: number, sourceY: number, opacity: number): void =>
        blit(context, this.parts, [x + 12, y], ITEM_WIDTH, ITEM_HEIGHT, sourceX, sourceY, opacity);
      item(0, ITEM_HEIGHT * (i === EXTRAS && this.cleared ? 5 : i), alpha);
      if (i !== this.hovered) return;
      if (phase === 'menu') item(ITEM_WIDTH, ITEM_HEIGHT * i, 255);
      if (phase !== 'blink') return;
      const lit = Math.trunc(Math.sin(radians(Math.min(90, 180 * progress))) * 255);
      item(ITEM_WIDTH, ITEM_HEIGHT * i, 255 - lit);
      item(2 * ITEM_WIDTH, ITEM_HEIGHT * i, flash(progress));
    });
  }
}
