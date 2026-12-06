// Checks Rodeo's own IGES reader (igesRead.ts) against the IGES writer (export/iges.ts), without OpenCascade in the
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
import { exportIges } from "../export/iges.ts";
import type { Model3D } from "../export/scene3d.ts";
import { readIges } from "./step.ts";
import type { MeshPart, MeshTreeNode } from "./mesh.ts";
import { occtLib } from "./occt.ts";
import { curvePoints, patchCorners, readIgesText, solidsOf, trimmedOf, unitMillimetres, vertexList, type IgesFile } from "./igesRead.ts";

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
  const r = exportIges(model([{ name: "Grey", color: "#808080", triangles: box(0, 0, 0, 1000, 1000, 1000) }, { name: "Brown", color: "#a0522d", triangles: box(3000, 0, 0, 4000, 1000, 1000) }]), false, "Solids.vwx", when);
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
  check(fi.global.unitFlag === 1 && fi.global.unitName === "IN" && unitMillimetres(fi.global.unitName) === 25.4, "IGES units: a file that says IN gives 25.4 mm to the unit");
  const occt = await occtLib();
  const parts = (n: MeshTreeNode): MeshPart[] => [...n.parts, ...n.groups.flatMap(parts)];
  const read = await readIges(bytesOf(inches), async () => occt);
  const top = parts(read.tree!.top);
  const hi = Math.max(...top.flatMap((p) => p.faces.flatMap((f) => f.filter((_, i) => i % 3 === 0))));
  check(Math.abs(hi - 25.4 * 4000) < 1, `IGES units: occt reads the same file in inches at 25.4 mm (largest x ${hi.toFixed(0)} mm)`);
}

// the trimmed surfaces: each face a 144 with its outline; the patch's corners sit in the outline's extent
{
  const r = exportIges(model([{ name: "Plate", color: "#00ff00", triangles: box(0, 0, 0, 1000, 2000, 3000) }]), true, "Trimmed.vwx", when);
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

// the public files, when a folder is given: version, units, what each holds, and the extents against occt's. The
// factor occt applies is the ratio of its extent to the file's own, which must be the unit's millimetres when the file
// names its unit; a file with no unit name is reported with the factor occt used, not checked.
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
      // the extent in the file's own numbers: its lines, points, vertices and curve points
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      const take = (p: readonly number[]): void => p.forEach((v, k) => { lo[k] = Math.min(lo[k] as number, v); hi[k] = Math.max(hi[k] as number, v); });
      for (const e of f.entities.values()) {
        if (e.type === 110) { take(e.params.slice(0, 3) as number[]); take(e.params.slice(3, 6) as number[]); }
        if (e.type === 116) take(e.params.slice(0, 3) as number[]);
        if (e.type === 502) vertexList(e).forEach(take);
        if (e.type === 126) curvePoints(e)?.forEach(take);
        if (e.type === 128) patchCorners(e)?.forEach(take);
      }
      const own = Math.hypot(...[0, 1, 2].map((k) => (hi[k] as number) - (lo[k] as number)));
      const solids = solidsOf(f).length;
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
      for (const p of occtParts(read.tree!.top)) for (const fc of p.faces) for (let i = 0; i < fc.length; i += 3) for (let k = 0; k < 3; k++) { oo[k] = Math.min(oo[k] as number, fc[i + k] as number); oh[k] = Math.max(oh[k] as number, fc[i + k] as number); }
      const seen = Math.hypot(...[0, 1, 2].map((k) => (oh[k] as number) - (oo[k] as number)));
      const factor = seen / own;
      const named = f.global.unitName !== "";
      const mm = unitMillimetres(f.global.unitName);
      console.log(`  ${sub}/${name}: version ${f.global.version}, unit flag ${f.global.unitFlag} "${f.global.unitName}", solids ${solids}, entities ${f.entities.size}: ${types}; occt applies ${factor.toFixed(4)} (the name says ${mm})`);
      // only a file of lines, points and vertices has exact extents: a curve or surface file's control points reach past its geometry, so its factor is printed as info
      const exact = ![...f.entities.values()].some((e) => e.type === 126 || e.type === 128);
      if (named && exact) check(Number.isFinite(factor) && Math.abs(factor - mm) / mm < 0.02, `${sub}/${name}: occt's size is the file's own times its unit (${factor.toFixed(3)} against ${mm})`);
      else if (named) console.log(`    info: ${name} has curves or surfaces, so its extent is control points; occt factor ${factor.toFixed(4)} against ${mm}`);
    }
  }
} else {
  console.log("  (IGES_SAMPLES not set: the public IGES files are not read)");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
