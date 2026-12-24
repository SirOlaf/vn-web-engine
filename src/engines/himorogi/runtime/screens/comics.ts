import type {HimorogiImage} from '../host.js';
import {GalleryScreen} from './gallery.js';
import {
  blit,
  hoveredArea,
  screenPicture,
  type Rect,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const COMIC_AREAS: readonly Rect[] = [237, 292, 347].map((y) => [51, y, 279, y + 32]);
/** Previous and next panel. */
const PANEL_AREAS: readonly Rect[] = [
  [546, 88, 598, 114],
  [684, 88, 736, 114],
];
const LAST_PANEL = 3,
  PANEL_WIDTH = 640,
  PANEL_HEIGHT = 360;

/** Four-panel comics (0x10030CF0). */
export class ComicsScreen extends GalleryScreen {
  readonly name = 'comics';
  private comic = -1;
  private picture: HimorogiImage | null = null;
  private panel = 0;
  private hovered = -1;
  private hoveredPanel = -1;

  private constructor(context: ScreenContext, base: HimorogiImage, parts: HimorogiImage) {
    super(context, base, parts, {title: [104, 160], close: [224, 160]});
  }
  static async load(context: ScreenContext): Promise<ComicsScreen> {
    const [base, parts] = await Promise.all([
      screenPicture(context.host, 'view_yonkoma.png'),
      screenPicture(context.host, 'view_yonkoma_p.png'),
    ]);
    return new ComicsScreen(context, base, parts);
  }

  protected interact(): ScreenAction | null {
    const {context} = this;
    const {input} = context;
    this.hovered = hoveredArea(input, COMIC_AREAS);
    if (this.hovered === this.comic) this.hovered = -1;
    this.hoveredPanel = hoveredArea(input, PANEL_AREAS);
    if (!this.picture || this.panel === (this.hoveredPanel === 0 ? 0 : LAST_PANEL))
      this.hoveredPanel = -1;
    if (this.updateExit() || !input.left) return null;
    input.clear();
    if (this.hovered >= 0) {
      context.play('sys_ok');
      const comic = this.hovered;
      context.wait(
        screenPicture(context.host, `view_yonkoma0${comic + 1}.png`).then((picture) => {
          this.comic = comic;
          this.picture = picture;
          this.panel = 0;
        }),
      );
    } else if (this.hoveredPanel >= 0) {
      context.play('sys_ok');
      this.panel += this.hoveredPanel === 0 ? -1 : 1;
    }
    return null;
  }

  protected drawContents(): void {
    const {context, parts, alpha} = this;
    if (this.hovered >= 0) {
      const [x, y] = COMIC_AREAS[this.hovered]!;
      blit(context, parts, [x - 8, y - 8], 244, 48, 0, 55 * this.hovered, alpha);
    }
    if (this.hoveredPanel >= 0)
      blit(
        context,
        parts,
        PANEL_AREAS[this.hoveredPanel]!,
        52,
        26,
        52 * this.hoveredPanel,
        160,
        alpha,
      );
    this.drawExit();
    if (this.picture)
      blit(
        context,
        this.picture,
        [320, 124],
        PANEL_WIDTH,
        PANEL_HEIGHT,
        0,
        PANEL_HEIGHT * this.panel,
        alpha,
      );
  }
}
