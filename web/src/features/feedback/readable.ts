// A brought file's bytes, checked to be readable before a report says it brings them.
//
// A File is the disk's copy as it was when the file came in: once the file is saved over (by Rodeo's own
// Save, or by the program it came from) every read of it fails, for good. A report used to go first and its
// file then stop at 0%, with a Try again that could never work, so the team got the words and no file.

import { appContext } from "../../app/ext.ts";
import { ShellBackedFile } from "../../app/shellFiles.ts";
import { store } from "../../app/state.ts";
import type { Brought } from "./brought.ts";

/** What the sender is told when a file can't be read any more. */
export const FILE_CHANGED = "The file has changed since it was opened. Open it again to send it.";

/** Whether an error says a file was written over, moved or deleted, so reading it again can't help. */
export function isFileGone(err: unknown): boolean {
  return err instanceof DOMException && (err.name === "NotReadableError" || err.name === "NotFoundError");
}

async function reads(file: Blob): Promise<boolean> {
  try {
    await file.slice(0, 1).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

/**
 * The bytes a report can bring for `b`: the file as it came in, or, once that can't be read, the file as it
 * is on disk now (the desktop app), or the drawing it opened as, written out. Null when there is none of them.
 */
export async function readableNow(b: Brought): Promise<Blob | Uint8Array | null> {
  if (!(b.file instanceof Blob) || (await reads(b.file))) return b.file;
  if (b.file instanceof ShellBackedFile) {
    const now = await b.file.asItIsNow().catch(() => null);
    if (now && now.size > 0 && (await reads(now))) return now;
  }
  // only the front drawing can be written out, and only a drawing's own file is one: an imported DWG's isn't
  if (b.session && b.session === store.session && /\.(vwx|sta)$/i.test(b.name)) return (await appContext()?.documentBytes()) ?? null;
  return null;
}

export function sizeOf(bytes: Blob | Uint8Array): number {
  return bytes instanceof Blob ? bytes.size : bytes.length;
}
