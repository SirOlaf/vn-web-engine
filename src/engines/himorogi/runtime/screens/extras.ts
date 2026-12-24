import type {HimorogiImage} from '../host.js';
import {
  blit,
  hoveredArea,
  PageScreen,
  screenPicture,
  type Rect,
  type ScreenAction,
  type ScreenContext,
  type ScreenName,
} from './screen.js';

const ENTRIES: readonly {readonly screen: ScreenName; readonly area: Rect}[] = (
  ['graphics', 'music', 'voices', 'comics', 'endings'] as const
).map((screen, i) => ({screen, area: [78 + 231 * i, 248, 278 + 231 * i, 368]}));
const CLOSE_AREA: Rect = [1194, 650, 1232, 683];
/** Clear flags of the endings; the last one belongs to the final route. */
const ENDINGS = [1, 2, 3, 4, 5, 6, 7];

/** The menu of the extras (0x1002F930). */
export class ExtrasScreen extends PageScreen {
  readonly name = 'extras';
  private hovered = -1;
  private closing = false;

  private constructor(
    context: ScreenContext,
    base: HimorogiImage,
    private readonly parts: HimorogiImage,
  ) {
    super(context, base, 1000, 1000);
  }

  static async load(context: ScreenContext): Promise<ExtrasScreen> {
    const [base, parts] = await Promise.all([
      screenPicture(context.host, 'view_menu_base.png'),
      screenPicture(context.host, 'view_menu_p.png'),
    ]);
    return new ExtrasScreen(context, base, parts);
  }

  /** 0x1002FA30: some entries have to be earned. */
  private isUnlocked(screen: ScreenName): boolean {
    const {config, revision} = this.context;
    switch (screen) {
      case 'music':
        return config.isCleared(ENDINGS.at(-1)!);
      case 'voices':
        return revision.pictures.every((row, i) =>
          row.every((name, j) => !name || config.pictureSeen(i * 10 + j) !== 0),
        );
      case 'comics':
        return ENDINGS.every((flag) => config.isCleared(flag));
      default:
        return true;
    }
  }

  protected interact(): ScreenAction | null {
    const {context} = this;
    const {input} = context;
    this.hovered = ENTRIES.findIndex(
      ({screen, area}) => input.inside(area) && this.isUnlocked(screen),
    );
    this.closing = input.inside(CLOSE_AREA);
    const {left, right} = input;
    if (!left && !right) return null;
    input.clear();
    if (left && this.hovered >= 0) {
      context.play('sys_ok');
      return {kind: 'open', screen: ENTRIES[this.hovered]!.screen};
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

  protected drawContents(): void {
    const {context, parts, alpha} = this;
    if (this.closing) blit(context, parts, CLOSE_AREA, 37, 35, 1220, 0, alpha);
    const entry = ENTRIES[this.hovered];
    if (entry) {
      const [x, y] = entry.area;
      blit(context, parts, [x - 9, y - 9], 218, 138, 218 * this.hovered, 0, alpha);
    }
    if (this.flashing) blit(context, parts, CLOSE_AREA, 37, 35, 1220, 36, this.flashAlpha);
  }
}
