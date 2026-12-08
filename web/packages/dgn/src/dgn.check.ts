// Checks the MicroStation V7 DGN reader under Node. Run from web/:
//   npx tsx packages/dgn/src/dgn.check.ts
// Optionally, with DGN_SAMPLES set to a folder, it also walks the .dgn and .cel files in it and prints
// one row per file (version, units, elements by type, entities and skips). With DGN_GDAL_COUNTS set to a
// JSON file of { "<file name>": <feature count> } (made by GDAL's layer count), it says whether the
// drawable count matches. Every V7 file here is built in code: a TCB, a colour table, and elements with
// exact coordinates, so the checks need no files. The sample walk needs files and prints, it does not fail.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { inspectDgn, parseDgn } from "./read.ts";
import type { DxfDrawing, DxfEntity } from "@rodeo.build/dxf/read";
import { attachmentsOf, namedViewsOf, scan, vax32 } from "./dgnViews.ts";
import { readBsplineCurve, sampleBspline } from "./dgnCurves.ts";
import type { MeshView } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

// ---- writing V7 bytes ----------------------------------------------------------------------------

function w16(b: Uint8Array, o: number, v: number): void {
  b[o] = v & 0xff;
  b[o + 1] = (v >> 8) & 0xff;
}

/** A VAX middle-endian 32-bit integer, the inverse of the reader's. */
function w32vax(b: Uint8Array, o: number, v: number): void {
  b[o] = (v >>> 16) & 0xff;
  b[o + 1] = (v >>> 24) & 0xff;
  b[o + 2] = v & 0xff;
  b[o + 3] = (v >>> 8) & 0xff;
}

/** A VAX D-float: the exponent over a 55-bit fraction with a hidden half, four little-endian words. */
function wDouble(b: Uint8Array, o: number, v: number): void {
  if (v === 0) return;
  const sign = v < 0 ? 0x80 : 0;
  const a = Math.abs(v);
  const floorLog = Math.floor(Math.log2(a));
  const exponent = floorLog + 1 + 128;
  const t = a / 2 ** (floorLog + 1);
  const fraction = BigInt(Math.round((t - 0.5) * 2 * 2 ** 55));
  const hi = Number(fraction >> 48n) & 0x7f;
  const w1 = Number((fraction >> 32n) & 0xffffn);
  const w2 = Number((fraction >> 16n) & 0xffffn);
  const w3 = Number(fraction & 0xffffn);
  b[o] = hi | ((exponent & 1) << 7);
  b[o + 1] = ((exponent >> 1) & 0x7f) | sign;
  w16(b, o + 2, w1);
  w16(b, o + 4, w2);
  w16(b, o + 6, w3);
}

interface Sym {
  level?: number;
  colour?: number;
  weight?: number;
  style?: number;
  props?: number;
  complex?: boolean;
  deleted?: boolean;
}

