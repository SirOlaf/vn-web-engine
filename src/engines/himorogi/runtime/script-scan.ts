import {ByteView} from '../../../core/binary.js';
import {readScriptRecord} from '../../../formats/himorogi/script.js';
import {decodeCp932} from '../../../text/cp932.js';
import type {BacklogLine, ScenarioState} from '../save-data.js';
import type {HimorogiHost} from './host.js';

/**
 * What the records before a position set that a save leaves out: the message number, the colour
 * of a background, whether the effect channels loop, and the lines since the page of text
 * began that only the backlog shows. The engine keeps the number and the colour from before
 * loading.
 *
 * Throws when the save continues where its script has no record, which would stop the game later.
 */
export function recordsBefore(
  script: Uint8Array,
  {mode, position, options}: ScenarioState,
): {message: number; color: number; loops: boolean[]; unshown: Uint8Array[]} {
  const choosing = mode === 'choice';
  const places = new Set([position, ...(choosing ? options.map(({target}) => target) : [])]);
  const found = {message: 0, color: 0, loops: [false, true], unshown: [] as Uint8Array[]};
  let at = 0;
  for (; places.size && at < script.length;) {
    places.delete(at);
    const {opcode, operands: a, text, next} = readScriptRecord(script, at);
    if (at >= position) {
      // Only the places the options lead to are still looked for.
    } else if (opcode === 0x0c) found.message = a.u32(4);
    else if (opcode === 0x16) found.color = a.u32(4) & 0xffffff;
    else if (opcode === 0x28 || opcode === 0x2d) found.loops[a.i8(2)] = a.u8(3) === 1;
    else if (opcode === 0x4c || opcode === 0xb6) found.unshown = [];
    else if (opcode === 0x3f) found.unshown.push(new ByteView(text).cString(0, text.length));
    at = next;
  }
  // Returning to an investigation (0x8b) can be the final record of its script; search() reloads.
  if (mode === 'search') places.delete(at);
  if (places.size || (choosing && !options.length))
    throw new Error('It does not match its script.');
  return found;
}

/** The latest messages of the backlog, without the `unshown` lines that only it holds. */
export function pageLines(
  lines: readonly BacklogLine[],
  count: number,
  unshown: readonly Uint8Array[],
): Uint8Array[] {
  const page: Uint8Array[] = [],
    left = unshown.map(String);
  for (const {text} of [...lines].reverse()) {
    if (page.length === count) break;
    const at = left.lastIndexOf(String(text));
    if (at >= 0) left.splice(at, 1);
    else page.unshift(text);
  }
  return page;
}

/** Requests the pictures of the coming scenes, so crossfades start without a pause. */
export function prefetchScenes(host: HimorogiHost, script: Uint8Array, position: number): void {
  let scenes = 0;
  for (let steps = 0; steps < 400 && scenes < 3 && position < script.length; steps++) {
    const record = readScriptRecord(script, position);
    position = record.next;
    const {opcode} = record;
    if (opcode === 0x14) scenes++;
    else if (opcode === 0x0f || opcode === 0x10)
      host.prefetchImage(`bgimage/${decodeCp932(record.text)}`);
    else if (opcode === 0x12 || opcode === 0x9c || opcode === 0xb4)
      host.prefetchImage(`fgimage/${decodeCp932(record.text)}`);
  }
}
