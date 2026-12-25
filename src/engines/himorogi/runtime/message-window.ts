import type {HimorogiConfig} from '../config.js';
import type {HimorogiRevision, WindowButton, WindowCommand} from '../revision.js';
import type {ChoicePictures} from './choice.js';
import {
  loadPicture,
  requirePicture,
  type HimorogiHost,
  type HimorogiImage,
  type HimorogiTextLayer,
} from './host.js';
import type {HimorogiInput} from './input.js';
import {layoutLine, LINE_PITCH, MessageLayout, RUBY_SIZE, type PlacedGlyph} from './text-layout.js';

/** A window style that shows nothing but its buttons, without the one that hides it. */
const BUTTONS_ONLY = 2;
/** From the button that hides the window to the next one. */
const HIDE_WIDTH = 20;
const WAIT_FRAMES = 29,
  WAIT_FRAME_MS = 50;
const VERTICAL_START = 1200;
/** Room beside the normal window's text for ruby that is wider than the first word of a line. */
const RUBY_MARGIN = RUBY_SIZE;

interface Pictures extends ChoicePictures {
  frame: HimorogiImage;
  menu: HimorogiImage;
  notices: HimorogiImage;
  gauge: HimorogiImage;
  wait: HimorogiImage;
}

/** The message window, its text, its buttons and the lily gauge (0x1001FCA0, 0x10020EE0). */
export class MessageWindow {
  shown = false;
  /** Window opacity during a fade, 0 to 255. */
  fade: number | null = null;
  private pictures: Pictures | null = null;
  private background: HimorogiImage | null = null;
  /** 0 is the normal window, 1 a page of vertical text, and 2 only has buttons. */
  private style = 0;
  /** Created by `select`, in the size of the style. */
  private text!: HimorogiTextLayer;
  private readonly ruby: HimorogiTextLayer;
  private readonly speaker: HimorogiTextLayer;
  private pageX = VERTICAL_START;
  /** Messages on the page of vertical text. */
  private page: Uint8Array[] = [];
  private hovered: WindowButton | null = null;
  private buttonsDrawn = false;
  private gaugeIndex = 0;
  private gaugeAnimation: {kind: number; started: number} | null = null;
  private end = {x: 0, y: 0};

  constructor(
    private readonly host: HimorogiHost,
    private readonly config: HimorogiConfig,
    private readonly revision: HimorogiRevision,
  ) {
    // Ruby above the first line lies outside the text layer.
    this.ruby = host.createTextLayer(1280, 720);
    this.speaker = host.createTextLayer(640, 200);
  }

  /** Loads the pictures of every style. `select` has to follow before the window is used. */
  async load(): Promise<void> {
    const image = (name: string) => requirePicture(this.host, `system/${name}.png`);
    const [frame, menu, notices, gauge, wait, select, flower] = await Promise.all([
      image('window_frame'),
      image('window_menu'),
      image('q_save_menu'),
      image('lily_gauge'),
      image('click_wait'),
      image('select_p'),
      image('flower'),
    ]);
    this.pictures = {frame, menu, notices, gauge, wait, select, flower};
  }
  get windowStyle(): number {
    return this.style;
  }
  /** The style has a button to hide the window. */
  get hides(): boolean {
    return this.style !== BUTTONS_ONLY;
  }
  /** How many messages are on the page of vertical text. */
  get pageMessages(): number {
    return this.page.length;
  }
  /** `q_save_menu.png`, which also holds the quick-load question. */
  get noticePicture(): HimorogiImage {
    return this.pictures!.notices;
  }
  /** Pictures the choice screen shares. */
  get choicePictures(): ChoicePictures {
    return this.pictures!;
  }

  /** Opcode B6 (0x1001F480). */
  async select(style: number): Promise<void> {
    this.background =
      style === BUTTONS_ONLY
        ? null
        : await loadPicture(this.host, `system/window${style || ''}.png`);
    this.style = style;
    this.text = style ? this.host.createTextLayer(1280, 720) : this.host.createTextLayer(640, 200);
    this.clearPage();
  }

  /** Hides the window and forgets its text. */
  reset(): void {
    this.shown = false;
    this.buttonsDrawn = false;
    this.fade = null;
    this.gaugeAnimation = null;
    this.hovered = null;
  }

