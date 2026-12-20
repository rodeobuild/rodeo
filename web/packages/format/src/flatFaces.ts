// A part's faces held flat: every face's corners one after another in one Float64Array of x, y, z triples, and where
// each face starts in it. One array a part, not one a face, so a reader builds no small arrays, a part crosses into a
// WebAssembly module or a worker as one copy, and the numbers sit together in memory.
//
// Face i is xyz[starts[i]] .. xyz[starts[i + 1]] (not including the last), so `starts` has one more entry than there are
// faces, the first 0 and the last xyz.length, each a multiple of 3. A part with no faces has xyz empty and starts [0].
//
// Texture places follow the corners: corner k's (u, v) is uvs[2k], uvs[2k + 1], so face i's are uvs[starts[i] / 3 * 2]
// up to uvs[starts[i + 1] / 3 * 2]. A file whose faces give a different number of places than corners keeps them
// with `uvStarts`, made the same way as `starts` but counted in the numbers of `uvs`.

import type { MeshPart, MeshPartDraft } from "./mesh.ts";

/** A part's faces, flat. */
export interface FlatFaces {
  /** every face's corners, x, y, z triples, one face after another */
  xyz: Float64Array;
  /** where each face starts in `xyz`, counted in numbers, with one more at the end (xyz.length) */
  starts: Uint32Array;
}

/** A part's texture places, flat, following its faces' corners. */
export interface FlatUvs {
  /** (u, v) at each corner, as fractions of the image across and up from its lower left */
  uvs: Float64Array;
  /** only where a face's places do not follow its corners: where each face's start in `uvs`, with one more at the end */
  uvStarts?: Uint32Array;
}

const EMPTY_STARTS = /* @__PURE__ */ new Uint32Array(1);

/** The flat form of faces given one array each (as numbers, x, y, z triples). The numbers are copied as they are. */
export function flatFaces(faces: readonly ArrayLike<number>[]): FlatFaces {
  const n = faces.length;
  if (n === 0) return { xyz: new Float64Array(0), starts: EMPTY_STARTS.slice() };
  const starts = new Uint32Array(n + 1);
  let total = 0;
  for (let i = 0; i < n; i++) {
    starts[i] = total;
    total += faces[i].length;
  }
  starts[n] = total;
  const xyz = new Float64Array(total);
  for (let i = 0; i < n; i++) {
    const f = faces[i];
    const at = starts[i];
    if (Array.isArray(f) || !(f instanceof Float64Array)) for (let k = 0; k < f.length; k++) xyz[at + k] = f[k];
    else xyz.set(f, at);
  }
  return { xyz, starts };
}

/** The flat form of faces' texture places given one array a face; `uvStarts` is set only where they do not follow `starts`. */
export function flatUvs(uvs: readonly ArrayLike<number>[], starts: Uint32Array): FlatUvs {
  const flat = flatFaces(uvs);
  let follows = flat.starts.length === starts.length;
  for (let i = 0; follows && i < starts.length; i++) follows = flat.starts[i] === (starts[i] / 3) * 2;
  return follows ? { uvs: flat.xyz } : { uvs: flat.xyz, uvStarts: flat.starts };
}

/** A reader's part (its faces and places one array each) made flat: the same numbers, with the rest of the part as it is. */
export function flatPart(p: MeshPartDraft): MeshPart {
  // the keys keep the draft's order: faces becomes xyz and starts where it stood, uvs likewise (the order the TypeScript
  // readers always gave, and the one the wasm modules write, which the checks compare to the bit)
  const f = flatFaces(p.faces);
  const u = p.uvs === undefined ? undefined : flatUvs(p.uvs, f.starts);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(p)) {
    if (k === "faces") {
      out.xyz = f.xyz;
      out.starts = f.starts;
    } else if (k === "uvs") {
      if (u) {
        out.uvs = u.uvs;
        if (u.uvStarts) out.uvStarts = u.uvStarts;
      }
    } else out[k] = (p as unknown as Record<string, unknown>)[k];
  }
  return out as unknown as MeshPart;
}

