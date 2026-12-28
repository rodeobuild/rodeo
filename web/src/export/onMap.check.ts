// Checks what is done with models in a map's coordinates, kilometres from 0, where 3D's seven digits are half a metre out:
// moved to the origin as they come in (toMap, mapPlace), beside an earlier import from the same map, and put back on the
// map in an IFC (placeSite) and a DXF (dxfOnMap). Run from web/: npx tsx src/export/onMap.check.ts

import assert from "node:assert/strict";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { mapPlace, toMap, type MeshFile } from "@rodeo.build/vwx/meshFile";
import { parseDxf, type DxfDrawing } from "@rodeo.build/dxf/read";
import { DXF_VERSIONS, exportDxfParts } from "@rodeo.build/dxf/write";
import { dxfOnMap } from "@rodeo.build/dxf/onMap";
import { placeSite, placeSiteBlob, SITE_LOOK } from "@rodeo.build/ifc/site";
import "../convert/node.ts";
import { readAny } from "../convert/read.ts";
import { writeAs } from "../convert/write.ts";

const E = 500_123.4;
const N = 5_700_321.7;
const SIZE = [1.111, 2.345, 1.234] as const;
const FACES = [[1, 3, 4, 2], [5, 6, 8, 7], [1, 2, 6, 5], [3, 7, 8, 4], [1, 5, 7, 3], [2, 4, 8, 6]];

/** A box of SIZE metres as an OBJ, z up or y up, its corner at (e, n). */
function box(e: number, n: number, yUp = false): Uint8Array {
  const v = [0, SIZE[2]].flatMap((z) => [0, SIZE[1]].flatMap((y) => [0, SIZE[0]].map((x) => (yUp ? [x + e, z, -(y + n)] : [x + e, y + n, z]))));
  return new TextEncoder().encode(["o box", ...v.map((p) => `v ${p.map((c) => c.toFixed(4)).join(" ")}`), ...FACES.map((f) => `f ${f.join(" ")}`)].join("\n"));
}
const extent = (points: ArrayLike<number>): { lo: number[]; hi: number[] } => {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], points[i]);
    hi[i % 3] = Math.max(hi[i % 3], points[i]);
  }
  return { lo, hi };
};
const sizeOf = (points: ArrayLike<number>): number[] => {
  const { lo, hi } = extent(points);
  return hi.map((v, k) => v - lo[k]);
};
const near = (a: readonly number[], b: readonly number[], by: number, what: string): void => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= by, `${what}: ${a} is not ${b}`));

// where the origin goes
assert.equal(mapPlace([0, 0, 9e6, 9e6]), null, "a big site about the origin stays");
assert.equal(mapPlace([-5e3, -5e3, 5.7e9, 5e3]), null, "a drawing with a stray object far off stays");
assert.deepEqual(mapPlace([5e8, 5.7e9, 5e8 + 2000, 5.7e9 + 4000]), [500_001, 5_700_002]);
assert.deepEqual(mapPlace([5e8, 5.7e9, 5e8 + 2000, 5.7e9 + 4000], [500_900, 5_701_000]), [500_900, 5_701_000], "beside an earlier import");
assert.deepEqual(mapPlace([5e8, 5.7e9, 5e8 + 2000, 5.7e9 + 4000], [32_000, 5_701_000]), [500_001, 5_700_002], "another map's import is no neighbour");

