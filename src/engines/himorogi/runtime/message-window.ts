import type {HimorogiConfig} from '../config.js';
import type {HimorogiRevision} from '../revision.js';
import type {ChoicePictures} from './choice.js';
import {
  loadPicture,
  type HimorogiHost,
  type HimorogiImage,
  type HimorogiTextLayer,
} from './host.js';
import type {HimorogiInput} from './input.js';
import {layoutLine, LINE_PITCH, MessageLayout, RUBY_SIZE, type PlacedGlyph} from './text-layout.js';

export type WindowCommand =
  | 'hide'
  | 'voice'
  | 'backlog'
  | 'skip'
  | 'auto'
  | 'forward'
  | 'quick-save'
  | 'quick-load'
  | 'save'
  | 'load'
  | 'configuration'
  | 'exit';

interface Button {
  readonly command: WindowCommand;
  /** Pointer area: left, top, right, bottom (scene+9780). */
  readonly area: readonly [number, number, number, number];
  /** Highlight in `window_menu.png`: x, width, height; y is 20 (scene+9396). */
  readonly picture: readonly [number, number, number];
}

const BUTTONS: readonly Button[] = [
  {command: 'hide', area: [608, 701, 624, 716], picture: [8, 15, 15]},
  {command: 'voice', area: [635, 701, 680, 717], picture: [35, 45, 16]},
  {command: 'backlog', area: [692, 701, 760, 717], picture: [92, 68, 16]},
  {command: 'skip', area: [772, 701, 802, 717], picture: [172, 30, 16]},
  {command: 'auto', area: [814, 701, 854, 717], picture: [214, 40, 16]},
  {command: 'forward', area: [866, 701, 904, 717], picture: [266, 38, 16]},
  {command: 'quick-save', area: [916, 701, 952, 717], picture: [316, 28, 16]},
  {command: 'quick-load', area: [956, 701, 996, 717], picture: [356, 28, 16]},
  {command: 'save', area: [996, 701, 1032, 717], picture: [396, 36, 16]},
  {command: 'load', area: [1044, 701, 1084, 717], picture: [444, 40, 16]},
  {command: 'configuration', area: [1096, 701, 1150, 717], picture: [496, 54, 16]},
  {command: 'exit', area: [1162, 701, 1195, 717], picture: [562, 33, 16]},
];

const WAIT_FRAMES = 29,
  WAIT_FRAME_MS = 50;
