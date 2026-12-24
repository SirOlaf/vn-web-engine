import {hasSignedFile, type InstallationRecognizer} from '../../platform/installation-detection.js';

/** Himorogi installations keep their resources in `.iga` archives. */
export const isHimorogiInstallation: InstallationRecognizer = (files) =>
  hasSignedFile(files, /\.iga$/i, ['IGA0']);
