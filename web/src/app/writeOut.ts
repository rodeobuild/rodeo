// Writing drawings out. A large file opens with its big parts nothing reads left in it (packages/vwx/src/held.ts),
// so its drawing can only be written a slice at a time (EditSession.doc.write), the parts read back
// from the file as it goes; any drawing saved to a file is written that way, compressed in the
// inflate workers, so a big one doesn't stop the page while it saves.
//
// A drawing's held parts are read from the file it was opened from. Saved over that file, they are
// read from the new one, where the save put them; a part the save didn't write (an object deleted
// and still in the undo history) is read into memory first, before the file it was in is replaced.

import { blobSource, type ByteSource, type EditSession, FileStream, heldTables, type StreamOptions, type VwxSink, type Written } from "@rodeo.build/vwx";
import { deflateChunks } from "@rodeo.build/vwx/container";
import { deflater, inflater } from "./inflate.ts";
import { sourcesOf } from "./drawingSources.ts";

/** files this big open with their big unread parts left in them */
export const HOLD_FROM = 256 << 20;

let activeLayerOf: (session: EditSession) => string | null = () => null;

/** How to find the layer the person is on in a drawing, which a file for Vectorworks opens on (null: as the drawing itself says). */
export function tellActiveLayer(of: (session: EditSession) => string | null): void {
  activeLayerOf = of;
}

/** The drawing as .vwx bytes for Vectorworks (toVectorworksBytes), opening on the layer the person is on; `year` when they are then made a file of another. */
export const vectorworksBytes = (session: EditSession, year?: number): Uint8Array => session.doc.toVectorworksBytes(activeLayerOf(session), year);

/** Only mark a completed snapshot saved if no local edit (including undo/redo) happened while writing it. */
export async function saveSnapshot<T>(session: EditSession, write: () => Promise<T>, saved: () => void): Promise<T> {
  let changed = false;
  const off = session.onStep(() => (changed = true));
  try {
    const result = await write();
    if (!changed) saved();
    return result;
  } finally {
    off();
  }
}

/** How to open `data` (StreamOptions): a large file's big unread parts are left in it, and read from it again should it change on disk. */
export function holdOptions(data: Uint8Array | Blob, handle: FileSystemFileHandle | null): Pick<StreamOptions, "hold" | "refresh"> {
  return holdFrom(data, handle ? () => fileAgain(handle) : null);
}

/** holdOptions with the way to read the file again given (a slice of a .rodeo file reads its model again from the file's index). */
export function holdFrom(data: Uint8Array | Blob, refresh: (() => Promise<ByteSource | null>) | null): Pick<StreamOptions, "hold" | "refresh"> {
  if (data instanceof Uint8Array || data.size < HOLD_FROM) return {};
  return { hold: true, refresh: refresh ?? undefined };
}

/**
 * The File each slice made by cut was cut from, by the slice. A slice is a Blob, not a File, so sameFile
 * can't tell it is part of the file a save replaces; this can.
 */
const cutFrom = new WeakMap<Blob, File>();

/** `bytes` of `file` from `at` (a part of a .rodeo file, say), as a Blob that fileOf names `file` by. */
export function cut(file: File, at: number, size: number): Blob {
  const slice = file.slice(at, at + size);
  cutFrom.set(slice, file);
  return slice;
}

/** The file `blob` is, or is a slice of (cut), when there is one. */
export function fileOf(blob: Blob): File | undefined {
  return blob instanceof File ? blob : cutFrom.get(blob);
}

/** Whether `blob` is, or is cut from, the file `replaced` (as it was when read): a save over it changes what `blob` reads. */
export function isReplaced(blob: Blob | undefined, replaced: File): boolean {
  return blob !== undefined && sameFile(fileOf(blob), replaced);
}

async function fileAgain(handle: FileSystemFileHandle): Promise<ByteSource | null> {
  try {
    return blobSource(await handle.getFile());
  } catch {
    return null;
  }
}

/** Whether `a` is the file `b` is, as it was when read: same name, size and time. */
export function sameFile(a: Blob | undefined, b: File): boolean {
  return a instanceof File && a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
}

export interface WriteToFile {
  /** the drawing goes on with this file (Save, Save As): its held parts are read from it from now on */
  readonly follow: boolean;
  readonly onProgress?: (fraction: number) => void;
  readonly signal?: AbortSignal;
  /** the records as Rodeo keeps them (a recovery copy), not in Vectorworks' own form as a file to open there has them */
  readonly asKept?: boolean;
}

