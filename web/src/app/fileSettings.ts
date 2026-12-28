// What a drawing has outside its records (saved views, working planes, its place on the Earth and on a map, its render settings) is
// kept in this browser under the drawing's file name, by the module of each. A .rodeo file takes a copy with it, so they
// are there on another computer too: rodeoOut.ts writes them (settingsOf) and app.ts puts them in this browser as the
// file opens (takeSettings), before the modules look for them.

import { crc32 } from "@rodeo.build/vwx/bytes";

/** The name each has in the file, and what it is stored under here, before the drawing's name. */
const KEPT: Readonly<Record<string, string>> = {
  views: "openvwx.views.",
  workingPlanes: "openvwx.workingPlanes.",
  georef: "openvwx.georef.",
  mapOrigin: "openvwx.mapOrigin.",
  render: "openvwx.render.v1:",
};
/** the settings as last read from or written to the file of this name, as a checksum */
const SAME_PREFIX = "openvwx.fileSettings.";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function storage(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // blocked
  }
}

const sum = (settings: Readonly<Record<string, unknown>>): string =>
  String(crc32(new TextEncoder().encode(JSON.stringify(Object.keys(KEPT).map((key) => settings[key] ?? null)))));

/** What this browser keeps for the drawing `name`, by name; empty when it keeps nothing. */
export function settingsOf(name: string, store: Store | null = storage()): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, prefix] of Object.entries(KEPT)) {
    try {
      const raw: unknown = JSON.parse(store?.getItem(prefix + name) ?? "null");
      if (raw !== null) out[key] = raw;
    } catch {
      // not JSON: the module that wrote it reads nothing either
    }
  }
  return out;
}

/** Notes that the file `name` now holds `settings`. */
export function settingsWritten(name: string, settings: Readonly<Record<string, unknown>>, store: Store | null = storage()): void {
  try {
    store?.setItem(SAME_PREFIX + name, sum(settings));
  } catch {
    // storage full or blocked: the file's copy is taken at the next open
  }
}

/**
 * Takes up what the file `name` holds. The file's copy replaces this browser's, unless only this browser's has changed
 * since the two were last the same (a view saved here, and the drawing closed without saving). A file with none (null:
 * an older Rodeo wrote it) changes nothing.
 */
export function takeSettings(name: string, settings: Readonly<Record<string, unknown>> | null, store: Store | null = storage()): void {
  if (!settings || !store) return;
  try {
    const same = store.getItem(SAME_PREFIX + name);
    if (same === sum(settings) && sum(settingsOf(name, store)) !== same) return;
    for (const [key, prefix] of Object.entries(KEPT)) {
      if (settings[key] === undefined || settings[key] === null) store.removeItem(prefix + name);
      else store.setItem(prefix + name, JSON.stringify(settings[key]));
    }
  } catch {
    // storage full or blocked: what fitted is taken
  }
  settingsWritten(name, settings, store);
}
