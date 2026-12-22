// A reader that runs WebAssembly (the Revit, CAD and STEP readers) or a worker can stop on a file it
// can't handle: the trap reaches the page as a bare message ("unreachable", "RuntimeError: memory
// access out of bounds"), which says nothing to the person. These turn such a message into a plain
// sentence that asks for the file to be sent with Help > Report a Bug…, and leave every other message
// as the reader gave it.

import type { BuildingWritten } from "./buildingWrite.ts";

/** The messages a WebAssembly trap or a worker's crash gives, not a reader's own. */
const TRAP = /\bunreachable\b|RuntimeError|memory access out of bounds|table index is out of bounds|function signature mismatch|^Aborted\(/i;

/** True for a message that is a trap (or empty, which a worker's crash gives too). */
export function isReaderStop(message: string): boolean {
  return message.trim() === "" || TRAP.test(message);
}

/** The sentence shown for a reader (named as the person knows it, e.g. "Revit") that stopped on the file. */
export function readerStoppedMessage(reader: string): string {
  return `Rodeo's ${reader} reader stopped on this file. Send it with Help > Report a Bug…`;
}

/** The message to show for a failure `message` of `reader`: the plain sentence for a trap, the reader's own message otherwise. */
export function readerMessage(reader: string, message: string): string {
  return isReaderStop(message) ? readerStoppedMessage(reader) : message;
}

/**
 * What is said of a building model that opened with nothing of the building in it, whatever levels and
 * grids came with it. It is no reader's error, so the file's card (features/feedback/check.ts) knows it
 * by its words (isOpenedEmpty) and asks for the file rather than whether the drawing looks right.
 */
export function openedEmptyMessage(name: string): string {
  return `${name} opened with no walls, floors or other elements.`;
}

/**
 * Whether nothing of the building came in: no element of any kind, whatever levels, grids and rooms did.
 * `drawings` counts 2D objects as something, for a format whose files can be drawings alone (Archicad).
 */
export function cameInEmpty(w: Pick<BuildingWritten, "walls" | "slabs" | "openings" | "objects" | "symbols" | "lights" | "drawing">, drawings = false): boolean {
  return w.walls + w.slabs + w.openings + w.objects + w.symbols + w.lights + (drawings ? w.drawing : 0) === 0;
}

/** True for openedEmptyMessage's words. */
export function isOpenedEmpty(message: string): boolean {
  return /opened with no walls, floors or other elements/.test(message);
}

/** What a failed read knows of itself, for its error report: reportFailure (reports.ts) reads it off the error. */
export type FailureDetails = Readonly<Record<string, string | number | boolean>>;

/**
 * The memory a trap is put down to: a 32-bit WebAssembly reader holds 4 GB at most, and a trap with
 * this much (or more) is out of memory. Set under 4 GB because a trap can come as the reader asks to
 * grow past the 4 GB limit, with its memory a little short of it. The largest Revit file measured
 * that opened (328 MB) held 3,255 MB, so a trap at this level is not a successful read's peak.
 */
export const NEAR_FOUR_GB_MB = 3584;

/** The sentence shown for a reader that ran out of memory on the file. */
export function readerOutOfMemoryMessage(reader: string): string {
  return `Rodeo's ${reader} reader ran out of memory. Send it with Help > Report a Bug…`;
}

/**
 * The error for a failure `message` of `reader`, worded as readerMessage words it. A stop's plain
 * sentence says nothing of what stopped, so the error carries that for the report: the reader, what
 * it said itself (`said`, a trap's bare words) and `details` (the file's size, the step reached). A
 * stop with `memoryMb` at or over NEAR_FOUR_GB_MB is said to be out of memory instead.
 */
export function readerError(reader: string, message: string, details: FailureDetails = {}): Error {
  const stopped = isReaderStop(message);
  const memory = stopped && typeof details.memoryMb === "number" && details.memoryMb >= NEAR_FOUR_GB_MB;
  const err: Error & { details?: FailureDetails } = new Error(memory ? readerOutOfMemoryMessage(reader) : readerMessage(reader, message));
  err.details = { reader, ...(stopped ? { said: message.trim().slice(0, 300) || "(nothing)" } : {}), ...details };
  return err;
}

/**
 * The line (without its full stop, as the drawing's notes are written) that says a file opened with
 * less: its first read stopped, so some elements are drawn as boxes. `memoryMb` is the first read's
 * memory when it trapped, which says whether the stop was out of memory.
 */
export function openedWithLessNote(memoryMb?: number): string {
  return memoryMb !== undefined && memoryMb >= NEAR_FOUR_GB_MB
    ? "opened with less: the full read ran out of memory, so some elements are boxes"
    : "opened with less: the full read stopped on it, so some elements are boxes";
}

/** A read that the reader trapped on (a WebAssembly trap): the reader is spent, and `memoryMb` is what it held. */
export class ReaderTrap extends Error {
  constructor(
    message: string,
    readonly memoryMb?: number,
  ) {
    super(message);
    this.name = "ReaderTrap";
  }
}

/**
 * Reads a file as the Revit import does: `read(false)` first, the whole model; when that traps, one
 * more read, `read(true)`, in a new reader, with fewer of Revit's saved shapes. Only one retry
 * exists, so a trap on the retry is `failTrap`'s error, and no third read is made. Any failure that
 * is not a trap ends the climb at once. `firstMemoryMb` is the memory the first read held when it
 * trapped, for the drawing's note and the report.
 */
export async function climbReads<T>(
  read: (plain: boolean) => Promise<T>,
  failTrap: (trap: ReaderTrap) => Error,
): Promise<{ value: T; plain: boolean; firstMemoryMb?: number }> {
  try {
    return { value: await read(false), plain: false };
  } catch (err) {
    if (!(err instanceof ReaderTrap)) throw err;
    const firstMemoryMb = err.memoryMb;
    try {
      return { value: await read(true), plain: true, firstMemoryMb };
    } catch (again) {
      if (again instanceof ReaderTrap) throw failTrap(again);
      throw again;
    }
  }
}

/**
 * A file's size and extension for a failure's report: the size in megabytes (three decimals under one
 * megabyte, so a small file doesn't read 0), and its extension in lower case, never its name.
 */
export function reportSize(bytes: number): number {
  const mb = bytes / 1048576;
  return mb < 1 ? Math.round(mb * 1000) / 1000 : Math.round(mb * 10) / 10;
}

/** A file name's extension in lower case ("rvt"), or "" when it has none. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
}
