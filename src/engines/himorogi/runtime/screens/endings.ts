import type {HimorogiImage} from '../host.js';
import {exitButtons, GalleryScreen} from './gallery.js';
import {
  blit,
  screenPictures,
  Stage,
  titleTrack,
  type Rect,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const WIDTH = 244,
  HEIGHT = 48;

interface Entry {
  readonly place: readonly [x: number, y: number];
  /** Reacts to the pointer. */
  readonly area: Rect;
  /** Its name in the picture of the page. */
  readonly source: readonly [x: number, y: number];
  readonly flag: number;
  readonly replay?: string;
}

/**
 * The list of endings; the ones the player has reached show their names (0x1002F040). Where a
 * volume has scripts for them, they can be played again.
 */
export class EndingsScreen extends GalleryScreen {
  readonly name = 'endings';
  private readonly entries: readonly Entry[];
  /** The ending under the pointer, if it can be played again. */
  private hovered: Entry | null = null;

  private constructor(
    context: ScreenContext,
    base: HimorogiImage,
    parts: HimorogiImage,
    /** After a replay, the page comes out of black and the music of the title starts again. */
    private returning: Stage | null,
  ) {
    const {endings, layout} = context.revision;
    const {perColumn, inset, exitTop, exitScreenY} = layout.endings;
    super(context, base, parts, exitButtons(exitTop, exitScreenY), false);
    this.entries = endings.map((ending, i) => {
      const column = Math.floor(i / perColumn),
        row = i % perColumn;
      const x = 306 * column + 365,
        y = 61 * row + 208;
      return {
        ...ending,
        place: [x, y],
        area: [x + inset, y + inset, x + WIDTH - inset, y + HEIGHT - inset],
        source: [WIDTH * column, HEIGHT * row],
      };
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
    this.hovered =
      this.entries.find(
        (entry) => entry.replay && this.isReached(entry) && input.inside(entry.area),
      ) ?? null;
    if (this.updateExit() || !input.left) return null;
    input.clear();
    if (!this.hovered?.replay) return null;
    context.play('sys_ok');
    return {kind: 'replay', script: this.hovered.replay};
  }
  private isReached({flag}: Entry): boolean {
    return this.context.config.isCleared(flag);
  }

  protected drawContents(): void {
    const {context, parts, alpha, hovered} = this;
    const draw = ({place, source: [x, y]}: Entry, offset: number): void =>
      blit(context, parts, place, WIDTH, HEIGHT, x + offset, y, alpha);
    for (const entry of this.entries) if (this.isReached(entry)) draw(entry, 0);
    if (hovered) draw(hovered, 490);
    this.drawExit();
    if (this.returning) context.host.canvas.fill(0, 255 - this.returning.alpha);
  }
}
