import type {ByteSource} from '../../core/source.js';
import {IgaArchive, igaNameKey} from '../../formats/himorogi/iga.js';

/** An installation path as lookups take it: relative, lower case, forward slashes. */
export function himorogiPathKey(path: string): string {
  return igaNameKey(
    path
      .split(/[\\/]+/)
      .filter((segment) => segment && segment !== '.')
      .join('/'),
  );
}

/** Finds an installation file by its `himorogiPathKey`. */
export type HimorogiFileLookup = (path: string) => ByteSource | undefined;

/** Resources by native path: `bgm/bgm01.ogg` is `bgm01.ogg` in `bgm.iga`. */
export class HimorogiFiles {
  private readonly archives = new Map<string, Promise<IgaArchive | null>>();
  constructor(private readonly lookup: HimorogiFileLookup) {}

  async open(path: string): Promise<ByteSource | null> {
    const key = igaNameKey(path);
    const loose = this.lookup(key);
    if (loose) return loose;
    const slash = key.indexOf('/');
    if (slash < 0) return null;
    const archive = await this.archive(key.slice(0, slash));
    const entry = archive?.find(key.slice(slash + 1));
    return archive && entry ? archive.open(entry) : null;
  }

  async read(path: string): Promise<Uint8Array | null> {
    const source = await this.open(path);
    return source ? source.read(0, source.size) : null;
  }

  private archive(name: string): Promise<IgaArchive | null> {
    let archive = this.archives.get(name);
    if (!archive) {
      const source = this.lookup(`${name}.iga`);
      archive = source ? IgaArchive.open(source, name === 'script') : Promise.resolve(null);
      archive.catch(() => this.archives.delete(name));
      this.archives.set(name, archive);
    }
    return archive;
  }
}
