import {hasSignedFile, type InstallationRecognizer} from '../../platform/installation-detection.js';

/** Himorogi installations keep their resources in `.iga` archives. */
export const isHimorogiInstallation: InstallationRecognizer = (files) =>
  hasSignedFile(files, /\.iga$/i, ['IGA0']);

/** Files added one by one come without their folder; the engine library belongs in `plugin`. */
export function himorogiSelectedPath(path: string, directory: boolean): string {
  return !directory && /^\/?script\.dll$/i.test(path) ? `/plugin/${path.replace(/^\//, '')}` : path;
}
