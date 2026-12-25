import {sha256} from '../../core/sha256.js';
import type {SaveLayout} from './save-data.js';
import {AUTOMNE} from './volumes/automne.js';
import {ETE} from './volumes/ete.js';
import {PRINTEMPS} from './volumes/printemps.js';

/** The credits: pages shown in turn over backgrounds that change every few pages. */
export interface HimorogiCredits {
  /** Bitmaps in `system.iga`, without their extension. */
  readonly backgrounds: readonly string[];
  readonly pages: number;
  /** Follows the number in the names of the pages. */
  readonly pageSuffix: string;
  readonly pagesPerBackground: number;
  /** Track in `bgm.iga`, without its extension. */
  readonly music: string;
  /** Milliseconds: a background appears, a page fades in or out, stays, a background goes. */
  readonly appear: number;
  readonly fade: number;
  readonly hold: number;
  readonly change: number;
  readonly lastHold: number;
  /** Everything fades to white, which may stay before the script continues. */
  readonly end: number;
  readonly white?: number;
  /** The music fades out for so long once the last page is there. */
  readonly musicFade?: number;
  /** The clear flag opcode 3A named last allows skipping them, instead of flag 1. */
  readonly skippedByEnding?: true;
}

/** Clear flags that open something: every one of them, or any. */
export type HimorogiUnlock = {readonly all: readonly number[]} | {readonly any: readonly number[]};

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
  readonly comics: GalleryButtons & {
    /** Upper edges of the names. */
    readonly tops: readonly number[];
    /** Rows of lit names in the picture of the page. */
    readonly perColumn: number;
    /** The name of the comic that is shown stays lit. */
    readonly marksOpen: boolean;
  };
}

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
  /** A page of vertical text that fast-forwarding passed is shown again where it stops. */
  readonly resumesPages: boolean;
  /** Opcode 22 has no flag for music that plays once. */
  readonly loopsAllMusic: boolean;
  /** Characters that may follow a full line, besides those of every volume. */
  readonly extraHanging: string;
  /** A question precedes a quick load. Otherwise a bubble like that of a quick save does. */
  readonly asksQuickLoad: boolean;
  /**
   * The clear flags that finish the volume, which changes the logos and the title. Opcode 57
   * tests them. Without them, clear flag 1 has this meaning.
   */
  readonly completion?: HimorogiUnlock;
  /**
   * The script of the title's sixth item, and what has to be cleared for it to appear. Without
   * `unlock`, that is a finished volume.
   */
  readonly epilogue?: {readonly script: string; readonly unlock?: HimorogiUnlock};
  /** Voice file prefixes in the order of the configuration's character volumes. */
  readonly voices: readonly string[];
  /** Upper bounds of variable 100 for each picture of the lily gauge (0x1006DFA0). */
  readonly gauge: readonly number[];
  /** Movies by the operand of opcode B2 plus one (0x1000F510). */
  readonly movies: Readonly<Record<number, string>>;
  /** Gallery pictures: up to ten variants of each (0x1006E160). */
  readonly pictures: readonly (readonly string[])[];
  /** Version 3 of opcode B3 plays the other credits, where a volume has them. */
  readonly credits: {
    readonly main: HimorogiCredits;
    readonly other?: HimorogiCredits;
  };
  /** Pictures shown before the title, at first and once the volume is finished. */
  readonly startup: {
    readonly first: readonly string[];
    readonly cleared: readonly string[];
    /** Crossfade from the first ones to the title. */
    readonly crossfade: number;
  };
  readonly titleMusic: {readonly first: string; readonly cleared: string};
  /** Tracks of the music room, in the order of its page. */
  readonly tracks: readonly string[];
  /** A voice line of every character in the configuration (0x1006E128); clear flag 1 changes them. */
  readonly samples: {readonly first: readonly string[]; readonly cleared?: readonly string[]};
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
  /** Comments of the cast in the extras (0x1006DCF8), which open with every picture seen. */
  readonly comments: readonly string[];
  /** What the comics say, by comic and panel. */
  readonly comicVoices?: readonly (readonly (readonly ComicVoice[])[])[];
  /** What has to be cleared for the extras and their pages. */
  readonly unlocks: {
    readonly extras: HimorogiUnlock;
    readonly graphics?: HimorogiUnlock;
    readonly music: HimorogiUnlock;
    readonly comics: HimorogiUnlock;
    readonly endings?: HimorogiUnlock;
  };
  readonly layout: HimorogiLayout;
}

const REVISIONS: Readonly<Record<string, HimorogiRevision>> = {
  '92a12ed2a15fbd7d': PRINTEMPS,
  c3d92deec620c091: ETE,
  '905cf989b46faba0': AUTOMNE,
};

export const HIMOROGI_REVISIONS: readonly HimorogiRevision[] = Object.values(REVISIONS);

/** Volumes whose engine revision is documented but not implemented. */
const KNOWN: Readonly<Record<string, string>> = {
  db233fb6c9f4edc3: 'FLOWERS -Le volume sur hiver-',
};

/** Selects the revision by the SHA-256 of `plugin/Script.dll`. */
export async function identifyHimorogi(scriptLibrary: Uint8Array): Promise<HimorogiRevision> {
  const digest = await sha256(scriptLibrary);
  const prefix = Array.from(digest.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
  const revision = REVISIONS[prefix];
  if (revision) return revision;
  const known = KNOWN[prefix];
  throw new Error(
    known
      ? `${known} is not supported yet.`
      : `Unknown Himorogi engine revision (Script.dll ${prefix}).`,
  );
}
