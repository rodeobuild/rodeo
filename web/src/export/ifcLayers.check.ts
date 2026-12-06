// Checks the IFC writer's material layer sets and polygonal face sets under Node. Run from web/:
//   npx tsx src/export/ifcLayers.check.ts
// Built here, in code: polygonFaces (ifcPolygons.ts) on a box, on a square with a hole, on two
// squares touching at a corner, and on two separate squares. Then a drawing with two real walls
// (addPlainWalls, 300 and 200 mm thick) and a slab, exported in each version. Each wall and the slab
// carries a material layer set of one layer as thick as it is, through a layer set usage (IFC2X3
// makes the walls IfcWallStandardCase, which its schema needs one for). The text is checked for the
// entities' attribute counts, and the file is read back through Rodeo's reader: each element's layers
// come back as written, in millimetres. The files are written to the system temp folder for
// ifcopenshell's validator (ifcopenshell.validate), which is run outside this check.

import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import earcut from "earcut";
import type { IfcAPI } from "web-ifc";
import { blankDrawing } from "../core/blank.ts";
import { openVwx } from "../core/index.ts";
import type { Mesh3D, VwxDocument } from "../core/types.ts";
import { parseIfc } from "../import/ifc.ts";
import { exportIfc, IFC_VERSIONS, type IfcVersion } from "./ifc.ts";
import { polygonFaces, type Point } from "./ifcPolygons.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- polygonFaces on its own ------------------------------------------------

/** The area of a face (a polygon of 1-based indices into `points`), by fan from its first corner. */
function areaOf(points: readonly Point[], face: readonly number[]): number {
  let total = 0;
  for (let i = 1; i + 1 < face.length; i++) {
    const a = points[face[0] - 1];
    const b = points[face[i] - 1];
    const c = points[face[i + 1] - 1];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    total += Math.hypot(n[0], n[1], n[2]) / 2;
  }
  return total;
}

/** A square of side s in the plane z = z0 from corner (x0, y0), its two triangles counter-clockwise seen from above. */
function squareTris(points: Point[], x0: number, y0: number, s: number, z0 = 0): [number, number, number][] {
  const base = points.length;
  points.push([x0, y0, z0], [x0 + s, y0, z0], [x0 + s, y0 + s, z0], [x0, y0 + s, z0]);
  return [
    [base, base + 1, base + 2],
    [base, base + 2, base + 3],
  ];
}

{
  // a box: six quads, each a face of four corners
  const points: Point[] = [];
  const tris: [number, number, number][] = [];
  const corner = (i: number, j: number, k: number): Point => [i * 1000, j * 2000, k * 3000];
  const cornerIndex = new Map<string, number>();
  const at = (i: number, j: number, k: number): number => {
    const key = `${i}${j}${k}`;
    let n = cornerIndex.get(key);
    if (n === undefined) {
      points.push(corner(i, j, k));
      n = points.length - 1;
      cornerIndex.set(key, n);
    }
    return n;
  };
  // each side as two triangles, counter-clockwise seen from outside
  const sides: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]][] = [
    [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
    [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
    [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
    [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  ];
  for (const [a, b, c, d] of sides) {
    const ia = at(...a);
    const ib = at(...b);
    const ic = at(...c);
    const id = at(...d);
    tris.push([ia, ib, ic], [ia, ic, id]);
  }
  const faces = polygonFaces(points, tris.map((t) => t as [number, number, number]));
  check(faces.length === 6 && faces.every((f) => f.length === 4), `a box's 12 triangles make 6 quads (${faces.length} faces, ${faces.map((f) => f.length).join("/")} corners)`);
  const boxArea = faces.reduce((n, f) => n + areaOf(points, f), 0);
  check(Math.abs(boxArea - 2 * (1000 * 2000 + 1000 * 3000 + 2000 * 3000)) < 1e-6, `the quads cover the box's whole surface (${boxArea} mm²)`);
}

{
  // a square with a square hole in it, cut by earcut: no polygon can hold the hole, so the triangles stay
  const flat = [0, 0, 4, 0, 4, 4, 0, 4, 1, 1, 3, 1, 3, 3, 1, 3];
  const idx = earcut(flat, [4]);
  const points: Point[] = [];
  for (let i = 0; i < flat.length; i += 2) points.push([flat[i], flat[i + 1], 0]);
  const tris: [number, number, number][] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    const area = (points[b][0] - points[a][0]) * (points[c][1] - points[a][1]) - (points[c][0] - points[a][0]) * (points[b][1] - points[a][1]);
    tris.push(area > 0 ? [a, b, c] : [a, c, b]);
  }
  const faces = polygonFaces(points, tris);
  check(faces.length === tris.length && faces.every((f) => f.length === 3), `a plane with a hole keeps its ${tris.length} triangles (${faces.length} faces)`);
  const area = faces.reduce((n, f) => n + areaOf(points, f), 0);
  check(Math.abs(area - 12) < 1e-9, `the triangles cover the square less its hole (${area} mm² of 12)`);
}

{
  // two squares touching at one corner (the point (1, 1), one index for both): the corner is pinched, so the triangles stay
  const points: Point[] = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], // the first square, its corner 2 at (1, 1)
    [2, 1, 0], [2, 2, 0], [1, 2, 0], // the second, which starts at corner 2
  ];
  const tris: [number, number, number][] = [[0, 1, 2], [0, 2, 3], [2, 4, 5], [2, 5, 6]];
  const faces = polygonFaces(points, tris);
  check(faces.length === 4 && faces.every((f) => f.length === 3), `two squares touching at a corner keep their triangles (${faces.length} faces)`);
}

