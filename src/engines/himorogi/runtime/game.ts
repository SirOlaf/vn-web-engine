import {ByteView} from '../../../core/binary.js';
import {readScriptRecord, type ScriptRecord} from '../../../formats/himorogi/script.js';
import {decodeCp932} from '../../../text/cp932.js';
import {pictureIndex, type HimorogiConfig} from '../config.js';
import type {HimorogiRevision, WindowCommand} from '../revision.js';
import {
  decodeSave,
  encodeSave,
  QUICK_SLOT,
  saveFileName,
  SEARCH_REGIONS,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_WIDTH,
  VARIABLES,
  type ChoiceState,
  type SavedOption,
  type SaveDate,
  type ScenarioState,
  type Snapshot,
} from '../save-data.js';
import {Backlog} from './backlog.js';
import {ChoiceScreen} from './choice.js';
import {CreditsScreen} from './credits.js';
import {Flash} from './flash.js';
import {loadPicture, untilEnded, type HimorogiHost, type HimorogiSound} from './host.js';
import {HimorogiInput} from './input.js';
import {Investigation} from './investigation.js';
import {MessageWindow} from './message-window.js';
import {Notice, QUICK_SAVED} from './notice.js';
import {Scene, type Sprite} from './scene.js';
import {BacklogScreen} from './screens/backlog.js';
import {ComicsScreen} from './screens/comics.js';
import {ConfigurationScreen} from './screens/configuration.js';
import {EndingsScreen} from './screens/endings.js';
import {ExitScreen} from './screens/exit.js';
import {ExtrasScreen} from './screens/extras.js';
import {GraphicsScreen} from './screens/graphics.js';
import {MoviesScreen} from './screens/movies.js';
import {MusicScreen} from './screens/music.js';
import {
  LoadBehindBlack,
  QuickLoadFade,
  QuickLoadNotice,
  QuickLoadPrompt,
} from './screens/quick-load.js';
import {
  endsEffects,
  titleTrack,
  type Screen,
  type ScreenAction,
  type ScreenContext,
  type ScreenName,
} from './screens/screen.js';
import {SlotScreen} from './screens/slots.js';
import {loadStartup} from './screens/startup.js';
import {TitleScreen} from './screens/title.js';
import {VoicesScreen} from './screens/voices.js';
import {Shake} from './shake.js';
import {SoundChannel} from './sound.js';
import {MessageLayout} from './text-layout.js';

/** Frames per second set by every launcher. Each frame executes one script record. */
export const FRAME_RATE = 55;
const GAUGE_VARIABLE = 100;
/** Milliseconds between characters by `(100 - speed) / 10` (0x1006DD84). */
const CHARACTER_DELAYS = [0, 0, 5, 10, 15, 20, 30, 50, 60, 80, 100];
/** A line with this first character names the speaker of the next message. */
const NAME_MARK = 0x8194;
const isName = (text: Uint8Array): boolean =>
  text.length >= 2 && new ByteView(text).u16(0) === NAME_MARK;
const FIRST_SCRIPT = 'start.s';
/** What a replay of an ending has no use for. */
const NOT_IN_REPLAY: readonly WindowCommand[] = [
  'forward',
  'quick-save',
  'quick-load',
  'save',
  'load',
];
/** What the window does nothing with while a scene is examined. */
const NOT_IN_SEARCH: readonly WindowCommand[] = ['hide', 'forward'];
/** Operand of opcode 54 for a wait with the buttons of the window. */
const WINDOW_USED = 2;
const OPENING = 1;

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
  | {kind: 'click'; icon: boolean; window: boolean; since: number}
  | {
      kind: 'choice';
      screen: ChoiceScreen;
      /** The scenario at this choice, where the window can return to it. */
      state: ChoiceState | null;
    }
  | {kind: 'search'; screen: Investigation}
  | {kind: 'flash'; flash: Flash}
  | {kind: 'credits'; screen: CreditsScreen}
  | {kind: 'window-fade'; since: number; duration: number; show: boolean}
  /** No scenario is running: before the title, and below it. */
  | {kind: 'idle'};

const SCRIPT: Mode = {kind: 'script'},
  IDLE: Mode = {kind: 'idle'};

/** The game: script machine, scene, message window and screens (0x1000A490, 0x1000A8A0). */
export class HimorogiGame {
  readonly input = new HimorogiInput();
  readonly variables = new Int32Array(VARIABLES);
  private script: Uint8Array = EMPTY;
  private scriptName = '';
  private position = 0;
  private mode: Mode = IDLE;
  /** Screens above the scenario; only the last one is used by the player. */
  private readonly screens: Screen[] = [];
  private readonly host: HimorogiHost;
  private readonly context: ScreenContext;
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
  private readonly backlog = new Backlog();
  /** Chapter title for save slots, set by opcode B8. */
  private chapter = 0;
  private voiceName = '';
  private readonly bgm: SoundChannel;
  private voice: HimorogiSound | null = null;
  private readonly effects: readonly [SoundChannel, SoundChannel];
  private system: HimorogiSound | null = null;

  /** Runs records without waiting until an unread message or a choice (scene+8178). */
  private fastForward = false;
  /**
   * Lines without a message number run that the player has not seen. Null until the records after a
   * message, a choice or the start of a script were looked at.
   */
  private unseen: boolean | null = null;
  private skipMode = false;
  private autoMode = false;
  /** The window and choices are drawn; the right button hides them (scene+8281). */
  private interfaceShown = true;
  private options: SavedOption[] = [];
  private choice = 0;
  /** Where the records of the latest choice begin, which is where a save continues. */
  private choicePosition = 0;
  /** The choices taken, which the window can return to; the latest is last. */
  private history: ChoiceState[] = [];
  /** The mask of the scene that is examined, and what the player examined there. */
  private mask = 0;
  private region = 0;
  private readonly examined = new Uint8Array(SEARCH_REGIONS);
  private investigation: {readonly mask: number; readonly screen: Investigation} | null = null;
  private pointerShown = true;
  /** An ending is played again by itself (scene+432). */
  private replaying = false;
  /** The ending whose credits follow, set by opcode 3A. */
  private ending = 0;
  private readonly notice: Notice;
  /** The game has begun, so the configuration holds what was stored and may be written. */
  private begun = false;
  private disposed = false;
  private quickSaved = false;
  private pictures = new Map<string, number>();

