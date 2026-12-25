import type {HimorogiConfig} from '../../config.js';
import type {ExtrasPage, HimorogiOpening, HimorogiRevision} from '../../revision.js';
import type {ScenarioState, Snapshot} from '../../save-data.js';
import {requirePicture, type HimorogiHost, type HimorogiImage} from '../host.js';
import type {HimorogiInput} from '../input.js';
import {radians} from '../tween.js';

/** Screens another screen or the message window can open. */
export type ScreenName =
  'save' | 'load' | 'configuration' | 'backlog' | 'exit' | 'extras' | ExtrasPage;

export type ScreenAction =
  /** Returns to what is below. */
  | {readonly kind: 'close'}
  | {readonly kind: 'open'; readonly screen: ScreenName}
  /** Crossfades to the title: to its menu, or to its opening with the music from the start. */
  | {readonly kind: 'title'; readonly opening: boolean; readonly duration: number}
  /** Begins a scenario, with its first script unless another one is named. */
  | {readonly kind: 'new-game'; readonly script?: string}
  /** Plays a script by itself, and then shows the endings again. */
  | {readonly kind: 'replay'; readonly script: string}
  /** Ends a replay in front of black. */
  | {readonly kind: 'endings'}
  /**
   * Restores a save below this screen, which then fades out by itself, or removes the screen and
   * crossfades to the save. The scenario goes on after the crossfade.
   */
  | {
      readonly kind: 'restore';
      readonly state: ScenarioState;
      readonly crossfade?: number;
      /** Skips pushing `LoadBehindBlack` when it is already on top. */
      readonly immediate?: true;
    }
  | {readonly kind: 'quit'};

/** A screen above the scenario. While it is shown, the scenario below stands still. */
export interface Screen {
  readonly name: string;
  update(now: number): ScreenAction | null;
  draw(): void;
  /** Shows something larger than the screen, which a finger can drag. */
  readonly pans?: boolean;
  /** Another screen opened above this one. */
  cover?(): void;
}

/** What screens may do to the game. */
export interface ScreenContext {
  readonly host: HimorogiHost;
  readonly config: HimorogiConfig;
  readonly revision: HimorogiRevision;
  readonly input: HimorogiInput;
  /** Stops the game until `work` is done. */
  wait(work: Promise<void>): void;
  /** Plays an interface sound from `se.iga`. */
  play(name: string): void;
  /** The interface sound played last is over. */
  soundEnded(): boolean;
  stopSound(): void;
  readonly music: {
    /** `null` stops it. */
    play(name: string | null): void;
    fadeOut(duration: number): void;
    refreshVolume(): void;
  };
  readonly voice: {
    /** Plays a line with the volume of its character. */
    say(name: string): void;
    play(name: string, volume: number): void;
    setVolume(volume: number): void;
    ended(): boolean;
    stop(): void;
  };
  /** Lets what is on the canvas fade out over what is drawn from now on. */
  crossfade(duration: number): void;
  /** A crossfade is still running. The player can end it. */
  crossfading(): boolean;
  /** Writes a save. Returns false when it could not be stored, which the player is told. */
  save(slot: number, snapshot: Snapshot): Promise<boolean>;
}

export type Rect = readonly [left: number, top: number, right: number, bottom: number];

/** Loads a picture a screen cannot do without. */
export function screenPicture(host: HimorogiHost, name: string): Promise<HimorogiImage> {
  return requirePicture(host, `system/${name}`);
}
/** Loads the pictures of a screen together. */
export function screenPictures<const Names extends readonly string[]>(
  host: HimorogiHost,
  ...names: Names
): Promise<{-readonly [K in keyof Names]: HimorogiImage}> {
  const pictures = Promise.all(names.map((name) => screenPicture(host, name)));
  return pictures as Promise<{-readonly [K in keyof Names]: HimorogiImage}>;
}

type Progress = Pick<ScreenContext, 'config' | 'revision'>;
/** What comes before the title, which changes once the volume is finished. */
export function opening({config, revision}: Progress): HimorogiOpening {
  return revision.openings[config.completion(revision)]!;
}
/** Track of the title. */
export const titleTrack = (context: Progress): string => opening(context).music;

/** Draws part of a picture in its own size. */
export function blit(
  {host}: Pick<ScreenContext, 'host'>,
  image: HimorogiImage,
  [x, y]: readonly [number, number, ...number[]],
  width: number,
  height: number,
  sourceX: number,
  sourceY: number,
  alpha = 255,
): void {
  host.canvas.draw(image, x, y, width, height, sourceX, sourceY, width, height, alpha);
}
/** Draws a whole picture at a position. */
export function blitWhole(
  context: Pick<ScreenContext, 'host'>,
  image: HimorogiImage,
  x: number,
  y: number,
  alpha = 255,
): void {
  blit(context, image, [x, y], image.width, image.height, 0, 0, alpha);
}

