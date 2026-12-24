import {writable} from 'svelte/store';
import {CONFIG_SIZE} from '../../src/engines/himorogi/config.js';
import type {HimorogiRevision} from '../../src/engines/himorogi/revision.js';
import {IndexedDbStore} from '../../src/platform/store.js';

export interface HimorogiActiveGame {
  readonly title: string;
  readonly namespace: readonly string[];
}

/** The configuration also holds read messages, seen pictures and cleared routes. */
export const HIMOROGI_CONFIG = 'CONFIG.DAT';

export function himorogiGame(revision: Pick<HimorogiRevision, 'id' | 'title'>): HimorogiActiveGame {
  return {title: revision.title, namespace: ['himorogi', revision.id]};
}

/** Every supported volume keeps its own save folder. */
export const HIMOROGI_GAMES: readonly HimorogiActiveGame[] = [
  himorogiGame({id: 'printemps', title: 'FLOWERS -Le volume sur printemps-'}),
];

/** The installation opened in the player, for the save file controls. */
export const activeHimorogiGame = writable<HimorogiActiveGame | null>(null);

async function withSaves<T>(
  game: HimorogiActiveGame,
  work: (store: IndexedDbStore) => Promise<T>,
): Promise<T> {
  const store = await IndexedDbStore.open(game.namespace);
  try {
    return await work(store);
  } finally {
    store.close();
  }
}
export function listHimorogiSaves(game: HimorogiActiveGame): Promise<string[]> {
  return withSaves(game, async (store) => [...(await store.snapshot()).keys()].sort());
}
export function readHimorogiSave(game: HimorogiActiveGame, name: string): Promise<Uint8Array> {
  return withSaves(game, async (store) => {
    const bytes = (await store.snapshot()).get(name.toUpperCase());
    if (!bytes) throw new Error('This file has not been saved yet.');
    return bytes;
  });
}
export function writeHimorogiSave(
  game: HimorogiActiveGame,
  name: string,
  bytes: Uint8Array,
): Promise<void> {
  if (name.toUpperCase() !== HIMOROGI_CONFIG || bytes.length !== CONFIG_SIZE)
    throw new Error('Choose the config.dat file of the game’s save folder.');
  return withSaves(game, (store) =>
    store.update((records) => void records.set(HIMOROGI_CONFIG, bytes.slice())),
  );
}
