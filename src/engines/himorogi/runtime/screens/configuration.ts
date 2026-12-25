import type {HimorogiImage} from '../host.js';
import type {HimorogiInput} from '../input.js';
import {
  blit,
  hoveredArea,
  PageScreen,
  screenPicture,
  screenPictures,
  type Rect,
  type ScreenAction,
  type ScreenContext,
} from './screen.js';

const box = (x: number, y: number): Rect => [x, y, x + 20, y + 20];
/** Bars have eleven cells of eleven pixels, for 0 to 100 in steps of ten. */
const bar = (x: number, y: number): Rect => [x, y, x + 120, y + 20];

type Switch =
  | 'stopVoice'
  | 'skipUnread'
  | 'skipEffects'
  | 'fullScreen'
  | 'stretch'
  | 'movePointer'
  | 'skipMovies';
type Level =
  'bgmVolume' | 'effectVolume' | 'textSpeed' | 'autoSpeed' | 'windowOpacity' | 'allVoicesVolume';

/** Boxes for off and on (0x100055D0). */
const SWITCHES: readonly {readonly key: Switch; readonly boxes: readonly [Rect, Rect]}[] = [
  {key: 'stopVoice', boxes: [box(758, 302), box(863, 302)]},
  {key: 'skipUnread', boxes: [box(587, 212), box(863, 212)]},
  {key: 'skipEffects', boxes: [box(758, 357), box(863, 357)]},
  {key: 'fullScreen', boxes: [box(587, 420), box(863, 420)]},
  {key: 'stretch', boxes: [box(758, 473), box(863, 473)]},
  {key: 'movePointer', boxes: [box(758, 562), box(863, 562)]},
  {key: 'skipMovies', boxes: [box(758, 601), box(863, 601)]},
];
const BOXES = SWITCHES.flatMap(({boxes}) => boxes);
const LEVELS: readonly {readonly key: Level; readonly area: Rect}[] = [
  {key: 'bgmVolume', area: bar(576, 112)},
  {key: 'effectVolume', area: bar(852, 112)},
  {key: 'textSpeed', area: bar(576, 171)},
  {key: 'autoSpeed', area: bar(852, 171)},
  {key: 'windowOpacity', area: bar(743, 509)},
  {key: 'allVoicesVolume', area: bar(576, 261)},
];

/** Buttons and their highlights in `config_p.png`; the pressed picture is to the right. */
interface Button {
  readonly area: Rect;
  readonly source: readonly [number, number];
}
const VOICES_BUTTON: Button = {area: [816, 261, 972, 281], source: [0, 60]},
  DEFAULTS_BUTTON: Button = {area: [1115, 649, 1241, 684], source: [0, 150]},
  CLOSE_BUTTON: Button = {area: [1052, 649, 1090, 684], source: [0, 80]};
const BUTTONS = [VOICES_BUTTON, DEFAULTS_BUTTON, CLOSE_BUTTON];
const VOICE_BUTTONS = [DEFAULTS_BUTTON, CLOSE_BUTTON];

/** A character on the page with the volumes. */
interface Character {
  /** Its number in the configuration; the last one stands for everyone else. */
  readonly index: number;
  readonly bar: Rect;
  readonly sample: Rect;
  /** The line that is heard. */
  readonly line: string;
}
function characters({config, revision, host}: ScreenContext): Character[] {
  const {hidden, layout, revealed, samples, voices} = revision;
  const lines = (config.routeCleared && samples.cleared) || samples.first;
  const place = (index: number, column: number, row: number): Character => {
    const x = 339 * column,
      y = 99 * row;
    const line = lines[index]!;
    return {
      index,
      bar: bar(x + 477, y + 161),
      sample: [x + 437, y + 90, x + 467, y + 119],
      line:
        index === hidden?.character && config.flag(hidden.flag)
          ? hidden.sample
          : typeof line === 'string'
            ? line
            : line[Math.floor(host.random() * line.length)]!,
    };
  };
  const others = voices.length;
  if (layout.characters === 'columns')
    return Array.from({length: others + 1}, (_, i) => place(i, Math.floor(i / 5), i % 5));
  const named = revealed && !config.flag(revealed.flag) ? revealed.from : others;
  return [
    ...Array.from({length: named}, (_, i) => place(i, i % 2, i >> 1)),
    // The last row has a single picture, on the right below ten characters.
    place(others, named === others ? 1 : 0, named >> 1),
  ];
}

