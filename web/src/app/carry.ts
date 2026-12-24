// A reload that keeps the open drawings (Rodeo was updated: AppContext.reload). Before the page goes,
// the editor writes down what each tab holds: how to open it again (its file, the id a feature
// reopens it by, or the drawing itself when only this page has it as it is) and where it was left.
// The page that loads next in the same tab takes the note, once, and opens them all again without
// asking. The note is the tab's own: sessionStorage (kept across a reload, per tab) names it, so
// another tab of the editor never takes it, and IndexedDB holds it (file handles and drawings'
// bytes can't go in sessionStorage). A note never taken (the tab closed mid-reload) is cleared by
// the next page that loads, its unsaved drawings becoming recovery copies offered as after a crash.

import { shell } from "../platform/shell.ts";
import { writeBackup } from "./recovery.ts";
import type { CameraState } from "./view3d.ts";

/** A drawing as its tab held it, and how it opens again. */
export interface CarriedDrawing {
  readonly name: string;
  /** opened again by the feature it came from (a cloud drawing), by its source's kind and id */
  readonly reopen?: { readonly kind: string; readonly id: string };
  /** the file it was read from or last saved to: read again when `bytes` isn't kept, and where Save writes */
  readonly handle?: FileSystemFileHandle;
  /** the drawing itself, when nothing else holds it as it is (unsaved changes, or no file) */
  readonly bytes?: Uint8Array | Blob;
  /** it was view only (a share link's drawing): it comes back view only, under the same label */
  readonly viewOnly?: { readonly label?: string };
  /** where it came from, when it comes back without that link ("Google Drive") */
  readonly unlinked?: string;
  readonly dirty: boolean;
  readonly untitled: boolean;
  /** its recovery copy's key (recovery.ts): the drawing goes on keeping its copy there */
  readonly backupKey?: string;
  readonly layerId: string | null;
  readonly view: { readonly cx: number; readonly cy: number; readonly scale: number } | null;
}

export interface Carried {
  readonly savedAt: number;
  /** in the order of their tabs */
  readonly drawings: readonly CarriedDrawing[];
  /** the tab that was in front (−1 for none) */
  readonly front: number;
  /** the front drawing was seen in 3D, from here */
  readonly camera3d: CameraState | null;
}

const DB = "openvwx-reload";
const STORE = "carried";
/** names this tab's note across its reload */
const TOKEN = "openvwx.reload.carried";
/** a note older than this was left by a reload that never finished */
const MAX_AGE_MS = 10 * 60_000;

async function request<T>(mode: IDBTransactionMode, make: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = make(tx.objectStore(STORE));
      // a request can succeed before its transaction aborts (at the quota limit)
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error ?? new Error("The note for the reload could not be kept"));
      tx.onerror = () => reject(tx.error ?? new Error("The note for the reload could not be kept"));
    });
  } finally {
    db.close();
  }
}

let leaving = false;

/** Whether the page is reloading with its drawings carried (the editor's "unsaved changes" question stays quiet). */
export function reloadingWithDrawings(): boolean {
  return leaving;
}

/** Writes the note for this tab's next page, then reloads. Throws, without reloading, when the note can't be kept. */
export async function reloadCarrying(carried: Carried): Promise<void> {
  // the key starts with its time, so notes left behind are found without reading their drawings
  const key = `${carried.savedAt}:${crypto.randomUUID()}`;
  await request("readwrite", (s) => s.put(carried, key));
  try {
    sessionStorage.setItem(TOKEN, key);
  } catch (err) {
    await request("readwrite", (s) => s.delete(key)).catch(() => undefined);
    throw err;
  }
  leaving = true;
  location.reload();
}

/**
 * The note this tab's last page left, or null. Its name is taken at once (a page that fails while
 * opening them doesn't open them again on its next load); the note itself stays until `done`.
 */
export async function takeCarried(): Promise<{ carried: Carried; done: () => Promise<void> } | null> {
  let key: string | null = null;
  try {
    key = sessionStorage.getItem(TOKEN);
    sessionStorage.removeItem(TOKEN);
  } catch {
    // storage blocked: there is no note to take
  }
  await clearLeftBehind(key).catch(() => undefined);
  if (!key) return null;
  const k = key;
  const carried = await request("readonly", (s) => s.get(k) as IDBRequest<Carried | undefined>).catch(() => undefined);
  const done = (): Promise<void> => request("readwrite", (s) => s.delete(k)).then(() => undefined, () => undefined);
  if (!carried || Date.now() - carried.savedAt > MAX_AGE_MS) {
    await done();
    return null;
  }
  return { carried, done };
}

/** The time a note's key starts with. */
function timeOf(key: IDBValidKey): number {
  return Number(String(key).split(":")[0]) || 0;
}

/** Clears notes no page took in time; their unsaved drawings become recovery copies (autosave.ts offers them). */
async function clearLeftBehind(keep: string | null): Promise<void> {
  const keys = await request("readonly", (s) => s.getAllKeys());
  for (const key of keys) {
    if (key === keep || Date.now() - timeOf(key) <= MAX_AGE_MS) continue;
    const carried = await request("readonly", (s) => s.get(key) as IDBRequest<Carried | undefined>);
    for (const c of carried?.drawings ?? []) {
      if (c.dirty && c.bytes) await keepAsRecoveryCopy(c, carried?.savedAt ?? Date.now());
    }
    await request("readwrite", (s) => s.delete(key));
  }
}

/** Keeps a carried drawing's unsaved changes as a recovery copy, offered as one left by a crash (a browser's copies only). */
export async function keepAsRecoveryCopy(c: CarriedDrawing, savedAt: number): Promise<void> {
  if (shell() || !(c.bytes instanceof Uint8Array)) return;
  await writeBackup(c.backupKey ?? crypto.randomUUID(), { name: c.name, bytes: c.bytes, savedAt });
}
