import {BrowserAudioTransport, type AudioVoice} from '../../../audio/transport.js';
import {decodeVorbis} from '../../../audio/vorbis-decoder.js';
import {workerSourceOf} from '../../../core/worker-source.js';
import {canvasPoint} from '../../../graphics/object-fit.js';
import {TouchMouse, type TouchMousePoint} from '../../../input/touch-mouse.js';
import {WheelNotches} from '../../../input/wheel-notches.js';
import {CanvasGlyphRasterizer} from '../../../text/browser-gdi-glyphs.js';
import type {YuvFrame} from '../../../video/frame.js';
import {YuvRenderer} from '../../../video/renderer.js';
import {StreamMovieVoice} from '../../../video/stream-voice.js';
import {CONFIG_FILE, HimorogiConfig} from '../config.js';
import type {HimorogiFiles} from '../files.js';
import type {HimorogiRevision} from '../revision.js';
import {FRAME_RATE, HimorogiGame} from '../runtime/game.js';
import type {HimorogiDisplay, HimorogiHost, HimorogiSound} from '../runtime/host.js';
import {BrowserCanvas, BrowserPicture, BrowserTextLayer} from './canvas.js';
import {HimorogiDomText} from './dom-text.js';

const WIDTH = 1280,
  HEIGHT = 720;
const FRAME_MS = 1000 / FRAME_RATE;
/** Decoded pictures kept for reuse; a full scene uses up to a dozen. */
const PICTURE_CACHE = 48;
const FACES = {mincho: 'ＭＳ 明朝', gothic: 'ＭＳ ゴシック'} as const;

/** Frees a decoded picture now rather than when it is collected. */
function closePicture(picture: BrowserPicture | null): void {
  if (picture?.source instanceof ImageBitmap) picture.source.close();
}

/** Where saves are kept, by file name. */
export interface HimorogiSaveStorage {
  read(name: string): Promise<Uint8Array | null>;
  /** Takes a copy of the bytes before it returns, because the game goes on changing them. */
  write(name: string, bytes: Uint8Array): Promise<void>;
}

export interface HimorogiBrowserPlayerOptions {
  readonly files: HimorogiFiles;
  readonly revision: HimorogiRevision;
  readonly saves: HimorogiSaveStorage;
  readonly document: Document;
  readonly display: HimorogiDisplay;
  /** Tells the player about something without stopping the game. */
  notice(message: string): void;
  diagnostic(message: string): void;
  /** The player ended the game (`error` unset) or the game stopped with an error. */
  exit(error?: unknown): void;
}

/**
 * Browser panel for a Himorogi game: canvas, movie layer, input and Web Audio output. Create
 * and start it inside the click that starts the game, or browsers keep the audio silent.
 */
export class HimorogiBrowserPlayer {
  readonly panel: HTMLElement;
  readonly game: HimorogiGame;
  private readonly canvas: HTMLCanvasElement;
  private readonly movieCanvas: HTMLCanvasElement;
  private readonly config: HimorogiConfig;
  private readonly context = new AudioContext();
  private readonly frame: BrowserCanvas;
  private readonly domText: HimorogiDomText;
  private readonly audio: BrowserAudioTransport;
  private readonly soundPaths: string[] = [];
  private readonly pictures = new Map<string, Promise<BrowserPicture | null>>();
  private readonly abort = new AbortController();
  private readonly touch = new TouchMouse(undefined, () => this.game.pans);
  private touchButtons = 0;
  private touchTimer: ReturnType<typeof setTimeout> | null = null;
  private movieRenderer: YuvRenderer | null = null;
  private skipMovie: (() => void) | null = null;
  /**
   * The last press was the right button on the canvas, which acted at once. Windows asks for a menu when
   * the button goes up, and then text can be there that the press brought back.
   */
  private rightOnCanvas = false;
  /** A movie covers the game. */
  private movieShown = false;
  private animation = 0;
  /** Real time up to which frames have run. */
  private clock = 0;
  /** Time in the game, which stands still while the page is hidden. */
  private time = 0;
  private started = false;

