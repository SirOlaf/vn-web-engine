import {SliceSource, type ByteSource} from '../../core/source.js';
import {decodeCp932} from '../../text/cp932.js';

export interface IgaEntry {
  readonly name: string;
  /** Absolute offset in the archive. */
  readonly offset: number;
  readonly size: number;
}

const HEADER = 16;

/** Reads the variable-length integers of an archive index: 7 bits a byte, high bits first. */
class IndexReader {
  constructor(
    private readonly bytes: Uint8Array,
    public position: number,
  ) {}
  next(): number {
    let value = 0;
    for (;;) {
      const byte = this.bytes[this.position++];
      if (byte === undefined) throw new RangeError('Truncated IGA index');
      // Multiplication keeps values above 31 bits exact.
      value = value * 128 + byte;
      if (byte & 1) return Math.floor(value / 2);
      if (value > Number.MAX_SAFE_INTEGER / 256) throw new Error('Invalid IGA index');
    }
  }
}

/** Entry names are matched without regard to ASCII case, as on Windows. */
export function igaNameKey(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/** An `IGA0` archive. See docs/himorogi-engine.md for the layout. */
export class IgaArchive {
  private readonly byName = new Map<string, IgaEntry>();

  private constructor(
    private readonly source: ByteSource,
    readonly entries: readonly IgaEntry[],
    /** Script archives complement every byte in addition to the position key. */
    private readonly complemented: boolean,
  ) {
    for (const entry of entries) this.byName.set(igaNameKey(entry.name), entry);
  }

  static async open(source: ByteSource, complemented = false): Promise<IgaArchive> {
    // The index of the largest known archive takes 100 KiB; read more only when needed.
    let length = Math.min(source.size, 256 * 1024);
    for (;;) {
      const bytes = await source.read(0, length);
      if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'IGA0')
        throw new Error('Not an IGA archive');
      try {
        return new IgaArchive(source, parseIndex(bytes, source.size), complemented);
      } catch (error) {
        if (!(error instanceof RangeError) || length === source.size) throw error;
        length = Math.min(source.size, length * 4);
      }
    }
  }

  find(name: string): IgaEntry | null {
    return this.byName.get(igaNameKey(name)) ?? null;
  }

  async read(entry: IgaEntry, signal?: AbortSignal): Promise<Uint8Array> {
    const bytes = new Uint8Array(await this.source.read(entry.offset, entry.size, signal));
    decodeIga(bytes, 0, this.complemented);
    return bytes;
  }

  /** Random access to one decoded entry. */
  open(entry: IgaEntry): ByteSource {
    return new IgaEntrySource(
      new SliceSource(this.source, entry.offset, entry.size),
      this.complemented,
    );
  }
}

class IgaEntrySource implements ByteSource {
  readonly size: number;
  constructor(
    private readonly source: ByteSource,
    private readonly complemented: boolean,
  ) {
    this.size = source.size;
  }
  async read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    const bytes = new Uint8Array(await this.source.read(offset, length, signal));
    decodeIga(bytes, offset, this.complemented);
    return bytes;
  }
}

/** Removes the key from `bytes`, which start at `offset` of their entry, in place. */
function decodeIga(bytes: Uint8Array, offset: number, complemented: boolean): void {
  const flip = complemented ? 0xff : 0;
  for (let i = 0; i < bytes.length; i++) bytes[i]! ^= ((offset + i + 2) & 0xff) ^ flip;
}

function parseIndex(bytes: Uint8Array, size: number): IgaEntry[] {
  const reader = new IndexReader(bytes, HEADER);
  const tableLength = reader.next();
  const tableEnd = reader.position + tableLength;
  const table: {name: number; offset: number; size: number}[] = [];
  while (reader.position < tableEnd)
    table.push({name: reader.next(), offset: reader.next(), size: reader.next()});
  const nameLength = reader.next();
  const namesEnd = reader.position + nameLength;
  const names: number[] = [];
  while (reader.position < namesEnd) names.push(reader.next());
  return table.map((entry, i) => {
    const end = table[i + 1]?.name ?? names.length;
    const offset = namesEnd + entry.offset;
    if (entry.name > end || offset + entry.size > size) throw new Error('Invalid IGA entry');
    return {
      name: decodeCp932(Uint8Array.from(names.slice(entry.name, end))),
      offset,
      size: entry.size,
    };
  });
}
