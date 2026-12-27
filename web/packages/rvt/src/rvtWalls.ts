// Revit walls that rvt-rs gives as a body, read back as plain walls. rvt-rs draws a wall of several layers layer by layer,
// each ended where it meets the next wall's, and a wall a roof or another wall runs into from the mesh Revit saved. Such a
// body has the wall's true shape, but it is only a body: no centreline, no thickness, no doors in it. Most are a plain wall
// all the same, one outline seen face on through the whole thickness, apart from how the layers end at the corners.
// plainWalls gives those back as the box of the wall, with what the body lacks of it (the slopes under a gable, a step, a
// hole) as cut-outs, WallProfileOpenings as rvt-rs gives an edited profile. A wall whose outline changes through its
// thickness (a mitre across a roof, a reveal, a sweep, a lean) stays a body.

import polygonClipping, { type MultiPolygon, type Pair, type Polygon } from "polygon-clipping";
import type { RvtEntity, RvtExtrusion, RvtRead } from "./rvtModel.ts";

type V3 = [number, number, number];

/** How far a wall's box may be thicker than its own thickness before it is taken to run on a slant inside it, ft. */
const SLANT_SLACK = 0.1;

/** How far a wall's layers may end from the end of its line, ft, at least; else twice its thickness. */
const END_LEAST = 1;
/** The body's faces may lie this far off the wall's two sides, ft. */
const SIDE_SLACK = 0.02;
/** The share of the wall that may differ from its main layer's outline pushed through its thickness, its ends aside. */
const DEPTH_SLACK = 0.05;
/** A missing piece smaller than this (sq ft) is no cut-out. */
const LEAST_CUT = 0.01;
/** The most depths a wall is looked at, and the most corners of a mesh that is cut. */
const MOST_DEPTHS = 64;
const MOST_CORNERS = 20000;

const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 | null => {
  const l = Math.hypot(...a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : null;
};

export interface WallBox {
  /** its line runs along its own x (else y) */
  alongX: boolean;
  length: number;
  thickness: number;
  height: number;
}

/** The box of a straight, upright wall as its extrusion gives it, ft; null where it is no such wall. */
export function wallBox(e: RvtEntity): WallBox | null {
  const ex = e.extrusion;
  if (e.ifc_type !== "IFCWALL" || !ex || !e.location_feet) return null;
  const props = e.property_set?.properties ?? [];
  const source = props.find((p) => p.name === "BodySource")?.value.value;
  if (/arc|tapered/.test(String(source))) return null;
  // along the profile's longer side, through the middle; a box much thicker than the wall holds a slanted one
  const length = Math.max(ex.width_feet, ex.depth_feet);
  const across = Math.min(ex.width_feet, ex.depth_feet);
  const own = props.find((p) => p.name === "Thickness")?.value.value;
  const thickness = typeof own === "number" && own > 0 ? own : across;
  if (!(across <= thickness + SLANT_SLACK && length > 0 && thickness > 0)) return null;
  return { alongX: ex.width_feet >= ex.depth_feet, length, thickness, height: ex.height_feet };
}

/** A solid of the wall: the depths across the wall its outline can change at, and its outline at one depth (along, up). */
interface Piece {
  depths: number[];
  /** its outline can change between those depths as well (a mesh: a top sloping across the wall) */
  slopes?: boolean;
  at(depth: number): MultiPolygon | null;
}

/** A profile's rings, its outline and then its holes, about its own origin. */
function ringsOf(profile: unknown, width: number, depth: number): Pair[][] | null {
  const p = profile as Record<string, { points?: Pair[]; voids?: Pair[][]; width_feet?: number; depth_feet?: number }> | null | undefined;
  if (p?.ArbitraryClosed?.points) return [p.ArbitraryClosed.points];
  if (p?.ArbitraryWithVoids?.points) return [p.ArbitraryWithVoids.points, ...(p.ArbitraryWithVoids.voids ?? [])];
  if (p && !p.Rectangle) return null;
  const w = (p?.Rectangle?.width_feet ?? width) / 2;
  const d = (p?.Rectangle?.depth_feet ?? depth) / 2;
  if (!(w > 0 && d > 0)) return null;
  return [
    [
      [-w, -d],
      [w, -d],
      [w, d],
      [-w, d],
    ],
  ];
}

const closed = (ring: readonly Pair[]): Pair[] => [...ring, ring[0]];
const box = (x0: number, y0: number, x1: number, y1: number): Polygon => [
  [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ],
];

/** Rings in plan (along, across) standing between two heights. */
function standing(rings: Pair[][], low: number, high: number): Piece {
  return {
    depths: rings.flat().map(([, d]) => d),
    at(depth) {
      const xs: number[] = [];
      for (const ring of rings)
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length];
          if (a[1] <= depth !== b[1] <= depth) xs.push(a[0] + ((depth - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        });
      xs.sort((a, b) => a - b);
      const out: MultiPolygon = [];
      for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > 1e-9 && high > low) out.push(box(xs[i], low, xs[i + 1], high));
      return out;
    },
  };
}

