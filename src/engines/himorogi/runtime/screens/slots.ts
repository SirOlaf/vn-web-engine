import {
  decodeSave,
  QUICK_SLOT,
  saveFileName,
  SLOTS_PER_PAGE,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_WIDTH,
  type SaveDate,
  type SaveState,
  type Snapshot,
} from '../../save-data.js';
import type {HimorogiImage, HimorogiTextLayer} from '../host.js';
import {MessageLayout} from '../text-layout.js';
import {ConfirmDialog} from './confirm.js';
import {
  blit,
  hoveredArea,
  PageScreen,
  screenPictures,
  type Rect,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const SLOT_AREAS = Array.from({length: SLOTS_PER_PAGE}, (_, i): Rect => {
  const x = 553 * Math.floor(i / 5) + 86,
    y = 103 * (i % 5) + 38;
  return [x, y, x + 552, y + 102];
});
const PAGE_AREAS = Array.from({length: 10}, (_, i): Rect => [945 + 25 * i, 581, 965 + 25 * i, 601]);
const CLOSE_AREA: Rect = [1205, 649, 1242, 684];
/** Colour, size and length of the message shown for a slot. */
const PREVIEW_COLOR = 0x387c70,
  PREVIEW_SIZE = 16,
  PREVIEW_LENGTH = 20;

interface Pictures {
  readonly parts: HimorogiImage;
  readonly digits: HimorogiImage;
  readonly numbers: HimorogiImage;
  readonly panel: HimorogiImage;
  readonly chapters: HimorogiImage;
}

interface Slot {
  readonly state: SaveState;
  readonly thumbnail: HimorogiImage | null;
  readonly preview: HimorogiTextLayer;
  readonly date: readonly DateCell[];
}

/** A character of a date: its place, and its cell in `day.png`. */
interface DateCell {
  readonly x: number;
  readonly cell: number;
}
/** `2025.11.16  19:47:10` in characters nine pixels apart. */
function dateCells(date: SaveDate): DateCell[] {
  const two = (value: number): string => `${value}`.padStart(2, '0');
  const day = `${`${date.year}`.padStart(4, ' ')}.${two(date.month)}.${two(date.day)}`;
  const time = `${two(date.hour)}:${two(date.minute)}:${two(date.second)}`;
  const place = (text: string, left: number): DateCell[] =>
    [...text]
      .map((character, i) => ({x: left + 9 * i, cell: '0123456789.:'.indexOf(character)}))
      .filter(({cell}) => cell >= 0);
  return [...place(day, 0), ...place(time, 106)];
}

/** The saving and loading screens (0x10015590, 0x1000C380). */
export class SlotScreen extends PageScreen {
  readonly name: 'save' | 'load';
  private page: number;
  private slots: (Slot | null)[] = [];
  private hovered = -1;
  private hoveredPage = -1;
  private closing = false;
  private dialog: ConfirmDialog | null = null;

  private constructor(
    context: ScreenContext,
    base: HimorogiImage,
    private readonly pictures: Pictures,
    /** What the saving screen writes; the loading screen has none. */
    private readonly snapshot: Snapshot | null,
    /** Opened from the title, which is where leaving returns to. */
    private readonly overTitle: boolean,
  ) {
    super(context, base, 1000, 1000);
    this.name = snapshot ? 'save' : 'load';
    this.page = Math.min(PAGE_AREAS.length - 1, context.config.savePage);
  }

  static async load(
    context: ScreenContext,
    snapshot: Snapshot | null,
    overTitle: boolean,
  ): Promise<SlotScreen> {
    const [base, parts, digits, numbers, panel, chapters] = await screenPictures(
      context.host,
      snapshot ? 'save_base.png' : 'load_base.png',
      's_l_p.png',
      'day.png',
      'file.png',
      's_l_panel.png',
      'chapter.png',
    );
    const pictures = {parts, digits, numbers, panel, chapters};
    const screen = new SlotScreen(context, base, pictures, snapshot, overTitle);
    await screen.refresh();
    return screen;
  }

  private slotNumber(index: number): number {
    return index + SLOTS_PER_PAGE * this.page;
  }

  private async refresh(): Promise<void> {
    this.slots = await Promise.all(SLOT_AREAS.map((_, i) => this.readSlot(this.slotNumber(i))));
  }
  /** What a slot shows; one that cannot be read looks empty. */
  private readSlot(slot: number): Promise<Slot | null> {
    return this.decodeSlot(slot).catch(() => null);
  }
  private async decodeSlot(slot: number): Promise<Slot | null> {
    const {host} = this.context;
    const bytes = await host.readSave(saveFileName(slot));
    const save = bytes && decodeSave(bytes);
    if (!save) return null;
    const preview = host.createTextLayer(330, 22, 'gothic');
    // Line breaks and ruby are left out.
    let x = 0;
    for (const glyph of new MessageLayout(save.state.message, false).rest()) {
      if (glyph.size < 26 || x >= PREVIEW_LENGTH * PREVIEW_SIZE) continue;
      preview.add({...glyph, x, y: 0, size: PREVIEW_SIZE}, PREVIEW_COLOR);
      x += PREVIEW_SIZE;
    }
    const thumbnail = await host.decodeImage(save.thumbnail).catch(() => null);
    return {state: save.state, thumbnail, preview, date: dateCells(save.state.date)};
  }

  protected interact(now: number): ScreenAction | null {
    const {context} = this;
    const {input} = context;
    if (this.dialog) return this.confirm(this.dialog, now);
    this.hovered = hoveredArea(input, SLOT_AREAS);
    const slot = this.slotNumber(this.hovered);
    // The quick slot is only written by the message window; empty slots cannot be loaded.
    if (this.snapshot ? slot === QUICK_SLOT : !this.slots[this.hovered]) this.hovered = -1;
    this.hoveredPage = hoveredArea(input, PAGE_AREAS);
    if (this.hoveredPage === this.page) this.hoveredPage = -1;
    this.closing = input.inside(CLOSE_AREA);
    if (input.left) {
      input.clear();
      if (this.hovered >= 0) this.dialog = new ConfirmDialog(context);
      if (this.hoveredPage >= 0) {
        context.play('sys_ok');
        this.page = this.hoveredPage;
        this.hoveredPage = -1;
        context.wait(this.refresh());
      }
      if (this.closing) return this.cancel();
    } else if (input.right) {
      input.clear();
      return this.cancel();
    }
    return null;
  }
  private cancel(): null {
    this.context.play('sys_cancel');
    return this.leave(this.overTitle ? 'title' : 'close');
  }

  private confirm(dialog: ConfirmDialog, now: number): ScreenAction | null {
    const event = dialog.update(now);
    if (event === 'yes' && this.snapshot) this.context.wait(this.save(this.hovered, this.snapshot));
    if (event !== 'closed') return null;
    this.dialog = null;
    const chosen = this.slots[this.hovered];
    this.hovered = -1;
    if (this.snapshot || !dialog.accepted || !chosen) return null;
    // The restored scene appears below this screen while it fades out.
    this.fadeAway();
    return {kind: 'restore', state: chosen.state};
  }
  private async save(index: number, snapshot: Snapshot): Promise<void> {
    const slot = this.slotNumber(index);
    await this.context.save(slot, snapshot);
    this.slots[index] = await this.readSlot(slot);
  }

  protected drawContents(): void {
    const {context, pictures, alpha} = this;
    const {parts} = pictures;
    SLOT_AREAS.forEach((area, i) => {
      const slot = this.slotNumber(i);
      this.drawSlot(area, i, slot, i === this.hovered ? alpha : Math.max(0, alpha - 100));
      if (context.config.lastSave === slot)
        blit(context, parts, [area[0], area[1] + 12], 12, 80, 554, 0, alpha);
    });
    if (this.hoveredPage >= 0)
      blit(
        context,
        parts,
        PAGE_AREAS[this.hoveredPage]!,
        20,
        20,
        25 * this.hoveredPage,
        208,
        alpha,
      );
    blit(context, parts, PAGE_AREAS[this.page]!, 20, 20, 25 * this.page, 208, alpha);
    if (this.closing) blit(context, parts, CLOSE_AREA, 37, 35, 260, 208, alpha);
    if (this.flashing) blit(context, parts, CLOSE_AREA, 37, 35, 300, 208, this.flashAlpha);
    this.dialog?.draw(pictures.panel, this.snapshot ? 0 : 208);
  }

  private drawSlot([x, y]: Rect, index: number, slot: number, alpha: number): void {
    const {context, pictures} = this;
    blit(context, pictures.parts, [x, y], 553, 103, 0, slot === QUICK_SLOT ? 0 : 104, alpha);
    blit(
      context,
      pictures.numbers,
      [x + 18, y + 1],
      36,
      10,
      36 * Math.floor(slot / 50),
      10 * (slot % 50),
      alpha,
    );
    const save = this.slots[index];
    if (!save) return;
    if (save.thumbnail)
      blit(
        context,
        save.thumbnail,
        [x + 17, y + 12],
        THUMBNAIL_WIDTH,
        THUMBNAIL_HEIGHT,
        0,
        0,
        alpha,
      );
    for (const {x: offset, cell} of save.date)
      blit(context, pictures.digits, [x + 276 + offset, y + 41], 10, 19, 10 * cell, 0, alpha);
    blit(context, pictures.chapters, [x + 252, y + 12], 290, 20, 0, 20 * save.state.chapter, alpha);
    blit(context, save.preview, [x + 210, y + 74], 330, 22, 0, 0, alpha);
  }
}