  constructor(
    unguarded: HimorogiHost,
    private readonly revision: HimorogiRevision,
    private readonly config: HimorogiConfig,
  ) {
    const host = (this.host = untilEnded(unguarded, () => this.disposed));
    this.scene = new Scene(host, revision.independentMovements);
    this.window = new MessageWindow(host, config, revision);
    this.notice = new Notice(QUICK_SAVED, revision.layout.noticeStay);
    this.bgm = new SoundChannel(host);
    this.effects = [new SoundChannel(host), new SoundChannel(host)];
    this.context = this.screenContext();
    revision.pictures.forEach((row, i) =>
      row.forEach((name, j) => {
        if (name) this.pictures.set(name.toLowerCase(), pictureIndex(i, j));
      }),
    );
  }

  /** Prepares the game, then shows the logos before the title or begins the scenario at once. */
  async start(first: 'logos' | 'scenario' = 'logos'): Promise<void> {
    const {config, host} = this;
    this.begun = true;
    if (config.fullScreen) host.display.setFullScreen(true);
    const [startup, quickSave] = await Promise.all([
      first === 'logos' ? loadStartup(this.context) : null,
      host.readSave(saveFileName(QUICK_SLOT)),
      this.window.load(),
    ]);
    this.quickSaved = quickSave !== null;
    if (startup) this.screens.push(startup);
    else await this.startScenario();
  }

  /** Begins a new game. */
  private async startScenario(script = FIRST_SCRIPT): Promise<void> {
    this.reset();
    await Promise.all([this.window.select(0), this.loadScript(script)]);
    this.mode = SCRIPT;
  }
  /** Plays the script of an ending. The page that asked for it fades out first. */
  private startReplay(script: string): void {
    this.beginCrossfade(1000);
    this.screens.length = 0;
    this.defer(
      this.startScenario(script).then(() => {
        this.replaying = true;
        this.mode = {kind: 'crossfade'};
      }),
    );
  }
  /** Shows the endings again after a replay, as if they had been opened from the title. */
  private async endReplay(): Promise<void> {
    const {context} = this;
    const [title, extras, endings] = await Promise.all([
      TitleScreen.load(context, false),
      ExtrasScreen.load(context),
      EndingsScreen.load(context, true),
    ]);
    extras.appear();
    this.screens.splice(0, this.screens.length, title, extras, endings);
    this.reset();
  }

  /** Forgets the scenario (0x10019DB0). */
  private reset(): void {
    this.scene.reset();
    this.window.reset();
    this.variables.fill(0);
    this.backlog.restore([]);
    this.bgm.reset();
    this.stopVoice();
    for (const effect of this.effects) {
      effect.reset();
      effect.loops = false;
    }
    this.shake = null;
    this.message = this.chapter = this.ending = 0;
    this.lastMessage = this.name = EMPTY;
    this.voiceName = '';
    this.bgm.loops = true;
    this.mask = this.region = 0;
    this.examined.fill(0);
    this.investigation = null;
    this.options = [];
    this.history = [];
    this.replaying = false;
    this.fastForward = false;
    this.unseen = null;
    this.endModes();
    this.interfaceShown = true;
    this.mode = IDLE;
  }

  /** Advances one native frame. `now` is in milliseconds. */
  frame(now: number): void {
    if (this.failure) throw this.failure;
    this.now = now;
    this.input.sample();
    this.cancelModes();
    this.notice.update(now);
    for (const sprite of this.scene.sprites)
      sprite.updateTween(now, this.controlled || this.config.skipEffects || this.skipping);
    this.bgm.update(now, this.config.bgmVolume);
    for (const effect of this.effects) effect.update(now, this.config.effectVolume);
    if (this.crossfade && now - this.crossfade.started >= this.crossfade.duration)
      this.crossfade = null;
    const examining = this.mode.kind === 'search' && !this.screens.length && !this.pending;
    this.setPointerVisible(!examining || !Investigation.covers(this.input));
    if (this.pending) return;
    if (this.screens.length) this.updateScreen();
    else this.updateMode();
  }

  private setPointerVisible(visible: boolean): void {
    if (visible === this.pointerShown) return;
    this.pointerShown = visible;
    this.host.cursor.setVisible(visible);
  }

  draw(): void {
    const {canvas} = this.host;
    canvas.fill(0);
    const shift = this.shake?.update(this.now) ?? null;
    if (shift === null) this.shake = null;
    this.scene.draw(canvas, shift ?? 0);
    if (this.interfaceShown) {
      const {mode} = this;
      const modes = {skip: this.skipMode, auto: this.autoMode};
      this.window.draw({
        now: this.now,
        face: this.scene.faceImage,
        affection: this.variables[GAUGE_VARIABLE]!,
        ...modes,
        buttonsOnly: mode.kind === 'search',
      });
      if (mode.kind === 'choice') mode.screen.draw();
      // Below a screen, nothing reacts to the pointer.
      const used = !this.screens.length;
      if (used && (mode.kind !== 'choice' || mode.screen.ready)) this.window.drawHover();
      if (used && mode.kind === 'search') mode.screen.draw(canvas, this.input);
      if (
        used &&
        ((mode.kind === 'message' && mode.phase === 'shown' && !this.autoMode) ||
          (mode.kind === 'click' && mode.icon))
      )
        this.window.drawWaitIcon(this.now);
      this.notice.draw(canvas, this.window.noticePicture);
    }
    if (this.mode.kind === 'flash') this.mode.flash.draw(canvas);
    if (this.mode.kind === 'credits') this.mode.screen.draw();
    for (const screen of this.screens) screen.draw();
    if (this.crossfade) {
      const {started, duration} = this.crossfade;
      const phase = Math.trunc(((this.now - started) * 256) / duration);
      canvas.drawCaptured(Math.min(255, 256 - phase));
    }
  }

  /** State for diagnostics and tests. */
  snapshot(): {
    script: string;
    position: number;
    mode: string;
    message: number;
    screen: string | null;
  } {
    return {
      script: this.scriptName,
      position: this.position,
      mode: this.pending ? 'loading' : this.mode.kind,
      message: this.message,
      screen: this.screens.at(-1)?.name ?? null,
    };
  }

