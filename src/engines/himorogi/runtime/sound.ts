import type {HimorogiHost, HimorogiSound} from './host.js';

/** A sound with the engine's linear volume fades (0x10013720). */
export class ScriptSound {
  private fade: {out: boolean; progress: number; started: number; duration: number} | null = null;
  constructor(
    private readonly sound: HimorogiSound,
    private volume: number,
  ) {}

  fadeIn(now: number, duration: number): void {
    this.begin(false, now, duration);
  }
  fadeOut(now: number, duration: number): void {
    this.begin(true, now, duration);
  }
  update(now: number): void {
    const {fade} = this;
    if (!fade || fade.progress === 1) return;
    fade.progress = Math.min(1, (now - fade.started) / fade.duration);
    this.apply();
  }
  /** Follows the player's volume setting. A fade goes on, and what faded out stays silent. */
  setVolume(volume: number): void {
    this.volume = volume;
    this.apply();
  }
  stop(): void {
    this.sound.stop();
  }

  private begin(out: boolean, now: number, duration: number): void {
    this.fade = {out, progress: 0, started: now, duration: Math.max(1, duration)};
    this.apply();
  }
  private apply(): void {
    const {volume, fade} = this;
    const faded = fade ? Math.trunc(volume * fade.progress) : volume;
    this.sound.setVolume(fade?.out ? volume - faded : faded);
  }
}

/** A percentage of the player's volume that a script ramps down and up again. */
export class VolumeLevel {
  percent = 100;
  private ramp: {from: number; to: number; started: number; duration: number} | null = null;

  /** The percentage once it no longer changes. */
  get target(): number {
    return this.ramp?.to ?? this.percent;
  }
  set(percent: number): void {
    this.percent = percent;
    this.ramp = null;
  }
  rampTo(to: number, now: number, duration: number): void {
    this.ramp = {from: this.percent, to, started: now, duration: Math.max(1, duration)};
  }
  /** Returns true while the percentage changes. */
  update(now: number): boolean {
    if (!this.ramp) return false;
    const {from, to, started, duration} = this.ramp;
    const progress = Math.min(1, (now - started) / duration);
    this.percent = from + Math.trunc((to - from) * progress);
    if (progress === 1) this.ramp = null;
    return true;
  }
  of(volume: number): number {
    return Math.trunc((volume * this.percent) / 100);
  }
}

/** The music, or one of the effect channels. */
export class SoundChannel {
  /** The file the script asked for, which a save keeps. Other sounds may play in its place. */
  name = '';
  readonly level = new VolumeLevel();
  /** Whether the effect that plays again after a fast-forward loops, or null for none. */
  resumedLoop: boolean | null = null;
  private sound: ScriptSound | null = null;

  constructor(private readonly host: HimorogiHost) {}

  /** Something was started here and not stopped, although it may be over or silent. */
  get playing(): boolean {
    return this.sound !== null;
  }
  play(path: string, loop: boolean, volume: number): void {
    this.stop();
    this.sound = new ScriptSound(this.host.playSound(path, loop, volume), volume);
  }
  stop(): void {
    this.sound?.stop();
    this.sound = null;
  }
  /** Stops, and forgets what the script asked for. */
  reset(): void {
    this.stop();
    this.name = '';
    this.resumedLoop = null;
    this.level.set(100);
  }
  fadeIn(now: number, duration: number): void {
    this.sound?.fadeIn(now, duration);
  }
  fadeOut(now: number, duration: number): void {
    this.sound?.fadeOut(now, duration);
  }
  /** `volume` is the player's setting, of which the channel plays its percentage. */
  update(now: number, volume: number): void {
    this.sound?.update(now);
    if (this.level.update(now)) this.setVolume(volume);
  }
  setVolume(volume: number): void {
    this.sound?.setVolume(this.level.of(volume));
  }
}
