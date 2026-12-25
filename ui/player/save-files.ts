import {claimGame} from '../../src/platform/game-lock.js';
import {IndexedDbStore} from '../../src/platform/store.js';

export interface SaveFileEntry {
  readonly id: string;
  readonly label: string;
}

/**
 * The save files of one game as the save file controls manage them. Each player supplies
 * one for the game that is open or chosen.
 */
export interface SaveFilesAdapter {
  /** File types the import picker offers. */
  readonly accept: string;
  /** Why no files can be managed yet, or null when they can. */
  readonly unavailable: string | null;
  /** Whether the list can be empty; fixed file sets always list every file. */
  readonly emptyLabel: string | null;
  list(): Promise<readonly SaveFileEntry[]>;
  read(id: string): Promise<{name: string; bytes: Uint8Array}>;
  /** Stores an imported file; `selected` is the entry chosen in the list. */
  import(
    name: string,
    bytes: Uint8Array,
    selected: string | null,
  ): Promise<{id: string | null; message: string}>;
}

export interface FlatSaveFiles {
  /** File types the import picker offers. */
  readonly accept: string;
  /** The name a file is stored under. */
  key?(name: string): string;
  /** Throws when a file is not one of the game's. */
  check(name: string, bytes: Uint8Array): void;
}

/** The save files of the title open in the player, which are the records of one store. */
export function flatSaveFiles(
  namespace: readonly string[] | null,
  {accept, key = (name) => name, check}: FlatSaveFiles,
): SaveFilesAdapter {
  const withStore = async <T>(work: (store: IndexedDbStore) => Promise<T>): Promise<T> => {
    const store = await IndexedDbStore.open(namespace!);
    try {
      return await work(store);
    } finally {
      store.close();
    }
  };
  return {
    accept,
    unavailable: namespace ? null : 'Open the game folder in the player to manage its saves.',
    emptyLabel: 'No browser saves yet',
    async list() {
      const names = await withStore((store) => store.keys());
      return names.sort().map((name) => ({id: name, label: name}));
    },
    async read(id) {
      const bytes = await withStore((store) => store.get(key(id)));
      if (!bytes) throw new Error('This file has not been saved yet.');
      return {name: id, bytes};
    },
    async import(name, bytes) {
      check(name, bytes);
      const release = await claimGame(namespace!);
      // The game would write over the file with what it holds.
      if (!release) throw new Error('This game is running in another tab. Close it there first.');
      try {
        await withStore((store) => store.put(key(name), bytes));
      } finally {
        release();
      }
      return {id: key(name), message: `${name} imported.`};
    },
  };
}
