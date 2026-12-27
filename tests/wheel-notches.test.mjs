import assert from 'node:assert/strict';
import test from 'node:test';
import {WheelNotches} from '../dist/input/wheel-notches.js';

/** How many notches a movement counts as, whose events are `interval` ms apart. */
function count(events, interval) {
  const notches = new WheelNotches();
  return events.reduce(
    (sum, [deltaY, wheelDeltaY, deltaMode = 0], i) =>
      sum + notches.take({deltaMode, deltaY, wheelDeltaY, timeStamp: 1000 + interval * i}),
    0,
  );
}

test('every notch of a mouse wheel counts, whatever distance the browser gives it', () => {
  for (const [name, notch] of Object.entries({
    Chrome: [100, -120],
    'Chrome at 110 %': [90.9, -109],
    'Chrome at 125 %': [80, -96],
    'Chrome at 150 %': [66.67, -80],
    'Chrome at 200 %': [50, -60],
    'Chrome at 90 %': [111.1, -133],
    'three lines at once': [300, -360],
    'Safari, slowly': [4.0002, -12],
    'Safari, quickly': [40, -120],
    Firefox: [3, -120, 1],
    'Firefox without the older distance': [3, undefined, 1],
  }))
    for (const interval of [50, 100, 300]) {
      const events = Array.from({length: 10}, () => notch);
      assert.equal(count(events, interval), 10, `${name} every ${interval} ms`);
      const up = events.map(([deltaY, wheelDeltaY, mode]) => [-deltaY, -(wheelDeltaY ?? 0), mode]);
      assert.equal(count(up, interval), -10, `${name} up every ${interval} ms`);
    }
  // A wheel that is spun faster than that is only sure at 100 %.
  assert.equal(count(new Array(10).fill([100, -120]), 16), 10);
  assert.ok(count(new Array(10).fill([80, -96]), 16) >= 8);
  assert.equal(count([[0, 0]], 16), 0);
});

test('the small steps of a touchpad add up to notches', () => {
  const swipe = (steps) =>
    count(
      steps.map((deltaY) => [deltaY, -3 * deltaY]),
      16,
    );
  // 200 pixels, first in tiny steps, and with a long end.
  assert.equal(swipe([1, 2, 8, 20, 30, 40, 40, 30, 15, 8, 3, 2, 1]), 2);
  assert.equal(swipe([10, 20, 20]), 1);
  assert.equal(swipe([1, 1, 1, 1]), 0);
  // Turning back begins anew.
  assert.equal(swipe([1, 60, 38, -60, -39]), 0);
  assert.equal(swipe([1, 60, 38, -60, -41]), -1);
});
