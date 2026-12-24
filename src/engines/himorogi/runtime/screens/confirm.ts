import type {HimorogiImage} from '../host.js';
import {blit, hoveredArea, Stage, type Rect, type ScreenContext} from './screen.js';

const ANSWERS: readonly Rect[] = [
  [527, 379, 598, 413],
  [682, 379, 753, 413],
];

/**
 * The question of the save and load screens: it fades in over the dimmed screen, and the answer
 * lights up while it fades out (0x10015FE0).
 */
export class ConfirmDialog {
  accepted = false;
  private phase: 'open' | 'active' | 'close' = 'open';
  private stage: Stage;
  private hovered = -1;
  private alpha = 0;

  constructor(private readonly context: ScreenContext) {
    this.stage = new Stage(context, 500);
  }

  /** Reports the answer when it is given, and the end of the fade that follows. */
  update(now: number): 'yes' | 'no' | 'closed' | null {
    const {context} = this;
    const {input} = context;
    if (this.phase === 'open') {
      const done = this.stage.update(now);
      this.alpha = this.stage.alpha;
      if (done) this.phase = 'active';
      return null;
    }
    if (this.phase === 'close') {
      const done = this.stage.update(now);
      this.alpha = 255 - this.stage.alpha;
      return done ? 'closed' : null;
    }
    this.hovered = hoveredArea(input, ANSWERS);
    if (input.right) this.hovered = 1;
    else if (!input.left) return null;
    input.clear();
    if (this.hovered < 0) return null;
    this.accepted = this.hovered === 0;
    context.play(this.accepted ? 'sys_ok' : 'sys_cancel');
    this.phase = 'close';
    this.stage = new Stage(context, 500);
    return this.accepted ? 'yes' : 'no';
  }

  /** Draws the question at `questionY` and the answers at `answersY` of a panel picture. */
  draw(
    panel: HimorogiImage,
    questionY: number,
    answersY: number,
    [dimX, dimY]: readonly [number, number],
  ): void {
    const {context, alpha} = this;
    context.host.canvas.draw(panel, 0, 0, 1280, 720, dimX, dimY, 62, 62, alpha);
    blit(context, panel, [380, 260], 520, 208, 0, questionY, alpha);
    if (this.phase === 'open' || this.hovered < 0) return;
    const [x, y] = ANSWERS[this.hovered]!;
    const source = this.phase === 'close' ? 85 : 0;
    blit(context, panel, [x - 7, y - 7], 85, 48, source, answersY + 48 * (this.hovered + 1), alpha);
  }
}
