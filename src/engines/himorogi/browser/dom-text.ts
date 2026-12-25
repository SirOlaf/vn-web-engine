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

/** Selectable text over the text the canvas shows. */
export class HimorogiDomText {
  private readonly overlay: DomTextOverlay;
  private enabled = false;
  /** What the canvas had drawn when the text was last shown. */
  private shown = '';

  constructor(private readonly options: HimorogiDomTextOptions) {
    const {canvas, move, click, release} = options;
    const {element} = canvas;
    this.overlay = new DomTextOverlay({
      ...options,
      canvas: element,
      width: element.width,
      height: element.height,
      text: () => textSlots(canvas.texts()),
      hideText: (hidden) => (canvas.hidesText = hidden),
    });
    this.overlay.element.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'touch') move(event);
    });
    // A press on the canvas can end over text.
    this.overlay.element.addEventListener('pointerup', release);
    this.overlay.element.addEventListener('click', (event) => {
      const {target} = event;
      if (this.selected || !(target instanceof Element) || !target.closest(`.${BUTTON_CLASS}`))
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
  deselect(): void {
    this.overlay.deselect();
  }
  relayout(): void {
    this.overlay.relayout();
  }
  setEnabled(enabled: boolean): void {
    this.enabled = this.options.canvas.recordsText = enabled;
    this.shown = '';
    this.overlay.setEnabled(enabled);
  }
  /** Follows the frame that was drawn. */
  update(): void {
    if (!this.enabled) return;
    const shown = this.options.canvas.textKey;
    if (shown === this.shown) return;
    this.shown = shown;
    this.overlay.update();
  }
  dispose(): void {
    this.overlay.dispose();
  }
}
