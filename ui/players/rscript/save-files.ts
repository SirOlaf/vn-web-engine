import {flatSaveFiles, type SaveFilesAdapter} from '../../player/save-files.js';
import {isRScriptSaveName, type RScriptActiveGame} from '../../player/rscript-library.js';

/** The system save, slots and slot thumbnails of the RScript title open in the player. */
export function rscriptSaveFiles(game: RScriptActiveGame | null): SaveFilesAdapter {
  return flatSaveFiles(game && game.namespace, {
    accept: '.dat,.wcg',
    key: (name) => name.toUpperCase(),
    check(name) {
      const {savePrefix} = game!;
      if (!isRScriptSaveName(game!, name))
        throw new Error(
          `Choose ${savePrefix}.dat, a numbered save such as ${savePrefix}01.dat or its ${savePrefix}01.wcg thumbnail.`,
        );
    },
  });
}
