// @rodeo.build/cityjson: reads CityJSON 1.0 to 2.0 and CityJSONSeq: each city object's highest level of detail as parts by
// surface kind, in metres, with textures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { flatWasmModel } from "@rodeo.build/format";
import { type FormatLib, type MeshModel, type MeshPart, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { cityjsonSpec } from "./info.ts";
import { type FlatModel, modelOfFlat } from "./cityjsonFlat.ts";
import { parseCityJson as parseCityJsonTs, readCityJson as readCityJsonTs, type CityJsonRead, type CityJsonStats } from "./read.ts";
import { WARM_CITYJSON } from "./warm.ts";

export { cityjsonSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { isCityJson, type CityJsonRead, type CityJsonStats } from "./read.ts";

// parseCityJson (the editor's import) reads in cityjson.wasm's flat operation (3) once the slot has the module and the
// text is long enough (below), else in read.ts: the model the same to the bit either way (cityjsonWasm.check.ts compares
// them). Operation 3 answers the parts as a few typed arrays and one string (rust/src/read.rs flat_model) and
// cityjsonFlat.ts makes the objects; a model with lines or points comes as operation 2's. Operation 2 (each part an
// object, its faces one list of numbers) was routed for every text until 2026-12-14, when timing first calls in fresh
// processes under plain node (not tsx) showed it behind read.ts from about 1,000 buildings (15,000: 202 ms warm against
// 182); it stays as a probe (parseCityJsonWasm). readCityJson (the counts too) reads in operation 4, the same flat lists
// with the stats added (readCityJsonFlat). Operation 3 (Node 22,
// 2026-12-14, cityjsonRoute.check.ts): warm 1.1 to 3.8 times read.ts on every public sample and made-up file (15,000
// buildings 126 ms against 238, 40,000 400 against 619), and faster on every first call, warmed or not.

/**
 * The shortest text parseCityJson sends to the module before it has been warmed: none. Even unwarmed, with V8 compiling
 * the module's code as it runs, its first call beats read.ts's (whose own first call compiles more): the 341-character
 * minimal file 3.4 ms against 8.7, 1,000 buildings 24.8 against 40.3, 40,000 470 against 605 (fresh processes).
 */
export const MODULE_MIN_CHARS = 0;

/** The same once operation 3 has run on the module (`wasm.warm(3)`): none, the module wins warmed (minimal 0.19 ms against 8.7). */
export const MODULE_WARM_MIN_CHARS = 0;

// the module's warm-up (WARM_CITYJSON, read as parseCityJson reads a file; by parseCityJsonFlat itself, so the TypeScript
// that makes the model is compiled too)
wasm.warmWith(
  () => [
    [3, [WARM_CITYJSON]],
    [4, [WARM_CITYJSON]],
  ],
  () => {
    void parseCityJsonFlat(WARM_CITYJSON);
    void readCityJsonFlat(WARM_CITYJSON);
  },
);

/** Whether parseCityJson reads this text in the module. */
export function cityjsonRouted(text: string): boolean {
  return wasm.inUse() && text.length >= (wasm.warm(3) ? MODULE_WARM_MIN_CHARS : MODULE_MIN_CHARS);
}

/** Whether readCityJson reads this text in the module (operation 4). */
export function readCityJsonRouted(text: string): boolean {
  return wasm.inUse() && text.length >= (wasm.warm(4) ? MODULE_WARM_MIN_CHARS : MODULE_MIN_CHARS);
}

/** A CityJSON file's model: the module's (operation 3) for a text cityjsonRouted takes, else read.ts's. */
export function parseCityJson(text: string): MeshModel {
  if (cityjsonRouted(text)) {
    const m = parseCityJsonFlat(text);
    if (m !== NO_WASM) return m;
  }
  return parseCityJsonTs(text);
}

/** A part as operation 2 gives it: its faces one list of numbers, 9 a triangle (until the module's own output changes). */
type FlatPart = Omit<MeshPart, "xyz" | "starts"> & { faces?: Float64Array | MeshPart["xyz"] };

/** Operation 2's parts with their faces made flat (xyz and starts), where they lie: the model's parts, or its tree's top and groups. */
function rowsOf(mesh: MeshModel): MeshModel {
  // each part is rebuilt with its keys in the order it had: faces becomes xyz and starts where it stood
  const rows = (parts: FlatPart[]): void => {
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!;
      if (!(p.faces instanceof Float64Array)) continue;
      const tris = p.faces.length / 9;
      const starts = new Uint32Array(tris + 1);
      for (let k = 0; k <= tris; k++) starts[k] = 9 * k;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(p)) {
        if (key === "faces") {
          out.xyz = p.faces;
          out.starts = starts;
        } else out[key] = (p as unknown as Record<string, unknown>)[key];
      }
      parts[i] = out as unknown as FlatPart;
    }
  };
  rows(mesh.parts as FlatPart[]);
  const top = mesh.tree?.top;
  if (top) {
    rows(top.parts as FlatPart[]);
    for (const g of top.groups) rows(g.parts as FlatPart[]);
  }
  return mesh;
}

/** The module's model by its flat operation (3), or NO_WASM. */
export function parseCityJsonFlat(text: string): MeshModel | typeof NO_WASM {
  const m = wasm.call(3, [text], { oneBuffer: true });
  if (m === NO_WASM) return m;
  const r = m as FlatModel | { model: MeshModel };
  return "model" in r ? rowsOf(r.model) : modelOfFlat(r);
}

/** The module's model by operation 2 (each part an object), or NO_WASM: a probe, for the checks. */
export function parseCityJsonWasm(text: string): MeshModel | typeof NO_WASM {
  const m = wasm.call(2, [text], { oneBuffer: true });
  return m === NO_WASM ? m : rowsOf(flatWasmModel(m as MeshModel));
}

/** operation 4's answer made into a CityJsonRead: the flat lists (or { model } with a tree) and the stats. */
export function readCityJsonFlat(text: string): CityJsonRead | typeof NO_WASM {
  const m = wasm.call(4, [text], { oneBuffer: true });
  if (m === NO_WASM) return m;
  const r = m as (FlatModel & { stats: CityJsonStats }) | { model: MeshModel; stats: CityJsonStats };
  return "model" in r ? { mesh: rowsOf(r.model), stats: r.stats } : { mesh: modelOfFlat(r), stats: r.stats };
}

/** A CityJSON file's model and counts: the module's (operation 4) for a text readCityJsonRouted takes, else read.ts's. */
export function readCityJson(text: string): CityJsonRead {
  if (readCityJsonRouted(text)) {
    const r = readCityJsonFlat(text);
    if (r !== NO_WASM) return r;
  }
  return readCityJsonTs(text);
}

/** The format with its reader (a MeshModel of the city model, in metres). */
export const cityjson: FormatLib = {
  ...cityjsonSpec,
  read: (bytes) => parseCityJson(new TextDecoder().decode(bytes)),
};
