import {CONFIG_FILE, CONFIG_SIZE} from '../../../src/engines/himorogi/config.js';
import {isSave, isSaveFileName} from '../../../src/engines/himorogi/save-data.js';
import {flatSaveFiles, type SaveFilesAdapter} from '../../player/save-files.js';
import type {HimorogiActiveGame} from '../../player/himorogi-library.js';

/** The configuration and the saves of the Himorogi title open in the player. */
export function himorogiSaveFiles(game: HimorogiActiveGame | null): SaveFilesAdapter {
  return flatSaveFiles(game && game.namespace, {
    accept: '.dat',
    key: (name) => name.toUpperCase(),
    check(name, bytes) {
      const file = name.toUpperCase();
      const known =
        file === CONFIG_FILE
          ? bytes.length === CONFIG_SIZE
          : isSaveFileName(file) && isSave(bytes, game!.save);
      if (!known)
        throw new Error('Choose config.dat or a savedata file of this game’s save folder.');
    },
  });
}