const VERTICAL_START = 1200;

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
  /** 0 is the normal window; others are pages of vertical text. */
  private style = 0;
  /** Created by `select`, in the size of the style. */
  private text!: HimorogiTextLayer;
  private readonly ruby: HimorogiTextLayer;
  private readonly speaker: HimorogiTextLayer;
  private pageX = VERTICAL_START;
  /** Messages on the page of vertical text. */
  pageMessages = 0;
  private hovered: Button | null = null;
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

  /** Loads the pictures once, and selects the normal window. */
  async load(): Promise<void> {
    if (this.pictures) return this.select(0);
    const image = async (name: string): Promise<HimorogiImage> => {
      const loaded = await this.host.loadImage(`system/${name}.png`);
      if (!loaded) throw new Error(`The picture system/${name}.png is missing.`);
      return loaded;
    };
    const [frame, menu, notices, gauge, wait, select, flower] = await Promise.all([
      image('window_frame'),
      image('window_menu'),
      image('q_save_menu'),
      image('lily_gauge'),
      image('click_wait'),
      image('select_p'),
      image('flower'),
      this.select(0),
    ]);
    this.pictures = {frame, menu, notices, gauge, wait, select, flower};
  }
  get windowStyle(): number {
    return this.style;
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
    this.background = await loadPicture(this.host, `system/window${style || ''}.png`);
    this.style = style;
    this.text = style ? this.host.createTextLayer(1280, 720) : this.host.createTextLayer(640, 200);
    this.clearPage();
  }

  /** Hides the window and forgets its text. */
  reset(): void {
    this.shown = false;
    this.fade = null;
    this.gaugeAnimation = null;
    this.hovered = null;
  }

  /** Opcode 4C: removes the text and starts a new page. */
  clearPage(): void {
    this.clearText();
    this.pageX = VERTICAL_START;
    this.pageMessages = 0;
  }
  clearText(): void {
    this.text.clear();
    this.ruby.clear();
    this.speaker.clear();
  }

  beginMessage(message: Uint8Array, name: Uint8Array): MessageLayout {
    if (this.style) {
      this.pageMessages++;
      return new MessageLayout(message, true, this.pageX, 0);
    }
    this.clearText();
    this.writeName(name);
    return new MessageLayout(message, false);
  }
  write(glyphs: readonly PlacedGlyph[]): void {
    for (const glyph of glyphs)
      if (glyph.size === RUBY_SIZE)
        // The ruby layer of the normal window starts one ruby line above the text.
        this.ruby.add(glyph.vertical ? glyph : {...glyph, y: glyph.y + RUBY_SIZE}, 0);
      else {
        this.text.add(glyph, 0);
        this.end = {x: glyph.x, y: glyph.y + (glyph.vertical ? glyph.size : 0)};
      }
  }
  /** Shows a complete message, as behind a choice (0x10029E20). */
  showText(message: Uint8Array, name: Uint8Array): void {
    this.clearText();
    this.writeName(name);
    this.write(new MessageLayout(message, false).rest());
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
  private writeName(name: Uint8Array, y = 6): void {
    for (const glyph of layoutLine(name, 16, y)) this.speaker.add(glyph, 0);
  }

  /** Opcode 35: the gauge reacts to a choice. */
  animateGauge(kind: number, now: number): void {
    this.gaugeAnimation = kind ? {kind, started: now} : null;
  }

  update(
    input: HimorogiInput,
    state: {
      voice: boolean;
      skip: boolean;
      auto: boolean;
      forward: boolean;
      quickSave: boolean;
      quickLoad: boolean;
    },
  ): WindowCommand | null {
    this.hovered = BUTTONS.find(({area}) => input.inside(area)) ?? null;
    const {command} = this.hovered ?? {};
    if (
      (command === 'skip' && state.skip) ||
      (command === 'auto' && state.auto) ||
      (command === 'forward' && !state.forward) ||
      (command === 'voice' && !state.voice) ||
      (command === 'quick-save' && !state.quickSave) ||
      (command === 'quick-load' && !state.quickLoad)
    )
      this.hovered = null;
    return this.hovered && input.left ? this.hovered.command : null;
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
  }): void {
    if (!this.shown || !this.pictures) return;
    const {canvas} = this.host;
    const {frame, menu} = this.pictures;
    const {opacity} = this;
    if (this.style) {
      if (this.background)
        canvas.draw(this.background, 0, 0, 1280, 720, 0, 0, 1280, 720, this.fade ?? opacity);
      canvas.draw(menu, 600, 701, 610, 20, 0, 0, 610, 20, this.fade ?? 255);
      if (this.fade !== null) return;
      canvas.draw(this.text, 0, 0, 1280, 720, 0, 0, 1280, 720);
      canvas.draw(this.ruby, 0, 0, 1280, 720, 0, 0, 1280, 720);
    } else {
      if (this.background)
        canvas.draw(this.background, 63, 541, 1149, 156, 0, 0, 1149, 156, opacity);
      canvas.draw(frame, 0, 420, 1280, 300, 0, 0, 1280, 300);
      canvas.draw(menu, 600, 701, 610, 20, 0, 0, 610, 20);
      this.drawGauge(state.affection, state.now);
      canvas.draw(this.speaker, 250, 566, 640, 200, 0, 0, 640, 200);
      canvas.draw(this.text, 340, 572, 640, 200, 0, 0, 640, 200);
      canvas.draw(this.ruby, 340, 572 - RUBY_SIZE, 1280, 720, 0, 0, 1280, 720);
      if (state.face) canvas.draw(state.face, 65, 543, 178, 152, 0, 0, 178, 152);
    }
    if (state.skip) this.drawButton(BUTTONS[3]!);
    if (state.auto) this.drawButton(BUTTONS[4]!);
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

  private drawButton({area, picture}: Button): void {
    const [x, width, height] = picture;
    this.host.canvas.draw(
      this.pictures!.menu,
      area[0],
      area[1],
      width,
      height,
      x,
      20,
      width,
      height,
    );
  }
  drawHover(): void {
    if (this.shown && this.hovered) this.drawButton(this.hovered);
  }
  drawWaitIcon(now: number): void {
    if (!this.pictures) return;
    const frame = Math.floor(now / WAIT_FRAME_MS) % WAIT_FRAMES;
    const [x, y] = this.style ? [this.end.x - 3, this.end.y + 21] : [1060, 660];
    this.host.canvas.draw(this.pictures.wait, x, y, 32, 32, 32 * frame, 0, 32, 32);
  }
}
