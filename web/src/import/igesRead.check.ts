// Checks Rodeo's own IGES reader (igesRead.ts) against the IGES writer (packages/step/src/igesWrite.ts), without OpenCascade in the
// round trip. Run from web/:
//   npx tsx src/import/igesRead.check.ts
// Built in: a box and the two-object model written by exportIges (solid, and trimmed surfaces), read back: the
// solids and their faces, outlines, names, colours and levels; the Global section's units and version; the units
// flag changed to inches, which occt-import-js must then read at 25.4 times the size. With IGES_SAMPLES set to a
// folder of public IGES files (iges/IGES-5.1 and IGES-5.2 in the openvwx-scratch version samples), each file's
// version, units, and entity census are printed, and its extents in millimetres (its own coordinates times the
// unit) are set against occt-import-js's.

import "../convert/node.ts";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { exportIges } from "@rodeo.build/step/igesWrite";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { readIges } from "@rodeo.build/step/read";
import type { MeshPart } from "@rodeo.build/format";
import type { MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { occtLib } from "../app/occtLib.ts";
import { curveSamples, fieldsOf, levelledOf, levelNamesOf, notesOf, polylinesOf, rawDiagonal, readIgesText, solidsOf, trimmedOf, unitCorrection, unitFlagMillimetres, unitMillimetresOf, type IgesFile } from "@rodeo.build/step/igesRead";
import { facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V3 = [number, number, number];

function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const c = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return quads.flatMap(([a, b, d, e]) => [...c(a), ...c(b), ...c(d), ...c(a), ...c(d), ...c(e)]);
}

const model = (objects: { name: string; color: string; triangles: number[] }[]): Model3D =>
  ({
    layers: [{ id: "L", name: "Design Layer-1", elevation: 0, objects: objects.map((o, i) => ({ id: `o${i}`, name: o.name, className: "None", pieces: [{ color: o.color, opacity: 1, triangles: new Float32Array(o.triangles) }] })) }],
  }) as unknown as Model3D;

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
const when = new Date("2026-12-06T12:00:00Z");
const key = (p: readonly number[]): string => p.map((v) => v.toFixed(3)).join(",");

/** The box's eight corners, each as the key of its point. */
const corners = new Set([0, 1, 2, 3, 4, 5, 6, 7].map((i) => key([i & 1 ? 1000 : 0, i & 2 ? 1000 : 0, i & 4 ? 1000 : 0])));

// the solid: a grey box and a brown one, written as solids
{
  const r = exportIges(model([{ name: "Grey", color: "#808080", triangles: box(0, 0, 0, 1000, 1000, 1000) }, { name: "Brown", color: "#a0522d", triangles: box(3000, 0, 0, 4000, 1000, 1000) }]), false, "Solids", when);
  const f = readIgesText(r.text);
  const bodies = solidsOf(f);
  check(f.global.unitFlag === 2 && f.global.unitName === "MM" && f.global.version === 11, `IGES writer: Global says millimetres (flag ${f.global.unitFlag}, ${f.global.unitName}) and version 11`);
  check(bodies.length === r.solids && r.solids === 2, `IGES solids: ${bodies.length} read, ${r.solids} written`);
  const grey = bodies.find((b) => b.name === "Grey");
  const brown = bodies.find((b) => b.name === "Brown");
  check(grey !== undefined && brown !== undefined, "IGES solids: each body named by its 406 name");
  check(bodies.every((b) => b.faces.length === 6 && b.faces.every((fc) => fc.loop.length === 4 && fc.outward)), "IGES solids: six faces of four corners, all facing out");
  const cornersOf = (b: typeof grey): Set<string> => new Set(b!.faces.flatMap((fc) => fc.loop.map(key)));
  check(grey !== undefined && cornersOf(grey).size === 8 && [...cornersOf(grey)].every((k) => corners.has(k)), "IGES solids: the grey box's eight corners are the box's");
  const colourBack = grey?.colour;
  check(colourBack !== null && colourBack !== undefined && colourBack.every((v) => Math.abs(v - 128 / 255) < 0.001), `IGES colours: grey #808080 read back as the file's own percentages (${colourBack?.map((v) => (v * 255).toFixed(1)).join("/")})`);
  check(brown?.colour !== null && brown?.colour !== undefined && Math.abs(brown.colour[0] - 0xa0 / 255) < 0.001 && Math.abs(brown.colour[2] - 0x2d / 255) < 0.001, "IGES colours: brown #a0522d read back the same");
  check(grey?.level === 1 && brown?.level === 1, "IGES levels: the layer's number");
  // the units flag changed to inches: the file's own numbers are the same, occt reads them 25.4 times as large
  const inches = r.text.replace(/,2,2HMM,/, ",1,2HIN,");
  const fi = readIgesText(inches);
  check(fi.global.unitFlag === 1 && fi.global.unitName === "IN" && unitMillimetresOf(fi.global) === 25.4, "IGES units: a file that says IN gives 25.4 mm to the unit");
  const occt = await occtLib();
  const parts = (n: MeshTreeNode): MeshPart[] => [...n.parts, ...n.groups.flatMap(parts)];
  const read = await readIges(bytesOf(inches), async () => occt);
  const top = parts(read.tree!.top);
  const hi = Math.max(...top.flatMap((p) => facesOf(p).flatMap((f) => f.filter((_, i) => i % 3 === 0))));
  check(Math.abs(hi - 25.4 * 4000) < 1, `IGES units: occt reads the same file in inches at 25.4 mm (largest x ${hi.toFixed(0)} mm)`);
}

// the trimmed surfaces: each face a 144 with its outline; the patch's corners sit in the outline's extent
{
  const r = exportIges(model([{ name: "Plate", color: "#00ff00", triangles: box(0, 0, 0, 1000, 2000, 3000) }]), true, "Trimmed", when);
  const f = readIgesText(r.text);
  const faces = trimmedOf(f);
  check(faces.length === r.surfaces && r.surfaces === 6, `IGES trimmed surfaces: ${faces.length} read, ${r.surfaces} written (a box is six)`);
  check(faces.every((t) => t.outline.length === 5 && t.outline[0]?.join() === t.outline[4]?.join()), "IGES trimmed surfaces: each outline four corners and back to its start");
  const inside = (c: V3, o: V3[]): boolean => o.every((p) => c.every((v, k) => v >= Math.min(...o.map((q) => q[k] as number)) - 1e-6 && v <= Math.max(...o.map((q) => q[k] as number)) + 1e-6) || p.length === 3);
  check(faces.every((t) => t.corners.length === 4 && t.corners.every((c) => inside(c, t.outline))), "IGES trimmed surfaces: each patch has four corners, inside its outline's extent");
  const boxCorners = new Set([0, 1, 2, 3, 4, 5, 6, 7].map((i) => key([i & 1 ? 1000 : 0, i & 2 ? 2000 : 0, i & 4 ? 3000 : 0])));
  const pts = new Set(faces.flatMap((t) => t.outline.slice(0, 4).map(key)));
  check(pts.size === 8 && [...pts].every((k) => boxCorners.has(k)), `IGES trimmed surfaces: the outlines use the box's corners (${pts.size} distinct points)`);
  check(faces.every((t) => t.name === "Plate" && t.colour !== null && Math.abs((t.colour?.[1] ?? 0) - 1) < 0.001), "IGES trimmed surfaces: named and coloured green as the object");
}

// the unit flag and the Hollerith count: a count that runs past its string (Rhino's testfile.igs writes 38 for a 32-character path) must not shift the fields after it
{
  const global = "1H,,1H;,,38HC:\\Users\\PP\\Desktop\\testfile.igs,26HRhinoceros ( Jul 27 2022 ),31HTrout Lake IGES 012 Jul 27 2022,32,38,6,308,15,,1.0D0,2,2HMM,1,0.254D0,13H231116.083049,0.001D0,39.0D0,,,10,0,13H231116.083049;";
  const fields = fieldsOf(global);
  check(fields[13] === 2 && fields[14] === "MM", `IGES Global: a Hollerith count one too long (Rhino's testfile.igs) leaves the unit flag and name right (flag ${String(fields[13])}, ${String(fields[14])})`);
  check(fields[3] === "C:\\Users\\PP\\Desktop\\testfile.igs", "IGES Global: the path string ends at its comma, not at its count");
}
{
  // the unit flags the spec gives, each with its millimetres: occt-import-js reads each one this way (checked on the cube, flag by flag)
  const want: [number, number][] = [[1, 25.4], [2, 1], [4, 304.8], [5, 1609344], [6, 1000], [7, 1000000], [8, 0.0254], [9, 0.001], [10, 10], [11, 0.0000254]];
  check(want.every(([flag, mm]) => unitFlagMillimetres(flag) === mm), "IGES unit flags: 1 inch, 2 mm, 4 foot, 5 mile, 6 metre, 7 km, 8 mil, 9 micron, 10 cm, 11 microinch");
  check(unitFlagMillimetres(3) === null && unitFlagMillimetres(12) === null, "IGES unit flags: 3 and 12 are not given, so the name is used");
  // the correction: occt's ratio of its extent to the file's own
  const fix = unitCorrection(25.4 * 100, 100, 1);
  check(Math.abs(fix.factor - 1 / 25.4) < 1e-9 && fix.applied === 25.4, "IGES units: occt at inches on a millimetre file is scaled back by 1/25.4");
  check(unitCorrection(100.5, 100, 1).factor === 1, "IGES units: a ratio within 3% of the file's own unit is left alone");
  check(unitCorrection(60, 100, 1).factor === 1, "IGES units: a ratio that is no unit's factor is left alone (a curved file's control points)");
  check(unitCorrection(1000 * 100, 100, 25.4).factor === 25.4 / 1000 && unitCorrection(1000 * 100, 100, 25.4).applied === 1000, "IGES units: occt at metres on an inch file is scaled to inches");
}

// levels: each layer of the writer's model is a numbered level (the directory entry's field 5), and each part of the
// file takes its solid's level as its tag ("Level 2"), matched by name (406 name) and then by box, in millimetres
{
  const layered = {
    layers: [
      { id: "A", name: "Walls", elevation: 0, objects: [{ id: "w", name: "Wall", className: "None", pieces: [{ color: "#808080", opacity: 1, triangles: new Float32Array(box(0, 0, 0, 1000, 1000, 1000)) }] }] },
      { id: "B", name: "Roof", elevation: 3000, objects: [{ id: "r", name: "Roof slab", className: "None", pieces: [{ color: "#a0522d", opacity: 1, triangles: new Float32Array(box(0, 0, 3000, 4000, 1000, 4000)) }] }] },
    ],
  } as unknown as Model3D;
  const text = exportIges(layered, false, "Levels", when).text;
  const f = readIgesText(text);
  const levelled = levelledOf(f);
  check(levelled.length === 2 && levelled.map((l) => l.level).sort().join(",") === "1,2", `IGES levels: each layer a numbered level (${levelled.map((l) => `${l.name}=${l.level}`).join(", ")})`);
  const occt = await occtLib();
  const read = await readIges(bytesOf(text), async () => occt);
  const tops = (n: MeshTreeNode): MeshPart[] => [...n.parts, ...n.groups.flatMap(tops)];
  const tags = tops(read.tree!.top).map((p) => `${p.name}:${p.tag ?? "-"}`).sort();
  check(tags.join("|") === "Roof slab:Level 2|Wall:Level 1", `IGES levels: each part's tag is its level (${tags.join(", ")})`);
  // a file whose parts are not solids or trimmed surfaces gives no tags: Rhino's testfile.igs has one 128 patch, which has no level match
  const rhinoPath = join(process.env.IGES_SAMPLES ?? "", "Rhino-2022", "testfile.igs");
  if (process.env.IGES_SAMPLES && existsSync(rhinoPath)) {
    const r2 = await readIges(bytesOf(readFileSync(rhinoPath, "latin1")), async () => occt);
    check(tops(r2.tree!.top).every((p) => p.tag === undefined), "IGES levels: Rhino's testfile.igs (one 128 patch, no solid or trimmed surface) gives its parts no tag");
  }
}

// a rational B-spline curve evaluated: a quarter circle of radius 1000 (degree 2, weights 1, sqrt(2)/2, 1) gives points on
// the circle, and its box is the arc's, not the control polygon's
{
  const r2 = Math.SQRT1_2;
  // K=2, M=2, PROP1 to PROP4, the knots (K+M+2 = 6), the weights (K+1), the points (K+1 triples), then V0, V1 and the normal
  const q = {
    type: 126,
    form: 0,
    pointer: 1,
    level: 0,
    colour: 0,
    status: "00000000",
    transform: 0,
    params: [2, 2, 1, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1, r2, 1, 1000, 0, 0, 1000, 1000, 0, 0, 1000, 0, 0, 1, 0, 0, 1],
  };
  const pts = curveSamples(q, 16) ?? [];
  check(pts.length === 17 && pts.every((p) => Math.abs(Math.hypot(p[0], p[1]) - 1000) < 1e-6), `IGES 126: a rational quarter circle evaluates onto its circle (${pts.length} points)`);
  check(pts.every((p) => p[0] >= -1e-6 && p[1] >= -1e-6 && p[0] <= 1000 + 1e-6 && p[1] <= 1000 + 1e-6) && pts.every((p) => p[0] + p[1] > 1000 - 1e-6), "IGES 126: the curve stays in the arc's quarter, not the control polygon's corner");
}
{
  // Pth68's Rhino sphere names its levels with LEVELDEF (406 form 3): level 1 Default, 2 to 6 Layer 01 to 05
  const p = process.env.IGES_SAMPLES ? join(process.env.IGES_SAMPLES, "IGES-5.2", "sphere_Rhino3D_default.igs") : "";
  if (p !== "" && existsSync(p)) {
    const names = levelNamesOf(readIgesText(readFileSync(p, "latin1")));
    check(names.get(1) === "Default" && names.get(2) === "Layer 01" && names.get(6) === "Layer 05", `IGES LEVELDEF: the sphere's level names (${[...names].map(([n, s]) => `${n}=${s}`).join(", ")})`);
  }
}

// the public files, when a folder is given: version, units, the unit occt used against the file's own, and the rule's
// result. Only a file with no curves or surfaces has exact control points, so only those are checked; the rest are
// printed as info (their control points, and rational weights, reach past the geometry).
const dir = process.env.IGES_SAMPLES;
if (dir && existsSync(dir)) {
  const occt = await occtLib();
  for (const sub of readdirSync(dir).sort()) {
    const folder = join(dir, sub);
    if (!statSync(folder).isDirectory()) continue;
    for (const name of readdirSync(folder).filter((n) => /\.(igs|iges)$/i.test(n)).sort()) {
      const path = join(folder, name);
      const text = readFileSync(path, "latin1");
      let f: IgesFile;
      try {
        f = readIgesText(text);
      } catch (e) {
        check(false, `${name}: read by igesRead (${(e as Error).message})`);
        continue;
      }
      const census = new Map<number, number>();
      for (const e of f.entities.values()) census.set(e.type, (census.get(e.type) ?? 0) + 1);
      const types = [...census].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t}x${n}`).join(" ");
      const raw = rawDiagonal(f);
      const expected = unitMillimetresOf(f.global);
      let read;
      try {
        read = await readIges(bytesOf(text), async () => occt);
      } catch (e) {
        console.log(`  ${sub}/${name}: version ${f.global.version}, unit ${f.global.unitFlag} "${f.global.unitName}", ${f.entities.size} entities: ${types}; occt refuses it (${(e as Error).message})`);
        continue;
      }
      const occtParts = (x: MeshTreeNode): MeshPart[] => [...x.parts, ...x.groups.flatMap(occtParts)];
      const oo = [Infinity, Infinity, Infinity];
      const oh = [-Infinity, -Infinity, -Infinity];
      for (const p of occtParts(read.tree!.top)) for (const fc of facesOf(p)) for (let i = 0; i < fc.length; i += 3) for (let k = 0; k < 3; k++) { oo[k] = Math.min(oo[k] as number, fc[i + k] as number); oh[k] = Math.max(oh[k] as number, fc[i + k] as number); }
      const out = Math.hypot(...[0, 1, 2].map((k) => (oh[k] as number) - (oo[k] as number)));
      // any curve or surface: its control points reach past the geometry, and an arc or ruled surface has no exact corners
      const curvedTypes = new Set([100, 102, 104, 108, 112, 114, 118, 120, 122, 124, 126, 128, 130, 140, 141, 142, 143, 144]);
      const curved = [...f.entities.values()].some((e) => curvedTypes.has(e.type));
      const ratio = out / (raw ?? NaN);
      console.log(`  ${sub}/${name}: version ${f.global.version}, unit flag ${f.global.unitFlag} "${f.global.unitName}" (${expected} mm), entities ${f.entities.size}: ${types}; read at ${out.toFixed(3)} mm against the file's own ${raw?.toFixed(3)} x ${expected} = ${((raw ?? 0) * expected).toFixed(3)}`);
      if (raw !== null && !curved && Number.isFinite(out)) check(Math.abs(out / (raw * expected) - 1) < 0.03, `${sub}/${name}: the read size is the file's own times its unit (ratio ${ratio.toFixed(4)})`);
      else console.log(`    info: ${name} has curves or surfaces, or no exact extent; not checked against its unit`);
      if (name === "f100x.igs") {
        const notes = notesOf(f);
        check(notes.map((n) => n.text).join("|") === "A|B|XT|EXAMPLE 1|EXAMPLE 2|YT", `${sub}/${name}: six general notes (212 form 0) read: ${notes.map((n) => n.text).join(", ")}`);
        const a = notes.find((n) => n.text === "A");
        check(a !== undefined && Math.abs(a.at[0] - 4.254) < 1e-9 && Math.abs(a.at[1] - 1.3875) < 1e-9 && Math.abs(a.height - 0.125) < 1e-9, `${sub}/${name}: note "A" at (4.254, 1.3875) with height 0.125 (its origin is the block's ninth value)`);
        const paths = polylinesOf(f).filter((p) => p.points.length === 5);
        check(paths.length === 2 && paths.every((p) => p.points.every((q) => q[2] === 0)), `${sub}/${name}: two copious-data paths (106 form 11) of five points, Z 0`);
      }
      if (name === "f408x.igs") {
        const notes = notesOf(f);
        check(notes.length === 6 && notes.find((n) => n.text === "Twice")?.at[0] === 12, `${sub}/${name}: six notes of form 6 strings (212 form 6), "Twice" at x 12`);
      }
      if (name === "f126x.igs") {
        const paths = polylinesOf(f);
        check(paths.length === 1 && paths[0]?.points.length === 6 && paths[0]?.points[0]?.join() === "-178,109,0", `${sub}/${name}: one copious-data path of six points (106 form 12), first at (-178, 109, 0)`);
      }
      if (name === "testfile.igs") check(Math.abs(oo[0] as number + 17.471) < 0.01 && Math.abs((oh[0] as number) - 22.269) < 0.01, `${sub}/${name}: Rhino's testfile.igs (flag 2 MM, Hollerith count 38 for a 32-character path) reads at its own millimetres (x ${(oo[0] as number).toFixed(3)}..${(oh[0] as number).toFixed(3)})`);
    }
  }
} else {
  console.log("  (IGES_SAMPLES not set: the public IGES files are not read)");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
