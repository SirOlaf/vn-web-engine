import type {HimorogiImage} from '../host.js';
import {
  blit,
  blitWhole,
  hoveredArea,
  screenPicture,
  Stage,
  type Rect,
  type Screen,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const FADE = 800;
const TITLE = 0,
  QUIT = 1,
  CANCEL = 2,
  NO = 1;
/** Return to the title, end the game, cancel. */
const CHOICES: readonly Rect[] = [
  [468, 317, 690, 349],
  [468, 381, 690, 413],
  [738, 381, 827, 413],
];
/** Size of the button pictures, which are 46 pixels apart. */
const CHOICE_WIDTHS = [236, 236, 103] as const;
const ANSWERS: readonly Rect[] = [
  [527, 379, 598, 413],
  [682, 379, 753, 413],
];

interface Pictures {
  readonly base: HimorogiImage;
  readonly menu: HimorogiImage;
  readonly title: HimorogiImage;
  readonly quit: HimorogiImage;
  readonly parts: HimorogiImage;
}

type Phase =
  /** The menu fades in, is used, and fades out towards a question or the game. */
  | 'open'
  | 'menu'
  | 'chosen'
  | 'cancel'
  /** The question fades in, is used, and fades out towards the menu or the exit. */
  | 'ask'
  | 'question'
  | 'refused'
  | 'accepted'
  | 'quit';

/** Asks whether to return to the title or to end the game (0x10008800). */
export class ExitScreen implements Screen {
  readonly name = 'exit';
  private phase: Phase = 'open';
  private stage: Stage;
  /** The button under the pointer, which stays lit while its menu fades out. */
  private hovered = -1;
  private choice = -1;

  private constructor(
    private readonly context: ScreenContext,
    private readonly pictures: Pictures,
  ) {
    this.stage = new Stage(context, FADE);
  }

  static async load(context: ScreenContext): Promise<ExitScreen> {
    const picture = (name: string) => screenPicture(context.host, name);
    const [base, menu, title, quit, parts] = await Promise.all([
      picture('exit_base.png'),
      picture('exit_01_base.png'),
      picture('exit_03_base.png'),
      picture('exit_02_base.png'),
      picture('exit_p.png'),
    ]);
    return new ExitScreen(context, {base, menu, title, quit, parts});
  }

  private enter(phase: Phase, duration = FADE, hurry = true): null {
    this.phase = phase;
    this.stage = new Stage(this.context, duration, hurry);
    return null;
  }

  update(now: number): ScreenAction | null {
    const {input} = this.context;
    if (this.phase === 'menu') {
      this.hovered = hoveredArea(input, CHOICES);
      if (input.right) this.hovered = CANCEL;
      else if (!input.left) return null;
      input.clear();
      if (this.hovered < 0) return null;
      this.choice = this.hovered;
      this.context.play(this.choice === CANCEL ? 'sys_cancel' : 'sys_ok');
      return this.enter(this.choice === CANCEL ? 'cancel' : 'chosen');
    }
    if (this.phase === 'question') {
      this.hovered = hoveredArea(input, ANSWERS);
      if (input.right) this.hovered = NO;
      else if (!input.left) return null;
      input.clear();
      if (this.hovered < 0) return null;
      this.context.play(this.hovered === NO ? 'sys_cancel' : 'sys_ok');
      if (this.hovered === NO) return this.enter('refused');
      return this.choice === QUIT ? this.enter('quit', 2000, false) : this.enter('accepted');
    }
    if (!this.stage.update(now)) return null;
    switch (this.phase) {
      case 'open':
        this.phase = 'menu';
        return null;
      case 'chosen':
        this.hovered = -1;
        return this.enter('ask');
      case 'ask':
        this.phase = 'question';
        return null;
      case 'refused':
        this.hovered = -1;
        return this.enter('open');
      case 'cancel':
        return {kind: 'close'};
      case 'accepted':
        return {kind: 'title', opening: true, duration: 1000};
      default:
        return {kind: 'quit'};
    }
  }

  draw(): void {
    const {context, phase, pictures} = this;
    const {alpha} = this.stage;
    const asking = ['ask', 'question', 'refused', 'accepted', 'quit'].includes(phase);
    const reopening = phase === 'open' && this.choice >= 0;
    const base = phase === 'cancel' ? 255 - alpha : phase === 'open' && !reopening ? alpha : 255;
    blitWhole(context, pictures.base, 0, 0, base);
    const fadesOut = ['chosen', 'cancel', 'refused', 'accepted'].includes(phase);
    const fadesIn = phase === 'open' || phase === 'ask';
    const panel = fadesOut ? 255 - alpha : fadesIn ? alpha : 255;
    const question = this.choice === TITLE ? pictures.title : pictures.quit;
    if (phase !== 'quit') {
      blitWhole(context, asking ? question : pictures.menu, 380, 260, panel);
      if (this.hovered >= 0 && !fadesIn) this.drawButton(asking, fadesOut, panel);
    }
    if (phase === 'accepted' || phase === 'quit') context.host.canvas.fill(0, alpha);
  }

  private drawButton(asking: boolean, pressed: boolean, alpha: number): void {
    const {context, hovered, pictures} = this;
    const {parts} = pictures;
    const [x, y] = (asking ? ANSWERS : CHOICES)[hovered]!;
    const at = [x - 7, y - 7] as const;
    if (asking) blit(context, parts, at, 85, 48, pressed ? 85 : 0, 138 + 48 * hovered, alpha);
    else {
      const width = CHOICE_WIDTHS[hovered]!;
      blit(context, parts, at, width, 46, pressed ? width : 0, 46 * hovered, alpha);
    }
  }
}
