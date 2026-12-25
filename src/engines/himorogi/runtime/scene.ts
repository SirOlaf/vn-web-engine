import {SPRITES, type ChoiceState, type SavedSprite, type SpritePlacement} from '../save-data.js';
import {scaled, SpriteTween} from './tween.js';
import {loadPicture, type HimorogiCanvas, type HimorogiHost, type HimorogiImage} from './host.js';

const NO_AREA: SpritePlacement = {x: 0, y: 0, width: 0, height: 0, alpha: 255};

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
  /** Requested by opcode 9C, and neither moved nor shown by a scene yet. */
  private held = false;
  readonly tween = new SpriteTween();
  private drawn = NO_AREA;

  /** @param independent Its movements outlast messages; see `HimorogiRevision`. */
  constructor(private readonly independent: boolean) {}

  private load(image: HimorogiImage | null): void {
    this.image = image;
    this.tween.picture = image ?? {width: 0, height: 0};
  }
  /** Opcode 9C: the sprite appears with its movement. */
  request(name: string): void {
    this.name = name;
    this.held = true;
  }
  hold(image: HimorogiImage | null): void {
    this.load(image);
    this.visible = false;
    this.drawn = NO_AREA;
  }
  /**
   * Shows the image where opcode 13 put it. A movement that is running goes on (0x10021EB0 of
   * Automne).
   */
  show(image: HimorogiImage | null): void {
    this.load(image);
    this.visible = image !== null;
    if (!image) this.tween.active = false;
    this.held = false;
    this.settle();
  }

  /** 0x1001CD70. */
  private settle(): void {
    if (!this.image) return;
    const {width, height} = this.image;
    const scale = this.scale === 0 ? 100 : this.scale;
    const shown = scaled(width, scale);
    this.drawn = {
      x: this.x - Math.trunc(shown / 2),
      y: this.y,
      width: shown,
      height: scaled(height, scale),
      alpha: 255,
    };
  }

  /**
   * What a save keeps: the movement where it is independent. Otherwise it is saved as finished,
   * unless it repeats without end.
   */
  save(): SavedSprite {
    const {tween, independent} = this;
    const at =
      independent || !tween.active ? this.drawn : tween.endless ? tween.current : tween.end();
    const {width, height} = tween.picture;
    const gone = !independent && tween.active && at.alpha === 0;
    return {
      name: gone ? '' : this.name,
      x: this.x,
      y: this.y,
      scale: this.scale,
      drawn: {x: at.x, y: at.y, width: at.width, height: at.height},
      picture: {width, height},
      movement: independent ? tween.save() : null,
    };
  }
  restore(saved: SavedSprite, image: HimorogiImage | null, now: number): void {
    this.name = saved.name;
    this.x = saved.x;
    this.y = saved.y;
    this.scale = saved.scale;
    this.load(image);
    this.visible = image !== null;
    this.drawn = {...saved.drawn, alpha: 255};
    if (!saved.movement) return;
    this.tween.restore(saved.movement);
    if (saved.movement.active) this.tween.start(now);
  }

  reset(): void {
    this.takeAway();
    this.scale = 0;
    this.tween.clear();
  }

  startTween(now: number): void {
    if (!this.tween.prepared) return;
    this.tween.start(now);
    this.visible = true;
    this.held = false;
  }

  updateTween(now: number, skip: boolean): void {
    if (this.tween.active && this.tween.update(now, skip)) this.rest();
  }

  /** 0x10020BC0: puts a moving sprite at the end of its movement. */
  finishTween(): void {
    if (!this.tween.active) return;
    this.tween.stop();
    this.rest();
  }
  /** The end of a message ends movements that depend on it. */
  endMessage(): void {
    if (!this.independent && !this.tween.endless) this.finishTween();
  }
  /**
   * Opcode 75. Independent movements that have not started are given up (0x1001D950 of Été). The
   * engine takes away every sprite whose slot last had a movement to opacity 0, also one that was
   * shown after it.
   */
  endTween(): void {
    if (!this.independent) return this.finishTween();
    // An empty slot forgets its place too.
    const moves = this.tween.active || this.held || !this.name;
    if (this.tween.active) this.rest();
    this.giveUp(moves);
  }
  /**
   * Opcode 74 while fast-forwarding, when no movement is shown: the sprite is at its end when
   * the scene appears again (0x1001D890 of Été).
   */
  passTween(now: number): void {
    if (!this.independent || this.tween.endless) return this.startTween(now);
    if (!this.tween.prepared) return;
    this.place();
    this.giveUp(true);
  }
  /** Forgets the movement, and takes the sprite away if it is the one that was to end invisible. */
  private giveUp(moves: boolean): void {
    this.tween.stop();
    if (moves && this.tween.goal.alpha === 0) this.takeAway();
  }
  /** The end of an independent movement takes the place of opcode 13. */
  private place(): void {
    const {x, y} = this.tween.goal;
    this.x = x;
    this.y = y;
  }
  private takeAway(): void {
    this.name = '';
    this.x = this.y = 0;
    this.held = false;
    this.hold(null);
  }

  private rest(): void {
    if (this.independent) this.place();
    const end = this.tween.end();
    this.drawn = {...end, alpha: 255};
    if (end.alpha === 0) {
      this.name = '';
      this.load(null);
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
  readonly sprites: readonly Sprite[];
  private shown: {image: HimorogiImage | null; color: number | null} = {image: null, color: null};
  faceImage: HimorogiImage | null = null;

  constructor(
    private readonly host: HimorogiHost,
    independentMovements: boolean,
  ) {
    this.sprites = Array.from({length: SPRITES}, () => new Sprite(independentMovements));
  }

  setBackground(name: string, color: number | null): void {
    this.background = name;
    this.color = color;
    this.clearSprites();
  }
  clearSprites(): void {
    for (const sprite of this.sprites) sprite.clear();
    this.face = '';
  }

  /** Shows nothing, as before a new game. */
  reset(): void {
    this.background = this.face = '';
    this.color = null;
    this.shown = {image: null, color: null};
    this.faceImage = null;
    for (const sprite of this.sprites) sprite.reset();
  }

  private async image(folder: string, name: string): Promise<HimorogiImage | null> {
    return name ? loadPicture(this.host, `${folder}/${name}`) : null;
  }

  /** Has the pictures of a save loaded by the time it is restored. */
  prefetch({background, face, sprites}: ChoiceState): void {
    if (background) this.host.prefetchImage(`bgimage/${background}`);
    for (const name of [face, ...sprites.map((sprite) => sprite.name)])
      if (name) this.host.prefetchImage(`fgimage/${name}`);
  }
  /** Loads the pictures of a save. Nothing on screen changes until they are applied. */
  async restore(state: ChoiceState, color: number | null): Promise<(now: number) => void> {
    const [background, face, ...sprites] = await Promise.all([
      this.image('bgimage', state.background),
      this.image('fgimage', state.face),
      ...state.sprites.map(({name}) => this.image('fgimage', name)),
    ]);
    return (now) => {
      this.reset();
      this.background = state.background;
      this.color = color;
      this.shown = {image: background, color};
      this.face = state.face;
      this.faceImage = face;
      state.sprites.forEach((saved, i) => this.sprites[i]!.restore(saved, sprites[i] ?? null, now));
    };
  }

  /** Loads everything the script requested. Nothing on screen changes until it is applied. */
  async prepare(): Promise<() => void> {
    const changesBackground = this.color !== null || this.background !== '';
    const [background, face, ...sprites] = await Promise.all([
      this.color === null ? this.image('bgimage', this.background) : null,
      this.image('fgimage', this.face),
      ...this.sprites.map((sprite) => this.image('fgimage', sprite.name)),
    ]);
    return () => {
      if (changesBackground) this.shown = {image: background, color: this.color};
      this.faceImage = face;
      this.sprites.forEach((sprite, i) => sprite.show(sprites[i] ?? null));
    };
  }

  draw(canvas: HimorogiCanvas, shift: number): void {
    const {image, color} = this.shown;
    if (color !== null) canvas.fill(color);
    else if (image)
      canvas.draw(image, -shift, shift, image.width, image.height, 0, 0, image.width, image.height);
    for (const sprite of this.sprites) sprite.draw(canvas, shift);
  }
}
