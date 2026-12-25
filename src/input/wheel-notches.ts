/** Distance in pixels a touchpad covers for one notch of a wheel, as browsers give a notch. */
const NOTCH = 100;
/** A touchpad sends an event for every frame while fingers move; notches of a wheel are further apart. */
const PAUSE_MS = 40;
/** A slow notch in Safari is 4 pixels. The last movements of a touchpad are shorter. */
const TINY = 3;

/** The parts of a wheel event that tell the device and the distance. */
export type WheelMovement = Pick<WheelEvent, 'deltaMode' | 'deltaY' | 'timeStamp'> & {
  readonly wheelDeltaY?: number;
};

/**
 * Counts the notches of wheel events for games that act once per notch. A mouse wheel sends an
 * event per notch, but a touchpad sends dozens of small ones for a single swipe. No browser tells
 * the device, and the distance of a notch depends on the browser, its page zoom and the system. An
 * event after a pause therefore is a notch, and those that follow at once are one for every 100 pixels.
 */
export class WheelNotches {
  private moved = 0;
  private last = -Infinity;

  /** Returns -1 for a notch up (away from the player), 1 for one down, or 0. */
  take(event: WheelMovement): number {
    const {deltaMode} = event; // Firefox reports lines only when the mode is read first.
    const {deltaY, timeStamp, wheelDeltaY = 0} = event;
    const direction = Math.sign(deltaY);
    if (!direction) return 0;
    const pause = timeStamp - this.last;
    this.last = timeStamp;
    // A wheel for certain: it counts in lines, or in steps of 120 where a touchpad has three units per pixel.
    const steps = wheelDeltaY !== 0 && wheelDeltaY % 120 === 0 && wheelDeltaY !== -3 * deltaY;
    if (deltaMode !== 0 || steps || (pause > PAUSE_MS && Math.abs(deltaY) >= TINY)) {
      this.moved = 0;
      return direction;
    }
    if (pause > PAUSE_MS || Math.sign(this.moved) === -direction) this.moved = 0;
    this.moved += deltaY;
    if (Math.abs(this.moved) < NOTCH) return 0;
    this.moved %= NOTCH;
    return direction;
  }
}
