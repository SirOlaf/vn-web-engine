import type {HimorogiSequence, SequencePicture} from '../../revision.js';
import type {HimorogiImage} from '../host.js';
import {
  blitWhole,
  mixOpacity,
  OPACITY_APPEARS as RISES,
  OPACITY_HIDDEN as NONE,
  OPACITY_SHOWN as FULL,
  OPACITY_VANISHES as FALLS,
  screenPictures,
  type Opacity,
  type Screen,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const WHITE = 0xffffff;
/** White before the first picture, and as it covers a picture and rests before the next one. */
const WHITE_FIRST = 1000,
  WHITE_IN = 1000,
  WHITE_REST = 500;
const OVERLAY_IN = 600,
  OVERLAY_OUT = 1000,
  OVERLAY_REST = 500;
/** How long a picture stays after its voice. */
const AFTER_VOICE = 1600;
const TITLE_CROSSFADE = 5000;

interface Step {
  readonly page: number;
  readonly overlay?: number;
  readonly white: Opacity;
  readonly overlayAlpha: Opacity;
  readonly duration: number;
  /** Is heard from the beginning of the step. */
  readonly voice?: string;
  /** The duration counts from the end of the voice. */
  readonly afterVoice?: true;
}

const speak = (picture: SequencePicture): Pick<Step, 'voice'> =>
  'voice' in picture ? {voice: picture.voice} : {};
const stay = (picture: SequencePicture): Pick<Step, 'duration' | 'afterVoice'> =>
  'voice' in picture ? {duration: AFTER_VOICE, afterVoice: true} : {duration: picture.hold};

function steps({pages, overlays, end}: HimorogiSequence): Step[] {
  const list: Step[] = [{page: 0, white: FULL, overlayAlpha: NONE, duration: WHITE_FIRST}];
  pages.forEach((picture, page) => {
    const base = {page, overlayAlpha: NONE};
    list.push({...base, white: FALLS, duration: picture.appear, ...speak(picture)});
    list.push({...base, white: NONE, ...stay(picture)});
    if (page === pages.length - 1) return;
    list.push({...base, white: RISES, duration: WHITE_IN});
    list.push({...base, white: FULL, duration: WHITE_REST});
  });
  const page = pages.length - 1;
  overlays.forEach((picture, overlay) => {
    const base = {page, overlay, white: NONE};
    list.push({...base, overlayAlpha: RISES, duration: OVERLAY_IN, ...speak(picture)});
    list.push({...base, overlayAlpha: FULL, ...stay(picture)});
    if (overlay === overlays.length - 1) return;
    list.push({...base, overlayAlpha: FALLS, duration: OVERLAY_OUT});
    list.push({...base, overlayAlpha: NONE, duration: OVERLAY_REST});
  });
  // White covers the last picture, whichever it is.
  const overlay = overlays.length ? overlays.length - 1 : undefined;
  list.push({page, overlay, white: RISES, overlayAlpha: FULL, duration: end});
  return list;
}

/**
 * Pictures and voices before the title of a finished volume (0x1000F970 and 0x10010B30 of Hiver).
 * The player can skip them once they were watched to their end. The setting that turns effects off
 * does not hurry them.
 */
export class SequenceScreen implements Screen {
  readonly name = 'startup';
  private readonly steps: readonly Step[];
  private step = 0;
  private started: number | null = null;
  private progress = 0;
  /** It is over: the title appears out of white, also when the player skips it. */
  private over = false;

  private constructor(
    private readonly context: ScreenContext,
    sequence: HimorogiSequence,
    private readonly pages: readonly HimorogiImage[],
    private readonly overlays: readonly HimorogiImage[],
  ) {
    this.steps = steps(sequence);
  }

  static async load(context: ScreenContext, sequence: HimorogiSequence): Promise<SequenceScreen> {
    const load = (pictures: readonly SequencePicture[]) =>
      screenPictures(context.host, ...pictures.map(({picture}) => picture));
    const [pages, overlays] = await Promise.all([load(sequence.pages), load(sequence.overlays)]);
    return new SequenceScreen(context, sequence, pages, overlays);
  }

  update(now: number): ScreenAction | null {
    const {context} = this;
    const {input, config} = context;
    if (this.over) return {kind: 'title', opening: true, duration: TITLE_CROSSFADE};
    if ((input.left || input.control) && config.sequenceWatched) return this.leave();
    const {duration, voice, afterVoice} = this.steps[this.step]!;
    if (this.started === null) {
      if (afterVoice && !context.soundEnded()) return null;
      if (voice) context.play(voice);
      this.started = now;
    }
    this.progress = Math.min(1, (now - this.started) / duration);
    if (this.progress < 1) return null;
    if (this.step === this.steps.length - 1) {
      config.markSequenceWatched();
      return this.leave();
    }
    this.step++;
    this.started = null;
    this.progress = 0;
    return null;
  }
  private leave(): null {
    this.context.input.clear();
    this.context.stopSound();
    this.over = true;
    return null;
  }

  draw(): void {
    const {context, progress} = this;
    const {page, overlay, white, overlayAlpha} = this.steps[this.step]!;
    blitWhole(context, this.pages[page]!, 0, 0);
    if (overlay !== undefined)
      blitWhole(context, this.overlays[overlay]!, 0, 0, mixOpacity(overlayAlpha, progress));
    const covered = this.over ? 255 : mixOpacity(white, progress);
    if (covered) context.host.canvas.fill(WHITE, covered);
  }
}