/** Writes the drawing to `handle`'s file a slice at a time, replacing it only once all is written. */
export async function writeToFile(session: EditSession, handle: FileSystemFileHandle, options: WriteToFile): Promise<void> {
  const before = await handle.getFile().catch(() => null);
  const writable = await handle.createWritable();
  const sink: VwxSink = {
    write: (bytes) => writable.write(bytes as Uint8Array<ArrayBuffer>),
    patch: (at, bytes) => writable.write({ type: "write", position: at, data: bytes as Uint8Array<ArrayBuffer> }),
  };
  let written: Written;
  /** whether the file replaced is one held parts were read from */
  let replacing = false;
  try {
    written = await session.doc.write(sink, { ...deflater(), onProgress: options.onProgress, signal: options.signal, vectorworks: !options.asKept, activeLayer: activeLayerOf(session) });
    if (before) {
      for (const table of heldTables()) {
        for (const entry of table.entries) {
          const from = entry.from;
          if (!(from instanceof FileStream) || !isReplaced(from.file, before)) continue;
          replacing = true;
          if (!written.placed.has(entry)) await entry.load();
        }
      }
      // a kept file read from the file replaced (a .rodeo's, say) is read into memory first: the drawing goes on without it
      for (const source of sourcesOf(session)) {
        if (!isReplaced(source.blob, before)) continue;
        replacing = true;
        source.blob = new Blob([await source.blob.arrayBuffer()], { type: source.blob.type });
      }
    }
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => undefined);
    throw err;
  }
  if (!written.placed.size || !(options.follow || replacing)) return;
  const stream = new FileStream(blobSource(await handle.getFile()), written.chunks, inflater().inflate, () => fileAgain(handle));
  for (const [entry, at] of written.placed) entry.moveTo(stream, at);
}

/** The drawing written out, in parts, each a slice of the file as `keep` keeps it; the first stays as it is, as its header is patched once the size is known. */
async function writtenParts<T>(session: EditSession, vectorworks: boolean, keep: (slice: Uint8Array<ArrayBuffer>) => T, onProgress?: (fraction: number) => void): Promise<[Uint8Array<ArrayBuffer>, ...T[]]> {
  let first: Uint8Array<ArrayBuffer> | null = null;
  const rest: T[] = [];
  const { deflate: send, ahead } = deflater();
  // a worker is given a copy: should it stop, the run is compressed here and the drawing is written all the same
  const deflate = (raw: Uint8Array): Promise<Uint8Array> => send(raw.slice()).catch(() => deflateChunks(raw));
  await session.doc.write(
    {
      write: async (bytes) => {
        if (first) rest.push(keep(bytes as Uint8Array<ArrayBuffer>));
        else first = bytes as Uint8Array<ArrayBuffer>;
      },
      patch: async (at, bytes) => first!.set(bytes, at),
    },
    { deflate, ahead, onProgress, vectorworks, activeLayer: activeLayerOf(session) },
  );
  return [first!, ...rest];
}

/**
 * The drawing as a .vwx file to download or send, in Vectorworks' own form, without its bytes in one piece: the browser
 * takes each slice as it is written, so a drawing of several GB isn't in the page's memory whole, and then again as a file.
 */
export async function documentBlob(session: EditSession, onProgress?: (fraction: number) => void): Promise<Blob> {
  return new Blob(await writtenParts(session, true, (slice) => new Blob([slice]), onProgress), { type: "application/octet-stream" });
}

/** a drawing whose records come to less is written on the page at once: it takes a few milliseconds */
const AT_ONCE = 4 << 20;

/** Whether the drawing's records come to less than AT_ONCE. */
function isSmall(session: EditSession): boolean {
  let left = AT_ONCE;
  for (const d of session.records()) if ((left -= d.length) < 0) return false;
  return true;
}

/**
 * The drawing as .vwx bytes, as it is now: an edit made while it is written isn't in them. toBytes() for a small one; a
 * bigger one is written a slice at a time and compressed in the workers, so an autosave doesn't stop the page, and parts
 * still in its file are read back as it goes. The records are as Rodeo keeps them, unless `vectorworks` asks for a file
 * Vectorworks is to open.
 */
export async function documentBytes(session: EditSession, { vectorworks = false }: { readonly vectorworks?: boolean } = {}): Promise<Uint8Array> {
  const holds = session.doc.holdsParts();
  if (!holds && isSmall(session)) return vectorworks ? vectorworksBytes(session) : session.doc.toBytes();
  const parts = await writtenParts(session, vectorworks, (slice) => slice);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
