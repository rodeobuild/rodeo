// Several big drawings can hold more memory than the system lets an app's page keep. WebKit, which the
// app's page is on a Mac, allows about 16 GB while the window can be seen, but about 4 GB once it has
// been out of sight for 8 minutes (shell.ts inWebKitShell), whatever the computer has, and then ends the
// page. Two things keep that from costing anyone their drawings:
//
//  - Out of sight for SLEEP_AFTER_MS, the big drawings in the tabs behind the front one go to sleep: their
//    memory is let go and their tabs stay. A click on the tab opens the drawing again from its file, at the
//    layer and view it was left at. Only a drawing that is its file exactly, with nothing done to it, sleeps.
//    WebKit is then made to collect (giveBackMemory): in a window nobody sees, it otherwise wouldn't.
//  - The app's page keeps a note of the open drawings (a file's id, never its path, or a kept copy's key).
//    When the system has ended the page all the same, the next one puts them back in their tabs (app.ts).
//
// The note is in sessionStorage: it goes with the window, as the shell's file ids do.

import { sourcesOf } from "./drawingSources.ts";
import { shell, type ShellFile } from "../platform/shell.ts";
import { shellFileOf, shellHandleOf } from "./shellFiles.ts";
import type { CameraState } from "./view3d.ts";
import type { EditSession } from "@rodeo.build/vwx";

/** Out of sight this long, unsaved changes get their recovery copies. */
export const COPY_AFTER_MS = 30_000;
/** Out of sight this long, the big drawings behind the front one go to sleep: well before WebKit's 8 minutes. */
export const SLEEP_AFTER_MS = 3 * 60_000;
/** A file smaller than this leaves its drawing awake: it holds little memory. */
export const SLEEP_FROM = 10 << 20;
/** How often the note of the open drawings is brought up to date. */
export const NOTE_EVERY_MS = 4_000;

/** The file `session`'s drawing was read from or last saved to, whatever was done to it since, or null when it has none. */
export function fileBehind(session: EditSession, handle: FileSystemFileHandle | null): ShellFile | null {
  const own = shellHandleOf(handle)?.ref;
  if (own) return own;
  const opened = sourcesOf(session).filter((s) => s.role === "opened");
  return opened.length === 1 ? shellFileOf(opened[0].blob) : null;
}

/** That file when opening it again brings the drawing back just as it is, or null: it has been edited, or has no file. */
export function fileToWakeFrom(session: EditSession, handle: FileSystemFileHandle | null): ShellFile | null {
  if (session.dirty || session.canRedo()) return null;
  // a drawing made from a file of another format is that file as long as nothing was done to it since (its import may be an undo step)
  const opened = sourcesOf(session).filter((s) => s.role === "opened");
  const asOpened = opened.length === 1 && !opened[0].edited;
  // edited and saved, the file is right, but its undo steps would go
  return asOpened || (shellHandleOf(handle) && !session.canUndo()) ? fileBehind(session, handle) : null;
}

/** An open drawing, as the note keeps it. */
export interface NotedDrawing {
  readonly name: string;
  /** the shell's file it was read from or last saved to */
  readonly file: ShellFile | null;
  /** whether the file is where Save writes it */
  readonly saves: boolean;
  /** opened again by the feature it came from (a cloud drawing), by its source's kind and id */
  readonly reopen?: { readonly kind: string; readonly id: string };
  readonly dirty: boolean;
  readonly untitled: boolean;
  /** its recovery copy's key (recovery.ts) */
  readonly backupKey: string | null;
  readonly layerId: string | null;
  /** that layer's name: a drawing made from another format's file again has new layer ids */
  readonly layer: string | null;
  readonly view: { readonly cx: number; readonly cy: number; readonly scale: number } | null;
}

/** What was open, in the order of the tabs. */
export interface OpenNote {
  readonly drawings: readonly NotedDrawing[];
  /** the tab in front (-1 for the start page) */
  readonly front: number;
  /** the front drawing was seen in 3D, from here */
  readonly camera3d: CameraState | null;
}

const KEY = "rodeo.open";
let kept = "";

/** Keeps the note of what is open, for the page that follows if the system ends this one (apps only). */
export function keepOpenNote(note: OpenNote): void {
  if (!shell()) return;
  const text = JSON.stringify(note);
  if (text === kept) return;
  try {
    sessionStorage.setItem(KEY, text);
    kept = text;
  } catch {
    // storage refused: after a stop only the kept copies are offered
  }
}

/** The note the page before this one kept, taken once; null when there is none. */
export function takeOpenNote(): OpenNote | null {
  try {
    const text = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    const note = text ? (JSON.parse(text) as OpenNote) : null;
    return note && Array.isArray(note.drawings) && note.drawings.length > 0 ? note : null;
  } catch {
    return null;
  }
}

/** What is asked for in one go to have WebKit collect: 24 buffers of 128 MB. */
const ROOM = 24;
const BUFFER = 128 << 20;
/** How many goes, at least and at most: the more the page holds, the more WebKit lets it ask for first. */
const GOES = { least: 3, most: 16 };

/**
 * Has WebKit give back what the page has let go, `gone` with it. WebKit looks for that only as more room is asked
 * for, and a page out of sight asks for none, so what a sleeping drawing held would still count against
 * the page. The buffers asked for here are never written to, so they take up no memory themselves. It goes on
 * until `gone` is freed, or the window is back. Resolves with the bytes asked for in all. (They are counted because
 * a buffer nothing is done with is dead code to the minifier: it took the asking out, and only the built app showed it.)
 */
export async function giveBackMemory(gone: readonly WeakRef<object>[]): Promise<number> {
  let asked = 0;
  for (let go = 0; go < GOES.most; go++) {
    if (go > 0) await new Promise((r) => setTimeout(r, 2000));
    if (document.visibilityState !== "hidden") break;
    if (go >= GOES.least && gone.every((g) => !g.deref())) break;
    try {
      for (let i = 0; i < ROOM; i++) asked += new ArrayBuffer(BUFFER).byteLength;
    } catch {
      // no room to ask for: WebKit has collected by now, trying to find some
      break;
    }
  }
  return asked;
}

/** Resolves once the window can be seen (at once when it can be now). */
export function inSight(): Promise<void> {
  if (document.visibilityState === "visible") return Promise.resolve();
  return new Promise((resolve) => {
    const look = (): void => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", look);
      resolve();
    };
    document.addEventListener("visibilitychange", look);
  });
}

/** Calls each `run` once the window has been out of sight for its `after`, each time it goes. */
export function whenOutOfSight(jobs: readonly { readonly after: number; run(): void }[]): void {
  let timers: ReturnType<typeof setTimeout>[] = [];
  const look = (): void => {
    for (const t of timers) clearTimeout(t);
    timers = document.visibilityState === "hidden" ? jobs.map((j) => setTimeout(j.run, j.after)) : [];
  };
  document.addEventListener("visibilitychange", look);
  look();
}
