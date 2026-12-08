// Checks the surface entities of DXF files (PLANESURFACE, EXTRUDEDSURFACE and the rest of the SURFACE family)
// under Node. Run from web/:
//   npx tsx src/import/dxfSurfaces.check.ts
// A surface carries the same ACIS data as a solid, so it is read by the DXF walk with the solids and meshed by
// solids.ts. A sheet is one face, not a closed shell: here a square of side 2 in the plane z = 0 is written as
// SAT text by hand (version 700 layout) and put in a PLANESURFACE and an EXTRUDEDSURFACE. Each must give two
// triangles facing up over an area of 4, with no skipped count. A surface with no data is counted as skipped.
// With DXF_SAMPLES set to a folder, each DXF file in it that names a surface class is read and printed as one row:
// its surface entities, the meshes they make, their triangles and their box. With DWG_SAMPLES as well, each DWG
// with surfaces that has a DXF twin of the same name in DXF_SAMPLES must mesh its surfaces as the twin does.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseDwg } from "@rodeo.build/dwg/read";
import { parseDxf, type DxfMesh } from "@rodeo.build/dxf/read";
import { loadOcct } from "@rodeo.build/brep";
import { meshSolids } from "@rodeo.build/acis/solids";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** DXF text from code, value pairs. */
const dxf = (...pairs: (string | number)[]): string => {
  const lines: string[] = [];
  for (let i = 0; i + 1 < pairs.length; i += 2) lines.push(String(pairs[i]), String(pairs[i + 1]));
  return `${lines.join("\n")}\n`;
};

/**
 * The SAT text of a sheet: one face of a square of side 2 in z = 0, its boundary counterclockwise about +z,
 * so its outward normal is +z. Each record is `name $-1 -1 $-1 fields #` in the version 700 layout (the
 * box and cylinder in acis.fixture.ts are written the same way); a $key in the fields is the index of the
 * record that key names.
 */
function sheetSat(): string {
  const corners: [number, number, number][] = [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]];
  const records: { key: string; text: string }[] = [];
  const add = (key: string, name: string, fields: string, pattern = true): void => {
    records.push({ key, text: `${name} ${pattern ? "$-1 -1 $-1" : "$-1 -1"} ${fields} #` });
  };
  add("body", "body", "$lump $-1 $tr");
  add("lump", "lump", "$-1 $shell $body");
  add("shell", "shell", "$-1 $-1 $f0 $-1 $lump");
  add("f0", "face", "$-1 $l0 $shell $-1 $pl0 forward single");
  add("l0", "loop", "$-1 $k0 $f0");
  add("pl0", "plane-surface", "0 0 0 0 0 1 1 0 0 forward_v I I I I");
  for (let j = 0; j < 4; j++) {
    add(`k${j}`, "coedge", `$k${(j + 1) % 4} $k${(j + 3) % 4} $-1 $e${j} forward $l0 $-1`);
    const a = corners[j];
    const b = corners[(j + 1) % 4];
    const dir = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    add(`e${j}`, "edge", `$v${j} 0 $v${(j + 1) % 4} 1 $k${j} $c${j} forward @7 unknown`);
    add(`c${j}`, "straight-curve", `${a.join(" ")} ${dir.join(" ")} I I`);
    add(`v${j}`, "vertex", `$e${j} 0 $p${j}`);
    add(`p${j}`, "point", a.join(" "));
  }
  add("tr", "transform", "1 0 0 0 1 0 0 0 1 0 0 0 1 no_rotate no_reflect no_shear", false);
  const index = new Map(records.map((r, i) => [r.key, i]));
  const body = records.map((r) => r.text.replace(/\$([A-Za-z]\w*)/g, (_, key: string) => `$${index.get(key) ?? throwKey(key)}`));
  return [`700 0 1 0`, "16 Autodesk AutoCAD 20 ASM 230.7.0.65535 NT 0", "25.4 9.999999999999999547e-07 1.000000000000000036e-10", ...body, "End-of-ACIS-data", ""].join("\n");
}

