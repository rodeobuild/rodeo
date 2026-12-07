// Cinema 4D parametric primitives (cube, sphere, cylinder, cone, torus, plane): each is built from its parameter
// container, not stored as a mesh. The parameter ids are the public constants in the Maxon SDK description headers
// (ocube.h, osphere.h, ocylinder.h, ocone.h, otorus.h, oplane.h). Placement: the object's position, scale and
// rotation from its transform block (H, P, B in radians, applied as Ry(H) Rx(P) Rz(B)), then the points as y up,
// centimetres. The stored MATRIX (12 doubles) equals the position for every primitive read, so it is not applied
// separately. The tessellation is Rodeo's own: the shape is exact, the vertex layout is not Cinema 4D's.

import type { C4dItem, C4dNode } from "./c4dWalk.ts";

export const PRIMITIVE_TYPES: Record<number, string> = {
  5159: "Cube",
  5160: "Sphere",
  5162: "Cone",
  5163: "Torus",
  5168: "Plane",
  5170: "Cylinder",
};

/** The parameter values a primitive's container holds, by parameter id. */
export type C4dParams = Map<number, number | number[]>;

/** Reads a primitive's parameter container: key (INT32), type (INT32: 15 long, 19 real, 23 vector), value. */
export function primitiveParams(node: C4dNode): C4dParams {
  const out: C4dParams = new Map();
  const visit = (n: C4dNode) => {
    if (n.id === 132) {
      const it = n.items;
      for (let k = 0; k + 2 < it.length; k++) {
        const key = it[k];
        const ty = it[k + 1];
        const val = it[k + 2];
        if (key.kind !== "i32" || ty.kind !== "i32") continue;
        if (ty.value === 15 && val.kind === "i32") out.set(key.value, val.value);
        else if (ty.value === 19 && val.kind === "f64") out.set(key.value, val.value);
        else if (ty.value === 23 && val.kind === "vec") out.set(key.value, val.value);
      }
    }
    n.children.forEach(visit);
  };
  visit(node);
  return out;
}

/** An object's own frame: position, scale and rotation (heading, pitch, bank in radians). */
export interface C4dFrame {
  position: [number, number, number];
  scale: [number, number, number];
  rotation: [number, number, number];
}

export interface C4dPrimitive extends C4dFrame {
  kind: string;
  name: string;
  /** the object's start offset in the file */
  at: number;
  /** the start offset of the object's wrapper (5154) chunk, where its tags sit */
  wrapper: number;
  params: C4dParams;
  /** the frames of the objects this one sits under, nearest parent first (empty at the top level) */
  parents: C4dFrame[];
}

/** The primitive objects of a walked scene: the object record (5159 etc.) with its transform block and parameters. */
/** The frame of an object wrapper (its transform block: position, scale, rotation), or null when it has none. */
function wrapperFrame(n: C4dNode): C4dFrame | null {
  const transform = n.children.find((c) => c.id === 110052 && c.items.some((x) => x.kind === "vec"));
  if (!transform) return null;
  const vecs = transform.items.filter((x) => x.kind === "vec") as Extract<C4dItem, { kind: "vec" }>[];
  return { position: vecs[0]?.value ?? [0, 0, 0], scale: vecs[1]?.value ?? [1, 1, 1], rotation: vecs[2]?.value ?? [0, 0, 0] };
}

/** objects that hold no geometry of their own (a Null groups, a work plane guides), so leaving them out says nothing */
const SILENT_TYPES = new Set([5140, 5153]);

/**
 * the names of the other objects a scene may hold, by their object id (the ids Maxon's public coffeesymbols.h lists,
 * Cinebench R15's resource), for what the import says it left out
 */
const OTHER_TYPES: Record<number, string> = {
  5101: "spline", 5102: "light", 5103: "camera", 5104: "floor", 5105: "sky", 5106: "environment", 5107: "loft",
  5108: "FFD deformer", 5109: "particle emitter", 5116: "extrude", 5117: "lathe", 5118: "sweep", 5121: "foreground",
  5122: "background", 5125: "metaball", 5126: "instance", 5128: "bend deformer", 5129: "bulge deformer",
  5131: "shear deformer", 5133: "taper deformer", 5134: "twist deformer", 5142: "symmetry", 5143: "wrap deformer",
  5150: "array", 5161: "platonic", 5164: "disc", 5165: "tube", 5166: "figure", 5167: "pyramid", 5169: "landscape",
  5171: "capsule", 5172: "oil tank", 5173: "relief", 1001002: "atom array", 1007455: "subdivision surface",
  1010865: "boole", 1011010: "connector", 1017305: "hair",
};

