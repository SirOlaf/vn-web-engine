import type {ByteView} from '../../../core/binary.js';

/** Position, size and opacity of a sprite, in pixels and 0 to 255. */
export interface SpritePlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  alpha: number;
}

export const radians = (degrees: number): number => (degrees * Math.PI) / 180;
/** Easing that starts fast and slows down as the angle reaches a right one. */
export const easeLogarithmic = (angle: number): number => Math.log10(Math.sin(angle) * 9 + 1);

/** A sprite movement, prepared by opcodes 72 and 73 and started by 74 (0x100224B0). */
export class SpriteTween {
  active = false;
  private started = 0;
  private from: SpritePlacement = {x: 0, y: 0, width: 0, height: 0, alpha: 0};
  private to: SpritePlacement = {x: 0, y: 0, width: 0, height: 0, alpha: 0};
  private halfWidth = 0;
  private easing = 0;
  private angle = 0;
  private duration = 1;
  private repeat = 0;
  /** Repeats until the script finishes it; messages leave it running. */
  endless = false;
  current: SpritePlacement = {x: 0, y: 0, width: 0, height: 0, alpha: 0};

  /** Opcode 72. Percentages refer to the size of the sprite's image. */
  setStart(record: ByteView, width: number, height: number): void {
    this.from = {
      x: record.i16(4),
      y: record.i16(6),
      width: Math.trunc((width * record.i16(8)) / 100),
      height: Math.trunc((height * record.i16(10)) / 100),
      alpha: record.i16(12),
    };
    this.endless = record.i16(14) !== 0;
    this.repeat = record.i16(16);
    this.angle = record.i16(18);
    this.halfWidth = Math.trunc(width / 2);
  }

  /** Opcode 73. */
  setEnd(record: ByteView, width: number, height: number): void {
    this.easing = record.u8(3);
    this.to = {
      x: record.i16(4),
      y: record.i16(6),
      width: Math.trunc((width * record.i16(8)) / 100),
      height: Math.trunc((height * record.i16(10)) / 100),
      alpha: record.i32(12),
    };
    this.duration = Math.max(1, record.i32(16));
  }

  start(now: number): void {
    this.active = true;
    this.started = now;
    this.sample(0);
  }

  /** Advances to `now`; returns true when the movement ended. */
  update(now: number, skip: boolean): boolean {
    const elapsed = now - this.started;
    this.sample(elapsed);
    if (!skip && Math.trunc((255 * elapsed) / this.duration) < 255) return false;
    if (this.endless || --this.repeat >= 0) {
      this.started = now;
      return false;
    }
    this.active = false;
    return true;
  }

  /** Where the sprite rests after the movement. */
  end(): SpritePlacement {
    return {...this.to, x: this.to.x - this.halfWidth};
  }

  private sample(elapsed: number): void {
    const {from, to, duration} = this;
    const angle = radians(Math.trunc((elapsed * this.angle) / duration));
    let factor: number;
    switch (this.easing) {
      case 0:
        factor = easeLogarithmic(angle);
        break;
      case 1:
        factor = Math.sin(angle);
        break;
      case 2:
        factor = Math.cos(angle);
        break;
      default:
        factor = elapsed / duration;
    }
    const mix = (start: number, end: number): number => Math.trunc((end - start) * factor + start);
    this.current = {
      x: mix(from.x, to.x) - this.halfWidth,
      y: mix(from.y, to.y),
      width: mix(from.width, to.width),
      height: mix(from.height, to.height),
      alpha: from.alpha + Math.trunc(((to.alpha - from.alpha) * elapsed) / duration),
    };
  }
}
