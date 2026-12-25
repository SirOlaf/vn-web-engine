import type {ScenarioState, SaveState} from '../../save-data.js';
import type {HimorogiImage} from '../host.js';
import {Notice, QUICK_LOADING} from '../notice.js';
import {ANSWERS, drawAnswer, drawQuestion} from './confirm.js';
import {
  flash,
  hoveredArea,
  Stage,
  type Screen,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const LOAD_CROSSFADE = 500;
const BLACK = 1000;

/** Black comes over the screen, and goes from the scene that was loaded (0x10030850 of Hiver). */
export class LoadBehindBlack implements Screen {
  readonly name = 'load-behind-black';
  /** The scene of the save is there. */
  private loaded = false;
  private stage: Stage;

  constructor(
    private readonly context: ScreenContext,
    private readonly state: ScenarioState,
  ) {
    this.stage = new Stage(context, BLACK);
  }

  update(now: number): ScreenAction | null {
    if (!this.stage.update(now)) return null;
    if (this.loaded) return {kind: 'close'};
    this.loaded = true;
    this.stage = new Stage(this.context, BLACK);
    return {kind: 'restore', state: this.state, immediate: true};
  }
  draw(): void {
    const {alpha} = this.stage;
    this.context.host.canvas.fill(0, this.loaded ? 255 - alpha : alpha);
  }
}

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
    else if (this.hovered === 0) {
      return {kind: 'restore', state: this.state, crossfade: LOAD_CROSSFADE};
    } else {
      this.phase = 'close';
      this.stage = new Stage(context, 500);
    }
    return null;
  }

  draw(): void {
    const {context, parts, phase, stage} = this;
    const alpha = phase === 'open' ? stage.alpha : phase === 'close' ? 255 - stage.alpha : 255;
    drawQuestion(context, parts, [321, 101], 170, alpha);
    if (this.hovered < 0 || phase === 'close') return;
    if (phase === 'chosen') drawAnswer(context, parts, this.hovered, 325, 0, flash(stage.progress));
    else drawAnswer(context, parts, this.hovered, 240, 0, alpha);
  }
}

/** Shows that the quick save is being loaded, and loads it (0x1002BA10 of Automne). */
export class QuickLoadNotice implements Screen {
  readonly name = 'quick-load';
  private readonly notice: Notice;

  constructor(
    private readonly context: ScreenContext,
    /** `q_save_menu.png`. */
    private readonly parts: HimorogiImage,
    private readonly state: SaveState,
    now: number,
  ) {
    this.notice = new Notice(QUICK_LOADING, context.revision.layout.noticeStay);
    this.notice.show(now);
  }

  update(now: number): ScreenAction | null {
    this.notice.update(now);
    if (this.notice.shown) return null;
    const {context} = this;
    context.input.clear();
    return {
      kind: 'restore',
      state: this.state,
      crossfade: context.revision.layout.loadsBehindBlack ? undefined : LOAD_CROSSFADE,
    };
  }
  draw(): void {
    this.notice.draw(this.context.host.canvas, this.parts);
  }
}

/** The scenario stands still until the save has faded in, which the player can hurry (0x1002AEA0). */
export class QuickLoadFade implements Screen {
  readonly name = 'quick-load';

  constructor(private readonly context: ScreenContext) {}

  update(): ScreenAction | null {
    if (this.context.crossfading()) return null;
    this.context.input.clear();
    return {kind: 'close'};
  }
  draw(): void {}
}
