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

const WIDTH = 244,
  HEIGHT = 48;

/**
 * The list of endings; the ones the player has reached show their names (0x1002F040). Where a
 * volume has scripts for them, they can be played again.
 */
export class EndingsScreen extends GalleryScreen {
  readonly name = 'endings';
  private readonly areas: readonly Rect[];
  private hovered = -1;

  private constructor(
    context: ScreenContext,
    base: HimorogiImage,
    parts: HimorogiImage,
    /** After a replay, the page comes out of black and the music of the title starts again. */
    private returning: Stage | null,
  ) {
    const {endings, layout} = context.revision;
    const {perColumn, exitTop} = layout.endings;
    super(context, base, parts, exitButtons(exitTop), false);
    this.areas = endings.map((_, i) => {
      const x = 306 * Math.floor(i / perColumn) + 365,
        y = 61 * (i % perColumn) + 208;
      return [x, y, x + WIDTH, y + HEIGHT];
    });
    if (returning) this.appear();
  }
  static async load(context: ScreenContext, returning = false): Promise<EndingsScreen> {
    const [base, parts] = await screenPictures(
      context.host,
      'view_ending.png',
      'view_ending_p.png',
    );
    return new EndingsScreen(context, base, parts, returning ? new Stage(context, 1000) : null);
  }

  protected interact(now: number): ScreenAction | null {
    const {context} = this;
    if (this.returning) {
      if (!this.returning.update(now)) return null;
      this.returning = null;
      context.music.play(titleTrack(context));
      return null;
    }
    const {input} = context;
    const replays = context.revision.layout.endings.replays ?? [];
    this.hovered = hoveredArea(input, this.areas);
    if (!replays[this.hovered] || !this.isReached(this.hovered)) this.hovered = -1;
    if (this.updateExit() || !input.left) return null;
    input.clear();
    if (this.hovered < 0) return null;
    context.play('sys_ok');
    return {kind: 'replay', script: replays[this.hovered]!};
  }
  private isReached(ending: number): boolean {
    const {config, revision} = this.context;
    return config.isCleared(revision.endings[ending]!);
  }

  protected drawContents(): void {
    const {context, parts, alpha, areas} = this;
    const {perColumn} = context.revision.layout.endings;
    const draw = (i: number, x: number): void => {
      const column = Math.floor(i / perColumn),
        row = i % perColumn;
      blit(context, parts, areas[i]!, WIDTH, HEIGHT, WIDTH * column + x, HEIGHT * row, alpha);
    };
    areas.forEach((_, i) => {
      if (this.isReached(i)) draw(i, 0);
    });
    if (this.hovered >= 0) draw(this.hovered, 490);
    this.drawExit();
    if (this.returning) context.host.canvas.fill(0, 255 - this.returning.alpha);
  }
}
