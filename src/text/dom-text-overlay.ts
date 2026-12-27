import {objectFitPlacement} from '../graphics/object-fit.js';
import {WheelNotches} from '../input/wheel-notches.js';
import {DomGlyphSlots} from './dom-glyph-slots.js';
import {getDomTextStyle, subscribeDomTextStyle} from './dom-text-style.js';
import {slotText, type GlyphSlot} from './glyph-slots.js';

/** A slot with the CSS font families that match the game's glyphs. */
export interface ShownSlot {
  readonly slot: GlyphSlot;
  readonly family: string;
}

export interface DomTextOverlayOptions {
  readonly document: Document;
  /** The element the layer is placed in; it must be positioned. */
  readonly parent: HTMLElement;
  /** The game canvas the layer lines up with. */
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;
  /** The text the game shows, in drawing order. */
  text(): Iterable<ShownSlot>;
  /** Every slot is a paragraph, which copying puts on a line of its own. */
  readonly paragraphs?: boolean;
  /** The blank ends of short lines belong to the canvas. */
  readonly trimLines?: boolean;
  /** Stops the canvas drawing text while styled browser text presents it. */
  hideText(hidden: boolean): void;
  /** Input over the text that belongs to the game. */
  wheel(up: boolean): void;
  cancel(): void;
}

/**
 * Selectable text over a game canvas, for copying and dictionary extensions. Without a reader
 * style the canvas keeps drawing the glyphs and the text lies transparent over them; with one the
 * canvas draws no text and the slots show it in the reader's style.
 */
export class DomTextOverlay {
  private readonly slots: DomGlyphSlots;
  private readonly shown = new Map<string, string>();
  private readonly resize: ResizeObserver;
  private readonly unsubscribeStyle: () => void;
  private enabled = false;
  private frame = 0;
  /** The mouse button that is held was pressed with (true) or without text selected. */
  private pressedSelected: boolean | null = null;

  constructor(private readonly options: DomTextOverlayOptions) {
    const {parent, canvas, width, height} = options;
    const {paragraphs, trimLines} = options;
    this.slots = new DomGlyphSlots(parent, {overlay: true, paragraphs, trimLines});
    this.slots.setSize(width, height);
    this.element.hidden = true;
    this.resize = new ResizeObserver(() => this.relayout());
    this.resize.observe(canvas);
    this.relayout();
    this.unsubscribeStyle = subscribeDomTextStyle(() => this.restyle());
    const notches = new WheelNotches();
    this.element.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const notch = notches.take(event);
        if (notch) options.wheel(notch < 0);
      },
      {passive: false},
    );
    this.element.addEventListener('pointerdown', ({pointerType}) => {
      this.pressedSelected = pointerType === 'mouse' ? this.selected : null;
    });
    this.element.addEventListener('pointerup', () => (this.pressedSelected = null));
    // The browser menu stays available for copying a selection. WebKit asks for the menu while the
    // button is held, and first selects the word below the pointer.
    this.element.addEventListener('contextmenu', (event) => {
      if (this.pressedSelected ?? this.selected) return;
      event.preventDefault();
      this.deselect();
      options.cancel();
    });
    // The canvas cannot be selected, so the browser leaves a selection as it is.
    canvas.addEventListener('pointerdown', () => this.deselect());
  }

  get element(): HTMLElement {
    return this.slots.element;
  }

  /** Text is selected inside the layer. */
  get selected(): boolean {
    const selection = this.options.document.getSelection();
    return (
      !!selection &&
      !selection.isCollapsed &&
      !!selection.anchorNode &&
      this.element.contains(selection.anchorNode)
    );
  }

  private deselect(): void {
    if (this.selected) this.options.document.getSelection()?.removeAllRanges();
  }

  /** Re-reads canvas placement; box resizes are observed, `object-fit` changes are not. */
  relayout(): void {
    const {parent, canvas, width, height} = this.options;
    const r = canvas.getBoundingClientRect(),
      p = parent.getBoundingClientRect();
    const {scaleX, scaleY, offsetX, offsetY} = objectFitPlacement(canvas, r, width, height);
    Object.assign(this.element.style, {
      left: `${r.left - p.left + offsetX}px`,
      top: `${r.top - p.top + offsetY}px`,
      transform: scaleX === scaleY ? `scale(${scaleX || 1})` : `scale(${scaleX}, ${scaleY})`,
    });
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.element.hidden = !enabled;
    if (!enabled) this.clear();
    this.restyle();
  }

  /** Applies the reader's style: every slot is shown again and the canvas text follows. */
  private restyle(): void {
    this.options.hideText(this.enabled && getDomTextStyle().enabled);
    this.shown.clear();
    this.update();
  }

  /** Coalesces updates to one per animation frame after the game presents. */
  schedule(): void {
    if (!this.enabled || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.update();
    });
  }

  update(): void {
    if (!this.enabled) return;
    const {focused} = this;
    const visible = new Set<string>();
    let z = 0;
    for (const {slot, family} of this.options.text()) {
      visible.add(slot.id);
      // Showing only on change keeps a selection while the text stays the same.
      const key = `${z}|${JSON.stringify([family, slot])}`;
      if (this.shown.get(slot.id) !== key) {
        this.shown.set(slot.id, key);
        this.slots.show(slot, z, family, false);
        if (slot.vertical) this.placeColumns(slot);
      }
      z++;
    }
    for (const id of this.shown.keys()) if (!visible.has(id)) this.shown.delete(id);
    this.slots.retain(visible);
    // Text that had the focus is gone or hidden, and keys would no longer reach the game.
    if (focused && !this.focused) this.options.canvas.focus({preventScroll: true});
  }
  private get focused(): boolean {
    const {activeElement} = this.options.document;
    return this.element.contains(activeElement) && !activeElement?.closest('[hidden]');
  }

  /** Keeps right-to-left columns anchored as more glyphs are revealed. */
  private placeColumns(slot: GlyphSlot): void {
    const content = slotText(slot);
    if (!content) return;
    const text = this.element.querySelector<HTMLElement>(
      `[data-text-id="${slot.id}"] [data-game-text]`,
    );
    if (!text) return;
    const columns = new Map<number, {right: number; width: number}>();
    for (const glyph of slot.glyphs) {
      const column = columns.get(glyph.line);
      columns.set(glyph.line, {
        right: Math.max(column?.right ?? -Infinity, glyph.x + glyph.width),
        width: Math.max(column?.width ?? 0, glyph.width),
      });
    }
    const first = Math.min(...columns.keys()),
      last = Math.max(...columns.keys()),
      anchor = columns.get(first)!,
      nativePitch =
        last > first ? (anchor.right - columns.get(last)!.right) / (last - first) : anchor.width,
      custom = getDomTextStyle(),
      pitch =
        custom.enabled && custom.layout === 'natural'
          ? Math.max(nativePitch, content.size * custom.scale * 1.25)
          : nativePitch,
      width = (last - first + 1) * pitch;
    // The slots' horizontal origin and whole-block vertical line-height cannot position a
    // page of several columns. Each CSS line box is one column; centre the first box on its
    // native cell and let subsequent boxes grow leftward.
    text.style.left = `${anchor.right + (pitch - anchor.width) / 2 - width - content.clip.x}px`;
    text.style.width = `${width}px`;
    text.style.lineHeight = `${pitch}px`;
    text.style.textIndent = '0px';
  }

  private clear(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.shown.clear();
    this.slots.clear();
  }

  dispose(): void {
    this.unsubscribeStyle();
    this.resize.disconnect();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.slots.dispose();
  }
}
