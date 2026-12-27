// Checks the family extrusions read by rvtFamilySolids.ts. Run from web/:
//   npx tsx src/import/rvtFamilySolids.check.ts
// Without a file: a census is built here (a fake savedParameters reader returning the records' saved parameters
// as rvt-rs gives them): a column-like extrusion (0 to 9 ft), a second in order, one with no end offset, one out
// of order, a record of another class, and a double that is not a double. The counts and the millimetres must be
// those.
// With RVT_FAMILY_SAMPLES set to a folder of Revit families (flat), each .rfa is read by rvt-rs's census and one row
// per family prints its extrusions (ids, start and end in mm) and what was left out. Where the census throws
// (rvt-rs cannot read the family's Global streams), the row says so and is not a failure. The named families must
// give the counts and offsets written below; the rest must give no extrusion.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as rvt from "../../vendor/rvt-rs/rvt.js";
import { readCompoundFile } from "@rodeo.build/codecs";
import {
  EXTRUSION_END_PARAMETER,
  EXTRUSION_START_PARAMETER,
  type ExtrusionBox,
  extrusionBoxesOf,
  familyExtrusionBoxes,
  HEAD_2020_BYTES,
  HEAD_2020_WORD,
  rvtFamilyExtrusions,
  type FamilyExtrusions,
} from "@rodeo.build/rvt/rvtFamilySolids";
import { MM_PER_FOOT } from "@rodeo.build/rvt/rvtFormElem";
import type { SavedParametersReader } from "@rodeo.build/rvt/rvtRecords";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

rvt.initSync({ module: readFileSync(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url)) });

// ---- records built here -----------------------------------------------------------------------------

/** One saved parameter, as savedParameters gives it. */
function param(id: number, cls: string, elementId: number, storage: string, value: unknown) {
  return { group_type_id: null, kind: "built_in", level: "instance", name: null, parameter_id: id, si_unit: null, si_value: null, source_class: cls, source_element_id: elementId, spec_type_id: null, storage_type: storage, target_family: null, target_name: null, value };
}
const extrusion = (id: number, start: unknown, end: unknown): Record<string, unknown>[] => {
  const out = [param(-1006205, "ExtrusionElem", id, "Integer", 1)];
  if (start !== undefined) out.push(param(EXTRUSION_START_PARAMETER, "ExtrusionElem", id, "Double", start));
  if (end !== undefined) out.push(param(EXTRUSION_END_PARAMETER, "ExtrusionElem", id, "Double", end));
  return out;
};
const fakeElements: Record<string, Record<string, unknown>[]> = {
  "10": extrusion(10, 0, 9),
  "11": extrusion(11, 0, undefined),
  "12": extrusion(12, 2, 1),
  "13": [param(-1006205, "Level", 13, "Integer", 1), param(EXTRUSION_START_PARAMETER, "Level", 13, "Double", 0), param(EXTRUSION_END_PARAMETER, "Level", 13, "Double", 9)],
  "14": extrusion(14, 0, 0.5),
  "15": extrusion(15, "0", 1),
};
const fake: SavedParametersReader = {
  savedParameters: () => JSON.stringify({ elements: fakeElements }),
};
const built = rvtFamilyExtrusions(fake, new Uint8Array(0), 20);
check(built.classed === 5, `five records of the extrusion class are counted (${built.classed})`);
check(built.extrusions.map((e) => e.id).join(",") === "10,14", `the two extrusions with both offsets in order are read (${built.extrusions.map((e) => e.id)})`);
const col = built.extrusions.find((e) => e.id === 10);
check(!!col && col.startMm === 0 && Math.abs(col.endMm - 9 * MM_PER_FOOT) < 1e-9, "a 9 ft extrusion reads 0 to 2743.2 mm");
const half = built.extrusions.find((e) => e.id === 14);
check(!!half && Math.abs(half.endMm - 152.4) < 1e-9, "a half-foot end reads 152.4 mm");
check(built.missingOffset === 2, `an extrusion with no end, or a non-double start, is left out and counted (${built.missingOffset})`);
check(built.outOfOrder === 1, `an extrusion whose end is below its start is left out and counted (${built.outOfOrder})`);
check(built.loopsNotRead === 2, "each extrusion read counts as having its loops not read");
check(rvtFamilyExtrusions({ savedParameters: () => "{}" }, new Uint8Array(0), 5).extrusions.length === 0, "a family with no element records gives no extrusion");

