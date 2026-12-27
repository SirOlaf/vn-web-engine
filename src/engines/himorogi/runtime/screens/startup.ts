import type {HimorogiSlides} from '../../revision.js';
import type {HimorogiImage} from '../host.js';
import {
  blitWhole,
  opening,
  screenPictures,
  Stage,
  type Screen,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';
import {SequenceScreen} from './sequence.js';

const FADE = 3000,
  HOLD = 3000,
  LAST_FADE = 2000;

/**
 * What comes before the title, which changes once the volume is finished. After an ending, a
 * watched sequence can be passed at once and returns null.
 */
export function loadStartup(
  context: ScreenContext,
  options?: {readonly afterEnding?: boolean},
): Promise<Screen | null> {
  const {startup} = opening(context);
  if ('pages' in startup) {
    const {config, input} = context;
    if (options?.afterEnding && config.sequenceWatched && (input.left || input.control)) {
      input.clear();
      return Promise.resolve(null);
    }
    return SequenceScreen.load(context, startup);
  }
  return StartupScreen.load(context, startup);
}

/** Logos and warnings before the title (0x1000E4B0, 0x1000EBC0). */
class StartupScreen implements Screen {
  readonly name = 'startup';
  private index = 0;
  private phase: 'fade' | 'hold' | 'last' = 'fade';
  private stage: Stage;

  private constructor(
    private readonly context: ScreenContext,
    private readonly slides: HimorogiSlides,
    private readonly pictures: readonly HimorogiImage[],
  ) {
    this.stage = new Stage(context, FADE);
  }

  static async load(context: ScreenContext, slides: HimorogiSlides): Promise<StartupScreen> {
    const pictures = await screenPictures(context.host, ...slides.pictures);
    return new StartupScreen(context, slides, pictures);
  }

  update(now: number): ScreenAction | null {
    if (!this.stage.update(now)) return null;
    if (this.phase === 'last')
      return {kind: 'title', opening: true, duration: this.slides.crossfade};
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
      this.context.host.canvas.fill(this.slides.ends === 'white' ? 0xffffff : 0, this.stage.alpha);
  }
}