/** One element: its four-byte header, the symbology at bytes 32 to 35, and what `fill` writes. */
function element(type: number, size: number, sym: Sym, fill: (b: Uint8Array) => void): Uint8Array {
  const b = new Uint8Array(size);
  b[0] = ((sym.level ?? 0) & 0x3f) | (sym.complex ? 0x80 : 0);
  b[1] = (type & 0x7f) | (sym.deleted ? 0x80 : 0);
  w16(b, 2, (size - 4) / 2);
  if (size >= 36) {
    w16(b, 32, sym.props ?? 0);
    b[34] = ((sym.style ?? 0) & 7) | (((sym.weight ?? 0) & 31) << 3);
    b[35] = sym.colour ?? 0;
  }
  fill(b);
  return b;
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

/** A TCB: units (subunits per master, UORs per subunit, names) and the global origin in master units. */
function tcb(opts: { dim: 2 | 3; subs: number; uorPerSub: number; master: string; sub: string; origin: number[] }): Uint8Array {
  return element(9, 1536, { level: 8 }, (b) => {
    if (opts.dim === 3) b[1214] = 0x40;
    else b[1214] = 0x10;
    w32vax(b, 1112, opts.subs);
    w32vax(b, 1116, opts.uorPerSub);
    const uorPerMaster = opts.subs * opts.uorPerSub;
    for (let i = 0; i < 2; i++) {
      b[1120 + i] = opts.master.charCodeAt(i) || 0;
      b[1122 + i] = opts.sub.charCodeAt(i) || 0;
    }
    [1240, 1248, 1256].forEach((o, i) => wDouble(b, o, opts.origin[i] * uorPerMaster));
  });
}

/** A colour table: entry 5 is (12, 34, 56) and entry 255 is (9, 9, 9), the rest zero. */
function colourTable(): Uint8Array {
  return element(5, 812, { level: 1 }, (b) => {
    b[38] = 9;
    b[39] = 9;
    b[40] = 9;
    const at = (i: number): number => 41 + 3 * i;
    b[at(5)] = 12;
    b[at(5) + 1] = 34;
    b[at(5) + 2] = 56;
  });
}

/** A 2D or 3D point list element (line, shape, line string): the count at 36, the points from 38. */
function pointList(type: number, points: number[][], dim: 2 | 3, sym: Sym): Uint8Array {
  const size = 38 + points.length * dim * 4;
  return element(type, size, sym, (b) => {
    w16(b, 36, points.length);
    points.forEach((p, i) => {
      const o = 38 + i * dim * 4;
      w32vax(b, o, p[0]);
      w32vax(b, o + 4, p[1]);
      if (dim === 3) w32vax(b, o + 8, p[2]);
    });
  });
}

/** A line: two points from byte 36. */
function line(a: number[], b2: number[], dim: 2 | 3, sym: Sym): Uint8Array {
  const size = dim === 3 ? 60 : 52;
  return element(3, size, sym, (b) => {
    const pts = [a, b2];
    pts.forEach((p, i) => {
      const o = 36 + i * dim * 4;
      w32vax(b, o, p[0]);
      w32vax(b, o + 4, p[1]);
      if (dim === 3) w32vax(b, o + 8, p[2]);
    });
  });
}

/** An arc (type 16): start, sweep (a sign in the top bit of byte 41), radii, rotation and centre. */
function arc(start: number, sweep: number, rx: number, ry: number, cx: number, cy: number, sym: Sym): Uint8Array {
  return element(16, 80, sym, (b) => {
    w32vax(b, 36, start * 360000);
    const mag = Math.round(Math.abs(sweep) * 360000);
    w32vax(b, 40, mag);
    if (sweep < 0) b[41] |= 0x80;
    wDouble(b, 44, rx);
    wDouble(b, 52, ry);
    w32vax(b, 60, 0);
    wDouble(b, 64, cx);
    wDouble(b, 72, cy);
  });
}

/** An ellipse (type 15): primary and secondary radii, rotation, centre. */
function ellipse(rx: number, ry: number, cx: number, cy: number, sym: Sym): Uint8Array {
  return element(15, 72, sym, (b) => {
    wDouble(b, 36, rx);
    wDouble(b, 44, ry);
    w32vax(b, 52, 0);
    wDouble(b, 56, cx);
    wDouble(b, 64, cy);
  });
}

/** A text (type 17) at a point, with a justification, height and string. */
function text(str: string, at: number[], height: number, justification: number, sym: Sym): Uint8Array {
  const size = 60 + Math.ceil(str.length / 2) * 2 + 4;
  return element(17, size, sym, (b) => {
    b[36] = 0;
    b[37] = justification;
    w32vax(b, 42, height);
    w32vax(b, 46, 0);
    w32vax(b, 50, at[0]);
    w32vax(b, 54, at[1]);
    b[58] = str.length;
    for (let i = 0; i < str.length; i++) b[60 + i] = str.charCodeAt(i);
  });
}

/** A cell header (type 2), 2D: a matrix (a, b, c, d), an origin, and the words the cell takes including its header. */
function cellHeader(totalWords: number, a: number, c: number, ox: number, oy: number, sym: Sym): Uint8Array {
  const k = 214748.3648;
  return element(2, 92, sym, (b) => {
    w16(b, 36, totalWords);
    w32vax(b, 68, Math.round(a * k));
    w32vax(b, 72, 0);
    w32vax(b, 76, Math.round(c * k));
    w32vax(b, 80, Math.round(a * k));
    w32vax(b, 84, ox);
    w32vax(b, 88, oy);
  });
}

/** A 3D arc (type 16): start and sweep, primary and secondary axes, the quaternion and the centre (UORs). */
function arc3d(start: number, sweep: number, rx: number, ry: number, q: number[], c: number[], sym: Sym): Uint8Array {
  return element(16, 100, sym, (b) => {
    w32vax(b, 36, Math.round(start * 360000));
    w32vax(b, 40, Math.round(Math.abs(sweep) * 360000));
    if (sweep < 0) b[41] |= 0x80;
    wDouble(b, 44, rx);
    wDouble(b, 52, ry);
    q.forEach((v, i) => w32vax(b, 60 + 4 * i, Math.round(v * 2147483647)));
    c.forEach((v, i) => wDouble(b, 76 + 8 * i, v));
  });
}

/** A 3D ellipse (type 15): primary and secondary axes, the quaternion and the centre (UORs). */
function ellipse3d(rx: number, ry: number, q: number[], c: number[], sym: Sym): Uint8Array {
  return element(15, 92, sym, (b) => {
    wDouble(b, 36, rx);
    wDouble(b, 44, ry);
    q.forEach((v, i) => w32vax(b, 52 + 4 * i, Math.round(v * 2147483647)));
    c.forEach((v, i) => wDouble(b, 68 + 8 * i, v));
  });
}

/** A 3D text (type 17): justification, height, the quaternion, the origin (UORs) and the string. */
function text3d(str: string, at: number[], q: number[], height: number, justification: number, sym: Sym): Uint8Array {
  const size = 76 + str.length + ((76 + str.length) % 2);
  return element(17, size, sym, (b) => {
    b[37] = justification;
    w32vax(b, 42, height);
    q.forEach((v, i) => w32vax(b, 46 + 4 * i, Math.round(v * 2147483647)));
    at.forEach((v, i) => w32vax(b, 62 + 4 * i, v));
    b[74] = str.length;
    for (let i = 0; i < str.length; i++) b[76 + i] = str.charCodeAt(i);
  });
}

/** A 3D cell header (type 2): the words the cell takes after byte 38, and its origin (UORs); the matrix is written as given. */
function cellHeader3d(totalWords: number, matrix: number[] | null, ox: number, oy: number, oz: number, sym: Sym): Uint8Array {
  return element(2, 124, sym, (b) => {
    w16(b, 36, totalWords);
    matrix?.forEach((v, i) => w32vax(b, 76 + 4 * i, Math.round(v * 214748.3648)));
    w32vax(b, 112, ox);
    w32vax(b, 116, oy);
    w32vax(b, 120, oz);
  });
}

/** A complex chain header (type 12) with its number of parts. */
function complexHeader(parts: number, totalWords: number, sym: Sym): Uint8Array {
  return element(12, 40, sym, (b) => {
    w16(b, 36, totalWords);
    w16(b, 38, parts);
  });
}

/** A point string (type 22): the same count and points layout as a line string. */
function pointString(points: number[][], sym: Sym): Uint8Array {
  return pointList(22, points, 2, sym);
}

/** A file: the elements in order, no end marker needed for these checks. */
function file(...parts: Uint8Array[]): Uint8Array {
  return concat(parts);
}

const near2 = (p: { x: number; y: number }, x: number, y: number): boolean => near(p.x, x) && near(p.y, y);

function entitiesOf(d: DxfDrawing, type: string): DxfEntity[] {
  return d.entities.filter((e) => e.type === type);
}

// ---- the checks ----------------------------------------------------------------------------------

// Units: a master of metres in 1000 UORs (10 subunits of 100 UORs), origin (1, 2, 0) metres.
const TCB_2D = tcb({ dim: 2, subs: 10, uorPerSub: 100, master: "m", sub: "mm", origin: [1, 2, 0] });

{
  // a line, a closed shape, an arc, an ellipse, a text, a complex chain, a cell, a deleted line,
  // a point string, a dimension and a tag: the colours, weight and style, the layer, the geometry
  const lineEl = line([2000, 1000], [4000, 3000], 2, { level: 7, colour: 5, weight: 3, style: 2 });
  const shape = pointList(6, [[0, 0], [1000, 0], [0, 1000]], 2, { level: 2, colour: 0 });
  const arc1 = arc(90, 90, 1000, 1000, 3000, 3000, { level: 3, colour: 0 });
  const arc2 = arc(90, -90, 1000, 1000, 3000, 3000, { level: 3, colour: 0 });
  const ell = ellipse(2000, 1000, 5000, 5000, { level: 4 });
  const txt = text("HI", [4000, 4000], 1000000, 4, { level: 5 });
  const chain = complexHeader(2, 0, { level: 6, complex: false });
  const partA = line([0, 0], [1000, 0], 2, { level: 6, complex: true });
  const partB = line([1000, 0], [1000, 1000], 2, { level: 6, complex: true });
  // the cell's totlength counts the words after byte 38: 54 bytes of header and 52 of the one line
  const cell = cellHeader(53, 2, 0, 5000, 0, { level: 8 });
  const inCell = line([0, 0], [1000, 0], 2, { level: 8 });
  const afterCell = line([0, 0], [1000, 0], 2, { level: 14 });
  const deleted = line([0, 0], [9000, 9000], 2, { level: 9, deleted: true });
  const pts = pointString([[1000, 1000], [2000, 2000], [3000, 0]], { level: 10 });
  const dim = element(33, 60, { level: 11 }, () => undefined);
  const tag = element(37, 40, { level: 12 }, () => undefined);
  const shared = element(34, 40, { level: 13 }, () => undefined);
  const d = parseDgn(file(TCB_2D, colourTable(), lineEl, shape, arc1, arc2, ell, txt, chain, partA, partB, cell, inCell, afterCell, deleted, pts, dim, tag, shared));

  check(d.mmPerUnit === 1000, `metres give 1000 mm per master unit (got ${d.mmPerUnit})`);
  check(d.meshes.length === 0 && d.solids.length === 0, "a 2D file has no meshes or solids");
  check(d.hiddenLayers.size === 0 && d.xrefs.length === 0, "no hidden layers or xrefs are read from a V7 file");

  const lines = entitiesOf(d, "LINE");
  // the line is from (2000,1000) to (4000,3000) UOR; the origin (1,2) m; 1000 UOR per m
  const l0 = lines.find((e) => e.layer === "Level 7");
  check(!!l0 && l0.shape.kind === "line", "the line is on Level 7");
  if (l0 && l0.shape.kind === "line") {
    check(near2(l0.shape.a, 1, -1) && near2(l0.shape.b, 3, 1), `line runs (1,-1) to (3,1) m (got ${JSON.stringify(l0.shape)})`);
  }
  check(!!l0 && l0.style.color === 0x0c2238, `colour 5 comes from the file's table (got ${l0?.style.color.toString(16)})`);
  check(!!l0 && near(l0.style.weight ?? -1, 0.6), `weight 3 gives (3+1)*0.15 = 0.6 mm (got ${l0?.style.weight})`);
  check(!!l0 && l0.style.lineType !== null && l0.style.lineType.dashes.length === 2, "style 2 is a dashed line type");

  // shape: closed, corners (0,0), (1000,0), (0,1000) UOR -> (-1,-2), (0,-2), (-1,-1) m
  const sh = entitiesOf(d, "SHAPE")[0];
  check(!!sh && sh.shape.kind === "polyline" && sh.shape.closed, "the shape is a closed polyline");
  if (sh && sh.shape.kind === "polyline") {
    const p = sh.shape.points;
    check(p.length === 3 && near2(p[0], -1, -2) && near2(p[1], 0, -2) && near2(p[2], -1, -1), "shape corners are (-1,-2), (0,-2), (-1,-1) m");
  }
  check(!!sh && sh.style.color === 0x000000, "colour 0 is the file's own table entry 0 (black; the file gives its table)");

  // arc: centre (3000,3000) UOR -> (2,1) m, radius 1 m, from 90 degrees, sweep 90
  const arcs = entitiesOf(d, "ARC");
  const a1 = arcs[0];
  check(!!a1 && a1.shape.kind === "arc", "the first arc is an arc");
  if (a1 && a1.shape.kind === "arc") {
    check(near2(a1.shape.center, 2, 1) && near(a1.shape.radius, 1) && near(a1.shape.startAngle, 90) && near(a1.shape.sweepAngle, 90), `arc is centre (2,1), r 1, 90 to 180 (got ${JSON.stringify(a1.shape)})`);
    check(a1.shape.kind === "arc" && a1.shape.radiusY === undefined, "a circle has no radiusY");
  }
  // the negative sweep: from 90 going back 90 is 0 to 90 counter-clockwise
  const a2 = arcs[1];
  if (a2 && a2.shape.kind === "arc") {
    check(near(a2.shape.startAngle, 0) && near(a2.shape.sweepAngle, 90), `a clockwise arc is reversed to start 0, sweep 90 (got ${a2.shape.kind === "arc" ? a2.shape.startAngle + "/" + a2.shape.sweepAngle : "?"})`);
  } else check(false, "the second arc is an arc");

  // ellipse: centre (5000,5000) -> (4,3) m, radii 2 and 1, all round
  const ellEnt = entitiesOf(d, "ELLIPSE")[0];
  if (ellEnt && ellEnt.shape.kind === "arc") {
    check(near2(ellEnt.shape.center, 4, 3) && near(ellEnt.shape.radius, 2) && near(ellEnt.shape.radiusY ?? -1, 1) && near(ellEnt.shape.sweepAngle, 360), "ellipse is centre (4,3), radii 2 and 1, 360 degrees");
  } else check(false, "the ellipse is an arc with radiusY");

  // text: origin (4000,4000) UOR -> (3,2) m, height 1000000*6/1000 UOR -> 6 m, justification 4 is centre and centre
  const tEnt = entitiesOf(d, "TEXT")[0];
  if (tEnt && tEnt.shape.kind === "text") {
    check(tEnt.shape.text === "HI" && near2(tEnt.shape.at, 3, 2), `text "HI" at (3,2) m (got ${tEnt.shape.kind === "text" ? tEnt.shape.text : ""})`);
    check(near(tEnt.shape.height, 6), `height 1000000 UOR gives 6 m with GDAL's 6/1000 (got ${tEnt.shape.height})`);
    // ISFF: the stored origin is the text's lower left, so justification 4 (left margin, centre) is drawn from the lower left
    check(tEnt.shape.hAlign === 1 && tEnt.shape.vAlign === 5, "text is drawn from its stored lower-left corner, whatever its justification");
  } else check(false, "the text is a text entity");

  // complex chain: the header draws nothing, its two parts draw each as a line on Level 6
  const level6 = d.entities.filter((e) => e.layer === "Level 6");
  check(level6.length === 2 && level6.every((e) => e.type === "LINE"), "the complex chain's two parts draw, the header does not");

  // cell: a matrix of 2 and an origin of (5,0) m in UORs (5000): the line (0,0)-(1000,0) becomes (4,-2)-(6,-2) m
  const inC = entitiesOf(d, "LINE").find((e) => e.layer === "Level 8");
  // (the matrix is stored as whole numbers, so the scale is 2 to about 1e-5)
  const cellOk = !!inC && inC.shape.kind === "line" && near2(inC.shape.a, 4, -2) && near(inC.shape.b.x, 6, 1e-4) && near(inC.shape.b.y, -2, 1e-4);
  check(cellOk, `the cell's line is placed and scaled by 2 (got ${inC && inC.shape.kind === "line" ? JSON.stringify(inC.shape) : "none"})`);

  // the cell ends at 38 + 2 x totlength bytes: the line after it is in plan, not in the cell's frame
  const afterC = entitiesOf(d, "LINE").find((e) => e.layer === "Level 14");
  check(!!afterC && afterC.shape.kind === "line" && near2(afterC.shape.a, -1, -2) && near2(afterC.shape.b, 0, -2), `an element after the cell's extent is not scaled by the cell (got ${afterC && afterC.shape.kind === "line" ? JSON.stringify(afterC.shape) : "none"})`);

  // deleted: the line on Level 9 is not drawn at all
  check(!d.entities.some((e) => e.layer === "Level 9"), "a deleted element is not drawn");

  // point string: three points, the first at (1000,1000) UOR -> (0,-1) m, not in the cell's frame
  const pEnts = entitiesOf(d, "POINT STRING");
  check(pEnts.length === 3 && pEnts[2].shape.kind === "point", "a point string gives one point per point");
  check(pEnts.length === 3 && pEnts[0].shape.kind === "point" && near2(pEnts[0].shape.at, 0, -1), "a point after the cell is drawn without the cell's frame");

  // skipped: the dimension is counted; the tag is ignored; a shared cell definition is not skipped, its
  // elements are drawn through its instances (and it draws nothing where it sits)
  check(d.skipped["type 33"] === 1 && d.skipped["type 34"] === undefined, `dimension counted, shared cell definition not (got ${JSON.stringify(d.skipped)})`);
  check(!("type 37" in d.skipped), "a tag is not counted as skipped (it draws nothing)");
}

{
  // a colour table is absent: index 5 is the default table's entry (magenta-ish 0xff00ff)
  const d = parseDgn(file(TCB_2D, line([0, 0], [1000, 0], 2, { level: 1, colour: 5 })));
  const e = d.entities[0];
  check(!!e && e.style.color === 0xff00ff, `without a table, colour 5 is MicroStation's default (got ${e?.style.color.toString(16)})`);
}

{
  // 3D: the z of each point comes through the origin's z (3 m) and the TCB's scale; plan drops z
  const TCB_3D = tcb({ dim: 3, subs: 10, uorPerSub: 100, master: "m", sub: "mm", origin: [1, 2, 3] });
  const flatShape = pointList(6, [[0, 0, 3000], [1000, 0, 3000], [0, 1000, 3000]], 3, { level: 2 });
  const tilted = pointList(6, [[0, 0, 0], [1000, 0, 0], [1000, 0, 2000], [0, 0, 2000]], 3, { level: 3 });
  const l3 = line([0, 0, 5000], [1000, 0, 7000], 3, { level: 4 });
  const arc3 = arc3d(0, 90, 1000, 1000, [1, 0, 0, 0], [0, 0, 0], { level: 5 });
  const d = parseDgn(file(TCB_3D, flatShape, tilted, l3, arc3));
  check(d.meshes.length === 1, `one closed 3D shape with corners at different heights goes to meshes (got ${d.meshes.length})`);
  const face = d.meshes[0]?.faces[0] ?? [];
  // corners (0,0,0)->(-1,-2,-3); (1000,0,0)->(0,-2,-3); (1000,0,2000)->(0,-2,-1); (0,0,2000)->(-1,-2,-1)
  const expect = [-1, -2, -3, 0, -2, -3, 0, -2, -1, -1, -2, -1];
  check(face.length === 12 && face.every((v, i) => near(v, expect[i])), `the face's corners carry the z of the origin (got ${face.map((v) => v.toFixed(3)).join(" ")})`);
  const flat = entitiesOf(d, "SHAPE")[0];
  check(!!flat && flat.shape.kind === "polyline" && flat.shape.points.length === 3, "a flat 3D shape stays a plan polyline");
  if (flat && flat.shape.kind === "polyline") check(near2(flat.shape.points[0], -1, -2) && near2(flat.shape.points[2], -1, -1), "the flat shape is in plan with z dropped");
  const l3e = entitiesOf(d, "LINE")[0];
  check(!!l3e && l3e.shape.kind === "line" && near2(l3e.shape.a, -1, -2) && near2(l3e.shape.b, 0, -2), "a 3D line is drawn in plan, z dropped");
  check(d.skipped["type 16 (3D)"] === undefined, "a 3D arc is read, not skipped");
  check(d.mmPerUnit === 1000, "3D file in metres: 1000 mm per master unit");
}

{
  // 3D arcs, ellipses, text and cells with the origin at zero, so the numbers are the UOR ones over 1000
  const TCB0 = tcb({ dim: 3, subs: 10, uorPerSub: 100, master: "m", sub: "mm", origin: [0, 0, 0] });
  const I = [1, 0, 0, 0];
  // a circle of radius 1 m in plan at (2,3) m: the identity quaternion, so no tilt and no turn
  const flatArc = arc3d(0, 90, 1000, 1000, I, [2000, 3000, 500], { level: 1 });
  // the same circle turned 30 degrees counter-clockwise: stored as cos 15 and -sin 15 about z (DGNLib's writer)
  const c15 = Math.cos((15 * Math.PI) / 180);
  const s15 = Math.sin((15 * Math.PI) / 180);
  const turnedArc = arc3d(0, 90, 1000, 1000, [c15, 0, 0, -s15], [2000, 3000, 0], { level: 2 });
  // a tilt about x (the x axis is kept): the first point stays at x = centre + radius
  const c45 = Math.SQRT1_2;
  const tiltedArc = arc3d(0, 90, 1000, 1000, [c45, c45, 0, 0], [2000, 3000, 0], { level: 3 });
  const flatEll = ellipse3d(2000, 1000, I, [4000, 3000, 0], { level: 4 });
  const turnedText = text3d("TURNED", [2000, 3000, 0], [c15, 0, 0, -s15], 200, 6, { level: 5 });
  // a 3D cell with no matrix (DGNLib's writer): the line after it is drawn with the origin only, not flattened
  const cellNoMatrix = cellHeader3d(73, null, 5000, 0, 0, { level: 6 });
  const inCellNoMatrix = line([0, 0, 0], [1000, 0, 0], 3, { level: 6 });
  const d = parseDgn(file(TCB0, flatArc, turnedArc, tiltedArc, flatEll, turnedText, cellNoMatrix, inCellNoMatrix));

  const fa = d.entities.find((e) => e.layer === "Level 1");
  check(!!fa && fa.type === "ARC" && fa.shape.kind === "arc", "a 3D arc in plan (identity) is an arc");
  if (fa && fa.shape.kind === "arc") {
    check(near2(fa.shape.center, 2, 3) && near(fa.shape.radius, 1) && near(fa.shape.startAngle, 0) && near(fa.shape.sweepAngle, 90) && fa.shape.radiusY === undefined, `identity arc is centre (2,3), r 1, 0 to 90 (got ${JSON.stringify(fa.shape)})`);
  }
  const ta = d.entities.find((e) => e.layer === "Level 2");
  check(!!ta && ta.shape.kind === "polyline" && ta.shape.points.length >= 9, "a 3D arc turned about z is stroked in plan");
  if (ta && ta.shape.kind === "polyline") {
    // the first point is the centre plus the radius turned 30 degrees: (2 + cos 30, 3 + sin 30)
    check(near2(ta.shape.points[0], 2 + Math.cos(Math.PI / 6), 3 + Math.sin(Math.PI / 6)), `a turn of 30 degrees counter-clockwise moves the arc's start (got ${JSON.stringify(ta.shape.points[0])})`);
  }
  const tiA = d.entities.find((e) => e.layer === "Level 3");
  check(!!tiA && tiA.shape.kind === "polyline" && tiA.shape.points.length > 0 && near2(tiA.shape.points[0], 3, 3), "a tilted 3D arc keeps its x and is projected to plan");
  const ea = d.entities.find((e) => e.layer === "Level 4");
  check(!!ea && ea.type === "ELLIPSE" && ea.shape.kind === "arc" && near2(ea.shape.center, 4, 3) && near(ea.shape.radius, 2) && near(ea.shape.radiusY ?? -1, 1) && near(ea.shape.sweepAngle, 360), "a 3D ellipse in plan is an ellipse with radii 2 and 1");
  const tx = d.entities.find((e) => e.layer === "Level 5");
  check(!!tx && tx.shape.kind === "text" && near(tx.shape.rotation, 30) && near2(tx.shape.at, 2, 3) && tx.shape.hAlign === 1 && tx.shape.vAlign === 5, `a 3D text turned 30 degrees is drawn from its origin (got ${tx && tx.shape.kind === "text" ? tx.shape.rotation : "none"})`);
  const cl = d.entities.find((e) => e.layer === "Level 6");
  check(!!cl && cl.shape.kind === "line" && near2(cl.shape.a, 5, 0) && near2(cl.shape.b, 6, 0), `a zero matrix cell is taken unscaled: its line sits at the origin (got ${cl && cl.shape.kind === "line" ? JSON.stringify(cl.shape) : "none"})`);
}

{
  // a line with a sub-UOR delta (attribute A9 51): 16383/32767 of a UOR on the first point's x
  const TCB2 = tcb({ dim: 2, subs: 10, uorPerSub: 100, master: "m", sub: "mm", origin: [0, 0, 0] });
  // 64 bytes: the line's 36-byte header and points, then the attribute from byte 52 (named in byte 30)
  const withDelta = element(3, 64, { level: 1, props: 0x0800 }, (b) => {
    w32vax(b, 36, 0);
    w32vax(b, 40, 0);
    w32vax(b, 44, 1000);
    w32vax(b, 48, 0);
    w16(b, 30, (52 - 32) / 2);
    b[52] = 0xa9;
    b[53] = 0x51;
    w16(b, 54, 4);
    w16(b, 56, 0);
    w16(b, 58, 16383); // dx for point 1 (x) in 1/32767 UOR
    w16(b, 60, 0);
    w16(b, 62, 0);
  });
  const d = parseDgn(file(TCB2, withDelta));
  const e = d.entities[0];
  // point 1 (0,0) moves by 0.5 UOR -> 0.0005 m; the origin is 0; point 2 (1000,0) -> 1 m
  check(!!e && e.shape.kind === "line" && near(e.shape.a.x, 0.0005, 1e-6) && near(e.shape.b.x, 1, 1e-9), `an attribute delta moves a point by its fraction of a UOR (got ${e && e.shape.kind === "line" ? e.shape.a.x : "none"})`);
}

{
  // units: a feet master (304.8 mm) and an unknown name (counted as 1 mm and reported)
  const ft = tcb({ dim: 2, subs: 10, uorPerSub: 12, master: "ft", sub: "tf", origin: [0, 0, 0] });
  check(parseDgn(file(ft)).mmPerUnit === 304.8, "feet give 304.8 mm per master unit");
  const info = inspectDgn(file(ft));
  check(info.unitKnown && info.masterUnit === "ft" && info.subUnit === "tf" && info.uorPerMaster === 120, `inspect reports the units (got ${info.masterUnit}/${info.subUnit} ${info.uorPerMaster})`);
  const odd = tcb({ dim: 2, subs: 10, uorPerSub: 100, master: "zz", sub: "yy", origin: [0, 0, 0] });
  const oi = inspectDgn(file(odd));
  check(!oi.unitKnown && parseDgn(file(odd)).mmPerUnit === 1, "an unknown master name counts as 1 mm and is reported as unknown");
}

{
  // deleted and truncated: a last element that runs past the end is dropped, not read
  const cut = line([0, 0], [1000, 0], 2, { level: 1 });
  const bad = new Uint8Array([3, 3, 0xff, 0x7f]); // a line header claiming words past the end
  const d = parseDgn(file(TCB_2D, cut, bad));
  check(d.entities.length === 1, "a truncated last element is dropped without an error");
}

{
  // a V8 file (OLE compound file) is refused with a clear message
  const v8 = new Uint8Array(4096);
  v8.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  let msg = "";
  try {
    parseDgn(v8);
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
  }
  check(msg.includes("MicroStation V8") && msg.includes("readDgnV8"), "a V8 file is refused by the V7 reader, naming the V8 reader");
  // no TCB: not a V7 design file
  let none = "";
  try {
    parseDgn(new Uint8Array(200));
  } catch (e) {
    none = e instanceof Error ? e.message : String(e);
  }
  check(none.includes("no TCB"), "a file with no TCB is refused");
}

// ---- views and reference attachments (dgnViews.ts) ----------------------------------------------

/** Writes the TCB's view records: flags, the level words, origin and delta in UORs, the matrix and conversion. */
function tcbWithViews(
  base: Uint8Array,
  views: { v: number; flags: number; origin: number[]; delta: number[]; matrix?: number[]; levels?: number[] }[],
): Uint8Array {
  for (const view of views) {
    const o = 46 + 118 * view.v;
    w16(base, o, view.flags);
    (view.levels ?? [0, 0, 0, 0]).forEach((w, i) => w16(base, o + 2 + 2 * i, w));
    view.origin.forEach((x, i) => w32vax(base, o + 10 + 4 * i, x));
    view.delta.forEach((x, i) => w32vax(base, o + 22 + 4 * i, x));
    (view.matrix ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]).forEach((x, i) => wDouble(base, o + 34 + 8 * i, x));
    wDouble(base, o + 106, 1);
  }
  return base;
}

