import {
  decodeSave,
  QUICK_SLOT,
  SLOTS_PER_PAGE,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_WIDTH,
  type SaveDate,
  type SaveState,
} from '../../save-data.js';
import type {HimorogiImage, HimorogiTextLayer} from '../host.js';
import {MessageLayout} from '../text-layout.js';
import {ConfirmDialog} from './confirm.js';
import {
  blit,
  hoveredArea,
  PageScreen,
  screenPicture,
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
    private readonly saving: boolean,
    /** Opened from the title, which is where leaving returns to. */
    private readonly overTitle: boolean,
  ) {
    super(context, base, 1000, 1000);
    this.name = saving ? 'save' : 'load';
    this.page = Math.min(PAGE_AREAS.length - 1, context.config.savePage);
  }

  static async load(
    context: ScreenContext,
    saving: boolean,
    overTitle: boolean,
  ): Promise<SlotScreen> {
    const picture = (name: string) => screenPicture(context.host, name);
    const [base, parts, digits, numbers, panel, chapters] = await Promise.all([
      picture(saving ? 'save_base.png' : 'load_base.png'),
      picture('s_l_p.png'),
      picture('day.png'),
      picture('file.png'),
      picture('s_l_panel.png'),
      picture('chapter.png'),
    ]);
    const pictures = {parts, digits, numbers, panel, chapters};
    const screen = new SlotScreen(context, base, pictures, saving, overTitle);
    await screen.refresh();
    return screen;
  }

  private slotNumber(index: number): number {
    return index + SLOTS_PER_PAGE * this.page;
  }

  private async refresh(): Promise<void> {
    this.slots = await Promise.all(
      SLOT_AREAS.map((_, i) => this.readSlot(this.slotNumber(i)).catch(() => null)),
    );
  }
  private async readSlot(slot: number): Promise<Slot | null> {
    const {host, saves} = this.context;
    const bytes = await saves.read(slot);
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
    return {state: save.state, thumbnail, preview};
  }

  protected interact(now: number): ScreenAction | null {
    const {context} = this;
    const {input} = context;
    if (this.dialog) return this.confirm(this.dialog, now);
    this.hovered = hoveredArea(input, SLOT_AREAS);
    const slot = this.slotNumber(this.hovered);
    // The quick slot is only written by the message window; empty slots cannot be loaded.
    if (this.saving ? slot === QUICK_SLOT : !this.slots[this.hovered]) this.hovered = -1;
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
    const slot = this.slotNumber(this.hovered);
    if (event === 'yes' && this.saving) this.context.wait(this.save(slot));
    if (event !== 'closed') return null;
    this.dialog = null;
    const chosen = this.slots[this.hovered];
    this.hovered = -1;
    if (this.saving || !dialog.accepted || !chosen) return null;
    // The restored scene appears below this screen while it fades out.
    this.fadeAway();
    return {kind: 'restore', state: chosen.state};
  }
  private async save(slot: number): Promise<void> {
    await this.context.saves.write(slot);
    await this.refresh();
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
    this.dialog?.draw(pictures.panel, this.saving ? 0 : 208, 372, [301, 421]);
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
    this.drawDate(save.state.date, x + 276, y + 41, alpha);
    blit(context, pictures.chapters, [x + 252, y + 12], 290, 20, 0, 20 * save.state.chapter, alpha);
    blit(context, save.preview, [x + 210, y + 74], 330, 22, 0, 0, alpha);
  }

  /** `2025.11.16  19:47:10` in digits nine pixels apart. */
  private drawDate(date: SaveDate, x: number, y: number, alpha: number): void {
    const two = (value: number): string => `${value}`.padStart(2, '0');
    const day = `${`${date.year}`.padStart(4, ' ')}.${two(date.month)}.${two(date.day)}`;
    const time = `${two(date.hour)}:${two(date.minute)}:${two(date.second)}`;
    const draw = (text: string, left: number): void =>
      [...text].forEach((character, i) => {
        const cell = '0123456789.:'.indexOf(character);
        if (cell >= 0)
          blit(this.context, this.pictures.digits, [left + 9 * i, y], 10, 19, 10 * cell, 0, alpha);
      });
    draw(day, x);
    draw(time, x + 106);
  }
}
