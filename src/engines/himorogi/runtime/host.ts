import type {PlacedGlyph} from './text-layout.js';

/** A decoded picture, or a text layer, that can be drawn. */
export interface HimorogiImage {
  readonly width: number;
  readonly height: number;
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
  /** Resolves to null when the installation has no such picture. */
  loadImage(path: string): Promise<HimorogiImage | null>;
  /** Hints that a picture will be needed soon. */
  prefetchImage(path: string): void;
  readScript(name: string): Promise<Uint8Array | null>;
  createTextLayer(width: number, height: number): HimorogiTextLayer;
  playSound(path: string, loop: boolean, volume: number): HimorogiSound;
  /**
   * Plays a movie to its end; `skippable` once it has been seen. Leaves its last picture on
   * the canvas and resolves to true, or to false when the movie could not be played.
   */
  playMovie(path: string, skippable: boolean): Promise<boolean>;
  saveConfig(bytes: Uint8Array): void;
  /** A command of the message window whose screen this engine does not provide. */
  unavailable(command: string): void;
  diagnostic(message: string): void;
  /** The scenario returned to the title. */
  ended(): void;
  random(): number;
}

/** Loads a picture and reports it when the installation does not have it. */
export async function loadPicture(host: HimorogiHost, path: string): Promise<HimorogiImage | null> {
  const image = await host.loadImage(path);
  if (!image) host.diagnostic(`Missing picture ${path}`);
  return image;
}
