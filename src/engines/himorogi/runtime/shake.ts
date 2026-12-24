import type {ByteView} from '../../../core/binary.js';
import {radians} from './tween.js';

const sine = (degrees: number): number => Math.sin(radians(degrees));

/** Screen shake of opcode 50 (0x1002A9B0): the picture moves along a diagonal. */
export class Shake {
  private started: number;
  private angle: number;
  private readonly style: number;
  private readonly repeats: boolean;
  private readonly amplitude: number;
  private readonly period: number;

  constructor(record: ByteView, now: number) {
    this.style = record.u8(2);
    this.repeats = record.u8(3) !== 0;
    this.amplitude = record.i16(4);
    this.period = Math.max(1, record.u32(8));
    this.started = now;
    this.angle = 0;
  }

  /** Displacement for this frame, or null once the shake is over. */
  update(now: number): number | null {
    const elapsed = now - this.started;
    if (this.style === 6 || this.style === 7) {
      const amplitude =
        elapsed >= this.period
          ? this.amplitude
          : Math.trunc(sine(Math.trunc((180 * elapsed) / this.period)) * this.amplitude);
      this.angle = (this.angle + 4) % 360;
      return Math.trunc(sine(this.angle) * amplitude);
    }
    const angle = Math.trunc((360 * elapsed) / this.period);
    if (angle < 360) return Math.trunc(sine(angle) * this.amplitude);
    if (!this.repeats) return null;
    this.started = now;
    return 0;
  }
}