/** A mesh cut across the wall; its corners are (along, up, across). */
function meshPiece(corners: V3[], triangles: readonly (readonly number[])[]): Piece {
  // a corner two faces share may be saved once a face
  const ids = new Map<string, number>();
  const point: V3[] = [];
  const id = corners.map((c) => {
    const key = c.map((v) => Math.round(v * 1e5)).join();
    let at = ids.get(key);
    if (at === undefined) {
      ids.set(key, (at = point.length));
      point.push(c);
    }
    return at;
  });
  const faces = triangles.map((t) => [id[t[0]], id[t[1]], id[t[2]]]).filter(([a, b, c]) => a !== b && b !== c && a !== c);
  return {
    depths: point.map((p) => p[2]),
    slopes: true,
    at(depth) {
      // where the plane crosses each edge, and the line it cuts each face in, joined into rings by where they
      // meet: one face's edge may be split at a corner its neighbour's isn't
      const on = new Map<string, Pair>();
      const next = new Map<string, string[]>();
      const cut = (a: number, b: number): string => {
        const [p, q] = a < b ? [point[a], point[b]] : [point[b], point[a]];
        const t = (depth - p[2]) / (q[2] - p[2]);
        const at: Pair = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
        const key = `${Math.round(at[0] * 1e4)} ${Math.round(at[1] * 1e4)}`;
        if (!on.has(key)) on.set(key, at);
        return key;
      };
      const join = (k: string, l: string): void => {
        const list = next.get(k);
        if (list) list.push(l);
        else next.set(k, [l]);
      };
      for (const [a, b, c] of faces) {
        const [pa, pb, pc] = [point[a][2] > depth, point[b][2] > depth, point[c][2] > depth];
        const ends: string[] = [];
        if (pa !== pb) ends.push(cut(a, b));
        if (pb !== pc) ends.push(cut(b, c));
        if (pc !== pa) ends.push(cut(c, a));
        if (ends.length !== 2 || ends[0] === ends[1]) continue;
        join(ends[0], ends[1]);
        join(ends[1], ends[0]);
      }
      // a point one line or three meet at: the mesh is open, or two solids touch there
      for (const list of next.values()) if (list.length !== 2) return null;
      const rings: Polygon[] = [];
      const seen = new Set<string>();
      for (const start of next.keys()) {
        if (seen.has(start)) continue;
        const ring: Pair[] = [];
        let from = "";
        let at = start;
        while (!seen.has(at)) {
          seen.add(at);
          ring.push(on.get(at)!);
          const [a, b] = next.get(at)!;
          [from, at] = [at, a === from ? b : a];
        }
        if (ring.length >= 3) rings.push([closed(ring)]);
      }
      return rings.length ? polygonClipping.xor(rings[0], ...rings.slice(1)) : [];
    },
  };
}

