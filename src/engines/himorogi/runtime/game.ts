import {ByteView} from '../../../core/binary.js';
import {readScriptRecord, type ScriptRecord} from '../../../formats/himorogi/script.js';
import {decodeCp932} from '../../../text/cp932.js';
import type {HimorogiConfig} from '../config.js';
import type {HimorogiRevision} from '../revision.js';
import {ChoiceScreen} from './choice.js';
import {CreditsScreen} from './credits.js';
import {loadPicture, type HimorogiHost, type HimorogiSound} from './host.js';
import {HimorogiInput} from './input.js';
import {MessageWindow, type WindowCommand} from './message-window.js';
import {Scene} from './scene.js';
import {Shake} from './shake.js';
import {ScriptSound} from './sound.js';
import {MessageLayout} from './text-layout.js';

/** Frames per second set by every launcher. Each frame executes one script record. */
export const FRAME_RATE = 55;
const VARIABLES = 256;
const GAUGE_VARIABLE = 100;
/** Milliseconds between characters by `(100 - speed) / 10` (0x1006DD84). */
const CHARACTER_DELAYS = [0, 0, 5, 10, 15, 20, 30, 50, 60, 80, 100];
/** A line with this first character names the speaker of the next message. */
const NAME_MARK = 0x8194;

const EMPTY = new Uint8Array();

/** What the engine does in a frame; see the mode table in docs/himorogi-engine.md. */
type Mode =
  | {kind: 'script'}
  | {
      kind: 'message';
      layout: MessageLayout;
      phase: 'place' | 'delay' | 'shown';
      since: number;
    }
  | {kind: 'crossfade'}
  | {kind: 'wait'; until: number}
  | {kind: 'click'; icon: boolean; since: number}
  | {kind: 'choice'; screen: ChoiceScreen}
  | {kind: 'credits'; screen: CreditsScreen}
  | {kind: 'window-fade'; since: number; duration: number; show: boolean}
  | {kind: 'ended'};

const SCRIPT: Mode = {kind: 'script'};

/** The scenario player: script machine, scene and message window (0x1000A490, 0x1000A8A0). */
export class HimorogiGame {
  readonly input = new HimorogiInput();
  readonly variables = new Int32Array(VARIABLES);
  private script: Uint8Array = EMPTY;
  private scriptName = '';
  private position = 0;
  private mode: Mode = SCRIPT;
  private readonly scene: Scene;
  private readonly window: MessageWindow;
  private crossfade: {started: number; duration: number} | null = null;
  private shake: Shake | null = null;
  private now = 0;
  /** A resource the script waits for is loading. */
  private pending: Promise<void> | null = null;
  private failure: unknown = null;

  private message = 0;
  private lastMessage: Uint8Array = EMPTY;
  private name: Uint8Array = EMPTY;
  /** Speaker of the latest line of the backlog, which a choice shows again (0x1002A520). */
  private lastName: Uint8Array = EMPTY;
  private voiceName = '';
  private bgmName = '';
  private bgm: ScriptSound | null = null;
  private voice: HimorogiSound | null = null;
  private readonly effects: (ScriptSound | null)[] = [null, null];
  /** What `resume` plays again on the second effect channel. */
  private resumedEffect: {name: string; loop: boolean} | null = null;
  private system: HimorogiSound | null = null;

  /** Runs records without waiting until an unread message or a choice (scene+8178). */
  private fastForward = false;
  private skipMode = false;
  private autoMode = false;
  /** The window and choices are drawn; the right button hides them (scene+8281). */
  private interfaceShown = true;
  private options: {text: Uint8Array; target: number}[] = [];
  private pictures = new Map<string, number>();

  constructor(
    private readonly host: HimorogiHost,
    private readonly revision: HimorogiRevision,
    private readonly config: HimorogiConfig,
  ) {
    this.scene = new Scene(host);
    this.window = new MessageWindow(host, config, revision);
    revision.pictures.forEach((row, i) =>
      row.forEach((name, j) => {
        if (name) this.pictures.set(name.toLowerCase(), i * 10 + j);
      }),
    );
  }

