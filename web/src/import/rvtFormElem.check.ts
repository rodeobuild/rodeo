// Checks the FormElem solids and family points read by rvtFormElem.ts. Run from web/:
//   npx tsx src/import/rvtFormElem.check.ts
// Without a file: records are built here in the 2027 framing (a 16-byte head with the 0x0604 prologue, the
// body after it, the next head at the body's end) and read back: a FormElem's box in feet and millimetres,
// a ReferencePoint, a CurveElem's two ends, and the records that must be left out (an unclassed id, a
// box whose lower corner is above its upper one, a broken prologue, a head whose successor is broken, a
// point at the origin and a zero-length line).
// With RVT_FAMILY_SAMPLES set to a folder of Revit families (flat), each .rfa is read by rvt-rs's census
// and its partitions are inflated. One row per family prints its FormElem count, the points read (the
// reference points and the line ends), the faces read (none: a body holds a box, see the reader), and the
// box of its FormElems in millimetres. The two 2027 families must give their FormElems (AdaptivePanel: 4,
// its first at 1591840 with the box the reader's header gives; DiagnosticTripod-1point: 3); the 2016 families
// and the rvt-rs test family must give none. Each FormElem's x and y extremes must each be the coordinate of
// a point the family has, within 1e-4 feet: that is the evidence the box is the points' extent (the reader's
// header says what is guessed).

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as rvt from "../../vendor/rvt-rs/rvt.js";
import { readCompoundFile } from "@rodeo.build/codecs";
import { boundsOf, familyFile, familyPartition, FORM_PROLOGUE_2027, HEAD_BYTES, MM_PER_FOOT, vecMm, type FamilyFile, type FormElemBox, type Vec3 } from "@rodeo.build/rvt/rvtFormElem";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

rvt.initSync({ module: readFileSync(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url)) });

// ---- records built here -----------------------------------------------------------------------------

/** One record: its head (ElementId, body size, prologue, count) and a body holding doubles at the given offsets. */
function record(id: number, size: number, doubles: { at: number; v: number[] }[], prologue = FORM_PROLOGUE_2027): Uint8Array {
  const out = new Uint8Array(HEAD_BYTES + size);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, id, true);
  dv.setUint32(4, 0, true);
  dv.setUint32(8, size, true);
  dv.setUint16(12, prologue, true);
  dv.setUint16(14, 0, true);
  for (const d of doubles) d.v.forEach((x, i) => dv.setFloat64(HEAD_BYTES + d.at + 8 * i, x, true));
  return out;
}
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;
const same = (v: Vec3, w: readonly number[], eps = 1e-9) => v.every((c, i) => near(c, w[i], eps));

const classOf = new Map<number, string>([
  [5001, "FormElem"],
  [5002, "ReferencePoint"],
  [5003, "CurveElem"],
  [5005, "FormElem"],
  [5006, "ReferencePoint"],
  [5007, "CurveElem"],
]);
const box = [-1, -2, -0.5];
const boxMax = [3, 4, 0.5];
const formRec = (id: number, lo: number[], hi: number[], prologue?: number) =>
  record(id, 120, [{ at: 72, v: lo }, { at: 96, v: hi }], prologue);
const pointRec = (id: number, p: number[]) => record(id, 120, [{ at: 72, v: p }, { at: 96, v: p }]);
const lineRec = (id: number, a: number[], b: number[]) => record(id, 120, [{ at: 72, v: a }, { at: 96, v: b }]);
const unclassed = record(5004, 120, [{ at: 72, v: [9, 9, 9] }, { at: 96, v: [9, 9, 9] }]);

// A partition: a FormElem, a point, a line, an unclassed record, then a second group.
const part = concat([
  formRec(5001, box, boxMax),
  pointRec(5002, [2, 1, 0]),
  lineRec(5003, [1, 1, 0], [4, 1, 0]),
  unclassed,
  formRec(5005, [0, 0, 0], [2, 2, 2]),
  pointRec(5006, [0, 0, 0]),
  lineRec(5007, [0, 0, 0], [0, 0, 0]),
]);
const pr = familyPartition(part, classOf);
check(pr.formElems.length === 2, `two FormElem boxes are read from the partition (${pr.formElems.length})`);
const f1 = pr.formElems.find((f) => f.id === 5001) as FormElemBox;
check(!!f1 && same(f1.min, box) && same(f1.max, boxMax), "a FormElem's box is its two triples, lower then upper corner");
check(!!f1 && near(vecMm(f1.max)[0], 3 * MM_PER_FOOT) && near(MM_PER_FOOT, 304.8), "the box in millimetres is the feet times 304.8");
check(pr.points.some((p) => p.cls === "ReferencePoint" && p.id === 5002 && same(p.a, [2, 1, 0])), "a ReferencePoint's position is read");
check(pr.points.some((p) => p.cls === "CurveElem" && p.id === 5003 && same(p.a, [1, 1, 0]) && same(p.b, [4, 1, 0])), "a CurveElem's two ends are read");
check(pr.points.every((p) => p.id !== 5004), "a record whose id is not in the census is left out");
check(pr.points.every((p) => p.id !== 5006) && pr.originPoints === 1, "a ReferencePoint at the origin is left out and counted");
check(pr.points.every((p) => p.id !== 5007) && pr.zeroLines === 1, "a zero-length CurveElem is left out and counted");

