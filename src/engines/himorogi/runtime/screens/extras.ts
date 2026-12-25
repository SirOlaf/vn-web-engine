import {pictureIndex} from '../../config.js';
import type {ExtrasPage} from '../../revision.js';
import type {HimorogiImage} from '../host.js';
import {
  blit,
  PageScreen,
  screenPictures,
  type Rect,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const WIDTH = 200,
  HEIGHT = 120;
const CLOSE_AREA: Rect = [1194, 650, 1232, 683];

interface Entry {
  readonly page: ExtrasPage;
  readonly area: Rect;
  readonly at: readonly [x: number, y: number];
  readonly lit: readonly [x: number, y: number];
}

/** The menu of the extras (0x1002F930). */
export class ExtrasScreen extends PageScreen {
  readonly name = 'extras';
  private readonly entries: readonly Entry[];
  private hovered = -1;
  private closing = false;

  private constructor(
    context: ScreenContext,
    base: HimorogiImage,
    private readonly parts: HimorogiImage,
  ) {
    super(context, base, 1000, 1000);
    this.entries = context.revision.layout.extras.pages.map(({page, at, lit}) => ({
      page,
      at,
      lit,
      area: [at[0], at[1], at[0] + WIDTH, at[1] + HEIGHT],
    }));
  }

  static async load(context: ScreenContext): Promise<ExtrasScreen> {
    const [base, parts] = await screenPictures(
      context.host,
      'view_menu_base.png',
      'view_menu_p.png',
    );
    return new ExtrasScreen(context, base, parts);
  }

  /** 0x1002FA30: some pages have to be earned. */
  private isUnlocked(page: ExtrasPage): boolean {
    const {config, revision} = this.context;
    const unlock = revision.unlocks[page];
    if (unlock === 'pictures')
      return revision.pictures.every((row, i) =>
        row.every((name, j) => !name || config.pictureSeen(pictureIndex(i, j)) !== 0),
      );
    return !unlock || config.opens(unlock);
  }

  protected interact(): ScreenAction | null {
    const {context, entries} = this;
    const {input} = context;
    this.hovered = entries.findIndex(({area, page}) => input.inside(area) && this.isUnlocked(page));
    this.closing = input.inside(CLOSE_AREA);
    const {left, right} = input;
    if (!left && !right) return null;
    input.clear();
    if (left && this.hovered >= 0) {
      context.play('sys_ok');
      return {kind: 'open', screen: entries[this.hovered]!.page};
    }
    if (!right && !this.closing) return null;
    context.play(right ? 'sys_cancel' : 'sys_ok');
    return this.leave('title');
  }

  /** Below a page, no entry is lit. */
  cover(): void {
    this.hovered = -1;
    this.closing = false;
  }

  private drawClose(sourceY: number, opacity: number): void {
    const [x, , width, height] = this.context.revision.layout.extras.close;
    blit(this.context, this.parts, CLOSE_AREA, width, height, x, sourceY, opacity);
  }

  protected drawContents(): void {
    const {context, parts, alpha} = this;
    const {width, height, margin, close, pressedY} = context.revision.layout.extras;
    if (this.closing) this.drawClose(close[1], alpha);
    const hovered = this.entries[this.hovered];
    if (hovered) {
      const [x, y] = hovered.at;
      blit(context, parts, [x - margin, y - margin], width, height, ...hovered.lit, alpha);
    }
    if (this.flashing) this.drawClose(pressedY, this.flashAlpha);
  }
}
