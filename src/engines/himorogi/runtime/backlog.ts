import {optionLine, type BacklogLine} from '../save-data.js';

/** Lines the engine keeps; older ones are dropped (0x1001BBD0). */
const LIMIT = 250;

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
    this.add(optionLine(text));
  }
  restore(lines: readonly BacklogLine[]): void {
    this.entries = [...lines];
  }
}
