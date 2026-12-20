// @rodeo.build/sh3d: reads Sweet Home 3D homes (.sh3d): walls with their openings cut, rooms with their floors and
// ceilings, levels at their heights, and furniture, doors, windows and lights with their models (OBJ, 3DS or Collada).
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (sh3d.wasm), which reads the same parts faster once handed to `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import { csgLimit } from "@rodeo.build/vwx/csg";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { sh3dSpec } from "./info.ts";
import { readSh3d as readSh3dTs, sh3dCuts as sh3dCutsTs, type CutReport } from "./read.ts";
import { warmHome } from "./warm.ts";
import { wasm } from "./wasm.ts";

export { sh3dSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export * from "./read.ts";

/**
 * A home of this many bytes or more is read in the module (readSh3d and sh3dCuts). Chromium (2026-12-15, the first call on a
 * cached-module fresh page, op not yet run there; TypeScript against module, ms): a 451 KB public home readSh3d 49.4
 * against 38.1 (wins 23%), sh3dCuts 50.4 against 34.6 (wins 31%); a home of 150 walls (1,350 bytes) readSh3d 4.58 against
 * 4.98 (loses 9%), sh3dCuts 4.38 against 4.12 (wins 6%); 250 walls (2,025 bytes) readSh3d 5.21 against 5.45 (loses 5%);
 * 500 walls (3,666 bytes) readSh3d 8.01 against 7.39 (wins 8%), sh3dCuts 7.65 against 5.83 (wins 24%); a 2-wall home
 * (299 bytes) 1.61 against 3.40 (loses 111%). The gate is 4,096 bytes: past every size measured to lose. Warm (the module
 * after its first call) it wins from 150 walls (384 against 428 µs) and is level at 50 walls (138 against 146 µs). Warmed
 * (since 2026-12-17), every size: SH3D_MODULE_WARM_MIN_BYTES.
 */
export const SH3D_MODULE_MIN_BYTES = 4_096;
/**
 * SH3D_MODULE_MIN_BYTES once op 0 or 1 has run on the module (`wasm.warm(0)`, `wasm.warm(1)`: the warm-up below, on
 * warm.ts's made-up home; formatWarm runs it when a picker that takes .sh3d opens). Chromium (2026-12-17, warmed by
 * formatWarm's warmFormat("sh3d"), each side's first call on its own fresh page, best of 4; homes of N walls with a door
 * each, deflated; module against TypeScript, ms, readSh3d then sh3dCuts): 2 walls (334 bytes) first 0.2 against 3.3 and
 * 0.1 against 0.1 (the timer's step), warm 0.042 against 0.057 and 0.030 against 0.044; 10 walls 0.4 against 4.9 and 0.1
 * against 0.2; 50 walls 1.0 against 6.9 and 0.4 against 0.7; 150 walls 2.5 against 11.4 and 1.4 against 2.3; 500 walls
 * (6.1 KB) 10.1 against 27.1 and 7.7 against 9.6, warm 8.5 against 10.9 and 6.8 against 8.9. Every size.
 */
export const SH3D_MODULE_WARM_MIN_BYTES = 0;

/** Whether `op` (0 readSh3d, 1 sh3dCuts) takes a home of `bytes` bytes: past the gate for how warm the module is. */
function moduleReads(op: 0 | 1, bytes: number): boolean {
  return wasm.inUse() && bytes >= (wasm.warm(op) ? SH3D_MODULE_WARM_MIN_BYTES : SH3D_MODULE_MIN_BYTES);
}

/**
 * A Sweet Home 3D home (.sh3d) as a MeshFile of its parts, in z-up millimetres: read in sh3d.wasm when `wasm` has the
 * module and the home is SH3D_MODULE_MIN_BYTES or more, else in TypeScript; the same parts either way. Throws an Error
 * for a library, a home saved before 5.3, or a file that is not a home.
 */
export function readSh3d(bytes: Uint8Array, name: string): MeshFile {
  const file = moduleReads(0, bytes.length) ? wasm.call(0, [bytes, name, csgLimit()]) : NO_WASM;
  return file === NO_WASM ? readSh3dTs(bytes, name) : (file as MeshFile);
}

/** What the doors and windows of a home cut in its walls (read in sh3d.wasm past SH3D_MODULE_MIN_BYTES, else in TypeScript). */
export function sh3dCuts(bytes: Uint8Array, name: string): CutReport {
  const cuts = moduleReads(1, bytes.length) ? wasm.call(1, [bytes, name, csgLimit()]) : NO_WASM;
  return cuts === NO_WASM ? sh3dCutsTs(bytes, name) : (cuts as CutReport);
}

/** The format with its reader: the home as a MeshFile of its parts, in the file's own unit (metres in the drawing). */
export const sh3d: FormatLib<MeshFile> = {
  ...sh3dSpec,
  read: (bytes, options) => readSh3d(bytes, options?.name ?? ""),
};

// the module's warm-up (format's WasmSlot.warmWith): a made-up home read and its cuts reported (ops 0 and 1, warm.ts), and
// read.ts's yUpModel on a model of two faces (op 2), so their usual code runs once compiled. Here (warmHere) through
// readSh3d and sh3dCuts, so the TypeScript that hands the home over runs too.
const WARM_FACES = (): [Float64Array, Uint32Array] => [Float64Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0.5, 9, 0, 0, 10, 0, 0.25, 9, 2, 0), Uint32Array.of(0, 9, 18)];
wasm.warmWith(
  () => {
    const home = warmHome();
    return [
      [0, [home, "warm.sh3d", csgLimit()]],
      [1, [home, "warm.sh3d", csgLimit()]],
      [2, WARM_FACES()],
    ];
  },
  () => {
    const home = warmHome();
    wasm.call(0, [home, "warm.sh3d", csgLimit()]);
    wasm.call(1, [home, "warm.sh3d", csgLimit()]);
    wasm.call(2, WARM_FACES());
  },
);
