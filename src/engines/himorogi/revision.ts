import {sha256} from '../../core/sha256.js';

/** The credits: pages shown in turn over backgrounds that change every few pages. */
export interface HimorogiCredits {
  readonly pages: number;
  readonly pagesPerBackground: number;
  readonly backgrounds: number;
  /** Track in `bgm.iga`, without its extension. */
  readonly music: string;
}

/**
 * An engine revision: one build of `plugin/Script.dll`, which holds the script machine and
 * every screen of a volume. The other plugins are identical in all known volumes.
 */
export interface HimorogiRevision {
  readonly id: string;
  readonly title: string;
  /** Voice file prefixes in the order of the configuration's character volumes. */
  readonly voices: readonly string[];
  /** Upper bounds of variable 100 for each picture of the lily gauge (0x1006DFA0). */
  readonly gauge: readonly number[];
  /** Movies by the operand of opcode B2 plus one (0x1000F510). */
  readonly movies: Readonly<Record<number, string>>;
  /** Gallery pictures: up to ten variants of each (0x1006E160). */
  readonly pictures: readonly (readonly string[])[];
  readonly credits: HimorogiCredits;
  /** Pictures shown before the title, at first and once a route is cleared. */
  readonly startup: {readonly first: readonly string[]; readonly cleared: readonly string[]};
  readonly titleMusic: {readonly first: string; readonly cleared: string};
  /** Tracks of the music room, in the order of its page. */
  readonly tracks: readonly string[];
  /** A voice line of every character in the configuration (0x1006E128). */
  readonly samples: readonly string[];
  /**
   * A character whose name the configuration only shows once a flag is set, and its voice line
   * from then on.
   */
  readonly hidden: {readonly character: number; readonly flag: number; readonly sample: string};
  /** Clear flags of the endings; the last one belongs to the final route. */
  readonly endings: readonly number[];
  /** Comments of the cast in the extras (0x1006DCF8). */
  readonly comments: readonly string[];
}

const PRINTEMPS_PICTURES: readonly (readonly string[])[] = [
  ['ev001a.bmp', 'ev001b.bmp'],
  ['ev002.bmp'],
  ['ev003.bmp'],
  ['ev004.bmp'],
  ['ev005.bmp'],
  ['ev006.bmp'],
  ['ev007.bmp'],
  ['ev008a.bmp', 'ev008b.bmp'],
  ['ev009.bmp'],
  ['ev010a.bmp', 'ev010b.bmp'],
  ['ev011.bmp'],
  ['ev012.bmp'],
  ['ev013.bmp'],
  ['ev014.bmp'],
  ['ev015.bmp'],
  ['ev016.bmp'],
  ['ev017a.bmp', 'ev017b.bmp'],
  ['ev018a.bmp', 'ev018b.bmp'],
  ['ev019a.bmp', 'ev019b.bmp'],
  ['ev020.bmp'],
  ['ev021.bmp'],
  ['ev022a.bmp', 'ev022b.bmp'],
  ['ev023.bmp'],
  ['ev024a.bmp', 'ev024b.bmp'],
  ['ev025.bmp'],
  ['ev026a.bmp', 'ev026b.bmp'],
  [
    'ev027a.bmp',
    'ev027b.bmp',
    'ev027c.bmp',
    'ev027d.bmp',
    'ev027e.bmp',
    'ev027f.bmp',
    'ev027g.bmp',
  ],
  ['ev028a.bmp', 'ev028b.bmp'],
  ['ev029.bmp'],
  ['ev030.bmp'],
  ['cut001a.bmp'],
  ['cut002a.bmp'],
  ['cut003a.bmp'],
  ['cut004a.bmp'],
  ['cut005a.bmp'],
  ['cut012a.bmp'],
  ['cut006a.bmp'],
  ['cut009a.bmp'],
  ['cut014a.bmp'],
  ['cut010a.bmp'],
  ['cut013a.bmp'],
  ['cut008a.bmp'],
  ['cut011_.bmp'],
  ['cut015_.bmp'],
  ['cut016_.bmp'],
];

const REVISIONS: Readonly<Record<string, HimorogiRevision>> = {
  '92a12ed2a15fbd7d': {
    id: 'printemps',
    title: 'FLOWERS -Le volume sur printemps-',
    voices: ['suo', 'may', 'rik', 'ich', 'rin', 'ner', 'yuz', 'dar'],
    gauge: [32, 64, 96, 112, 143, 159, 191, 223, 255],
    pictures: PRINTEMPS_PICTURES,
    movies: {1: 'video/op.mpg', 2: 'video/uro_op2.mpg'},
    credits: {pages: 16, pagesPerBackground: 5, backgrounds: 3, music: 'eds'},
    startup: {
      first: ['logo1.bmp', 'logo2.bmp', 'caution01.bmp'],
      cleared: ['logo3.bmp', 'logo4.bmp', 'caution03.bmp', 'caution04.bmp'],
    },
    titleMusic: {first: 'bgm14', cleared: 'bgm15'},
    tracks: [
      'bgm01',
      'bgm01a',
      'bgm02',
      'bgm02a',
      'bgm03',
      'bgm04',
      'bgm05',
      'bgm06',
      'bgm07',
      'bgm08',
      'bgm09',
      'bgm10',
      'bgm11',
      'bgm12',
      'bgm13',
      'bgm14',
      'bgm15',
      'ops',
      'eds',
    ],
    samples: [
      'suo2815',
      'may1087',
      'rik1157',
      'ich0603',
      'rin0400',
      'ner0290',
      'yuz0319',
      'dal0252',
      'eri0420',
      'etc0001',
    ],
    hidden: {character: 8, flag: 0, sample: 'eri0419'},
    endings: [1, 2, 3, 4, 5, 6, 7],
    comments: [
      'c01nk99',
      'c02or99',
      'c03ay99',
      'c04nj99',
      'c05ny99',
      'c06mk99',
      'c07sa99',
      'c08tm99',
    ],
  },
};

export const HIMOROGI_REVISIONS: readonly HimorogiRevision[] = Object.values(REVISIONS);

/** Volumes whose engine revision is documented but not implemented. */
const KNOWN: Readonly<Record<string, string>> = {
  c3d92deec620c091: 'FLOWERS -Le volume sur été-',
  '905cf989b46faba0': 'FLOWERS -Le volume sur automne-',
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