/** Opacities change linearly from the first to the second value. */
export type Opacity = readonly [from: number, to: number];
export const OPACITY_HIDDEN: Opacity = [0, 0],
  OPACITY_SHOWN: Opacity = [255, 255],
  OPACITY_APPEARS: Opacity = [0, 255],
  OPACITY_VANISHES: Opacity = [255, 0];

export const mixOpacity = ([from, to]: Opacity, progress: number): number =>
  Math.trunc(from + (to - from) * progress);

/** Opacity of a button that lights up once after it was pressed. */
export const flash = (progress: number): number =>
  Math.trunc(Math.sin(radians(180 * progress)) * 255);

/** The player ends a fade early, or has turned such effects off. */
export function endsEffects({input, config}: Pick<ScreenContext, 'input' | 'config'>): boolean {
  return input.left || input.control || config.skipEffects;
}

/** A timed stage of a screen, which the player can end early. */
export class Stage {
  progress = 0;
  private started: number | null = null;

  constructor(
    private readonly context: Pick<ScreenContext, 'config' | 'input'>,
    private readonly duration: number,
    private readonly hurry = true,
  ) {}

  /** Returns true once the stage is over. */
  update(now: number): boolean {
    this.started ??= now;
    this.progress = Math.min(1, (now - this.started) / this.duration);
    if (this.hurry && endsEffects(this.context)) this.progress = 1;
    if (this.progress < 1) return false;
    this.context.input.clear();
    return true;
  }
  /** Opacity that grows with the stage. */
  get alpha(): number {
    return Math.trunc(255 * this.progress);
  }
}

/**
 * The frame most screens share: a full picture fades in, the player uses it, the button that
 * leaves it lights up, and it fades out again. Leaving for the title needs no fade, because the
 * title takes over with a crossfade.
 */
export abstract class PageScreen implements Screen {
  abstract readonly name: string;
  /** Opacity of the page. */
  protected alpha = 0;
  /** Opacity of the button that was pressed to leave. */
  protected flashAlpha = 0;
  private phase: 'open' | 'active' | 'flash' | 'close' = 'open';
  private stage: Stage;
  private destination: 'close' | 'title' = 'close';

  protected constructor(
    protected readonly context: ScreenContext,
    private readonly base: HimorogiImage,
    fadeIn: number,
    private readonly fadeOut: number,
  ) {
    this.stage = new Stage(context, fadeIn);
  }

  /** The player uses the page. */
  protected abstract interact(now: number): ScreenAction | null;
  protected abstract drawContents(): void;

  protected leave(destination: 'close' | 'title'): null {
    this.destination = destination;
    this.phase = 'flash';
    this.stage = new Stage(this.context, 500);
    return null;
  }
  /** Fades out without a button lighting up. */
  protected fadeAway(): void {
    this.phase = 'close';
    this.stage = new Stage(this.context, this.fadeOut);
  }
  /** Is there at once, without fading in. */
  appear(): void {
    this.phase = 'active';
    this.alpha = 255;
  }
  protected get flashing(): boolean {
    return this.phase === 'flash';
  }
  /** The player has left the page, which may still be visible. */
  protected get leaving(): boolean {
    return this.phase === 'flash' || this.phase === 'close';
  }
  /** What is below the page is visible. */
  get fading(): boolean {
    return this.phase === 'open' || this.phase === 'close';
  }

  update(now: number): ScreenAction | null {
    switch (this.phase) {
      case 'open': {
        const done = this.stage.update(now);
        this.alpha = this.stage.alpha;
        if (done) this.phase = 'active';
        return null;
      }
      case 'active':
        return this.interact(now);
      case 'flash': {
        const done = this.stage.update(now);
        this.flashAlpha = flash(this.stage.progress);
        if (!done) return null;
        if (this.destination === 'title') {
          const duration = this.context.revision.layout.returnToTitle;
          return {kind: 'title', opening: false, duration};
        }
        this.fadeAway();
        return null;
      }
      case 'close': {
        const done = this.stage.update(now);
        this.alpha = 255 - this.stage.alpha;
        return done ? {kind: 'close'} : null;
      }
    }
  }

  draw(): void {
    blitWhole(this.context, this.base, 0, 0, this.alpha);
    this.drawContents();
  }
}

/** Index of the area under the pointer, or -1. */
export function hoveredArea(input: HimorogiInput, areas: readonly Rect[]): number {
  return areas.findIndex((area) => input.inside(area));
}
/**
 * The button under the pointer, and whether the player chose it, which is heard. The right button
 * chooses the one that cancels.
 */
export function chooseButton(
  {input, play}: Pick<ScreenContext, 'input' | 'play'>,
  areas: readonly Rect[],
  cancel: number,
): {readonly hovered: number; readonly chosen: boolean} {
  const hovered = input.right ? cancel : hoveredArea(input, areas);
  if (!input.left && !input.right) return {hovered, chosen: false};
  input.clear();
  if (hovered < 0) return {hovered, chosen: false};
  play(hovered === cancel ? 'sys_cancel' : 'sys_ok');
  return {hovered, chosen: true};
}
