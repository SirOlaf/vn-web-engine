import {ByteView} from '../../../core/binary.js';
import {SpriteTween, type SpritePlacement} from './tween.js';
import type {HimorogiCanvas, HimorogiHost, HimorogiImage} from './host.js';

export const SPRITES = 10;

/** One of the ten sprite slots. */
export class Sprite {
  /** Image requested by the script, or empty. */
  name = '';
  /** Placement for the next scene: centre, top and scale percentage. */
  x = 0;
  y = 0;
  scale = 0;
  image: HimorogiImage | null = null;
  visible = false;
  readonly tween = new SpriteTween();
  /** Opcodes 72 and 73 described a movement for opcode 74. */
  prepared = false;
  private drawn: SpritePlacement = {x: 0, y: 0, width: 0, height: 0, alpha: 255};

  /** Places the image where opcode 13 put it (0x1001CD70). */
  settle(): void {
    if (!this.image) return;
    const {width, height} = this.image;
    const scale = this.scale === 0 ? 100 : this.scale;
    const scaled = Math.trunc((width * scale) / 100);
    this.drawn = {
      x: this.x - Math.trunc(scaled / 2),
      y: this.y,
      width: scaled,
      height: Math.trunc((height * scale) / 100),
      alpha: 255,
    };
  }

  startTween(now: number): void {
    if (!this.prepared) return;
    this.tween.start(now);
    this.visible = true;
  }

  updateTween(now: number, skip: boolean): void {
    if (this.tween.active && this.tween.update(now, skip)) this.rest();
  }

  /** 0x10020BC0: puts a moving sprite at the end of its movement. */
  finishTween(): void {
    if (!this.tween.active) return;
    this.tween.active = false;
    this.tween.endless = false;
    this.prepared = false;
    this.rest();
  }

  private rest(): void {
    this.drawn = {...this.tween.end(), alpha: 255};
    if (this.tween.end().alpha === 0) {
      this.name = '';
      this.image = null;
    }
  }

  draw(canvas: HimorogiCanvas, shift: number): void {
    const {image} = this;
    if (!image || !this.visible) return;
    const moving = this.tween.active;
    const at = moving ? this.tween.current : this.drawn;
    canvas.draw(
      image,
      at.x - (moving ? 0 : shift),
      at.y + (moving ? 0 : shift),
      at.width,
      at.height,
      0,
      0,
      image.width,
      image.height,
      at.alpha,
    );
  }

  clear(): void {
    this.name = '';
    this.scale = 0;
  }
}

/** Pictures of a scene: the background, ten sprites and the face beside the window. */
export class Scene {
  /** Requested background, or empty for none or a colour. */
  background = '';
  /** Requested background colour of opcode 16, replacing a picture. */
  color: number | null = null;
  face = '';
  readonly sprites = Array.from({length: SPRITES}, () => new Sprite());
  private shown: {image: HimorogiImage | null; color: number | null} = {image: null, color: null};
  faceImage: HimorogiImage | null = null;

  constructor(private readonly host: HimorogiHost) {}

  setBackground(name: string, color: number | null): void {
    this.background = name;
    this.color = color;
    this.clearSprites();
  }
  clearSprites(): void {
    for (const sprite of this.sprites) sprite.clear();
    this.face = '';
  }

  /** Loads everything the script requested. Nothing on screen changes until it is applied. */
  async prepare(): Promise<() => void> {
    const image = async (folder: string, name: string): Promise<HimorogiImage | null> => {
      if (!name) return null;
      const loaded = await this.host.loadImage(`${folder}/${name}`);
      if (!loaded) this.host.diagnostic(`Missing picture ${folder}/${name}`);
      return loaded;
    };
    const changesBackground = this.color !== null || this.background !== '';
    const [background, face, ...sprites] = await Promise.all([
      this.color === null ? image('bgimage', this.background) : null,
      image('fgimage', this.face),
      ...this.sprites.map((sprite) => image('fgimage', sprite.name)),
    ]);
    return () => {
      if (changesBackground) this.shown = {image: background ?? null, color: this.color};
      this.faceImage = face ?? null;
      this.sprites.forEach((sprite, i) => {
        sprite.image = sprites[i] ?? null;
        sprite.visible = sprite.image !== null;
        sprite.tween.active = false;
        sprite.settle();
      });
    };
  }

  draw(canvas: HimorogiCanvas, shift: number): void {
    const {image, color} = this.shown;
    if (color !== null) canvas.fill(color);
    else if (image)
      canvas.draw(image, -shift, shift, image.width, image.height, 0, 0, image.width, image.height);
    for (const sprite of this.sprites) sprite.draw(canvas, shift);
  }

  /** Opcode 72, whose slot is byte 3. */
  tweenStart(record: ByteView): void {
    const sprite = this.sprites[record.u8(3)];
    if (!sprite) return;
    const {width, height} = sprite.image ?? {width: 0, height: 0};
    sprite.tween.setStart(record, width, height);
    sprite.prepared = true;
  }
  /** Opcode 73, whose slot is byte 2. */
  tweenEnd(record: ByteView): void {
    const sprite = this.sprites[record.u8(2)];
    if (!sprite) return;
    const {width, height} = sprite.image ?? {width: 0, height: 0};
    sprite.tween.setEnd(record, width, height);
  }
}