/** A level 11 element with the view names: a length byte and the name, then 19 bytes of numbers, per view. */
function viewNamesElement(names: string[]): Uint8Array {
  const records = names.map((n) => [n.length, ...Array.from(n, (c) => c.charCodeAt(0)), ...new Array(19).fill(0)]);
  const body = records.flat();
  return element(5, 36 + 28 + body.length, { level: 11 }, (b) => {
    body.forEach((v, i) => (b[64 + i] = v));
  });
}

/** A little-endian 32-bit integer, as the named view's origin and delta are written. */
function w32le(b: Uint8Array, o: number, v: number): void {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
  b[o + 2] = (v >>> 16) & 0xff;
  b[o + 3] = (v >>> 24) & 0xff;
}

/**
 * A named view (type 5 level 3, 89 words): its view record at byte 56, with the origin and delta as little-endian
 * longs at 66 and 78 (UORs), the matrix as nine VAX doubles at 90 and the conversion and active z after it.
 */
function namedView(opts: { flags: number; levels?: number[]; origin: number[]; delta: number[]; matrix?: number[] }): Uint8Array {
  return element(5, 182, { level: 3 }, (b) => {
    w16(b, 56, opts.flags);
    (opts.levels ?? [0, 0, 0, 0]).forEach((w, i) => w16(b, 58 + 2 * i, w));
    opts.origin.forEach((x, i) => w32le(b, 66 + 4 * i, x));
    opts.delta.forEach((x, i) => w32le(b, 78 + 4 * i, x));
    (opts.matrix ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]).forEach((x, i) => wDouble(b, 90 + 8 * i, x));
    wDouble(b, 162, 1);
  });
}

