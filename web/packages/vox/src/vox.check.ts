// Checks the MagicaVoxel reader under Node. Run from web/:
//   npx tsx packages/vox/src/vox.check.ts </dev/null
// Builds .vox files in code: a 2x2x2 block (24 hidden-face-free unit quads with merging off, 6 merged rectangles with it
// on); a block of two colours (the boundary between them is hidden too); a palette entry; a version 200 scene graph that
// moves a model by its translation; and the errors. With VOX_SAMPLES set (default: ~/Desktop/openvwx-scratch/
// version-samples/vox), every .vox under it is read and a row printed: parts, triangles, bounds, skipped.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readVox } from "./read.ts";
import type { MeshModel } from "@rodeo.build/format";
import { faceCount, facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-5) => Math.abs(a - b) <= tol;
const triCount = (r: MeshModel) => r.parts.reduce((a, p) => a + faceCount(p), 0);
function bounds(r: MeshModel): [number, number][] {
  return [0, 1, 2].map((ax) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of r.parts) for (const f of facesOf(p)) for (let i = ax; i < f.length; i += 3) {
      lo = Math.min(lo, f[i]!);
      hi = Math.max(hi, f[i]!);
    }
    return [lo, hi];
  });
}

const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const str = (s: string) => [...u32(s.length), ...new TextEncoder().encode(s)];
const chunk = (id: string, content: number[], children: number[] = []) => [...new TextEncoder().encode(id), ...u32(content.length), ...u32(children.length), ...content, ...children];
const size = (x: number, y: number, z: number) => chunk("SIZE", [...u32(x), ...u32(y), ...u32(z)]);
const xyzi = (voxels: [number, number, number, number][]) => chunk("XYZI", [...u32(voxels.length), ...voxels.flat()]);
const rgba = (entries: [number, number, number][]) => {
  const c: number[] = [];
  for (let i = 0; i < 256; i++) {
    const e = entries[i] ?? [0, 0, 0];
    c.push(e[0], e[1], e[2], 255);
  }
  return chunk("RGBA", c);
};
const vox = (version: number, main: number[][]) => new Uint8Array([...new TextEncoder().encode("VOX "), ...u32(version), ...chunk("MAIN", [], main.flat())]);
const block = (): [number, number, number, number][] => {
  const out: [number, number, number, number][] = [];
  for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) for (let z = 0; z < 2; z++) out.push([x, y, z, 1]);
  return out;
};

// 1. a 2x2x2 block: with merging off, 6 faces of 2x2 cells each make 24 unit quads (48 triangles): the interior is
//    hidden. With merging on, each face is one rectangle: 6 quads, 12 triangles. Bounds -1..1 across, 0..2 up (the model stands on the ground about its middle).
const b = vox(150, [size(2, 2, 2), xyzi(block())]);
const unit = readVox(b, "block", undefined, false);
check(unit.parts.length === 1 && triCount(unit) === 48, `2x2x2 unmerged: 24 quads, 48 triangles (got ${triCount(unit)})`);
const merged = readVox(b, "block");
check(merged.parts.length === 1 && triCount(merged) === 12, `2x2x2 merged: 6 rectangles, 12 triangles (got ${triCount(merged)})`);
{
  const [bx, by, bz] = bounds(merged);
  check(near(bx[0], -1) && near(bx[1], 1) && near(by[0], -1) && near(by[1], 1) && near(bz[0], 0) && near(bz[1], 2), "2x2x2: bounds -1..1 across, 0..2 up (on the ground)");
}
check(merged.parts[0]!.color?.r === 1 && merged.parts[0]!.color?.g === 1, "default palette: colour 1 is white");

// 2. two colours in the block: the boundary between them is interior too, so the face count is the same
const halves: [number, number, number, number][] = block().map(([x, y, z]) => [x, y, z, x === 0 ? 1 : 2] as [number, number, number, number]);
const two = readVox(vox(150, [size(2, 2, 2), xyzi(halves)]), "two", undefined, false);
check(two.parts.length === 2 && triCount(two) === 48, `two colours: 2 parts, still 48 triangles (got ${two.parts.length}, ${triCount(two)})`);

// 3. a palette entry: colour index 5 is RGBA entry 4 (the spec's palette[i + 1])
const palette: [number, number, number][] = [];
palette[4] = [255, 0, 0];
const pal = readVox(vox(150, [size(1, 1, 1), xyzi([[0, 0, 0, 5]]), rgba(palette)]), "pal");
check(pal.parts[0]!.color?.r === 1 && pal.parts[0]!.color?.g === 0, "palette: colour index 5 is RGBA entry 4 (red)");
check(triCount(pal) === 12, "palette: one voxel is six faces, 12 triangles");

