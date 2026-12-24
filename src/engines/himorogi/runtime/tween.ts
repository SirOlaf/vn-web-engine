import type {ByteView} from '../../../core/binary.js';
import type {SavedMovement, SpritePlacement} from '../save-data.js';

export const radians = (degrees: number): number => (degrees * Math.PI) / 180;
/** Easing that starts fast and slows down as the angle reaches a right one. */
export const easeLogarithmic = (angle: number): number => Math.log10(Math.sin(angle) * 9 + 1);

/** Moves by the same amount all the time, which the engine calculates in whole numbers. */
const STEADY = null;
/** How far a value has moved, from 0 to 1 or beyond. */
type Progress = number | typeof STEADY;
/** The easing that swings down and comes back up. */
const SWINGS_DOWN = 4;
/** Easing by the operand of opcode 73. `angle` grows from 0 to the angle of opcode 72. */
function ease(easing: number, angle: number): Readonly<Record<'x' | 'y' | 'size', Progress>> {
  const all = (value: Progress) => ({x: value, y: value, size: value});
  switch (easing) {
    case 0:
      return all(easeLogarithmic(angle));
    case 1:
      return all(Math.sin(angle));
    case 2:
      return all(Math.cos(angle));
    // The next two swing along one axis and come back.
    case SWINGS_DOWN:
      return {x: STEADY, y: Math.sin(2 * angle), size: Math.sin(angle)};
    case 5:
      return {x: Math.sin(2 * angle), y: Math.sin(angle), size: Math.sin(angle)};
    default:
      return all(STEADY);
  }
}

/** An end of a movement as the script gives it: the centre, and percentages of the picture. */
interface Place {
  readonly x: number;
  readonly y: number;
  readonly widthScale: number;
  readonly heightScale: number;
  readonly alpha: number;
}
const NOWHERE: Place = {x: 0, y: 0, widthScale: 0, heightScale: 0, alpha: 0};

export const scaled = (size: number, percent: number): number => Math.trunc((size * percent) / 100);
/** The smallest percentage that gives a size. */
const scaleOf = (size: number, whole: number): number =>
  whole ? Math.ceil((size * 100) / whole) : 0;

/** A sprite movement, prepared by opcodes 72 and 73 and started by 74 (0x100224B0). */
export class SpriteTween {
  active = false;
  /** Opcode 72 described a movement for opcode 74. */
  prepared = false;
  /** Repeats until the script finishes it; messages leave it running. */
  endless = false;
  /** Size of the sprite's picture. */
  picture: {readonly width: number; readonly height: number} = {width: 0, height: 0};
  current: SpritePlacement = {x: 0, y: 0, width: 0, height: 0, alpha: 0};
  private started = 0;
  private from = NOWHERE;
  private to = NOWHERE;
  private easing = 0;
  private angle = 0;
  private duration = 1;
  private repeat = 0;

  /** Opcode 72. */
  setStart(record: ByteView): void {
    this.from = {
      x: record.i16(4),
      y: record.i16(6),
      widthScale: record.i16(8),
      heightScale: record.i16(10),
      alpha: record.i16(12),
    };
    this.endless = record.i16(14) !== 0;
    this.repeat = record.i16(16);
    this.angle = record.i16(18);
    this.prepared = true;
  }
  /** Opcode 73. */
  setEnd(record: ByteView): void {
    this.easing = record.u8(3);
    this.to = {
      x: record.i16(4),
      y: record.i16(6),
      widthScale: record.i16(8),
      heightScale: record.i16(10),
      alpha: record.i32(12),
    };
    this.duration = Math.max(1, record.i32(16));
  }

  start(now: number): void {
    this.active = true;
    this.started = now;
    this.sample(0);
  }
  /** Forgets the movement, but not where it led. */
  stop(): void {
    this.active = this.prepared = this.endless = false;
  }
  clear(): void {
    this.stop();
    this.from = this.to = NOWHERE;
  }

  /**
   * Advances to `now`; returns true when the movement ended. `skip` ends it at once, unless it is
   * endless.
   */
  update(now: number, skip: boolean): boolean {
    const elapsed = now - this.started;
    this.sample(elapsed);
    const over = Math.trunc((255 * elapsed) / this.duration) >= 255;
    if (!over && (this.endless || !skip)) return false;
    if (this.endless || --this.repeat >= 0) {
      this.started = now;
      return false;
    }
    this.active = false;
    return true;
  }

  /** The centre the sprite rests at after the movement, and its opacity there. */
  get goal(): Pick<Place, 'x' | 'y' | 'alpha'> {
    const {x, y, alpha} = this.to;
    return {x, y: this.easing === SWINGS_DOWN ? this.from.y : y, alpha};
  }
  /** Where the sprite rests after the movement. */
  end(): SpritePlacement {
    const at = this.measure(this.to);
    return {...at, x: at.x - this.halfWidth, y: this.goal.y};
  }

  save(): SavedMovement {
    const {active, prepared, endless, repeat, angle, easing, duration} = this;
    const from = this.measure(this.from),
      to = this.measure(this.to);
    return {active, prepared, endless, repeat, angle, easing, duration, from, to};
  }
  /** Prepares a saved movement. One that was running starts over. */
  restore(saved: SavedMovement): void {
    const {width, height} = this.picture;
    const place = (at: SpritePlacement): Place => ({
      x: at.x,
      y: at.y,
      widthScale: scaleOf(at.width, width),
      heightScale: scaleOf(at.height, height),
      alpha: at.alpha,
    });
    this.from = place(saved.from);
    this.to = place(saved.to);
    this.prepared = saved.prepared;
    this.endless = saved.endless;
    this.repeat = saved.repeat;
    this.angle = saved.angle;
    this.easing = saved.easing;
    this.duration = Math.max(1, saved.duration);
  }

  private get halfWidth(): number {
    return Math.trunc(this.picture.width / 2);
  }
  /** A place in pixels, still by its centre. */
  private measure({x, y, widthScale, heightScale, alpha}: Place): SpritePlacement {
    const {width, height} = this.picture;
    return {x, y, width: scaled(width, widthScale), height: scaled(height, heightScale), alpha};
  }

  private sample(elapsed: number): void {
    const {duration} = this;
    const from = this.measure(this.from),
      to = this.measure(this.to);
    const angle = radians(Math.trunc((elapsed * this.angle) / duration));
    const {x, y, size} = ease(this.easing, angle);
    const mix = (key: keyof SpritePlacement, progress: Progress): number => {
      const start = from[key],
        way = to[key] - start;
      return progress === STEADY
        ? start + Math.trunc((way * elapsed) / duration)
        : Math.trunc(way * progress + start);
    };
    this.current = {
      // The centre is rounded, not the left edge, which may be negative.
      x: mix('x', x) - this.halfWidth,
      y: mix('y', y),
      width: mix('width', size),
      height: mix('height', size),
      alpha: mix('alpha', STEADY),
    };
  }
}
