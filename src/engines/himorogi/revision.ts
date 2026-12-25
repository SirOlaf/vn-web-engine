import {sha256} from '../../core/sha256.js';
import type {SaveLayout} from './save-data.js';
import {AUTOMNE} from './volumes/automne.js';
import {ETE} from './volumes/ete.js';
import {HIVER} from './volumes/hiver.js';
import {PRINTEMPS} from './volumes/printemps.js';

interface CreditsBase {
  /** Track in `bgm.iga`, without its extension. */
  readonly music: string;
  /** The clear flag opcode 3A named last allows skipping them, instead of flag 1. */
  readonly skippedByEnding?: true;
}
/** Credits as pages shown in turn over backgrounds that change every few pages. */
export interface HimorogiPagedCredits extends CreditsBase {
  /** Bitmaps in `system.iga`, without their extension. */
  readonly backgrounds: readonly string[];
  readonly pages: number;
  /** Follows the number in the names of the pages. */
  readonly pageSuffix: string;
  readonly pagesPerBackground: number;
  /** Milliseconds: a background appears, a page fades in or out, stays, a background goes. */
  readonly appear: number;
  readonly fade: number;
  /** How long a page fades out, where that is not the same. */
  readonly fadeOut?: number;
  readonly hold: number;
  readonly change: number;
  readonly lastHold: number;
  /** Everything fades to white, which may stay before the script continues. */
  readonly end: number;
  readonly white?: number;
  /** The music fades out for so long once the last page is there. */
  readonly musicFade?: number;
}
/** Credits as long pictures that scroll up over backgrounds that change behind white. */
export interface HimorogiScrollingCredits extends CreditsBase {
  /** Bitmaps in `system.iga`, without their extension, and milliseconds. */
  readonly sections: readonly {
    readonly background: string;
    /** Out of white, there, and into white; the last one stays. */
    readonly appear: number;
    readonly hold: number;
    readonly vanish?: number;
  }[];
  /** Appears over the last background. Then everything fades to white, which stays. */
  readonly last: {
    readonly picture: string;
    readonly fade: number;
    readonly hold: number;
    readonly end: number;
    readonly white: number;
  };
  /** One picture follows the other from the lower edge, once the first background is there. */
  readonly scroll: {
    readonly pictures: readonly string[];
    readonly x: number;
    /** Pixels a millisecond. */
    readonly speed: number;
  };
}
export type HimorogiCredits = HimorogiPagedCredits | HimorogiScrollingCredits;

/** Logos and warnings, one after the other. */
export interface HimorogiSlides {
  readonly pictures: readonly string[];
  /** Crossfade from the last one to the title, which first turns black or white. */
  readonly crossfade: number;
  readonly ends: 'black' | 'white';
}
/** A picture of a sequence stays until its voice is over, or for a while. */
export type SequencePicture = {readonly picture: string} & (
  {readonly voice: string} | {readonly hold: number}
);
/** Pictures with voices of the characters, each of which appears out of white. */
export interface HimorogiSequence {
  readonly pages: readonly (SequencePicture & {
    /** How long white takes to give way to it. */
    readonly appear: number;
  })[];
  /** Shown one after the other above the last page. */
  readonly overlays: readonly SequencePicture[];
  /** White covers the last picture for so long before the title appears. */
  readonly end: number;
}
/** What the player sees before the title, and its music. */
export interface HimorogiOpening {
  readonly startup: HimorogiSlides | HimorogiSequence;
  readonly music: string;
}

/** Clear flags that open something: every one of them, or any. */
export type HimorogiUnlock = {readonly all: readonly number[]} | {readonly any: readonly number[]};
/** What opens a page of the extras: clear flags, or having seen every picture. */
export type HimorogiPageUnlock = HimorogiUnlock | 'pictures';

/** Buttons at the lower edge of the message window. */
export type WindowCommand =
  | 'hide'
  | 'voice'
  | 'backlog'
  | 'skip'
  | 'auto'
  | 'forward'
  | 'rewind'
  | 'quick-save'
  | 'quick-load'
  | 'save'
  | 'load'
  | 'configuration'
  | 'exit';
export interface WindowButton {
  readonly command: WindowCommand;
  /** Pointer area: left, top, right, bottom (scene+9780). */
  readonly area: readonly [number, number, number, number];
  /** Highlight in `window_menu.png`: x, width, height; y is 20 (scene+9396). */
  readonly picture: readonly [number, number, number];
}
/** A picture inside a larger one: x, y, width, height. */
export type PictureArea = readonly [x: number, y: number, width: number, height: number];

/** Pages of the extras. */
export type ExtrasPage = 'graphics' | 'music' | 'voices' | 'movies' | 'comics' | 'endings';