/** A reference attachment (type 5 level 9, or type 66 level 5 with `type66`): its names, origins, clip and matrix as ISFF lays them out. */
function attachment(
  file: string,
  opts: {
    num: number;
    logical?: string;
    desc?: string;
    refOrigin?: number[];
    masterOrigin?: number[];
    clip?: number[][];
    type66?: boolean;
    /** the eight display words (disp_flags) and the eight level groups (lev_flags) and the level symbology mask */
    disp?: number[];
    lev?: number[][];
    levSym?: number;
  },
): Uint8Array {
  const clip = opts.clip ?? [
    [-2147483647, -2147483647],
    [2147483647, -2147483647],
    [2147483647, 2147483647],
    [-2147483647, 2147483647],
    [-2147483647, -2147483647],
  ];
  return element(opts.type66 ? 66 : 5, 494 + 8 * clip.length, { level: opts.type66 ? 5 : 9 }, (b) => {
    w16(b, 36, file.length);
    for (let i = 0; i < file.length; i++) b[38 + i] = file.charCodeAt(i);
    b[103] = opts.num;
    w16(b, 104, 0x76);
    w16(b, 106, 2);
    wDouble(b, 200, 1);
    wDouble(b, 224, 1);
    wDouble(b, 272, 1);
    (opts.refOrigin ?? [0, 0, 0]).forEach((x, i) => w32vax(b, 188 + 4 * i, x));
    (opts.masterOrigin ?? [0, 0, 0]).forEach((x, i) => w32vax(b, 280 + 4 * i, x));
    w16(b, 292, opts.logical?.length ?? 0);
    for (let i = 0; i < (opts.logical?.length ?? 0); i++) b[294 + i] = opts.logical!.charCodeAt(i);
    w16(b, 316, opts.desc?.length ?? 0);
    for (let i = 0; i < (opts.desc?.length ?? 0); i++) b[318 + i] = opts.desc!.charCodeAt(i);
    w32vax(b, 488, 2147483647);
    w16(b, 492, clip.length);
    clip.forEach(([x, y], i) => {
      w32vax(b, 494 + 8 * i, x);
      w32vax(b, 494 + 8 * i + 4, y);
    });
    (opts.disp ?? []).forEach((w, g) => w16(b, 108 + 2 * g, w));
    (opts.lev ?? []).forEach((group, g) => group.forEach((w, i) => w16(b, 124 + 8 * g + 2 * i, w)));
    if (opts.levSym !== undefined) w16(b, 360, opts.levSym);
  });
}

