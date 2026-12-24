import type {BacklogLine} from '../save-data.js';

/** Lines the engine keeps; older ones are dropped (0x1001BBD0). */
const LIMIT = 250;
/** `※　` and `　※`: marks around an option the player has taken. */
const BEFORE_OPTION = [0x81, 0xa6, 0x81, 0x40],
  AFTER_OPTION = [0x81, 0x40, 0x81, 0xa6];

/** Whether a backlog line is a taken option. */
export function isOptionLine({text}: BacklogLine): boolean {
  return text[0] === BEFORE_OPTION[0] && text[1] === BEFORE_OPTION[1];
}

/** Messages shown so far. The latest one is still on screen while the player reads it. */
export class Backlog {
  private entries: BacklogLine[] = [];

  get lines(): readonly BacklogLine[] {
    return this.entries;
  }
  get last(): BacklogLine | undefined {
    return this.entries.at(-1);
  }

  add(line: BacklogLine): void {
    if (this.entries.length >= LIMIT) this.entries.shift();
    this.entries.push(line);
  }
  addOption(text: Uint8Array): void {
    this.add({
      text: new Uint8Array([...BEFORE_OPTION, ...text, ...AFTER_OPTION]),
      name: new Uint8Array(),
      voice: '',
    });
  }
  restore(lines: readonly BacklogLine[]): void {
    this.entries = [...lines];
  }
}
