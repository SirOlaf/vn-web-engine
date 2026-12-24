import {BinaryReader} from '../../core/binary.js';
import {readsFreshBytes, SliceSource, type ByteSource} from '../../core/source.js';
import {decodeCp932} from '../../text/cp932.js';

export interface IgaEntry {
  readonly name: string;
  /** Absolute offset in the archive. */
  readonly offset: number;
  readonly size: number;
}

const HEADER = 16;

/** Reads a variable-length integer of an archive index: 7 bits a byte, high bits first. */
function readInteger(reader: BinaryReader): number {
  let value = 0;
  for (;;) {
    const byte = reader.u8();
    // Multiplication keeps values above 31 bits exact.
    value = value * 128 + byte;
    if (byte & 1) return Math.floor(value / 2);
    if (value > Number.MAX_SAFE_INTEGER / 256) throw new Error('Invalid IGA index');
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

  read(entry: IgaEntry): Promise<Uint8Array> {
    return this.open(entry).read(0, entry.size);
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
    const read = await this.source.read(offset, length, signal);
    const bytes = readsFreshBytes(this.source) ? read : new Uint8Array(read);
    decodeIga(bytes, offset, this.complemented);
    return bytes;
  }
}

/**
 * Removes the key from `bytes`, which start at `offset` of their entry, in place. The key
 * repeats every 256 bytes, so whole words are decoded at once. A fresh array starts at the
 * beginning of its buffer, where words are aligned.
 */
function decodeIga(bytes: Uint8Array, offset: number, complemented: boolean): void {
  const flip = complemented ? 0xff : 0;
  const key = Uint8Array.from({length: 256}, (_, i) => ((offset + i + 2) & 0xff) ^ flip);
  const keyWords = new Uint32Array(key.buffer);
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >>> 2);
  for (let i = 0; i < words.length; i++) words[i]! ^= keyWords[i & 63]!;
  for (let i = words.length * 4; i < bytes.length; i++) bytes[i]! ^= key[i & 0xff]!;
}

function parseIndex(bytes: Uint8Array, size: number): IgaEntry[] {
  const reader = new BinaryReader(bytes);
  reader.position = HEADER;
  const next = (): number => readInteger(reader);
  const tableLength = next();
  const tableEnd = reader.position + tableLength;
  const table: {name: number; offset: number; size: number}[] = [];
  while (reader.position < tableEnd) table.push({name: next(), offset: next(), size: next()});
  const nameLength = next();
  const namesEnd = reader.position + nameLength;
  const names: number[] = [];
  while (reader.position < namesEnd) names.push(next());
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