/** The solids of a wall's body, or null where one of them is of a form not read here. */
function piecesOf(shape: unknown, alongX: boolean): Piece[] | null {
  const s = shape as Record<string, unknown> | null;
  const kind = s && typeof s === "object" ? Object.keys(s)[0] : undefined;
  if (!s || !kind) return null;
  // (along the wall, across it) of a point in the wall's own frame
  const flat = (x: number, y: number): Pair => (alongX ? [x, y] : [y, x]);
  if (kind === "Compound") {
    const out: Piece[] = [];
    for (const item of s.Compound as unknown[]) {
      const some = piecesOf(item, alongX);
      if (!some) return null;
      out.push(...some);
    }
    return out;
  }
  if (kind === "ExtrudedArea") {
    const ex = s.ExtrudedArea as RvtExtrusion;
    const rings = ringsOf(ex.profile_override, ex.width_feet, ex.depth_feet);
    return rings && [standing(rings.map((r) => r.map(([x, y]) => flat(x, y))), 0, ex.height_feet)];
  }
  if (kind === "PlacedExtrusion") {
    const p = s.PlacedExtrusion as { profile: unknown; origin_feet: V3; axis: V3; ref_direction: V3; depth_feet: number };
    const n = unit(p.axis);
    const rings = ringsOf(p.profile, 0, 0);
    if (!n || !rings) return null;
    const ref = p.ref_direction;
    const k = dot(ref, n);
    const x = unit([ref[0] - k * n[0], ref[1] - k * n[1], ref[2] - k * n[2]]);
    if (!x) return null;
    const y = cross(n, x);
    const o = p.origin_feet;
    const place = ([a, b]: Pair): V3 => [o[0] + x[0] * a + y[0] * b, o[1] + x[1] * a + y[1] * b, o[2] + x[2] * a + y[2] * b];
    if (Math.abs(n[2]) > 1 - 1e-9) {
      const top = o[2] + n[2] * p.depth_feet;
      return [standing(rings.map((r) => r.map(place).map((q) => flat(q[0], q[1]))), Math.min(o[2], top), Math.max(o[2], top))];
    }
    const over = alongX ? n[1] : n[0];
    if (Math.abs(over) <= 1 - 1e-9) return null;
    const face: Polygon = rings.map((r) => closed(r.map(place).map((q): Pair => [alongX ? q[0] : q[1], q[2]])));
    const from = alongX ? o[1] : o[0];
    const to = from + over * p.depth_feet;
    const [low, high] = [Math.min(from, to), Math.max(from, to)];
    return [{ depths: [low, high], at: (depth) => (depth > low && depth < high ? [face] : []) }];
  }
  if (kind === "FacetedBrep" || kind === "TriangulatedFaceSet") {
    const m = s[kind] as { vertices_feet: V3[]; triangles: number[][] };
    if (m.vertices_feet.length > MOST_CORNERS) return null;
    return [
      meshPiece(
        m.vertices_feet.map(([x, y, z]): V3 => {
          const [along, across] = flat(x, y);
          return [along, z, across];
        }),
        m.triangles,
      ),
    ];
  }
  return null;
}

const ringArea = (ring: readonly Pair[]): number => {
  let sum = 0;
  for (let i = 0; i + 1 < ring.length; i++) sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return Math.abs(sum) / 2;
};
const areaOf = (region: MultiPolygon): number => region.reduce((s, poly) => s + poly.reduce((t, ring, i) => t + (i ? -1 : 1) * ringArea(ring), 0), 0);

/**
 * A wall's body as a plain wall: how high it stands, and what it lacks of the box that high, as outlines (along from its
 * middle, up from its foot, ft). Null where the body is no plain wall.
 */