  /** Opcode 4C: removes the text and starts a new page. */
  clearPage(): void {
    this.clearText();
    this.pageX = VERTICAL_START;
    this.page = [];
  }
  clearText(): void {
    this.text.clear();
    this.ruby.clear();
    this.speaker.clear();
    this.end = {x: 0, y: 0};
  }

  beginMessage(message: Uint8Array, name: Uint8Array): MessageLayout {
    const {extraHanging, layout} = this.revision;
    if (this.style) {
      this.page.push(message);
      return new MessageLayout(message, extraHanging, {x: this.pageX, top: layout.pageTop});
    }
    this.clearText();
    this.writeName(name);
    return new MessageLayout(message, extraHanging);
  }
  write(glyphs: readonly PlacedGlyph[]): void {
    for (const glyph of glyphs)
      if (glyph.size === RUBY_SIZE)
        // The ruby layer of the normal window starts above the text and to the left of it.
        this.ruby.add(
          glyph.vertical ? glyph : {...glyph, x: glyph.x + RUBY_MARGIN, y: glyph.y + RUBY_SIZE},
          0,
        );
      else {
        this.text.add(glyph, 0);
        this.end = {x: glyph.x, y: glyph.y + (glyph.vertical ? glyph.size : 0)};
      }
  }
  /** Shows a complete message, as behind a choice (0x10029E20). */
  showText(message: Uint8Array, name: Uint8Array): void {
    this.clearText();
    this.writeName(name);
    this.write(new MessageLayout(message, this.revision.extraHanging).rest());
  }
  /**
   * Shows the messages of a loaded save again; returns the layout of the latest. The name is two
   * pixels lower until the next message, as in the original (0x1002A650).
   */
  restore(messages: readonly Uint8Array[], name: Uint8Array): MessageLayout {
    let layout = this.beginMessage(messages[0] ?? new Uint8Array(), new Uint8Array());
    if (!this.style) this.writeName(name, 8);
    this.write(layout.rest());
    for (const message of messages.slice(1)) {
      this.endMessage(layout);
      layout = this.beginMessage(message, new Uint8Array());
      this.write(layout.rest());
    }
    return layout;
  }
  /** Vertical pages keep the text that was shown and continue in the next column. */
  endMessage(layout?: MessageLayout): void {
    if (this.style && layout) this.pageX = layout.x - LINE_PITCH;
    else this.clearText();
  }
  /** Keeps a message that fast-forwarding passed, which `resumePage` shows. */
  passMessage(message: Uint8Array): void {
    if (this.style) this.page.push(message);
  }
  /** Shows the messages of the page again, after which the next one follows. */
  resumePage(): void {
    if (!this.style) return;
    const {page} = this;
    this.clearPage();
    if (page.length) this.endMessage(this.restore(page, new Uint8Array()));
  }
  private writeName(name: Uint8Array, y = 6): void {
    for (const glyph of layoutLine(name, 16, y)) this.speaker.add(glyph, 0);
  }

  /** Opcode 35: the gauge reacts to a choice. */
  animateGauge(kind: number, now: number): void {
    this.gaugeAnimation = kind ? {kind, started: now} : null;
  }

  update(
    input: HimorogiInput,
    /** Whether a button does nothing now. */
    isDisabled: (command: WindowCommand) => boolean,
  ): WindowCommand | null {
    this.hovered = this.menu.buttons.find(({area}) => input.inside(area)) ?? null;
    if (this.hovered && isDisabled(this.hovered.command)) this.hovered = null;
    return this.hovered && input.left ? this.hovered.command : null;
  }

  private get menu(): HimorogiRevision['layout']['menu'] {
    return this.revision.layout.menu;
  }

  /** Opacity of the window's background, 0 to 255. */
  get opacity(): number {
    return Math.trunc((255 * this.config.windowOpacity) / 100);
  }