  async start(): Promise<void> {
    await Promise.all([this.window.load(), this.loadScript('start.s')]);
  }

  /** Advances one native frame. `now` is in milliseconds. */
  frame(now: number): void {
    if (this.failure) throw this.failure;
    this.now = now;
    this.input.sample();
    this.cancelModes();
    for (const sprite of this.scene.sprites)
      sprite.updateTween(now, this.input.control || this.config.skipEffects || this.skipping);
    for (const sound of [this.bgm, ...this.effects]) sound?.update(now);
    if (this.pending) return;
    this.updateMode();
  }

  draw(): void {
    const {canvas} = this.host;
    canvas.fill(0);
    const shift = this.shake?.update(this.now) ?? null;
    if (shift === null) this.shake = null;
    this.scene.draw(canvas, shift ?? 0);
    if (this.interfaceShown) {
      this.window.draw({
        now: this.now,
        face: this.scene.faceImage,
        affection: this.variables[GAUGE_VARIABLE]!,
        skip: this.skipMode,
        auto: this.autoMode,
      });
      if (this.mode.kind === 'choice') this.mode.screen.draw();
      if (this.mode.kind !== 'choice' || this.mode.screen.ready) this.window.drawHover();
      if (
        (this.mode.kind === 'message' && this.mode.phase === 'shown' && !this.autoMode) ||
        (this.mode.kind === 'click' && this.mode.icon)
      )
        this.window.drawWaitIcon(this.now);
    }
    if (this.mode.kind === 'credits') this.mode.screen.draw();
    if (this.crossfade) {
      const {started, duration} = this.crossfade;
      const phase = Math.trunc(((this.now - started) * 256) / duration);
      if (phase >= 256) this.crossfade = null;
      else canvas.drawCaptured(Math.min(255, 256 - phase));
    }
  }

  /** State for diagnostics and tests. */
  snapshot(): {script: string; position: number; mode: string; message: number} {
    return {
      script: this.scriptName,
      position: this.position,
      mode: this.pending ? 'loading' : this.mode.kind,
      message: this.message,
    };
  }

  /** Saves what the player has read and seen since the configuration was last written. */
  saveProgress(): void {
    if (!this.config.changed) return;
    this.config.changed = false;
    this.host.saveConfig(this.config.bytes);
  }

  /** Space is the right button while a message is shown (0x1000BF20). */
  pressSpace(): void {
    if (!this.pending && this.mode.kind === 'message') this.input.press('right');
  }

  dispose(): void {
    this.saveProgress();
    this.mode = {kind: 'ended'};
    this.stopSounds();
  }

  private stopSounds(): void {
    this.stopBgm();
    this.stopVoice();
    this.stopEffects();
    this.system?.stop();
  }

  // Input that applies in every mode.

  /** Skip mode acts on unread messages only when the player allows it (0x1001B0B0). */
  private get skipping(): boolean {
    return this.skipMode && this.maySkip;
  }
  private get maySkip(): boolean {
    return this.config.skipUnread || this.config.isRead(this.message);
  }
  /** Any click ends skip and auto mode; in a choice only the right button does. */
  private cancelModes(): void {
    if (!this.skipMode && !this.autoMode) return;
    const {input} = this;
    if (!input.right && (!input.left || this.mode.kind === 'choice')) return;
    input.clear();
    this.skipMode = this.autoMode = false;
  }
  /**
   * The player hurries something along. Consumes the input. The setting that skips effects
   * does not shorten the waits of a script (0x10021FC0).
   */
  private hurried({click = true, effect = true} = {}): boolean {
    const {input} = this;
    if (
      !(click && input.left) &&
      !input.control &&
      !(effect && this.config.skipEffects) &&
      input.wheel >= 0 &&
      !this.skipping
    )
      return false;
    input.clear();
    return true;
  }
  /** Control passes messages the player may skip; it is consumed either way (0x10023C90). */
  private controlSkips(): boolean {
    if (!this.input.control) return false;
    this.input.clear();
    return this.maySkip;
  }
  /** Right button: hides or shows the window. Returns true while it is hidden. */
  private toggleInterface(): boolean {
    const {input} = this;
    if (this.interfaceShown) {
      if (!input.right) return false;
      this.interfaceShown = false;
    } else if (input.left || input.right || input.wheel < 0) this.interfaceShown = true;
    else return true;
    input.clear();
    return true;
  }

