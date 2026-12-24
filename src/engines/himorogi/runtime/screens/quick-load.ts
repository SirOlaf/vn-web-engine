import type {SaveState} from '../../save-data.js';
import type {HimorogiImage} from '../host.js';
import {
  blit,
  flash,
  hoveredArea,
  Stage,
  type Rect,
  type Screen,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const ANSWERS: readonly Rect[] = [
  [527, 379, 598, 413],
  [682, 379, 753, 413],
];

/** Asks before the quick save is loaded (0x1002AEA0). */
export class QuickLoadPrompt implements Screen {
  readonly name = 'quick-load';
  private phase: 'open' | 'active' | 'chosen' | 'close' = 'open';
  private stage: Stage;
  private hovered = -1;

  constructor(
    private readonly context: ScreenContext,
    /** `q_save_menu.png`. */
    private readonly parts: HimorogiImage,
    private readonly state: SaveState,
  ) {
    this.stage = new Stage(context, 500);
  }

  update(now: number): ScreenAction | null {
    const {context} = this;
    const {input} = context;
    if (this.phase === 'active') {
      this.hovered = hoveredArea(input, ANSWERS);
      if (input.right) this.hovered = 1;
      else if (!input.left || this.hovered < 0) return null;
      input.clear();
      context.play(this.hovered === 0 ? 'sys_ok' : 'sys_cancel');
      this.phase = 'chosen';
      this.stage = new Stage(context, 750);
      return null;
    }
    if (!this.stage.update(now)) return null;
    if (this.phase === 'open') this.phase = 'active';
    else if (this.phase === 'close') return {kind: 'close'};
    else if (this.hovered === 0) return {kind: 'restore', state: this.state, crossfade: 500};
    else {
      this.phase = 'close';
      this.stage = new Stage(context, 500);
    }
    return null;
  }

  draw(): void {
    const {context, parts, phase, stage} = this;
    const alpha = phase === 'open' ? stage.alpha : phase === 'close' ? 255 - stage.alpha : 255;
    context.host.canvas.draw(parts, 0, 0, 1280, 720, 321, 101, 62, 62, alpha);
    blit(context, parts, [380, 260], 520, 208, 0, 170, alpha);
    if (this.hovered < 0 || phase === 'close') return;
    const [x, y] = ANSWERS[this.hovered]!;
    const pressed = phase === 'chosen';
    const opacity = pressed ? flash(stage.progress) : alpha;
    blit(context, parts, [x - 7, y - 7], 85, 48, pressed ? 325 : 240, 48 * this.hovered, opacity);
  }
}