/** Whether a point is inside a saved view's box: the view's origin is its lower left corner (its right, up and eye axes). */
function insideView(v: MeshView, p: number[]): boolean {
  const hx = v.frustum.right;
  const hy = v.frustum.top;
  const t = v.target ?? [0, 0, 0];
  const origin = [0, 1, 2].map((i) => t[i] - hx * v.right[i] - hy * v.up[i]);
  const q = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
  const along = (a: readonly number[]): number => q[0] * a[0] + q[1] * a[1] + q[2] * a[2];
  return along(v.right) >= -1e-6 && along(v.right) <= 2 * hx + 1e-6 && along(v.up) >= -1e-6 && along(v.up) <= 2 * hy + 1e-6;
}

{
  // a 2D TCB: view 0 is on, 1 is off, 2 has a matrix that is not a rotation, 3 is on with a 2D origin set at 0.
  const base = tcb({ dim: 2, subs: 10, uorPerSub: 100, master: "m", sub: "mm", origin: [1, 2, 0] });
  const names = viewNamesElement(["View One", "View Two", "Third"]);
  const views = tcbWithViews(base, [
    { v: 0, flags: 0x0080, origin: [1000, 2000, 0], delta: [10000, 6000, 0], matrix: [1, 0, 0, 1] },
    { v: 1, flags: 0x0000, origin: [1000, 2000, 0], delta: [10000, 6000, 0], matrix: [1, 0, 0, 1] },
    { v: 2, flags: 0x0080, origin: [1000, 2000, 0], delta: [10000, 6000, 0], matrix: [2, 0, 0, 1] },
  ]);
  const d = parseDgn(file(views, names));
  const vs = d.views ?? [];
  check(vs.length === 1,"a 2D TCB gives one saved view: the on view with a box and axes (the off one and the non-rotation one are left out)");
  const v = vs[0];
  check(v?.name === "View One", "the view takes its name from the level 11 element");
  check(v && near(v.frustum.right, 5000, 1e-6) && near(v.frustum.top, 3000, 1e-6), "the view's frustum is its box about its centre, in millimetres (10 m by 6 m)");
  check(v && near(v.target![0], 5000) && near(v.target![1], 3000) && near(v.target![2], 0), "the view looks at the centre of its box, drawn frame (the TCB's global origin is taken off)");
  check(v && near(v.direction[2], -1) && near(v.up[1], 1) && near(v.right[0], 1), "a plan view looks down along -z with +y up and +x right");
  check(v && near(v.location[2], 10000) && near(v.frustum.near, 0), "the eye sits beyond the box on its eye axis, and the parallel frustum has no near distance");
  // a view's corner: the drawn point at the view's origin is at its lower left corner
  check(v !== undefined && insideView(v, [0, 0, 0]) && !insideView(v, [10001, 0, 0]), "the box runs from the view origin (drawn 0, 0) to its far corner (10 m, 6 m)");
}

{
  // a 3D TCB with a front view: rows are the right, up and toward-the-eye axes, so the view looks along +y
  const base = tcb({ dim: 3, subs: 10, uorPerSub: 100, master: "m", sub: "mm", origin: [0, 0, 0] });
  const views = tcbWithViews(base, [
    { v: 4, flags: 0x0080, origin: [0, 0, 0], delta: [4000, 3000, 2000], matrix: [1, 0, 0, 0, 0, 1, 0, -1, 0] },
    { v: 5, flags: 0x0080, origin: [0, 0, 0], delta: [4000, 3000, 2000], matrix: [1, 0, 0, 0, 0, 1, 0, 1, 0] },
  ]);
  const d = parseDgn(file(base, views));
  const vs = d.views ?? [];
  // view 5's matrix has a determinant of -1 (a mirror), so it is not a camera and is left out
  check(vs.length === 1 && vs[0].name === "View 5", "a 3D view with a mirrored matrix is not a camera; the front view is kept, named by its TCB place");
  const f = vs[0];
  check(f !== undefined && near(f.direction[1], 1) && near(f.up[2], 1) && near(f.right[0], 1), "a front view looks along +y with z up and x to the right (the rows of its matrix)");
  check(f !== undefined && near(f.frustum.right, 2000) && near(f.frustum.top, 1500) && near(f.target![2], 1500), "the front view's box is 4 by 3 by 2 m, its centre 1 m up");
}

{
  // a view's level mask: bit n − 1 is level n. View 0 has level 2 off (word 0 is 0xfffd, bit 1) and level 1 on; view 1
  // has level 1 off (0xfffe, bit 0). The file uses levels 0 to 3, and level 0 has no bit, so it never gets a class.
  const base = tcb({ dim: 2, subs: 10, uorPerSub: 100, master: "m", sub: "mm", origin: [0, 0, 0] });
  const masked = tcbWithViews(base, [
    { v: 0, flags: 0x0080, origin: [0, 0, 0], delta: [10000, 6000, 0], matrix: [1, 0, 0, 1], levels: [0xfffd, 0xffff, 0x7fff, 0xffff] },
    { v: 1, flags: 0x0080, origin: [0, 0, 0], delta: [10000, 6000, 0], matrix: [1, 0, 0, 1], levels: [0xfffe, 0xffff, 0xffff, 0xffff] },
  ]);
  const lv = (n: number): Uint8Array => line([0, 0], [1000, 0], 2, { level: n });
  const dm = parseDgn(file(masked, lv(0), lv(1), lv(2), lv(3)));
  const [m0, m1] = dm.views ?? [];
  check(m0?.classes?.["Level 2"] === "hidden" && m0?.classes?.["Level 1"] === "visible" && m0?.classes?.["Level 3"] === "visible", "a view with bit 1 off hides level 2 and shows levels 1 and 3 (its classes are Level n, from the mask's bit n − 1)");
  check(m1?.classes?.["Level 1"] === "hidden" && m1?.classes?.["Level 2"] === "visible", "a view with bit 0 off hides level 1 (the first bit is level 1, not level 0)");
  check(m0 !== undefined && !("Level 0" in (m0.classes ?? {})) && Object.keys(m0.classes ?? {}).length === 3, "level 0 has no mask bit and gets no class; only the levels the file uses are named");
  const levelsOf = (v: { classes?: Record<string, string> } | undefined): string => Object.keys(v?.classes ?? {}).sort().join(",");
  check(levelsOf(m1) === "Level 1,Level 2,Level 3", "every used level 1 to 3 is in each view's classes, and none is left out");
}

