// The 3D solids, regions and bodies of a DWG or DXF drawing, meshed. The walk in dxf.ts gathers each
// one's ACIS data with the transform its inserts place it by (DxfDrawing.solids); here the data is read
// into the B-rep model (read.ts), written as STEP and meshed by OpenCascade (brepStep.ts). Solids with the
// same data (one block's solid, which each insert of the block places) are read and meshed once, told
// apart by their bytes, as dxf.wasm and dwg.wasm give each insert a copy of them. Those that several inserts
// place on one layer in one look are a symbol (DxfDrawing.solidSymbols): its triangles once, in the data's
// own frame, with where each insert puts it, which the importer places as instances. One placed once is a
// mesh like the drawing's other 3D objects. A solid that gives no triangles is counted as skipped.

import { parseAcis } from "./route.ts";
import { meshBreps } from "@rodeo.build/brep";
import { placeFlat, surfaceFill, type DxfDrawing, type DxfMesh, type DxfSolid, type DxfSolidSymbol } from "@rodeo.build/dxf/read";
import { repeatTriangles } from "@rodeo.build/vwx/repeat";
import type { Occt } from "@rodeo.build/brep";

/** How long meshing runs before it lets the page draw (and a progress bar move), in milliseconds. */
const SLICE_MS = 50;

/**
 * Most triangles the meshed solids of one drawing hold, each solid counted once however many inserts place it: a
 * block's solid in a MINSERT array of 1,200 is one symbol, its triangles held once, and the array 1,200 instances of it.
 * Past this, the solids that would go over are counted as skipped (their type, once for each insert), and not meshed;
 * the first ones in the file are kept. Measured in Node on made-up drawings of different solids, read, meshed, placed in
 * a drawing and built in 3D: 1 million triangles peaked at 1.6 GB (0.8 GB of it JavaScript heap), 2 million at 3.0 GB
 * (1.7 GB heap, placed in 6.5 s), 3 million at 3.6 GB (2.6 GB heap, 25 s as the collector struggles) and 4 million at
 * 5.7 GB (3.4 GB heap, near the 4 GB a browser tab's heap may grow to). Before solids became symbols every copy counted,
 * so a drawing of repeated blocks reached the 1 million this was then with a hundredth of its solids in.
 */
export const MAX_SOLID_TRIANGLES = 2_000_000;

/**
 * Most triangles the solids take in 3D, where every placement is drawn: a solid placed once its own, a symbol's over
 * all its instances as the 3D view thins a part placed very many times (repeatTriangles). This keeps a drawing of many
 * different blocks, each inserted a few hundred times, from drawing more than a browser tab holds; 4 million is what the
 * converter's preview and the 3D view's repeat budget were measured to draw.
 */
export const MAX_DRAWN_SOLID_TRIANGLES = 4_000_000;

/** The clock and the timer every runtime has, named through globalThis so the package needs no DOM or Node types. */
const runtime = globalThis as unknown as { performance: { now(): number }; setTimeout(run: (value?: unknown) => void): unknown };

/**
 * The drawing with its solids, regions and bodies as meshes and symbols, and none left in `solids`. `occt` loads
 * OpenCascade, and is called only when there are solids; `progress` hears the share done, 0 to 1. The meshed solids hold
 * at most `maxTriangles` triangles (MAX_SOLID_TRIANGLES by default), each solid's counted once, and take at most
 * `maxDrawn` in 3D (MAX_DRAWN_SOLID_TRIANGLES): a solid that would go over either, and each after it once one is full,
 * is counted as skipped (for each of its inserts) and is not meshed.
 */
