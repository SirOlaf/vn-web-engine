import type {HimorogiImage} from '../host.js';
import {blit, chooseButton, Stage, type Rect, type ScreenContext} from './screen.js';

/** Yes and no, in the same places below every question. */
export const ANSWERS: readonly Rect[] = [
  [527, 379, 598, 413],
  [682, 379, 753, 413],
];
/** The answer the right button gives. */
export const NO = 1;

/** Draws a question over the dimmed screen; `dim` is where its picture has the dark colour. */
export function drawQuestion(
  context: ScreenContext,
  panel: HimorogiImage,
  [dimX, dimY]: readonly [number, number],
  sourceY: number,
  alpha: number,
): void {
  context.host.canvas.draw(panel, 0, 0, 1280, 720, dimX, dimY, 62, 62, alpha);
  blit(context, panel, [380, 260], 520, 208, 0, sourceY, alpha);
}
/** Draws a lit or pressed answer; the picture of "no" is below the one of "yes". */
export function drawAnswer(
  context: ScreenContext,
  parts: HimorogiImage,
  answer: number,
  sourceX: number,
  sourceY: number,
  alpha: number,
): void {
  const [x, y] = ANSWERS[answer]!;
  blit(context, parts, [x - 7, y - 7], 85, 48, sourceX, sourceY + 48 * answer, alpha);
}

/**
 * The question of the save and load screens: it fades in over the dimmed screen, and the answer
 * lights up while it fades out (0x10015FE0).
 */
export class ConfirmDialog {
  private phase: 'open' | 'active' | 'close' = 'open';
  private stage: Stage;
  private hovered = -1;
  private alpha = 0;

  constructor(private readonly context: ScreenContext) {
    this.stage = new Stage(context, 500);
  }

  /** The answer was yes. */
  get accepted(): boolean {
    return this.hovered === 0;
  }

  /** Reports a yes when it is given, and the end of the fade that follows either answer. */
  update(now: number): 'yes' | 'closed' | null {
    const {context} = this;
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
    const {hovered, chosen} = chooseButton(context, ANSWERS, NO);
    this.hovered = hovered;
    if (!chosen) return null;
    this.phase = 'close';
    this.stage = new Stage(context, 500);
    return this.accepted ? 'yes' : null;
  }

  /** Draws the question at `questionY` of `s_l_panel.png`. */
  draw(panel: HimorogiImage, questionY: number): void {
    const {context, alpha} = this;
    drawQuestion(context, panel, [301, 421], questionY, alpha);
    if (this.phase === 'open' || this.hovered < 0) return;
    const {activeX, closeX} = context.revision.layout.slotConfirm;
    const sourceX = this.phase === 'close' ? closeX : activeX;
    if (sourceX !== null) drawAnswer(context, panel, this.hovered, sourceX, 420, alpha);
  }
}