  // Modes.

  private updateMode(): void {
    const {mode, input, config} = this;
    switch (mode.kind) {
      case 'script':
        this.execute();
        return;
      case 'crossfade':
        if (this.hurried()) this.crossfade = null;
        if (!this.crossfade) this.mode = SCRIPT;
        return;
      case 'wait':
        if (this.now >= mode.until || this.hurried({effect: false})) this.mode = SCRIPT;
        return;
      case 'click':
        this.updateClick(mode);
        return;
      case 'message':
        this.updateMessage(mode);
        return;
      case 'choice': {
        if (mode.screen.ready) {
          if (this.toggleInterface()) return;
          this.runWindowCommand(this.window.update(input, this.windowState(true)));
        }
        const chosen = mode.screen.update(input, this.now);
        if (chosen !== null) this.choose(mode.screen, chosen);
        return;
      }
      case 'credits':
        if (!mode.screen.update(input, this.now, config.isCleared(1), config.skipEffects)) return;
        this.stopBgm();
        this.mode = SCRIPT;
        return;
      case 'window-fade': {
        const elapsed = this.now - mode.since;
        const full = this.window.opacity;
        const step = Math.trunc((full * elapsed) / mode.duration);
        if (step < full && !this.hurried({click: false})) {
          this.window.fade = mode.show ? step : full - step;
          return;
        }
        this.window.fade = null;
        this.window.shown = mode.show;
        this.mode = SCRIPT;
        return;
      }
      case 'ended':
    }
  }

  /** Mode 18 (0x10022090). */
  private updateClick(mode: Mode & {kind: 'click'}): void {
    const {input} = this;
    let done = input.left || input.control || input.wheel < 0 || this.skipMode;
    if (done) input.clear();
    else if (this.autoMode) done = this.autoAdvances(mode.since);
    if (done) this.mode = SCRIPT;
  }
  /** Auto mode goes on after the voice, or after a delay without one. */
  private autoAdvances(since: number): boolean {
    const delay = 30 * (100 - this.config.autoSpeed);
    const done = this.voice ? this.voice.ended() : this.now - since > delay;
    if (done) this.stopVoice();
    return done;
  }

  /** Mode 3 (0x10023CE0, 0x100248E0). */
  private updateMessage(mode: Mode & {kind: 'message'}): void {
    const {input, config} = this;
    if (this.fastForward) return this.finishMessage();
    if (this.skipMode && !this.maySkip) this.skipMode = false;
    if (this.toggleInterface()) return;
    if (this.runWindowCommand(this.window.update(input, this.windowState(false)))) return;
    if (mode.phase !== 'shown') {
      if (
        input.left ||
        this.controlSkips() ||
        input.wheel < 0 ||
        this.skipping ||
        config.textSpeed === 100
      ) {
        input.clear();
        this.window.write(mode.layout.rest());
      } else if (mode.phase === 'delay') {
        const delay = CHARACTER_DELAYS[Math.trunc((100 - config.textSpeed) / 10)] ?? 0;
        if (this.now - mode.since >= delay) mode.phase = 'place';
        return;
      } else {
        this.window.write(mode.layout.next());
        mode.phase = 'delay';
      }
      mode.since = this.now;
      if (mode.layout.done) mode.phase = 'shown';
      return;
    }
    const controlled = this.controlSkips();
    if (this.autoMode && !controlled) {
      if (this.autoAdvances(mode.since)) this.finishMessage(mode.layout);
      return;
    }
    if (!input.left && !controlled && input.wheel >= 0 && !this.skipping) return;
    input.clear();
    this.finishMessage(mode.layout);
  }

