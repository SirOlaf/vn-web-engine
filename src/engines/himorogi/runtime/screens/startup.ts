import type {HimorogiImage} from '../host.js';
import {
  blitWhole,
  screenPictures,
  Stage,
  type Screen,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const FADE = 3000,
  HOLD = 3000,
  LAST_FADE = 2000;

/**
 * Logos and warnings before the title. They change once a route is cleared, and end in white
 * instead of black (0x1000E4B0, 0x1000EBC0).
 */
export class StartupScreen implements Screen {
  readonly name = 'startup';
  private index = 0;
  private phase: 'fade' | 'hold' | 'last' = 'fade';
  private stage: Stage;

  private constructor(
    private readonly context: ScreenContext,
    private readonly pictures: readonly HimorogiImage[],
  ) {
    this.stage = new Stage(context, FADE);
  }
  private get cleared(): boolean {
    return this.context.config.routeCleared;
  }

  static async load(context: ScreenContext): Promise<StartupScreen> {
    const {cleared, first} = context.revision.startup;
    const names = context.config.routeCleared ? cleared : first;
    return new StartupScreen(context, await screenPictures(context.host, ...names));
  }

  update(now: number): ScreenAction | null {
    if (!this.stage.update(now)) return null;
    if (this.phase === 'last')
      return {kind: 'title', opening: true, duration: this.cleared ? 5000 : 3000};
    if (this.phase === 'fade') this.phase = 'hold';
    else this.phase = ++this.index < this.pictures.length ? 'fade' : 'last';
    const duration = {fade: FADE, hold: HOLD, last: LAST_FADE}[this.phase];
    this.stage = new Stage(this.context, duration);
    return null;
  }

  draw(): void {
    this.pictures.forEach((picture, i) => {
      if (i > this.index) return;
      const fading = i === this.index && this.phase === 'fade';
      blitWhole(this.context, picture, 0, 0, fading ? this.stage.alpha : 255);
    });
    if (this.phase === 'last')
      this.context.host.canvas.fill(this.cleared ? 0xffffff : 0, this.stage.alpha);
  }
}
