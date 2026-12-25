import type {ByteView} from '../../../core/binary.js';
import type {HimorogiCanvas} from './host.js';

const COLORS = [0xffffff, 0xff0000, 0x0000ff, 0x00ff00] as const;

/** Opcode 83: a colour covers the frame and goes again, a few times (0x1002FBE0 of Hiver). */
export class Flash {
  private readonly color: number;
  /** Times it still comes. */
  private left: number;
  private readonly duration: number;
  private falling = false;
  private alpha = 0;

  constructor(
    operands: ByteView,
    private started: number,
  ) {
    this.color = COLORS[operands.u8(2)] ?? COLORS[0];
    this.left = operands.u8(3);
    this.duration = Math.max(1, operands.u32(4));
  }

  /** Returns true when it is over. The player can hurry it, half a flash at a time. */
  update(now: number, hurried: boolean): boolean {
    const progress = hurried ? 1 : Math.min(1, (now - this.started) / this.duration);
    this.alpha = Math.trunc(255 * (this.falling ? 1 - progress : progress));
    if (progress < 1) return false;
    this.started = now;
    if (this.falling) this.left--;
    this.falling = !this.falling;
    return this.left <= 0;
  }
  draw(canvas: HimorogiCanvas): void {
    canvas.fill(this.color, this.alpha);
  }
}