export function plainWall(shape: unknown, wall: WallBox): { height: number; cutOuts: Pair[][] } | null {
  const pieces = piecesOf(shape, wall.alongX);
  if (!pieces?.length || !(wall.height > 0)) return null;
  const depths = [...new Set(pieces.flatMap((p) => p.depths).map((d) => Math.round(d * 1e5) / 1e5))].sort((a, b) => a - b);
  // a body whose faces aren't the wall's two sides has more to it (a sweep, a reveal, a lean)
  if (Math.abs(depths[0] + wall.thickness / 2) > SIDE_SLACK || Math.abs(depths[depths.length - 1] - wall.thickness / 2) > SIDE_SLACK) return null;
  // looked at halfway between each two depths and, where it can slope across the wall, near both of them
  const looks = pieces.some((p) => p.slopes) ? [1 / 2, 1 / 6, 5 / 6] : [1 / 2];
  const slabs = depths.slice(1).flatMap((d, i) => {
    const thick = d - depths[i];
    return thick > 1e-3 ? looks.map((k) => ({ at: depths[i] + k * thick, thick: thick / looks.length })) : [];
  });
  if (!slabs.length || slabs.length > MOST_DEPTHS * looks.length) return null;
  const sections: { region: MultiPolygon; thick: number }[] = [];
  for (const slab of slabs) {
    const parts: Polygon[] = [];
    for (const piece of pieces) {
      const part = piece.at(slab.at);
      if (!part) return null;
      parts.push(...part);
    }
    if (!parts.length) return null;
    sections.push({ region: polygonClipping.union(parts[0], ...parts.slice(1)), thick: slab.thick });
  }
  const main = sections.reduce((a, b) => (b.thick > a.thick ? b : a)).region;
  const half = wall.length / 2;
  const end = Math.max(END_LEAST, 2 * wall.thickness);
  // through its thickness the outline is one, but for how the layers end
  const inner = half - Math.min(end, half / 2);
  const middle = box(-inner, -1, inner, wall.height + 1);
  const seen = polygonClipping.intersection(main, middle);
  const face = areaOf(seen);
  if (!(face > 0)) return null;
  let differs = 0;
  for (const s of sections) if (s.region !== main) differs += areaOf(polygonClipping.xor(polygonClipping.intersection(s.region, middle), seen)) * s.thick;
  if (differs > DEPTH_SLACK * face * wall.thickness) return null;
  // nor does it stand out of the wall's box, but at its ends
  if (areaOf(polygonClipping.difference(main, box(-half - end, -SIDE_SLACK, half + end, wall.height + SIDE_SLACK))) > LEAST_CUT) return null;
  let first = Infinity;
  let last = -Infinity;
  let top = 0;
  for (const poly of main)
    for (const [x, y] of poly[0]) {
      first = Math.min(first, x);
      last = Math.max(last, x);
      top = Math.max(top, y);
    }
  const height = Math.min(top, wall.height);
  if (!(height > 0)) return null;
  // the wall runs to the end of its line, where its main layer stops a little short of it
  const short = Math.min(end, wall.length / 6);
  const run = (x: number): number => (x < first + 1e-4 && x > -half && x < short - half ? -half : x > last - 1e-4 && x < half && x > half - short ? half : x);
  const runs = main.map((poly) => poly.map((ring) => ring.map(([x, y]): Pair => [run(x), y])));
  let lacks = polygonClipping.difference(box(-half, 0, half, height), runs);
  // a piece of wall standing free inside a hole: the hole is said as two, side by side through that piece
  const free = lacks.flatMap((poly) => poly.slice(1).map((ring) => (Math.min(...ring.map(([x]) => x)) + Math.max(...ring.map(([x]) => x))) / 2));
  if (free.length > MOST_DEPTHS) return null;
  if (free.length) {
    const at = [-half - 1, ...free.sort((a, b) => a - b), half + 1];
    lacks = at.slice(1).flatMap((x, i) => polygonClipping.intersection(lacks, box(at[i], -1, x, height + 1)));
  }
  lacks = lacks.filter((poly) => areaOf([poly]) > LEAST_CUT);
  if (lacks.some((poly) => poly.length > 1) || areaOf(lacks) > 0.99 * wall.length * height) return null;
  return { height, cutOuts: lacks.map((poly) => poly[0].slice(0, -1)) };
}

/** The read with its walls as plainWalls gives them; the model itself is left as it is (the IFC text is made from it). */
export function withPlainWalls(read: RvtRead): RvtRead {
  const entities = plainWalls(read.model.entities);
  return entities === read.model.entities ? read : { ...read, model: { ...read.model, entities } };
}

/**
 * The entities, with each wall rvt-rs gives as a body that is a plain wall all the same given as one: without its body, and
 * with a WallProfileOpening at the end of the list for each part of its box the body lacks. The others are as they were, and
 * no entity's place in the list changes.
 */
export function plainWalls(ents: RvtEntity[]): RvtEntity[] {
  let out: RvtEntity[] | undefined;
  const cuts: RvtEntity[] = [];
  ents.forEach((e, i) => {
    if (e.kind !== "BuildingElement" || e.ifc_type !== "IFCWALL" || !e.solid_shape || typeof e.solid_shape !== "object") return;
    const wall = wallBox(e);
    if (!wall) return;
    let plain: ReturnType<typeof plainWall>;
    try {
      plain = plainWall(e.solid_shape, wall);
    } catch {
      return; // an outline the clipping can't work out: the wall stays the body it is
    }
    if (!plain) return;
    out ??= [...ents];
    out[i] = { ...e, solid_shape: null, extrusion: { ...e.extrusion!, height_feet: plain.height } };
    const axis_turn_radians = wall.alongX ? 0 : Math.PI / 2;
    for (const outline_feet of plain.cutOuts) cuts.push({ kind: "WallProfileOpening", host: i, tag: e.type_guid ?? "", name: e.name, outline_feet, axis_turn_radians, plane_offset_feet: 0, thickness_feet: wall.thickness });
  });
  return out ? [...out, ...cuts] : ents;
}