  /**
   * Leaves a message: sprites reach the end of their movements and the text is removed.
   * Fast-forwarding passes no layout, because the message was not shown.
   */
  private finishMessage(layout?: MessageLayout): void {
    for (const sprite of this.scene.sprites) if (!sprite.tween.endless) sprite.finishTween();
    this.config.markRead(this.message);
    if (this.config.stopVoice) this.stopVoice();
    this.voiceName = '';
    this.name = EMPTY;
    this.window.endMessage(layout);
    this.mode = SCRIPT;
  }

  private windowState(choosing: boolean): Parameters<MessageWindow['update']>[1] {
    return {
      voice: this.voiceName !== '',
      skip: this.skipMode,
      auto: this.autoMode,
      forward: !choosing && this.maySkip,
    };
  }
  /** Runs a button of the message window; returns true when it used the frame. */
  private runWindowCommand(command: WindowCommand | null): boolean {
    if (!command) return false;
    this.input.clear();
    if (command !== 'voice') this.playSystem('sys_check');
    switch (command) {
      case 'hide':
        this.interfaceShown = false;
        break;
      case 'voice':
        this.playVoice();
        break;
      case 'skip':
        this.skipMode = true;
        this.autoMode = false;
        break;
      case 'auto':
        this.autoMode = true;
        this.skipMode = false;
        break;
      case 'forward':
        this.fastForward = true;
        break;
      default:
        this.host.unavailable(command);
    }
    return true;
  }

  // Script.

  private execute(): void {
    // Fast-forwarding runs until something clears it; loading a script ends the loop too.
    do this.position = this.run(readScriptRecord(this.script, this.position));
    while (this.fastForward && !this.pending && this.mode.kind === 'script');
  }

  /** Waits for `work` before the next record runs. */
  private defer(work: Promise<void>): void {
    this.pending = work
      .catch((error: unknown) => {
        this.failure = error;
      })
      .finally(() => {
        this.pending = null;
      });
  }
  private async loadScript(name: string): Promise<void> {
    const script = await this.host.readScript(name);
    if (!script) throw new Error(`The script ${name} is missing.`);
    this.script = script;
    this.scriptName = name;
    this.position = 0;
    this.prefetch(0);
  }

