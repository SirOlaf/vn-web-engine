import {BlobSource, HttpSource, SliceSource, XorSource} from './source.js';
import type {ByteSource} from './source.js';
/** Structured-clone-safe description shared by audio/video workers. */
export type WorkerSource =
  /** The whole blob, unless a range is given. */
  | {kind: 'blob'; blob: Blob; offset?: number; length?: number}
  | {kind: 'http'; url: string; size: number; offset: number; length: number}
  | {kind: 'xor'; source: WorkerSource; key: Uint8Array};
export function openWorkerSource(source: WorkerSource): ByteSource {
  if (source.kind === 'xor') return new XorSource(openWorkerSource(source.source), source.key);
  if (source.kind === 'http')
    return new SliceSource(new HttpSource(source.url, source.size), source.offset, source.length);
  const {blob, offset = 0, length = blob.size - offset} = source;
  return new SliceSource(new BlobSource(blob), offset, length);
}
/** Bytes copied into a blob at a time, so a long movie neither blocks the page nor fills it. */
const COPY_CHUNK = 8 * 1024 * 1024;
/** A worker description of `source`: its backing blob or HTTP range when it has one, with the key
 * of its bytes, else its bytes copied into a blob. */
export async function workerSourceOf(source: ByteSource): Promise<WorkerSource> {
  // A slice of a device file is no file, for which reads fetch more than they are asked for.
  let offset = 0,
    whole = source;
  for (; whole instanceof SliceSource; whole = whole.source) offset += whole.offset;
  if (whole instanceof BlobSource)
    return {kind: 'blob', blob: whole.blob, offset, length: source.size};
  if (source instanceof HttpSource)
    return {kind: 'http', url: source.url, size: source.size, offset: 0, length: source.size};
  if (source instanceof XorSource)
    return {kind: 'xor', source: await workerSourceOf(source.source), key: source.key};
  const parts: Blob[] = [];
  for (let at = 0; at < source.size; at += COPY_CHUNK) {
    const bytes = await source.read(at, Math.min(COPY_CHUNK, source.size - at));
    parts.push(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  }
  return {kind: 'blob', blob: new Blob(parts)};
}
