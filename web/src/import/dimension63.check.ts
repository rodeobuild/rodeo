// Checks the fixed fields of a type-63 dimension record (the offsets packages/vwx/src/edit.ts reads). Run from web/:
//   npx tsx src/import/dimension63.check.ts
// Built in, with no file: a record laid out here at the offsets the page gives, read back, and a record
// of another size refused.
// ROSETTA_DIR=<vwx-rosetta folder> also walks the dimension cases: each 2023 save's dimension records
// must read, and each one's measured points must be the defining points (DIMENSION codes 10, 13, 14
// and 15) of the DWG export of the same case, read by Rodeo's own DWG reader. A linear dimension's
// offset must be the DWG's definition point offset from its first measured point.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { readContainer } from "@rodeo.build/vwx/container";
import { buildTree, splitRecords, type Rec } from "@rodeo.build/vwx/records";
import { parseDwg } from "@rodeo.build/dwg/read";

// The check's own reader of the fixed fields of a dimension record (type 63, always 848 bytes): the
// offsets the app reads in packages/vwx/src/edit.ts (DIM_A, DIM_B, DIM_OFFSET, DIM_DIR) and the two size fields, as
// the Vectorworks saves in the Rosetta corpus have them for linear, aligned, angular, radial and
// diameter dimensions (the same 848-byte layout for all of them; the kind is in the points each one
// stores, not in a field of its own). Offsets are from the start of the record, the 0x50-byte header
// included, as the object page counts them. Points are stored (y, x) as f64, so the x of a point is
// the second number of its pair.

const DIMENSION_RECORD_SIZE = 848;

/** A point of a dimension, in the drawing's millimetres. */
interface DimensionPoint {
  x: number;
  y: number;
}

interface Dimension63 {
  /** the first measured point (+0x9e y, +0xa6 x) */
  p1: DimensionPoint;
  /** the second measured point (+0xae y, +0xb6 x), further along the dimension's direction */
  p2: DimensionPoint;
  /**
   * +0xbe f64: how far the dimension line lies from p1 along the left-hand normal of `direction`. For a
   * linear dimension this is the DWG's definition point offset (6.5 in the linear case). For an angular
   * dimension the same field holds the arc's radius (25 in the angular case); for a radial one it holds
   * 5 in both demos, which is not yet explained.
   */
  offset: number;
  /** +0xc6 y, +0xce x: the unit direction the dimension line runs in (a horizontal one is (0, 1)) */
  direction: DimensionPoint;
  /** +0xe6 f64: the first of the dimension-standard sizes (79.375 in the mm and inch demos, 1.5875 at 1:1 units) */
  sizeA: number;
  /** +0x10e f64: the second size, which differs by case (176.4, 211.7, 246.9 mm; 4.94 at 1:1 units); not named */
  sizeB: number;
}

const f64 = (d: Uint8Array, at: number): number => new DataView(d.buffer, d.byteOffset + at, 8).getFloat64(0, true);

/**
 * Reads the fixed fields of a type-63 record. Returns null when the record is not the 848-byte layout,
 * so a malformed or differently sized record is refused rather than read at guessed offsets.
 */
function readDimension63(data: Uint8Array): Dimension63 | null {
  if (data.length !== DIMENSION_RECORD_SIZE) return null;
  return {
    p1: { y: f64(data, 0x9e), x: f64(data, 0xa6) },
    p2: { y: f64(data, 0xae), x: f64(data, 0xb6) },
    offset: f64(data, 0xbe),
    direction: { y: f64(data, 0xc6), x: f64(data, 0xce) },
    sizeA: f64(data, 0xe6),
    sizeB: f64(data, 0x10e),
  };
}

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- a record laid out by hand -----------------------------------------------------------------
{
  const rec = new Uint8Array(DIMENSION_RECORD_SIZE);
  const dv = new DataView(rec.buffer);
  dv.setFloat64(0x9e, 3.25, true); // p1.y
  dv.setFloat64(0xa6, 5.5, true); // p1.x
  dv.setFloat64(0xae, 11.75, true); // p2.y
  dv.setFloat64(0xb6, 47, true); // p2.x
  dv.setFloat64(0xbe, 6.5, true); // offset
  dv.setFloat64(0xc6, 0, true); // direction.y
  dv.setFloat64(0xce, 1, true); // direction.x
  dv.setFloat64(0xe6, 79.375, true);
  dv.setFloat64(0x10e, 176.5, true);
  const d = readDimension63(rec);
  check(d !== null, "a 848-byte record reads");
  check(d !== null && d.p1.x === 5.5 && d.p1.y === 3.25 && d.p2.x === 47 && d.p2.y === 11.75, "the measured points read (y, x) at +0x9e to +0xb6");
  check(d !== null && d.offset === 6.5 && d.direction.x === 1 && d.direction.y === 0, "the offset (+0xbe) and direction (+0xc6, +0xce) read");
  check(d !== null && d.sizeA === 79.375 && d.sizeB === 176.5, "the two sizes read at +0xe6 and +0x10e");
  check(readDimension63(new Uint8Array(DIMENSION_RECORD_SIZE - 8)) === null, "a record of another size is refused, not read at guessed offsets");
}

