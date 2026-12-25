import type {ShownSlot} from '../../../text/dom-text-overlay.js';
import {decodeCp932Code} from '../../../text/cp932.js';
import {MS_FONT_ASCENT} from '../../../text/browser-gdi-glyphs.js';
import {LINE_PITCH, RUBY_SIZE, type PlacedGlyph} from '../runtime/text-layout.js';

export interface LayerGlyph extends PlacedGlyph {
  /** `0xRRGGBB`. */
  readonly color: number;
}

/** A text layer as a frame shows it. */
export interface DrawnText {
  /** Tells the layer from all others. */
  readonly id: number;
  /** CSS font families of its glyphs. */
  readonly family: string;
  /** It lies on something the player clicks. */
  readonly button: boolean;
  readonly glyphs: readonly LayerGlyph[];
  /** Where the frame has the upper left corner of the layer. */
  readonly x: number;
  readonly y: number;
  /** How much of the text is visible at a place of the frame, from 0 to 1. */
  opacity(x: number, y: number): number;
}

/** Code of the full-width space. */
export const SPACE = 0x8140;
/** Text that is dimmed more than this belongs to what is below a dialog, which gets the clicks. */
const USABLE = 0.5;
/** Marks text that passes a click on to the game. */
export const BUTTON_CLASS = 'game-text-button';

/** The rows a turned glyph lies below its position: the engine places its upper edge like a baseline. */
export const verticalDrop = (size: number): number => Math.round(MS_FONT_ASCENT * size);

/** A paragraph, whose lines go on until the script or the message ends them. */
interface Run {
  readonly first: number;
  readonly glyphs: LayerGlyph[];
  /** The line of every glyph. */
  readonly lines: number[];
}

/** Text that belongs together: a name, a message, a ruby. A layer can hold several. */
function runs(glyphs: readonly LayerGlyph[]): Run[] {
  const found: Run[] = [];
  let run: Run | undefined;
  glyphs.forEach((glyph, i) => {
    const {x, y, size, vertical, starts} = glyph;
    const previous = glyphs[i - 1];
    if (run && previous && !starts && previous.size === size && previous.vertical === vertical) {
      const line = run.lines.at(-1)!;
      const continues = vertical
        ? x === previous.x && y === previous.y + size
        : y === previous.y && x === previous.x + size;
      const wraps = vertical ? x === previous.x - LINE_PITCH : y === previous.y + LINE_PITCH;
      if (continues || wraps) {
        run.glyphs.push(glyph);
        run.lines.push(continues ? line : line + 1);
        return;
      }
    }
    run = {first: i, glyphs: [glyph], lines: [0]};
    found.push(run);
  });
  return found;
}

/** The slots of the text in a frame. Ruby has slots of its own, which are not selected. */
export function* textSlots(texts: Iterable<DrawnText>): Generator<ShownSlot> {
  for (const text of texts)
    for (const {first, glyphs, lines} of runs(text.glyphs)) {
      if (glyphs.every(({code}) => code === SPACE)) continue;
      const {size, vertical} = glyphs[0]!;
      const ruby = size === RUBY_SIZE;
      const at = glyphs.map(({x, y}) => ({
        x: text.x + x,
        y: text.y + y + (vertical ? verticalDrop(size) : 0),
      }));
      const opacities = at.map(({x, y}) => text.opacity(x + size / 2, y + size / 2));
      if (opacities.every((opacity) => opacity <= 0)) continue;
      yield {
        family: text.family,
        slot: {
          id: `himorogi-${text.id}-${first}`,
          explicitLines: true,
          vertical,
          interactive: !ruby && opacities.every((opacity) => opacity >= USABLE),
          classes: [
            ...(ruby ? ['game-text-ruby'] : []),
            ...(text.button && !ruby ? [BUTTON_CLASS] : []),
          ],
          glyphs: glyphs.map(({code, color}, i) => ({
            ...{id: i, ...at[i]!, width: size, height: size, line: lines[i]!, color},
            text: String.fromCharCode(decodeCp932Code(code)),
            // The slots leave out what is invisible, and the rest of the line would move.
            alpha: Math.max(1, Math.round(255 * opacities[i]!)),
          })),
        },
      };
    }
}
