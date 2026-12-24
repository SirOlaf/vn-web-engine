import type {HimorogiSound} from './host.js';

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