// a tree, y up: its parts, lines, points, lights and instances move, an array two parts share once
const shared = Float64Array.from([5e5, 1, -5.7e6, 5e5 + 10, 2, -5.7e6 - 20]);
const tree = (): MeshFile => ({
  parts: [],
  skipped: {},
  lights: [{ kind: "point", on: true, brightness: 1, at: [5e5, 3, -5.7e6] }],
  place: { latitude: 1, longitude: 2, north: 0 },
  tree: { symbols: [], top: { parts: [{ xyz: shared.slice(), starts: Uint32Array.of(0, 2) } as never], groups: [], instances: [{ symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 5e5 + 4, 7, -5.7e6 - 8] }], lines: [{ points: [5e5, 0, -5.7e6], closed: false } as never] } },
});
const model = tree();
model.tree!.top.parts.push({ ...model.tree!.top.parts[0] });
const upright = toMap(model, { mm: 1000, yUp: true });
assert.deepEqual(upright.moved, [500_005, 5_700_010]);
assert.deepEqual([...upright.tree!.top.parts[1].xyz], [-5, 1, 10, 5, 2, -10], "a shared array moves once, its height kept");
assert.deepEqual(upright.tree!.top.instances[0].matrix.slice(9), [-1, 7, 2]);
assert.deepEqual([...upright.tree!.top.lines![0].points], [-5, 0, 10]);
assert.deepEqual(upright.lights![0].at, [-5, 3, 10]);
assert.equal(upright.place, undefined, "the file's own origin is no longer the drawing's");
// one its reader moved already is moved on to stand beside the earlier one
const beside = toMap(upright, { mm: 1000, yUp: true }, [500_000, 5_700_000]);
assert.deepEqual([...beside.tree!.top.parts[0].xyz], [0, 1, 0, 10, 2, -20]);
assert.deepEqual(beside.moved, [500_000, 5_700_000]);

// a box in map coordinates keeps its size in every 3D format, whichever way is up
for (const yUp of [false, true]) {
  const read = await readAny(box(E, N, yUp), "far.obj", { yUp });
  near(sizeOf(read.session.doc.model3d()[0].triangles), SIZE.map((v) => v * 1000), 0.001, "the box in 3D");
  assert.deepEqual(read.settings?.mapOrigin, { at: [500_124, 5_700_323], whole: true });
}
const read = await readAny(box(E, N), "far.obj", { yUp: false });

// IFC: the site stands where the box was, and the file reads back the same
const ifc = await writeAs(read, "ifc");
const text = new TextDecoder().decode(ifc.bytes);
assert.match(text, /IFCCARTESIANPOINT\(\(500124000\.,5700323000\.,0\.\)\);/);
const again = await readAny(ifc.bytes, "far.ifc");
near(sizeOf(again.session.doc.model3d()[0].triangles), SIZE.map((v) => v * 1000), 0.001, "the box from the IFC");
assert.deepEqual(again.settings?.mapOrigin, { at: [500_124, 5_700_323], whole: true });
// a file longer than what is looked at: the same from bytes and from a Blob, everything between untouched
const head = "DATA;\n#1=IFCCARTESIANPOINT((0.,0.,0.));\n#2=IFCAXIS2PLACEMENT3D(#1,$,$);\n#3=IFCLOCALPLACEMENT($,#2);\n#4=IFCLOCALPLACEMENT(#3,#2);\n";
const middle = Array.from({ length: 5000 }, (_, i) => `#${i + 5}=IFCLABEL('x${i}');\n`).join("");
const long = new TextEncoder().encode(`${head}${middle}ENDSEC;\nEND-ISO-10303-21;\n`);
assert.ok(long.length > SITE_LOOK);
const put = new TextDecoder().decode(placeSite(long, [1.5, -2]));
assert.equal(put, `${head.replace("($,#2)", "($,#5006)")}${middle}#5005=IFCCARTESIANPOINT((1500.,-2000.,0.));\n#5006=IFCAXIS2PLACEMENT3D(#5005,$,$);\nENDSEC;\nEND-ISO-10303-21;\n`);
assert.equal(await (await placeSiteBlob(new Blob([long]), [1.5, -2])).text(), put);
assert.equal(placeSite(new TextEncoder().encode("not one"), [1, 2]).length, 7, "anything else is left");