// 4. version 200 scene graph: root transform (_t 5 0 0) on a shape with model 0: the block moves 5 along x
const dictT = [...u32(1), ...str("_t"), ...str("5 0 0")];
const nTRN = chunk("nTRN", [...u32(0), ...u32(0), ...u32(1), ...u32(-1 >>> 0), ...u32(0), ...u32(1), ...dictT]);
const nSHP = chunk("nSHP", [...u32(1), ...u32(0), ...u32(1), ...u32(0), ...u32(0)]);
const scene = readVox(vox(200, [size(2, 2, 2), xyzi(block()), nTRN, nSHP]), "scene", undefined, false);
check(bounds(scene).every(([lo, hi], i) => near(lo, i === 0 ? 4 : -1) && near(hi, i === 0 ? 6 : 1)), `scene graph: block moved to x 4..6 (got ${bounds(scene).map((b) => b.join("..")).join(" ")})`);

// 4b. hidden objects and layers: a group of three placed models, one with _hidden 1, one on a hidden layer; only the
// first is drawn, the other two counted. A metal material is named in the warnings.
{
  const d = (pairs: [string, string][]) => [...u32(pairs.length), ...pairs.flatMap(([k, v]) => [...str(k), ...str(v)])];
  const trn = (id: number, child: number, layer: number, attrs: [string, string][], t: string) =>
    chunk("nTRN", [...u32(id), ...d(attrs), ...u32(child), ...u32(-1 >>> 0), ...u32(layer), ...u32(1), ...d([["_t", t]])]);
  const shp = (id: number, model: number) => chunk("nSHP", [...u32(id), ...d([]), ...u32(1), ...u32(model), ...d([])]);
  const grp = chunk("nGRP", [...u32(1), ...d([]), ...u32(3), ...u32(2), ...u32(4), ...u32(6)]);
  const layr = chunk("LAYR", [...u32(1), ...d([["_hidden", "1"]]), ...u32(-1 >>> 0)]);
  const matl = chunk("MATL", [...u32(1), ...d([["_type", "_metal"]])]);
  const model = [size(1, 1, 1), xyzi([[0, 0, 0, 1]])];
  const r = readVox(
    vox(200, [...model, ...model, ...model, trn(0, 1, 0, [], "0 0 0"), grp, trn(2, 3, 0, [], "0 0 0"), shp(3, 0), trn(4, 5, 0, [["_hidden", "1"]], "10 0 0"), shp(5, 1), trn(6, 7, 1, [], "20 0 0"), shp(7, 2), layr, matl]),
    "hidden",
  );
  check(triCount(r) === 12 && bounds(r)[0]![1] <= 1, `hidden: only the shown voxel is drawn (got ${triCount(r)} triangles)`);
  check(r.skipped?.["hidden object"] === 2, `hidden: two hidden objects counted (got ${JSON.stringify(r.skipped)})`);
  check(r.warnings?.some((w) => /metal/.test(w)) === true, "hidden: a metal material is named in the warnings");
}

// 5. errors: not a VOX file, an unknown version, a file with no model
const bad = (bytes: Uint8Array) => { try { readVox(bytes, "bad"); return "no error"; } catch (e) { return (e as Error).message; } };
check(/not a MagicaVoxel/.test(bad(new TextEncoder().encode("PLY file header text here"))), "not VOX: refused");
check(/version 151/.test(bad(vox(151, [size(1, 1, 1), xyzi([[0, 0, 0, 1]])]))), "version 151: refused");
check(/no voxel model/.test(bad(vox(150, [])) ) || /no MAIN/.test(bad(new Uint8Array([...new TextEncoder().encode("VOX "), ...u32(150)]))), "no model: refused");

// 6. samples
const root = process.env.VOX_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/vox`;
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : n.endsWith(".vox") ? [p] : [];
});
if (existsSync(root)) {
  for (const f of walk(root).sort()) {
    const t0 = Date.now();
    try {
      const r = readVox(readFileSync(f), f.split("/").pop()!);
      const b2 = bounds(r).map(([lo, hi]) => `${lo}..${hi}`).join(" ");
      console.log(`sample ${f.slice(root.length + 1)}: parts ${r.parts.length}, triangles ${triCount(r)}, bounds ${b2}, skipped ${JSON.stringify(r.skipped)}, ${Date.now() - t0} ms`);
    } catch (e) {
      console.log(`sample ${f.slice(root.length + 1)}: refused: ${(e as Error).message}`);
    }
  }
} else console.log("no VOX sample folder; samples not run");

console.log(failures ? `${failures} failed` : "all MagicaVoxel checks pass");
process.exitCode = failures ? 1 : 0;