  /** Executes a record and returns the offset of the next one (0x1001A5D0). */
  private run(record: ScriptRecord): number {
    const {operands: a, next} = record;
    const text = new ByteView(record.text).cString(0, record.text.length);
    const {scene, config} = this;
    switch (record.opcode) {
      case 0x00:
        this.showMessage(text);
        return next;
      case 0x01:
        this.saveProgress();
        this.stopSounds();
        this.mode = {kind: 'ended'};
        this.host.ended();
        return next;
      case 0x02:
        this.defer(this.loadScript(decodeCp932(text)));
        return next;
      case 0x04:
        this.variables[a.u16(2)] = a.i32(4);
        return next;
      case 0x05:
        this.variables[a.u16(2)]! += a.i32(4);
        return next;
      case 0x06:
      case 0x07:
      case 0x08:
      case 0x09:
      case 0x0a:
      case 0x0b:
        return this.compare(record.opcode, this.variables[a.u32(4)] ?? 0, a.i32(8))
          ? a.u32(12)
          : next;
      case 0x0c:
        this.message = a.u32(4);
        if (this.fastForward && !config.skipUnread && !config.isRead(this.message)) this.resume();
        return next;
      case 0x0d:
        return a.u32(4);
      case 0x0e:
        if (!this.fastForward) this.mode = {kind: 'wait', until: this.now + a.u32(4)};
        return next;
      case 0x0f: {
        const name = decodeCp932(text);
        scene.setBackground(name, null);
        this.markPicture(name, 1);
        if (!this.fastForward) this.saveProgress();
        return next;
      }
      case 0x10:
        scene.setBackground(decodeCp932(text), null);
        return next;
      case 0x11:
        scene.clearSprites();
        return next;
      case 0x12:
        scene.sprites[a.i8(2)]!.name = decodeCp932(text);
        return next;
      case 0x13: {
        const sprite = scene.sprites[a.i8(2)]!;
        sprite.scale = a.i8(3);
        sprite.x = a.i16(4);
        sprite.y = a.i16(6);
        return next;
      }
      case 0x14:
        if (!this.fastForward) this.changeScene(Math.max(1, a.u32(4)), next);
        return next;
      case 0x16:
        scene.setBackground('', a.u32(4) & 0xffffff);
        return next;
      case 0x1b: {
        const choice = a.u8(2);
        const show = (): void => {
          this.showChoice(choice);
        };
        if (this.fastForward) this.resume(show);
        else show();
        return next;
      }
      case 0x1c:
        this.options = [];
        // The question stays in the window behind the options.
        this.window.showText(this.lastMessage, this.lastName);
        return next;
      case 0x1d:
        if (this.options.length < 4) this.options.push({text: text.slice(), target: a.u32(4)});
        return next;
      case 0x1e:
        config.setExtra(a.u8(2), a.u8(3));
        return next;
      case 0x21:
        config.setCleared(a.i8(2));
        this.saveProgress();
        return next;
      case 0x57:
        this.saveProgress();
        return next;
      case 0x22:
      case 0x25: {
        this.bgmName = decodeCp932(text);
        if (this.fastForward) return next;
        this.playBgm(this.bgmName);
        if (record.opcode === 0x25) this.bgm!.fadeIn(this.now, a.u32(4));
        return next;
      }
      case 0x23:
        this.bgmName = '';
        this.stopBgm();
        return next;
      case 0x24:
        this.bgmName = '';
        this.bgm?.fadeOut(this.now, a.u32(4));
        return next;
      case 0x27:
        this.voiceName = decodeCp932(text);
        if (!this.fastForward) {
          this.stopVoice();
          if (!this.input.control && !this.skipping) this.playVoice();
        }
        return next;
      case 0x28:
      case 0x2d: {
        const channel = a.i8(2),
          loop = a.u8(3) === 1,
          name = decodeCp932(text);
        if (channel === 1) this.resumedEffect = {name, loop};
        if (this.fastForward) return next;
        this.playEffect(channel, name, loop);
        if (record.opcode === 0x2d) this.effects[channel]!.fadeIn(this.now, a.u32(4));
        return next;
      }
      case 0x29:
        this.effects[a.u8(2)]?.stop();
        this.effects[a.u8(2)] = null;
        if (a.u8(2) === 1) this.resumedEffect = null;
        return next;
      case 0x2a:
        if (a.u8(2) !== 0 || this.autoMode) this.stopVoice();
        return next;
      case 0x2c:
        this.effects[a.u8(2)]?.fadeOut(this.now, a.u32(4));
        if (a.u8(2) === 1) this.resumedEffect = null;
        return next;
      case 0x35:
        if (!this.fastForward) this.window.animateGauge(a.u8(3), this.now);
        return next;
      case 0x36:
        config.setFlag(a.u8(2), a.u8(3));
        return next;
      case 0x3a:
      case 0xb8:
        return next;
      case 0x3f: // Only the backlog shows this line, which takes the speaker and the voice.
        this.lastName = this.name;
        this.name = EMPTY;
        this.voiceName = '';
        return next;
      case 0x3b:
        return config.isCleared(a.i8(2)) ? a.u32(4) : next;
      case 0x40:
        if (a.u8(2) !== 2) this.window.shown = a.u8(2) !== 0;
        return next;
      case 0x4c:
        this.window.clearPage();
        return next;
      case 0x4d: {
        const show = a.u8(3) !== 0;
        // Fast-forwarding runs on without waiting for the fade (0x1001A560).
        if (this.fastForward) {
          this.window.shown = show;
          return next;
        }
        if (show) {
          this.window.shown = true;
          this.window.fade = 0;
        }
        this.mode = {
          kind: 'window-fade',
          since: this.now,
          duration: Math.max(1, a.u32(4)),
          show,
        };
        return next;
      }
      case 0x50:
        if (!this.fastForward && !config.noShake) this.shake = new Shake(a, this.now);
        return next;
      case 0x51:
        if (!this.fastForward) this.shake = null;
        return next;
      case 0x54:
        if (!this.fastForward) {
          this.input.clear();
          this.mode = {kind: 'click', icon: a.u8(3) !== 0, since: this.now};
        }
        return next;
      case 0x72:
        scene.tweenStart(a);
        return next;
      case 0x73:
        scene.tweenEnd(a);
        return next;
      case 0x74:
        for (const sprite of scene.sprites) sprite.startTween(this.now);
        return next;
      case 0x75:
        for (const sprite of scene.sprites) sprite.finishTween();
        return next;
      case 0x9c:
        this.preloadSprite(a.i8(2), decodeCp932(text));
        return next;
      case 0xb2:
        this.playMovie(a.u32(4) + 1);
        return next;
      case 0xb3:
        if (a.u8(3) === 3) return this.unsupported(record);
        if (!this.fastForward) this.startCredits();
        return next;
      case 0xb4:
        scene.face = decodeCp932(text);
        return next;
      case 0xb6:
        this.defer(this.window.select(a.u8(2)));
        return next;
      case 0xba:
        this.fastForward = false;
        return next;
      default:
        return this.unsupported(record);
    }
  }
  private unsupported({opcode, offset}: ScriptRecord): never {
    throw new Error(
      `Opcode ${opcode.toString(16).padStart(2, '0')} at ${this.scriptName}:${offset} is not supported yet.`,
    );
  }

