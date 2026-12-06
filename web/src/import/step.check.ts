// Checks the STEP and IGES readers under Node. Run from web/:
//   npx tsx src/import/step.check.ts
// A box and a two-object model, one of whose boxes has a blue top, are written by export/step.ts and
// export/iges.ts and read back: the parts, their colours, names and extents in millimetres. The same STEP
// file is read through the converter (convert/read.ts), and bytes that aren't a STEP or IGES file fail with
// the message the editor shows. With DWG_SAMPLES set to a folder of public DWG files (LibreDWG's test-data,
// never committed), its r11/ACEB10.stp, an Autodesk Inventor assembly of seven named parts, reads as one
// group of those seven parts, with extents and a triangle count in range.
// Files from other programs that occt-import-js ships in its package (test/testfiles, so they come with
// npm install): the CAx-IF's AS1 assembly saved as AP203 edition 2 and as AP214 reads as the same 18
// parts filling the same 200 x 150 x 84 mm, and Inventor 2019's 10 mm cube reads from its IGES 5.3 file.

import "../convert/node.ts";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { describe, formatOfName, formats, readAny } from "../convert/index.ts";
import { exportIges } from "../export/iges.ts";
import type { Model3D } from "../export/scene3d.ts";
import { exportStep } from "../export/step.ts";
import type { MeshFile, MeshPart, MeshTreeNode } from "./mesh.ts";
import { occtLib } from "./occt.ts";
import { readIges, readStep } from "./step.ts";
import { placedSolidBoxes } from "./stepAssembly.ts";
import { boxOfPositions, layersOfStep } from "./stepLayers.ts";

let failures = 0;

/** A file under occt-import-js's test folder, or undefined when the package has none. */
const fileOf = (dir: string, rel: string): Uint8Array | undefined => (existsSync(join(dir, rel)) ? new Uint8Array(readFileSync(join(dir, rel))) : undefined);
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V3 = [number, number, number];

/** A box's 12 triangles, counter-clockwise from outside, in millimetres; `skip` leaves faces out. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip: number[] = []): number[] {
  const c = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return quads.filter((_, i) => !skip.includes(i)).flatMap(([a, b, d, e]) => [...c(a), ...c(b), ...c(d), ...c(a), ...c(d), ...c(e)]);
}

/** A model of one design layer holding the objects, each piece in its colour. */
const model = (objects: { name: string; pieces: { color: string; triangles: number[] }[] }[]): Model3D => ({
  layers: [
    {
      id: "L",
      name: "Design Layer-1",
      elevation: 0,
      objects: objects.map((o, i) => ({ id: `o${i}`, name: o.name, className: "None", pieces: o.pieces.map((p) => ({ color: p.color, opacity: 1, triangles: new Float32Array(p.triangles) })) })),
    },
  ],
});

/** The model the round trips write: a red box, and a red box with a blue top, 3 m apart along x. */
const twoObjects = (): Model3D =>
  model([
    { name: "Red box", pieces: [{ color: "#ff0000", triangles: box(0, 0, 0, 1000, 1000, 1000) }] },
    {
      name: "Lid",
      pieces: [
        { color: "#ff0000", triangles: box(3000, 0, 0, 4000, 1000, 1000, [1]) },
        { color: "#0000ff", triangles: box(3000, 0, 0, 4000, 1000, 1000, [0, 2, 3, 4, 5]) },
      ],
    },
  ]);

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Every part of a tree, its groups' too. */
function partsOf(n: MeshTreeNode): MeshPart[] {
  return [...n.parts, ...n.groups.flatMap(partsOf)];
}

/** A part's colour as #rrggbb, or "" for none. */
function hexOf(p: MeshPart): string {
  if (!p.color) return "";
  return "#" + [p.color.r, p.color.g, p.color.b].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("");
}