export function c4dPrimitives(root: C4dNode): { objects: C4dPrimitive[]; other: Map<string, number> } {
  const objects: C4dPrimitive[] = [];
  const other = new Map<string, number>();
  // ancestors: the frames of the object wrappers above the node being visited, outermost first
  const visit = (n: C4dNode, ancestors: C4dFrame[]) => {
    let here = ancestors;
    if (n.id === 5154) {
      const record = n.children.find((c) => c.id === 110064);
      const type = record?.items[0];
      const frame = wrapperFrame(n);
      if (record && type && type.kind === "i32") {
        const kind = PRIMITIVE_TYPES[type.value];
        if (kind && frame) {
          const name = (record.items.find((x) => x.kind === "str") as Extract<C4dItem, { kind: "str" }> | undefined)?.text ?? kind;
          objects.push({ kind, name, at: record.at, wrapper: n.at, ...frame, params: primitiveParams(n), parents: [...ancestors].reverse() });
        } else if (!kind && type.value !== 5100 && !SILENT_TYPES.has(type.value)) {
          const label = OTHER_TYPES[type.value] ?? `object of type ${type.value}`;
          other.set(label, (other.get(label) ?? 0) + 1);
        }
      }
      // only a Null (5140) passes its frame on: a cloner, effector or deformer does not place its children by its frame
      if (frame && type?.kind === "i32" && type.value === 5140) here = [...ancestors, frame];
    }
    n.children.forEach((c) => visit(c, here));
  };
  visit(root, []);
  return { objects, other };
}

type V3 = [number, number, number];
type Tri = [V3, V3, V3];

const num = (p: C4dParams, id: number, def: number) => {
  const v = p.get(id);
  return typeof v === "number" ? v : def;
};
const flag = (p: C4dParams, id: number, def: boolean) => {
  const v = p.get(id);
  return typeof v === "number" ? v !== 0 : def;
};
const vec = (p: C4dParams, id: number, def: V3): V3 => {
  const v = p.get(id);
  return Array.isArray(v) ? [v[0], v[1], v[2]] : def;
};
const subs = (n: number, min: number) => Math.max(min, Math.round(n));

/** Quads of an (nu x nv) grid, each quad as two triangles. f maps (u, v) in [0,1] to a point. */
function grid(nu: number, nv: number, f: (u: number, v: number) => V3): Tri[] {
  const out: Tri[] = [];
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const a = f(i / nu, j / nv);
      const b = f((i + 1) / nu, j / nv);
      const c = f((i + 1) / nu, (j + 1) / nv);
      const d = f(i / nu, (j + 1) / nv);
      out.push([a, b, c], [a, c, d]);
    }
  return out;
}

function fan(center: V3, ring: V3[]): Tri[] {
  const out: Tri[] = [];
  for (let k = 0; k < ring.length; k++) out.push([center, ring[k], ring[(k + 1) % ring.length]]);
  return out;
}

/** A box of side lengths (lx, ly, lz) centred on the origin, each face subdivided. */
export function boxTris(len: V3, sub: V3): Tri[] {
  const [hx, hy, hz] = [len[0] / 2, len[1] / 2, len[2] / 2];
  const faces: Tri[] = [];
  // a face fixed on one axis at +h or -h, spanning the other two axes
  const face = (axis: 0 | 1 | 2, h: number, nu: number, nv: number) => {
    const others = ([0, 1, 2] as const).filter((a) => a !== axis);
    const L = [hx, hy, hz];
    return grid(nu, nv, (u, v) => {
      const p: V3 = [0, 0, 0];
      p[axis] = h;
      p[others[0]] = -L[others[0]] + 2 * L[others[0]] * u;
      p[others[1]] = -L[others[1]] + 2 * L[others[1]] * v;
      return p;
    });
  };
  faces.push(...face(1, hy, sub[0], sub[2]), ...face(1, -hy, sub[0], sub[2]));
  faces.push(...face(0, hx, sub[1], sub[2]), ...face(0, -hx, sub[1], sub[2]));
  faces.push(...face(2, hz, sub[0], sub[1]), ...face(2, -hz, sub[0], sub[1]));
  return faces;
}

/** A UV sphere: rings from pole to pole, segments around the Y axis. */
export function sphereTris(radius: number, rings: number, segments: number): Tri[] {
  const point = (u: number, v: number): V3 => {
    const theta = Math.PI * v; // 0 at the top pole
    const phi = 2 * Math.PI * u;
    return [radius * Math.sin(theta) * Math.cos(phi), radius * Math.cos(theta), radius * Math.sin(theta) * Math.sin(phi)];
  };
  return grid(segments, rings, point);
}