{
  // level symbology (type 10): the flags word 12 (0x8005 takes the colour only), and words 14 to 76, one per level 1 to 63.
  // It is drawn only when every saved view that shows has the lev_symb bit (0x0400) on.
  const levelElem = (flags: number, words: Record<number, number>): Uint8Array =>
    element(10, 156, { level: 0 }, (b) => {
      w16(b, 24, flags);
      for (const [level, word] of Object.entries(words)) w16(b, 2 * (13 + Number(level)), word);
    });
  const levelWord = (colour: number, weight: number, style: number): number => ((colour & 0xff) << 8) | ((weight & 31) << 3) | (style & 7);
  const withView = (flags: number[]): Uint8Array =>
    tcbWithViews(
      tcb({ dim: 2, subs: 10, uorPerSub: 100, master: "m", sub: "mm", origin: [0, 0, 0] }),
      flags.map((f, v) => ({ v, flags: 0x0080 | f, origin: [0, 0, 0], delta: [10000, 6000, 0], matrix: [1, 0, 0, 1] })),
    );
  const probe = [10, 7, 0, 9].map((colour) => line([0, 0], [1000, 0], 2, { level: 9, colour }));
  const withSymb = levelElem(0x8005, { 3: levelWord(10, 5, 2), 4: levelWord(7, 6, 3) });
  const drawn = [line([0, 0], [1000, 0], 2, { level: 3, colour: 0, weight: 0, style: 0 }), line([0, 0], [1000, 0], 2, { level: 4, colour: 1, weight: 3, style: 0 }), line([0, 0], [1000, 0], 2, { level: 5, colour: 9, weight: 4, style: 0 })];
  const colourOf = (d: DxfDrawing, layer: string): number | null | undefined => d.entities.find((e) => e.layer === layer)?.style.color;
  const weightOf = (d: DxfDrawing, layer: string): number | null | undefined => d.entities.find((e) => e.layer === layer)?.style.weight;
  // the colours the probe lines give at level 9 (no symbology there) are the reference for each colour index
  const reference = parseDgn(file(withView([0x0400]), ...probe));
  const ref10 = reference.entities.filter((e) => e.layer === "Level 9")[0].style.color;
  const ref7 = reference.entities.filter((e) => e.layer === "Level 9")[1].style.color;
  const ref0 = reference.entities.filter((e) => e.layer === "Level 9")[2].style.color;
  const ref9 = reference.entities.filter((e) => e.layer === "Level 9")[3].style.color;
  const on = parseDgn(file(withView([0x0400]), withSymb, ...drawn));  check(colourOf(on, "Level 3") === ref10 && weightOf(on, "Level 3") !== undefined && near(weightOf(on, "Level 3")!, 0.15, 1e-9), "with the view's level symbology on, level 3 takes its level word's colour (10); its own weight 0 stays, because 0x8005 takes the colour only");
  check(colourOf(on, "Level 4") === ref7 && near(weightOf(on, "Level 4")!, 0.6, 1e-9), "level 4 takes colour 7 from its word and keeps its own weight (3 steps, 0.6 mm)");
  check(colourOf(on, "Level 5") === ref9 && near(weightOf(on, "Level 5")!, 0.75, 1e-9), "a level with a zero word keeps its element's colour (9) and weight (4 steps)");
  const off = parseDgn(file(withView([0x0000]), withSymb, ...drawn));
  check(colourOf(off, "Level 3") === ref0 && near(weightOf(off, "Level 3")!, 0.15, 1e-9), "with the bit clear the element draws with its own symbology (colour 0), not its level's");
  const mixed = parseDgn(file(withView([0x0400, 0x0000]), withSymb, ...drawn));
  check(colourOf(mixed, "Level 3") === ref0, "a drawing where one kept view has level symbology off takes none of it");
  const allComponents = parseDgn(file(withView([0x0400]), levelElem(0x0000, { 3: levelWord(10, 5, 2) }), ...drawn));
  const last = parseDgn(file(withView([0x0400]), levelElem(0x8005, { 63: levelWord(7, 0, 0) }), line([0, 0], [1000, 0], 2, { level: 63, colour: 0 })));
  check(colourOf(last, "Level 63") === ref7, "level 63's word is word 76, the last level word (word 77 is not a level's)");
  check(colourOf(allComponents, "Level 3") === ref10 && near(weightOf(allComponents, "Level 3")!, 6 * 0.15, 1e-9), "with the flags' high bit clear every component comes from the level word (colour 10, weight 5 is 6 steps)");
}

{
  // reference attachments: the file, the logical name, the origins, the matrix and the clip are read; each is counted once
  const att1 = attachment("0115.dgn", { num: 1, logical: "0115", refOrigin: [5, 6, 0], masterOrigin: [5, 6, 0] });
  const att2 = attachment("j:\\quads\\1546.dgn", { num: 2, desc: "Quad", type66: true, clip: Array.from({ length: 19 }, (_, i) => [i, -i]) });
  const short = element(5, 60, { level: 9 }, () => {});
  const d = parseDgn(file(TCB_2D, att1, att2, short));
  check(d.skipped["DGN reference attachment"] === 2, "two reference attachments are counted as skipped, not drawn or made into xrefs");
  check(d.skipped["DGN reference attachment (short)"] === 1, "an attachment too short to hold its fixed part is counted as damaged");
  check(d.xrefs.length === 0, "reference attachments are not xrefs (an xref would ask for its file on import)");
  const { attachments, damaged } = attachmentsOf(file(TCB_2D, att1, att2, short), scan(file(TCB_2D, att1, att2, short)));
  check(damaged === 1 && attachments.length === 2, "attachmentsOf lists the two readable attachments and counts the damaged one");
  check(attachments[0].file === "0115.dgn" && attachments[0].logicalName === "0115" && attachments[0].number === 1, "an attachment gives its file name, logical name and number");
  check(attachments[0].refOrigin[0] === 5 && attachments[0].masterOrigin[1] === 6 && !attachments[0].clipped, "its origins are in UORs and it is unclipped when its clip is the whole range");
  check(attachments[0].conversion === 1 && attachments[0].twoD && attachments[0].matrix[0] === 1 && attachments[0].matrix[4] === 1 && attachments[0].matrix[1] === 0, "its conversion is 1 and its 2D matrix is the identity");
  check(attachments[1].file === "j:\\quads\\1546.dgn" && attachments[1].elementType === 66 && attachments[1].clipped && attachments[1].clip.length === 19, "a type 66 attachment is read the same way, its file name a Windows path, and its 19-point clip is clipped");
  check(attachments[1].description === "Quad", "the description is read");
}

{
  // named views (type 5 level 3): the view record at byte 56, origin and delta as little-endian longs, read with the TCB frame
  const frame = { dimension: 2 as const, uorPerMaster: 1000, origin: [1, 2, 0] as [number, number, number] };
  // a 2D view stores its matrix as a, b, c, d (the first four doubles): 1, 0, 0, 1 is the identity
  const plan = [1, 0, 0, 1, 0, 0, 0, 0, 1];
  const on = namedView({ flags: 0x80, levels: [0x0005, 0, 0, 0], origin: [4000, 7000, 0], delta: [6000, 3000, 0], matrix: plan });
  const off = namedView({ flags: 0x00, origin: [0, 0, 0], delta: [1000, 1000, 0], matrix: plan });
  const short = element(5, 60, { level: 3 }, () => {});
  const deleted = element(5, 182, { level: 3, deleted: true }, () => {});
  const bytes = file(TCB_2D, on, off, short, deleted);
  const { views, damaged } = namedViewsOf(bytes, scan(bytes), frame);
  check(views.length === 2 && damaged === 1, "two named views are read and a short one counted as damaged; a deleted one is left out");
  const v = views[0];
  check(v !== undefined && v.on && views[1].on === false, "a named view's on flag is bit 0x80 of its flags word");
  check(v !== undefined && near(v.origin[0], 3) && near(v.origin[1], 5) && near(v.origin[2], 0), "its origin is read as little-endian longs in UORs, the global origin taken off (3, 5 master)");
  check(v !== undefined && near(v.delta[0], 6) && near(v.delta[1], 3), "its delta runs to the far corner in master units (6 by 3)");
  check(v !== undefined && v.levels.join(",") === "1,3" && v.levelWords[0] === 5, "its level words give the levels it has on, bit n − 1 for level n (levels 1 and 3)");
  check(v !== undefined && near(v.matrix[0], 1) && near(v.matrix[4], 1) && near(v.matrix[8], 1), "its matrix is read as nine VAX doubles, identity here");
  // a named view is not offered as a saved view yet (see docs/formats/dgn.md): the drawing's views are the TCB's only
  const d = parseDgn(bytes);
  check((d.views ?? []).length === 0, "a named view is not a saved view yet: the TCB has none on, and the named view adds none");
}

