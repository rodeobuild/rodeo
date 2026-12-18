// STL, the 3D printing format, as Vectorworks' Export STL writes it: the shaded triangles of the 3D
// model (the meshes the 3D view shows), in millimetres and z up as the drawing holds them, binary
// (an 80-byte header, a count and 50 bytes a triangle) or ASCII text (one solid, a facet a
// triangle). STL keeps no units, colours or names; slicers and most readers take millimetres.
// Triangles squashed to a line or a point are left out.
//
// The writers' pure steps are in Rust (stl.wasm, ../rust/src/write.rs) once a program hands this slot the module;
// the TypeScript below gives the same bytes and text until then, or if the module ever traps.

import { NO_WASM } from "@rodeo.build/format";
import type { Mesh3D, VwxDocument } from "@rodeo.build/vwx/types";
import { joinParts } from "@rodeo.build/codecs";
import { wasm } from "./wasm.ts";

/** The meshes of `layerIds` with faces, in model order; only those of `objectIds` when given. */
export function stlMeshes(doc: VwxDocument, layerIds: ReadonlySet<string>, objectIds?: ReadonlySet<string>): Mesh3D[] {
  return doc.model3d().filter((m) => layerIds.has(m.layerId) && m.triangles.length >= 9 && (!objectIds || objectIds.has(m.objectId)));
}

