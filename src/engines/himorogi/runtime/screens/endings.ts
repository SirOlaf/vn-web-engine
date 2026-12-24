import type {HimorogiImage} from '../host.js';
import {GalleryScreen} from './gallery.js';
import {blit, screenPictures, type ScreenAction, type ScreenContext} from './screen.js';

/** Clear flags of the endings; the last one belongs to the final route. */
export const ENDING_FLAGS = [1, 2, 3, 4, 5, 6, 7] as const;
const PER_COLUMN = 4;

/** The list of endings; the ones the player has reached show their names (0x1002F040). */
export class EndingsScreen extends GalleryScreen {
  readonly name = 'endings';

  private constructor(context: ScreenContext, base: HimorogiImage, parts: HimorogiImage) {
    super(context, base, parts, {title: [0, 200], close: [120, 200]}, false);
  }
  static async load(context: ScreenContext): Promise<EndingsScreen> {
    const [base, parts] = await screenPictures(
      context.host,
      'view_ending.png',
      'view_ending_p.png',
    );
    return new EndingsScreen(context, base, parts);
  }

  protected interact(): ScreenAction | null {
    if (!this.updateExit() && this.context.input.left) this.context.input.clear();
    return null;
  }

  protected drawContents(): void {
    const {context, parts, alpha} = this;
    this.drawExit();
    ENDING_FLAGS.forEach((flag, i) => {
      if (!context.config.isCleared(flag)) return;
      const column = Math.floor(i / PER_COLUMN),
        row = i % PER_COLUMN;
      blit(
        context,
        parts,
        [306 * column + 365, 61 * row + 208],
        244,
        48,
        244 * column,
        48 * row,
        alpha,
      );
    });
  }
}
