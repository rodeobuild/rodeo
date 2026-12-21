// The solids that several inserts of a DWG or DXF drawing place (DxfDrawing.solidSymbols, from meshSolids), placed as
// symbols: each one's mesh made once in a symbol definition, and an instance of it for each insert, so a block's solid
// in a MINSERT array of 1,200 is one mesh and 1,200 instances rather than 1,200 meshes. app/dxfImport.ts and
// convert/place.ts both place them through here.

import type { Attributes, EditSession, MeshElement } from "@rodeo.build/vwx";
import type { FlatFaces } from "@rodeo.build/format";
import type { DxfSolidSymbol } from "@rodeo.build/dxf/read";
import { instanceMatrix } from "@rodeo.build/acis/solids";

/** A symbol's name, after its type as AutoCAD names it; the drawing numbers a name that is taken ("3D Solid 2"). */
const NAMES: Readonly<Record<string, string>> = { "3DSOLID": "3D Solid", REGION: "Region", BODY: "Body" };

/** What placeSolidSymbols made: the instances' ids, and how many of each symbol were placed (0 for one left out). */
export interface PlacedSolidSymbols {
  readonly ids: string[];
  readonly symbols: number;
  readonly placed: readonly number[];
}

/**
 * Makes each of `symbols` a symbol holding its mesh, in millimetres at `mm` to a file unit, in its layer's class
 * (`classOf`) with `attrsOf`'s look, and places an instance of it on `layerId` for each of its places, in that class: all
 * the symbols in one change and all the instances in another. A symbol the drawing can't make or place is left out, its
 * instances counted in `skipped` under its type.
 */
export function placeSolidSymbols(
  s: EditSession,
  layerId: string,
  symbols: readonly DxfSolidSymbol[],
  mm: number,
  classOf: (layer: string) => number | undefined,
  attrsOf: (symbol: DxfSolidSymbol) => Partial<Attributes>,
  skipped: Record<string, number>,
): PlacedSolidSymbols {
  const placed = symbols.map(() => 0);
  if (symbols.length === 0) return { ids: [], symbols: 0, placed };
  const leftOut = (k: number): void => {
    const symbol = symbols[k];
    skipped[symbol.type] = (skipped[symbol.type] ?? 0) + symbol.places.length;
  };
  const ready: { k: number; cls: number | undefined; attrs: Partial<Attributes> }[] = [];
  symbols.forEach((symbol, k) => {
    try {
      ready.push({ k, cls: classOf(symbol.layer), attrs: attrsOf(symbol) });
    } catch {
      leftOut(k);
    }
  });
  const spec = (it: (typeof ready)[number]) => ({
    name: NAMES[symbols[it.k].type] ?? "Surface",
    parts: [flatTriangles(symbols[it.k].triangles, mm)],
    attrs: [it.attrs],
    ...(it.cls !== undefined ? { classIndex: it.cls } : {}),
  });
  // every definition in one change (each change rebuilds the drawing); when the drawing refuses that, one at a time
  let indexes: (number | null)[];
  try {
    indexes = s.addMeshSymbols(ready.map(spec));
  } catch {
    indexes = ready.map((it) => {
      try {
        return s.addMeshSymbols([spec(it)])[0] ?? null;
      } catch {
        return null;
      }
    });
  }
  const made: { k: number; cls: number | undefined; index: number }[] = [];
  ready.forEach((it, i) => {
    const index = indexes[i];
    if (index === null) leftOut(it.k);
    else made.push({ k: it.k, cls: it.cls, index });
  });
  const ids: string[] = [];
  const add = (list: readonly (typeof made)[number][]): void => {
    const elements = list.flatMap((it): MeshElement[] =>
      symbols[it.k].places.map((m) => ({ symbol: it.index, matrix: instanceMatrix(m, mm), ...(it.cls !== undefined ? { classIndex: it.cls } : {}) })),
    );
    const got = s.addMeshElements(layerId, elements);
    let at = 0;
    for (const it of list) {
      const own = got.slice(at, (at += symbols[it.k].places.length)).filter((id) => id);
      placed[it.k] = own.length;
      ids.push(...own);
    }
  };
  // every instance in one change; when the drawing refuses that, each symbol's instances apart
  try {
    add(made);
  } catch {
    for (const it of made) {
      try {
        add([it]);
      } catch {
        leftOut(it.k);
      }
    }
  }
  return { ids, symbols: placed.filter((n) => n > 0).length, placed };
}

/** Triangles (9 numbers each) as one part's faces, held flat, each number times `k`. */
export function flatTriangles(triangles: Float32Array, k: number): FlatFaces {
  const xyz = new Float64Array(triangles.length);
  for (let i = 0; i < triangles.length; i++) xyz[i] = triangles[i] * k;
  const n = Math.floor(triangles.length / 9);
  const starts = new Uint32Array(n + 1);
  for (let f = 0; f <= n; f++) starts[f] = 9 * f;
  return { xyz, starts };
}