{
  // two separate squares in one plane: each is one quad
  const points: Point[] = [];
  const tris = [...squareTris(points, 0, 0, 1), ...squareTris(points, 5, 5, 2)];
  const faces = polygonFaces(points, tris);
  check(faces.length === 2 && faces.every((f) => f.length === 4), `two separate squares are two quads (${faces.map((f) => f.length).join("/")} corners)`);
}

// ---- the writer: material layer sets on walls and a slab ---------------------

const s = openVwx(blankDrawing("mm"), "ifc-layers-check.vwx");
const layer = s.doc.layers()[0].id;
s.addPlainWalls(layer, [
  { start: { x: 0, y: 0 }, end: { x: 4000, y: 0 }, thickness: 300, bottom: 0, top: 3000 },
  { start: { x: 0, y: 2000 }, end: { x: 4000, y: 2000 }, thickness: 200, bottom: 0, top: 3000 },
]);
const slabObject = s.addObject(layer, { kind: "rect", x0: 0, y0: 3000, x1: 4000, y1: 5000 });

/** A box's 12 triangles from its min and max corners, mm (z up). */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Float32Array {
  const c = (i: number, j: number, k: number) => [i ? x1 : x0, j ? y1 : y0, k ? z1 : z0];
  const sides: [number, number, number][][] = [
    [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]],
    [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]],
    [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]],
    [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]],
  ];
  const out: number[] = [];
  for (const [a, b, d, e] of sides) for (const t of [[a, b, d], [a, d, e]]) for (const p of t) out.push(...c(...p));
  return Float32Array.from(out);
}

