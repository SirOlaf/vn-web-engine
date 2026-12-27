/** Frames until a held key repeats, and between its repeats, as Windows does by default. */
const REPEAT_DELAY = 28,
  REPEAT_INTERVAL = 2;

/** Buttons held or pressed, as the native window messages report them (0x1000F380). */
export class HimorogiInput {
  x = -1;
  y = -1;
  left = false;
  right = false;
  control = false;
  /** Positive away from the player, negative towards. */
  wheel = 0;
  /** How far a finger dragged what is shown since the last frame. */
  panX = 0;
  panY = 0;
  private dragged = {x: 0, y: 0};
  private next = {left: false, right: false, control: false, wheel: 0};
  private released = false;
  /** How many frames Control has been held, or null. */
  private controlHeld: number | null = null;

  press(button: 'left' | 'right'): void {
    this.next[button] = true;
    this.released = false;
  }
  /** A press that no frame used is forgotten once the button is up. */
  release(): void {
    this.released = true;
  }
  /** Control repeats while held, which arms it again. Only Windows repeats the event of the key. */
  holdControl(): void {
    if (this.controlHeld !== null) return;
    this.controlHeld = 0;
    this.next.control = true;
  }
  get holdsControl(): boolean {
    return this.controlHeld !== null;
  }
  releaseControl(): void {
    this.controlHeld = null;
    this.next.control = false;
  }
  scroll(direction: number): void {
    this.next.wheel = direction;
  }
  pan(x: number, y: number): void {
    this.dragged.x += x;
    this.dragged.y += y;
  }
  move(x: number, y: number): void {
    this.x = x;
    this.y = y;
  }

  /** Takes the state for one frame. */
  sample(): void {
    if (this.controlHeld !== null) {
      const repeating = ++this.controlHeld - REPEAT_DELAY;
      if (repeating >= 0 && repeating % REPEAT_INTERVAL === 0) this.next.control = true;
    }
    ({left: this.left, right: this.right, control: this.control, wheel: this.wheel} = this.next);
    ({x: this.panX, y: this.panY} = this.dragged);
    this.dragged = {x: 0, y: 0};
    if (this.released) {
      this.next.left = this.next.right = false;
      this.released = false;
    }
  }
  /** Marks everything as used, until the next press (0x1000F3F0). */
  clear(): void {
    this.left = this.right = this.control = false;
    this.wheel = 0;
    this.next = {left: false, right: false, control: false, wheel: 0};
  }
  inside(rect: readonly [number, number, number, number]): boolean {
    return this.x >= rect[0] && this.y >= rect[1] && this.x < rect[2] && this.y < rect[3];
  }
}
