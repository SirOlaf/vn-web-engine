import {DomTextOverlay} from '../../../text/dom-text-overlay.js';
import type {BrowserCanvas} from './canvas.js';
import {BUTTON_CLASS, textSlots} from './text-slots.js';

export interface HimorogiDomTextOptions {
  readonly document: Document;
  /** The element the layer is placed in; it must be positioned. */
  readonly parent: HTMLElement;
  readonly canvas: BrowserCanvas;
  /** Input over the text that belongs to the game. */
  move(event: MouseEvent): void;
  click(): void;
  release(): void;
  wheel(up: boolean): void;
  cancel(): void;
}

type SelectionEnds = Pick<
  Selection,
  'anchorNode' | 'anchorOffset' | 'focusNode' | 'focusOffset'
> | null;
/** Where a selection begins and ends now. */
function ends(selection: Selection | null): SelectionEnds {
  if (!selection) return null;
  const {anchorNode, anchorOffset, focusNode, focusOffset} = selection;
  return {anchorNode, anchorOffset, focusNode, focusOffset};
}

const sameEnds = (a: SelectionEnds, b: SelectionEnds): boolean =>
  a?.anchorNode === b?.anchorNode &&
  a?.anchorOffset === b?.anchorOffset &&
  a?.focusNode === b?.focusNode &&
  a?.focusOffset === b?.focusOffset;

/** Selectable text over the text the canvas shows. */
export class HimorogiDomText {
  private readonly overlay: DomTextOverlay;
  /** What the canvas had drawn when the text was last shown. */
  private shown = '';
  /** The last press was on the text, when this was selected. */
  private pressed: {readonly selection: SelectionEnds} | null = null;

  constructor(private readonly options: HimorogiDomTextOptions) {
    const {document, parent, canvas, move, click, release} = options;
    const {element} = canvas;
    this.overlay = new DomTextOverlay({
      ...options,
      canvas: element,
      width: element.width,
      height: element.height,
      text: () => textSlots(canvas.texts()),
      hideText: (hidden) => (canvas.hidesText = hidden),
      paragraphs: true,
      trimLines: true,
    });
    parent.addEventListener(
      'pointerdown',
      ({target}) => {
        const onText = target instanceof Node && this.element.contains(target);
        this.pressed = onText ? {selection: ends(document.getSelection())} : null;
      },
      {capture: true},
    );
    this.overlay.element.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'touch') move(event);
    });
    // A press on the canvas can end over text.
    this.overlay.element.addEventListener('pointerup', release);
    this.overlay.element.addEventListener('click', (event) => {
      const {target} = event;
      const {pressed} = this;
      this.pressed = null;
      if (!(target instanceof Element) || !target.closest(`.${BUTTON_CLASS}`)) return;
      // A press on the canvas can end over text that appeared meanwhile. Assistive software may
      // click without any press.
      if (!pressed && event.detail) return;
      // The press selected something. What was selected before goes only after the click.
      if (pressed && this.selected && !sameEnds(pressed.selection, ends(document.getSelection())))
        return;
      // A finger was not there before.
      move(event);
      click();
    });
  }

  get element(): HTMLElement {
    return this.overlay.element;
  }
  /** Text is selected inside the layer. */
  get selected(): boolean {
    return this.overlay.selected;
  }
  relayout(): void {
    this.overlay.relayout();
  }
  setEnabled(enabled: boolean): void {
    this.options.canvas.recordsText = enabled;
    this.shown = '';
    this.overlay.setEnabled(enabled);
  }
  /** Follows the frame that was drawn. */
  update(): void {
    const shown = this.options.canvas.textKey;
    if (shown === this.shown) return;
    this.shown = shown;
    this.overlay.update();
  }
  dispose(): void {
    this.overlay.dispose();
  }
}
