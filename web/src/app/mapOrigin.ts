// Where the drawing's internal origin lies on the map, once an import in a map's coordinates was moved to it: x and y in
// metres, as the file gives them. The next one from the same map is moved by the same distance (toMap), so two tiles of
// a scan, or a site and its building, stand as they do on the ground. Kept as the drawing's georeferencing is: per file
// name in this browser, and in its .rodeo file (fileSettings.ts).

import { onDrawingMoved } from "./drawingMoved.ts";
import { mapOriginOf, type MapOrigin } from "./mapOriginOf.ts";
import { store } from "./state.ts";

const STORAGE_PREFIX = "openvwx.mapOrigin.";

let current: MapOrigin | null = null;
let loadedFor: unknown = null;
let loadedName = "";

function sync(): void {
  const name = store.session ? store.fileName : "";
  if (store.session === loadedFor && name === loadedName) return;
  const same = store.session === loadedFor;
  loadedFor = store.session;
  loadedName = name;
  // a drawing saved under a new name keeps it
  if (same) persist();
  else current = load(name);
}

store.on(["session", "file"], sync);

function persist(): void {
  if (!loadedName) return;
  try {
    if (current) localStorage.setItem(STORAGE_PREFIX + loadedName, JSON.stringify(current));
    else localStorage.removeItem(STORAGE_PREFIX + loadedName);
  } catch {
    // storage full or blocked: it lasts for this visit
  }
}

function load(name: string): MapOrigin | null {
  try {
    return mapOriginOf(JSON.parse(localStorage.getItem(STORAGE_PREFIX + name) ?? "null"));
  } catch {
    return null;
  }
}

/** Where the drawing's origin lies on the map; null when no import said. */
export function mapOrigin(): MapOrigin | null {
  sync();
  return current;
}

export function setMapOrigin(at: MapOrigin | null): void {
  sync();
  current = at;
  persist();
}

// the objects keep their place on the map, so the origin's goes the other way
onDrawingMoved((dx, dy) => {
  const map = mapOrigin();
  if (map) setMapOrigin({ ...map, at: [map.at[0] - dx / 1000, map.at[1] - dy / 1000] });
});

type Place = readonly [number, number];

/** Whether no layer of the drawing holds anything yet (a drawing just made for the file being opened). */
export function drawingIsEmpty(s: NonNullable<typeof store.session>): boolean {
  return s.doc.layers().every((l) => s.doc.objects(l.id).length === 0);
}

/** Whether the open drawing has something in it. */
export const alreadyDrawn = (): boolean => !!store.session && !drawingIsEmpty(store.session);

/** Where on the map the objects in the drawing lie (metres), when an earlier import said; `drawn`: it has some. */
export function earlierMap(drawn: boolean): Place | null {
  return drawn ? (mapOrigin()?.at ?? null) : null;
}

/** Where on the map (metres) an export of the open drawing goes: only one opened from a file in a map's coordinates. */
export function exportMap(): Place | undefined {
  const map = mapOrigin();
  return map?.whole ? map.at : undefined;
}

/** Keeps where an import `moved` from the map puts the drawing's origin; true when it lines up with an earlier one. `alone`: it opened as a drawing of its own. */
export function keepMap(moved: Place | undefined | null, alone: boolean): boolean {
  if (alone) setMapOrigin(moved ? { at: moved, whole: true } : null);
  if (alone || !moved) return false;
  const had = mapOrigin();
  if (!had) setMapOrigin({ at: moved, whole: false });
  return had?.at[0] === moved[0] && had.at[1] === moved[1];
}

/** "; its middle moved to the origin from x 366,970 m, y 5,807,975 m" for an import moved from the map, or that it lines up with an earlier one (`onto`), else "". */
export function movedFrom(moved: Place | undefined | null, onto = false): string {
  if (!moved) return "";
  if (onto) return "; lined up with the earlier import";
  const m = (v: number): string => `${Math.round(v).toLocaleString("en")} m`;
  return `; its middle moved to the origin from x ${m(moved[0])}, y ${m(moved[1])}`;
}