/** The value of a bar under the pointer. */
function pointed(input: HimorogiInput, [left]: Rect): number {
  return Math.min(100, Math.max(0, 10 * Math.trunc((input.x - left) / 11)));
}

interface Pictures {
  readonly parts: HimorogiImage;
  readonly voices: HimorogiImage;
  readonly hidden: HimorogiImage | null;
}

/** The settings (0x10005AE0) and the page with the volume of every character. */
export class ConfigurationScreen extends PageScreen {
  readonly name = 'configuration';
  private hoveredBox = -1;
  private hoveredLevel = -1;
  private hoveredButton = -1;
  private voicePage: VoicePage | null = null;

  private constructor(
    context: ScreenContext,
    base: HimorogiImage,
    private readonly pictures: Pictures,
    private readonly overTitle: boolean,
  ) {
    super(context, base, 1500, 1000);
  }

  static async load(context: ScreenContext, overTitle: boolean): Promise<ConfigurationScreen> {
    const {config, host, revision} = context;
    const {revealed} = revision;
    const voiceBase = revealed && config.flag(revealed.flag) ? revealed.picture : 'voice_base.png';
    const [[base, parts, voices], hidden] = await Promise.all([
      screenPictures(host, 'config_base.png', 'config_p.png', voiceBase),
      revision.hidden ? screenPicture(host, revision.hidden.picture) : null,
    ]);
    return new ConfigurationScreen(context, base, {parts, voices, hidden}, overTitle);
  }

  private isOn(key: Switch): boolean {
    const {host, config} = this.context;
    // The page has controls of its own for the display.
    return key === 'fullScreen' || key === 'stretch' ? host.display[key] : config[key];
  }

  protected interact(now: number): ScreenAction | null {
    const {context} = this;
    const {input, config} = context;
    if (this.voicePage) {
      if (this.voicePage.update(now)) this.voicePage = null;
      return null;
    }
    if (context.voice.ended()) context.voice.stop();
    this.hoveredBox = hoveredArea(input, BOXES);
    // The box that is ticked already does nothing.
    const {key} = SWITCHES[this.hoveredBox >> 1] ?? {};
    if (key && this.isOn(key) === (this.hoveredBox % 2 === 1)) this.hoveredBox = -1;
    this.hoveredButton = BUTTONS.findIndex(({area}) => input.inside(area));
    this.hoveredLevel = LEVELS.findIndex(({area}) => input.inside(area));
    const level = LEVELS[this.hoveredLevel];
    if (level) {
      // A bar follows the pointer while the button is held.
      if (input.left) {
        config[level.key] = pointed(input, level.area);
        if (level.key === 'bgmVolume') context.music.refreshVolume();
      }
    } else if (input.left) {
      input.clear();
      if (this.hoveredBox >= 0) this.toggle(key!);
      switch (BUTTONS[this.hoveredButton]) {
        case VOICES_BUTTON:
          context.play('sys_ok');
          this.hoveredButton = -1;
          this.voicePage = new VoicePage(context, this.pictures);
          break;
        case DEFAULTS_BUTTON:
          context.play('sys_default');
          config.resetSettings();
          context.music.refreshVolume();
          break;
        case CLOSE_BUTTON:
          return this.close('sys_ok');
      }
    }
    if (!input.right) return null;
    input.clear();
    this.hoveredButton = BUTTONS.indexOf(CLOSE_BUTTON);
    return this.close('sys_cancel');
  }
  private toggle(key: Switch): void {
    const {host, config} = this.context;
    const on = !this.isOn(key);
    this.context.play('sys_check');
    // The game records the state of the display itself.
    if (key === 'fullScreen') host.display.setFullScreen(on);
    else if (key === 'stretch') host.display.setStretch(on);
    else config[key] = on;
  }
  private close(sound: string): null {
    this.context.play(sound);
    this.context.voice.stop();
    this.hoveredBox = -1;
    return this.leave(this.overTitle ? 'title' : 'close');
  }

  protected drawContents(): void {
    const {context, alpha, voicePage} = this;
    const {parts} = this.pictures;
    const {config} = context;
    if (!voicePage || voicePage.fading) {
      const contents = Math.min(alpha, 255 - (voicePage?.opacity ?? 0));
      for (const {key, boxes} of SWITCHES)
        blit(context, parts, boxes[this.isOn(key) ? 1 : 0], 20, 20, 0, 40, contents);
      LEVELS.forEach(({key, area}, i) =>
        drawBar(context, parts, area, config[key], i === this.hoveredLevel, contents),
      );
      if (this.hoveredBox >= 0) blit(context, parts, BOXES[this.hoveredBox]!, 20, 20, 20, 40);
      const button = BUTTONS[this.hoveredButton];
      if (button) drawButton(context, parts, button, this.flashing ? this.flashAlpha : null);
    }
    voicePage?.draw();
  }
}