/** The lowest and highest corner of a set of parts, in millimetres. */
function extentOf(parts: readonly MeshPart[]): { lo: V3; hi: V3 } {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of parts)
    for (const f of p.faces)
      for (let i = 0; i < f.length; i += 3)
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], f[i + k]);
          hi[k] = Math.max(hi[k], f[i + k]);
        }
  return { lo, hi };
}

/** Whether two extents agree to a tenth of a millimetre. */
const sameExtent = (a: V3, b: V3): boolean => a.every((v, k) => Math.abs(v - b[k]) < 0.1);

/** The faces of a part set, in all: each face is one triangle. */
const triangles = (parts: readonly MeshPart[]): number => parts.reduce((n, p) => n + p.faces.length, 0);

/** Each part's name and colour as "name colour", sorted, for comparing a set. */
const signature = (parts: readonly MeshPart[]): string[] => parts.map((p) => `${p.name} ${hexOf(p)}`).sort();

/** A file's shapes as a plain tree: its top's parts and groups, a file with no symbols. */
function topOf(f: MeshFile): MeshTreeNode {
  if (!f.tree) throw new Error("the reader gave no tree");
  return f.tree.top;
}

const occt = await occtLib();
// the readers load the same instance for a file; a big file's batches each get a fresh one (stepSplit.check.ts)
const load = async () => occt;

// a STEP file of a box alone: one part, twelve triangles, the colour the file gives
{
  const r = exportStep(model([{ name: "Box", pieces: [{ color: "#00ff00", triangles: box(0, 0, 0, 1000, 1000, 1000) }] }]), false, "Box.vwx", new Date("2026-11-08T12:00:00Z"));
  const t0 = performance.now();
  const f = await readStep(bytesOf(r.text), load);
  console.log(`  STEP box read in ${Math.round(performance.now() - t0)} ms`);
  const parts = partsOf(topOf(f));
  check(f.frame?.mm === 1 && f.frame.yUp === false, "STEP: the frame is millimetres, z up");
  check(parts.length === 1 && triangles(parts) === 12, `STEP box: one part of 12 triangles (${parts.length} parts, ${triangles(parts)} triangles)`);
  check(parts.length === 1 && hexOf(parts[0]) === "#00ff00", "STEP box: green as the file gives it");
  const e = extentOf(parts);
  check(sameExtent(e.lo, [0, 0, 0]) && sameExtent(e.hi, [1000, 1000, 1000]), "STEP box: 1000 mm cube, from the origin");
}

// the two-object model as STEP: its three parts, the blue top split from the red box it is on, the extents in millimetres
{
  const r = exportStep(twoObjects(), false, "Test.vwx", new Date("2026-11-08T12:00:00Z"));
  const t0 = performance.now();
  const f = await readStep(bytesOf(r.text), load);
  console.log(`  STEP two objects read in ${Math.round(performance.now() - t0)} ms`);
  const parts = partsOf(topOf(f));
  check(parts.length === 3, `STEP two objects: three parts, the blue top its own (${parts.length})`);
  check(signature(parts).join("|") === "Test #0000ff|Test #ff0000|Test #ff0000", `STEP two objects: colours ${signature(parts).join(", ")}`);
  check(triangles(parts) === 24, `STEP two objects: 24 triangles (${triangles(parts)})`);
  // occt names a STEP shape after its product, which Rodeo's writer titles with the file, not after the object
  check(parts.every((p) => p.name === "Test"), `STEP two objects: named after the file's product (${[...new Set(parts.map((p) => p.name))].join(", ")})`);
  const e = extentOf(parts);
  check(sameExtent(e.lo, [0, 0, 0]) && sameExtent(e.hi, [4000, 1000, 1000]), `STEP two objects: extents 4000 x 1000 x 1000 mm (${e.hi.map((v) => v.toFixed(1)).join(" x ")})`);
}

