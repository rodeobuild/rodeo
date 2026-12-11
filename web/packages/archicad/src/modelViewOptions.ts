// The project's Model View Options: the settings Archicad hands the library parts through LIBRARYGLOBAL
// (door and window detail, opening lines in 3D, furniture detail "by MVO", stair and railing symbols…).
//
// Each saved combination is one object of MVO_CLASS. It holds a block per library-global part, one after
// another:
//   u16 3, u16 1, u32 n, the part's name as n UTF-16 characters (no NUL), the part's 16-byte GUID,
//   16 zero bytes, u16 1, u16 1, u32 the list's byte length (counted from itself), then a parameter list
//   (readGdlParamsAt), whose first u32 is the parameter count.
// The 11 Graphisoft sample projects keep 7 to 31 combinations, with blocks for "Stair Library Global",
// "LG_DWSymbSettings", "LibraryGlobals13", "StairAndRailSymbGlobSetts" and others.
//
// Which combination the model uses: the project keeps exactly one object of CURRENT_CLASS, and it names
// exactly one combination by its GUID (in every sample). That is the one read here. Saved views can use
// other combinations, so the drawing of a section may differ from the model where combinations differ.

import { NO_WASM } from "@rodeo.build/format";
import { readGdlParamsAt, type GdlParam } from "./libparts.ts";
import { type ObjectsByClass, u16, u32 } from "./objects.ts";
import { wasm } from "./wasm.ts";

/** A saved Model View Options combination. */
export const MVO_CLASS = "c684523bb4086247aafdb16f994b6aa6";
/** The project's current view settings, which name the combination in use. */
export const CURRENT_VIEW_SETTINGS_CLASS = "9b51d3a2775cb24395b01ae32caea931";
export const MODEL_VIEW_OPTIONS_CLASSES: readonly string[] = [MVO_CLASS, CURRENT_VIEW_SETTINGS_CLASS];

/** Each library-global part's stored parameters, by the part's name in lower case. */
export type ModelViewOptions = ReadonlyMap<string, readonly GdlParam[]>;

/** The blocks of one combination object (modelViewOptions.rs gives the same Map to the bit, see wasm.ts). */
export function readCombination(d: Uint8Array): Map<string, GdlParam[]> {
  const out = wasm.call(5, d);
  return out === NO_WASM ? readCombinationTs(d) : (out as Map<string, GdlParam[]>);
}

/** readCombination in TypeScript (the module's fallback, and the reference its check compares with). */
export function readCombinationTs(d: Uint8Array): Map<string, GdlParam[]> {
  const out = new Map<string, GdlParam[]>();
  for (let p = 0; p + 8 <= d.length; p++) {
    if (u16(d, p) !== 3 || u16(d, p + 2) !== 1) continue;
    const n = u32(d, p + 4);
    if (n < 1 || n > 128) continue;
    const nameAt = p + 8;
    const B = nameAt + 2 * n + 16 + 16 + 8;
    if (B + 4 > d.length || u16(d, B - 8) !== 1 || u16(d, B - 6) !== 1) continue;
    let name = "";
    for (let i = 0; i < n; i++) {
      const c = u16(d, nameAt + 2 * i);
      if (c < 32 || c > 0xfffd) break;
      name += String.fromCharCode(c);
    }
    if (name.length !== n) continue;
    let params: GdlParam[];
    try {
      params = readGdlParamsAt(d, B);
    } catch {
      continue;
    }
    out.set(name.toLowerCase(), params);
    p = B - 4 + u32(d, B - 4) - 1;
  }
  return out;
}

/**
 * The combination the project uses; empty when the file names none it keeps. Read in TypeScript: the module's read
 * (modelViewOptions.rs, operation 4) gives the same Map to the bit but costs more than TypeScript's on every public
 * project (0.2 to 0.9 ms against 0 to 0.3 on the five small ones; 0.04 against 0.02 on Pavilion), so the editor
 * doesn't route it. The module's operations stay for the checks that compare them.
 */
export function readModelViewOptions(objects: ObjectsByClass): ModelViewOptions {
  return readModelViewOptionsTs(objects);
}

/** readModelViewOptions in TypeScript (the module's fallback, and the reference its check compares with). */
export function readModelViewOptionsTs(objects: ObjectsByClass): ModelViewOptions {
  const combos = objects.get(MVO_CLASS) ?? [];
  if (!combos.length) return new Map();
  const current = objects.get(CURRENT_VIEW_SETTINGS_CLASS) ?? [];
  let chosen = combos.length === 1 ? combos[0] : undefined;
  if (current.length === 1) {
    const d = current[0].data;
    const named = combos.filter((c) => indexOfGuid(d, c.guid) >= 0);
    if (named.length === 1) chosen = named[0];
  }
  return chosen ? readCombinationTs(chosen.data) : new Map();
}

/** Where the GUID (hex as an object keeps it) sits in `d` as its 16 stored bytes, or -1. */
function indexOfGuid(d: Uint8Array, guid: string): number {
  const g = new Uint8Array(16);
  for (let i = 0; i < 16; i++) g[i] = parseInt(guid.slice(2 * i, 2 * i + 2), 16);
  outer: for (let p = 0; p + 16 <= d.length; p++) {
    for (let i = 0; i < 16; i++) if (d[p + i] !== g[i]) continue outer;
    return p;
  }
  return -1;
}
