import {writable} from 'svelte/store';
import {CONFIG_FILE, CONFIG_SIZE} from '../../src/engines/himorogi/config.js';
import {isSave} from '../../src/engines/himorogi/save-data.js';
import {HIMOROGI_REVISIONS, type HimorogiRevision} from '../../src/engines/himorogi/revision.js';
import {IndexedDbStore} from '../../src/platform/store.js';

export interface HimorogiActiveGame {
  readonly title: string;
  readonly namespace: readonly string[];
}

export function himorogiGame(revision: HimorogiRevision): HimorogiActiveGame {
  return {title: revision.title, namespace: ['himorogi', revision.id]};
}

/** Every supported volume keeps its own save folder. */
export const HIMOROGI_GAMES: readonly HimorogiActiveGame[] = HIMOROGI_REVISIONS.map(himorogiGame);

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
  const file = name.toUpperCase();
  const known =
    file === CONFIG_FILE
      ? bytes.length === CONFIG_SIZE
      : /^SAVEDATA\d\d\.DAT$/.test(file) && isSave(bytes);
  if (!known) throw new Error('Choose config.dat or a savedata file of this game’s save folder.');
  return withSaves(game, (store) =>
    store.update((records) => void records.set(file, bytes.slice())),
  );
}
