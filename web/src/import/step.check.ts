// Checks the STEP and IGES readers under Node. Run from web/:
//   npx tsx src/import/step.check.ts
// A box and a two-object model, one of whose boxes has a blue top, are written by packages/step/src/write.ts and
// packages/step/src/igesWrite.ts and read back: the parts, their colours, names and extents in millimetres. The same STEP
// file is read through the converter (convert/read.ts), and bytes that aren't a STEP or IGES file fail with
// the message the editor shows. With DWG_SAMPLES set to a folder of public DWG files (LibreDWG's test-data,
// never committed), its r11/ACEB10.stp, an Autodesk Inventor assembly of seven named parts, reads as one
// group of those seven parts, with extents and a triangle count in range.
// Files from other programs that occt-import-js ships in its package (test/testfiles, so they come with
// npm install): the CAx-IF's AS1 assembly saved as AP203 edition 2 and as AP214 reads as the same 18
// parts filling the same 200 x 150 x 84 mm, and Inventor 2019's 10 mm cube reads from its IGES 5.3 file.

import "../convert/node.ts";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { describe, formatOfName, formats, readAny } from "../convert/index.ts";
import { exportIges } from "@rodeo.build/step/igesWrite";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { exportStep } from "@rodeo.build/step/write";
import { zipFiles } from "@rodeo.build/codecs";
import { gzipSync } from "node:zlib";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { occtLib } from "../app/occtLib.ts";
import { readIges, readStep, schemaNote, stepTextBytes } from "@rodeo.build/step/read";
import { splitStepBytes } from "@rodeo.build/step/stepSplit";
import { placedOnOf, placedSolidBoxes, placedSolidsOf } from "@rodeo.build/step/stepAssembly";
import { boxOfPositions, layersOfStep, type Box } from "@rodeo.build/step/stepLayers";
import { faceCount, facesOf } from "@rodeo.build/format";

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
    for (const f of facesOf(p))
      for (let i = 0; i < f.length; i += 3)
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], f[i + k]);
          hi[k] = Math.max(hi[k], f[i + k]);
        }
  return { lo, hi };
}

/** Whether two extents agree to a tenth of a millimetre. */
const sameExtent = (a: readonly number[], b: readonly number[]): boolean => a.every((v, k) => Math.abs(v - (b[k] as number)) < 0.1);

/** The faces of a part set, in all: each face is one triangle. */
const triangles = (parts: readonly MeshPart[]): number => parts.reduce((n, p) => n + faceCount(p), 0);

/** Each part's name and colour as "name colour", sorted, for comparing a set. */
const signature = (parts: readonly MeshPart[]): string[] => parts.map((p) => `${p.name} ${hexOf(p)}`).sort();

/** A file's shapes as a plain tree: its top's parts and groups, a file with no symbols. */
function topOf(f: MeshFile): MeshTreeNode {
  if (!f.tree) throw new Error("the reader gave no tree");
  return f.tree.top;
}

/** A tree's group and part names, in order, each indented by its depth: the names and nesting, not the triangles. */
function treeNames(n: MeshTreeNode, depth = 0): string[] {
  const pad = "  ".repeat(depth);
  return [...n.parts.map((p) => `${pad}P ${p.name}`), ...n.groups.flatMap((g) => [`${pad}G ${g.name}`, ...treeNames(g, depth + 1)])];
}

/**
 * STEP text with a second copy of its first solid (with the geometry it refers to) in a second shape representation of the
 * same product, related to the axis representation as the first is. A product whose two representations each hold a shape
 * is read by OpenCascade as a group of two parts, which a batched read must give too.
 */
