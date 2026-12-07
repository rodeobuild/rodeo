// 3ds Max's standard primitives (Box, Sphere, Cylinder, Cone, Tube, Torus, Plane), built from their parameter blocks.
//
// A primitive keeps no mesh in the file, only its parameters, in the block its first positional reference points at.
// The block's records are read as BlenderMax's `get_primitive_parameters` reads them (GPL-3.0, read for the facts):
// a ParamBlock2 record (chunk 0x000A of 15 bytes or 0x000E of 19) is the parameter id as a uint16 first and the
// value as its last 4 bytes; a 0x100E record the same; a 0x0002 container holds the index (0x0003, int32) and the
// value (0x0100 or 0x0101); and an old packed block (19-byte records after a header) is in parameter order.
//
// The parameter order and where each shape sits on its pivot are 3ds Max's own: a Box's length is along y, its
// width along x and its height up from the pivot; a Cylinder, Cone and Tube stand on the pivot; a Sphere and a Torus
// are centred on it; a Plane lies flat, centred. A negative height builds downward. Segments and sides are taken from
// the file where they are sensible (3 to 64 sides), so the facets look as they do in 3ds Max.
import { firstChunk, u32, type MaxChunk } from "./maxChunks.ts";

export const BOX = 0x10n;
export const SPHERE = 0x11n;
export const CYLINDER = 0x12n;
export const TORUS = 0x20n;
export const TUBE = 0x7b21n;
export const CONE = 0xa86c23ddn;
export const PLANE = 0x77566f65081f1dfcn;

/** The primitives this file builds, by class id, with the name a message gives them. */
export const PRIMITIVES = new Map<bigint, string>([
  [BOX, "Box"], [SPHERE, "Sphere"], [CYLINDER, "Cylinder"], [TORUS, "Torus"], [TUBE, "Tube"], [CONE, "Cone"], [PLANE, "Plane"],
]);

/** A parameter block's values by parameter id, each the raw 4 bytes. */
export function primitiveParameters(block: MaxChunk | null | undefined): Map<number, DataView> {
  const out = new Map<number, DataView>();
  if (!block) return out;
  const tail = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset + d.length - 4, 4);
  for (const c of block.children) {
    const d = c.data;
    if (!c.container && ((c.type === 0x000a && d.length === 15) || (c.type === 0x000e && d.length === 19) || (c.type === 0x100e && d.length >= 11))) {
      out.set(d[0] | (d[1] << 8), tail(d));
    } else if (c.container && c.type === 0x0002) {
      const index = firstChunk(c.children, 0x0003);
      const value = firstChunk(c.children, 0x0100) ?? firstChunk(c.children, 0x0101);
      if (index && index.data.length === 4 && value && value.data.length === 4) out.set(u32(index.data, 0) | 0, tail(value.data));
    }
  }
  if (out.size === 0) {
    block.children.slice(1).forEach((c, i) => {
      if (!c.container && c.data.length === 19) out.set(i, tail(c.data));
    });
  }
  return out;
}

const num = (p: Map<number, DataView>, id: number, fallback: number): number => {
  const v = p.get(id)?.getFloat32(0, true);
  return v !== undefined && Number.isFinite(v) ? v : fallback;
};
const count = (p: Map<number, DataView>, id: number, fallback: number, min: number, max: number): number => {
  const v = p.get(id)?.getInt32(0, true);
  return v !== undefined && v >= min && v <= max ? v : fallback;
};

type Tri = number[];
const quad = (out: Tri[], a: number[], b: number[], c: number[], d: number[]) => {
  out.push([...a, ...b, ...c], [...a, ...c, ...d]);
};

/** A ring of `sides` points of radius r at height z, counter-clockwise from +x. */
const ring = (r: number, z: number, sides: number): number[][] =>
  Array.from({ length: sides }, (_, i) => {
    const a = (i / sides) * Math.PI * 2;
    return [r * Math.cos(a), r * Math.sin(a), z];
  });

/** A frustum standing on z = 0: bottom radius r1, top radius r2 (0 for a point), height h, with caps where they have area. */
function frustum(r1: number, r2: number, h: number, sides: number): Tri[] {
  const out: Tri[] = [];
  const lo = ring(r1, 0, sides), hi = ring(r2, h, sides);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    if (r2 > 0 && r1 > 0) quad(out, lo[i], lo[j], hi[j], hi[i]);
    else if (r1 > 0) out.push([...lo[i], ...lo[j], 0, 0, h]);
    else if (r2 > 0) out.push([0, 0, 0, ...hi[j], ...hi[i]]);
    if (r1 > 0) out.push([0, 0, 0, ...lo[j], ...lo[i]]);
    if (r2 > 0) out.push([0, 0, h, ...hi[i], ...hi[j]]);
  }
  return out;
}

