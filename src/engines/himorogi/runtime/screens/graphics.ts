import {PICTURE_VARIANTS, pictureIndex} from '../../config.js';
import {requirePicture, type HimorogiImage} from '../host.js';
import {exitButtons, GalleryScreen} from './gallery.js';
import {
  blit,
  hoveredArea,
  screenPictures,
  Stage,
  type Rect,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const PER_PAGE = 10;
const PICTURE_AREAS = Array.from({length: PER_PAGE}, (_, i): Rect => {
  const x = 231 * (i % 5) + 78,
    y = 180 * Math.floor(i / 5) + 158;
  return [x, y, x + 200, y + 120];
});
const pageArea = (page: number): Rect => [1110 + 25 * page, 599, 1130 + 25 * page, 619];
const WIDTH = 1280,
  HEIGHT = 720;
/** Pixels a picture larger than the screen moves in a frame of scrolling. */
const SCROLL_X = 12,
  SCROLL_Y = 8,
  SCROLL_MS = 300;

/** Small pictures of a page, in grey and in colour for the one under the pointer. */
interface Thumbnails {
  readonly grey: HimorogiImage;
  readonly color: HimorogiImage;
}

/** A picture shown in full. */
interface View {
  readonly index: number;
  readonly variant: number;
  readonly image: HimorogiImage;
  scroll: number;
  direction: number;
  /** Until when a turn of the wheel keeps the picture moving. */
  scrolling: number;
}

/** How far a picture can scroll: sideways when it is wider than the screen, else down. */
function room({width, height}: HimorogiImage): number {
  return width > WIDTH ? width - WIDTH : Math.max(0, height - HEIGHT);
}

/** The pictures the player has seen (0x1002D6B0). */
export class GraphicsScreen extends GalleryScreen {
  readonly name = 'graphics';
  private page = 0;
  private hovered = -1;
  private hoveredPage = -1;
  private view: View | null = null;
  /** Pictures the player has seen a variant of, which does not change while the page is open. */
  private readonly unlocked: readonly boolean[];
  /** The picture fades out after its last variant. */
  private hiding: Stage | null = null;

  private constructor(
    context: ScreenContext,
    base: HimorogiImage,
    parts: HimorogiImage,
    private thumbnails: Thumbnails,
  ) {
    super(context, base, parts, exitButtons(162));
    const variants = Array.from({length: PICTURE_VARIANTS}, (_, variant) => variant);
    this.unlocked = this.pictures.map((_, i) =>
      variants.some((variant) => context.config.pictureSeen(pictureIndex(i, variant)) !== 0),
    );
  }

  private static async loadThumbnails(context: ScreenContext, page: number): Promise<Thumbnails> {
    const name = `cg_thu_${`${page + 1}`.padStart(2, '0')}`;
    const [grey, color] = await screenPictures(context.host, `${name}m.png`, `${name}c.png`);
    return {grey, color};
  }
  static async load(context: ScreenContext): Promise<GraphicsScreen> {
    const [[base, parts], thumbnails] = await Promise.all([
      screenPictures(context.host, 'view_cg.png', 'cg_p.png'),
      this.loadThumbnails(context, 0),
    ]);
    return new GraphicsScreen(context, base, parts, thumbnails);
  }

  private get pictures(): readonly (readonly string[])[] {
    return this.context.revision.pictures;
  }
  private get pages(): number {
    return Math.ceil(this.pictures.length / PER_PAGE);
  }

  get pans(): boolean {
    return this.view !== null && !this.hiding && room(this.view.image) > 0;
  }

  protected interact(now: number): ScreenAction | null {
    const {context} = this;
    const {input} = context;
    if (this.view) {
      this.updateView(this.view, now);
      return null;
    }
    const first = PER_PAGE * this.page;
    this.hovered = hoveredArea(input, PICTURE_AREAS);
    if (first + this.hovered >= this.pictures.length) this.hovered = -1;
    this.hoveredPage = Array.from({length: this.pages}).findIndex(
      (_, i) => i !== this.page && input.inside(pageArea(i)),
    );
    if (this.updateExit() || !input.left) return null;
    input.clear();
    if (this.hovered >= 0 && this.unlocked[first + this.hovered]) {
      context.play('sys_ok');
      this.show(first + this.hovered, 0);
    } else if (this.hoveredPage >= 0) {
      context.play('sys_ok');
      const page = this.hoveredPage;
      this.hovered = this.hoveredPage = -1;
      context.wait(
        GraphicsScreen.loadThumbnails(context, page).then((thumbnails) => {
          this.page = page;
          this.thumbnails = thumbnails;
        }),
      );
    }
    return null;
  }

  /** Shows the next variant the player has seen, or closes the picture after the last. */
  private show(index: number, from: number): void {
    const {context} = this;
    const {config, host} = context;
    const seen = (variant: number): number => config.pictureSeen(pictureIndex(index, variant));
    let variant = from;
    while (variant < PICTURE_VARIANTS && !seen(variant)) variant++;
    const name = this.pictures[index]![variant];
    if (!name) {
      this.hiding = new Stage(context, 500);
      return;
    }
    const folder = seen(variant) === 1 ? 'bgimage' : 'fgimage';
    context.wait(
      requirePicture(host, `${folder}/${name}`).then((image) => {
        context.crossfade(500);
        this.view = {index, variant, image, scroll: 0, direction: 0, scrolling: 0};
      }),
    );
  }

  private updateView(view: View, now: number): void {
    const {context} = this;
    const {input} = context;
    if (this.hiding) {
      if (!this.hiding.update(now)) return;
      this.hiding = this.view = null;
      return;
    }
    if (context.crossfading()) return;
    const wide = view.image.width > WIDTH;
    if (input.wheel) {
      view.direction = -Math.sign(input.wheel);
      view.scrolling = now + SCROLL_MS;
      input.clear();
    }
    let step = wide ? -input.panX : -input.panY;
    if (now < view.scrolling) step += view.direction * (wide ? SCROLL_X : SCROLL_Y);
    view.scroll = Math.min(room(view.image), Math.max(0, view.scroll + step));
    if (input.left) {
      input.clear();
      this.show(view.index, view.variant + 1);
    } else if (input.right) {
      input.clear();
      this.hiding = new Stage(context, 500);
    }
  }

  protected drawContents(): void {
    const {context, parts, alpha} = this;
    const first = PER_PAGE * this.page;
    PICTURE_AREAS.slice(0, this.pictures.length - first).forEach((area, i) => {
      const [x, y] = area;
      blit(context, parts, [x - 8, y - 8], 216, 136, 0, 0, alpha);
      if (!this.unlocked[first + i]) return;
      const {color, grey} = this.thumbnails;
      const picture = i === this.hovered ? color : grey;
      blit(context, picture, area, 200, 120, 200 * (i % 5), 120 * Math.floor(i / 5), alpha);
    });
    if (this.hoveredPage >= 0)
      blit(context, parts, pageArea(this.hoveredPage), 20, 20, 25 * this.hoveredPage, 140, alpha);
    blit(context, parts, pageArea(this.page), 20, 20, 25 * this.page, 140, alpha);
    this.drawExit();
    if (this.view) this.drawView(this.view, 255 - (this.hiding?.alpha ?? 0));
  }

  private drawView({image, scroll}: View, alpha: number): void {
    const {canvas} = this.context.host;
    const width = Math.min(WIDTH, image.width),
      height = Math.min(HEIGHT, image.height);
    if (width < WIDTH || height < HEIGHT) canvas.fill(0, alpha);
    blit(
      this.context,
      image,
      [Math.trunc((WIDTH - width) / 2), Math.trunc((HEIGHT - height) / 2)],
      width,
      height,
      image.width > WIDTH ? scroll : 0,
      image.width > WIDTH ? 0 : scroll,
      alpha,
    );
  }
}
