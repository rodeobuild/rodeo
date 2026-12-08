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
import { EXTRUSION_END_PARAMETER, EXTRUSION_START_PARAMETER, rvtFamilyExtrusions, type FamilyExtrusions } from "./rvtFamilySolids.ts";
import { MM_PER_FOOT } from "./rvtFormElem.ts";
import type { SavedParametersReader } from "./rvtRecords.ts";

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

// ---- real families (optional) -----------------------------------------------------------------------

/** What each named family must give: its extrusions (start and end in mm, to 0.05 mm) by id order. */
const expected: Record<string, { count: number; ranges?: [number, number][] }> = {
  "magnetar_Column_Square.rfa": { count: 1, ranges: [[0, 9 * MM_PER_FOOT]] },
  "magnetar_Column_Square_Tollerance.rfa": { count: 2, ranges: [[0, 9 * MM_PER_FOOT], [0, 9 * MM_PER_FOOT]] },
  "magnetar_I_Single-Flush.rfa": { count: 3, ranges: [[-76.2, -25.2], [0, 25.0], [0, 25.0]] },
  "AdaptivePanel.rfa": { count: 0 },
  "DiagnosticTripod-1point.rfa": { count: 0 },
  "AdaptiveComponent.rfa": { count: 0 },
  "MAGN_66.rfa": { count: 0 },
  "empty.rfa": { count: 0 },
  "magnetar_Mullion_Rectangle.rfa": { count: 0 },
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
    const want = expected[name];
    if (!want) continue;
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
