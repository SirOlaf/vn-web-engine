import type {HimorogiSound} from './host.js';

/** A sound with the engine's linear volume fades (0x10013720). */
export class ScriptSound {
  private fade: {from: number; to: number; started: number; duration: number} | null = null;
  constructor(
    private readonly sound: HimorogiSound,
    private volume: number,
  ) {}

  fadeIn(now: number, duration: number): void {
    this.begin(0, this.volume, now, duration);
  }
  fadeOut(now: number, duration: number): void {
    this.begin(this.volume, 0, now, duration);
  }
  update(now: number): void {
    if (!this.fade) return;
    const {from, to, started, duration} = this.fade;
    const progress = Math.min(1, (now - started) / duration);
    this.sound.setVolume(from + Math.trunc((to - from) * progress));
    if (progress === 1) this.fade = null;
  }
  /** Follows the player's volume setting, ending a fade. */
  setVolume(volume: number): void {
    this.volume = volume;
    this.fade = null;
    this.sound.setVolume(volume);
  }
  stop(): void {
    this.sound.stop();
  }

  private begin(from: number, to: number, now: number, duration: number): void {
    this.fade = {from, to, started: now, duration: Math.max(1, duration)};
    this.sound.setVolume(from);
  }
}