  private compare(opcode: number, left: number, right: number): boolean {
    switch (opcode) {
      case 0x06:
        return left === right;
      case 0x07:
        return left !== right;
      case 0x08:
        return left > right;
      case 0x09:
        return left < right;
      case 0x0a:
        return left >= right;
      default:
        return left <= right;
    }
  }

  private showMessage(text: Uint8Array): void {
    if (text.length >= 2 && new ByteView(text).u16(0) === NAME_MARK) {
      this.name = text.slice(2);
      return;
    }
    this.lastMessage = text.slice();
    this.lastName = this.name;
    if (this.fastForward) return this.finishMessage();
    const layout = this.window.beginMessage(this.lastMessage, this.name);
    this.mode = {kind: 'message', layout, phase: 'place', since: this.now};
  }

  private showChoice(choice: number): void {
    const screen = new ChoiceScreen(
      this.host,
      this.window.choicePictures,
      choice,
      this.options,
      this.options.map((_, i) => this.config.isChosen(choice, i)),
      (name) => this.playSystem(name),
    );
    this.mode = {kind: 'choice', screen};
  }
  private choose(screen: ChoiceScreen, option: number): void {
    this.input.clear();
    this.config.markChosen(screen.choice, option);
    this.saveProgress();
    this.window.clearText();
    this.lastName = EMPTY; // The option is now the latest line of the backlog.
    this.position = this.options[option]!.target;
    this.options = [];
    this.mode = SCRIPT;
  }

  /** Mode 4 (0x100213E0): the previous frame fades out over the new scene. */
  private changeScene(duration: number, next: number): void {
    this.defer(
      this.scene.prepare().then((apply) => {
        this.host.canvas.capture();
        apply();
        this.crossfade = {started: this.now, duration};
        this.mode = {kind: 'crossfade'};
        this.prefetch(next);
      }),
    );
  }

  /** Ends fast-forwarding and shows the state the skipped records described (0x10028F80). */
  private resume(then?: () => void): void {
    this.fastForward = false;
    this.defer(
      this.scene.prepare().then((apply) => {
        apply();
        this.stopBgm();
        if (this.bgmName) this.playBgm(this.bgmName);
        this.stopEffects();
        if (this.resumedEffect)
          this.playEffect(1, this.resumedEffect.name, this.resumedEffect.loop);
        then?.();
      }),
    );
  }

