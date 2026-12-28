// The 3D parts of symbol placements for the DXF writer. scene3d.ts's modelOf gives a symbol's 3D once per definition
// (Model3D.symbols, in its own frame) and each placement as an object whose instance names it with 12 numbers; these
// helpers walk those objects down to their pieces, placed by the matrices on the way, so the writer can take a
// definition's pieces for its block and a placement's for a flat MESH. Each piece keeps the class of the object it came
// from, which a file by class puts it on. Pure data, so the check runs it under Node.

import { compose, placed, type Model3D, type ModelObject } from "@rodeo.build/vwx/scene3d";

/** One 3D piece as the writer takes it: the class of the object it is in, its colour, its opacity and its triangles (9 floats each). */
export interface Leaf {
  className: string;
  /** CSS hex, "#rrggbb" */
  color: string;
  /** 0 (clear) to 1 */
  opacity: number;
  /** 9 floats (three corners of x, y, z) per triangle, in the frame the walk was asked in (mm) */
  triangles: Float32Array;
}

/** The identity placement: 12 numbers, the axes unturned and the origin where it is. */
export const IDENTITY_PLACEMENT: readonly number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/**
 * The pieces of `objects` (a symbol's objects, or one placed object), each placed by `m` (12 numbers): an object that places
 * a symbol gives the pieces of that symbol's objects, placed by its own matrix on top of `m`. A triangle with fewer than
 * three corners is left out.
 */
export function leavesOf(model: Model3D, objects: readonly ModelObject[], m: readonly number[]): Leaf[] {
  const out: Leaf[] = [];
  const walk = (list: readonly ModelObject[], at: readonly number[]): void => {
    for (const obj of list) {
      if (obj.instance) {
        const symbol = model.symbols?.[obj.instance.symbol];
        if (symbol) walk(symbol.objects, compose(at, obj.instance.matrix));
        continue;
      }
      for (const p of obj.pieces) {
        if (p.triangles.length < 9) continue;
        out.push({ className: obj.className, color: p.color, opacity: p.opacity, triangles: isIdentity(at) ? p.triangles : placed(p.triangles, at) });
      }
    }
  };
  walk(objects, m);
  return out;
}

const isIdentity = (m: readonly number[]): boolean => m.every((v, i) => v === IDENTITY_PLACEMENT[i]);