// ---- the public corpus, when given --------------------------------------------------------------
const rosetta = process.env.ROSETTA_DIR;
if (rosetta) {
  const casesDir = `${rosetta}/files`;
  const cases = readdirSync(casesDir).filter((c) => c.startsWith("annotation.dimension.") && existsSync(`${casesDir}/${c}/${c}.dwg`));
  let records = 0, withDwg = 0, pointMatches = 0, linearOffsets = 0, linearOk = 0, bad: string[] = [];
  for (const c of cases) {
    const dir = `${casesDir}/${c}`;
    const vwxPath = `${dir}/${c}.v2023.vwx`;
    if (!existsSync(vwxPath)) continue;
    const roots = buildTree(splitRecords(readContainer(new Uint8Array(readFileSync(vwxPath))).raw));
    const dims: Rec[] = [];
    const visit = (r: Rec): void => {
      if (r.type === 63) dims.push(r);
      r.children.forEach(visit);
    };
    roots.forEach(visit);
    const drawing = parseDwg(new Uint8Array(readFileSync(`${dir}/${c}.dwg`)));
    // the DWG keeps its drawing units (the case name says them); the vwx records are in millimetres
    const unit = c.endsWith(".mm") ? 1 : c.endsWith(".cm") ? 10 : c.endsWith(".m") ? 1000 : c.endsWith(".inch") ? 25.4 : c.endsWith(".feet_inch") ? 25.4 : 1; // the DWG writes feet-and-inch drawings in inches
    const dwgDims = ((drawing as unknown as { dimensions?: { code: number; value: string }[][] }).dimensions ?? []).map((pairs) => {
      const pts = new Map<number, { x: number; y: number }>();
      for (const code of [10, 13, 14, 15]) {
        const x = pairs.find((p) => p.code === code);
        const y = pairs.find((p) => p.code === code + 10);
        if (x && y) pts.set(code, { x: Number(x.value) * unit, y: Number(y.value) * unit });
      }
      return { pairs, pts };
    });
    for (const r of dims) {
      records++;
      const d = readDimension63(r.data);
      if (!d) { bad.push(`${c}: record size ${r.size}`); continue; }
      const dwgMatch = dwgDims.find((dd) => {
        const set = [...dd.pts.values()];
        const has = (p: { x: number; y: number }) => set.some((q) => Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.y - p.y) < 1e-6);
        return has(d.p1) && has(d.p2);
      });
      if (dwgMatch) {
        withDwg++;
        pointMatches++;
        const ten = dwgMatch.pts.get(10);
        if (c.startsWith("annotation.dimension.linear") && ten) {
          linearOffsets++;
          if (Math.abs(ten.y - d.p1.y - d.offset) < 1e-6) linearOk++;
          else bad.push(`${c}: linear offset ${d.offset} against DWG ${ten.y - d.p1.y}`);
        }
      } else bad.push(`${c}: measured points not among the DWG's defining points`);
    }
  }
  console.log(`rows: ${cases.length} cases, ${records} dimension records, ${withDwg} with a DWG dimension matching both points, ${linearOk}/${linearOffsets} linear offsets`);
  check(records > 0 && bad.length === 0, `rosetta: every dimension record reads and matches its DWG${bad.length ? ` (${bad.slice(0, 4).join("; ")})` : ""}`);
  check(linearOffsets > 0 && linearOk === linearOffsets, "rosetta: each linear dimension's offset is the DWG's definition point offset from its first point");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all dimension63 checks passed");
