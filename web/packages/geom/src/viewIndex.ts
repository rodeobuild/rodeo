// The 3D view's index buffers in pure form (view3d.ts): the vertex numbers of the runs whose object is visible
// (fillIndex), the lighter frame's triangles (lightTriangles), and a drawing's UVs with v flipped to the view's
// (ownUvs). A run list is 4 numbers a run (object, part, start, end), as meshPick.ts takes it. No THREE, DOM or
// editor imports. The routed exports come with the Rust port (geom.wasm module 40, ops 4013 to 4015,
// ../rust/src/view_index.rs); the *Ts bodies are the fallback and give the same values.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A run of WHOLE_TRIANGLES triangles or fewer is drawn whole by the lighter frame. */
export const WHOLE_TRIANGLES = 24;

/** Whether run object `obj` is hidden: its flag is 0. A flag past the array's end reads undefined, which is not hidden. */
function hiddenObj(visible: Uint8Array, obj: number): boolean {
  return visible[obj] === 0;
}

/**
 * The vertex numbers of the runs whose object is visible, `width` numbers a triangle or segment: from start * width up
 * to end * width of each run, in run order. Answers them as a Uint32Array.
 */
export function fillIndexTs(runs: Int32Array, width: number, visible: Uint8Array): Uint32Array {
  let n = 0;
  for (let r = 0; r < runs.length; r += 4) {
    if (hiddenObj(visible, runs[r]!)) continue;
    n += (runs[r + 3]! - runs[r + 2]!) * width;
  }
  const out = new Uint32Array(n);
  let at = 0;
  for (let r = 0; r < runs.length; r += 4) {
    if (hiddenObj(visible, runs[r]!)) continue;
    const end = runs[r + 3]! * width;
    for (let v = runs[r + 2]! * width; v < end; v++) out[at++] = v;
  }
  return out;
}

/**
 * The lighter frame's vertex numbers (3 a triangle): of each run whose object is visible (every run when `visible` is
 * null), `detail` of its triangles, spread evenly through it and taken two at a time; a run of WHOLE_TRIANGLES or fewer
 * whole.
 */
export function lightTrianglesTs(runs: Int32Array, detail: number, visible: Uint8Array | null): Uint32Array {
  const out: number[] = [];
  for (let r = 0; r < runs.length; r += 4) {
    const start = runs[r + 2]!;
    const end = runs[r + 3]!;
    if (visible && hiddenObj(visible, runs[r]!)) continue;
    const all = end - start;
    const pairs = all <= WHOLE_TRIANGLES ? 0 : Math.max(WHOLE_TRIANGLES / 2, Math.ceil((all * detail) / 2));
    if (pairs === 0 || pairs * 2 >= all) {
      for (let v = start * 3; v < end * 3; v++) out.push(v);
      continue;
    }
    const whole = Math.floor(all / 2);
    for (let i = 0; i < pairs; i++) {
      const v = (start + 2 * Math.floor((i * whole) / pairs)) * 3;
      for (let k = 0; k < 6; k++) out.push(v + k);
    }
  }
  return Uint32Array.from(out);
}

/** A drawing's UVs with v flipped (1 - v), written into `out` from its start for as many numbers as `uvs` has pairs. */
export function ownUvsTs(uvs: ArrayLike<number>, out: Float32Array): void {
  for (let i = 0; i + 1 < uvs.length; i += 2) {
    out[i] = uvs[i]!;
    out[i + 1] = 1 - uvs[i + 1]!;
  }
}

/** The fillIndexTs vertex numbers (4013), or the TypeScript body when the module is not in use. */
export function fillIndex(runs: Int32Array, width: number, visible: Uint8Array): Uint32Array {
  const out = wasm.call(4013, [runs, width, visible]);
  if (out === NO_WASM) return fillIndexTs(runs, width, visible);
  return out as Uint32Array;
}

/** The lightTrianglesTs vertex numbers (4014), or the TypeScript body. `visible` null means every run. */
export function lightTriangles(runs: Int32Array, detail: number, visible: Uint8Array | null): Uint32Array {
  const out = wasm.call(4014, [runs, detail, visible]);
  if (out === NO_WASM) return lightTrianglesTs(runs, detail, visible);
  return out as Uint32Array;
}

/**
 * Writes the flipped UVs into `out` (4012 answers the prefix it writes, which is set at the start of `out`), or the
 * TypeScript body.
 */
export function ownUvs(uvs: Float32Array, out: Float32Array): void {
  const written = wasm.call(4015, [uvs, out.length]);
  if (written === NO_WASM) {
    ownUvsTs(uvs, out);
    return;
  }
  out.set(written as Float32Array);
}
