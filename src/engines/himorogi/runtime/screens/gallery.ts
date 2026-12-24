import type {HimorogiImage} from '../host.js';
import type {PictureArea} from '../../revision.js';
import {blit, PageScreen, type Rect, type ScreenContext} from './screen.js';

const TITLE_AREA: Rect = [1041, 650, 1158, 685],
  CLOSE_AREA: Rect = [1194, 650, 1231, 685];

/** Where a page of the extras keeps the pictures of its two buttons. */
export interface GalleryButtons {
  /** "Return to the title", lit. The pressed picture is 36 pixels below. */
  readonly title: PictureArea;
  readonly close: PictureArea;
}
/** Both buttons in the place and size most pages have them. */
export const exitButtons = (y: number): GalleryButtons => ({
  title: [0, y, 117, 35],
  close: [120, y, 37, 35],
});

/** A page of the extras: it returns to their menu, or straight to the title. */
export abstract class GalleryScreen extends PageScreen {
  private hoveredExit: 'title' | 'close' | null = null;

  protected constructor(
    context: ScreenContext,
    base: HimorogiImage,
    protected readonly parts: HimorogiImage,
    private readonly buttons: GalleryButtons,
    /** Where pressed buttons light up over the lit ones, two pages do not show them. */
    private readonly showsPressed = true,
  ) {
    super(context, base, 1500, 1500);
  }

  /**
   * The buttons that leave the page. Returns true when the page is being left or the click was
   * on one of them.
   */
  protected updateExit(): boolean {
    const {context} = this;
    const {input} = context;
    this.hoveredExit = input.inside(TITLE_AREA)
      ? 'title'
      : input.inside(CLOSE_AREA)
        ? 'close'
        : null;
    if (input.right) this.hoveredExit = 'close';
    else if (!input.left || !this.hoveredExit) return false;
    context.play(input.right ? 'sys_cancel' : 'sys_ok');
    input.clear();
    this.leave(this.hoveredExit);
    return true;
  }

  protected drawExit(): void {
    const {context, parts, hoveredExit} = this;
    if (!hoveredExit) return;
    const [x, y, width, height] = this.buttons[hoveredExit];
    const area = hoveredExit === 'title' ? TITLE_AREA : CLOSE_AREA;
    const replaced = context.revision.layout.pressedExits === 'instead';
    if (!replaced || !this.leaving) blit(context, parts, area, width, height, x, y, this.alpha);
    if (this.flashing && (replaced || this.showsPressed))
      blit(context, parts, area, width, height, x, y + 36, this.flashAlpha);
  }
}