/** Where a page of the extras keeps the pictures of its two buttons. */
export interface GalleryButtons {
  /** "Return to the title", lit. The pressed picture is 36 pixels below. */
  readonly title: PictureArea;
  readonly close: PictureArea;
  /** Upper edge of the buttons on the screen, where it is not that of the other pages. */
  readonly y?: number;
}
/** A place of a comic's panel that plays a line: left, top, right and bottom. */
export interface ComicVoice {
  readonly voice: string;
  readonly area: readonly [number, number, number, number];
}

/** How the screens of a volume look: places, colours and durations. */
export interface HimorogiLayout {
  /** First character of a column on a page of vertical text. */
  readonly pageTop: number;
  readonly menu: {
    readonly x: number;
    readonly width: number;
    readonly buttons: readonly WindowButton[];
  };
  /** Colour of the message shown for a save. */
  readonly previewColor: number;
  /** Crossfade from the settings or the extras to the title. */
  readonly returnToTitle: number;
  /** How long the bubbles of a quick save and a quick load stay at their full size. */
  readonly noticeStay: number;
  readonly title: {
    /** The row of `title_parts.png` that shows the extras as available is the last value. */
    readonly items: {readonly top: number; readonly pitch: number; readonly unlockedExtras: number};
    /** Pictures of the logo, in drawing order, and when each one follows the one before. */
    readonly logo: readonly {
      readonly name: string;
      readonly x: number;
      readonly y: number;
      readonly order: number;
    }[];
    /** How long each of them fades in. */
    readonly logoFade: number;
  };
  /** The page with the volumes of the characters lists them in columns of five, or in pairs. */
  readonly characters: 'columns' | 'pairs';
  /** Width of a message in the backlog. */
  readonly backlogWidth: number;
  /** Saves are loaded behind black instead of crossfading or fading out the slot screen. */
  readonly loadsBehindBlack: boolean;
  /**
   * The question of the save and load screens: a sound it waits for, and where `s_l_panel.png` has the
   * lit and the pressed buttons. Without `closeX`, a pressed one is not shown.
   */
  readonly slotConfirm: {
    readonly waitSound?: string;
    readonly activeX: number;
    readonly closeX: number | null;
  };
  /** The menu of the extras. */
  readonly extras: {
    /** The upper left corner of each page's button, and of its lit picture. */
    readonly pages: readonly {
      readonly page: ExtrasPage;
      readonly at: readonly [x: number, y: number];
      readonly lit: readonly [x: number, y: number];
    }[];
    /** Size of the lit pictures, which are larger than the buttons on every side. */
    readonly width: number;
    readonly height: number;
    readonly margin: number;
    /** The lit picture of the button that leaves, and the upper edge of the pressed one. */
    readonly close: PictureArea;
    readonly pressedY: number;
  };
  /**
   * The pressed picture of a button that leaves a page of the extras lights up over the lit
   * one, or takes its place.
   */
  readonly pressedExits: 'over' | 'instead';
  readonly music: {
    readonly tracksTop: number;
    readonly exitTop: number;
    readonly controlsTop: number;
  };
  readonly endings: {
    readonly perColumn: number;
    /** From the edge of a name to the area that reacts to the pointer. */
    readonly inset: number;
    readonly exitTop: number;
    /** Upper edge of the exit buttons on the screen, where it is not that of the other pages. */
    readonly exitScreenY?: number;
  };
  /** The page with the comments of the cast. */
  readonly comments: GalleryButtons & {
    /** Upper left corners of the pictures, and their size. */
    readonly places: readonly (readonly [x: number, y: number])[];
    readonly width: number;
    readonly height: number;
    /** Size of the lit pictures, which are larger on every side. */
    readonly lit: {readonly width: number; readonly height: number; readonly margin: number};
    /** The mark on the one that was played last. */
    readonly mark: readonly [x: number, y: number];
  };
  readonly comics: GalleryButtons & {
    /** Upper edges of the names. */
    readonly tops: readonly number[];
    /** Rows of lit names in the picture of the page. */
    readonly perColumn: number;
    /** The name of the comic that is shown stays lit. */
    readonly marksOpen: boolean;
    /** The lit buttons for the previous and the next panel, which may be larger than their areas. */
    readonly turns: readonly [PictureArea, PictureArea];
    readonly turnMargin: number;
  };
}

type VoiceSamples = readonly (string | readonly string[])[];

/**
 * An engine revision: one build of `plugin/Script.dll`, which holds the script machine and
 * every screen of a volume. The other plugins are identical in all known volumes. Addresses in
 * comments are those of Printemps.
 */
