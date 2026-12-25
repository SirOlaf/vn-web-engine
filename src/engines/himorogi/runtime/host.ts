import type {CursorHost} from '../../../input/cursor-host.js';
import type {PlacedGlyph} from './text-layout.js';

/** ＭＳ 明朝, or ＭＳ ゴシック for the messages of the save slots. */
export type TextFace = 'mincho' | 'gothic';

/** A decoded picture, or a text layer, that can be drawn. */
export interface HimorogiImage {
  readonly width: number;
  readonly height: number;
}

export interface TextLayerOptions {
  /** ＭＳ 明朝 without it. */
  readonly face?: TextFace;
  /** The text lies on something the player clicks. */
  readonly button?: boolean;
}

/** A transparent layer that text is written on. */
export interface HimorogiTextLayer extends HimorogiImage {
  clear(): void;
  /** Writes a glyph in a `0xRRGGBB` colour. */
  add(glyph: PlacedGlyph, color: number): void;
}

/** The 1280x720 frame. Every picture is drawn with straight alpha over what is there. */
export interface HimorogiCanvas {
  fill(color: number, alpha?: number): void;
  draw(
    image: HimorogiImage,
    x: number,
    y: number,
    width: number,
    height: number,
    sourceX: number,
    sourceY: number,
    sourceWidth: number,
    sourceHeight: number,
    /** 0 to 255. */
    alpha?: number,
  ): void;
  /** Keeps the last presented frame for a crossfade. */
  capture(): void;
  /** Draws the captured frame over the current one. */
  drawCaptured(alpha: number): void;
  /** The last presented frame in another size, as RGBA rows from the top. */
  thumbnail(width: number, height: number): Uint8ClampedArray;
}

/** How the game is presented on the player's screen. */
export interface HimorogiDisplay {
  readonly fullScreen: boolean;
  setFullScreen(on: boolean): void;
  /** Full screen ignores the proportions of the game. The host remembers this choice. */
  readonly stretch: boolean;
  setStretch(on: boolean): void;
}

/** A sound that starts playing once it is loaded. */
export interface HimorogiSound {
  /** 0 to 100; the native decibel curve makes this the amplitude in percent. */
  setVolume(volume: number): void;
  ended(): boolean;
  stop(): void;
}

export interface HimorogiHost {
  readonly canvas: HimorogiCanvas;
  readonly cursor: Pick<CursorHost, 'setVisible'>;
  readonly display: HimorogiDisplay;
  /** Resolves to null when the installation has no such picture. */
  loadImage(path: string): Promise<HimorogiImage | null>;
  /** Decodes a bitmap that is not part of the installation. */
  decodeImage(bytes: Uint8Array): Promise<HimorogiImage>;
  /** Hints that a picture will be needed soon. */
  prefetchImage(path: string): void;
  readScript(name: string): Promise<Uint8Array | null>;
  /** Reads another file as it is, or resolves to null when the installation does not have it. */
  readFile(path: string): Promise<Uint8Array | null>;
  createTextLayer(width: number, height: number, options?: TextLayerOptions): HimorogiTextLayer;
  playSound(path: string, loop: boolean, volume: number): HimorogiSound;
  /**
   * Plays a movie to its end; `skippable` once it has been seen. Leaves its last picture on
   * the canvas and resolves to true, or to false when the movie could not be played.
   */
  playMovie(path: string, skippable: boolean): Promise<boolean>;
  saveConfig(bytes: Uint8Array): Promise<void>;
  readSave(name: string): Promise<Uint8Array | null>;
  writeSave(name: string, bytes: Uint8Array): Promise<void>;
  /** The time a save is marked with. */
  localTime(): Date;
  /** Tells the player about something without stopping the game. */
  notice(message: string): void;
  diagnostic(message: string): void;
  /** The player ended the game. */
  quit(): void;
  random(): number;
}

/**
 * The host of a game that can end while it waits. What it asked for does not arrive after that, so
 * nothing goes on that would load, draw or sound. Only writes are still reported: the configuration
 * remembers a stored save, and the player is told of one that failed.
 */
export function untilEnded(host: HimorogiHost, ended: () => boolean): HimorogiHost {
  const arriving = <T>(answer: Promise<T>): Promise<T> =>
    new Promise((resolve, reject) => {
      answer.then(
        (value) => {
          if (!ended()) resolve(value);
        },
        (error: unknown) => {
          if (!ended()) reject(error);
        },
      );
    });
  const answers: Partial<HimorogiHost> = {
    loadImage: (path) => arriving(host.loadImage(path)),
    decodeImage: (bytes) => arriving(host.decodeImage(bytes)),
    readScript: (name) => arriving(host.readScript(name)),
    readFile: (path) => arriving(host.readFile(path)),
    playMovie: (path, skippable) => arriving(host.playMovie(path, skippable)),
    readSave: (name) => arriving(host.readSave(name)),
  };
  return Object.assign(Object.create(host) as HimorogiHost, answers);
}

/** Loads a picture and reports it when the installation does not have it. */
export async function loadPicture(host: HimorogiHost, path: string): Promise<HimorogiImage | null> {
  const image = await host.loadImage(path);
  if (!image) host.diagnostic(`Missing picture ${path}`);
  return image;
}
/** Loads a picture the game cannot do without. */
export async function requirePicture(host: HimorogiHost, path: string): Promise<HimorogiImage> {
  const image = await host.loadImage(path);
  if (!image) throw new Error(`The picture ${path} is missing.`);
  return image;
}