  constructor(private readonly options: HimorogiBrowserPlayerOptions) {
    const {document} = options;
    this.panel = document.createElement('section');
    this.panel.className = 'live-player';
    this.panel.style.position = 'relative';
    // Focusable, so keys keep reaching the game after a click selects text.
    this.panel.tabIndex = -1;
    this.panel.style.outline = 'none';
    this.canvas = document.createElement('canvas');
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', `${options.revision.title} game screen`);
    this.canvas.style.cssText = 'touch-action:none;user-select:none;-webkit-touch-callout:none';
    this.frame = new BrowserCanvas(this.canvas);
    this.movieCanvas = document.createElement('canvas');
    this.movieCanvas.setAttribute('aria-label', 'Movie');
    this.movieCanvas.style.cssText = 'display:none;pointer-events:none';
    this.panel.append(this.canvas, this.movieCanvas);
    this.domText = new HimorogiDomText({
      document,
      parent: this.panel,
      canvas: this.frame,
      move: (event) => {
        const {x, y} = canvasPoint(this.canvas, event);
        this.game.input.move(x, y);
      },
      click: () => this.click('left'),
      release: () => this.game.input.release(),
      wheel: (up) => this.game.input.scroll(up ? 1 : -1),
      cancel: () => {
        if (!this.rightOnCanvas) this.click('right');
      },
    });
    this.audio = new BrowserAudioTransport(async (_, id) => {
      const path = this.soundPaths[id]!;
      const bytes = await options.files.read(path);
      if (!bytes) throw new Error(`Missing sound ${path}`);
      const {sampleRate, planes, frames} = await decodeVorbis(bytes);
      return {sampleRate, channels: [...planes], sampleCount: frames};
    }, this.context);
    this.config = new HimorogiConfig(null, options.revision);
    this.game = new HimorogiGame(this.host(), options.revision, this.config);
    this.bindInput();
  }

  /** Re-reads the canvas placement; box resizes are observed, `object-fit` changes are not. */
  relayout(): void {
    this.domText.relayout();
  }
  /** `dom` adds selectable text over the text of the game. */
  setTextMode(mode: 'native' | 'dom'): void {
    this.domText.setEnabled(mode === 'dom');
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    void this.audio.unlock().catch(() => {});
    this.canvas.focus({preventScroll: true});
    this.load().then(
      () => {
        this.clock = performance.now();
        this.animate();
      },
      (error: unknown) => this.stop(error),
    );
  }

  private async load(): Promise<void> {
    this.config.restore(await this.options.saves.read(CONFIG_FILE));
    if (this.abort.signal.aborted) return;
    await this.game.start();
  }

  private animate(): void {
    if (this.abort.signal.aborted) return;
    this.animation = requestAnimationFrame(() => this.animate());
    const now = performance.now();
    // A tab that was hidden continues where it stopped.
    if (now - this.clock > 250) this.clock = now - FRAME_MS;
    let advanced = false;
    try {
      while (this.clock + FRAME_MS <= now) {
        this.clock += FRAME_MS;
        this.time += FRAME_MS;
        this.game.frame(this.time);
        advanced = true;
      }
      if (advanced && !this.movieShown && !this.abort.signal.aborted) {
        this.game.draw();
        this.domText.update();
      }
    } catch (error) {
      this.stop(error);
    }
  }
  private stop(error?: unknown): void {
    cancelAnimationFrame(this.animation);
    this.options.exit(error);
  }

  private host(): HimorogiHost {
    const {document, files} = this.options;
    const rasterizers = {
      mincho: new CanvasGlyphRasterizer(document, [FACES.mincho]),
      gothic: new CanvasGlyphRasterizer(document, [FACES.gothic]),
    };
    return {
      canvas: this.frame,
      cursor: {
        setVisible: (visible) => {
          this.canvas.style.cursor = visible ? '' : 'none';
        },
      },
      display: this.options.display,
      loadImage: (path) => this.picture(path),
      decodeImage: (bytes) => this.decodeBitmap(bytes, 'image/bmp'),
      prefetchImage: (path) => void this.picture(path).catch(() => undefined),
      readScript: (name) => files.read(`script/${name}`),
      readFile: (path) => files.read(path),
      createTextLayer: (width, height, {face = 'mincho', button} = {}) =>
        new BrowserTextLayer(document, rasterizers[face], width, height, button),
      playSound: (path, loop, volume) => this.playSound(path, loop, volume),
      playMovie: (path, skippable) => this.playMovie(path, skippable),
      saveConfig: (bytes) => this.options.saves.write(CONFIG_FILE, bytes),
      readSave: (name) => this.options.saves.read(name),
      writeSave: (name, bytes) => this.options.saves.write(name, bytes),
      localTime: () => new Date(),
      notice: (message) => this.options.notice(message),
      diagnostic: (message) => this.options.diagnostic(message),
      quit: () => this.stop(),
      random: () => Math.random(),
    };
  }