// ---- 2020 bounding boxes, built here -------------------------------------------------------------------

/** One 2020 record: its 12-byte head (id, body size, 0x4f8) and a body of `size` bytes with doubles at the given offsets. */
function record2020(id: number, size: number, doubles: { at: number; v: number[] }[], word = HEAD_2020_WORD): Uint8Array {
  const out = new Uint8Array(HEAD_2020_BYTES + size);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, id, true);
  dv.setUint32(4, size, true);
  dv.setUint32(8, word, true);
  for (const d of doubles) d.v.forEach((x, i) => dv.setFloat64(HEAD_2020_BYTES + d.at + 8 * i, x, true));
  return out;
}
function concat2020(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
const boxIds = new Set([7, 8, 9]);
const boxPart = concat2020([
  record2020(7, 165, [{ at: 48, v: [-0.75, -0.75, 0] }, { at: 72, v: [0.75, 0.75, 9] }]),
  record2020(8, 96, [{ at: 48, v: [2, 0, 0] }, { at: 72, v: [1, 0, 0] }]),
  record2020(9, 96, [{ at: 48, v: [0, 0, 0] }], 0x4f9),
  record2020(10, 96, [{ at: 48, v: [0, 0, 0] }, { at: 72, v: [1, 1, 1] }]),
]);
const boxes = extrusionBoxesOf(boxPart, boxIds);
check(boxes.length === 1 && boxes[0].id === 7, `a 2020 head with 0x4f8 gives its extrusion's box (${boxes.map((b) => b.id)})`);
check(!!boxes[0] && boxes[0].min.every((c, i) => c === [-0.75, -0.75, 0][i]) && boxes[0].max.every((c, i) => c === [0.75, 0.75, 9][i]), "the box is the two triples at body +48 and +72, in feet");
check(extrusionBoxesOf(concat2020([record2020(9, 96, [{ at: 48, v: [0, 0, 0] }, { at: 72, v: [1, 1, 1] }], 0x4f9)]), boxIds).length === 0, "a head with another word (not 0x4f8) is not read");
check(extrusionBoxesOf(concat2020([record2020(8, 96, [{ at: 48, v: [2, 0, 0] }, { at: 72, v: [1, 0, 0] }])]), boxIds).length === 0, "a box whose lower corner is above its upper one is left out");
const short = record2020(8, 96, [{ at: 48, v: [0, 0, 0] }, { at: 72, v: [1, 1, 1] }]);
new DataView(short.buffer).setUint32(4, 80, true);
check(extrusionBoxesOf(concat2020([short]), boxIds).length === 0, "a body too short for both corners is left out");
check(extrusionBoxesOf(concat2020([record2020(10, 96, [{ at: 48, v: [0, 0, 0] }, { at: 72, v: [1, 1, 1] }])]), boxIds).length === 0, "an id not among the extrusions is not read");
check(extrusionBoxesOf(concat2020([record2020(8, 96, [{ at: 48, v: [1e-15, -1e-15, 0] }, { at: 72, v: [1, 2, 3] }])]), boxIds)[0]?.min.every((c) => c === 0) === true, "float noise under 1e-9 ft reads as zero");

// ---- real families (optional) -----------------------------------------------------------------------

/** What each named family must give: its extrusions (start and end in mm, to 0.05 mm) by id order. */
const expected: Record<string, { count: number; ranges?: [number, number][]; boxes?: [number[], number[]][] }> = {
  "magnetar_Column_Square.rfa": { count: 1, ranges: [[0, 9 * MM_PER_FOOT]], boxes: [[[-0.75, -0.75, 0], [0.75, 0.75, 9]]] },
  "magnetar_Column_Square_Tollerance.rfa": {
    count: 2,
    ranges: [[0, 9 * MM_PER_FOOT], [0, 9 * MM_PER_FOOT]],
    boxes: [
      [[-0.5, -0.5, 0], [0.5, 0.5, 9]],
      [[-7 / 12, -7 / 12, 0], [7 / 12, 7 / 12, 9]],
    ],
  },
  "magnetar_I_Single-Flush.rfa": {
    count: 3,
    ranges: [[-76.2, -25.2], [0, 25.0], [0, 25.0]],
    boxes: [
      [[-1.5, 0.0826772, 0], [1.5, 0.25, 8]],
      [[-1.749343, -0.332021, 0], [1.749343, -0.25, 8.249343]],
      [[-1.749343, 0.25, 0], [1.749343, 0.332021, 8.249343]],
    ],
  },
  "AdaptivePanel.rfa": { count: 0 },
  "DiagnosticTripod-1point.rfa": { count: 0 },
  "AdaptiveComponent.rfa": { count: 0 },
  "MAGN_66.rfa": { count: 0 },
  "empty.rfa": { count: 0 },
  "magnetar_Mullion_Rectangle.rfa": { count: 0 },
  // Autodesk's basic sample family, saved by four releases: legs and a top, the same in each (rvt-rs v0.27 refused the files)
  ...Object.fromEntries(
    ["phi_rac_basic_sample_family-2016.rfa", "phi_rac_basic_sample_family-2019.rfa", "phi_racbasicsamplefamily-2025.rfa", "phi_racbasicsamplefamily-2027.rfa"].map((n) => [n, { count: 2, ranges: [[380.8, 457], [0, 380.8]] as [number, number][] }]),
  ),
};

const folder = process.env.RVT_FAMILY_SAMPLES;
if (!folder) {
  console.log("note: RVT_FAMILY_SAMPLES not set; the real families are not read");
} else {
  console.log("family | extrusions (id: start to end, mm) | classed | missing offset | out of order | loops not read");
  for (const name of readdirSync(folder).filter((n) => /\.rfa$/i.test(n)).sort()) {
    const bytes = new Uint8Array(readFileSync(join(folder, name)));
    let got: FamilyExtrusions;
    try {
      got = rvtFamilyExtrusions(rvt, bytes);
    } catch (err) {
      console.log(`${name} | rvt-rs cannot census it: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    const rows = got.extrusions.map((e) => `${e.id}: ${e.startMm.toFixed(1)} to ${e.endMm.toFixed(1)}`).join("; ") || "none";
    console.log(`${name} | ${rows} | ${got.classed} | ${got.missingOffset} | ${got.outOfOrder} | ${got.loopsNotRead}`);
    // Each extrusion's bounding box (2020 bodies): one of its extents is the offsets' span, in millimetres.
    const boxOf: Map<number, ExtrusionBox> = got.extrusions.length ? familyExtrusionBoxes(bytes, readCompoundFile, new Set(got.extrusions.map((e) => e.id))) : new Map();
    for (const e of got.extrusions) {
      const bx = boxOf.get(e.id);
      const span = e.endMm - e.startMm;
      // the box's layout is known for 2020 bodies alone: a family of another release gives its offsets and no box
      if (!bx && !expected[name]?.boxes) continue;
      check(!!bx && [0, 1, 2].some((i) => Math.abs((bx.max[i] - bx.min[i]) * MM_PER_FOOT - span) < 0.05), `${name} extrusion ${e.id}: its box has an extent equal to the offsets' span (${span.toFixed(1)} mm)`);
    }
    const want = expected[name];
    if (!want) continue;
    (want.boxes ?? []).forEach(([lo, hi], i) => {
      const ext = got.extrusions[i];
      const bx = ext ? boxOf.get(ext.id) : undefined;
      if (!bx) return check(false, `${name} extrusion ${i + 1} has a box`);
      const close = lo.every((c, k) => Math.abs(bx.min[k] - c) < 1e-4) && hi.every((c, k) => Math.abs(bx.max[k] - c) < 1e-4);
      check(close, `${name} extrusion ${i + 1}: box ${lo.map((c) => c.toFixed(3)).join(", ")} to ${hi.map((c) => c.toFixed(3)).join(", ")} ft`);
    });
    check(got.extrusions.length === want.count, `${name} gives ${want.count} extrusion(s) (${got.extrusions.length})`);
    (want.ranges ?? []).forEach(([s, e], i) => {
      const x = got.extrusions[i];
      if (!x) return;
      check(Math.abs(x.startMm - s) < 0.05 && Math.abs(x.endMm - e) < 0.05, `${name} extrusion ${i + 1}: ${s.toFixed(1)} to ${e.toFixed(1)} mm`);
    });
  }
}

console.log(failures ? `${failures} failed` : "all checks passed");
process.exit(failures ? 1 : 0);
