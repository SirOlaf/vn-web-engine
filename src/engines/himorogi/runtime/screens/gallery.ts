import type {HimorogiImage} from '../host.js';
import type {GalleryButtons} from '../../revision.js';
import {blit, PageScreen, type Rect, type ScreenContext} from './screen.js';

/** Upper edge of the buttons on most pages. */
const BUTTON_Y = 650;

/** Both buttons in the size most pages have them, from a row of the page's picture. */
export const exitButtons = (sourceY: number, y?: number): GalleryButtons => ({
  title: [0, sourceY, 117, 35],
  close: [120, sourceY, 37, 35],
  y,
});

/** A page of the extras: it returns to their menu, or straight to the title. */
export abstract class GalleryScreen extends PageScreen {
  private hoveredExit: 'title' | 'close' | null = null;
  private readonly areas: {readonly title: Rect; readonly close: Rect};

  protected constructor(
    context: ScreenContext,
    base: HimorogiImage,
    protected readonly parts: HimorogiImage,
    private readonly buttons: GalleryButtons,
    /** Where pressed buttons light up over the lit ones, two pages do not show them. */
    private readonly showsPressed = true,
  ) {
    super(context, base, 1500, 1500);
    const {y = BUTTON_Y} = buttons;
    this.areas = {title: [1041, y, 1158, y + 35], close: [1194, y, 1231, y + 35]};
  }

  /**
   * The buttons that leave the page. Returns true when the page is being left or the click was
   * on one of them.
   */
  protected updateExit(): boolean {
    const {context, areas} = this;
    const {input} = context;
    this.hoveredExit = input.inside(areas.title)
      ? 'title'
      : input.inside(areas.close)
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
    const area = this.areas[hoveredExit];
    const replaced = context.revision.layout.pressedExits === 'instead';
    if (!replaced || !this.leaving) blit(context, parts, area, width, height, x, y, this.alpha);
    if (this.flashing && (replaced || this.showsPressed))
      blit(context, parts, area, width, height, x, y + 36, this.flashAlpha);
  }
}