export interface HimorogiRevision {
  readonly id: string;
  readonly title: string;
  readonly save: SaveLayout;
  /** The message window can return to the choices taken before, which are kept and saved. */
  readonly rewinds: boolean;
  /**
   * Movements of sprites outlast the message they started with, and opcode 75 also takes away
   * sprites that no movement ended visibly. Otherwise a message ends them.
   */
  readonly independentMovements: boolean;
  /** Opcode 22 has no flag for music that plays once. */
  readonly loopsAllMusic: boolean;
  /** Characters that may follow a full line, besides those of every volume. */
  readonly extraHanging: string;
  /** A question precedes a quick load. Otherwise a bubble like that of a quick save does. */
  readonly asksQuickLoad: boolean;
  /**
   * While the player chooses, the buttons for skip and auto mode switch them, Space hides the
   * window, and screens opened there leave both modes on.
   */
  readonly fullChoices: boolean;
  /** Opcode 3F updates the last message so it can serve as a choice's question. */
  readonly backlogSetsQuestion: boolean;
  /** Holding Control disables the message-window buttons outside choices and investigations. */
  readonly controlDisablesMenu: boolean;
  /**
   * The clear flags that finish the volume, which changes the logos and the title. Opcode 57
   * tests them, or names what is finished itself. Without them, clear flag 1 has this meaning.
   */
  readonly completion?: HimorogiUnlock | 'scripted';
  /** The configuration has a byte for having watched the sequence of pictures before the title. */
  readonly recordsSequence?: true;
  /**
   * The script of the title's sixth item, and what has to be cleared for it to appear. Without
   * `unlock`, that is a finished volume.
   */
  readonly epilogue?: {readonly script: string; readonly unlock?: HimorogiUnlock};
  /**
   * Voice file prefixes in the order of the configuration's character volumes. All others share the
   * volume after these.
   */
  readonly voices: readonly string[];
  /**
   * The characters from this one on share the last volume until the flag is set, which also changes
   * the page with the volumes.
   */
  readonly revealed?: {readonly from: number; readonly flag: number; readonly picture: string};
  /** Upper bounds of variable 100 for each picture of the lily gauge (0x1006DFA0). */
  readonly gauge: readonly number[];
  /** Movies by the operand of opcode B2 plus one (0x1000F510). */
  readonly movies: Readonly<Record<number, string>>;
  /** Another movie that takes the place of the opening once a flag is cleared. */
  readonly laterOpening?: {readonly flag: number; readonly movie: number};
  /**
   * Every movie ends a fast-forward until it has been seen, and counts as seen when movies are
   * disabled. Otherwise only the opening does the former.
   */
  readonly recordsEachMovie: boolean;
  /** Movies that can be played from the extras, from left to right. */
  readonly movieRoom?: readonly [string, string];
  /** Scripts that examine a scene, by the number of its mask in opcode 5D (0x100790F4 of Hiver). */
  readonly investigations?: Readonly<Record<number, string>>;
  /** Gallery pictures: up to ten variants of each (0x1006E160). */
  readonly pictures: readonly (readonly string[])[];
  /** Version 3 of opcode B3 plays the other credits, where a volume has them. */
  readonly credits: {
    readonly main: HimorogiCredits;
    readonly other?: HimorogiCredits;
  };
  /** What comes before the title, and its music: at first, and for each way the volume is finished. */
  readonly openings: readonly HimorogiOpening[];
  /** Tracks of the music room, in the order of its page. */
  readonly tracks: readonly string[];
  /**
   * A voice line of every character in the configuration (0x1006E128), or several of which the page
   * picks one; clear flag 1 changes them.
   */
  readonly samples: {readonly first: VoiceSamples; readonly cleared?: VoiceSamples};
  /**
   * A character whose name the configuration only shows once a flag is set, and its voice line
   * from then on.
   */
  readonly hidden?: {
    readonly character: number;
    readonly flag: number;
    readonly sample: string;
    readonly picture: string;
  };
  /** The endings in the order of their list: the clear flag, and a script that plays one again. */
  readonly endings: readonly {readonly flag: number; readonly replay?: string}[];
  /** Comments of the cast in the extras (0x1006DCF8). */
  readonly comments: readonly string[];
  /** What the comics say, by comic and panel. */
  readonly comicVoices?: readonly (readonly (readonly ComicVoice[])[])[];
  /** What has to be cleared for the extras, and for those of their pages that are listed. */
  readonly unlocks: {readonly extras: HimorogiUnlock} & {
    readonly [page in ExtrasPage]?: HimorogiPageUnlock;
  };
  readonly layout: HimorogiLayout;
}

const REVISIONS: Readonly<Record<string, HimorogiRevision>> = {
  '92a12ed2a15fbd7d': PRINTEMPS,
  c3d92deec620c091: ETE,
  '905cf989b46faba0': AUTOMNE,
  db233fb6c9f4edc3: HIVER,
};

export const HIMOROGI_REVISIONS: readonly HimorogiRevision[] = Object.values(REVISIONS);

/** Selects the revision by the SHA-256 of `plugin/Script.dll`. */
export async function identifyHimorogi(scriptLibrary: Uint8Array): Promise<HimorogiRevision> {
  const digest = await sha256(scriptLibrary);
  const prefix = Array.from(digest.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
  const revision = REVISIONS[prefix];
  if (!revision) throw new Error(`Unknown Himorogi engine revision (Script.dll ${prefix}).`);
  return revision;
}