  draw(state: {
    now: number;
    face: HimorogiImage | null;
    affection: number;
    skip: boolean;
    auto: boolean;
    /** Draws the buttons by themselves, without the window or the lines between them. */
    buttonsOnly?: boolean;
  }): void {
    this.buttonsDrawn = false;
    if (!this.pictures || (!this.shown && !state.buttonsOnly)) return;
    this.buttonsDrawn = true;
    if (state.buttonsOnly) {
      for (const button of this.menu.buttons) this.drawButton(button, 0);
      this.drawModes(state);
      return;
    }
    const {canvas} = this.host;
    const {frame, menu} = this.pictures;
    const {opacity} = this;
    const {x, width} = this.menu;
    if (this.style === BUTTONS_ONLY) {
      const rest = width - HIDE_WIDTH;
      canvas.draw(menu, x + HIDE_WIDTH, 701, rest, 20, HIDE_WIDTH, 0, rest, 20);
    } else if (this.style) {
      if (this.background)
        canvas.draw(this.background, 0, 0, 1280, 720, 0, 0, 1280, 720, this.fade ?? opacity);
      canvas.draw(menu, x, 701, width, 20, 0, 0, width, 20, this.fade ?? 255);
      if (this.fade !== null) return;
      canvas.draw(this.text, 0, 0, 1280, 720, 0, 0, 1280, 720);
      canvas.draw(this.ruby, 0, 0, 1280, 720, 0, 0, 1280, 720);
    } else {
      if (this.background)
        canvas.draw(this.background, 63, 541, 1149, 156, 0, 0, 1149, 156, opacity);
      canvas.draw(frame, 0, 420, 1280, 300, 0, 0, 1280, 300);
      canvas.draw(menu, x, 701, width, 20, 0, 0, width, 20);
      this.drawGauge(state.affection, state.now);
      canvas.draw(this.speaker, 250, 566, 640, 200, 0, 0, 640, 200);
      canvas.draw(this.text, 340, 572, 640, 200, 0, 0, 640, 200);
      canvas.draw(this.ruby, 340 - RUBY_MARGIN, 572 - RUBY_SIZE, 1280, 720, 0, 0, 1280, 720);
      if (state.face) canvas.draw(state.face, 65, 543, 178, 152, 0, 0, 178, 152);
    }
    this.drawModes(state);
  }
  private drawModes(state: {skip: boolean; auto: boolean}): void {
    for (const button of this.menu.buttons)
      if ((state.skip && button.command === 'skip') || (state.auto && button.command === 'auto'))
        this.drawButton(button);
  }

  private drawGauge(affection: number, now: number): void {
    const {gauge, notices} = this.pictures!;
    const {canvas} = this.host;
    const index = this.revision.gauge.findIndex((limit) => affection <= limit);
    if (index >= 0) this.gaugeIndex = index;
    const animation = this.gaugeAnimation;
    if (animation) {
      // Fades in for 300 ms, stays for 500 ms and fades out for 300 ms.
      const elapsed = now - animation.started;
      const alpha =
        elapsed < 300
          ? (255 * elapsed) / 300
          : elapsed < 800
            ? 255
            : 255 - (255 * (elapsed - 800)) / 300;
      if (alpha <= 0 && elapsed > 0) this.gaugeAnimation = null;
      else if (animation.kind === 1 || animation.kind === 2)
        canvas.draw(
          notices,
          1134,
          425,
          120,
          116,
          animation.kind === 1 ? 120 : 0,
          50,
          120,
          116,
          Math.trunc(alpha),
        );
    }
    canvas.draw(gauge, 1156, 434, 84, 104, 0, 104 * this.gaugeIndex, 84, 104);
  }

  private drawButton({area, picture}: WindowButton, sourceY = 20): void {
    const [x, width, height] = picture;
    this.host.canvas.draw(
      this.pictures!.menu,
      area[0],
      area[1],
      width,
      height,
      x,
      sourceY,
      width,
      height,
    );
  }
  /** Lights up the button under the pointer when the window or its buttons are drawn. */
  drawHover(): void {
    if (this.hovered && this.buttonsDrawn) this.drawButton(this.hovered);
  }
  drawWaitIcon(now: number): void {
    if (!this.pictures) return;
    const frame = Math.floor(now / WAIT_FRAME_MS) % WAIT_FRAMES;
    const [x, y] = this.style === 1 ? [this.end.x - 3, this.end.y + 21] : [1060, 660];
    this.host.canvas.draw(this.pictures.wait, x, y, 32, 32, 32 * frame, 0, 32, 32);
  }
}
