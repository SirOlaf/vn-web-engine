import type {HimorogiImage} from '../host.js';
import {GalleryScreen} from './gallery.js';
import {
  blit,
  hoveredArea,
  screenPictures,
  type Rect,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

/** Comments of the cast (0x10032FD0). */
export class VoicesScreen extends GalleryScreen {
  readonly name = 'voices';
  private readonly pictures: readonly Rect[];
  private hovered = -1;
  /** The comment played last, which stays marked. */
  private selected = -1;

  private constructor(context: ScreenContext, base: HimorogiImage, parts: HimorogiImage) {
    const {comments} = context.revision.layout;
    super(context, base, parts, comments, false);
    const {places, width, height} = comments;
    this.pictures = places.map(([x, y]) => [x, y, x + width, y + height]);
  }
  static async load(context: ScreenContext): Promise<VoicesScreen> {
    const [base, parts] = await screenPictures(context.host, 'view_voice.png', 'view_voice_p.png');
    return new VoicesScreen(context, base, parts);
  }

  /** A comment plays on until the page is gone (0x10032EB0). */
  override update(now: number): ScreenAction | null {
    const action = super.update(now);
    if (action) this.context.voice.stop();
    return action;
  }

  protected interact(): ScreenAction | null {
    const {context} = this;
    const {input, voice} = context;
    if (voice.ended()) voice.stop();
    this.hovered = hoveredArea(input, this.pictures);
    if (this.updateExit() || !input.left) return null;
    input.clear();
    if (this.hovered < 0) return null;
    this.selected = this.hovered;
    context.play('sys_ok');
    voice.play(context.revision.comments[this.selected]!, context.config.allVoicesVolume);
    return null;
  }

  protected drawContents(): void {
    const {context, parts, alpha, hovered, selected} = this;
    const {lit, mark} = context.revision.layout.comments;
    if (hovered >= 0) {
      const [x, y] = this.pictures[hovered]!;
      const {width, height, margin} = lit;
      const sourceX = 218 * (hovered % 4),
        sourceY = 138 * Math.floor(hovered / 4);
      blit(context, parts, [x - margin, y - margin], width, height, sourceX, sourceY, alpha);
    }
    this.drawExit();
    if (selected < 0) return;
    const [x, y] = this.pictures[selected]!;
    blit(context, parts, [x + 76, y + 32], 50, 52, ...mark, alpha);
  }
}
