import {byteDataView} from '../../core/binary.js';

/** Name of the configuration in the save storage; it also holds the player's progress. */
export const CONFIG_FILE = 'CONFIG.DAT';
/** Size of `save/config.dat` in every known volume. */
export const CONFIG_SIZE = 68308;

const CLEAR_FLAGS = 331,
  CG_FLAGS = 351,
  CHOICES = 1631,
  READ = 2655,
  READ_COUNT = 0x10000,
  MOVIES = 68191,
  FLAGS = 68264;

/** The native configuration block, kept in its file layout (0x1006FD58). */
export class HimorogiConfig {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  /** Something was recorded since the configuration was last saved. */
  changed = false;

  constructor(stored?: Uint8Array | null) {
    this.bytes = new Uint8Array(CONFIG_SIZE);
    this.view = byteDataView(this.bytes);
    this.reset();
    this.restore(stored);
  }

  /** Takes over a saved configuration; a file of another size is not one. */
  restore(stored?: Uint8Array | null): void {
    if (stored?.length === CONFIG_SIZE) this.bytes.set(stored);
  }

  /** Defaults of 0x10008470. */
  private reset(): void {
    const {view} = this;
    view.setUint32(4, 50, true); // Text speed.
    view.setUint32(8, 50, true); // Auto speed.
    view.setUint32(12, 30, true); // BGM.
    view.setUint32(16, 50, true); // Sound effects.
    for (let offset = 20; offset < 200; offset += 4) view.setUint32(offset, 50, true); // Voices.
    view.setUint32(200, 60, true); // Window opacity.
    this.bytes[205] = 1; // Stop the voice when advancing.
  }

  private record(offset: number, value: number): void {
    if (this.bytes[offset] === value) return;
    this.bytes[offset] = value;
    this.changed = true;
  }
  private u32(offset: number): number {
    return this.view.getUint32(offset, true);
  }
  get skipUnread(): boolean {
    return this.bytes[3] !== 0;
  }
  get textSpeed(): number {
    return this.u32(4);
  }
  get autoSpeed(): number {
    return this.u32(8);
  }
  get bgmVolume(): number {
    return this.u32(12);
  }
  get effectVolume(): number {
    return this.u32(16);
  }
  /** Volume of a character's voice, 0 to 100. */
  voiceVolume(character: number): number {
    return Math.trunc((this.u32(20) * this.u32(24 + character * 4)) / 100);
  }
  get windowOpacity(): number {
    return this.u32(200);
  }
  get stopVoice(): boolean {
    return this.bytes[205] === 1;
  }
  get skipMovies(): boolean {
    return this.bytes[207] !== 0;
  }
  get skipEffects(): boolean {
    return this.bytes[208] !== 0;
  }
  get noShake(): boolean {
    return this.bytes[209] !== 0;
  }

  isRead(message: number): boolean {
    return message < READ_COUNT && this.bytes[READ + message] !== 0;
  }
  markRead(message: number): void {
    if (message < READ_COUNT) this.record(READ + message, 1);
  }
  isCleared(flag: number): boolean {
    return this.bytes[CLEAR_FLAGS + flag] === 1;
  }
  setCleared(flag: number): void {
    this.record(CLEAR_FLAGS + flag, 1);
  }
  isChosen(choice: number, option: number): boolean {
    return this.bytes[CHOICES + choice * 4 + option] !== 0;
  }
  markChosen(choice: number, option: number): void {
    this.record(CHOICES + choice * 4 + option, 1);
  }
  hasSeenMovie(movie: number): boolean {
    return this.bytes[MOVIES + movie] !== 0;
  }
  markMovieSeen(movie: number): void {
    this.record(MOVIES + movie, 1);
  }
  setExtra(group: number, entry: number): void {
    this.record(211 + group * 30 + entry, 1);
  }
  setFlag(flag: number, value: number): void {
    this.record(FLAGS + flag, value);
  }
  /** Marks a picture seen, as a background (1) or as a sprite (2). */
  markPicture(index: number, how: 1 | 2): void {
    this.record(CG_FLAGS + index, how);
  }
}