/** How many faces. */
export function faceCount(f: { starts: Uint32Array }): number {
  return f.starts.length - 1;
}

/** How many corners in all. */
export function cornerCount(f: { xyz: Float64Array }): number {
  return f.xyz.length / 3;
}

/** Face i's corners as a view into `xyz` (no copy: writing to it writes the part). */
export function faceAt(f: FlatFaces, i: number): Float64Array {
  return f.xyz.subarray(f.starts[i], f.starts[i + 1]);
}

/** Face i's texture places as a view into `uvs`. */
export function faceUvsAt(f: FlatFaces & FlatUvs, i: number): Float64Array {
  if (f.uvStarts) return f.uvs.subarray(f.uvStarts[i], f.uvStarts[i + 1]);
  return f.uvs.subarray((f.starts[i] / 3) * 2, (f.starts[i + 1] / 3) * 2);
}

/**
 * Faces one array each, for code not yet reading the flat form. Each is a new number[] holding the same numbers.
 * Costs one small array a face: a hot path should read `xyz` and `starts` instead.
 */
export function facesOf(f: FlatFaces): number[][] {
  const out: number[][] = new Array(f.starts.length - 1);
  for (let i = 0; i < out.length; i++) out[i] = Array.from(f.xyz.subarray(f.starts[i], f.starts[i + 1]));
  return out;
}

/** facesOf for a part that may be missing: [] for undefined. For reads in code (checks) that take `part?.faces`. */
export function facesOfMaybe(f: FlatFaces | undefined): number[][] {
  return f ? facesOf(f) : [];
}

/** A part's texture places, one array a face (undefined when it has none), for code not yet reading the flat form. */
export function uvsOfPart(p: (FlatFaces & { uvs?: Float64Array; uvStarts?: Uint32Array }) | undefined): number[][] | undefined {
  return p?.uvs ? uvsOf({ xyz: p.xyz, starts: p.starts, uvs: p.uvs, uvStarts: p.uvStarts } as FlatFaces & FlatUvs) : undefined;
}

/** Texture places one array a face, for code not yet reading the flat form. */
export function uvsOf(f: FlatFaces & FlatUvs): number[][] {
  const out: number[][] = new Array(f.starts.length - 1);
  for (let i = 0; i < out.length; i++) out[i] = Array.from(faceUvsAt(f, i));
  return out;
}

/** Builds the flat form a face at a time, growing its arrays by doubling, without an array a face. */
export class FacesBuilder {
  private xyz = new Float64Array(96);
  private starts = new Uint32Array(17);
  private n = 0;
  private len = 0;

  /** Starts a new face; push its corners after. */
  face(): void {
    if (this.n + 2 > this.starts.length) {
      const s = new Uint32Array(this.starts.length * 2);
      s.set(this.starts);
      this.starts = s;
    }
    this.starts[this.n++] = this.len;
  }

  /** Adds one corner to the face begun last. */
  corner(x: number, y: number, z: number): void {
    if (this.len + 3 > this.xyz.length) this.grow(this.len + 3);
    this.xyz[this.len] = x;
    this.xyz[this.len + 1] = y;
    this.xyz[this.len + 2] = z;
    this.len += 3;
  }

  /** Adds a whole face, its corners as x, y, z triples. */
  add(corners: ArrayLike<number>): void {
    this.face();
    if (this.len + corners.length > this.xyz.length) this.grow(this.len + corners.length);
    for (let k = 0; k < corners.length; k++) this.xyz[this.len + k] = corners[k];
    this.len += corners.length;
  }

  get faces(): number {
    return this.n;
  }

  /** The flat faces, trimmed to size. The builder is spent after. */
  done(): FlatFaces {
    const starts = new Uint32Array(this.n + 1);
    starts.set(this.starts.subarray(0, this.n));
    starts[this.n] = this.len;
    return { xyz: this.xyz.slice(0, this.len), starts };
  }

  private grow(need: number): void {
    let size = this.xyz.length * 2;
    while (size < need) size *= 2;
    const a = new Float64Array(size);
    a.set(this.xyz.subarray(0, this.len));
    this.xyz = a;
  }
}
