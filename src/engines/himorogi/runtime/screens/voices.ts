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

const AREAS = Array.from({length: 8}, (_, i): Rect => {
  const x = 231 * (i % 4) + 194,
    y = 180 * Math.floor(i / 4) + 158;
  return [x, y, x + 200, y + 120];
});

/** Comments of the cast (0x10032FD0). */
export class VoicesScreen extends GalleryScreen {
  readonly name = 'voices';
  private hovered = -1;
  /** The comment played last, which stays marked. */
  private selected = -1;

  private constructor(context: ScreenContext, base: HimorogiImage, parts: HimorogiImage) {
    super(context, base, parts, {title: [0, 280], close: [120, 280]}, false);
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
    this.hovered = hoveredArea(input, AREAS);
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
    if (hovered >= 0) {
      const [x, y] = AREAS[hovered]!;
      const sourceY = 138 * Math.floor(hovered / 4);
      blit(context, parts, [x - 9, y - 9], 218, 138, 218 * (hovered % 4), sourceY, alpha);
    }
    this.drawExit();
    if (selected < 0) return;
    const [x, y] = AREAS[selected]!;
    blit(context, parts, [x + 76, y + 32], 50, 52, 170, 280, alpha);
  }
}