export async function meshSolids<T extends DxfDrawing>(
  d: T,
  occt: () => Promise<Occt>,
  progress: (fraction: number) => void = () => {},
  maxTriangles: number = MAX_SOLID_TRIANGLES,
  maxDrawn: number = MAX_DRAWN_SOLID_TRIANGLES,
): Promise<T> {
  if (d.solids.length === 0) return d;
  const lib = await occt();
  const meshes: DxfMesh[] = [...d.meshes];
  const symbols: DxfSolidSymbol[] = [...(d.solidSymbols ?? [])];
  const skipped: Record<string, number> = { ...d.skipped };
  const skip = (type: string, n: number): void => {
    skipped[type] = (skipped[type] ?? 0) + n;
  };
  let slice = runtime.performance.now();
  const breathe = async (done: number): Promise<void> => {
    if (runtime.performance.now() - slice <= SLICE_MS) return;
    progress(done / d.solids.length);
    await new Promise((resolve) => runtime.setTimeout(resolve));
    slice = runtime.performance.now();
  };
  const meshed = new Map<number, Float32Array | null>();
  let held = 0;
  let drawn = 0;
  let done = 0;
  for (const set of alikeSets(d.solids)) {
    const first = set.solids[0];
    const times = set.solids.length;
    done += times;
    // past either budget nothing more is meshed or placed: the rest of the solids are counted as skipped
    if (held >= maxTriangles || drawn >= maxDrawn) {
      skip(first.type, times);
      await breathe(done);
      continue;
    }
    let triangles = meshed.get(set.data);
    if (triangles === undefined) {
      triangles = meshOne(lib, first.data);
      meshed.set(set.data, triangles);
    }
    const count = triangles ? triangles.length / 9 : 0;
    const draws = repeatTriangles(count, times);
    if (!triangles || count === 0 || held + count > maxTriangles || drawn + draws > maxDrawn) {
      skip(first.type, times);
    } else {
      held += count;
      drawn += draws;
      const fill = surfaceFill(first.style);
      if (times === 1) meshes.push({ type: first.type, layer: first.layer, style: first.style, faces: placed(triangles, first.m3), fill });
      else symbols.push({ type: first.type, layer: first.layer, style: first.style, ...(fill !== undefined ? { fill } : {}), triangles, places: set.solids.map((s) => s.m3) });
    }
    await breathe(done);
  }
  return { ...d, meshes, skipped, solids: [], solidSymbols: symbols };
}

/** Solids that are one thing placed again: the same data (`data` numbers it), type, layer and look; in the file's order of each set's first. */
interface AlikeSet {
  readonly data: number;
  readonly solids: DxfSolid[];
}

/**
 * The solids in sets of the same data, type, layer and look, each set where its first solid is in the file. Data is the
 * same by its bytes: an array met before is known at once, and one of a length met before is hashed and compared.
 */
export function alikeSets(solids: readonly DxfSolid[]): AlikeSet[] {
  const known = new Map<Uint8Array, number>();
  const byLength = new Map<number, { bytes: Uint8Array; id: number; hash?: number }[]>();
  let ids = 0;
  const idOf = (bytes: Uint8Array): number => {
    const seen = known.get(bytes);
    if (seen !== undefined) return seen;
    const same = byLength.get(bytes.length);
    let id: number | undefined;
    if (same) {
      const hash = fnv(bytes);
      for (const c of same) {
        c.hash ??= fnv(c.bytes);
        if (c.hash === hash && sameBytes(c.bytes, bytes)) {
          id = c.id;
          break;
        }
      }
      if (id === undefined) same.push({ bytes, id: (id = ids++), hash });
    } else {
      byLength.set(bytes.length, [{ bytes, id: (id = ids++) }]);
    }
    known.set(bytes, id);
    return id;
  };
  const sets = new Map<string, AlikeSet>();
  for (const solid of solids) {
    const data = idOf(solid.data);
    const key = `${data}\u0000${solid.type}\u0000${solid.layer}\u0000${JSON.stringify(solid.style)}`;
    const set = sets.get(key);
    if (set) set.solids.push(solid);
    else sets.set(key, { data, solids: [solid] });
  }
  return [...sets.values()];
}

/** The bytes' 32-bit FNV-1a hash. */
function fnv(bytes: Uint8Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return h >>> 0;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** One solid's triangles, or null when its data does not read or mesh. */
function meshOne(occt: Occt, data: Uint8Array): Float32Array | null {
  try {
    return meshBreps(occt, [parseAcis(data)])[0];
  } catch {
    return null;
  }
}

/** The triangles as faces moved by the transform; a mirroring one turns each round, so they still face out. */
function placed(triangles: Float32Array, m: readonly number[]): number[][] {
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
  const out: number[][] = [];
  for (let k = 0; k < triangles.length; k += 9) {
    const f = placeFlat(m, triangles.subarray(k, k + 9));
    out.push(det < 0 ? [...f.slice(0, 3), ...f.slice(6, 9), ...f.slice(3, 6)] : f);
  }
  return out;
}

/**
 * A solid symbol's transform for one insert (DxfSolid.m3, rows, the shift last in each) as an instance's 12 numbers in
 * millimetres: the images of the x, y and z axes, then where the data's origin goes, `mm` millimetres to a file unit.
 */
export function instanceMatrix(m: readonly number[], mm: number): number[] {
  return [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10], m[3] * mm, m[7] * mm, m[11] * mm];
}
