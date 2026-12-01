// How long a big model's import takes, for the loading card's bar and time left (meshImport.ts).
// Placing a model (its meshes and 2D objects added to the drawing in one change) freezes the page,
// so the card can't follow it: it runs a bar and a countdown for the time reckoned here.
//
// Measured in Playwright Chromium on an M3 Max (2026-12-01) on four Rhino files: a 182 MB model of
// 653,268 faces and 141,854 objects, 300 meshes of 2,000 faces, 150,000 curves, and 60,000 meshes
// of 10 faces. Placing took 10.6 µs a face and 10.5 µs an object (8.9 s for the 182 MB model, 6%
// over this reckoning; the others within 7%, but the curves, 1.1 s for 1.6 s reckoned). Reading
// the Rhino files' objects (read3dm's steps) took 0.89 µs a face and 5.4 µs an object; opening
// the file in rhino3dm, before any is read, 8 to 21 ms a megabyte.
//
// Another machine is `speed` times slower: what its last big placing took against this reckoning
// (kept in localStorage), else what reading the file's objects took against theirs, else SPEED.

const PLACE_FACE_MS = 0.0106;
const PLACE_OBJECT_MS = 0.0105;
const READ_FACE_MS = 0.00089;
const READ_OBJECT_MS = 0.0054;
const OPEN_MB_MS = 12;
/** the speed taken when nothing has been measured: most machines are slower than the M3 Max */
export const SPEED = 1.5;
/** speeds outside this are a measuring fluke (a tab in the background, a pause in the debugger) */
const MIN_SPEED = 0.3;
const MAX_SPEED = 12;
/** placings shorter than this say too little of the machine to learn from */
const LEARN_FROM_MS = 1500;
const KEY = "openvwx.placeSpeed";

const clampSpeed = (s: number): number => Math.min(MAX_SPEED, Math.max(MIN_SPEED, s));

/** How long placing `faces` faces and `objects` objects takes at `speed` (ms). */
export function placeMs(faces: number, objects: number, speed: number): number {
  return (PLACE_FACE_MS * faces + PLACE_OBJECT_MS * objects) * speed;
}

/** How long rhino3dm takes to open a file of `bytes` at `speed` (ms), before reading its objects. */
export function openMs(bytes: number, speed: number): number {
  return (OPEN_MB_MS * bytes * speed) / 1e6;
}

/** The speed reading `objects` objects of `faces` faces in `ms` shows, or null when too little has been read to say. */
export function readSpeed(ms: number, faces: number, objects: number): number | null {
  const reckoned = READ_FACE_MS * faces + READ_OBJECT_MS * objects;
  return ms >= 300 && reckoned >= 100 ? clampSpeed(ms / reckoned) : null;
}

/** The speed the last big placings on this machine showed, or null when there have been none. */
export function learnedSpeed(): number | null {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v > 0 ? clampSpeed(v) : null;
  } catch {
    return null;
  }
}

/** Keeps the speed a placing of `faces` and `objects` that took `ms` shows, blended with what was kept. */
export function learnSpeed(ms: number, faces: number, objects: number): void {
  if (ms < LEARN_FROM_MS) return;
  const reckoned = placeMs(faces, objects, 1);
  if (reckoned <= 0) return;
  const now = clampSpeed(ms / reckoned);
  const was = learnedSpeed();
  try {
    localStorage.setItem(KEY, (was === null ? now : (was + now) / 2).toFixed(3));
  } catch {
    // storage full or off: the next import reckons from its reading
  }
}
