import {writable} from 'svelte/store';
import type {SaveLayout} from '../../src/engines/himorogi/save-data.js';
import {HIMOROGI_REVISIONS, type HimorogiRevision} from '../../src/engines/himorogi/revision.js';

export interface HimorogiActiveGame {
  readonly title: string;
  readonly namespace: readonly string[];
  readonly save: SaveLayout;
}

export function himorogiGame(revision: HimorogiRevision): HimorogiActiveGame {
  return {title: revision.title, namespace: ['himorogi', revision.id], save: revision.save};
}

/** Every supported volume keeps its own save folder. */
export const HIMOROGI_GAMES: readonly HimorogiActiveGame[] = HIMOROGI_REVISIONS.map(himorogiGame);

/** The installation opened in the player, for the save file controls. */
export const activeHimorogiGame = writable<HimorogiActiveGame | null>(null);
