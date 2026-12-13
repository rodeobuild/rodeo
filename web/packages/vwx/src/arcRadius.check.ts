// Checks how an arc record's radius is read, under Node. Run from web/:
//   npx tsx packages/vwx/src/arcRadius.check.ts
// Vectorworks keeps, in an arc that is part of a turn, the box of the part it draws (with the
// centre too when the arc is a filled wedge), and the far end of the sweep before the near one.
// Rodeo once took the box for the whole circle's, so a quarter arc came in at half its radius and
// a half turn as half an ellipse. The radius is now read from the ends, which lie on the circle
// about the centre. A whole turn's box is the circle's, an ellipse's arc as Rodeo writes it keeps
// its two radii, and a record whose ends say nothing keeps the box's half-sizes. With
// ARC_SAMPLES=<folder> every part-turn arc of the .vwx files in it must read at its ends' radius.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { f64, setF64 } from "./bytes.ts";
import { readContainer } from "./container.ts";
import { decodeShape } from "./geometry.ts";
import { openVwx } from "./index.ts";
import { Rec, splitRecords } from "./records.ts";
import type { NewShape, Shape } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number | undefined, b: number, tol = 1e-9): boolean => a !== undefined && Math.abs(a - b) <= tol;

/** The record Rodeo writes for `shape` in a blank drawing. */
function recordOf(shape: NewShape): Uint8Array {
  const s = openVwx(blankDrawing("mm"), "arc.vwx");
  const design = s.doc.layers().find((l) => l.kind === "design")!;
  s.addObject(design.id, shape);
  const recs = splitRecords(readContainer(s.doc.toBytes()).raw).filter((r) => r.type === 6);
  if (recs.length !== 1) throw new Error(`expected one arc record, found ${recs.length}`);
  return recs[0].data;
}

/** `rec` as Vectorworks keeps it: the box given, and the two ends the other way round. */
function asVectorworks(rec: Uint8Array, box: { x0: number; y0: number; x1: number; y1: number }): Uint8Array {
  const d = rec.slice();
  setF64(d, 0x68, box.y1);
  setF64(d, 0x70, box.x0);
  setF64(d, 0x78, box.y0);
  setF64(d, 0x80, box.x1);
  for (const off of [0, 8]) {
    setF64(d, 0x90 + off, f64(rec, 0xa0 + off));
    setF64(d, 0xa0 + off, f64(rec, 0x90 + off));
  }
  return d;
}
const read = (d: Uint8Array): Shape => decodeShape(new Rec(d))!;
const C = { x: 100, y: 50 };
const R = 40;
const whole = { x0: C.x - R, y0: C.y - R, x1: C.x + R, y1: C.y + R };
const isCircle = (s: Shape, what: string): void => {
  check(near(s.rx, R, 1e-9) && near(s.ry, R, 1e-9), `${what}: radius ${s.rx} by ${s.ry}, want ${R}`);
  check(!!s.bbox && near(s.bbox.x0, whole.x0, 1e-9) && near(s.bbox.y0, whole.y0, 1e-9) && near(s.bbox.x1, whole.x1, 1e-9) && near(s.bbox.y1, whole.y1, 1e-9), `${what}: its box is the whole circle's`);
  check(near(s.center?.x, C.x) && near(s.center?.y, C.y), `${what}: its centre is the record's`);
};

// a quarter turn, from 0° to 90°
const quarter = recordOf({ kind: "arc", center: C, radius: R, startAngle: 0, sweepAngle: 90 });
isCircle(read(quarter), "a quarter as Rodeo writes it");
const vwQuarter = read(asVectorworks(quarter, { x0: C.x, y0: C.y, x1: C.x + R, y1: C.y + R }));
isCircle(vwQuarter, "a quarter with the box of the part drawn");
check(near(vwQuarter.startAngle, 0) && near(vwQuarter.sweepAngle, 90), "and its angles are the record's");

// a half turn, whose drawn box is twice as wide as high: once read as half an ellipse
const half = recordOf({ kind: "arc", center: C, radius: R, startAngle: 0, sweepAngle: 180 });
isCircle(read(asVectorworks(half, { x0: C.x - R, y0: C.y, x1: C.x + R, y1: C.y + R })), "a half turn with the box of the part drawn");