  private preloadSprite(slot: number, name: string): void {
    const sprite = this.scene.sprites[slot]!;
    sprite.name = name;
    this.markPicture(name, 2);
    if (this.fastForward) return;
    this.defer(
      loadPicture(this.host, `fgimage/${name}`).then((image) => {
        sprite.image = image;
        sprite.visible = false;
        this.saveProgress();
      }),
    );
  }

  /** Requests the pictures of the coming scenes, so crossfades start without a pause. */
  private prefetch(position: number): void {
    let scenes = 0;
    for (let steps = 0; steps < 400 && scenes < 3 && position < this.script.length; steps++) {
      const record = readScriptRecord(this.script, position);
      position = record.next;
      const {opcode} = record;
      if (opcode === 0x14) scenes++;
      else if (opcode === 0x0f || opcode === 0x10)
        this.host.prefetchImage(`bgimage/${decodeCp932(record.text)}`);
      else if (opcode === 0x12 || opcode === 0x9c || opcode === 0xb4)
        this.host.prefetchImage(`fgimage/${decodeCp932(record.text)}`);
    }
  }

  private markPicture(name: string, how: 1 | 2): void {
    const index = this.pictures.get(name.toLowerCase());
    if (index !== undefined) this.config.markPicture(index, how);
  }

  private playMovie(movie: number): void {
    // The opening ends a fast-forward until it has been seen, even when movies are
    // disabled (0x1001E160).
    if (!this.config.hasSeenMovie(1)) this.fastForward = false;
    const path = this.revision.movies[movie];
    if (this.fastForward || this.config.skipMovies || !path) return;
    this.defer(
      this.host.playMovie(path, this.config.hasSeenMovie(movie)).then((played) => {
        this.input.clear();
        if (!played) return;
        this.config.markMovieSeen(movie);
        // The last picture of the movie fades out over the scene (0x1000F6E0).
        this.host.canvas.capture();
        this.crossfade = {started: this.now, duration: 2000};
      }),
    );
  }

  /** Mode 39 (0x10013BA0). Versions other than 3 share this sequence. */
  private startCredits(): void {
    const {credits} = this.revision;
    this.stopBgm();
    this.defer(
      CreditsScreen.load(this.host, credits).then((screen) => {
        this.playBgm(credits.music, false);
        this.mode = {kind: 'credits', screen};
      }),
    );
  }

  // Sound.

  private scriptSound(path: string, loop: boolean, volume: number): ScriptSound {
    return new ScriptSound(this.host.playSound(path, loop, volume), volume);
  }
  private playBgm(name: string, loop = true): void {
    this.stopBgm();
    this.bgm = this.scriptSound(`bgm/${name}.ogg`, loop, this.config.bgmVolume);
  }
  private stopBgm(): void {
    this.bgm?.stop();
    this.bgm = null;
  }
  private playEffect(channel: number, name: string, loop: boolean): void {
    this.effects[channel]?.stop();
    this.effects[channel] = this.scriptSound(`se/${name}.ogg`, loop, this.config.effectVolume);
  }
  private stopEffects(): void {
    this.effects.forEach((effect) => effect?.stop());
    this.effects.fill(null);
  }
  private playVoice(): void {
    this.stopVoice();
    if (!this.voiceName) return;
    const prefix = this.voiceName.slice(0, 3).toLowerCase();
    const listed = this.revision.voices.indexOf(prefix);
    const character = listed < 0 ? this.revision.voices.length : listed;
    this.voice = this.host.playSound(
      `voice/${this.voiceName}.ogg`,
      false,
      this.config.voiceVolume(character),
    );
  }
  private stopVoice(): void {
    this.voice?.stop();
    this.voice = null;
  }
  private playSystem(name: string): void {
    this.system?.stop();
    this.system = this.host.playSound(`se/${name}.ogg`, false, this.config.effectVolume);
  }
}