{
  // reference attachments: the display options, the eight display words and the eight level groups are kept as stored
  const disp = [0x809c, 0x001c, 0x809c, 0x001c, 0x809c, 0x001c, 0x001c, 0x001c];
  const lev = [[0xffe2, 0xffff, 0xffff, 0xffff], [0, 0, 0, 0x8000], [0xce7f, 0xf7df, 0x3f4f, 0xffff], [0x000b, 0, 0, 0x9000], [0x0e0b, 0x004a, 0x0800, 0x8000], [0x000b, 0, 0, 0x9000], [0x000b, 0, 0, 0x9000], [0x000b, 0, 0, 0x9000]];
  const att = attachment("1232.dgn", { num: 3, disp, lev, levSym: 0x0005 });
  const hidden = attachment("hidden.dgn", { num: 4 });
  const bytes = file(TCB_2D, att, hidden);
  const { attachments } = attachmentsOf(bytes, scan(bytes));
  const a = attachments[0];
  check(a !== undefined && a.displayed && a.fileDisplayOptions === 0x0002 && a.fileBuilderOptions === 0x0076, "an attachment's file displayer option bit 1 gives displayed, and its file builder options are kept as stored");
  check(a !== undefined && a.displayWords.join(",") === disp.join(",") && a.displayWords.length === 8, "its eight display words are kept as stored, in file order");
  check(a !== undefined && a.levelGroups[2].join(",") === lev[2].join(",") && a.levelGroups.length === 8, "its eight level groups are kept as stored, each four words (a 64-bit mask)");
  check(a !== undefined && a.levelSymbologyMask === 0x0005, "its level symbology enable mask is kept as stored");
  check(attachments[1] !== undefined && attachments[1].displayed && attachments[1].levelSymbologyMask === 0 && attachments[1].levelGroups.every((g) => g.every((w) => w === 0)), "an attachment with no levels or display words set reads them as zero");
}

// ---- B-spline curves (27 header, 26 knots, 21 poles, 28 weights), built in code -------------------

/** A curve header: flags (order less two, bit 6 rational, bit 7 closed), pole and knot counts, and its range block. */
function bsplineHeader(flags: number, poles: number[][], knotCount: number, sym: Sym): Uint8Array {
  return element(27, 46, sym, (b) => {
    // the range block: the control polygon's bounds, stored with the sign bit flipped (as the files do)
    const xs = poles.map((p) => p[0]);
    const ys = poles.map((p) => p[1]);
    const bias = 2 ** 31;
    w32vax(b, 4, Math.min(...xs) + bias);
    w32vax(b, 8, Math.min(...ys) + bias);
    w32vax(b, 16, Math.max(...xs) + bias);
    w32vax(b, 20, Math.max(...ys) + bias);
    w16(b, 40, flags);
    w16(b, 42, poles.length);
    w16(b, 44, knotCount);
  });
}

/** Interior knots (0 to 1) as the integers over 2^31 - 1 that the knot element holds. */
function knotElement(knots: number[], sym: Sym): Uint8Array {
  return element(26, 36 + 4 * knots.length, { ...sym, complex: true }, (b) => {
    knots.forEach((k, i) => w32vax(b, 36 + 4 * i, Math.round(k * (2 ** 31 - 1))));
  });
}

/** Weights, one per pole, over 2^31 - 1 as the knots are. */
function weightElement(weights: number[], sym: Sym): Uint8Array {
  return element(28, 36 + 4 * weights.length, { ...sym, complex: true }, (b) => {
    weights.forEach((w, i) => w32vax(b, 36 + 4 * i, Math.round(w * (2 ** 31 - 1))));
  });
}

/** The pole element: a line string's layout, complex, so it belongs to the header before it. */
function poleElement(poles: number[][], sym: Sym): Uint8Array {
  return pointList(21, poles, 2, { ...sym, complex: true });
}

const CUBIC_POLES = [[0, 0], [1000, 3000], [2000, -1000], [3000, 2000], [4000, 0]];

{
  // a clamped cubic over five poles with one interior knot at 0.5: it starts on the first pole and ends
  // on the last, and every point of it lies within the poles' bounds. In master units (1000 UORs to the
  // master, origin (1, 2)) the first pole is (-1, -2) and the last (3, -2); the poles' y runs from -3 to 1.
  const clamped = file(TCB_2D, bsplineHeader(0x02, CUBIC_POLES, 1, { level: 6 }), knotElement([0.5], { level: 6 }), poleElement(CUBIC_POLES, { level: 6 }));
  const d = parseDgn(clamped);
  const curves = entitiesOf(d, "B-SPLINE CURVE");
  check(curves.length === 1 && curves[0].shape.kind === "polyline", "a B-spline curve is drawn as one polyline");
  const pts = curves[0].shape.kind === "polyline" ? curves[0].shape.points : [];
  check(pts.length > 20 && near2(pts[0], -1, -2) && near2(pts[pts.length - 1], 3, -2), "the clamped curve starts on its first pole and ends on its last");
  check(pts.every((p) => p.x >= -1 - 1e-6 && p.x <= 3 + 1e-6 && p.y >= -3 - 1e-6 && p.y <= 1 + 1e-6), "every point of the clamped curve lies within the control polygon's bounds");
  check(d.skipped["BSPLINE POLE"] === undefined && entitiesOf(d, "BSPLINE POLE").length === 0, "the pole element of a curve is not drawn on its own");
}
{
  // the same curve with every weight 0.5 is the same curve: rational weights of one value cancel out
  const half = Array(5).fill(0.5);
  const plain = parseDgn(file(TCB_2D, bsplineHeader(0x02, CUBIC_POLES, 1, { level: 6 }), knotElement([0.5], { level: 6 }), poleElement(CUBIC_POLES, { level: 6 })));
  const rational = parseDgn(file(TCB_2D, bsplineHeader(0x02 | 0x40, CUBIC_POLES, 1, { level: 6 }), knotElement([0.5], { level: 6 }), poleElement(CUBIC_POLES, { level: 6 }), weightElement(half, { level: 6 })));
  const a = entitiesOf(plain, "B-SPLINE CURVE")[0];
  const b = entitiesOf(rational, "B-SPLINE CURVE")[0];
  const pa = a && a.shape.kind === "polyline" ? a.shape.points : [];
  const pb = b && b.shape.kind === "polyline" ? b.shape.points : [];
  const same = pa.length > 0 && pa.length === pb.length && pa.every((p, i) => near(p.x, pb[i].x, 1e-6) && near(p.y, pb[i].y, 1e-6));
  check(same, "a rational curve with equal weights draws the same points as the plain curve");
}
{
  // no stored knots: a uniform curve, clamped, so it starts on its first pole and ends on its last
  const uniform = parseDgn(file(TCB_2D, bsplineHeader(0x02, CUBIC_POLES, 0, { level: 6 }), poleElement(CUBIC_POLES, { level: 6 })));
  const u = entitiesOf(uniform, "B-SPLINE CURVE")[0];
  const up = u && u.shape.kind === "polyline" ? u.shape.points : [];
  check(up.length > 0 && near2(up[0], -1, -2) && near2(up[up.length - 1], 3, -2), "a uniform open curve (no stored knots) is clamped: it starts on its first pole and ends on its last");
  // five poles of order 4 make two spans, so its one interior knot is evenly at 0.5: the stored-knot curve above
  const stored = entitiesOf(parseDgn(file(TCB_2D, bsplineHeader(0x02, CUBIC_POLES, 1, { level: 6 }), knotElement([0.5], { level: 6 }), poleElement(CUBIC_POLES, { level: 6 }))), "B-SPLINE CURVE")[0];
  const sp = stored && stored.shape.kind === "polyline" ? stored.shape.points : [];
  check(sp.length === up.length && sp.every((p, i) => near(p.x, up[i].x, 1e-6) && near(p.y, up[i].y, 1e-6)), "its interior knots are evenly spaced: it is the curve with its one interior knot stored at 0.5");
}
{
  // refusals are counted, not drawn: a pole count that disagrees with the header, and a closed curve with stored knots
  const short = parseDgn(file(TCB_2D, bsplineHeader(0x02, [[0, 0], [1000, 3000], [2000, -1000], [3000, 2000], [4000, 0], [5000, 0]], 1, { level: 6 }), knotElement([0.5], { level: 6 }), poleElement(CUBIC_POLES, { level: 6 })));
  check(entitiesOf(short, "B-SPLINE CURVE").length === 0 && short.skipped["B-spline curve (pole count disagrees with the header)"] === 1, "a curve whose pole count disagrees with its header is counted as skipped");
  const closedKnots = parseDgn(file(TCB_2D, bsplineHeader(0x02 | 0x80, CUBIC_POLES, 1, { level: 6 }), knotElement([0.5], { level: 6 }), poleElement(CUBIC_POLES, { level: 6 })));
  check(entitiesOf(closedKnots, "B-SPLINE CURVE").length === 0 && closedKnots.skipped["B-spline curve (closed non-uniform curve (not read))"] === 1, "a closed curve with stored knots is counted as not read");
}

