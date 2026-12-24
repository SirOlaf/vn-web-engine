import type {BacklogLine} from '../../save-data.js';
import {isOptionLine, type Backlog} from '../backlog.js';
import type {HimorogiImage, HimorogiTextLayer} from '../host.js';
import {layoutLine, MessageLayout, RUBY_SIZE} from '../text-layout.js';
import {
  blit,
  hoveredArea,
  PageScreen,
  screenPicture,
  type Rect,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const ROWS = 3,
  ROW_HEIGHT = 187,
  ROW_X = 280,
  ROW_Y = 45;
/** Position of a message in its row. */
const TEXT_X = 56,
  TEXT_Y = 42;
const OPTION_COLOR = 0xff00f0;
const VOICE_AREAS = Array.from({length: ROWS}, (_, i): Rect => {
  const y = 55 + ROW_HEIGHT * i;
  return [216, y, 246, y + 30];
});
/** Buttons that scroll: by a page up, a line up, a line down and a page down. */
const SCROLL_AREAS: readonly Rect[] = [458, 498, 538, 578].map((y) => [1210, y, 1237, y + 27]);
const SCROLL_LINES = [-ROWS, -1, 1, ROWS] as const;
const CLOSE_AREA: Rect = [1205, 649, 1242, 684];

/** The latest messages, three at a time (0x10001300). */
export class BacklogScreen extends PageScreen {
  readonly name = 'backlog';
  private readonly lines: readonly BacklogLine[];
  private readonly rows: readonly HimorogiTextLayer[];
  private readonly ruby: HimorogiTextLayer;
  private top: number;
  private hovered = -1;
  private hoveredVoice = -1;
  private closing = false;

  private constructor(
    context: ScreenContext,
    base: HimorogiImage,
    private readonly parts: HimorogiImage,
    backlog: Backlog,
    private readonly playVoice: (line: BacklogLine) => void,
  ) {
    super(context, base, 1000, 1000);
    this.lines = backlog.lines;
    this.rows = Array.from({length: ROWS}, () => context.host.createTextLayer(680, ROW_HEIGHT));
    this.ruby = context.host.createTextLayer(1280, 720);
    // The message on screen is left out.
    this.top = this.lastTop;
    this.write();
    context.voice.stop();
  }

  static async load(
    context: ScreenContext,
    backlog: Backlog,
    playVoice: (line: BacklogLine) => void,
  ): Promise<BacklogScreen> {
    const [base, parts] = await Promise.all([
      screenPicture(context.host, 'backlog_base.png'),
      screenPicture(context.host, 'backlog_p.png'),
    ]);
    return new BacklogScreen(context, base, parts, backlog, playVoice);
  }

  private get lastTop(): number {
    return Math.max(0, this.lines.length - ROWS - 1);
  }

  private write(): void {
    this.ruby.clear();
    this.rows.forEach((layer, row) => {
      layer.clear();
      const line = this.lines[this.top + row];
      if (!line) return;
      if (isOptionLine(line)) {
        const {length} = line.text;
        const x = (length % 4 ? 338 : 350) - 24 * Math.trunc(length / 4);
        for (const glyph of layoutLine(line.text, x, 64)) layer.add(glyph, OPTION_COLOR);
        return;
      }
      for (const glyph of layoutLine(line.name, 16, 8)) layer.add(glyph, 0);
      for (const {x, y, ...glyph} of new MessageLayout(line.text, false).rest()) {
        const left = x + TEXT_X,
          top = y + TEXT_Y;
        if (glyph.size === RUBY_SIZE)
          this.ruby.add({...glyph, x: left + ROW_X, y: top + ROW_Y + ROW_HEIGHT * row}, 0);
        else layer.add({...glyph, x: left, y: top}, 0);
      }
    });
  }

  protected interact(): ScreenAction | null {
    const {context} = this;
    const {input} = context;
    this.hovered = this.lines.length > ROWS + 1 ? hoveredArea(input, SCROLL_AREAS) : -1;
    this.hoveredVoice = hoveredArea(input, VOICE_AREAS);
    this.closing = input.inside(CLOSE_AREA);
    const wheel = -Math.sign(input.wheel);
    if (wheel) this.scroll(wheel);
    else if (input.left) {
      const line = this.lines[this.top + this.hoveredVoice];
      input.clear();
      if (this.hovered >= 0) this.scroll(SCROLL_LINES[this.hovered]!);
      else if (this.hoveredVoice >= 0 && line?.voice) this.playVoice(line);
      else if (this.closing) return this.cancel();
    } else if (input.right) {
      input.clear();
      return this.cancel();
    }
    return null;
  }
  private scroll(lines: number): void {
    this.context.input.clear();
    const top = Math.min(this.lastTop, Math.max(0, this.top + lines));
    if (top === this.top) return;
    this.context.play('sys_ok');
    this.top = top;
    this.write();
  }
  private cancel(): null {
    this.context.play('sys_cancel');
    this.context.voice.stop();
    return this.leave('close');
  }

  protected drawContents(): void {
    const {context, parts, alpha} = this;
    if (this.hovered >= 0)
      blit(context, parts, SCROLL_AREAS[this.hovered]!, 27, 27, 0, 27 * this.hovered, alpha);
    if (this.closing) blit(context, parts, CLOSE_AREA, 37, 35, 30, 60, alpha);
    this.rows.forEach((layer, row) => {
      blit(context, layer, [ROW_X, ROW_Y + ROW_HEIGHT * row], 680, ROW_HEIGHT, 0, 0, alpha);
      if (!this.lines[this.top + row]?.voice) return;
      blit(context, parts, VOICE_AREAS[row]!, 30, 30, 30, 0, alpha);
      // The lit picture only has the middle of the button.
      if (row === this.hoveredVoice) blit(context, parts, VOICE_AREAS[row]!, 30, 30, 30, 30, alpha);
    });
    blit(context, this.ruby, [0, 0], 1280, 720, 0, 0, alpha);
    if (this.flashing) blit(context, parts, CLOSE_AREA, 37, 35, 30, 96, this.flashAlpha);
  }
}
