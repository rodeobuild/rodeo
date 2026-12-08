// Checks clipped block references (XCLIP) in the DXF reader under Node. Run from web/:
//   npx tsx packages/dxf/src/xclip.check.ts
// A block holds a long line, an open polyline that runs far out, a circle inside, a circle across the
// boundary, two texts and a filled square across it. It is inserted turned a quarter, scaled and off
// its base point, clipped to the square 0..100 of the block; again with the boundary in a moved frame;
// once with clipping off, once inverted, and once not clipped at all. The DWG side decodes the same
// groups and is checked against the public samples' DXF twins by dwg.check.ts (DWG_SAMPLES).

import { writeFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx/types";
import { parseDxf, type DxfEntity } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const lines = (pairs: readonly (readonly [number, string | number])[]): string => pairs.map(([c, v]) => `${c}\n${v}`).join("\n");

/** The insert: at (1000, 2000), scale 2, a quarter turn, base point (10, 10). */
const AT = { x: 1000, y: 2000 };
const SCALE = 2;
const BASE = { x: 10, y: 10 };
/** A block point placed by the insert. */
function place(p: Pt): Pt {
  const x = (p.x - BASE.x) * SCALE;
  const y = (p.y - BASE.y) * SCALE;
  return { x: AT.x - y, y: AT.y + x };
}
/** The inverse of the insert as twelve 40s, three rows of x, y, z and the move: world to block. */
function inverseInsert(): number[] {
  // block = base + (1/s) R⁻¹ (world - at), R⁻¹ of a quarter turn being (x, y) -> (y, -x)
  const k = 1 / SCALE;
  return [0, k, 0, BASE.x - k * AT.y, -k, 0, 0, BASE.y + k * AT.x, 0, 0, 1, 0];
}

function filter(handle: string, corners: readonly Pt[], frame: Pt, enabled: number, xdic = ""): string {
  const shift = [1, 0, 0, frame.x, 0, 1, 0, frame.y, 0, 0, 1, 0];
  return lines([
    [0, "SPATIAL_FILTER"],
    [5, handle],
    ...(xdic ? ([[102, "{ACAD_XDICTIONARY"], [360, xdic], [102, "}"]] as const) : []),
    [100, "AcDbFilter"],
    [100, "AcDbSpatialFilter"],
    [70, corners.length],
    ...corners.flatMap((p): [number, number][] => [[10, p.x + frame.x], [20, p.y + frame.y]]),
    [210, 0], [220, 0], [230, 1],
    [11, 0], [21, 0], [31, 0],
    [71, enabled],
    [72, 0],
    [73, 0],
    ...inverseInsert().map((v): [number, number] => [40, v]),
    ...shift.map((v): [number, number] => [40, v]),
  ]);
}

function insert(handle: string, layer: string, xdic: string): string {
  return lines([
    [0, "INSERT"],
    [5, handle],
    ...(xdic ? ([[102, "{ACAD_XDICTIONARY"], [360, xdic], [102, "}"]] as const) : []),
    [8, layer],
    [2, "SITE"],
    [10, AT.x], [20, AT.y],
    [41, SCALE], [42, SCALE],
    [50, 90],
  ]);
}

const dict = (handle: string, name: string, target: string): string => lines([[0, "DICTIONARY"], [5, handle], [100, "AcDbDictionary"], [3, name], [360, target]]);

// the clip boundary's corners in world units: the block's square 0..100 placed
const CORNERS = [place({ x: 0, y: 0 }), place({ x: 100, y: 100 })];

const dxf = [
  lines([[0, "SECTION"], [2, "BLOCKS"], [0, "BLOCK"], [2, "SITE"], [70, 0], [10, BASE.x], [20, BASE.y]]),
  lines([[0, "LINE"], [8, "0"], [10, 0], [20, 50], [11, 300], [21, 50]]),
  lines([[0, "LWPOLYLINE"], [8, "0"], [90, 3], [70, 0], [10, 20], [20, 20], [10, 20], [20, 500], [10, 40], [20, 500]]),
  lines([[0, "CIRCLE"], [8, "0"], [10, 50], [20, 50], [40, 10]]),
  lines([[0, "CIRCLE"], [8, "0"], [10, 100], [20, 50], [40, 20]]),
  lines([[0, "TEXT"], [8, "0"], [10, 60], [20, 60], [40, 2], [1, "INSIDE"]]),
  lines([[0, "TEXT"], [8, "0"], [10, 250], [20, 250], [40, 2], [1, "OUTSIDE"]]),
  lines([[0, "SOLID"], [8, "0"], [10, 90], [20, 40], [11, 110], [21, 40], [12, 90], [22, 60], [13, 110], [23, 60]]),
  lines([[0, "ENDBLK"], [0, "ENDSEC"]]),
  lines([[0, "SECTION"], [2, "ENTITIES"]]),
  insert("A1", "CLIPPED", "D1"),
  insert("A2", "FRAMED", "D3"),
  insert("A3", "OFF", "D5"),
  insert("A4", "INVERTED", "D7"),
  insert("A5", "PLAIN", ""),
  lines([[0, "ENDSEC"], [0, "SECTION"], [2, "OBJECTS"]]),
  dict("D1", "ACAD_FILTER", "D2"),
  dict("D2", "SPATIAL", "F1"),
  filter("F1", CORNERS, { x: 0, y: 0 }, 1),
  dict("D3", "ACAD_FILTER", "D4"),
  dict("D4", "SPATIAL", "F2"),
  filter("F2", CORNERS, { x: 5000, y: -7000 }, 1),
  dict("D5", "ACAD_FILTER", "D6"),
  dict("D6", "SPATIAL", "F3"),
  filter("F3", CORNERS, { x: 0, y: 0 }, 0),
  dict("D7", "ACAD_FILTER", "D8"),
  dict("D8", "SPATIAL", "F4"),
  filter("F4", CORNERS, { x: 0, y: 0 }, 1, "D9"),
  dict("D9", "ACAD_XREC_ROUNDTRIP", "X1"),
  lines([[0, "XRECORD"], [5, "X1"], [100, "AcDbXrecord"], [102, "ACAD_INVERTEDCLIP_ROUNDTRIP"], [70, 1]]),
  lines([[0, "ENDSEC"], [0, "EOF"]]),
].join("\n");

// XCLIP_DXF=<path> also writes the drawing, to open it in the editor
if (process.env.XCLIP_DXF) writeFileSync(process.env.XCLIP_DXF, dxf);
const drawing = parseDxf(dxf);
const on = (layer: string): DxfEntity[] => drawing.entities.filter((e) => e.layer === layer);

// the boundary in world units: x from 800 to 1020 and y from 1980 to 2180 (a quarter turn of 0..100 at scale 2)
const lo = place({ x: 100, y: 0 });
const hi = place({ x: 0, y: 100 });
const box = { x0: Math.min(lo.x, hi.x), x1: Math.max(lo.x, hi.x), y0: Math.min(lo.y, hi.y), y1: Math.max(lo.y, hi.y) };
const inBox = (p: Pt): boolean => p.x >= box.x0 - 1e-6 && p.x <= box.x1 + 1e-6 && p.y >= box.y0 - 1e-6 && p.y <= box.y1 + 1e-6;
function pointsOf(e: DxfEntity): Pt[] {
  const s = e.shape;
  switch (s.kind) {
    case "point":
    case "text":
      return [s.at];
    case "line":
      return [s.a, s.b];
    case "polyline":
      return [...s.points];
    case "picture":
      return [...s.corners];
    case "fill":
      return s.rings.flat();
    case "strokes":
      return s.segments.flat();
    case "arc":
      return [0, 90, 180, 270].map((a) => ({ x: s.center.x + s.radius * Math.cos((a * Math.PI) / 180), y: s.center.y + (s.radiusY ?? s.radius) * Math.sin((a * Math.PI) / 180) }));
  }
}

for (const layer of ["CLIPPED", "FRAMED"]) {
  const list = on(layer);
  check(list.every((e) => pointsOf(e).every(inBox)), `${layer}: everything the clipped insert draws is inside its boundary`);
  const line = list.find((e) => e.type === "LINE");
  check(
    line?.shape.kind === "line" && Math.abs(Math.hypot(line.shape.b.x - line.shape.a.x, line.shape.b.y - line.shape.a.y) - 200) < 1e-6,
    `${layer}: the long line is cut at the boundary (block 0..100, scale 2: 200 long)`,
  );
  const poly = list.find((e) => e.type === "LWPOLYLINE");
  check(poly?.shape.kind === "polyline" && poly.shape.points.length === 2, `${layer}: the polyline that runs out keeps its part inside, two points`);
  const arcs = list.filter((e) => e.type === "CIRCLE");
  check(arcs.some((e) => e.shape.kind === "arc" && Math.abs(e.shape.radius - 20) < 1e-9), `${layer}: the circle inside stays a circle`);
  check(arcs.some((e) => e.shape.kind === "polyline"), `${layer}: the circle across the boundary is cut to the part inside`);
  const texts = list.filter((e) => e.shape.kind === "text");
  check(texts.length === 1 && texts[0].shape.kind === "text" && texts[0].shape.text === "INSIDE", `${layer}: the text inside stays, the one outside goes`);
  const fill = list.find((e) => e.type === "SOLID");
  const fillPts = fill ? pointsOf(fill) : [];
  // the square ran from block x 90 to 110: half of it is inside, 20 x 40 in world units
  const xs = fillPts.map((p) => p.x);
  const ys = fillPts.map((p) => p.y);
  check(
    fill?.shape.kind === "fill" && Math.abs(Math.max(...xs) - Math.min(...xs) - 40) < 1e-6 && Math.abs(Math.max(...ys) - Math.min(...ys) - 20) < 1e-6,
    `${layer}: the filled square across the boundary keeps the half inside`,
  );
}

const plain = on("PLAIN");
for (const layer of ["OFF", "INVERTED"]) {
  const list = on(layer);
  check(list.length === plain.length && list.length === 7, `${layer}: drawn whole, as an insert with no clip (${list.length} of ${plain.length})`);
}
check(!plain.every((e) => pointsOf(e).every(inBox)), "PLAIN: the unclipped insert does reach outside the boundary");

console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
