import type {HimorogiImage} from '../host.js';
import {exitButtons, GalleryScreen} from './gallery.js';
import {
  blit,
  hoveredArea,
  screenPictures,
  Stage,
  titleTrack,
  type Rect,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const WIDTH = 95,
  HEIGHT = 35;
const PLAY_AREAS: readonly Rect[] = [291, 894].map((x) => [x, 291, x + WIDTH, 291 + HEIGHT]);
/** Where the picture of the page has a lit button. */
const LIT_X = 98;
const BLACK_IN = 2000,
  BLACK_OUT = 1000,
  CROSSFADE = 1000;

/** The movies (0x100397D0 of Hiver). */
export class MoviesScreen extends GalleryScreen {
  readonly name = 'movies';
  private hovered = -1;
  /**
   * Black covers the page before the movie, and leaves it afterwards. Between the two, the last picture
   * of the movie fades out over black.
   */
  private playback:
    | {readonly phase: 'covers'; readonly stage: Stage; readonly movie: string}
    | {readonly phase: 'fades'}
    | {readonly phase: 'leaves'; readonly stage: Stage}
    | null = null;

  private constructor(context: ScreenContext, base: HimorogiImage, parts: HimorogiImage) {
    super(context, base, parts, exitButtons(38));
  }
  static async load(context: ScreenContext): Promise<MoviesScreen> {
    const [base, parts] = await screenPictures(context.host, 'view_movie.png', 'view_movie_p.png');
    return new MoviesScreen(context, base, parts);
  }

  protected interact(now: number): ScreenAction | null {
    const {context} = this;
    const {input} = context;
    if (this.playback) {
      this.updatePlayback(this.playback, now);
      return null;
    }
    this.hovered = hoveredArea(input, PLAY_AREAS);
    if (this.updateExit() || !input.left) return null;
    input.clear();
    const movie = context.revision.movieRoom?.[this.hovered];
    if (!movie) return null;
    context.play('sys_ok');
    context.music.fadeOut(BLACK_IN);
    this.playback = {phase: 'covers', stage: new Stage(context, BLACK_IN), movie};
    return null;
  }
  private updatePlayback(playback: NonNullable<typeof this.playback>, now: number): void {
    const {context} = this;
    if (playback.phase === 'fades') {
      if (context.crossfading()) return;
      context.music.play(titleTrack(context));
      this.playback = {phase: 'leaves', stage: new Stage(context, BLACK_OUT)};
      return;
    }
    if (!playback.stage.update(now)) return;
    if (playback.phase === 'leaves') {
      this.playback = null;
      return;
    }
    context.music.play(null);
    context.wait(
      context.host.playMovie(playback.movie, true).then((played) => {
        context.input.clear();
        if (played) context.crossfade(CROSSFADE);
        this.playback = {phase: 'fades'};
      }),
    );
  }

  protected drawContents(): void {
    const {context, parts, alpha, playback} = this;
    PLAY_AREAS.forEach((area, i) => {
      blit(context, parts, area, WIDTH, HEIGHT, 0, 0, alpha);
      if (i === this.hovered) blit(context, parts, area, WIDTH, HEIGHT, LIT_X, 0, alpha);
    });
    this.drawExit();
    if (!playback) return;
    const black =
      playback.phase === 'covers'
        ? playback.stage.alpha
        : playback.phase === 'fades'
          ? 255
          : 255 - playback.stage.alpha;
    context.host.canvas.fill(0, black);
  }
}
