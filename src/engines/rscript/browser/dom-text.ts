import {
  DomTextOverlay,
  type DomTextOverlayOptions,
  type ShownSlot,
} from '../../../text/dom-text-overlay.js';
import type {GlyphSlot, TextGlyph} from '../../../text/glyph-slots.js';
import {RScriptContainer, type BakedGlyph, type RScriptNode} from '../graphics/sprite.js';
import {RScriptTextBlock} from '../runtime/text-block.js';

export interface RScriptDomTextOptions extends Omit<DomTextOverlayOptions, 'text'> {
  /** CSS font families of a glyph face, so the browser text matches the glyphs. */
  families(face: number): string;
}

// RScript packs these ASCII pairs into one upright cell, even in a vertical column.
// Unicode's double punctuation for vertical text preserves that cell without splitting
// the paragraph's Text node. Request text presentation for the emoji-capable symbols.
const verticalPairs: Readonly<Record<string, string>> = {
  '!!': '\u203c\ufe0e',
  '!?': '\u2049\ufe0e',
  '?!': '\u2048',
};
const sourcePairs: Readonly<Record<string, string>> = {'‼': '!!', '⁉': '!?', '⁈': '?!'};

/**
 * Selectable text of each visible text object (message boxes, the backlog pages they show,
 * choices and screen text), presented by the shared overlay. Ruby is a separate slot over its
 * base glyphs that is not selected.
 */
export class RScriptDomText {
  private readonly overlay: DomTextOverlay;
  private readonly ids = new WeakMap<RScriptNode, number>();
  private nextId = 0;
  private root: RScriptContainer | null = null;
  private readonly copyPairs = (event: ClipboardEvent): void => {
    const selection = this.options.document.getSelection();
    if (
      !event.clipboardData ||
      !this.selected ||
      !selection?.focusNode ||
      !this.element.contains(selection.focusNode)
    )
      return;
    // The shared copy handler has already omitted visual column separators, if any.
    const displayed = event.clipboardData.getData('text/plain') || selection.toString(),
      source = displayed.replace(/[‼⁉⁈]\ufe0e?/g, (pair) => sourcePairs[pair[0]!]!);
    if (source === displayed) return;
    event.clipboardData.setData('text/plain', source);
    event.preventDefault();
  };

  constructor(private readonly options: RScriptDomTextOptions) {
    this.overlay = new DomTextOverlay({...options, text: () => this.text()});
    // After the overlay's own copy handler.
    options.document.addEventListener('copy', this.copyPairs);
  }

  get element(): HTMLElement {
    return this.overlay.element;
  }
  /** Text is selected inside the layer. */
  get selected(): boolean {
    return this.overlay.selected;
  }
  /** Re-reads canvas placement; box resizes are observed, `object-fit` changes are not. */
  relayout(): void {
    this.overlay.relayout();
  }
  setEnabled(enabled: boolean, root: RScriptContainer): void {
    this.root = root;
    this.overlay.setEnabled(enabled);
  }
  /** Coalesces updates to one per animation frame after the game presents. */
  schedule(): void {
    this.overlay.schedule();
  }
  update(): void {
    this.overlay.update();
  }

  private *text(): Generator<ShownSlot> {
    if (!this.root) return;
    const found: RScriptNode[] = [];
    collect(this.root, found);
    for (const block of found) {
      const glyphs = block instanceof RScriptTextBlock ? block.shownGlyphs() : block.bakedText!;
      if (!glyphs.length) continue;
      let id = this.ids.get(block);
      if (id === undefined) this.ids.set(block, (id = this.nextId++));
      yield* blockSlots(`rscript-${id}`, block, glyphs, this.options);
    }
  }

  dispose(): void {
    this.options.document.removeEventListener('copy', this.copyPairs);
    this.overlay.dispose();
  }
}

/**
 * Line index of each glyph: a row shares a bottom edge (0x45AF80 aligns them to the line
 * height), a column of vertical text a left edge.
 */
function lines(glyphs: readonly BakedGlyph[]): number[] {
  let line = 0;
  return glyphs.map((glyph, i) => {
    const previous = glyphs[i - 1];
    if (
      previous &&
      (glyph.newline ||
        (glyph.vertical
          ? previous.x !== glyph.x
          : previous.y + previous.height !== glyph.y + glyph.height))
    )
      line++;
    return line;
  });
}

/**
 * The slots of one text object: a slot per run of glyphs sharing a face and style, and a
 * slot per ruby annotation. Glyph colours and reveal fades stay per glyph.
 */
function blockSlots(
  prefix: string,
  block: RScriptNode,
  glyphs: readonly BakedGlyph[],
  options: RScriptDomTextOptions,
): ShownSlot[] {
  const at = block.screenPosition();
  // Text outside its object is clipped, as the canvas clips it.
  const clip = {x: at.x, y: at.y, width: block.width, height: block.height};
  const rows = lines(glyphs);
  const alpha = (glyph: BakedGlyph) => Math.round(glyph.opacity * 255);
  const result: ShownSlot[] = [];
  const push = (slot: GlyphSlot, family: string) => result.push({slot, family});
  let start = 0;
  for (let i = 1; i <= glyphs.length; i++) {
    const first = glyphs[start]!,
      glyph = glyphs[i];
    if (
      glyph &&
      glyph.face === first.face &&
      glyph.bold === first.bold &&
      glyph.italic === first.italic &&
      !!glyph.vertical === !!first.vertical
    )
      continue;
    const run = glyphs.slice(start, i);
    push(
      {
        id: `${prefix}-${start}`,
        explicitLines: true,
        vertical: !!first.vertical,
        bold: first.bold,
        italic: first.italic,
        glyphs: run.map((g, j): TextGlyph => ({
          id: start + j,
          x: at.x + g.x,
          y: at.y + g.y,
          width: g.width,
          height: g.height,
          text: g.vertical && g.width === g.height ? (verticalPairs[g.text] ?? g.text) : g.text,
          line: rows[start + j]!,
          color: g.color,
          alpha: alpha(g),
          clip,
          // The native shadow (0x456C00) is black, a twelfth of the size down and right.
          ...(g.shadow
            ? {
                shadows: [
                  {
                    x: Math.trunc(g.height / 12),
                    y: Math.trunc(g.height / 12),
                    color: 0,
                    alpha: 255,
                  },
                ],
              }
            : {}),
        })),
      },
      options.families(first.face),
    );
    start = i;
  }
  glyphs.forEach((glyph, index) => {
    if (!glyph.ruby?.glyphs.length) return;
    push(
      {
        id: `${prefix}-ruby-${index}`,
        interactive: false,
        vertical: !!glyph.vertical,
        classes: ['game-text-ruby'],
        glyphs: glyph.ruby.glyphs.map((ruby, j): TextGlyph => ({
          id: j,
          x: at.x + ruby.x,
          y: at.y + ruby.y,
          width: ruby.width,
          height: ruby.height,
          text: ruby.text,
          line: 0,
          color: glyph.color,
          alpha: alpha(glyph),
        })),
      },
      options.families(glyph.face),
    );
  });
  return result;
}

/**
 * Visible text objects and nodes with text drawn into their images (choice plates), in
 * drawing order; hidden containers hide their text.
 */
function collect(node: RScriptNode, out: RScriptNode[]): void {
  if (!node.visible) return;
  if (node instanceof RScriptTextBlock || node.bakedText) out.push(node);
  else if (node instanceof RScriptContainer) for (const child of node.nodes()) collect(child, out);
}
