import {byteDataView} from '../../core/binary.js';
import type {HimorogiRevision, HimorogiUnlock} from './revision.js';
import {QUICK_SLOT, SLOTS_PER_PAGE} from './save-data.js';

/** Name of the configuration in the save storage; it also holds the player's progress. */
export const CONFIG_FILE = 'CONFIG.DAT';
/** Size of `save/config.dat` in every known volume. */
export const CONFIG_SIZE = 68308;

const COMPLETED = 210,
  /** Only where a volume records it. What follows up to the movies is then one byte further on. */
  SEQUENCE_WATCHED = 211,
  EXTRAS = 211,
  CLEAR_FLAGS = 331,
  CG_FLAGS = 351,
  CHOICES = 1631,
  READ = 2655,
  READ_COUNT = 0x10000,
  MOVIES = 68191,
  SAVE_PAGE = 68256,
  LAST_SAVE = 68260,
  FLAGS = 68264;
/** What the original writes once its last sequence of pictures was watched. */
const WATCHED = 2;
/** Volumes stored for characters, of which the player can change the first ones. */
const CHARACTER_VOLUMES = 44;

/** Variants the gallery can hold of each picture. */
export const PICTURE_VARIANTS = 10;
/** Where a variant of a gallery picture is recorded as seen. */
export const pictureIndex = (picture: number, variant: number): number =>
  picture * PICTURE_VARIANTS + variant;

/** The native configuration block, kept in its file layout (0x1006FD58). */
export class HimorogiConfig {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  /** How far the player's progress is moved by `SEQUENCE_WATCHED`. */
  private readonly shift: number;
  /** Something was recorded since the configuration was last saved. */
  changed = false;

  constructor(
    stored?: Uint8Array | null,
    {recordsSequence}: Pick<HimorogiRevision, 'recordsSequence'> = {},
  ) {
    this.bytes = new Uint8Array(CONFIG_SIZE);
    this.shift = recordsSequence ? 1 : 0;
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
    this.resetSettings();
    this.resetCharacterVolumes(CHARACTER_VOLUMES);
    this.changed = false;
  }
  /** The button of the configuration screen, which keeps the display and the characters. */
  resetSettings(): void {
    this.skipUnread = this.skipEffects = this.skipMovies = this.movePointer = false;
    this.stopVoice = true;
    this.textSpeed = this.autoSpeed = this.effectVolume = this.allVoicesVolume = 50;
    this.bgmVolume = 30;
    this.windowOpacity = 60;
    this.record(209, 0);
  }
  /** Of the first `count` characters. */
  resetCharacterVolumes(count: number): void {
    for (let i = 0; i < count; i++) this.setCharacterVolume(i, 50);
  }

  private record(offset: number, value: number): void {
    if (this.bytes[offset] === value) return;
    this.bytes[offset] = value;
    this.changed = true;
  }
  /** A byte of the player's progress. */
  private progress(offset: number): number {
    return this.bytes[offset + this.shift]!;
  }
  private recordProgress(offset: number, value: number): void {
    this.record(offset + this.shift, value);
  }
  private u32(offset: number): number {
    return this.view.getUint32(offset, true);
  }
  private write(offset: number, value: number): void {
    if (this.u32(offset) === value) return;
    this.view.setUint32(offset, value, true);
    this.changed = true;
  }

