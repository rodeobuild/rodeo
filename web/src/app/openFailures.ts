// What Open says when a file can't be opened as its name promises: a file the browser can no longer read (it
// changed, moved, or a cloud drive has not downloaded it yet), a Vectorworks header that doesn't describe a whole
// drawing, and the bytes of a file whose name is wrong (zero-filled, a ZIP, a web page saved by mistake). The
// plain sentence goes to the person; the reader's own message stays in the error report's details (`said`).

/** The extension of a name ("plan.dwg" gives "dwg"), or "" when it has none. */
export function extensionName(name: string): string {
  const m = /\.([A-Za-z0-9]{1,6})$/.exec(name);
  return m ? m[1].toLowerCase() : "";
}

/** The name without its extension ("plan.vwx" gives "plan"; "plan" stays whole). */
export function stemOf(name: string): string {
  return extensionName(name) ? name.replace(/\.[A-Za-z0-9]{1,6}$/, "") : name;
}

/** True when the browser couldn't read the file: it moved, changed, or isn't downloaded yet. */
export function isUnreadableFileError(err: unknown): boolean {
  const e = err as { name?: unknown; message?: unknown } | null;
  if (!e) return false;
  if (e.name === "NotReadableError" || e.name === "NotFoundError") return true;
  return typeof e.message === "string" && /requested file could not be (read|found)|NotReadableError/i.test(e.message);
}

/** The sentence for a file that can't be read again, after one retry. */
export function unreadableMessage(name: string): string {
  return `${name} changed or moved since you picked it. Open it again.`;
}

/** The big-endian u32 at `at` in a file's header, or null when the bytes are not all there. */
export function u32beAt(bytes: Uint8Array, at: number): number | null {
  if (bytes.length < at + 4) return null;
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

/** how much of a Vectorworks file headerFacts looks at: its fixed header */
const HEADER_BYTES = 0x94;

/**
 * What a Vectorworks file's header says of it, for the report of one that didn't open, which often can't have the file (it is
 * too big to send): its size and the size the header names, in bytes, the versions that made and last saved it, its format
 * and build numbers, and how long its settings are. Numbers only, and nothing of the drawing. Empty for any other file.
 */
export function headerFacts(head: Uint8Array, size: number): Record<string, number> {
  const text = (at: number, length: number): string => String.fromCharCode(...head.subarray(at, at + length));
  if (head.length < HEADER_BYTES || text(0x3a, 11) !== "VectorWorks") return {};
  const [made, saved] = [...text(0x0e, 0x20).matchAll(/VW(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  return {
    bytes: size,
    declared: u32beAt(head, 0x54)!,
    ...(made === undefined ? {} : { made }),
    ...(saved === undefined ? {} : { saved }),
    format: (head[0x36] << 8) | head[0x37],
    build: u32beAt(head, 0x50)!,
    settings: u32beAt(head, 0)!,
  };
}

/** headerFacts of a file as it was given; empty when it can't be read. */
export async function headerFactsOf(file: Uint8Array | Blob): Promise<Record<string, number>> {
  if (file instanceof Uint8Array) return headerFacts(file, file.length);
  try {
    return headerFacts(new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer()), file.size);
  } catch {
    return {};
  }
}

/** Facts as a line of the trail: "declared 0, bytes 3399462912". */
export function factsLine(facts: Readonly<Record<string, number>>): string {
  return Object.entries(facts)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
}

/**
 * The sentence for a reader's message about a Vectorworks header that doesn't describe a whole drawing, or null
 * when the message is not one of those. `declared` is the file size its header names (u32be at 0x54), when read.
 */
export function headerRefusal(message: string, name: string, size: number, declared: number | null): string | null {
  if (/settings block is outside the file|truncated settings block/.test(message)) {
    if (declared !== null && declared > size) {
      return `${name} is cut short: it should be ${sizeText(declared)} but has ${sizeText(size)}. Copy or download it again.`;
    }
    return `${name} is a Vectorworks file, but not a whole drawing.`;
  }
  if (/it isn't a Vectorworks file/.test(message)) {
    return `${name} doesn't start the way a Vectorworks drawing does.`;
  }
  return null;
}

/** A size as the message says it: MB with one decimal, or KB for a file under a megabyte. */
function sizeText(bytes: number): string {
  return bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(Math.round((bytes / 1048576) * 10) / 10).toFixed(1)} MB`;
}

/**
 * What a file's first bytes look like when no format Rodeo reads is in them: all zeros (a cloud drive that has
 * not finished downloading it), a ZIP archive, or a web page. Null when none of those is certain.
 */
export function bytesRefusal(head: Uint8Array, name: string): string | null {
  if (head.length > 0 && head.every((b) => b === 0)) {
    return `${name} is all zeros. If it is in a cloud folder, wait for it to download, then open it again.`;
  }
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) {
    return `${name} is a ZIP archive, not a drawing. Unzip it and open the file inside.`;
  }
  const text = new TextDecoder().decode(head.subarray(0, 64)).trimStart().toLowerCase();
  if (text.startsWith("<!doctype html") || text.startsWith("<html")) {
    return `${name} is a web page, not a drawing. It may have been saved from a browser by mistake.`;
  }
  return null;
}

/** The toast for a file whose bytes are another format than its name says, opened as that format. */
export function misnamedToast(label: string, name: string): string {
  return `${name} is really a ${label} file. Opened it as ${label}.`;
}

/** The name a file has once it is named with `ext`: its stem plus the extension. */
export function renamedWith(name: string, ext: string): string {
  return `${stemOf(name)}.${ext}`;
}

/**
 * The file as it can be read now: `file` when a first slice of it reads, else the same read after a short wait, and
 * then a fresh File from the handle the browser gave (handle.getFile()). Null when it still can't be read.
 */
export async function readableFile(file: Blob, handle: FileSystemFileHandle | null, waitMs = 300): Promise<Blob | null> {
  if (await canRead(file)) return file;
  await new Promise((r) => setTimeout(r, waitMs));
  if (await canRead(file)) return file;
  if (!handle) return null;
  try {
    const fresh = await handle.getFile();
    return (await canRead(fresh)) ? fresh : null;
  } catch {
    return null;
  }
}

async function canRead(file: Blob): Promise<boolean> {
  try {
    await file.slice(0, 16).arrayBuffer();
    return true;
  } catch (err) {
    return !isUnreadableFileError(err);
  }
}