function throwKey(key: string): never {
  throw new Error(`no record called ${key}`);
}

/** A DXF entity of the given type with its SAT text as group 1 lines (one line of text each), or none when `sat` is empty. */
function surfaceEntity(type: string, handle: string, sat: string, layer = "SHEET"): (string | number)[] {
  const out: (string | number)[] = [0, type, 5, handle, 8, layer, 62, 3, 100, "AcDbModelerGeometry", 70, 1];
  if (type !== "SURFACE") out.push(100, "AcDbSurface", 71, 2, 72, 2);
  for (const line of sat.split("\n").filter((l) => l !== "")) out.push(1, line);
  return out;
}

/** The area and the normal's z of a mesh's triangles, summed. */
function areaOf(m: DxfMesh): { area: number; upward: number } {
  let area = 0;
  let upward = 0;
  for (const f of m.faces) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = f;
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    area += l / 2;
    if (l > 0) upward += nz / l;
  }
  return { area, upward };
}

/** The box of a mesh's corners: low and high x, y and z. */
function boxOf(meshes: readonly DxfMesh[]): number[] {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const m of meshes) {
    for (const f of m.faces) {
      for (let i = 0; i < f.length; i++) {
        box[i % 3] = Math.min(box[i % 3], f[i]);
        box[3 + (i % 3)] = Math.max(box[3 + (i % 3)], f[i]);
      }
    }
  }
  return box;
}

const occt = await loadOcct();

{
  const sat = sheetSat();
  const text = dxf(
    0, "SECTION", 2, "ENTITIES",
    ...surfaceEntity("PLANESURFACE", "2D", sat),
    ...surfaceEntity("EXTRUDEDSURFACE", "2E", sat),
    ...surfaceEntity("PLANESURFACE", "2F", ""),
    0, "ENDSEC",
    0, "EOF",
  );
  const d = parseDxf(text);
  check(d.solids.length === 2 && d.skipped.PLANESURFACE === 1, `the walk gathers the two sheets and counts the one with no data (${d.solids.length} solids, ${JSON.stringify(d.skipped)})`);
  const m = await meshSolids(d, () => Promise.resolve(occt));
  const made = m.meshes.filter((mesh) => mesh.type === "PLANESURFACE" || mesh.type === "EXTRUDEDSURFACE");
  check(made.length === 2 && m.skipped.PLANESURFACE === 1, `each sheet meshes (${made.length} meshes, ${JSON.stringify(m.skipped)})`);
  for (const mesh of made) {
    const { area, upward } = areaOf(mesh);
    check(mesh.faces.length === 2 && mesh.layer === "SHEET", `${mesh.type} is 2 triangles on its layer (${mesh.faces.length} on ${mesh.layer})`);
    check(Math.abs(area - 4) < 1e-6 && Math.abs(upward - 2) < 1e-6, `${mesh.type} covers area 4 and faces up (area ${area.toFixed(6)}, normal z sum ${upward.toFixed(6)})`);
    const box = boxOf([mesh]);
    check(Math.abs(box[0] + 1) < 1e-6 && Math.abs(box[3] - 1) < 1e-6 && Math.abs(box[2]) < 1e-6 && Math.abs(box[5]) < 1e-6, `${mesh.type}'s box is the square, flat in z (${box.map((v) => v.toFixed(3)).join(", ")})`);
  }
}

/** The surface entities' types (a DXF or DWG surface, by its entity name). */
const SURFACE_TYPES = new Set(["SURFACE", "PLANESURFACE", "EXTRUDEDSURFACE", "LOFTEDSURFACE", "REVOLVEDSURFACE", "SWEPTSURFACE", "NURBSURFACE"]);