// a sixth of a turn from 30° to 90°, plain and as a filled wedge (the box takes in the centre)
const sixth = recordOf({ kind: "arc", center: C, radius: R, startAngle: 30, sweepAngle: 60 });
const cos30 = Math.cos(Math.PI / 6);
isCircle(read(asVectorworks(sixth, { x0: C.x, y0: C.y + R / 2, x1: C.x + R * cos30, y1: C.y + R })), "a sixth of a turn");
isCircle(read(asVectorworks(sixth, { x0: C.x, y0: C.y, x1: C.x + R * cos30, y1: C.y + R })), "the same as a filled wedge");

// most of a turn, clockwise, across three of the circle's four sides
const most = recordOf({ kind: "arc", center: C, radius: R, startAngle: 250.75, sweepAngle: -233.25 });
const end = { x: C.x + R * Math.cos((17.5 * Math.PI) / 180), y: C.y + R * Math.sin((17.5 * Math.PI) / 180) };
const begin = { x: C.x + R * Math.cos((250.75 * Math.PI) / 180), y: C.y + R * Math.sin((250.75 * Math.PI) / 180) };
isCircle(read(asVectorworks(most, { x0: C.x - R, y0: begin.y, x1: end.x, y1: C.y + R })), "most of a turn, clockwise");

// a whole turn goes by its box
const circle = read(recordOf({ kind: "arc", center: C, radius: R, startAngle: 0, sweepAngle: 360 }));
check(near(circle.rx, R) && near(circle.ry, R) && near(circle.sweepAngle, 360), "a whole circle reads by its box");
const oval = read(recordOf({ kind: "arc", center: C, radius: 30, radiusY: 8, startAngle: 0, sweepAngle: 360 }));
check(near(oval.rx, 30) && near(oval.ry, 8), "a whole ellipse keeps its two radii");

// an ellipse's arc as Rodeo writes it keeps its two radii, also where its ends are as far from the
// centre as each other (a half ellipse, and one about the y axis)
for (const [what, startAngle, sweepAngle] of [["a part of an ellipse", 20, 100], ["half an ellipse", 0, 180], ["an ellipse's arc about its y axis", 45, 90]] as const) {
  const e = read(recordOf({ kind: "arc", center: C, radius: 30, radiusY: 8, startAngle, sweepAngle }));
  check(near(e.rx, 30, 1e-9) && near(e.ry, 8, 1e-9), `${what} keeps its radii (${e.rx} by ${e.ry})`);
}

// a record whose ends were never filled in, or lie at two distances, keeps the box's half-sizes
const blankEnds = asVectorworks(quarter, { x0: C.x, y0: C.y, x1: C.x + R, y1: C.y + R });
for (let off = 0x90; off < 0xb0; off += 8) setF64(blankEnds, off, 0);
const b = read(blankEnds);
check(near(b.rx, R / 2) && near(b.ry, R / 2), "ends never filled in: the box's half-sizes, as before");
const oddEnds = asVectorworks(quarter, { x0: C.x, y0: C.y, x1: C.x + R, y1: C.y + R });
setF64(oddEnds, 0x98, C.x + 3 * R);
check(near(read(oddEnds).rx, R / 2), "ends at two distances: the box's half-sizes, as before");
const offAngle = asVectorworks(quarter, { x0: C.x, y0: C.y, x1: C.x + R, y1: C.y + R });
setF64(offAngle, 0xc0, 40);
check(near(read(offAngle).rx, R / 2), "ends that aren't at the record's angles: the box's half-sizes, as before");

// real files, when a folder of them is given
const samples = process.env.ARC_SAMPLES;
if (samples) {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.vwx$/i.test(name)) files.push(path);
    }
  };
  walk(samples);
  let arcs = 0;
  let byEnds = 0;
  let wrong = 0;
  for (const file of files) {
    let recs: Rec[];
    try {
      recs = splitRecords(readContainer(new Uint8Array(readFileSync(file))).raw);
    } catch {
      continue;
    }
    for (const r of recs) {
      if (r.type !== 6 || r.data.length < 0xd0) continue;
      const sweep = f64(r.data, 0xc8);
      if (!(Math.abs(sweep) > 0) || Math.abs(sweep) >= 360 - 1e-9) continue;
      arcs++;
      const s = decodeShape(r);
      const want = Math.hypot(f64(r.data, 0x98) - f64(r.data, 0xb8), f64(r.data, 0x90) - f64(r.data, 0xb0));
      if (s && near(s.rx, want, 1e-9 * want) && near(s.ry, want, 1e-9 * want)) byEnds++;
      else wrong++;
    }
  }
  check(arcs > 0, `${files.length} files hold ${arcs} part-turn arcs`);
  check(wrong === 0, `${byEnds} read at their ends' radius, ${wrong} do not`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