// ---- surface and solid headers (18, 19): the header draws nothing, its boundary elements draw as usual ----

{
  const TCB3 = tcb({ dim: 3, subs: 10, uorPerSub: 100, master: "m", sub: "mm", origin: [0, 0, 0] });
  // a solid header: 90 bytes, totlength at 36 (words after byte 38), numelems at 38, surface type at 40, boundary count at 41
  const kids = [line([0, 0, 0], [1000, 0, 0], 3, { level: 10, complex: true }), line([0, 0, 0], [0, 1000, 0], 3, { level: 10, complex: true })];
  const kidBytes = kids.reduce((n, k) => n + k.length, 0);
  const solid = element(19, 90, { level: 10 }, (b) => {
    w16(b, 36, (90 - 38 + kidBytes) / 2);
    w16(b, 38, kids.length);
    b[40] = 0;
    b[41] = 0;
  });
  const d = parseDgn(file(TCB3, solid, ...kids));
  check(d.skipped["type 19"] === undefined, "a solid header (19) is not counted as skipped");
  check(entitiesOf(d, "LINE").length === 2, `a solid's boundary elements are drawn as ordinary elements (got ${entitiesOf(d, "LINE").length})`);
  const deleted = parseDgn(file(TCB3, element(19, 90, { level: 10, deleted: true }, (b) => { w16(b, 36, (90 - 38 + kidBytes) / 2); w16(b, 38, 2); }), ...kids.map((k) => { const c = k.slice(); c[1] |= 0x80; return c; })));
  check(entitiesOf(deleted, "LINE").length === 0, "a deleted solid header and its boundary elements draw nothing");
}

// ---- real files, when a folder is given ----------------------------------------------------------

const samples = process.env.DGN_SAMPLES;
if (samples) {
  const gdal: Record<string, number> = process.env.DGN_GDAL_COUNTS
    ? JSON.parse(readFileSync(process.env.DGN_GDAL_COUNTS, "utf8"))
    : {};
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) return walk(p);
      return /\.(dgn|cel)$/i.test(n) ? [p] : [];
    });
  for (const file of walk(samples).sort()) {
    const name = file.split("/").pop() ?? file;
    const bytes = new Uint8Array(readFileSync(file));
    try {
      const info = inspectDgn(bytes);
      const d = parseDgn(bytes);
      const byType = Object.entries(info.countByType).map(([t, n]) => `${t}:${n}`).join(" ");
      const outBy: Record<string, number> = {};
      for (const e of d.entities) outBy[e.type] = (outBy[e.type] ?? 0) + 1;
      const out = Object.entries(outBy).map(([t, n]) => `${t}:${n}`).join(" ");
      const skip = JSON.stringify(d.skipped);
      const g = gdal[name];
      const match = g === undefined ? "gdal count not given" : `gdal ${g} ${g === d.entities.length ? "match" : "DIFFER"}`;
      console.log(
        `row ${name} | ${info.version} ${info.dimension}D | units ${info.masterUnit}/${info.subUnit} ${info.uorPerMaster} uor, ${info.mmPerMaster} mm${info.unitKnown ? "" : " (unknown)"} | colour table ${info.ownColorTable ? "file" : "default"} | elements ${info.elementCount} [${byType}] | entities ${d.entities.length} [${out}] meshes ${d.meshes.length} | skipped ${skip} | ${match}`,
      );
    } catch (e) {
      console.log(`row ${name} | ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

if (samples) {
  // every B-spline curve header in the folder, read and checked against its own data: the range block is
  // its control polygon's bounds (within 2 UOR: the writers round the poles), every sampled point lies in
  // those bounds, and a clamped curve starts and ends on its first and last poles
  const tally = { curves: 0, read: 0, refused: 0, rangeOk: 0, largestGap: 0, inside: 0, clamped: 0, clampedOk: 0, poleJoins: 0, drawnJoins: 0 };
  const refusals: Record<string, number> = {};
  const walkFiles = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) return walkFiles(p);
      return /\.dgn$/i.test(n) ? [p] : [];
    });
  for (const file of walkFiles(samples).sort()) {
    const bytes = new Uint8Array(readFileSync(file));
    if (bytes[0] === 0xd0) continue; // V8 compound files are read by dgnV8.ts
    let els;
    try {
      els = scan(bytes);
    } catch {
      continue;
    }
    // each open curve's end poles and drawn ends, to see that curves which share a pole meet where they are drawn
    const ends: { firstPole: number[]; lastPole: number[]; first: number[]; last: number[] }[] = [];
    for (let i = 0; i < els.length; i++) {
      const header = els[i];
      if (header.type !== 27 || header.deleted) continue;
      tally.curves++;
      let knot: (typeof els)[number] | null = null;
      let pole: (typeof els)[number] | null = null;
      let weight: (typeof els)[number] | null = null;
      for (let j = i + 1; j < els.length && els[j].complex && !els[j].deleted; j++) {
        const k = els[j];
        if (k.type === 26 && knot === null && pole === null) knot = k;
        else if (k.type === 21 && pole === null) pole = k;
        else if (k.type === 28 && pole !== null && weight === null) weight = k;
        else break;
      }
      if (pole === null) {
        tally.refused++;
        refusals["no pole element"] = (refusals["no pole element"] ?? 0) + 1;
        continue;
      }
      const curve = readBsplineCurve(bytes, header, { pole, knot, weight }, 2);
      if (typeof curve === "string") {
        tally.refused++;
        refusals[curve] = (refusals[curve] ?? 0) + 1;
        continue;
      }
      tally.read++;
      const P = curve.poles;
      const lo = [Math.min(...P.map((p) => p[0])), Math.min(...P.map((p) => p[1]))];
      const hi = [Math.max(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1]))];
      const off = (v: number): number => (v + 2 ** 31) | 0;
      const range = [off(vax32(bytes, header.at + 4)), off(vax32(bytes, header.at + 8)), off(vax32(bytes, header.at + 16)), off(vax32(bytes, header.at + 20))];
      const gap = Math.max(Math.abs(range[0] - lo[0]), Math.abs(range[1] - lo[1]), Math.abs(range[2] - hi[0]), Math.abs(range[3] - hi[1]));
      tally.largestGap = Math.max(tally.largestGap, gap);
      if (gap <= 2) tally.rangeOk++;
      const S = sampleBspline(curve);
      if (S.every((s) => s[0] >= lo[0] - 2 && s[0] <= hi[0] + 2 && s[1] >= lo[1] - 2 && s[1] <= hi[1] + 2)) tally.inside++;
      const clampedKnots = !curve.closed && curve.knots.length > 0 && curve.knots[0] === 0 && curve.knots[curve.degree] === 0 && curve.knots[P.length] === 1;
      if (clampedKnots) {
        tally.clamped++;
        const a = S[0];
        const z = S[S.length - 1];
        if (Math.abs(a[0] - P[0][0]) < 2 && Math.abs(a[1] - P[0][1]) < 2 && Math.abs(z[0] - P[P.length - 1][0]) < 2 && Math.abs(z[1] - P[P.length - 1][1]) < 2) tally.clampedOk++;
      }
      if (!curve.closed) ends.push({ firstPole: P[0], lastPole: P[P.length - 1], first: S[0], last: S[S.length - 1] });
    }
    const near2d = (a: readonly number[], b: readonly number[]): boolean => Math.abs(a[0] - b[0]) < 2 && Math.abs(a[1] - b[1]) < 2;
    for (const e of ends) {
      const next = ends.find((o) => o !== e && o.firstPole[0] === e.lastPole[0] && o.firstPole[1] === e.lastPole[1]);
      if (!next) continue;
      tally.poleJoins++;
      if (near2d(e.last, next.first)) tally.drawnJoins++;
    }
  }
  check(tally.rangeOk === tally.read, `every sampled curve's range block is its control polygon within 2 UOR (${tally.rangeOk} of ${tally.read}, largest gap ${tally.largestGap} UOR)`);
  check(tally.inside === tally.read, `every sampled point of every curve lies within its control polygon (${tally.inside} of ${tally.read})`);
  check(tally.clampedOk === tally.clamped, `every clamped curve starts and ends on its end poles (${tally.clampedOk} of ${tally.clamped})`);
  check(tally.drawnJoins === tally.poleJoins, `curves whose last pole is another's first meet there as drawn (${tally.drawnJoins} of ${tally.poleJoins})`);
  console.log(`curves ${tally.curves}: read ${tally.read}, refused ${tally.refused} ${JSON.stringify(refusals)}`);
}

console.log(failures === 0 ? "all dgn checks passed" : `${failures} dgn check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
