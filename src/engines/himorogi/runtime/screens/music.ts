import type {HimorogiImage} from '../host.js';
import {GalleryScreen} from './gallery.js';
import {
  blit,
  hoveredArea,
  screenPicture,
  type Rect,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const trackArea = (index: number): Rect => {
  const x = 248 * (index % 4) + 154,
    y = 61 * Math.floor(index / 4) + 140;
  return [x, y, x + 228, y + 32];
};
/** Previous, play or stop, next. */
const CONTROLS: readonly Rect[] = [483, 593, 703].map((x) => [x, 470, x + 95, 505]);
const PREVIOUS = 0,
  TOGGLE = 1;
/** Pictures of the controls, with the lit ones below; the last one starts a stopped track. */
const CONTROL_X = [0, 96, 192] as const,
  PLAY_X = 288;

/** The music room (0x10031F40). */
export class MusicScreen extends GalleryScreen {
  readonly name = 'music';
  private playing = true;
  private track: number;
  private hovered = -1;
  private hoveredControl = -1;

  private constructor(context: ScreenContext, base: HimorogiImage, parts: HimorogiImage) {
    super(context, base, parts, {title: [0, 300], close: [120, 300]});
    // The title's music is still playing.
    this.track = this.tracks.indexOf(this.titleTrack);
  }
  static async load(context: ScreenContext): Promise<MusicScreen> {
    const [base, parts] = await Promise.all([
      screenPicture(context.host, 'view_music.png'),
      screenPicture(context.host, 'view_music_p.png'),
    ]);
    return new MusicScreen(context, base, parts);
  }

  private get tracks(): readonly string[] {
    return this.context.revision.tracks;
  }
  private get titleTrack(): string {
    const {config, revision} = this.context;
    return config.isCleared(1) ? revision.titleMusic.cleared : revision.titleMusic.first;
  }

  protected interact(): ScreenAction | null {
    const {context} = this;
    const {input} = context;
    this.hovered = this.tracks.findIndex((_, i) => i !== this.track && input.inside(trackArea(i)));
    this.hoveredControl = hoveredArea(input, CONTROLS);
    if (this.updateExit() || !input.left) return null;
    input.clear();
    if (this.hovered >= 0) {
      this.playing = true;
      this.select(this.hovered);
    } else if (this.hoveredControl >= 0) {
      context.play('sys_ok');
      if (this.hoveredControl === TOGGLE) {
        this.playing = !this.playing;
        this.select(this.track);
      } else this.select(this.track + (this.hoveredControl === PREVIOUS ? -1 : 1));
    }
    return null;
  }
  private select(track: number): void {
    this.track = (track + this.tracks.length) % this.tracks.length;
    this.context.music.play(this.playing ? this.tracks[this.track]! : null);
  }
  protected override beforeLeaving(): void {
    if (this.playing && this.tracks[this.track] === this.titleTrack) return;
    this.context.music.play(this.titleTrack);
  }

  protected drawContents(): void {
    const {context, parts, alpha} = this;
    CONTROLS.forEach((area, i) => {
      const x = i === TOGGLE && !this.playing ? PLAY_X : CONTROL_X[i]!;
      blit(context, parts, area, 95, 35, x, 376, alpha);
      if (i === this.hoveredControl) blit(context, parts, area, 95, 35, x, 412, alpha);
    });
    this.drawExit();
    for (const track of [this.hovered, this.track]) {
      if (track < 0) continue;
      const [x, y] = trackArea(track);
      const sourceY = 61 * Math.floor(track / 4);
      blit(context, parts, [x - 9, y - 8], 246, 48, 248 * (track % 4), sourceY, alpha);
    }
  }
}
