import type {HimorogiImage} from '../host.js';
import {blit, PageScreen, type Rect, type ScreenContext} from './screen.js';

const TITLE_AREA: Rect = [1041, 650, 1158, 685],
  CLOSE_AREA: Rect = [1194, 650, 1231, 685];

/** Where a page of the extras keeps the pictures of its two buttons. */
export interface GalleryButtons {
  /** "Return to the title", lit and pressed, 36 pixels apart. */
  readonly title: readonly [number, number];
  readonly close: readonly [number, number];
}

/** A page of the extras: it returns to their menu, or straight to the title. */
export abstract class GalleryScreen extends PageScreen {
  private hoveredExit: 'title' | 'close' | null = null;

  protected constructor(
    context: ScreenContext,
    base: HimorogiImage,
    protected readonly parts: HimorogiImage,
    private readonly buttons: GalleryButtons,
    /** The voices and the endings have pictures of pressed buttons but do not show them. */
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
    this.beforeLeaving();
    this.leave(this.hoveredExit);
    return true;
  }
  protected beforeLeaving(): void {}

  protected drawExit(): void {
    const {context, parts, hoveredExit} = this;
    if (!hoveredExit) return;
    const [x, y] = this.buttons[hoveredExit];
    const area = hoveredExit === 'title' ? TITLE_AREA : CLOSE_AREA;
    const width = hoveredExit === 'title' ? 117 : 37;
    blit(context, parts, area, width, 35, x, y, this.alpha);
    if (this.flashing && this.showsPressed)
      blit(context, parts, area, width, 35, x, y + 36, this.flashAlpha);
  }
}