/**
 * The triangles of a primitive in its object space (flat 9-number arrays), or null when the class is not built here,
 * its parameters were not found, or it has no size (so the caller counts it as left out).
 */
export function primitiveMesh(id: bigint, p: Map<number, DataView>): Tri[] | null {
  if (p.size === 0) return null;
  const tris = build(id, p);
  return tris && tris.length > 0 && tris.some((t) => t.some((v) => v !== 0)) ? tris : null;
}

function build(id: bigint, p: Map<number, DataView>): Tri[] | null {
  switch (id) {
    case BOX: {
      const l = num(p, 0, 0), w = num(p, 1, 0), h = num(p, 2, 0);
      if (l === 0 || w === 0) return null;
      const x = w / 2, y = l / 2;
      const v = [[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0], [-x, -y, h], [x, -y, h], [x, y, h], [-x, y, h]];
      const out: Tri[] = [];
      const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
      for (const f of faces) quad(out, v[f[0]], v[f[1]], v[f[2]], v[f[3]]);
      // a negative height turns the box inside out: put its faces back the right way round
      return h < 0 ? out.map((t) => [...t.slice(0, 3), ...t.slice(6, 9), ...t.slice(3, 6)]) : out;
    }
    case SPHERE: {
      const r = Math.abs(num(p, 0, 0));
      const segs = count(p, 1, 32, 4, 128);
      // parameter 5 (Base To Pivot) stands the sphere on its pivot
      const lift = (p.get(5)?.getInt32(0, true) ?? 0) !== 0 ? r : 0;
      const rows = Math.max(2, Math.round(segs / 2)), cols = segs;
      const pt = (i: number, j: number) => {
        const t = (i / rows) * Math.PI, a = (j / cols) * Math.PI * 2;
        return [r * Math.sin(t) * Math.cos(a), r * Math.sin(t) * Math.sin(a), r * Math.cos(t) + lift];
      };
      const out: Tri[] = [];
      for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
        const a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1);
        if (i === 0) out.push([...a, ...b, ...c]);
        else if (i === rows - 1) out.push([...a, ...b, ...d]);
        else quad(out, a, b, c, d);
      }
      return out;
    }
    case CYLINDER: {
      const r = Math.abs(num(p, 0, 0)), h = num(p, 1, 0);
      return orient(frustum(r, r, Math.abs(h), count(p, 4, 18, 3, 64)), h);
    }
    case CONE: {
      const r1 = Math.abs(num(p, 0, 0)), r2 = Math.abs(num(p, 1, 0)), h = num(p, 2, 0);
      return orient(frustum(r1, r2, Math.abs(h), count(p, 5, 24, 3, 64)), h);
    }
    case TUBE: {
      const r1 = Math.abs(num(p, 0, 0)), r2 = Math.abs(num(p, 1, 0)), h = num(p, 2, 0);
      const sides = count(p, 5, 18, 3, 64);
      const outer = Math.max(r1, r2), inner = Math.min(r1, r2), H = Math.abs(h);
      const out: Tri[] = [];
      const ob = ring(outer, 0, sides), ot = ring(outer, H, sides), ib = ring(inner, 0, sides), it = ring(inner, H, sides);
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        quad(out, ob[i], ob[j], ot[j], ot[i]);
        quad(out, ib[j], ib[i], it[i], it[j]);
        quad(out, ot[i], ot[j], it[j], it[i]);
        quad(out, ob[j], ob[i], ib[i], ib[j]);
      }
      return orient(out, h);
    }
    case TORUS: {
      const R = Math.abs(num(p, 0, 0)), r = Math.abs(num(p, 1, 0));
      const segs = count(p, 4, 24, 3, 128), sides = count(p, 5, 12, 3, 64);
      const pt = (i: number, j: number) => {
        const u = (i / segs) * Math.PI * 2, v = (j / sides) * Math.PI * 2;
        const d = R + r * Math.cos(v);
        return [d * Math.cos(u), d * Math.sin(u), r * Math.sin(v)];
      };
      const out: Tri[] = [];
      for (let i = 0; i < segs; i++) for (let j = 0; j < sides; j++) quad(out, pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1));
      return out;
    }
    case PLANE: {
      const l = num(p, 0, 0), w = num(p, 1, 0);
      const x = w / 2, y = l / 2;
      const out: Tri[] = [];
      quad(out, [-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0]);
      return out;
    }
  }
  return null;
}

/** A shape built upward, mirrored to build downward when its height is negative (with its faces turned back). */
function orient(tris: Tri[], h: number): Tri[] {
  if (h >= 0) return tris;
  return tris.map((t) => [t[0], t[1], -t[2], t[6], t[7], -t[8], t[3], t[4], -t[5]]);
}
