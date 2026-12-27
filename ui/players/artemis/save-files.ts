import {flatSaveFiles, type SaveFilesAdapter} from '../../player/save-files.js';
import type {ArtemisActiveGame} from '../../player/artemis-library.js';

/** The save files of the Artemis game open in the player. */
export function artemisSaveFiles(game: ArtemisActiveGame | null): SaveFilesAdapter {
  return flatSaveFiles(game && game.namespace, {
    accept: '.dat',
    /** Save files keep the name the game wrote them under in its save directory. */
    check(name) {
      if (!/^[^/\\]+$/.test(name)) throw new Error('Choose a save file from the game save folder.');
    },
  });
}