  /**
   * Saves what the player has read and seen since the configuration was last written. Does
   * nothing before the game begins, when the stored configuration may not have been read.
   */
  saveProgress(): void {
    if (!this.begun) return;
    const {display} = this.host;
    this.config.fullScreen = display.fullScreen;
    this.config.stretch = display.stretch;
    if (!this.config.changed) return;
    this.config.changed = false;
    this.host.saveConfig(this.config.bytes);
  }

  /** A drag of a finger moves what is shown, instead of being the left button. */
  get pans(): boolean {
    return this.screens.at(-1)?.pans ?? false;
  }

  /** Space is the right button while a message is shown (0x1000BF20). */
  pressSpace(): void {
    const {kind} = this.mode;
    if (this.pending || this.screens.length) return;
    if (kind === 'message' || (kind === 'choice' && this.revision.fullChoices))
      this.input.press('right');
  }

  dispose(): void {
    this.disposed = true;
    this.saveProgress();
    this.setPointerVisible(true);
    this.screens.length = 0;
    this.mode = IDLE;
    this.stopSounds();
  }

  private stopSounds(): void {
    this.bgm.stop();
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
  /** Control hurries along what the player may skip. */
  private get controlled(): boolean {
    return this.input.control && !this.unseen;
  }
  /** Any click ends skip and auto mode; in a choice only the right button does. */
  private cancelModes(): void {
    if (!this.skipMode && !this.autoMode) return;
    const {input, mode} = this;
    const choosing = mode.kind === 'choice' || mode.kind === 'search';
    // A screen ends them as well, and gets the click.
    if (this.screens.length) {
      if (!choosing || !this.revision.fullChoices) this.endModes();
      return;
    }
    if (!input.right && (!input.left || choosing)) return;
    input.clear();
    this.endModes();
  }
  private endModes(): void {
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
      !this.controlled &&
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
          if (this.updateWindow()) return;
          if (input.wheel > 0) return this.openScreen('backlog');
        }
        const chosen = mode.screen.update(input, this.now, config.skipEffects);
        if (chosen !== null) this.choose(mode, chosen);
        return;
      }
      case 'search':
        if (!this.updateWindow()) this.search(mode.screen);
        return;
      case 'flash': {
        // The switch that stops shaking stops flashes too; the one for effects does not.
        const passed = this.hurried({click: false, effect: false}) || config.noShake;
        if (mode.flash.update(this.now, passed)) this.mode = SCRIPT;
        return;
      }
      case 'credits':
        if (!mode.screen.update(this.now)) return;
        this.bgm.stop();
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
      case 'idle':
    }
  }

  /** Mode 18 (0x10022090). */
  private updateClick(mode: Mode & {kind: 'click'}): void {
    const {input} = this;
    if (mode.window) {
      if (this.fastForward) {
        this.mode = SCRIPT;
        return;
      }
      if (this.window.hides && this.toggleInterface()) return;
      if (this.updateWindow()) return;
      if (input.wheel > 0) return this.openScreen('backlog');
    }
    let done = input.left || this.controlled || input.wheel < 0 || this.skipMode;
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
    if (this.updateWindow()) return;
    if (input.wheel > 0) return this.openScreen('backlog');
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
   * Leaves a message: its text is removed, and sprites reach the end of movements that depend on
   * it. Fast-forwarding passes no layout, because the message was not shown.
   */
  private finishMessage(layout?: MessageLayout): void {
    for (const sprite of this.scene.sprites) sprite.endMessage();
    this.config.markRead(this.message);
    if (this.config.stopVoice) this.stopVoice();
    this.voiceName = '';
    this.name = EMPTY;
    this.unseen = null;
    this.window.endMessage(layout);
    this.mode = SCRIPT;
  }

  /** Returns true when a button of the message window used the frame. */
  private updateWindow(): boolean {
    const command = this.window.update(this.input, (name) => this.isDisabled(name));
    if (command) this.runWindowCommand(command);
    return command !== null;
  }
  /** Whether a button of the window does nothing now. */
  private isDisabled(command: WindowCommand): boolean {
    const {history, revision} = this;
    const {kind} = this.mode;
    const choosing = kind === 'choice',
      searching = kind === 'search';
    // The questions before the story begins have no use for any of them.
    if (revision.rewinds && choosing && !history.length && this.atStart) return true;
    if (this.replaying && NOT_IN_REPLAY.includes(command)) return true;
    if (searching && NOT_IN_SEARCH.includes(command)) return true;
    if (revision.controlDisablesMenu && !choosing && !searching && this.input.control) return true;
    const switches = revision.fullChoices && (choosing || searching);
    switch (command) {
      case 'hide':
        return !this.window.hides;
      case 'voice':
        return !this.voiceName;
      case 'skip':
        return this.skipMode && !switches;
      case 'auto':
        return this.autoMode && !switches;
      case 'forward':
        return choosing || !this.maySkip;
      case 'rewind':
        return !history.length;
      case 'quick-save':
        return this.notice.shown;
      case 'quick-load':
        return !this.quickSaved;
      default:
        return false;
    }
  }
  private get atStart(): boolean {
    return this.scriptName.toLowerCase() === FIRST_SCRIPT;
  }
  /** Runs a button of the message window. */
  private runWindowCommand(command: WindowCommand): void {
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
        this.skipMode = !this.skipMode;
        this.autoMode = false;
        break;
      case 'auto':
        this.autoMode = !this.autoMode;
        this.skipMode = false;
        break;
      case 'forward':
        this.stopVoice();
        this.fastForward = true;
        break;
      case 'rewind':
        this.rewind();
        break;
      case 'quick-save':
        this.quickSave();
        break;
      case 'quick-load':
        this.quickLoad();
        break;
      default:
        this.openScreen(command);
    }
  }

  // Screens.

  private screenContext(): ScreenContext {
    const {host, config, revision, input} = this;
    return {
      host,
      config,
      revision,
      input,
      wait: (work) => this.defer(work),
      play: (name) => this.playSystem(name),
      soundEnded: () => this.system?.ended() ?? true,
      stopSound: () => this.system?.stop(),
      music: {
        play: (name) => (name === null ? this.bgm.stop() : this.playBgm(name)),
        fadeOut: (duration) => this.bgm.fadeOut(this.now, duration),
        refreshVolume: () => this.bgm.setVolume(config.bgmVolume),
      },
      voice: {
        say: (name) => this.playVoice(name),
        play: (name, volume) => this.startVoice(name, volume),
        setVolume: (volume) => this.voice?.setVolume(volume),
        ended: () => this.voice?.ended() ?? false,
        stop: () => this.stopVoice(),
      },
      crossfade: (duration) => this.beginCrossfade(duration),
      crossfading: () => {
        if (this.crossfade && endsEffects({input, config})) {
          input.clear();
          this.crossfade = null;
        }
        return this.crossfade !== null;
      },
      save: (slot, snapshot) => this.writeSave(slot, snapshot),
    };
  }

  private updateScreen(): void {
    const action = this.screens.at(-1)!.update(this.now);
    if (action) this.follow(action);
  }
  private follow(action: ScreenAction): void {
    switch (action.kind) {
      case 'open':
        return this.openScreen(action.screen);
      case 'close':
        this.screens.pop();
        return this.saveProgress();
      case 'title':
        this.saveProgress();
        return this.showTitle(action.opening, action.duration);
      case 'new-game':
        this.screens.length = 0;
        return this.defer(this.startScenario(action.script));
      case 'replay':
        return this.startReplay(action.script);
      case 'endings':
        return this.defer(this.endReplay());
      case 'restore':
        if (this.revision.layout.loadsBehindBlack && !action.immediate) {
          this.screens.push(new LoadBehindBlack(this.context, action.state));
          return;
        }
        return this.defer(this.restore(action.state, action.crossfade));
      case 'quit':
        this.dispose();
        this.host.quit();
    }
  }

  private openScreen(name: ScreenName): void {
    this.input.clear();
    this.defer(
      this.loadScreen(name).then((screen) => {
        this.screens.at(-1)?.cover?.();
        this.screens.push(screen);
      }),
    );
  }
  private loadScreen(name: ScreenName): Promise<Screen> {
    const {context} = this;
    const overTitle = this.screens.length > 0;
    switch (name) {
      case 'save':
        return SlotScreen.load(context, this.captureSave(), overTitle);
      case 'load':
        return SlotScreen.load(context, null, overTitle);
      case 'configuration':
        return ConfigurationScreen.load(context, overTitle);
      case 'backlog':
        return BacklogScreen.load(context, this.backlog);
      case 'exit':
        return ExitScreen.load(context, this.replaying);
      case 'extras':
        return ExtrasScreen.load(context);
      case 'graphics':
        return GraphicsScreen.load(context);
      case 'music':
        return MusicScreen.load(context);
      case 'voices':
        return VoicesScreen.load(context);
      case 'movies':
        return MoviesScreen.load(context);
      case 'comics':
        return ComicsScreen.load(context);
      case 'endings':
        return EndingsScreen.load(context);
    }
  }

  /** Crossfades to the title. Its opening also forgets the scenario and starts the music. */
  private showTitle(opening: boolean, duration: number): void {
    this.defer(this.loadTitle(opening, duration));
  }
  private async loadTitle(opening: boolean, duration: number): Promise<void> {
    const title = await TitleScreen.load(this.context, opening);
    this.beginCrossfade(duration);
    this.screens.splice(0, this.screens.length, title);
    if (!opening) return;
    this.reset();
    this.playBgm(titleTrack(this.context));
  }

  // Saves.

  private captureSave(): Snapshot {
    const {window} = this;
    const {kind} = this.mode;
    const choosing = kind === 'choice';
    return {
      thumbnail: this.host.canvas.thumbnail(THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT),
      state: {
        ...this.captureChoice(choosing ? this.choicePosition : this.position),
        mode:
          choosing || kind === 'message' || kind === 'click' || kind === 'search' ? kind : 'script',
        windowStyle: window.windowStyle,
        windowShown: window.shown,
        pageMessages: window.pageMessages,
        bgmLoops: this.bgm.loops,
        // A change that is under way is not saved, so it counts as done.
        levels: [this.bgm.level.target, this.effects[1].level.target],
        history: [...this.history],
        search: {mask: this.mask, region: this.region, examined: this.examined.slice()},
      },
    };
  }
  private captureChoice(position: number): ChoiceState {
    const {scene, effects} = this;
    return {
      script: this.scriptName,
      position,
      background: scene.background,
      solid: scene.color !== null,
      color: scene.color ?? undefined,
      sprites: scene.sprites.map((sprite) => sprite.save()),
      face: scene.face,
      message: this.lastMessage,
      speaker: this.name,
      variables: this.variables.slice(),
      backlog: [...this.backlog.lines],
      bgm: this.bgm.name,
      effects: [effects[0].name, effects[1].name],
      effectLoops: [effects[0].loops, effects[1].loops],
      chapter: this.chapter,
      choice: this.choice,
      options: [...this.options],
    };
  }
  /** Returns to the choice taken last (0x1002D160 of Été). */
  private rewind(): void {
    const choice = this.history.at(-1);
    if (!choice) return;
    this.defer(
      this.restore({
        ...choice,
        mode: 'choice',
        windowStyle: 0,
        windowShown: true,
        pageMessages: 0,
        bgmLoops: true,
        levels: [100, 100],
        history: this.history.slice(0, -1),
      }),
    );
  }
  private saveDate(): SaveDate {
    const time = this.host.localTime();
    return [
      time.getFullYear(),
      time.getMonth() + 1,
      time.getDate(),
      time.getHours(),
      time.getMinutes(),
      time.getSeconds(),
    ];
  }
  /** Returns false when the save could not be stored, which the player is told. */
  private async writeSave(slot: number, {state, thumbnail}: Snapshot): Promise<boolean> {
    const {save} = this.revision;
    const bytes = encodeSave({...state, date: this.saveDate()}, thumbnail, save);
    try {
      await this.host.writeSave(saveFileName(slot), bytes);
    } catch (error) {
      this.tellFailure('The game could not be saved', error);
      return false;
    }
    this.config.rememberSave(slot);
    this.saveProgress();
    if (slot === QUICK_SLOT) this.quickSaved = true;
    return true;
  }
  private quickSave(): void {
    this.defer(
      this.writeSave(QUICK_SLOT, this.captureSave()).then((saved) => {
        if (saved) this.notice.show(this.now);
      }),
    );
  }
  private quickLoad(): void {
    this.defer(
      this.host.readSave(saveFileName(QUICK_SLOT)).then(
        (bytes) => {
          const save = bytes && decodeSave(bytes, this.revision.save);
          if (!save) {
            this.quickSaved = false;
            if (bytes) this.tellFailure('The save could not be loaded', 'It is damaged.');
            return;
          }
          const {context, revision, window} = this;
          this.scene.prefetch(save.state);
          this.screens.push(
            revision.asksQuickLoad
              ? new QuickLoadPrompt(context, window.noticePicture, save.state)
              : new QuickLoadNotice(context, window.noticePicture, save.state, this.now),
          );
        },
        (error: unknown) => this.tellFailure('The save could not be loaded', error),
      ),
    );
  }
  private tellFailure(what: string, error: unknown): void {
    this.host.notice(`${what}: ${error instanceof Error ? error.message : String(error)}`);
  }

  /**
   * Shows the scenario of a save (0x10017ED0, 0x10028F80). A save that cannot be shown leaves the
   * scenario as it is, and the player is told.
   */
  private async restore(state: ScenarioState, crossfade?: number): Promise<void> {
    let prepared;
    try {
      prepared = await this.prepareRestore(state);
    } catch (error) {
      this.tellFailure('The save could not be loaded', error);
      // The screen that asked gives way to what is below it.
      if (this.screens[0] instanceof TitleScreen) return this.loadTitle(false, 1000);
      this.beginCrossfade(crossfade ?? 1000);
      this.screens.length = 0;
      return;
    }
    const {script, before, show, search} = prepared;
    // The canvas still shows the frame before the save.
    if (crossfade !== undefined) {
      this.beginCrossfade(crossfade);
      this.screens.splice(0, this.screens.length, new QuickLoadFade(this.context));
    } else this.screens.splice(0, this.screens.length - 1);
    this.reset();
    show(this.now);
    this.window.shown = state.windowShown;
    this.script = script;
    this.scriptName = state.script;
    this.position = state.position;
    this.variables.set(state.variables);
    this.backlog.restore(state.backlog);
    this.chapter = state.chapter;
    this.choice = state.choice;
    this.message = before.message;
    this.lastMessage = state.message;
    this.history = [...state.history];
    this.bgm.name = state.bgm;
    this.bgm.loops = state.bgmLoops;
    this.bgm.level.set(state.levels[0]);
    this.effects[1].level.set(state.levels[1]);
    if (state.bgm) this.playBgm(state.bgm, state.bgmLoops);
    this.effects.forEach((channel, i) => {
      channel.name = state.effects[i]!;
      channel.loops = (state.effectLoops ?? before.loops)[i]!;
    });
    if (state.search) {
      this.mask = state.search.mask;
      this.region = state.search.region;
      this.examined.set(state.search.examined);
    }
    this.playResumedEffects();
    this.mode = SCRIPT;
    if (state.mode === 'message') {
      this.name = state.speaker;
      this.voiceName = this.backlog.last?.voice ?? '';
      const page = state.windowStyle ? this.pageLines(state.pageMessages, before.unshown) : [];
      const messages = page.length ? page : [state.message];
      const layout = this.window.restore(messages, state.speaker);
      this.mode = {kind: 'message', layout, phase: 'shown', since: this.now};
    } else if (state.mode === 'choice') {
      this.choicePosition = state.position;
      this.options = [...state.options];
      this.window.showText(state.message, this.backlog.last?.name ?? EMPTY);
      this.showChoice(state.choice, true);
    } else if (state.mode === 'click') this.waitForClick(WINDOW_USED);
    else if (search) {
      this.investigation = {mask: this.mask, screen: search};
      this.mode = {kind: 'search', screen: search};
    }
    this.prefetch(this.position);
  }
  /** The latest messages of the backlog, without the `unshown` lines that only it holds. */
  private pageLines(count: number, unshown: readonly Uint8Array[]): Uint8Array[] {
    const page: Uint8Array[] = [],
      left = unshown.map(String);
    for (const {text} of [...this.backlog.lines].reverse()) {
      if (page.length === count) break;
      const at = left.lastIndexOf(String(text));
      if (at >= 0) left.splice(at, 1);
      else page.unshift(text);
    }
    return page;
  }
  /** Loads what a save needs. Fails before anything of the running scenario changes. */
  private async prepareRestore(state: ScenarioState) {
    const script = await this.host.readScript(state.script);
    if (!script) throw new Error(`The script ${state.script} is missing.`);
    const before = this.recordsBefore(script, state);
    const color = state.color ?? before.color;
    const [show, search] = await Promise.all([
      this.scene.restore(state, state.solid ? color : null),
      state.mode === 'search' && state.search
        ? Investigation.load(this.host, state.search.mask)
        : null,
    ]);
    await this.window.select(state.windowStyle); // Changes the window only once it is loaded.
    return {script, before, show, search};
  }
  /**
   * What the records before a position set that a save leaves out: the message number, the colour
   * of a background, whether the effect channels loop, and the lines since the page of text
   * began that only the backlog shows. The engine keeps the number and the colour from before
   * loading.
   *
   * Throws when the save continues where its script has no record, which would stop the game later.
   */
  private recordsBefore(
    script: Uint8Array,
    {mode, position, options}: ScenarioState,
  ): {message: number; color: number; loops: boolean[]; unshown: Uint8Array[]} {
    const choosing = mode === 'choice';
    const places = new Set([position, ...(choosing ? options.map(({target}) => target) : [])]);
    const found = {message: 0, color: 0, loops: [false, true], unshown: [] as Uint8Array[]};
    let at = 0;
    for (; places.size && at < script.length;) {
      places.delete(at);
      const {opcode, operands: a, text, next} = readScriptRecord(script, at);
      if (at >= position) {
        // Only the places the options lead to are still looked for.
      } else if (opcode === 0x0c) found.message = a.u32(4);
      else if (opcode === 0x16) found.color = a.u32(4) & 0xffffff;
      else if (opcode === 0x28 || opcode === 0x2d) found.loops[a.i8(2)] = a.u8(3) === 1;
      else if (opcode === 0x4c || opcode === 0xb6) found.unshown = [];
      else if (opcode === 0x3f) found.unshown.push(new ByteView(text).cString(0, text.length));
      at = next;
    }
    // Returning to an investigation (0x8b) can be the final record of its script; search() reloads.
    if (mode === 'search') places.delete(at);
    if (places.size || (choosing && !options.length))
      throw new Error('It does not match its script.');
    return found;
  }

  // Script.

  private execute(): void {
    // Fast-forwarding runs until something clears it; loading a script ends the loop too.
    do {
      if (this.looksAhead()) return;
      this.position = this.run(readScriptRecord(this.script, this.position));
    } while (this.fastForward && !this.pending && this.mode.kind === 'script');
  }

  /**
   * Some scenes have lines and voices but no message number, so the engine passes them when the
   * message before them has been read. Here, fast-forwarding and skip mode stop where such a scene
   * begins if the player has not seen it, and Control does not hurry it. Returns true when the frame
   * is used.
   */
  private looksAhead(): boolean {
    if (this.unseen !== null) return false;
    this.unseen = false;
    if (this.config.skipUnread) return false;
    const variables = this.variables.slice();
    const found = this.findUnseen(this.script, this.position, variables);
    if (!found) return false;
    this.defer(
      this.isUnseen(found, variables).then(async (unseen) => {
        this.unseen = unseen;
        if (!unseen) return;
        this.skipMode = false;
        if (this.fastForward) await this.showPassed();
      }),
    );
    return true;
  }
  /**
   * Whether lines without a message number come next that the player has not seen: the message
   * after them is unread, or they end the scenario and no clear flag tells that they were seen.
   * Returns the name of the next script if that has to tell. Changes `variables` as the script does.
   */
  private findUnseen(
    script: Uint8Array,
    position: number,
    variables: Int32Array,
    lines = false,
  ): boolean | string {
    const {config} = this;
    while (position < script.length) {
      const record = readScriptRecord(script, position);
      const {opcode, operands: a, text} = record;
      position = this.calculate(record, variables) ?? record.next;
      if (opcode === 0x27 || opcode === 0x3f) lines = true;
      else if (opcode === 0x0c) return lines && !config.isRead(a.u32(4));
      else if (opcode === 0x01) return lines;
      else if (opcode === 0x5d || opcode === 0x8b) return false;
      else if (opcode === 0x1b || (opcode === 0x00 && !isName(text))) return false;
      else if (opcode === 0x02 && !this.replaying) return lines && decodeCp932(text);
      else if (opcode === 0x21 && lines) return !config.isCleared(a.i8(2));
    }
    return false;
  }
  private async isUnseen(found: boolean | string, variables: Int32Array): Promise<boolean> {
    if (typeof found === 'boolean') return found;
    const script = await this.host.readScript(found);
    return script !== null && this.isUnseen(this.findUnseen(script, 0, variables, true), variables);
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
    this.unseen = null;
    this.prefetch(0);
  }

  /** Executes a record and returns the offset of the next one (0x1001A5D0). */
  private run(record: ScriptRecord): number {
    const {operands: a, next} = record;
    const text = new ByteView(record.text).cString(0, record.text.length);
    const {scene, config} = this;
    const calculated = this.calculate(record, this.variables);
    if (calculated !== null) return calculated;
    switch (record.opcode) {
      case 0x00:
        this.showMessage(text);
        return next;
      case 0x01:
        this.endScenario();
        return next;
      case 0x02:
        // An ending that is played again has a script of its own.
        if (!this.replaying) this.defer(this.loadScript(decodeCp932(text)));
        return next;
      case 0x0c:
        this.message = a.u32(4);
        this.unseen = false;
        if (this.fastForward && !config.skipUnread && !config.isRead(this.message)) this.resume();
        return next;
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
        this.window.showText(this.lastMessage, this.backlog.last?.name ?? EMPTY);
        this.choicePosition = record.offset;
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
        if (!this.replaying) config.recordCompletion(this.revision, a.u8(2));
        this.saveProgress();
        return next;
      case 0x22:
      case 0x25: {
        this.bgm.name = decodeCp932(text);
        // 25 has the flag too, but the engine takes that of the latest 22 (0x1001F290 of Automne).
        if (record.opcode === 0x22) this.bgm.loops = this.revision.loopsAllMusic || a.u8(3) === 1;
        if (this.fastForward) return next;
        this.playBgm(this.bgm.name, this.bgm.loops);
        if (record.opcode === 0x25) this.bgm.fadeIn(this.now, a.u32(4));
        return next;
      }
      case 0x23:
        this.bgm.reset();
        return next;
      case 0x24:
        this.bgm.name = '';
        this.bgm.fadeOut(this.now, a.u32(4));
        return next;
      case 0x27:
        this.voiceName = decodeCp932(text);
        if (!this.fastForward) {
          this.stopVoice();
          if (!this.controlled && !this.skipping) this.playVoice();
        }
        return next;
      case 0x28:
      case 0x2d: {
        const effect = this.effects[a.i8(2)]!;
        effect.name = decodeCp932(text);
        effect.loops = a.u8(3) === 1;
        if (this.fastForward) return next;
        this.playEffect(effect);
        if (record.opcode === 0x2d) effect.fadeIn(this.now, a.u32(4));
        return next;
      }
      case 0x29:
      case 0x2c: {
        const effect = this.effects[a.u8(2)]!;
        effect.loops = false;
        if (record.opcode === 0x29) effect.reset();
        else {
          effect.name = '';
          effect.fadeOut(this.now, a.u32(4));
        }
        return next;
      }
      case 0x2a:
        if (a.u8(2) !== 0 || this.autoMode) this.stopVoice();
        return next;
      case 0x35:
        if (!this.fastForward) this.window.animateGauge(a.u8(3), this.now);
        return next;
      case 0x36:
        config.setFlag(a.u8(2), a.u8(3));
        return next;
      case 0x3a:
        this.ending = a.u8(2);
        return next;
      case 0xb8:
        this.chapter = a.u8(3);
        return next;
      case 0x3f: // Only the backlog shows this line, which takes the speaker and the voice.
        this.backlog.add({text: text.slice(), name: this.name, voice: this.voiceName});
        if (this.revision.backlogSetsQuestion) this.lastMessage = text.slice();
        this.name = EMPTY;
        this.voiceName = '';
        return next;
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
          this.waitForClick(a.u8(3));
        }
        return next;
      case 0x5d:
        this.mask = a.u8(2);
        this.region = 0;
        this.beginSearch();
        return next;
      case 0x5e:
        this.mask = this.region = 0;
        this.examined.fill(0);
        this.investigation = null;
        return next;
      case 0x61:
        this.examined[a.u8(2)] = a.u8(3);
        return next;
      case 0x83:
        if (!this.fastForward) this.mode = {kind: 'flash', flash: new Flash(a, this.now)};
        return next;
      case 0x8b:
        this.beginSearch();
        return next;
      case 0x72:
        scene.sprites[a.u8(3)]?.tween.setStart(a);
        return next;
      case 0x73:
        scene.sprites[a.u8(2)]?.tween.setEnd(a);
        return next;
      case 0x74:
      case 0xbf:
        for (const sprite of record.opcode === 0xbf ? this.listedSprites(a) : scene.sprites)
          if (this.fastForward) sprite.passTween(this.now);
          else sprite.startTween(this.now);
        return next;
      case 0x75:
      case 0xc0:
        for (const sprite of record.opcode === 0xc0 ? this.listedSprites(a) : scene.sprites)
          sprite.endTween();
        return next;
      case 0x9c:
        this.preloadSprite(a.i8(2), decodeCp932(text));
        return next;
      case 0xb2:
        this.playMovie(a.u32(4) + 1);
        return next;
      case 0xb3:
        if (!this.fastForward) this.startCredits(a.u8(3));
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
      // The volumes of the music and of the second effect channel, down and up.
      case 0xbb:
      case 0xbc:
        this.changeLevel(this.bgm, a.u8(record.opcode === 0xbb ? 3 : 2), a.u32(4));
        return next;
      case 0xbd:
      case 0xbe:
        this.changeLevel(this.effects[1], a.u8(3), a.u32(4));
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

  /** The sprites whose slots opcodes BF and C0 name. */
  private listedSprites(operands: ScriptRecord['operands']): readonly Sprite[] {
    const {sprites} = this.scene;
    return Array.from({length: operands.u8(2)}, (_, i) => sprites[operands.u8(3 + i)]!);
  }

  /**
   * Executes an opcode that only changes a variable or jumps. Returns the offset of the next record,
   * or null for another opcode.
   */
  private calculate(
    {opcode, operands: a, next}: ScriptRecord,
    variables: Int32Array,
  ): number | null {
    const jumpIf = (compare: (left: number, right: number) => boolean): number =>
      compare(variables[a.u32(4)] ?? 0, a.i32(8)) ? a.u32(12) : next;
    switch (opcode) {
      case 0x04:
        variables[a.u16(2)] = a.i32(4);
        return next;
      case 0x05:
        variables[a.u16(2)]! += a.i32(4);
        return next;
      case 0x06:
        return jumpIf((left, right) => left === right);
      case 0x07:
        return jumpIf((left, right) => left !== right);
      case 0x08:
        return jumpIf((left, right) => left > right);
      case 0x09:
        return jumpIf((left, right) => left < right);
      case 0x0a:
        return jumpIf((left, right) => left >= right);
      case 0x0b:
        return jumpIf((left, right) => left <= right);
      case 0x0d:
        return a.u32(4);
      case 0x3b:
        return this.config.isCleared(a.i8(2)) ? a.u32(4) : next;
      case 0x5f:
        return this.examined[a.u8(2)] === a.u8(3) ? a.u32(4) : next;
      case 0x60: // A place for everything that can be examined.
        return a.u32(4 + 4 * this.region);
      default:
        return null;
    }
  }

  private showMessage(text: Uint8Array): void {
    if (isName(text)) {
      this.name = text.slice(2);
      return;
    }
    this.lastMessage = text.slice();
    this.backlog.add({text: this.lastMessage, name: this.name, voice: this.voiceName});
    if (this.fastForward) {
      this.finishMessage();
      this.window.passMessage(this.lastMessage);
      return;
    }
    const layout = this.window.beginMessage(this.lastMessage, this.name);
    this.mode = {kind: 'message', layout, phase: 'place', since: this.now};
  }

  private endScenario(): void {
    this.saveProgress();
    this.stopSounds();
    this.mode = IDLE;
    if (this.replaying) {
      this.beginCrossfade(1000);
      return this.defer(this.endReplay());
    }
    // A finished volume shows the logos again, over the last scene. A sequence can be passed at once.
    if (!this.config.completion(this.revision)) return this.showTitle(true, 3000);
    this.defer(
      loadStartup(this.context, {afterEnding: true}).then((startup) => {
        if (!startup) return this.loadTitle(true, 3000);
        this.beginCrossfade(3000);
        this.screens.push(startup);
      }),
    );
  }

  private showChoice(choice: number, ready = false): void {
    this.choice = choice;
    const state = this.revision.rewinds ? this.captureChoice(this.choicePosition) : null;
    const screen = new ChoiceScreen(
      this.host,
      this.window.choicePictures,
      choice,
      this.options,
      this.options.map((_, i) => this.config.isChosen(choice, i)),
      (name) => this.playSystem(name),
      ready,
    );
    this.mode = {kind: 'choice', screen, state};
  }
  private choose({screen, state}: Mode & {kind: 'choice'}, option: number): void {
    this.input.clear();
    this.config.markChosen(screen.choice, option);
    if (state) this.history.push(state);
    this.saveProgress();
    this.window.clearText();
    this.backlog.addOption(this.options[option]!.text);
    this.position = this.options[option]!.target;
    this.options = [];
    this.unseen = null;
    this.mode = SCRIPT;
  }

  /** Mode 18, in which some waits let the player use the window. */
  private waitForClick(kind: number): void {
    const window = kind === WINDOW_USED;
    this.mode = {kind: 'click', icon: kind !== 0, window, since: this.now};
  }

  /** Lets the player examine the scene, in place of the message window (0x10022D00 of Hiver). */
  private beginSearch(): void {
    const {mask} = this;
    const load = async (): Promise<Investigation> => {
      if (this.investigation?.mask === mask) return this.investigation.screen;
      const screen = await Investigation.load(this.host, mask);
      this.investigation = {mask, screen};
      return screen;
    };
    const show = async (): Promise<void> => {
      const screen = this.fastForward
        ? (await Promise.all([this.showPassed(), load()]))[1]
        : await load();
      this.window.shown = false;
      this.mode = {kind: 'search', screen};
    };
    this.defer(show());
  }
  /** Runs the script for what the player examines. */
  private search(screen: Investigation): void {
    const region = screen.update(this.input);
    if (region === null) return;
    const script = this.revision.investigations?.[this.mask];
    if (!script) throw new Error(`Nothing examines the mask ${this.mask}.`);
    this.playSystem('sys_check');
    this.region = region;
    this.window.shown = true;
    this.mode = SCRIPT;
    this.defer(this.loadScript(script));
  }

  /** The frame on the canvas fades out over what is drawn from now on. */
  private beginCrossfade(duration: number): void {
    this.host.canvas.capture();
    this.crossfade = {started: this.now, duration};
  }

  /** Mode 4 (0x100213E0): the previous frame fades out over the new scene. */
  private changeScene(duration: number, next: number): void {
    this.defer(
      this.scene.prepare().then((apply) => {
        this.beginCrossfade(duration);
        apply();
        this.mode = {kind: 'crossfade'};
        this.prefetch(next);
      }),
    );
  }

  /** Ends fast-forwarding, and does what follows once the scene is there. */
  private resume(then?: () => void): void {
    this.defer(this.showPassed().then(then));
  }
  /** Shows the state the skipped records described (0x10028F80). */
  private async showPassed(): Promise<void> {
    this.fastForward = false;
    // Movements that began before are over, except those without an end.
    const {sprites} = this.scene;
    for (const sprite of sprites) if (!sprite.tween.endless) sprite.finishTween();
    const apply = await this.scene.prepare();
    apply();
    this.window.resumePage();
    this.bgm.stop();
    if (this.bgm.name) this.playBgm(this.bgm.name, this.bgm.loops);
    this.stopEffects();
    this.playResumedEffects();
  }
  private playResumedEffects(): void {
    for (const channel of this.effects) if (channel.name && channel.loops) this.playEffect(channel);
  }

  private preloadSprite(slot: number, name: string): void {
    const sprite = this.scene.sprites[slot]!;
    sprite.request(name);
    this.markPicture(name, 2);
    if (this.fastForward) return;
    this.defer(
      loadPicture(this.host, `fgimage/${name}`).then((image) => {
        sprite.hold(image);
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
    const {config, revision} = this;
    const {laterOpening, recordsEachMovie} = revision;
    if (movie === OPENING && laterOpening && config.isCleared(laterOpening.flag))
      movie = laterOpening.movie;
    // The opening ends a fast-forward until it has been seen, even when movies are
    // disabled (0x1001E160).
    if (!config.hasSeenMovie(recordsEachMovie ? movie : OPENING)) this.fastForward = false;
    const path = revision.movies[movie];
    if (this.fastForward || !path) return;
    if (config.skipMovies) {
      if (recordsEachMovie) config.markMovieSeen(movie);
      return;
    }
    this.defer(
      this.host.playMovie(path, config.hasSeenMovie(movie)).then((played) => {
        this.input.clear();
        if (!played) return;
        config.markMovieSeen(movie);
        // The last picture of the movie fades out over the scene (0x1000F6E0).
        this.beginCrossfade(2000);
      }),
    );
  }

  /** Modes 39 and 41 (0x10013BA0). Only version 3 can have a sequence of its own. */
  private startCredits(version: number): void {
    const {main, other} = this.revision.credits;
    const credits = (version === 3 && other) || main;
    const {config} = this;
    const skippable = credits.skippedByEnding ? config.isCleared(this.ending) : config.routeCleared;
    this.bgm.stop();
    this.defer(
      CreditsScreen.load(this.context, credits, skippable).then((screen) => {
        this.playBgm(credits.music, false);
        this.mode = {kind: 'credits', screen};
      }),
    );
  }

  // Sound.

  /** Plays a track, which is not always the one the script asked for. */
  private playBgm(name: string, loop = true): void {
    this.bgm.play(`bgm/${name}.ogg`, loop, this.bgm.level.of(this.config.bgmVolume));
  }
  /** Plays the effect of a channel. */
  private playEffect(channel: SoundChannel): void {
    channel.play(
      `se/${channel.name}.ogg`,
      channel.loops,
      channel.level.of(this.config.effectVolume),
    );
  }
  /**
   * Changes the level of a channel that plays something. A sound that fast-forwarding passed only
   * starts when it stops, at the level it has by then.
   */
  private changeLevel(channel: SoundChannel, percent: number, duration: number): void {
    const {bgmVolume, effectVolume} = this.config;
    if (!this.fastForward) {
      if (channel.playing) channel.level.rampTo(percent, this.now, duration);
    } else if (channel.playing || channel.name) {
      channel.level.set(percent);
      channel.setVolume(channel === this.bgm ? bgmVolume : effectVolume);
    }
  }
  private stopEffects(): void {
    for (const effect of this.effects) effect.stop();
  }
  private playVoice(name = this.voiceName): void {
    if (!name) return this.stopVoice();
    const {revealed, voices} = this.revision;
    const listed = voices.indexOf(name.slice(0, 3).toLowerCase());
    const unknown = revealed && listed >= revealed.from && !this.config.flag(revealed.flag);
    const character = listed < 0 || unknown ? voices.length : listed;
    this.startVoice(name, this.config.voiceVolume(character));
  }
  private startVoice(name: string, volume: number): void {
    this.stopVoice();
    this.voice = this.host.playSound(`voice/${name}.ogg`, false, volume);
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