  private picture(path: string): Promise<BrowserPicture | null> {
    const key = path.toLowerCase();
    let picture = this.pictures.get(key);
    // Reinserting keeps the most recently used pictures last.
    if (picture) this.pictures.delete(key);
    else {
      picture = this.decode(key);
      picture.catch(() => this.pictures.delete(key));
    }
    this.pictures.set(key, picture);
    for (const oldest of this.pictures.keys()) {
      if (this.pictures.size <= PICTURE_CACHE) break;
      this.pictures.delete(oldest);
    }
    return picture;
  }
  private async decode(path: string): Promise<BrowserPicture | null> {
    const bytes = await this.options.files.read(path);
    if (!bytes) return null;
    const type = path.endsWith('.png') ? 'image/png' : 'image/bmp';
    return this.decodeBitmap(bytes, type);
  }
  private async decodeBitmap(bytes: Uint8Array, type: string): Promise<BrowserPicture> {
    const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], {type}), {
      colorSpaceConversion: 'none',
    });
    return new BrowserPicture(bitmap);
  }

  private playSound(path: string, loop: boolean, volume: number): HimorogiSound {
    let voice: AudioVoice | null = null;
    let stopped = false,
      failed = false;
    this.audio.prepare(0, this.soundPaths.push(path) - 1, loop).then(
      (prepared) => {
        if (stopped) return prepared.dispose();
        voice = prepared;
        voice.volume(volume / 100);
        voice.pause(false);
      },
      (error: unknown) => {
        failed = true;
        if (!stopped) this.options.diagnostic(error instanceof Error ? error.message : `${error}`);
      },
    );
    return {
      setVolume: (value) => {
        volume = value;
        voice?.volume(value / 100);
      },
      ended: () => stopped || failed || (voice?.ended() ?? false),
      stop: () => {
        stopped = true;
        voice?.dispose();
        voice = null;
      },
    };
  }

  /** Plays a movie above the game until it ends or the right button or Control skips it. */
  private async playMovie(path: string, skippable: boolean): Promise<boolean> {
    let voice: StreamMovieVoice | undefined;
    let shown: YuvFrame | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    try {
      const source = await this.options.files.open(path);
      if (!source) throw new Error('It is missing.');
      const playing = new StreamMovieVoice(this.context, await workerSourceOf(source));
      voice = playing;
      playing.pause(false);
      await new Promise<void>((resolve, reject) => {
        timer = setInterval(() => {
          try {
            if (this.abort.signal.aborted) return resolve();
            if (skippable && this.game.input.holdsControl) return resolve();
            const snapshot = playing.snapshot();
            const info = playing.metadata;
            if (info && snapshot.frame && snapshot.frame !== shown) {
              shown = snapshot.frame;
              if (this.movieCanvas.width !== info.width) this.movieCanvas.width = info.width;
              if (this.movieCanvas.height !== info.height) this.movieCanvas.height = info.height;
              this.movieRenderer ??= new YuvRenderer(this.movieCanvas);
              this.movieRenderer.draw(snapshot.frame);
              if (!this.movieShown) {
                this.movieShown = true;
                this.movieCanvas.style.display = '';
                this.frame.forgetText();
                this.domText.update();
              }
            }
            if (snapshot.status === 6) resolve();
          } catch (error) {
            reject(error);
          }
        }, 16);
        if (skippable) this.skipMovie = resolve;
      });
      if (this.abort.signal.aborted) return false;
      if (shown && this.movieRenderer) {
        // The WebGL buffer is only readable in the task that drew it.
        this.movieRenderer.draw(shown);
        this.frame.showMovie(this.movieCanvas);
      }
      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.options.diagnostic(`Movie ${path}: ${reason}`);
      this.options.notice(`A movie could not be played: ${reason}`);
      return false;
    } finally {
      clearInterval(timer);
      this.skipMovie = null;
      voice?.dispose();
      this.movieCanvas.style.display = 'none';
      this.movieShown = false;
    }
  }

  private press(button: 'left' | 'right'): void {
    if (button === 'right' && this.skipMovie) this.skipMovie();
    else this.game.input.press(button);
  }
  private click(button: 'left' | 'right'): void {
    this.press(button);
    this.game.input.release();
  }

  private drainTouch(): void {
    const {input} = this.game;
    const pan = this.touch.takePan();
    if (pan) input.pan(pan.x, pan.y);
    for (const {x, y, buttons, pressedButtons} of this.touch.frames()) {
      input.move(x, y);
      if (pressedButtons & 1) this.press('left');
      if (pressedButtons & 2) this.press('right');
      if (this.touchButtons && !buttons) input.release();
      this.touchButtons = buttons;
    }
    if (this.touch.active && !this.touchTimer)
      this.touchTimer = setTimeout(() => {
        this.touchTimer = null;
        this.drainTouch();
      }, 100);
  }

  private bindInput(): void {
    const {signal} = this.abort;
    const {canvas} = this;
    const {input} = this.game;
    const touchPoint = (event: PointerEvent): TouchMousePoint => {
      const {x, y} = canvasPoint(this.canvas, event);
      return {x, y, inside: x >= 0 && y >= 0 && x < WIDTH && y < HEIGHT};
    };
    const client = (event: PointerEvent) => ({x: event.clientX, y: event.clientY});
    canvas.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerType === 'touch') {
          this.touch.move(event.pointerId, touchPoint(event), client(event));
          return this.drainTouch();
        }
        const {x, y} = canvasPoint(this.canvas, event);
        input.move(x, y);
        // A button pressed while another is held is reported as a movement.
        if (event.button === 0 && event.buttons & 1) this.press('left');
        else if (event.button === 2 && event.buttons & 2) {
          this.rightOnCanvas = true;
          this.press('right');
        }
      },
      {signal},
    );
    canvas.addEventListener(
      'pointerdown',
      (event) => {
        if (event.pointerType === 'touch') {
          if (!this.touch.down(event.pointerId, event.isPrimary, touchPoint(event), client(event)))
            return;
          event.preventDefault();
          return this.drainTouch();
        }
        const {x, y} = canvasPoint(this.canvas, event);
        input.move(x, y);
        canvas.focus({preventScroll: true});
        if (event.button === 0) this.press('left');
        else if (event.button === 2) this.press('right');
      },
      {signal},
    );
    canvas.addEventListener(
      'pointerup',
      (event) => {
        if (event.pointerType === 'touch') {
          this.touch.up(event.pointerId, touchPoint(event), client(event));
          return this.drainTouch();
        }
        input.release();
      },
      {signal},
    );
    canvas.addEventListener(
      'pointercancel',
      (event) => {
        if (event.pointerType !== 'touch') return input.release();
        this.touch.cancel(event.pointerId);
        this.drainTouch();
      },
      {signal},
    );
    canvas.addEventListener('contextmenu', (event) => event.preventDefault(), {signal});
    const notches = new WheelNotches();
    canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const notch = notches.take(event);
        if (notch) input.scroll(-notch);
      },
      {signal, passive: false},
    );
    this.panel.addEventListener(
      'pointerdown',
      ({button, target}) => {
        this.rightOnCanvas = button === 2 && target === canvas;
      },
      {signal, capture: true},
    );
    // Keys reach the game from the canvas or its text.
    this.panel.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Control') {
          this.skipMovie?.();
          // Control copies a selection.
          if (!this.domText.selected) input.holdControl();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          if (!event.repeat) this.press('left');
        } else if (event.key === ' ') {
          event.preventDefault();
          if (!event.repeat) this.game.pressSpace();
        } else if (event.key === 'Escape' && this.skipMovie) this.skipMovie();
      },
      {signal},
    );
    this.panel.addEventListener(
      'keyup',
      (event) => {
        if (event.key === 'Control') input.releaseControl();
        else if (event.key === 'Enter' || event.key === ' ') input.release();
      },
      {signal},
    );
    // The release of a key that is held goes to whatever has the focus by then.
    const {document} = this.options;
    const inPanel = (node: Node | null): boolean => this.panel.contains(node);
    this.panel.addEventListener(
      'focusout',
      ({relatedTarget}) => {
        if (inPanel(relatedTarget as Node | null)) return;
        // Text that is taken away loses the focus, and the canvas gets it at once.
        queueMicrotask(() => {
          if (!inPanel(document.activeElement)) input.releaseControl();
        });
      },
      {signal},
    );
    document.defaultView?.addEventListener('blur', () => input.releaseControl(), {signal});
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState !== 'hidden') return;
        input.releaseControl();
        // A hidden page may be discarded without another event.
        this.game.saveProgress();
      },
      {signal},
    );
  }

  dispose(): void {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    cancelAnimationFrame(this.animation);
    if (this.touchTimer) clearTimeout(this.touchTimer);
    this.touch.clear();
    this.skipMovie?.();
    this.game.dispose();
    this.domText.dispose();
    for (const picture of this.pictures.values()) void picture.then(closePicture, () => {});
    this.pictures.clear();
    this.movieRenderer?.dispose();
    this.audio.dispose();
  }
}