const bad = familyPartition(concat([formRec(5001, [3, 0, 0], [1, 0, 0])]), classOf);
check(bad.formElems.length === 0, "a box whose lower corner is above its upper one is left out");
const wrongPrologue = familyPartition(concat([formRec(5001, box, boxMax, 0x0600)]), classOf);
check(wrongPrologue.formElems.length === 0, "a head with another prologue (not 0x0604) is not read");
const brokenNext = familyPartition(concat([formRec(5001, box, boxMax), record(5002, 120, [], 0x0000)]), classOf);
check(brokenNext.formElems.length === 0, "a FormElem whose next head is broken is not read (the chain must hold)");
const unclassedOnly = familyPartition(concat([formRec(5999, box, boxMax)]), classOf);
check(unclassedOnly.formElems.length === 0, "a FormElem id that the census does not class is not read");
const endsAtPartition = familyPartition(concat([formRec(5001, box, boxMax)]), classOf);
check(endsAtPartition.formElems.length === 1, "a last record that ends the partition is read");

// ---- real families (optional) -----------------------------------------------------------------------

const folder = process.env.RVT_FAMILY_SAMPLES;
if (!folder) {
  console.log("note: RVT_FAMILY_SAMPLES not set; the real families are not read");
} else {
  const expected: Record<string, number> = { "AdaptivePanel.rfa": 4, "DiagnosticTripod-1point.rfa": 3, "AdaptiveComponent.rfa": 0, "MAGN_66.rfa": 0, "empty.rfa": 0 };
  const files = readdirSync(folder).filter((n) => /\.rfa$/i.test(n)).sort();
  console.log("family | FormElem | points read (reference, line ends) | faces read | box in mm (min to max) | partitions");
  for (const name of files) {
    const bytes = new Uint8Array(readFileSync(join(folder, name)));
    let fam: FamilyFile;
    try {
      fam = familyFile(rvt, bytes, readCompoundFile);
    } catch (err) {
      // rvt-rs's census throws on some Autodesk rac sample families (its Global streams); no FormElem is read from them
      console.log(`${name} | rvt-rs cannot census it: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    const refs = fam.points.filter((p) => p.cls === "ReferencePoint").length;
    const ends = fam.points.filter((p) => p.cls === "CurveElem").length * 2;
    const b = boundsOf(fam.formElems);
    const mm = b ? `${vecMm(b.min).map((x) => x.toFixed(1)).join(", ")} to ${vecMm(b.max).map((x) => x.toFixed(1)).join(", ")}` : "none";
    console.log(`${name} | ${fam.formElems.length} | ${refs} + ${ends} | 0 | ${mm} | ${fam.partitions.join(" ")}`);
    if (name in expected) check(fam.formElems.length === expected[name], `${name} gives ${expected[name]} FormElem(s)`);
    for (const f of fam.formElems) {
      const xy = [0, 1].map((axis) => [f.min[axis], f.max[axis]] as const);
      for (const [axis, [lo, hi]] of xy.map((v, i) => [i, v] as const)) {
        for (const ext of [lo, hi]) {
          const hit = fam.points.some((p) => near(p.a[axis], ext, 1e-4) || near(p.b[axis], ext, 1e-4));
          check(hit, `${name} FormElem ${f.id}: its ${axis === 0 ? "x" : "y"} extreme ${ext.toFixed(6)} is a point coordinate`);
        }
      }
    }
    if (name === "AdaptivePanel.rfa") {
      const first = fam.formElems.find((f) => f.id === 1591840);
      check(!!first && same(first.min, [-35.922713, -24.100228, -0.328084], 1e-6) && same(first.max, [13.211858, 18.652265, 0.328084], 1e-6), "AdaptivePanel 1591840's box is -35.9227, -24.1002, -0.3281 to 13.2119, 18.6523, 0.3281 ft");
    }
  }
}

console.log(failures ? `${failures} failed` : "all checks passed");
process.exit(failures ? 1 : 0);