// DXF: each kind of object the writer makes, moved in the file, is where moving the drawing itself puts it
const s = openVwx(blankDrawing("mm"), "map.vwx");
const layer = s.createLayer("Site", "design", 50);
s.addObject(layer, { kind: "line", a: { x: 0, y: 0 }, b: { x: 3000.125, y: -500 } });
s.addObject(layer, { kind: "rect", x0: 0, y0: 0, x1: 900, y1: 400 });
s.addObject(layer, { kind: "arc", center: { x: 600, y: 600 }, radius: 100, startAngle: 0, sweepAngle: 360 });
s.addObject(layer, { kind: "arc", center: { x: 700, y: 600 }, radius: 200, radiusY: 100, startAngle: 0, sweepAngle: 360 });
s.addObject(layer, { kind: "arc", center: { x: 250, y: 250 }, radius: 250, startAngle: 20, sweepAngle: 130 });
s.addObject(layer, { kind: "text", at: { x: 100, y: 2600 }, text: "PLOT 7", height: 100 });
s.addObject(layer, { kind: "polyline", closed: true, points: [{ x: 0, y: 3000 }, { x: 500, y: 3000 }, { x: 500, y: 3500 }, { x: 0, y: 3500 }], radii: [0, 80, 0, 0] });
s.addObject(layer, { kind: "polyline", closed: false, smooth: true, points: [{ x: 0, y: 4000 }, { x: 500, y: 4300 }, { x: 900, y: 3900 }] });
const peg = s.addObject(layer, { kind: "rect", x0: 0, y0: 0, x1: 80, y1: 30 });
s.createSymbol([peg], "Peg", { x: 0, y: 0 });
const turned = s.insertSymbol(layer, s.doc.symbolDefs().find((d) => d.name === "Peg")!.index, { x: 2000, y: 2000 });
s.transformObjects([turned], { a: Math.cos(0.3), b: Math.sin(0.3), c: -Math.sin(0.3), d: Math.cos(0.3), e: 700, f: -40 });
const [post] = s.extrudeObjects([s.addObject(layer, { kind: "rect", x0: 4000, y0: 0, x1: 4300, y1: 200 })], 2000);
assert.ok(post);
const at = [500_124, 5_700_323] as const;
/** every number of a drawing's 2D objects and 3D faces, in turn */
const numbers = (d: DxfDrawing): { flat: number[]; faces: number[] } => {
  const flat: number[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "number") flat.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  d.entities.forEach((e) => walk(e));
  return { flat, faces: d.meshes.flatMap((m) => m.faces.flatMap((f) => [...f])) };
};
let compared = 0;
for (const version of DXF_VERSIONS) {
  const here = exportDxfParts(s.doc, { version });
  const mapped = numbers(parseDxf(dxfOnMap(here, at).join("")));
  const local = numbers(parseDxf(here.join("")));
  s.moveDrawing(at[0] * 1000, at[1] * 1000);
  const truth = numbers(parseDxf(exportDxfParts(s.doc, { version }).join("")));
  s.moveDrawing(-at[0] * 1000, -at[1] * 1000);
  near(mapped.flat, truth.flat, 2e-5, `${version}: plan`);
  assert.equal(mapped.flat.length, truth.flat.length);
  near(mapped.faces, local.faces.map((v, i) => v + [at[0] * 1000, at[1] * 1000, 0][i % 3]), 2e-5, `${version}: 3D`);
  assert.ok(local.faces.length >= 36 && local.flat.some((v, i) => v !== mapped.flat[i]));
  compared += mapped.flat.length + mapped.faces.length;
}
// cut anywhere, the pieces come to the same file
const whole = exportDxfParts(s.doc).join("");
const bits = Array.from({ length: Math.ceil(whole.length / 97) }, (_, i) => whole.slice(i * 97, i * 97 + 97));
assert.equal(dxfOnMap(bits, at).join(""), dxfOnMap([whole], at).join(""));
assert.equal(dxfOnMap([whole], [0, 0]).join(""), whole, "moved by nothing, the file is as it was");

console.log(`onMap.check: all checks passed (${compared} DXF numbers compared)`);