  get fullScreen(): boolean {
    return this.bytes[0] !== 0;
  }
  set fullScreen(value: boolean) {
    this.record(0, value ? 1 : 0);
  }
  get skipUnread(): boolean {
    return this.bytes[3] !== 0;
  }
  set skipUnread(value: boolean) {
    this.record(3, value ? 1 : 0);
  }
  get textSpeed(): number {
    return this.u32(4);
  }
  set textSpeed(value: number) {
    this.write(4, value);
  }
  get autoSpeed(): number {
    return this.u32(8);
  }
  set autoSpeed(value: number) {
    this.write(8, value);
  }
  get bgmVolume(): number {
    return this.u32(12);
  }
  set bgmVolume(value: number) {
    this.write(12, value);
  }
  get effectVolume(): number {
    return this.u32(16);
  }
  set effectVolume(value: number) {
    this.write(16, value);
  }
  get allVoicesVolume(): number {
    return this.u32(20);
  }
  set allVoicesVolume(value: number) {
    this.write(20, value);
  }
  /** Volume set for a character, 0 to 100. */
  characterVolume(character: number): number {
    return this.u32(24 + character * 4);
  }
  setCharacterVolume(character: number, volume: number): void {
    this.write(24 + character * 4, volume);
  }
  /** Volume a character's voice plays with, 0 to 100. */
  voiceVolume(character: number): number {
    return Math.trunc((this.allVoicesVolume * this.characterVolume(character)) / 100);
  }
  get windowOpacity(): number {
    return this.u32(200);
  }
  set windowOpacity(value: number) {
    this.write(200, value);
  }
  /** Full screen ignores the proportions of the game. */
  get stretch(): boolean {
    return this.bytes[204] !== 0;
  }
  set stretch(value: boolean) {
    this.record(204, value ? 1 : 0);
  }
  get stopVoice(): boolean {
    return this.bytes[205] !== 0;
  }
  set stopVoice(value: boolean) {
    this.record(205, value ? 1 : 0);
  }
  get movePointer(): boolean {
    return this.bytes[206] !== 0;
  }
  set movePointer(value: boolean) {
    this.record(206, value ? 1 : 0);
  }
  get skipMovies(): boolean {
    return this.bytes[207] !== 0;
  }
  set skipMovies(value: boolean) {
    this.record(207, value ? 1 : 0);
  }
  get skipEffects(): boolean {
    return this.bytes[208] !== 0;
  }
  set skipEffects(value: boolean) {
    this.record(208, value ? 1 : 0);
  }
  get noShake(): boolean {
    return this.bytes[209] !== 0;
  }
  /** Page the save and load screens open on. */
  get savePage(): number {
    return this.u32(SAVE_PAGE);
  }
  /** The slot saved last, or -1. */
  get lastSave(): number {
    return this.u32(LAST_SAVE) - 1;
  }
  /** The quick save is not marked as the last one (0x1002B600). */
  rememberSave(slot: number): void {
    this.write(SAVE_PAGE, Math.trunc(slot / SLOTS_PER_PAGE));
    this.write(LAST_SAVE, slot === QUICK_SLOT ? 0 : slot + 1);
  }

  isRead(message: number): boolean {
    return message < READ_COUNT && this.progress(READ + message) !== 0;
  }
  markRead(message: number): void {
    if (message < READ_COUNT) this.recordProgress(READ + message, 1);
  }
  isCleared(flag: number): boolean {
    return this.progress(CLEAR_FLAGS + flag) === 1;
  }
  /** Clear flag 1. Rules for which a volume names no other condition test it. */
  get routeCleared(): boolean {
    return this.isCleared(1);
  }
  opens(unlock: HimorogiUnlock): boolean {
    return 'all' in unlock
      ? unlock.all.every((flag) => this.isCleared(flag))
      : unlock.any.some((flag) => this.isCleared(flag));
  }
  /**
   * How far the volume is finished, which changes the logos and the title: 0 at first, and an index
   * into what the volume lists for them.
   */
  completion({completion, openings}: Pick<HimorogiRevision, 'completion' | 'openings'>): number {
    const stage = completion ? this.bytes[COMPLETED]! : this.routeCleared ? 1 : 0;
    return Math.min(stage, openings.length - 1);
  }
  /** Opcode 57 records that the volume is finished, where a volume has such a flag. */
  recordCompletion({completion}: Pick<HimorogiRevision, 'completion'>, stage = 0): void {
    if (completion === 'scripted') this.record(COMPLETED, stage);
    else if (completion && this.opens(completion)) this.record(COMPLETED, 1);
  }
  /** The pictures and voices before the title were watched to their end, and can be skipped. */
  get sequenceWatched(): boolean {
    return this.bytes[SEQUENCE_WATCHED] === WATCHED;
  }
  markSequenceWatched(): void {
    this.record(SEQUENCE_WATCHED, WATCHED);
  }
  setCleared(flag: number): void {
    this.recordProgress(CLEAR_FLAGS + flag, 1);
  }
  isChosen(choice: number, option: number): boolean {
    return this.progress(CHOICES + choice * 4 + option) !== 0;
  }
  markChosen(choice: number, option: number): void {
    this.recordProgress(CHOICES + choice * 4 + option, 1);
  }
  hasSeenMovie(movie: number): boolean {
    return this.progress(MOVIES + movie) !== 0;
  }
  markMovieSeen(movie: number): void {
    this.recordProgress(MOVIES + movie, 1);
  }
  setExtra(group: number, entry: number): void {
    this.recordProgress(EXTRAS + group * 30 + entry, 1);
  }
  flag(flag: number): boolean {
    return this.bytes[FLAGS + flag] !== 0;
  }
  setFlag(flag: number, value: number): void {
    this.record(FLAGS + flag, value);
  }
  /** How a picture was seen: 0 not at all, 1 as a background, 2 as a sprite. */
  pictureSeen(index: number): number {
    return this.progress(CG_FLAGS + index);
  }
  /** Marks a picture seen, as a background (1) or as a sprite (2). */
  markPicture(index: number, how: 1 | 2): void {
    this.recordProgress(CG_FLAGS + index, how);
  }
}