// the same model as IGES, which keeps each object's name
{
  const r = exportIges(twoObjects(), false, "Test.vwx");
  const t0 = performance.now();
  const f = await readIges(bytesOf(r.text), load);
  console.log(`  IGES two objects read in ${Math.round(performance.now() - t0)} ms`);
  const parts = partsOf(topOf(f));
  check(parts.length === 3, `IGES two objects: three parts (${parts.length})`);
  check(signature(parts).join("|") === ["Lid #0000ff", "Lid #ff0000", "Red box #ff0000"].join("|"), `IGES two objects: names and colours ${signature(parts).join(", ")}`);
  check(triangles(parts) === 24, `IGES two objects: 24 triangles (${triangles(parts)})`);
  const e = extentOf(parts);
  check(sameExtent(e.lo, [0, 0, 0]) && sameExtent(e.hi, [4000, 1000, 1000]), `IGES two objects: extents 4000 x 1000 x 1000 mm (${e.hi.map((v) => v.toFixed(1)).join(" x ")})`);
}

// the converter reads the same STEP and IGES files, by their extensions, into a drawing of their parts
{
  check(formatOfName("model.stp") === "step" && formatOfName("MODEL.STEP") === "step", "converter: .stp and .step are STEP");
  check(formatOfName("model.igs") === "iges" && formatOfName("model.iges") === "iges", "converter: .igs and .iges are IGES");
  check(formats().read.includes("step") && formats().read.includes("iges"), "converter: STEP and IGES are read formats");
  const step = exportStep(twoObjects(), false, "Test.vwx");
  const d = describe(await readAny(bytesOf(step.text), "two.stp"));
  check(d.from === "step" && d.fromName === "STEP", `converter: a STEP file is read as STEP (${d.fromName})`);
  check(d.triangles === 24 && d.bounds3d !== null && sameExtent([d.bounds3d.x0, d.bounds3d.y0, d.bounds3d.z0], [0, 0, 0]) && sameExtent([d.bounds3d.x1, d.bounds3d.y1, d.bounds3d.z1], [4000, 1000, 1000]), `converter: its 24 triangles fill 4000 x 1000 x 1000 mm (${d.triangles}, ${JSON.stringify(d.bounds3d)})`);
  const iges = exportIges(twoObjects(), false, "Test.vwx");
  const di = describe(await readAny(bytesOf(iges.text), "two.igs"));
  check(di.from === "iges" && di.triangles === 24, `converter: an IGES file is read as IGES (${di.fromName}, ${di.triangles} triangles)`);
}

// bytes that aren't a STEP or IGES file, and a STEP file with no shapes in it, are refused with a plain reason
{
  const refused = async (f: () => unknown, what: string): Promise<void> => {
    try {
      await f();
      check(false, `${what}: refused`);
    } catch (e) {
      check(e instanceof Error && e.message === what, `${what}: refused (${e instanceof Error ? e.message : String(e)})`);
    }
  };
  await refused(() => readStep(bytesOf("hello, this is not a step file\n"), load), "no shapes could be read from this STEP file");
  await refused(() => readIges(bytesOf("hello, this is not an iges file\n"), load), "no shapes could be read from this IGES file");
  await refused(
    () => readStep(bytesOf("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('check'),'2;1');\nFILE_NAME('bare.stp','2026-11-08T00:00:00',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n#1=CARTESIAN_POINT('',(0.,0.,0.));\nENDSEC;\nEND-ISO-10303-21;\n"), load),
    "no shapes could be read from this STEP file",
  );
}