/** Every file under a folder with the given extension, at any depth. */
function filesUnder(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (ext.test(n)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

/** The surface meshes a read made (those after the drawing's own meshes), with their triangles and box. */
function surfaceMeshesOf(d: { meshes: readonly DxfMesh[] }, m: { meshes: readonly DxfMesh[] }): DxfMesh[] {
  return m.meshes.slice(d.meshes.length).filter((mesh) => SURFACE_TYPES.has(mesh.type));
}

/** Each surface mesh as a string of its type, triangles and box, so a DWG and its DXF twin can be compared. */
function signatureOf(meshes: readonly DxfMesh[]): string[] {
  return meshes.map((mesh) => `${mesh.type} ${mesh.faces.length} ${boxOf([mesh]).map((v) => v.toFixed(3)).join(",")}`).sort();
}

const samples = process.env.DXF_SAMPLES;
if (samples) {
  for (const path of filesUnder(samples, /\.dxf$/i)) {
    const name = path.slice(samples.length + 1);
    const text = readFileSync(path, "utf8");
    // a file that names no surface class (most of the samples) has no row; a binary DXF is read by dxf.check.ts
    if (!/\b(PLANESURFACE|EXTRUDEDSURFACE|LOFTEDSURFACE|REVOLVEDSURFACE|SWEPTSURFACE|NURBSURFACE)\b/.test(text)) continue;
    let d;
    try {
      d = parseDxf(text);
    } catch {
      continue;
    }
    const surfaces = d.solids.filter((s) => SURFACE_TYPES.has(s.type)).length;
    const solids = d.solids.length - surfaces;
    const m = await meshSolids(d, () => Promise.resolve(occt));
    const made = surfaceMeshesOf(d, m);
    const lost = [...SURFACE_TYPES].reduce((n, t) => n + (m.skipped[t] ?? 0) - (d.skipped[t] ?? 0), 0);
    const triangles = made.reduce((n, mesh) => n + mesh.faces.length, 0);
    const box = made.length ? boxOf(made).map((v) => v.toFixed(2)).join(", ") : "-";
    console.log(`row  ${name}: ${surfaces} surfaces read, ${made.length} meshed, ${triangles} triangles, box ${box}, ${lost} skipped; ${solids} 3DSOLID/REGION/BODY read`);
  }
}

// A DWG with surfaces and its DXF twin (DWG_SAMPLES and DXF_SAMPLES): the DWG's surfaces mesh as the twin's do.
const dwgRoot = process.env.DWG_SAMPLES;
if (dwgRoot && samples) {
  let twins = 0;
  for (const path of filesUnder(dwgRoot, /\.dwg$/i)) {
    const name = path.slice(dwgRoot.length + 1);
    const twin = join(samples, name.replace(/\.dwg$/i, ".dxf"));
    if (!statSync(twin, { throwIfNoEntry: false })) continue;
    let dwgD;
    try {
      dwgD = parseDwg(new Uint8Array(readFileSync(path)));
    } catch {
      continue; // the releases before R13, which dwg.check.ts covers
    }
    if (!dwgD.solids.some((s) => SURFACE_TYPES.has(s.type))) continue;
    const dxfD = parseDxf(readFileSync(twin, "utf8"));
    const dwgM = surfaceMeshesOf(dwgD, await meshSolids(dwgD, () => Promise.resolve(occt)));
    const dxfM = surfaceMeshesOf(dxfD, await meshSolids(dxfD, () => Promise.resolve(occt)));
    twins++;
    const same = JSON.stringify(signatureOf(dwgM)) === JSON.stringify(signatureOf(dxfM));
    check(same && dwgM.length > 0, `${name}: its ${dwgM.length} surface meshes are those of the DXF twin (${signatureOf(dwgM).map((x) => x.split(" ")[0]).join(", ")})`);
    const dwgTypes = new Set(dwgD.solids.filter((s) => SURFACE_TYPES.has(s.type)).map((s) => s.type));
    const missing = [...dwgTypes].filter((t) => !dwgM.some((mesh) => mesh.type === t));
    if (missing.length) console.log(`info  ${name}: not meshed (a known gap, see dxf.md): ${missing.join(", ")}`);
  }
  check(twins > 0, `${twins} DWG files with surfaces and a DXF twin read`);
}

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