/** A cylinder or cone along Y from y = -h/2 to h/2 with a top and a bottom radius, optional caps. */
export function frustumTris(rTop: number, rBottom: number, h: number, segments: number, heightSegs: number, caps: boolean): Tri[] {
  const point = (u: number, v: number): V3 => {
    const phi = 2 * Math.PI * u;
    const r = rBottom + (rTop - rBottom) * v;
    return [r * Math.cos(phi), h / 2 - h * v, r * Math.sin(phi)];
  };
  const out = grid(segments, heightSegs, point);
  if (caps) {
    const ring = (y: number, r: number): V3[] => Array.from({ length: segments }, (_, k) => {
      const phi = (2 * Math.PI * k) / segments;
      return [r * Math.cos(phi), y, r * Math.sin(phi)] as V3;
    });
    if (rTop > 0) out.push(...fan([0, h / 2, 0], ring(h / 2, rTop)));
    if (rBottom > 0) out.push(...fan([0, -h / 2, 0], ring(-h / 2, rBottom)));
  }
  return out;
}

/** A torus lying in the XZ plane (as the samples show it flat), major radius R, tube radius r. */
export function torusTris(major: number, minor: number, csub: number, segments: number): Tri[] {
  return grid(segments, csub, (u, v) => {
    const phi = 2 * Math.PI * u;
    const theta = 2 * Math.PI * v;
    const ring = major + minor * Math.cos(theta);
    return [ring * Math.cos(phi), minor * Math.sin(theta), ring * Math.sin(phi)];
  });
}

/** A rectangle in the XY plane centred on the origin. Its orientation parameter is not read (XY assumed). */
export function planeTris(w: number, h: number, sw: number, sh: number): Tri[] {
  return grid(sw, sh, (u, v) => [-w / 2 + w * u, -h / 2 + h * v, 0]);
}

/** The triangles of one primitive, in its own space (centred on its pivot). Returns null if the kind is unknown. */
export function primitiveTris(prim: C4dPrimitive): Tri[] | null {
  const p = prim.params;
  switch (prim.kind) {
    case "Cube": {
      const len = vec(p, 1100, [100, 100, 100]);
      return boxTris(len, [subs(num(p, 1102, 1), 1), subs(num(p, 1103, 1), 1), subs(num(p, 1104, 1), 1)]);
    }
    case "Sphere": {
      const seg = subs(num(p, 1111, 16), 2);
      return sphereTris(num(p, 1110, 100), seg, 2 * seg);
    }
    case "Cylinder": {
      return frustumTris(num(p, 5000, 50), num(p, 5000, 50), num(p, 5005, 200), subs(num(p, 5008, 16), 3), subs(num(p, 5006, 1), 1), flag(p, 5001, true));
    }
    case "Cone": {
      return frustumTris(num(p, 1130, 0), num(p, 1131, 50), num(p, 1132, 100), subs(num(p, 1135, 16), 3), subs(num(p, 1133, 1), 1), flag(p, 1144, true));
    }
    case "Torus": {
      const outer = num(p, 1150, 200);
      const inner = num(p, 1151, 50);
      return torusTris((outer + inner) / 2, (outer - inner) / 2, subs(num(p, 1152, 8), 3), subs(num(p, 1153, 16), 3));
    }
    case "Plane": {
      return planeTris(num(p, 1230, 100), num(p, 1231, 100), subs(num(p, 1232, 1), 1), subs(num(p, 1233, 1), 1));
    }
    default:
      return null;
  }
}

/** Moves a point from an object's space into its parent's: scale, then heading (Y), pitch (X), bank (Z), then the position. */
export function placeIn(p: V3, f: C4dFrame): V3 {
  let [x, y, z] = [p[0] * f.scale[0], p[1] * f.scale[1], p[2] * f.scale[2]];
  const [h, pt, b] = f.rotation;
  [x, z] = [x * Math.cos(h) + z * Math.sin(h), -x * Math.sin(h) + z * Math.cos(h)];
  [y, z] = [y * Math.cos(pt) - z * Math.sin(pt), y * Math.sin(pt) + z * Math.cos(pt)];
  [x, y] = [x * Math.cos(b) - y * Math.sin(b), x * Math.sin(b) + y * Math.cos(b)];
  return [x + f.position[0], y + f.position[1], z + f.position[2]];
}

/** Places a primitive's point in the scene: its own frame, then each parent's frame, nearest first. */
export function placePoint(p: V3, prim: C4dPrimitive): V3 {
  let q = placeIn(p, prim);
  for (const parent of prim.parents) q = placeIn(q, parent);
  return q;
}