/** Each triangle with area, as its unit normal and three corners. */
function* facets(meshes: readonly Mesh3D[]): Generator<[number, number, number, Float32Array, number]> {
  for (const m of meshes) {
    const t = m.triangles;
    for (let i = 0; i + 9 <= t.length; i += 9) {
      const ux = t[i + 3] - t[i];
      const uy = t[i + 4] - t[i + 1];
      const uz = t[i + 5] - t[i + 2];
      const vx = t[i + 6] - t[i];
      const vy = t[i + 7] - t[i + 1];
      const vz = t[i + 8] - t[i + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const n = Math.hypot(nx, ny, nz);
      if (!(n > 1e-9)) continue;
      yield [nx / n, ny / n, nz / n, t, i];
    }
  }
}

/**
 * From this many corner numbers (9 a triangle) stlTriangleCount counts in stl.wasm while the module is cold (measured in
 * fresh processes by stlCountRoute.check.ts: the module's first call costs about 2 ms whatever the size, the compile of
 * the code it reaches, so it loses to 4,000 triangles, ties at 4,500 and wins from 5,000 up).
 */
export const STL_COUNT_MIN_NUMBERS = 45_000;
/**
 * The same once operation 3 has run on the module (`wasm.warm(3)`: the warm-up in this file, which the editor runs in
 * formatWarm.ts). The compile is paid by then, and the first call's fixed crossing (0.1 to 0.2 ms) is what is left: in
 * the editor's state (stlCountRoute.check.ts, fresh processes, first call the median of nine, ms, TypeScript against
 * module) 600 triangles 0.46 against 0.48 (level), 1,000 triangles 0.60 against 0.48 (wins 19%), 1,500 0.77 against 0.56;
 * warm (module against TypeScript), it wins from 30 triangles (0.0099 against 0.0115 ms) and at 600 it is 0.0154 against 0.218. So from 9,000
 * numbers (1,000 triangles). Was 45,000 (cold only).
 */
export const STL_COUNT_WARM_MIN_NUMBERS = 9_000;

/** How many triangles the file will hold: stl.wasm counts them from the corner numbers the gate says, when `wasm` has the module. */
export function stlTriangleCount(meshes: readonly Mesh3D[]): number {
  let numbers = 0;
  for (const m of meshes) numbers += m.triangles.length;
  if (numbers >= (wasm.warm(3) ? STL_COUNT_WARM_MIN_NUMBERS : STL_COUNT_MIN_NUMBERS)) {
    const n = wasm.call(3, [triangleLists(meshes)]);
    if (n !== NO_WASM) return n as number;
  }
  return stlTriangleCountTs(meshes);
}

/** stlTriangleCount in TypeScript: every facet, counted. */
export function stlTriangleCountTs(meshes: readonly Mesh3D[]): number {
  let n = 0;
  for (const _ of facets(meshes)) n++;
  return n;
}

/** The triangles of each mesh, the form stl.wasm reads. */
const triangleLists = (meshes: readonly Mesh3D[]): Float32Array[] => meshes.map((m) => m.triangles);

// the module's warm-up (format's WasmSlot.warmWith, formatWarm.ts): a made-up mesh through operations 1 to 3, so their
// code is compiled before a model is written. The mesh has a plain triangle, a degenerate one (left out), one whose
// normal is about 1e-9 long (the facet test's hypot path) and a triangle of ordinary size.
const WARM_MESH = new Float32Array([
  0, 0, 0, 10, 0, 0, 0, 10, 0,
  0, 0, 0, 1, 0, 0, 2, 0, 0,
  0, 0, 0, 1e-9, 0, 0, 0, 1, 0,
  5, 5, 5, 9, 5, 5, 5, 9, 9,
]);
wasm.warmWith(() => [
  [1, [[WARM_MESH]]],
  [2, [[WARM_MESH], "Warm"]],
  [3, [[WARM_MESH]]],
]);

/** A float32 at `at`, little-endian; a NaN is written as the canonical quiet NaN, whatever the engine would give. */
function setF32(dv: DataView, at: number, v: number): void {
  if (Number.isNaN(v)) dv.setUint32(at, 0x7fc00000, true);
  else dv.setFloat32(at, v, true);
}

/** Binary STL. The header names the units; it doesn't start "solid", which readers take for ASCII. */
export function exportStlBinary(meshes: readonly Mesh3D[]): Uint8Array {
  const out = wasm.call(1, [triangleLists(meshes)]);
  if (out !== NO_WASM) return out as Uint8Array;
  return exportStlBinaryTs(meshes);
}

function exportStlBinaryTs(meshes: readonly Mesh3D[]): Uint8Array {
  const count = stlTriangleCount(meshes);
  const out = new Uint8Array(84 + 50 * count);
  const header = "Rodeo STL export, millimetres, z up";
  out.fill(0x20, 0, 80);
  for (let i = 0; i < header.length; i++) out[i] = header.charCodeAt(i);
  const dv = new DataView(out.buffer);
  dv.setUint32(80, count, true);
  let at = 84;
  for (const [nx, ny, nz, t, i] of facets(meshes)) {
    setF32(dv, at, nx);
    setF32(dv, at + 4, ny);
    setF32(dv, at + 8, nz);
    for (let k = 0; k < 9; k++) setF32(dv, at + 12 + 4 * k, t[i + k]);
    // the attribute byte count, 0
    at += 50;
  }
  return out;
}

const num = (v: number): string => (Math.abs(v) < 5e-10 ? "0" : String(Math.round(v * 1e4) / 1e4));

/** ASCII STL as one string; a big model's file is written with exportStlAsciiParts. */
export function exportStlAscii(meshes: readonly Mesh3D[], name: string): string {
  return exportStlAsciiParts(meshes, name).join("");
}

/** ASCII STL: one solid named `name`, a facet per triangle, corners to a ten-thousandth of a millimetre; in pieces. */
export function exportStlAsciiParts(meshes: readonly Mesh3D[], name: string): string[] {
  // the solid's name is one ASCII word: spaces and letters outside ASCII (which many readers choke on) become _
  const solid = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\x21-\x7e]+/g, "_") || "Rodeo";
  const parts = wasm.call(2, [triangleLists(meshes), solid]);
  if (parts !== NO_WASM) return parts as string[];
  return exportStlAsciiPartsTs(meshes, solid);
}

function exportStlAsciiPartsTs(meshes: readonly Mesh3D[], solid: string): string[] {
  const out: string[] = [`solid ${solid}`];
  for (const [nx, ny, nz, t, i] of facets(meshes)) {
    out.push(`  facet normal ${num(nx)} ${num(ny)} ${num(nz)}`, "    outer loop");
    for (let k = 0; k < 9; k += 3) out.push(`      vertex ${num(t[i + k])} ${num(t[i + k + 1])} ${num(t[i + k + 2])}`);
    out.push("    endloop", "  endfacet");
  }
  out.push(`endsolid ${solid}`, "");
  return joinParts(out, "\n");
}