// the walls are real (the session makes their 3D); the slab is a plain rectangle, so the session is asked for its slab record
const slabMesh: Mesh3D = { objectId: slabObject, layerId: layer, classIndex: 0, triangles: box(0, 3000, 0, 4000, 5000, 150), edges: new Float32Array(0), color: "#999999", opacity: 1, texture: -1 };
const doc = new Proxy(s.doc, {
  get(target, key) {
    if (key === "model3d") return () => [slabMesh, ...target.model3d()];
    // the slab's record, as an imported or drawn slab has it: 150 mm thick, no style
    if (key === "slab") return (id: string) => (id === slabObject ? { thickness: 150, style: null } : target.slab(id));
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
}) as VwxDocument;

const when = new Date(Date.UTC(2026, 11, 6, 9, 0, 0));
const dir = join(tmpdir(), "rodeo-ifc-layers-check");
mkdirSync(dir, { recursive: true });

const lib = await import("web-ifc");
const api: IfcAPI = new lib.IfcAPI();
await api.Init();

/** The attribute count of each line of an entity in a file's text. */
function countsOf(text: string, entity: string): number[] {
  return text
    .split("\n")
    .filter((l) => l.includes(`=${entity}(`))
    .map((l) => {
      // top-level commas of the body, skipping quoted strings and nested lists
      const body = l.slice(l.indexOf("(") + 1, l.lastIndexOf(")"));
      let depth = 0;
      let n = 1;
      let quoted = false;
      for (let i = 0; i < body.length; i++) {
        const ch = body[i];
        if (quoted) {
          if (ch === "'") {
            if (body[i + 1] === "'") i++;
            else quoted = false;
          }
        } else if (ch === "'") quoted = true;
        else if (ch === "(") depth++;
        else if (ch === ")") depth--;
        else if (ch === "," && depth === 0) n++;
      }
      return n;
    });
}

const WANT: Record<IfcVersion, { layer: number; usage: number; set: number }> = {
  "2x3": { layer: 3, usage: 4, set: 2 },
  "4": { layer: 7, usage: 5, set: 3 },
  "4x3": { layer: 7, usage: 5, set: 3 },
};

for (const version of IFC_VERSIONS) {
  console.log(`IFC ${version}`);
  const text = exportIfc(doc, new Set([layer]), "ifc-layers-check.vwx", when, version);
  writeFileSync(join(dir, `ifc-layers-${version}.ifc`), text);
  const want = WANT[version];

  const layers = countsOf(text, "IFCMATERIALLAYER");
  check(layers.length === 3 && layers.every((n) => n === want.layer), `${layers.length} material layers, each with ${want.layer} attributes`);
  const usages = countsOf(text, "IFCMATERIALLAYERSETUSAGE");
  check(usages.length === 3 && usages.every((n) => n === want.usage), `${usages.length} layer set usages, each with ${want.usage} attributes`);
  const sets = countsOf(text, "IFCMATERIALLAYERSET");
  check(sets.length === 3 && sets.every((n) => n === want.set), `${sets.length} layer sets, each with ${want.set} attributes`);
  const rels = countsOf(text, "IFCRELASSOCIATESMATERIAL");
  check(rels.length === 3 && rels.every((n) => n === 6), `${rels.length} IfcRelAssociatesMaterial, each with 6 attributes (one per wall and the slab)`);
  const standard = countsOf(text, "IFCWALLSTANDARDCASE").length;
  check(version === "2x3" ? standard === 2 : standard === 0 && countsOf(text, "IFCWALL").length === 2, `${version === "2x3" ? "IFC2X3 writes its two walls as IfcWallStandardCase" : "the walls are IfcWall"} (${standard} standard-case walls)`);
  if (version !== "2x3") {
    const polygonal = countsOf(text, "IFCPOLYGONALFACESET").length;
    check(polygonal > 0 && !text.includes("IFCTRIANGULATEDFACESET"), `IFC ${version} writes polygonal face sets, no triangulated ones (${polygonal} sets)`);
  }

  // read back through Rodeo's reader: each element's layers as written, in millimetres
  const mf = parseIfc(new TextEncoder().encode(text), { lib, api });
  const layered = mf.parts.filter((p) => {
    const ifc = (p.extras as { ifc?: { layers?: unknown } } | undefined)?.ifc;
    return ifc?.layers !== undefined;
  });
  const got = layered.map((p) => {
    const ifc = (p.extras as { ifc: { type: string; layers: { material: string; thickness: number }[] } }).ifc;
    return `${ifc.type} ${ifc.layers.map((l) => `${l.material} ${l.thickness}`).join(" | ")}`;
  });
  check(got.length === 3, `the reader gives 3 elements their layers (${got.join("; ")})`);
  const ok300 = layered.some((p) => {
    const l = (p.extras as { ifc: { layers: { material: string; thickness: number }[] } }).ifc.layers;
    return l.length === 1 && l[0].material === "Wall" && Math.abs(l[0].thickness - 300) < 1e-6;
  });
  const ok200 = layered.some((p) => {
    const l = (p.extras as { ifc: { layers: { material: string; thickness: number }[] } }).ifc.layers;
    return l.length === 1 && l[0].material === "Wall" && Math.abs(l[0].thickness - 200) < 1e-6;
  });
  const okSlab = layered.some((p) => {
    const l = (p.extras as { ifc: { layers: { material: string; thickness: number }[] } }).ifc.layers;
    return l.length === 1 && l[0].material === "Slab" && Math.abs(l[0].thickness - 150) < 1e-6;
  });
  check(ok300 && ok200 && okSlab, `a 300 mm wall, a 200 mm wall and a 150 mm slab read back with their one layer each, named Wall or Slab`);
  check(mf.parts.length >= 3 && mf.parts.reduce((n, p) => n + p.faces.length, 0) > 0, `the parts still read with their faces (${mf.parts.length} parts)`);
  // each wall's gross quantities come back in mm, mm² and mm³: the 300 mm wall is 4000 long, 3000 high
  const quantitiesOf = (thickness: number) =>
    layered.map((p) => (p.extras as { ifc: { psets: Record<string, { name: string; value: string | number | boolean }[]> } }).ifc.psets).find((ps) => {
      const w = ps.Qto_WallBaseQuantities?.find((q) => q.name === "Width")?.value;
      return w === thickness;
    })?.Qto_WallBaseQuantities;
  const q300 = quantitiesOf(300);
  const val = (list: { name: string; value: string | number | boolean }[] | undefined, n: string) => list?.find((q) => q.name === n)?.value;
  check(countsOf(text, "IFCELEMENTQUANTITY").length === 2 && !!q300 && Math.abs((val(q300, "Length") as number) - 4000) < 1e-6 && Math.abs((val(q300, "GrossSideArea") as number) - 12e6) < 1, `the 300 mm wall's Qto_WallBaseQuantities read back: 4000 mm long, 12 m² side (${JSON.stringify(q300 ?? {})})`);
  check(!!q300 && Math.abs((val(q300, "GrossVolume") as number) - 3.6e9) < 1e3, `its gross volume 3.6 m³ (${val(q300, "GrossVolume")} mm³)`);
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
