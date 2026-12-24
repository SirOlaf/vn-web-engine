import type {SaveFilesAdapter} from '../../player/save-files.js';
import {
  listHimorogiSaves,
  readHimorogiSave,
  writeHimorogiSave,
  type HimorogiActiveGame,
} from '../../player/himorogi-library.js';

/** The configuration and the saves of the Himorogi title open in the player. */
export function himorogiSaveFiles(game: HimorogiActiveGame | null): SaveFilesAdapter {
  return {
    accept: '.dat',
    unavailable: game ? null : 'Open the game folder in the player to manage its saves.',
    emptyLabel: 'No browser saves yet',
    async list() {
      return (await listHimorogiSaves(game!)).map((name) => ({id: name, label: name}));
    },
    async read(id) {
      return {name: id, bytes: await readHimorogiSave(game!, id)};
    },
    async import(name, bytes) {
      await writeHimorogiSave(game!, name, bytes);
      return {id: name.toUpperCase(), message: `${name} imported.`};
    },
  };
}
