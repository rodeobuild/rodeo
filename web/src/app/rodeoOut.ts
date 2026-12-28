// Writing a drawing as a .rodeo file (packages/vwx/src/rodeoFile.ts, docs/RODEO-FORMAT.md) and reading one back: the
// drawing as its model, every file it came from byte for byte (drawingSources.ts), and their extras. A file
// is streamed to its handle a piece at a time, as writeToFile streams a .vwx (writeOut.ts). The model is
// read back from a slice of the file, so a drawing whose big parts are held in the file it is saved over
// has them read into memory before that file is replaced (isReplaced), and the placed ones are read from
// the new file's model from then on.

import { blobSource, type ByteSource, type EditSession, FileStream, heldTables, type Written } from "@rodeo.build/vwx";
import { checkEntry, MemorySink, readExtras, readRodeoIndex, readSettings, type RodeoSink, type RodeoSourceInput, type RodeoWritten, writeRodeo } from "@rodeo.build/vwx/rodeoFile";
import { deflater, inflater } from "./inflate.ts";
import { type DrawingSource, dropSources, replaceSourceBlob, sourcesOf } from "./drawingSources.ts";
import { settingsOf, settingsWritten } from "./fileSettings.ts";
import { toast } from "./toast.ts";
import { cut, isReplaced } from "./writeOut.ts";

declare const __RODEO_BUILD__: string | undefined;

/** What writes the file, as its manifest says ("Rodeo main-CE1Fe6Ck"). */
function appName(): string {
  const build = typeof __RODEO_BUILD__ === "string" ? __RODEO_BUILD__ : "";
  return build ? `Rodeo ${build}` : "Rodeo";
}

/**
 * The kept files of `session`'s drawing as the container writes them. One that can't be read any more (a file
 * picked from the disk and changed or moved there since: the browser refuses to read it) is left out, and the
 * drawing goes on without it, rather than the save failing.
 */
async function inputsOf(session: EditSession): Promise<RodeoSourceInput[]> {
  const lost: string[] = [];
  for (const s of sourcesOf(session)) {
    try {
      await s.blob.slice(Math.max(0, s.blob.size - 1)).arrayBuffer();
    } catch {
      lost.push(s.id);
    }
  }
  if (lost.length) {
    const names = sourcesOf(session).filter((s) => lost.includes(s.id)).map((s) => s.name);
    dropSources(session, lost);
    toast(`${names.join(", ")} changed on disk, so ${names.length === 1 ? "it isn't" : "they aren't"} kept in the .rodeo file.`, "info");
  }
  return sourcesOf(session).map((s) => ({ id: s.id, name: s.name, format: s.format, role: s.role, at: s.at, edited: s.edited, data: s.blob, extras: s.extras }));
}

/** The drawing as a .rodeo file in memory, for a download or a drive, with the settings this browser keeps for `name`. */
export async function rodeoBlob(session: EditSession, name: string, onProgress?: (fraction: number) => void): Promise<Blob> {
  const sink = new MemorySink();
  await writeRodeo(sink, {
    app: appName(),
    model: (s) => session.doc.write(s, { ...deflater(), onProgress }),
    settings: settingsOf(name),
    sources: await inputsOf(session),
  });
  return sink.blob();
}

/** The options writeRodeoToFile takes (as writeToFile's). */
export interface WriteRodeo {
  /** the drawing's name now: its settings are kept under it (fileSettings.ts) */
  readonly name: string;
  /** the drawing goes on with this file (Save): its held parts are read from it from now on */
  readonly follow: boolean;
  readonly onProgress?: (fraction: number) => void;
  readonly signal?: AbortSignal;
}

/** The model of the .rodeo file `handle` names, read again from the file as it is now. */
async function modelAgain(handle: FileSystemFileHandle): Promise<ByteSource | null> {
  try {
    const file = await handle.getFile();
    const index = await readRodeoIndex(blobSource(file));
    return blobSource(cut(file, index.model.at, index.model.size));
  } catch {
    return null;
  }
}

/**
 * Writes the drawing of `session` to `handle`'s file as a .rodeo file, replacing it only once all is written.
 * Its kept files are re-pointed at the new file's copies of them, and its held parts too when the drawing goes
 * on with it (or the file it replaced held them).
 */
