import type {HimorogiConfig} from '../config.js';
import type {HimorogiRevision} from '../revision.js';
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
  /** It was asked for as a loop, which plays again after a fast-forward. */
  loops = false;
  private sound: ScriptSound | null = null;

  constructor(
    private readonly host: HimorogiHost,
    private readonly folder: 'bgm' | 'se',
    /** The player's volume setting, of which the channel plays its percentage. */
    private readonly setting: () => number,
  ) {}

  /** Something was started here and not stopped, although it may be over or silent. */
  get playing(): boolean {
    return this.sound !== null;
  }
  /** Plays what the script asked for, or another file in its place. */
  play(name = this.name, loop = this.loops): void {
    this.stop();
    const volume = this.volume;
    const path = `${this.folder}/${name}.ogg`;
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
    this.level.set(100);
  }
  fadeIn(now: number, duration: number): void {
    this.sound?.fadeIn(now, duration);
  }
  fadeOut(now: number, duration: number): void {
    this.sound?.fadeOut(now, duration);
  }
  update(now: number): void {
    this.sound?.update(now);
    if (this.level.update(now)) this.refreshVolume();
  }
  /** Follows the player's setting and the level. */
  refreshVolume(): void {
    this.sound?.setVolume(this.volume);
  }
  private get volume(): number {
    return this.level.of(this.setting());
  }
}

/** The voice of a message, or of a screen. */
export class VoiceChannel {
  private sound: HimorogiSound | null = null;

  constructor(
    private readonly host: HimorogiHost,
    private readonly config: HimorogiConfig,
    private readonly revision: Pick<HimorogiRevision, 'voices' | 'revealed'>,
  ) {}

  /** Something was started here and not stopped, although it may be over. */
  get playing(): boolean {
    return this.sound !== null;
  }
  /** Plays a line at the volume of its character. An empty name only ends the one before. */
  say(name: string): void {
    if (!name) return this.stop();
    const {revealed, voices} = this.revision;
    const listed = voices.indexOf(name.slice(0, 3).toLowerCase());
    const unknown = revealed && listed >= revealed.from && !this.config.flag(revealed.flag);
    const character = listed < 0 || unknown ? voices.length : listed;
    this.play(name, this.config.voiceVolume(character));
  }
  play(name: string, volume: number): void {
    this.stop();
    this.sound = this.host.playSound(`voice/${name}.ogg`, false, volume);
  }
  setVolume(volume: number): void {
    this.sound?.setVolume(volume);
  }
  ended(): boolean {
    return this.sound?.ended() ?? false;
  }
  stop(): void {
    this.sound?.stop();
    this.sound = null;
  }
}
