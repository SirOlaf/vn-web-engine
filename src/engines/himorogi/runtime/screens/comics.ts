import type {ComicVoice} from '../../revision.js';
import type {HimorogiImage} from '../host.js';
import {GalleryScreen} from './gallery.js';
import {
  blit,
  hoveredArea,
  screenPicture,
  screenPictures,
  type Rect,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

/** Previous and next panel. */
const PANEL_AREAS: readonly Rect[] = [
  [546, 88, 598, 114],
  [684, 88, 736, 114],
];
const LAST_PANEL = 3,
  PANEL_WIDTH = 640,
  PANEL_HEIGHT = 360;

/** Four-panel comics (0x10030CF0), whose characters speak in some volumes (0x10035570 of Automne). */
export class ComicsScreen extends GalleryScreen {
  readonly name = 'comics';
  private readonly names: readonly Rect[];
  private comic = -1;
  private picture: HimorogiImage | null = null;
  private panel = 0;
  private hovered = -1;
  private hoveredPanel = -1;

  private constructor(context: ScreenContext, base: HimorogiImage, parts: HimorogiImage) {
    const {comics} = context.revision.layout;
    super(context, base, parts, comics);
    this.names = comics.tops.map((y) => [51, y, 279, y + 32]);
  }
  static async load(context: ScreenContext): Promise<ComicsScreen> {
    const [base, parts] = await screenPictures(
      context.host,
      'view_yonkoma.png',
      'view_yonkoma_p.png',
    );
    return new ComicsScreen(context, base, parts);
  }

  /** What can be heard in the panel that is shown. */
  private get voices(): readonly ComicVoice[] {
    return this.context.revision.comicVoices?.[this.comic]?.[this.panel] ?? [];
  }

  protected interact(): ScreenAction | null {
    const {context} = this;
    const {input} = context;
    this.hovered = hoveredArea(input, this.names);
    if (this.hovered === this.comic) this.hovered = -1;
    this.hoveredPanel = hoveredArea(input, PANEL_AREAS);
    if (!this.picture || this.panel === (this.hoveredPanel === 0 ? 0 : LAST_PANEL))
      this.hoveredPanel = -1;
    if (this.updateExit() || !input.left) return null;
    const spoken = this.voices.find(({area}) => input.inside(area));
    input.clear();
    if (this.hovered >= 0) {
      context.voice.stop();
      context.play('sys_ok');
      context.wait(this.open(this.hovered));
    } else if (spoken) context.voice.say(spoken.voice);
    else if (this.hoveredPanel >= 0) {
      context.voice.stop();
      context.play('sys_ok');
      this.panel += this.hoveredPanel === 0 ? -1 : 1;
    }
    return null;
  }
  private async open(comic: number): Promise<void> {
    this.picture = await screenPicture(this.context.host, `view_yonkoma0${comic + 1}.png`);
    this.comic = comic;
    this.panel = 0;
  }
  protected override leave(destination: 'close' | 'title'): null {
    this.context.voice.stop();
    return super.leave(destination);
  }

  protected drawContents(): void {
    const {context, parts, alpha} = this;
    this.drawName(this.hovered);
    if (context.revision.layout.comics.marksOpen) this.drawName(this.comic);
    if (this.hoveredPanel >= 0) {
      const {turns, turnMargin} = context.revision.layout.comics;
      const [left, top] = PANEL_AREAS[this.hoveredPanel]!;
      const [x, y, width, height] = turns[this.hoveredPanel]!;
      const at = [left - turnMargin, top - turnMargin] as const;
      blit(context, parts, at, width, height, x, y, alpha);
    }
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
  /** Lights up the name of a comic. */
  private drawName(comic: number): void {
    const area = this.names[comic];
    if (!area) return;
    const {context, parts, alpha} = this;
    const {perColumn} = context.revision.layout.comics;
    const [x, y] = area;
    const sourceX = 244 * Math.floor(comic / perColumn),
      sourceY = 55 * (comic % perColumn);
    blit(context, parts, [x - 8, y - 8], 244, 48, sourceX, sourceY, alpha);
  }
}
