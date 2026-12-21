// The CAD plug-in VLA object model's solid meshes (the sphere, the cylinder and the cone that objects.ts makes): their
// faces in drawing millimetres, routed to the module (rust/src/vla_mesh.rs, module 65). The TypeScript bodies below are
// the ones the module ports; they run when the module is not in use. `k` is the LISP unit's factor (toMm's).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

type V3 = [number, number, number];

const TAU = 2 * Math.PI;

/** The faces of a sphere (8 rings of 16 quads), each a flat list of its corners (6501 in the module). */
export function sphereFaces(c: readonly number[], r: number, k: number): number[][] {
  const out = wasm.call(6501, [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, r, k]);
  if (out === NO_WASM) return sphereFacesTs(c, r, k);
  return out as number[][];
}

/** sphereFaces in TypeScript alone. */
export function sphereFacesTs(c: readonly number[], r: number, k: number): number[][] {
  const [cx, cy, cz] = [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0];
  const rings = 8;
  const segs = 16;
  const P = (i: number, j: number): V3 => {
    const lat = -Math.PI / 2 + (Math.PI * i) / rings;
    const lon = (TAU * j) / segs;
    return toMm([cx + r * Math.cos(lat) * Math.cos(lon), cy + r * Math.cos(lat) * Math.sin(lon), cz + r * Math.sin(lat)], k);
  };
  const faces: number[][] = [];
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const f = dedupe([P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j)]);
      if (f.length >= 3) faces.push(f.flat());
    }
  }
  return faces;
}

/** The faces of a cylinder, or a cone (`cone`, its apex at height h) standing on its base centre: sides as quads, caps as
 *  triangles, 24 sides (6502 in the module). */
export function cylinderFaces(base: readonly number[], r: number, h: number, cone: boolean, k: number): number[][] {
  const out = wasm.call(6502, [base[0] ?? 0, base[1] ?? 0, base[2] ?? 0, r, h, cone, k]);
  if (out === NO_WASM) return cylinderFacesTs(base, r, h, cone, k);
  return out as number[][];
}

/** cylinderFaces in TypeScript alone. */
export function cylinderFacesTs(base: readonly number[], r: number, h: number, cone: boolean, k: number): number[][] {
  const N = 24;
  const [cx, cy, cz] = [base[0] ?? 0, base[1] ?? 0, base[2] ?? 0];
  const ring = (z: number): V3[] => {
    const pts: V3[] = [];
    for (let j = 0; j < N; j++) {
      const t = (TAU * j) / N;
      pts.push(toMm([cx + r * Math.cos(t), cy + r * Math.sin(t), cz + z], k));
    }
    return pts;
  };
  const bottom = ring(0);
  const faces: number[][] = [];
  const centre0 = toMm([cx, cy, cz], k);
  const apex = toMm([cx, cy, cz + h], k);
  if (cone) {
    for (let j = 0; j < N; j++) faces.push([...(bottom[j] as V3), ...(bottom[(j + 1) % N] as V3), ...apex]);
  } else {
    const top = ring(h);
    const centre1 = toMm([cx, cy, cz + h], k);
    for (let j = 0; j < N; j++) {
      const kk = (j + 1) % N;
      faces.push([...(bottom[j] as V3), ...(bottom[kk] as V3), ...(top[kk] as V3), ...(top[j] as V3)]);
      faces.push([...centre1, ...(top[j] as V3), ...(top[kk] as V3)]);
    }
  }
  for (let j = 0; j < N; j++) faces.push([...centre0, ...(bottom[(j + 1) % N] as V3), ...(bottom[j] as V3)]);
  return faces;
}

function toMm(p: readonly number[], k: number): V3 {
  return [(p[0] ?? 0) * k, (p[1] ?? 0) * k, (p[2] ?? 0) * k];
}

/** Drops a corner that repeats the last, and the last if it repeats the first (objects.ts's dedupe). */
function dedupe(pts: V3[]): V3[] {
  const out: V3[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.hypot(last[0] - p[0], last[1] - p[1], last[2] - p[2]) < 1e-9) continue;
    out.push(p);
  }
  if (out.length > 1) {
    const f = out[0] as V3;
    const l = out[out.length - 1] as V3;
    if (Math.hypot(f[0] - l[0], f[1] - l[1], f[2] - l[2]) < 1e-9) out.pop();
  }
  return out;
}