function drawBar(
  context: ScreenContext,
  parts: HimorogiImage,
  [x, y]: Rect,
  value: number,
  lit: boolean,
  alpha: number,
): void {
  const width = 11 * (Math.trunc(value / 10) + 1);
  blit(context, parts, [x, y], width, 20, 0, lit ? 20 : 0, alpha);
}

/** A highlighted button, or the picture of a pressed one with its opacity. */
function drawButton(
  context: ScreenContext,
  parts: HimorogiImage,
  {area, source}: Button,
  pressed: number | null,
): void {
  const width = area[2] - area[0],
    height = area[3] - area[1];
  const [x, y] = source;
  blit(context, parts, area, width, height, x + (pressed === null ? 0 : width), y, pressed ?? 255);
}

/** The volumes of the characters (0x10007B70), above the settings. */
class VoicePage extends PageScreen {
  readonly name = 'character-volumes';
  private readonly characters: readonly Character[];
  private hoveredBar: Character | null = null;
  private hoveredSample: Character | null = null;
  private hoveredButton = -1;
  /** The character whose sample is playing. */
  private sample: Character | null = null;

  constructor(
    context: ScreenContext,
    private readonly pictures: Pictures,
  ) {
    super(context, pictures.voices, 1000, 1000);
    this.characters = characters(context);
  }
  get opacity(): number {
    return this.alpha;
  }

  private volume({index}: Character): number {
    return this.context.config.voiceVolume(index);
  }

  protected interact(): ScreenAction | null {
    const {context} = this;
    const {input, config} = context;
    if (this.sample && context.voice.ended()) {
      context.voice.stop();
      this.sample = null;
    }
    this.hoveredButton = VOICE_BUTTONS.findIndex(({area}) => input.inside(area));
    this.hoveredBar = this.characters.find((character) => input.inside(character.bar)) ?? null;
    this.hoveredSample = this.characters.find(({sample}) => input.inside(sample)) ?? null;
    if (this.hoveredBar) {
      if (input.left) {
        config.setCharacterVolume(this.hoveredBar.index, pointed(input, this.hoveredBar.bar));
        if (this.sample === this.hoveredBar) context.voice.setVolume(this.volume(this.sample));
      }
    } else if (input.left) {
      input.clear();
      const button = VOICE_BUTTONS[this.hoveredButton];
      if (button === DEFAULTS_BUTTON) {
        context.play('sys_default');
        config.resetCharacterVolumes(context.revision.voices.length + 1);
        if (this.sample) context.voice.setVolume(this.volume(this.sample));
      } else if (button === CLOSE_BUTTON) this.close('sys_ok');
      if (this.hoveredSample) {
        this.sample = this.hoveredSample;
        context.voice.play(this.sample.line, this.volume(this.sample));
      }
    }
    if (!input.right) return null;
    input.clear();
    this.hoveredButton = VOICE_BUTTONS.indexOf(CLOSE_BUTTON);
    return this.close('sys_cancel');
  }
  private close(sound: string): null {
    this.context.play(sound);
    return this.leave('close');
  }
  /** A sample plays on until the button has lit up. */
  protected override fadeAway(): void {
    this.context.voice.stop();
    super.fadeAway();
  }

  protected drawContents(): void {
    const {context, alpha, pictures} = this;
    const {parts} = pictures;
    for (const character of this.characters) {
      const volume = context.config.characterVolume(character.index);
      drawBar(context, parts, character.bar, volume, character === this.hoveredBar, alpha);
    }
    const {hidden} = context.revision;
    if (hidden && pictures.hidden) {
      const [x, y] = this.characters[hidden.character]!.bar;
      const name = context.config.flag(hidden.flag) ? 34 : 0;
      blit(context, pictures.hidden, [x - 45, y - 40], 140, 34, 0, name, alpha);
    }
    if (this.hoveredSample) blit(context, parts, this.hoveredSample.sample, 30, 29, 130, 30, alpha);
    const button = VOICE_BUTTONS[this.hoveredButton];
    if (!button || this.fading) return;
    drawButton(context, parts, button, this.flashing ? this.flashAlpha : null);
  }
}