function withSecondShape(text: string): string {
  const lines = text.split("\n");
  const byId = new Map<number, string>();
  for (const l of lines) {
    const m = /^#(\d+)=/.exec(l);
    if (m) byId.set(Number(m[1]), l);
  }
  const solid = [...byId].find(([, l]) => /=MANIFOLD_SOLID_BREP\(/.test(l))?.[0];
  if (solid === undefined) throw new Error("no solid to copy");
  // the solid's closure: every entity it refers to, itself included
  const closure = new Set<number>();
  for (const stack = [solid]; stack.length > 0; ) {
    const id = stack.pop() as number;
    if (closure.has(id) || !byId.has(id)) continue;
    closure.add(id);
    for (const r of (byId.get(id) as string).matchAll(/#(\d+)/g)) stack.push(Number(r[1]));
  }
  const top = Math.max(...byId.keys());
  const offset = top + 1000;
  const copies = [...closure].map((id) => (byId.get(id) as string).replace(/#(\d+)/g, (_, n: string) => `#${Number(n) + offset}`));
  // the axis representation (the writer's own frame) gives the second one its axis item and context
  const axisLine = [...byId].find(([, l]) => /=SHAPE_REPRESENTATION\('',\(#\d+\),#\d+\);/.test(l));
  const axis = /=SHAPE_REPRESENTATION\('',\(#(\d+)\),#(\d+)\);/.exec(axisLine?.[1] ?? "");
  if (!axisLine || !axis) throw new Error("no axis representation to relate to");
  const rep = top + 1;
  const extra = [`#${rep}=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#${axis[1]},#${solid + offset}),#${axis[2]});`, `#${top + 2}=SHAPE_REPRESENTATION_RELATIONSHIP('','',#${axisLine[0]},#${rep});`];
  const end = lines.lastIndexOf("ENDSEC;");
  return [...lines.slice(0, end), ...copies, ...extra, ...lines.slice(end)].join("\n");
}

const occt = await occtLib();
// the readers load the same instance for a file; a big file's batches each get a fresh one (stepSplit.check.ts)
const load = async () => occt;

// a STEP file of a box alone: one part, twelve triangles, the colour the file gives
{
  const r = exportStep(model([{ name: "Box", pieces: [{ color: "#00ff00", triangles: box(0, 0, 0, 1000, 1000, 1000) }] }]), false, "Box", new Date("2026-11-08T12:00:00Z"));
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
  const r = exportStep(twoObjects(), false, "Test", new Date("2026-11-08T12:00:00Z"));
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

// a product with two shapes, each a box in its own shape representation (the writer's box, with a second copy of its solid
// in a second representation), read whole and in two batches: the batches name and nest the parts as the whole read does
{
  const one = exportStep(model([{ name: "Box", pieces: [{ color: "#ff0000", triangles: box(0, 0, 0, 1000, 1000, 1000) }] }]), false, "Test", new Date("2026-11-08T12:00:00Z")).text;
  const two = withSecondShape(one);
  const whole = await readStep(bytesOf(two), load);
  const half = Math.floor(two.length / 2);
  check(splitStepBytes(bytesOf(two), half)?.length === 2, `two shapes: cut into two batches at half its size (${splitStepBytes(bytesOf(two), half)?.length ?? 1})`);
  const cut = await readStep(bytesOf(two), load, { batch: half });
  const names = (f: MeshFile): string => treeNames(topOf(f)).join("|");
  const wholeParts = partsOf(topOf(whole));
  check(wholeParts.length === 2 && triangles(wholeParts) === 24, `two shapes, whole: two boxes of 12 triangles (${wholeParts.length} parts, ${triangles(wholeParts)} triangles)`);
  check(names(cut) === names(whole), `two shapes in two batches: the tree's groups and part names equal the whole read's (${names(cut)} against ${names(whole)})`);
  check(triangles(partsOf(topOf(cut))) === 24, `two shapes in two batches: 24 triangles (${triangles(partsOf(topOf(cut)))})`);
}

// the same model as IGES, which keeps each object's name
{
  const r = exportIges(twoObjects(), false, "Test");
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
  const step = exportStep(twoObjects(), false, "Test");
  const d = describe(await readAny(bytesOf(step.text), "two.stp"));
  check(d.from === "step" && d.fromName === "STEP", `converter: a STEP file is read as STEP (${d.fromName})`);
  check(d.triangles === 24 && d.bounds3d !== null && sameExtent([d.bounds3d.x0, d.bounds3d.y0, d.bounds3d.z0], [0, 0, 0]) && sameExtent([d.bounds3d.x1, d.bounds3d.y1, d.bounds3d.z1], [4000, 1000, 1000]), `converter: its 24 triangles fill 4000 x 1000 x 1000 mm (${d.triangles}, ${JSON.stringify(d.bounds3d)})`);
  const iges = exportIges(twoObjects(), false, "Test");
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
  const r = exportStep(model([{ name: "Frame box", pieces: [{ color: "#808080", triangles: box(0, 0, 0, 1000, 2000, 3000) }] }]), false, "Frame", new Date("2026-12-06T12:00:00Z"));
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

// a body placed by a mapping (MAPPED_ITEM with REPRESENTATION_MAP). The corpus's mapped items are all in draughting
// models (the drawing's copies of a solid, which Rodeo does not read as bodies), so this file is made here: Rodeo's
// writer's 1000 x 2000 x 3000 mm box, moved out of the product's own representation into a representation map, which
// the product's representation places by a MAPPED_ITEM. A point of the mapped representation goes to target(origin^-1(p)),
// so the box comes out moved by target minus origin. occt-import-js places it too, and the two must agree.
{
  const r = exportStep(model([{ name: "Mapped box", pieces: [{ color: "#808080", triangles: box(0, 0, 0, 1000, 2000, 3000) }] }]), false, "Mapped", new Date("2026-12-07T12:00:00Z"));
  const m = /ADVANCED_BREP_SHAPE_REPRESENTATION\('[^']*',\(#(\d+),#(\d+)\),#(\d+)\);/.exec(r.text);
  const solid = /#(\d+)=MANIFOLD_SOLID_BREP/.exec(r.text)?.[1];
  check(m !== null && solid !== undefined, "mapped: Rodeo's writer's box has its root frame and solid in one representation");
  if (m && solid) {
    const [whole, axis, , ctx] = m;
    const axisOf = /#(\d+)=AXIS2_PLACEMENT_3D/.exec(r.text);
    const direction = (id: number, v: string): string => `#${id}=DIRECTION('',(${v}));`;
    const variant = (origin: string, target: string): string => {
      const body = r.text.replace(whole, `ADVANCED_BREP_SHAPE_REPRESENTATION('',(#${axis},#900009),#${ctx});`);
      const extra = [
        `#900001=CARTESIAN_POINT('',(${origin}));`,
        direction(900003, "0.,0.,1."),
        direction(900004, "1.,0.,0."),
        "#900002=AXIS2_PLACEMENT_3D('',#900001,#900003,#900004);",
        `#900005=CARTESIAN_POINT('',(${target}));`,
        "#900006=AXIS2_PLACEMENT_3D('',#900005,#900003,#900004);",
        `#900007=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#${solid}),#${ctx});`,
        "#900008=REPRESENTATION_MAP(#900002,#900007);",
        "#900009=MAPPED_ITEM('',#900008,#900006);",
      ].join("\n");
      const end = body.lastIndexOf("ENDSEC;");
      return body.slice(0, end) + extra + "\n" + body.slice(end);
    };
    check(axisOf !== null, "mapped: the box's root frame is in the file");
    // origin at the box's corner, target 5000 mm along x: the box moves 5000 mm
    const a = variant("0.,0.,0.", "5000.,0.,0.");
    const placedA = placedSolidBoxes(a);
    const eA = extentOf(partsOf(topOf(await readStep(bytesOf(a), load))));
    check(placedA?.length === 1 && sameExtent(placedA[0]?.lo ?? [0, 0, 0], [5000, 0, 0]) && sameExtent(placedA[0]?.hi ?? [0, 0, 0], [6000, 2000, 3000]), `mapped: a body placed at the target moves to 5000..6000 mm (${JSON.stringify(placedA?.[0] ?? null)})`);
    check(sameExtent(eA.lo, [5000, 0, 0]) && sameExtent(eA.hi, [6000, 2000, 3000]), `mapped: occt places it the same (${eA.lo.map((v) => v.toFixed(0)).join(", ")} to ${eA.hi.map((v) => v.toFixed(0)).join(", ")})`);
    // origin 1000 mm along x, target at the origin: the map's origin is taken to the target, so the box moves 1000 mm back
    const b = variant("1000.,0.,0.", "0.,0.,0.");
    const placedB = placedSolidBoxes(b);
    const eB = extentOf(partsOf(topOf(await readStep(bytesOf(b), load))));
    check(placedB?.length === 1 && sameExtent(placedB[0]?.lo ?? [0, 0, 0], [-1000, 0, 0]) && sameExtent(placedB[0]?.hi ?? [0, 0, 0], [0, 2000, 3000]), `mapped: the map's origin is taken to the target (${JSON.stringify(placedB?.[0] ?? null)})`);
    check(sameExtent(eB.lo, [-1000, 0, 0]) && sameExtent(eB.hi, [0, 2000, 3000]), `mapped: occt agrees on the origin case (${eB.lo.map((v) => v.toFixed(0)).join(", ")} to ${eB.hi.map((v) => v.toFixed(0)).join(", ")})`);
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
  const r = exportStep(two(), false, "Layers", new Date("2026-12-06T12:00:00Z"));
  const parts = partsOf(topOf(await readStep(bytesOf(r.text), load)));
  const tagOf = (p: MeshPart): string => p.tag ?? "";
  const byX = (p: MeshPart): number => Math.min(...facesOf(p).flatMap((f) => [f[0] ?? 0]));
  const tagged = parts.map((p) => `${byX(p) < 1500 ? "left" : "right"}=${tagOf(p)}`).sort();
  check(tagged.join(",") === "left=Walls,right=Roof", `layers: Rodeo's two bodies take their layers as tags (${tagged.join(", ")})`);
  const ap203 = exportStep(two(), false, "Layers", new Date("2026-12-06T12:00:00Z"), "ap203");
  check(!ap203.text.includes("PRESENTATION_LAYER_ASSIGNMENT") && partsOf(topOf(await readStep(bytesOf(ap203.text), load))).every((p) => p.tag === undefined), "layers: AP203 has no layers, so no tags");
  // a hand-written file: a quoted layer name with a semicolon and a doubled quote in it, the solid on it, and a
  // second solid on no layer
  const hand = layersOfStep(r.text.replace("PRESENTATION_LAYER_ASSIGNMENT('Walls'", "PRESENTATION_LAYER_ASSIGNMENT('Wa;l''ls'"));
  const walls = hand.shapes.filter((s) => s.layer?.startsWith("Wa;l")).length;
  check(walls === 1 && hand.shapes.length === 2, `layers: a layer name with ';' and a quote is read whole (${walls} shape on it of ${hand.shapes.length})`);
}
{
  // occt-import-js's own test files: a headback of an AP203 edition 2 assembly on layer 030 (one part, tagged), and
  // the AS1 assembly on layer 256 (its five solids, each used by one or more occurrences: all 18 parts are tagged,
  // the occurrences matched to their solids by where they sit, since occt names them after the assembly above them)
  const dir = join(dirname(createRequire(import.meta.url).resolve("occt-import-js/package.json")), "test/testfiles");
  const headback = join(dir, "cax-if/s1-tu-203/headback.stp");
  if (existsSync(headback)) {
    const parts = partsOf(topOf(await readStep(new Uint8Array(readFileSync(headback)), load)));
    check(parts.length === 1 && parts[0]?.tag === "030", `layers: headback.stp's part is on layer 030 (${parts.map((p) => p.tag ?? "none").join(", ")})`);
  } else console.log("  skipped headback.stp: occt-import-js has no test files here");
  const as1 = join(dir, "cax-if/as1-oc-214/as1-oc-214.stp");
  if (existsSync(as1)) {
    const parts = partsOf(topOf(await readStep(new Uint8Array(readFileSync(as1)), load)));
    const tagged = parts.filter((p) => p.tag === "256");
    check(parts.length === 18 && tagged.length === 18, `layers: as1-oc-214's 18 parts are all on layer 256 (${tagged.length} of ${parts.length} tagged)`);
  }
  const as1Tu = join(dir, "cax-if/as1-tu-203.stp");
  if (existsSync(as1Tu)) {
    // AP203 has no layers in the file's own terms, but edition 2 does: the same five solids on 256
    const parts = partsOf(topOf(await readStep(new Uint8Array(readFileSync(as1Tu)), load)));
    check(parts.length === 18 && parts.every((p) => p.tag === "256"), `layers: as1-tu-203 (AP203 edition 2) has its 18 parts on layer 256 (${parts.filter((p) => p.tag === "256").length} tagged)`);
  }
}

// assembly placements. stepAssembly.ts reads each usage's ITEM_DEFINED_TRANSFORMATION from the text and walks the
// assembly down to every solid's box; occt-import-js applies the same placements itself. A solid's box from its
// vertices is its true box only when its faces are planar: a cylinder's or a sphere's vertices sit on its edges,
// so its box comes out smaller than its mesh (the screw, the bolts of dm1). So the check compares the centres of
// the solids whose vertex box has the size of the mesh's (the planar ones), and counts the rest as curved, not
// compared. Every file must have the same number of solids as occt gives parts, and at least one compared solid.
{
  const dir = join(dirname(createRequire(import.meta.url).resolve("occt-import-js/package.json")), "test/testfiles");
  const centre = (b: { lo: readonly number[]; hi: readonly number[] }): number[] => [0, 1, 2].map((k) => ((b.lo[k] as number) + (b.hi[k] as number)) / 2);
  const size = (b: { lo: readonly number[]; hi: readonly number[] }): number[] => [0, 1, 2].map((k) => (b.hi[k] as number) - (b.lo[k] as number));
  const files: [string, string][] = [
    ["cax-if/as1-oc-214/as1-oc-214.stp", "AS1 as AP214"],
    ["cax-if/as1-tu-203.stp", "AS1 as AP203 edition 2"],
    ["cax-if/as1_pe_203.stp", "AS1 in inches (Pro/ENGINEER's AP203)"],
    ["cax-if/dm1-oc-214.stp", "dm1 from OpenCascade"],
    ["cax-if/dm1-id-214.stp", "dm1 from I-DEAS (centimetres, inch conversion)"],
    ["cax-if/dm1-pe-214.stp", "dm1 from Pro/ENGINEER (inch conversion)"],
  ];
  for (const [rel, what] of files) {
    const bytes = fileOf(dir, rel);
    if (!bytes) {
      console.log(`  skipped ${rel}: occt-import-js has no test files here`);
      continue;
    }
    const expected = placedSolidBoxes(new TextDecoder("latin1").decode(bytes)) ?? [];
    const parts = partsOf(topOf(await readStep(bytes, load)));
    const meshes = parts.map((p) => boxOfPositions(facesOf(p).flat()));
    const used = new Set<number>();
    let compared = 0;
    let agree = 0;
    for (const e of expected) {
      const sz = size(e);
      const j = meshes.findIndex((m, k) => !used.has(k) && size(m).every((v, i) => Math.abs(v - (sz[i] as number)) < 0.5));
      if (j < 0) continue;
      used.add(j);
      compared++;
      const c = centre(e);
      if (centre(meshes[j] as Box).every((v, k) => Math.abs(v - (c[k] as number)) < 0.5)) agree++;
    }
    console.log(`  ${what}: ${expected.length} solids placed, ${compared} planar ones compared, ${agree} agree`);
    check(expected.length === parts.length && compared > 0 && agree === compared, `placements: ${rel} (${what}): ${parts.length} parts, the ${compared} planar solids' centres agree with the file's usages (${agree}/${compared})`);
    // every solid, curved ones too: its extreme vertices, placed by the file's usages, are points of occt's meshes
    // (occt cuts each edge at its vertices), so a placement that is off by more than 0.01 mm misses
    const solids = placedSolidsOf(layersOfStep(new TextDecoder("latin1").decode(bytes)))?.solids.filter((x) => x.kind === "brep") ?? [];
    const points = parts.flatMap((p) => facesOf(p).flat());
    const on = solids.filter((x) => placedOnOf([x], points) === x).length;
    console.log(`  ${what}: ${on} of ${solids.length} solids have every extreme vertex on occt's meshes`);
    check(solids.length > 0 && on === solids.length, `placements: ${rel}: every solid's extreme vertices, as placed, are points of occt's meshes, curved solids included (${on}/${solids.length})`);
  }
  // a single part's own box is flat in z on its vertices, so its x and y centres are what compare
  for (const rel of ["cax-if/s1_pe_214/head_back_prt.stp", "cax-if/s1-tu-203/headback.stp"]) {
    const bytes = fileOf(dir, rel);
    if (!bytes) {
      console.log(`  skipped ${rel}: occt-import-js has no test files here`);
      continue;
    }
    const expected = placedSolidBoxes(new TextDecoder("latin1").decode(bytes)) ?? [];
    const parts = partsOf(topOf(await readStep(bytes, load)));
    const e = expected[0];
    const m = parts[0] ? boxOfPositions(facesOf(parts[0]).flat()) : null;
    const ce = e ? centre(e) : [NaN, NaN];
    const cm = m ? centre(m) : [NaN, NaN];
    check(expected.length === 1 && parts.length === 1 && Math.abs((ce[0] as number) - (cm[0] as number)) < 0.5 && Math.abs((ce[1] as number) - (cm[1] as number)) < 0.5, `placements: ${rel}: one single part, its x and y centres agree with the file (${ce.slice(0, 2).map((v) => v.toFixed(1)).join(", ")} against ${cm.slice(0, 2).map((v) => v.toFixed(1)).join(", ")})`);
    const single = placedSolidsOf(layersOfStep(new TextDecoder("latin1").decode(bytes)))?.solids.filter((x) => x.kind === "brep") ?? [];
    const onSingle = single.filter((x) => placedOnOf([x], parts.flatMap((p) => facesOf(p).flat())) === x).length;
    check(single.length === 1 && onSingle === 1, `placements: ${rel}: the part's extreme vertices are points of occt's mesh (${onSingle}/${single.length})`);
  }
}


// containers and schemas. A .stpz is a zip holding one .stp or .step member (other members are ignored; a zip
// with none, or with two, is refused), and a .stpZ is gzip (the form STEMFIE's and KiCad's libraries ship). Both are
// built here, with Rodeo's zip writer and Node's gzip. The header's FILE_SCHEMA is said in the read's warnings.
{
  const text = exportStep(model([{ name: "Zipped box", pieces: [{ color: "#808080", triangles: box(0, 0, 0, 1000, 1000, 1000) }] }]), false, "Zipped", new Date("2026-12-07T12:00:00Z")).text;
  const body = bytesOf(text);
  const refusedWith = async (f: () => Promise<unknown>, what: string): Promise<void> => {
    try {
      await f();
      check(false, `${what}: refused`);
    } catch (e) {
      check(e instanceof Error && e.message === what, `${what} (${e instanceof Error ? e.message : String(e)})`);
    }
  };
  const gz = await readStep(gzipSync(body), load);
  check(partsOf(topOf(gz)).length === 1 && triangles(partsOf(topOf(gz))) === 12, `stpZ: a gzipped STEP file is inflated and read (${triangles(partsOf(topOf(gz)))} triangles)`);
  const one = await readStep(zipFiles([["Zipped.stp", body]]), load);
  check(partsOf(topOf(one)).length === 1 && triangles(partsOf(topOf(one))) === 12, "stpz: a zip holding one .stp is unzipped and read (1 part, 12 triangles)");
  const withReadme = await readStep(zipFiles([["readme.txt", bytesOf("not a model")], ["Zipped.step", body]]), load);
  check(partsOf(topOf(withReadme)).length === 1, "stpz: other members of the zip are ignored (a readme beside the .step)");
  await refusedWith(() => readStep(zipFiles([["readme.txt", bytesOf("not a model")]]), load), "the zip holds no .stp or .step file");
  await refusedWith(() => readStep(zipFiles([["a.stp", body], ["b.stp", body]]), load), "the zip holds 2 .stp or .step files, not one");
  check(stepTextBytes(body) === body, "stpz: bytes that are not a zip or gzip are read as they are");
  const schemas: [string, string][] = [
    ["ap203", "AP203 (configuration controlled design)"],
    ["ap214", "AP214 (automotive design)"],
    ["ap242", "AP242 (managed model-based 3D engineering)"],
  ];
  for (const [version, phrase] of schemas) {
    const file = exportStep(model([{ name: "Schema box", pieces: [{ color: "#808080", triangles: box(0, 0, 0, 1000, 1000, 1000) }] }]), false, "Schema", new Date("2026-12-07T12:00:00Z"), version as "ap203" | "ap214" | "ap242").text;
    const f = await readStep(bytesOf(file), load);
    check(f.warnings?.some((w) => w.includes(phrase)) === true, `schema: a ${version} file's header is said in the read (${f.warnings?.join("; ") ?? "no warning"})`);
  }
  check(schemaNote(bytesOf("ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AP999_UNKNOWN { 1 0 10303 999 1 1 1 1 }'));\n")) === "the file's schema is AP999_UNKNOWN { 1 0 10303 999 1 1 1 1 }", "schema: a schema Rodeo does not name is said as it is written");
  check(schemaNote(bytesOf("ISO-10303-21;\nHEADER;\nENDSEC;\n")) === null, "schema: a file with no FILE_SCHEMA names none");
  // the real public files of STEPZ_SAMPLES (a folder of .stpz and .stpZ files), one row each
  const folder = process.env.STEPZ_SAMPLES;
  if (folder) {
    for (const name of readdirSync(folder).sort()) {
      if (!/\.(stpz|stpZ|stp|step)$/i.test(name)) continue;
      const bytes = new Uint8Array(readFileSync(join(folder, name)));
      try {
        const f = await readStep(bytes, load);
        const parts = partsOf(topOf(f));
        console.log(`  ${name}: ${parts.length} parts, ${triangles(parts)} triangles; ${f.warnings?.join("; ") ?? "no schema note"}`);
        check(parts.length > 0, `${name}: read with parts`);
      } catch (e) {
        check(false, `${name}: read (${e instanceof Error ? e.message : String(e)})`);
      }
    }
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

// the NIST PMI files (STEP_PMI_SAMPLES, a folder of public files, never committed). nist_stc_07 is refused by OpenCascade
// unless the face usages are left out of the text it reads (stepSplit.ts withoutFaceUsages), and reads whole then. A file
// cut into batches (a quarter of its size, the app's batch path with a lower threshold) gives the same parts, PMI lines and
// PMI sets as the whole read, and the same triangles within 1% (OpenCascade meshes a solid a little differently in a batch)
const nist = process.env.STEP_PMI_SAMPLES;
if (nist) {
  const readNist = async (name: string, divisor?: number): Promise<MeshFile> => {
    const bytes = new Uint8Array(readFileSync(join(nist, name)));
    return readStep(bytes, load, divisor === undefined ? {} : { batch: Math.floor(bytes.length / divisor) });
  };
  const pmiLines = (f: MeshFile): number => {
    const n = (t: MeshTreeNode): number => (t.lines?.length ?? 0) + t.groups.reduce((s, g) => s + n(g), 0);
    return n(topOf(f));
  };
  const pmiSets = (f: MeshFile): number => partsOf(topOf(f)).filter((p) => (p.extras as { step?: { sets?: object } } | undefined)?.step?.sets).length;
  const stc07 = partsOf(topOf(await readNist("nist_stc_07_asme1_ap242-e3.stp")));
  check(stc07.length === 196 && triangles(stc07) === 43973, `nist_stc_07: read past the face usage that OpenCascade refuses (${stc07.length} parts, ${triangles(stc07)} triangles)`);
  const stc07Batched = await readNist("nist_stc_07_asme1_ap242-e3.stp", 4);
  check(partsOf(topOf(stc07Batched)).length === 196 && Math.abs(triangles(partsOf(topOf(stc07Batched))) - 43973) <= 43973 * 0.01, `nist_stc_07 in quarter-size batches: 196 parts, triangles within 1% (${triangles(partsOf(topOf(stc07Batched)))})`);
  const whole = await readNist("nist_ftc_10_asme1_ap242-e2.stp");
  const batched = await readNist("nist_ftc_10_asme1_ap242-e2.stp", 4);
  const wholeParts = partsOf(topOf(whole));
  const batchedParts = partsOf(topOf(batched));
  check(wholeParts.length === 13 && triangles(wholeParts) === 37334 && pmiSets(whole) === 13, `nist_ftc_10 whole: 13 parts, 37334 triangles, 13 parts with PMI sets (${wholeParts.length}, ${triangles(wholeParts)}, ${pmiSets(whole)})`);
  check(batchedParts.length === wholeParts.length && triangles(batchedParts) === triangles(wholeParts), `nist_ftc_10 in quarter-size batches: the same parts and triangles (${batchedParts.length}, ${triangles(batchedParts)})`);
  check(pmiSets(batched) === pmiSets(whole), `nist_ftc_10 in batches: the same parts carry PMI sets (${pmiSets(batched)} against ${pmiSets(whole)})`);
  check(pmiLines(batched) === pmiLines(whole) && pmiLines(whole) === 4081, `nist_ftc_10 in batches: each PMI line once (${pmiLines(batched)} against ${pmiLines(whole)})`);
}

// every NIST file that reads whole, at a quarter of its size (the batch path with a lower threshold), one row each: the batched
// tree's group and part names and nesting against the whole read's, and the triangles of each. Some files still name their parts
// differently (the STEP page says why): those are listed here and are not checked for names, but their rows still print
const namesDiffer = new Set<string>([
  "nist_ctc_02_asme1_ap242-e2.stp", // whole read names the one product as a group; the batch names the part
  "nist_ctc_04_asme1_ap203.stp", // part order: SHELL before SOLID in the batches
  "nist_ftc_06_asme1_ap242-e2.stp", // PMI group names (pmiGroupOf, not batched)
  "nist_stc_07_asme1_ap242-e3.stp", // a one-triangle part COMPOUND whole, SOLID batched: order and name
  "nist_stc_08_asme1_ap242-e3.stp", // blank-named product: SOLID whole, SHELL batched
]);
if (nist) {
  for (const name of readdirSync(nist).filter((f) => /\.stp$/.test(f)).sort()) {
    const bytes = new Uint8Array(readFileSync(join(nist, name)));
    let whole: MeshFile;
    try {
      whole = await readStep(bytes, load);
    } catch {
      console.log(`  ${name}: refused whole, so not compared`);
      continue;
    }
    const batch = Math.floor(bytes.length / 4);
    const cut = await readStep(bytes, load, { batch });
    const wp = partsOf(topOf(whole));
    const cp = partsOf(topOf(cut));
    const wt = triangles(wp);
    const ct = triangles(cp);
    const same = treeNames(topOf(whole)).join("\n") === treeNames(topOf(cut)).join("\n");
    const batches = splitStepBytes(bytes, batch)?.length ?? 1;
    console.log(`  ${name}: ${batches} batches; parts ${wp.length} whole, ${cp.length} batched; names and groups ${same ? "equal" : "differ"}; triangles ${wt} whole, ${ct} batched (${ct - wt >= 0 ? "+" : ""}${ct - wt})`);
    check(Math.abs(ct - wt) <= Math.max(1, wt * 0.01), `${name}: batched triangles within 1% of the whole read (${ct} against ${wt})`);
    if (!namesDiffer.has(name)) check(same, `${name}: the batched tree's groups and part names equal the whole read's`);
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