export async function writeRodeoToFile(session: EditSession, handle: FileSystemFileHandle, options: WriteRodeo): Promise<void> {
  const before = await handle.getFile().catch(() => null);
  const writable = await handle.createWritable();
  // every piece goes at its own position: a write at a position moves the writer's cursor to its end (in the
  // browser's writer and the desktop shell's alike), so after a header is patched a plain write would land there
  let end = 0;
  const sink: RodeoSink = {
    write: async (bytes) => {
      const at = end;
      end += bytes.length;
      await writable.write({ type: "write", position: at, data: bytes as Uint8Array<ArrayBuffer> });
    },
    patch: (at, bytes) => writable.write({ type: "write", position: at, data: bytes as Uint8Array<ArrayBuffer> }),
  };
  const settings = settingsOf(options.name);
  let written: RodeoWritten<Written>;
  /** whether the file replaced is one held parts were read from */
  let replacing = false;
  try {
    written = await writeRodeo(sink, {
      app: appName(),
      model: (s) => session.doc.write(s, { ...deflater(), onProgress: options.onProgress, signal: options.signal }),
      settings,
      sources: await inputsOf(session),
      signal: options.signal,
    });
    // the kept files are read from the file replaced while it is still there (their new copies are not yet written
    // over it), and the held parts this write doesn't place are read into memory before it is replaced
    if (before) {
      for (const table of heldTables()) {
        for (const entry of table.entries) {
          const from = entry.from;
          if (!(from instanceof FileStream) || !isReplaced(from.file, before)) continue;
          replacing = true;
          if (!written.modelResult.placed.has(entry)) await entry.load();
        }
      }
    }
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => undefined);
    throw err;
  }
  settingsWritten(handle.name, settings);
  // the new file as it is now: the model and the kept files are read from it from here on
  const next = await handle.getFile();
  for (const s of sourcesOf(session)) {
    const entry = written.sources.get(s.id);
    if (entry) replaceSourceBlob(session, s.id, cut(next, entry.at, entry.size));
  }
  if (written.modelResult.placed.size && (options.follow || replacing)) {
    const stream = new FileStream(blobSource(cut(next, written.model.at, written.model.size)), written.modelResult.chunks, inflater().inflate, () => modelAgain(handle));
    for (const [entry, at] of written.modelResult.placed) entry.moveTo(stream, at);
  }
}

/** The biggest model or kept file whose CRC-32 is checked when a .rodeo file is opened. */
const CHECKED_UP_TO = 256 << 20;

/** A .rodeo file opened: the drawing's model (a slice of the file), its kept files, and the model read again. */
export interface RodeoOpen {
  readonly model: Blob;
  readonly sources: DrawingSource[];
  /** what goes with the drawing outside its records (fileSettings.ts), null for a file with none */
  readonly settings: Record<string, unknown> | null;
  /** the model again, read from the file as it is now (a held part whose read failed: the file changed on disk) */
  readonly refresh: () => Promise<ByteSource | null>;
}

/**
 * Reads a .rodeo file's index (throws with the reader's reason for one that isn't a Rodeo file, or one a newer
 * Rodeo wrote) and gives its model and kept files as slices of it, with their edited flags and extras as saved.
 */
export async function readRodeoFile(file: File, handle: FileSystemFileHandle | null): Promise<RodeoOpen> {
  const index = await readRodeoIndex(blobSource(file));
  // the model and kept files are slices of the file, read when needed: each is read through once here to check its
  // CRC-32, up to CHECKED_UP_TO (a bigger one would hold the open up while it is read through)
  if (index.model.size <= CHECKED_UP_TO) await checkEntry(blobSource(file), index.model);
  const sources: DrawingSource[] = [];
  for (const info of index.manifest.sources) {
    const entry = index.entries.get(info.path)!;
    if (entry.size <= CHECKED_UP_TO) await checkEntry(blobSource(file), entry);
    sources.push({
      id: info.id,
      name: info.name,
      format: info.format,
      role: info.role,
      at: info.at,
      edited: info.edited,
      blob: cut(file, entry.at, entry.size),
      extras: await readExtras(blobSource(file), index, info),
    });
  }
  return {
    model: cut(file, index.model.at, index.model.size),
    sources,
    settings: await readSettings(blobSource(file), index),
    refresh: () => (handle ? modelAgain(handle) : Promise.resolve(null)),
  };
}
