import {writable} from 'svelte/store';
import type {RScriptApini} from '../../src/engines/rscript/apini.js';
import {IndexedDbStore} from '../../src/platform/store.js';

/** Native paths fold ASCII letters only; Japanese file names keep their spelling. */
export function rscriptPathKey(path: string): string {
  return path.replace(/[a-z]/g, (c) => c.toUpperCase());
}

/** Saves are kept per title, keyed by the executable's save file prefix. */
export function rscriptSaveNamespace(apini: RScriptApini): string[] {
  return ['rscript', apini.savePrefix || apini.title];
}

export interface RScriptActiveGame {
  title: string;
  savePrefix: string;
  namespace: readonly string[];
}
/** The installation opened in the player, for the save file controls. */
export const activeRScriptGame = writable<RScriptActiveGame | null>(null);

/**
 * Whether `name` is a save file of the game: the system save, a numbered slot or a slot's
 * thumbnail (`FRsave.dat`, `FRsave01.dat`, `FRsave01.wcg`).
 */
export function isRScriptSaveName(game: RScriptActiveGame, name: string): boolean {
  const prefix = game.savePrefix.toUpperCase();
  const upper = name.toUpperCase();
  return upper.startsWith(prefix) && /^(\.DAT|\d{2}\.(DAT|WCG))$/.test(upper.slice(prefix.length));
}

const LIBRARY = ['library', 'rscript'];

function validGame(value: unknown): value is RScriptActiveGame {
  if (typeof value !== 'object' || value === null) return false;
  const game = value as Partial<RScriptActiveGame>;
  return (
    typeof game.title === 'string' &&
    typeof game.savePrefix === 'string' &&
    Array.isArray(game.namespace) &&
    game.namespace.length > 0 &&
    game.namespace.every((part) => typeof part === 'string' && part.length > 0)
  );
}

/** The RScript titles loaded in this browser. */
export async function knownRScriptGames(): Promise<RScriptActiveGame[]> {
  const store = await IndexedDbStore.open(LIBRARY);
  try {
    const games: RScriptActiveGame[] = [];
    for (const bytes of (await store.snapshot()).values()) {
      const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
      if (validGame(value)) games.push(value);
    }
    return games.sort((left, right) => left.title.localeCompare(right.title));
  } finally {
    store.close();
  }
}

export async function rememberRScriptGame(game: RScriptActiveGame): Promise<void> {
  const store = await IndexedDbStore.open(LIBRARY);
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(game));
    await store.update((records) => void records.set(game.namespace.join('\0'), bytes));
  } finally {
    store.close();
  }
}
