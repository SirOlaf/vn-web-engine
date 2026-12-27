import type {HimorogiLayout} from '../../revision.js';
import type {HimorogiImage} from '../host.js';
import {easeLogarithmic, radians} from '../tween.js';
import {
  blit,
  blitWhole,
  endsEffects,
  flash,
  hoveredArea,
  screenPictures,
  Stage,
  type Rect,
  type Screen,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

/** Right edges of start, load, configuration, extras, exit and the epilogue (0x1002BA60). */
const ITEM_EDGES = [1230, 1249, 1238, 1258, 1229, 1229] as const;
const ITEM_X = 1093;
const START = 0,
  EXTRAS = 3,
  EXIT = 4,
  EPILOGUE = 5;
const ITEM_WIDTH = 166,
  ITEM_HEIGHT = 54;
/** Where the menu's sheet rests, and where it slides in from. */
const SHEET_X = 1080,
  SHEET_FROM = 1280;

type Logo = HimorogiLayout['title']['logo'];
/** The logo once the volume is finished is a single picture. */
const finishedLogo = (number: string): Logo => [
  {name: `title_logo${number}.png`, x: 0, y: 0, order: 0},
];
const FINISHED_LOGO_FADE = 2000;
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
  | 'black';

/** The title and its menu (0x1002BC80). */
export class TitleScreen implements Screen {
  readonly name = 'title';
  private phase: Phase = 'crossfade';
  private stage: Stage;
  private logoStarted: number | null = null;
  private logoAlphas: number[];
  private menuShown = true;
  private hovered = -1;
  private readonly items: readonly Rect[];

  private constructor(
    private readonly context: ScreenContext,
    private readonly base: HimorogiImage,
    private readonly logo: Logo,
    private readonly pictures: readonly HimorogiImage[],
    private readonly sheet: HimorogiImage,
    private readonly parts: HimorogiImage,
    /** Shows the logo and the menu step by step. */
    private readonly opening: boolean,
  ) {
    this.stage = new Stage(context, 1);
    this.logoAlphas = logo.map(() => (opening ? 0 : 255));
    const {top, pitch} = context.revision.layout.title.items;
    this.items = ITEM_EDGES.slice(0, this.offersEpilogue ? 6 : 5).map((right, i) => {
      const y = pitch * i + top;
      return [ITEM_X, y, right, y + ITEM_HEIGHT - 1];
    });
  }
  private get finished(): boolean {
    return this.context.config.completion(this.context.revision) > 0;
  }
  private get offersExtras(): boolean {
    const {config, revision} = this.context;
    return config.opens(revision.unlocks.extras);
  }
  private get offersEpilogue(): boolean {
    const {config, revision} = this.context;
    const {epilogue} = revision;
    if (!epilogue) return false;
    return epilogue.unlock ? config.opens(epilogue.unlock) : this.finished;
  }
  /** The chosen item leaves the title behind. */
  private get ends(): boolean {
    return [START, EXIT, EPILOGUE].includes(this.hovered);
  }

  static async load(context: ScreenContext, opening: boolean): Promise<TitleScreen> {
    const {config, host, revision} = context;
    // The pictures are numbered by how the volume was finished, from 2.
    const completion = config.completion(revision);
    const number = completion ? `${completion + 1}` : '';
    const logo = completion ? finishedLogo(number) : revision.layout.title.logo;
    const [base, sheet, parts, ...pictures] = await screenPictures(
      host,
      `title_base${number}.png`,
      'title_sheet.png',
      'title_parts.png',
      ...logo.map(({name}) => name),
    );
    return new TitleScreen(context, base, logo, pictures, sheet, parts, opening);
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
        if (this.ends) return this.enter('black', 2000);
        return {
          kind: 'open',
          screen: (['load', 'configuration', 'extras'] as const)[this.hovered - 1]!,
        };
      case 'black':
        if (!stage.update(now)) return null;
        if (this.hovered === EXIT) return {kind: 'quit'};
        return {
          kind: 'new-game',
          script: this.hovered === EPILOGUE ? context.revision.epilogue?.script : undefined,
        };
    }
  }

  private updateLogo(now: number): void {
    if (endsEffects(this.context)) {
      this.context.input.clear();
      this.logoAlphas.fill(255);
      return;
    }
    this.logoStarted ??= now;
    const {logoFade} = this.context.revision.layout.title;
    const duration = this.finished ? FINISHED_LOGO_FADE : logoFade;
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
      this.hovered = hoveredArea(input, this.items);
      if (this.hovered === EXTRAS && !this.offersExtras) this.hovered = -1;
      if (input.left) {
        input.clear();
        if (this.hovered < 0) return null;
        context.play('sys_title');
        if (this.ends) context.music.fadeOut(3000);
        return this.enter('blink', 800);
      }
    }
    if (input.right) {
      input.clear();
      this.menuShown = !this.menuShown;
    }
    return null;
  }

  draw(): void {
    const {context, phase} = this;
    blitWhole(context, this.base, 0, 0);
    this.logo.forEach(({x, y}, i) =>
      blitWhole(context, this.pictures[i]!, x, y, this.logoAlphas[i]),
    );
    if (this.menuShown && phase !== 'logo' && phase !== 'black') {
      // While the crossfade before the opening runs, the sheet is still outside.
      if (phase !== 'crossfade' || !this.opening) this.drawMenu();
    }
    if (phase === 'black') context.host.canvas.fill(0, this.stage.alpha);
  }

  private drawMenu(): void {
    const {context, phase} = this;
    const {progress} = this.stage;
    const eased = easeLogarithmic(radians(Math.trunc(90 * progress)));
    const x = phase === 'slide' ? SHEET_FROM - Math.trunc(eased * 200) : SHEET_X;
    const alpha = phase === 'hide' ? 255 - this.stage.alpha : 255;
    blit(context, this.sheet, [x, 0], 200, 720, 0, 0, alpha);
    const {unlockedExtras} = context.revision.layout.title.items;
    this.items.forEach(([, y], i) => {
      const item = (sourceX: number, sourceY: number, opacity: number): void =>
        blit(context, this.parts, [x + 12, y], ITEM_WIDTH, ITEM_HEIGHT, sourceX, sourceY, opacity);
      item(0, ITEM_HEIGHT * (i === EXTRAS && this.offersExtras ? unlockedExtras : i), alpha);
      if (i !== this.hovered) return;
      if (phase === 'menu') item(ITEM_WIDTH, ITEM_HEIGHT * i, 255);
      if (phase !== 'blink') return;
      item(ITEM_WIDTH, ITEM_HEIGHT * i, 255 - flash(Math.min(0.5, progress)));
      item(2 * ITEM_WIDTH, ITEM_HEIGHT * i, flash(progress));
    });
  }
}
