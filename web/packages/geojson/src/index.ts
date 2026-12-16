// @rodeo.build/geojson: reads GeoJSON (RFC 7946, and the 2008 draft's crs member): a document, text sequences or
// newline-delimited records, each feature's geometry as drawing shapes (points, lines and polygons in plan, with their
// properties as the attribute table). No DOM and no Node APIs in the code. The reader is also in Rust (geojson.wasm):
// once a program hands `wasm` the module, the same sets and messages to the bit (see wasm.ts).

import { decodeText, NO_WASM, type FormatLib } from "@rodeo.build/format";
import { expandSets, type Shapefile } from "@rodeo.build/shapefile";
import { geojsonSpec } from "./info.ts";
import { parseGeoJson as parseGeoJsonTs, readGeoJson as readGeoJsonTs, type GeoJsonRead } from "./read.ts";
import { type FlatRead, readOfFlat } from "./geojsonFlat.ts";
import { WARM_GEOJSON } from "./warm.ts";
import { wasm } from "./wasm.ts";

export { geojsonSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export type { GeoJsonRead } from "./read.ts";

/** A refusal the module reports, as the TypeScript throws it (its message is a value, so a lone surrogate in it survives). */
function refused(r: unknown): r is { fail: string } {
  return typeof r === "object" && r !== null && !Array.isArray(r) && "fail" in r;
}

// readGeoJson and parseGeoJson read in geojson.wasm's flat operation (2) once the module is in use and the text is long
// enough (below), else in read.ts: the same answer either way (geojsonWasm.check.ts compares them to the bit). The module
// reads the text's UTF-8 bytes into flat lists (rust/src/jb.rs), writes each kind's vertices and counts and its attribute
// table as typed arrays and one string (flat.rs), and geojsonFlat.ts makes read.ts's objects from them. Operations 0 and 1
// gave every set as objects and were no faster than read.ts at any size (2026-12-13: 1,000 features 2.8 ms against 2.8
// warm, 100,000 (19 MB) 319 against 311); they stay as probes (readGeoJsonWasm, parseGeoJsonWasm). Operation 2, warm
// (Node 22, 2026-12-14): 1,000 features 1.34 ms against read.ts's 2.89, 100,000 (44 MB) 241 against 409.

/**
 * The shortest text readGeoJson sends to the module before it has been warmed: below it the module's first call, whose
 * code V8 compiles as it runs (about 2.5 ms on a tiny file), loses to read.ts's or is level (geojsonRoute.check.ts times
 * both in fresh processes: 1,200 mixed features, 528 KB, 8.96 ms against 8.74; 1,500, 660 KB, 10.1 against 10.4).
 */
export const MODULE_MIN_CHARS = 600_000;

/**
 * The same once operation 2 has run on the module (`wasm.warm(2)`: the editor warms it while its import picker is open).
 * Warmed, the module's first call wins at every size measured: a one-feature text of 233 characters 0.10 ms against
 * read.ts's 0.52 (geojsonRoute.check.ts, which takes the median of fresh processes), 730 characters 0.13 against 0.18,
 * 2,053 characters 0.13 against 0.25, 8,110 0.20 against 0.62 (fresh processes, the gate's probe). A warm call wins from
 * about 1,000 characters (1.4 KB: 0.011 ms against 0.013), and at 233 characters it is 0.005 against 0.003, so below the
 * gate read.ts keeps the warm calls of the smallest texts. The gate is not zero: the route check needs an input on each
 * side of it, and the smallest public sample is 39 characters.
 */
export const MODULE_WARM_MIN_CHARS = 1_000;

// the module's warm-up (WARM_GEOJSON, read as readGeoJson reads a file; here, by readGeoJsonFlat itself, so the TypeScript
// that makes its sets is compiled too): once it has run, or any read has, operation 2's code is compiled. Run three times
// here: the page's decode and rebuild loops are interpreted until V8 has run them a few times, so one run left a small
// file's first read paying about 0.1 ms in the decoder (2,000 characters: decode 0.12 to 0.21 ms on the first read, 0.02
// once it had run three times; fresh processes, the readers' own stage times).
wasm.warmWith(
  () => [[2, [WARM_GEOJSON]]],
  () => {
    for (let k = 0; k < 3; k++) void readGeoJsonFlat(WARM_GEOJSON, "warm");
  },
);

/** Whether readGeoJson reads this text in the module. */
export function geojsonRouted(text: string): boolean {
  return wasm.inUse() && text.length >= (wasm.warm(2) ? MODULE_WARM_MIN_CHARS : MODULE_MIN_CHARS);
}

/** Reads a GeoJSON file's text (a document, text sequences or newline-delimited records): in the module when geojsonRouted, else in read.ts. */
export function readGeoJson(text: string, name: string): GeoJsonRead {
  if (geojsonRouted(text)) {
    const r = readGeoJsonFlat(text, name);
    if (r !== NO_WASM) return r;
  }
  return readGeoJsonTs(text, name);
}

/** The Shapefile sets of a GeoJSON file (readGeoJson's). */
export function parseGeoJson(text: string, name: string): Shapefile[] {
  return readGeoJson(text, name).sets;
}

/** readGeoJson in geojson.wasm's flat reading (operation 2, made into read.ts's answer by geojsonFlat.ts), or NO_WASM. */
export function readGeoJsonFlat(text: string, name: string): GeoJsonRead | typeof NO_WASM {
  const r = wasm.call(2, [text], { oneBuffer: true });
  if (r === NO_WASM) return NO_WASM;
  if (refused(r)) throw new Error(r.fail);
  return readOfFlat(r as FlatRead, name);
}

/** readGeoJson in geojson.wasm (operation 0), or read.ts when no module is in use: the same answer, a probe for the checks. */
export function readGeoJsonWasm(text: string, name: string): GeoJsonRead {
  const r = wasm.call(0, [text, name]);
  if (r === NO_WASM) return readGeoJsonTs(text, name);
  if (refused(r)) throw new Error(r.fail);
  const read = r as GeoJsonRead;
  expandSets(read.sets);
  return read;
}

/** parseGeoJson in geojson.wasm (operation 1), or read.ts when no module is in use: the same sets, a probe for the checks. */
export function parseGeoJsonWasm(text: string, name: string): Shapefile[] {
  const r = wasm.call(1, [text, name]);
  if (r === NO_WASM) return parseGeoJsonTs(text, name);
  if (refused(r)) throw new Error(r.fail);
  return expandSets(r);
}

/** GeoJSON, read (a GeoJSON file is only read; the editor exports shapefiles and KML). Named by the file's name without its extension. */
export const geojson: FormatLib<GeoJsonRead, never> = {
  ...geojsonSpec,
  read: (bytes, options) => readGeoJson(decodeText(bytes), (options?.name ?? "GeoJSON").replace(/\.[^.]+$/, "") || "GeoJSON"),
};