// files other programs saved, which occt-import-js ships for its own tests: the version each says it is, read
{
  const dir = join(dirname(createRequire(import.meta.url).resolve("occt-import-js/package.json")), "test/testfiles");
  const fileOf = (rel: string): Uint8Array | undefined => (existsSync(join(dir, rel)) ? new Uint8Array(readFileSync(join(dir, rel))) : undefined);
  const said = (b: Uint8Array, pattern: RegExp): string => new TextDecoder("latin1").decode(b.subarray(0, 4000)).replace(/\s+/g, " ").match(pattern)?.[1] ?? "";
  const as1: Record<string, string[]> = {};
  for (const [rel, schema] of [
    ["cax-if/as1-tu-203.stp", "CONFIGURATION_CONTROL_3D_DESIGN_ED2_MIM_LF"],
    ["cax-if/as1-oc-214.stp", "AUTOMOTIVE_DESIGN"],
  ] as const) {
    const bytes = fileOf(rel);
    if (!bytes) {
      console.log(`  skipped ${rel}: occt-import-js has no test files here`);
      continue;
    }
    check(said(bytes, /FILE_SCHEMA ?\(\( ?'([A-Z0-9_]+)/) === schema, `${rel}: says it is ${schema}`);
    const top = topOf(await readStep(bytes, load));
    const parts = partsOf(top);
    as1[rel] = parts.map((p) => p.name).sort();
    check(top.groups.length === 1 && parts.length === 18, `${rel}: the AS1 assembly, one group of 18 parts (${top.groups.length} groups, ${parts.length} parts)`);
    const e = extentOf(parts);
    check(sameExtent(e.lo, [-10, 0, -4]) && sameExtent(e.hi, [190, 150, 80]), `${rel}: fills -10..190 x 0..150 x -4..80 mm (${e.lo.map((v) => v.toFixed(1)).join(", ")} to ${e.hi.map((v) => v.toFixed(1)).join(", ")})`);
  }
  const [a, b] = Object.values(as1);
  if (a && b) check(a.join("|") === b.join("|"), `AS1: AP203 and AP214 name the same parts (${[...new Set(a)].join(", ")})`);
  const cube = fileOf("cube-10x10mm/Cube 10x10.igs");
  if (cube) {
    // the global section's 23rd field is the IGES version: 11 is 5.3
    const global = new TextDecoder("latin1").decode(cube).split(/\r?\n/).filter((l) => l[72] === "G").map((l) => l.slice(0, 72)).join("");
    check(/,13HBest Computer,,11,/.test(global) && global.includes("22HAutodesk Inventor 2019"), "Cube 10x10.igs: Inventor 2019 says it is IGES 5.3 (version flag 11)");
    const parts = partsOf(topOf(await readIges(cube, load)));
    const e = extentOf(parts);
    check(parts.length === 1 && triangles(parts) === 12, `Cube 10x10.igs: one solid of 12 triangles (${parts.length} parts, ${triangles(parts)} triangles)`);
    check(sameExtent(e.lo, [-5, 0, -5]) && sameExtent(e.hi, [5, 10, 5]), `Cube 10x10.igs: a 10 mm cube (${e.lo.map((v) => v.toFixed(1)).join(", ")} to ${e.hi.map((v) => v.toFixed(1)).join(", ")})`);
  }
}

// units and frame. occt-import-js gives millimetres whatever the file's unit: cube-in.step is in inches (a
// CONVERSION_BASED_UNIT of 25.4 mm on the SI millimetre), cube-m.step in metres, cube-mm.step in millimetres,
// and each is the same 1000 mm cube. The inch file with its conversion changed to a foot (304.8 mm, and the
// coordinates unchanged) must come in as a 12000 mm cube. The root frame (the AXIS2_PLACEMENT_3D of the
// shape representation) is applied by occt: a box whose root origin moves 5000 mm along x comes in there, and
// one whose root Z axis is turned to Y comes in turned (Rodeo's own writer's frame is the identity).
const unitsDir = join(dirname(createRequire(import.meta.url).resolve("occt-import-js/package.json")), "test/testfiles/cube-units");
for (const file of ["cube-in.step", "cube-m.step", "cube-mm.step"]) {
  const parts = partsOf(topOf(await readStep(new Uint8Array(readFileSync(join(unitsDir, file))), load)));
  const e = extentOf(parts);
  check(parts.length === 1 && sameExtent(e.lo, [0, 0, 0]) && sameExtent(e.hi, [1000, 1000, 1000]), `units: ${file} is a 1000 mm cube in millimetres (${e.hi.map((v) => v.toFixed(2)).join(" x ")})`);
}
{
  const inch = readFileSync(join(unitsDir, "cube-in.step"), "utf8");
  check(inch.includes("LENGTH_MEASURE_WITH_UNIT(25.4,"), "units: cube-in.step declares its inch by a 25.4 millimetre conversion");
  const foot = inch.replaceAll("LENGTH_MEASURE_WITH_UNIT(25.4,", "LENGTH_MEASURE_WITH_UNIT(304.8,").replaceAll("'INCH'", "'FOOT'");
  const e = extentOf(partsOf(topOf(await readStep(bytesOf(foot), load))));
  check(sameExtent(e.hi, [12000, 12000, 12000]), `units: the same file with a foot conversion (304.8 mm) comes in 12000 mm across (${e.hi.map((v) => v.toFixed(0)).join(" x ")})`);
}
{
  // a 1000 x 2000 x 3000 mm box written by Rodeo, then its root frame edited: the identity frame is what the writer gives
  const r = exportStep(model([{ name: "Frame box", pieces: [{ color: "#808080", triangles: box(0, 0, 0, 1000, 2000, 3000) }] }]), false, "Frame.vwx", new Date("2026-12-06T12:00:00Z"));
  const rootAxis = /ADVANCED_BREP_SHAPE_REPRESENTATION\('[^']*',\(#(\d+),/.exec(r.text)?.[1];
  const axis = rootAxis ? new RegExp(`#${rootAxis}=AXIS2_PLACEMENT_3D\\('[^']*',#(\\d+),#(\\d+),#(\\d+)\\);`).exec(r.text) : null;
  check(axis !== null, "frame: Rodeo's writer gives the solid's shape representation an AXIS2_PLACEMENT_3D");
  if (axis) {
    const [, origin, zDir, xDir] = axis;
    const set = (text: string, id: string, tuple: string): string => text.replace(new RegExp(`(#${id}=(?:CARTESIAN_POINT|DIRECTION)\\('',)\\([^)]*\\)\\);`), `$1(${tuple}));`);
    const identity = set(set(set(r.text, origin!, "0.,0.,0."), zDir!, "0.,0.,1."), xDir!, "1.,0.,0.");
    const same = await readStep(bytesOf(identity), load);
    const e0 = extentOf(partsOf(topOf(same)));
    check(sameExtent(e0.lo, [0, 0, 0]) && sameExtent(e0.hi, [1000, 2000, 3000]), "frame: the identity root frame reads the box where it is written");
    const moved = await readStep(bytesOf(set(r.text, origin!, "5000.,0.,0.")), load);
    const e1 = extentOf(partsOf(topOf(moved)));
    check(sameExtent(e1.lo, [5000, 0, 0]) && sameExtent(e1.hi, [6000, 2000, 3000]), `frame: occt applies a moved root origin (${e1.lo.map((v) => v.toFixed(0)).join(", ")} to ${e1.hi.map((v) => v.toFixed(0)).join(", ")})`);
    // the root Z axis along y and X along x: the frame's y is z, its z is -y, so the box's extents swap their y and z
    const turned = await readStep(bytesOf(set(set(r.text, zDir!, "0.,1.,0."), xDir!, "1.,0.,0.")), load);
    const e2 = extentOf(partsOf(topOf(turned)));
    check(sameExtent(e2.lo, [0, 0, -2000]) && sameExtent(e2.hi, [1000, 3000, 0]), `frame: occt applies a turned root frame (${e2.lo.map((v) => v.toFixed(0)).join(", ")} to ${e2.hi.map((v) => v.toFixed(0)).join(", ")})`);
  }
}

// layers. occt-import-js gives no layers, so Rodeo reads each STEP part's presentation layer from the file's text
// (stepLayers.ts): a part takes its layer's name as its tag, the class it comes in. Rodeo's own writer puts both
// bodies under one product, so its two bodies are matched to their layers by their boxes; a file with no layers, or
// one written as AP203 (which has none), gives no tags.
{
  const layered = (name: string, color: string, x0: number): { name: string; pieces: { color: string; triangles: number[] }[]; layer: string } => ({
    name,
    pieces: [{ color, triangles: box(x0, 0, 0, x0 + 1000, 1000, 1000) }],
    layer: name,
  });
  const two = (): Model3D => ({
    layers: [layered("Walls", "#ff0000", 0), layered("Roof", "#0000ff", 3000)].map((o) => ({
      id: o.layer,
      name: o.layer,
      elevation: 0,
      objects: [{ id: `o-${o.layer}`, name: o.name, className: "None", pieces: o.pieces.map((p) => ({ color: p.color, opacity: 1, triangles: new Float32Array(p.triangles) })) }],
    })),
  });
  const r = exportStep(two(), false, "Layers.vwx", new Date("2026-12-06T12:00:00Z"));
  const parts = partsOf(topOf(await readStep(bytesOf(r.text), load)));
  const tagOf = (p: MeshPart): string => p.tag ?? "";
  const byX = (p: MeshPart): number => Math.min(...p.faces.flatMap((f) => [f[0] ?? 0]));
  const tagged = parts.map((p) => `${byX(p) < 1500 ? "left" : "right"}=${tagOf(p)}`).sort();
  check(tagged.join(",") === "left=Walls,right=Roof", `layers: Rodeo's two bodies take their layers as tags (${tagged.join(", ")})`);
  const ap203 = exportStep(two(), false, "Layers.vwx", new Date("2026-12-06T12:00:00Z"), "ap203");
  check(!ap203.text.includes("PRESENTATION_LAYER_ASSIGNMENT") && partsOf(topOf(await readStep(bytesOf(ap203.text), load))).every((p) => p.tag === undefined), "layers: AP203 has no layers, so no tags");
  // a hand-written file: a quoted layer name with a semicolon and a doubled quote in it, the solid on it, and a
  // second solid on no layer
  const hand = layersOfStep(r.text.replace("PRESENTATION_LAYER_ASSIGNMENT('Walls'", "PRESENTATION_LAYER_ASSIGNMENT('Wa;l''ls'"));
  const walls = hand.shapes.filter((s) => s.layer?.startsWith("Wa;l")).length;
  check(walls === 1 && hand.shapes.length === 2, `layers: a layer name with ';' and a quote is read whole (${walls} shape on it of ${hand.shapes.length})`);
}
{
  // occt-import-js's own test files: a headback of an AP203 edition 2 assembly on layer 030 (one part, tagged), and
  // the AS1 assembly's plate on layer 256 (tagged; the other parts are occurrences occt names by their usage, untagged)
  const dir = join(dirname(createRequire(import.meta.url).resolve("occt-import-js/package.json")), "test/testfiles");
  const headback = join(dir, "cax-if/s1-tu-203/headback.stp");
  if (existsSync(headback)) {
    const parts = partsOf(topOf(await readStep(new Uint8Array(readFileSync(headback)), load)));
    check(parts.length === 1 && parts[0]?.tag === "030", `layers: headback.stp's part is on layer 030 (${parts.map((p) => p.tag ?? "none").join(", ")})`);
  } else console.log("  skipped headback.stp: occt-import-js has no test files here");
  const as1 = join(dir, "cax-if/as1-oc-214/as1-oc-214.stp");
  if (existsSync(as1)) {
    const parts = partsOf(topOf(await readStep(new Uint8Array(readFileSync(as1)), load)));
    const tagged = parts.filter((p) => p.tag !== undefined);
    const e = extentOf(tagged);
    check(tagged.length === 1 && tagged[0]?.tag === "256" && sameExtent(e.hi, [180, 150, 20]), `layers: as1-oc-214's plate is on layer 256 (${tagged.length} tagged, ${e.hi.map((v) => v.toFixed(0)).join(" x ")})`);
  }
}

// assembly placements. stepAssembly.ts reads each usage's ITEM_DEFINED_TRANSFORMATION from the text and walks the
// assembly down to every solid's box; occt-import-js applies the same placements itself. The check compares the
// centres of the two (the boxes themselves differ for a curved solid, whose vertices don't reach its surface) and
// needs every part matched on the three CAx-IF assemblies below. Other files do not agree yet (the screw, the s1
// parts, AS1 written in inches and dm1-id/dm1-pe), and the ledger lists them.
{
  const dir = join(dirname(createRequire(import.meta.url).resolve("occt-import-js/package.json")), "test/testfiles");
  const centre = (b: { lo: readonly number[]; hi: readonly number[] }): number[] => [0, 1, 2].map((k) => ((b.lo[k] as number) + (b.hi[k] as number)) / 2);
  for (const rel of ["cax-if/as1-oc-214/as1-oc-214.stp", "cax-if/as1-tu-203.stp", "cax-if/dm1-oc-214.stp"]) {
    const bytes = fileOf(dir, rel);
    if (!bytes) {
      console.log(`  skipped ${rel}: occt-import-js has no test files here`);
      continue;
    }
    const expected = placedSolidBoxes(new TextDecoder("latin1").decode(bytes)) ?? [];
    const parts = partsOf(topOf(await readStep(bytes, load)));
    const left = parts.map((p) => centre(boxOfPositions(p.faces.flat())));
    let matched = 0;
    for (const e of expected) {
      const c = centre(e);
      const j = left.findIndex((o) => o.every((v, k) => Math.abs(v - (c[k] as number)) < 0.5));
      if (j >= 0) {
        matched++;
        left.splice(j, 1);
      }
    }
    check(expected.length > 0 && expected.length === parts.length && matched === parts.length, `placements: ${rel}'s ${parts.length} parts sit where the file's usages put their ${expected.length} solids (${matched} centres agree)`);
  }
}

// an Inventor assembly from LibreDWG's test data: its tree, its seven parts, the triangles and the extents
const samples = process.env.DWG_SAMPLES;
if (samples) {
  const file = join(samples.replace(/^~(?=\/)/, homedir()), "libredwg/test/test-data/r11/ACEB10.stp");
  const t0 = performance.now();
  const f = await readStep(new Uint8Array(readFileSync(file)), load);
  console.log(`  ACEB10.stp read in ${Math.round(performance.now() - t0)} ms`);
  const top = topOf(f);
  check(top.parts.length === 0 && top.groups.length === 1, `ACEB10: one assembly group under the file (${top.groups.length} groups)`);
  const assembly = top.groups[0];
  check(assembly?.name === "EBC-10.iam (LevelofDetail1)", `ACEB10: the group is the assembly node (${assembly?.name})`);
  const named = assembly?.parts.map((p) => p.name).sort() ?? [];
  check(
    assembly?.parts.length === 7 && named.join("|") === ["Slotted Pan Head Machine Screw - Inch 4 - 40 x .25", "Slotted Pan Head Machine Screw - Inch 4 - 40 x .25", "Slotted Pan Head Machine Screw - Inch 4 - 40 x .25", "Slotted Pan Head Machine Screw - Inch 4 - 40 x .25", "Slotted Pan Head Machine Screw - Inch 4 - 40 x .25", "decal mini", "ebc-10 example"].join("|"),
    `ACEB10: seven named parts (${named.join("; ")})`,
  );
  const n = triangles(partsOf(top));
  check(n > 10_000 && n < 250_000, `ACEB10: a sane triangle count (${n.toLocaleString("en")})`);
  const e = extentOf(partsOf(top));
  check(sameExtent(e.lo, [0, 0, 0]) && sameExtent(e.hi, [63.5, 88.9, 34.93]), `ACEB10: extents 63.5 x 88.9 x 34.93 mm (${e.hi.map((v) => v.toFixed(2)).join(" x ")})`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
