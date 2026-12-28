// Catmull-Clark subdivision, for every reader whose file holds a mesh's cage and says it is shown smooth: a Rhino
// SubD, an FBX mesh with smooth preview, a USD or Alembic subdivision surface, a Blender Subsurf modifier, LightWave
// subpatches. Each level splits every n-sided face into n quads and moves the points by Catmull-Clark's rules, with
// DeRose, Kass and Truong's rules for creases: an edge or a point has a sharpness, the number of levels it stays
// sharp (Infinity: always), and a fraction of a level blends the sharp and the smooth place. An edge on the border, or
// on more than two faces, is always sharp. Texture coordinates are split linearly within each face, so seams stay.
// Its Rust is rust/subdiv (rodeo-subdiv), with the same values to the bit.

/** A mesh to subdivide: its points and faces (each a ring of point indices), what is sharp, and its corners' UVs. */
export interface SubdivMesh {
  readonly points: readonly (readonly number[])[];
  readonly faces: readonly (readonly number[])[];
  /** edges that are sharp: the two points and the sharpness */
  readonly creases: readonly (readonly [number, number, number])[];
  /** points that are sharp: the point and the sharpness */
  readonly corners: readonly (readonly [number, number])[];
  /** whether a border point of one face stays where it is (OpenSubdiv's "edge and corner"), else the border rounds it */
  readonly keepCorners: boolean;
  /** each face's texture coordinates, two numbers a corner */
  readonly uvs: readonly (readonly number[])[] | null;
}

/** A subdivided mesh, and for each of its faces the face of the first mesh it came from. */
export interface Subdivided extends SubdivMesh {
  readonly from: readonly number[];
}

/** How many faces the smoothed meshes of one file may have: past it, fewer levels, then the cage. */
export const SMOOTH_MAX_FACES = 300_000;

/** The most levels any file's meshes are subdivided, whatever it asks: Blender's own highest (4,096 quads a quad). */
export const SMOOTH_MAX_LEVELS = 6;

/**
 * The levels to subdivide a mesh of `sides` sides in all, when `want` are asked for and `room` faces are left: the most
 * that fit, 0 for none (the mesh stays its cage). Level n has sides × 4^(n − 1) faces.
 */
export function smoothLevels(sides: number, want: number, room: number): number {
  let levels = 0;
  let faces = sides;
  while (levels < Math.min(Math.floor(want), SMOOTH_MAX_LEVELS) && faces > 0 && faces <= room) {
    levels++;
    faces *= 4;
  }
  return levels;
}

/** A sharpness as USD and Alembic write it (OpenSubdiv's): 10 is sharp for good. */
const ofTen = (s: number): number => (s >= 10 ? Infinity : s > 0 ? s : 0);

/**
 * Creases and corners as USD and Alembic write them: runs of points (`indices` cut by `lengths`), with a sharpness for
 * each run or for each of its edges, and points with a sharpness each.
 */
export function sharpRuns(
  indices: ArrayLike<number>,
  lengths: ArrayLike<number>,
  sharpnesses: ArrayLike<number>,
  cornerIndices: ArrayLike<number>,
  cornerSharpnesses: ArrayLike<number>,
): { creases: [number, number, number][]; corners: [number, number][] } {
  const creases: [number, number, number][] = [];
  let edges = 0;
  for (let r = 0; r < lengths.length; r++) edges += Math.max(0, lengths[r] - 1);
  const perEdge = sharpnesses.length === edges && edges !== lengths.length;
  let at = 0;
  let edge = 0;
  for (let r = 0; r < lengths.length && at < indices.length; r++) {
    for (let k = 1; k < lengths[r] && at + k < indices.length; k++, edge++) {
      const s = ofTen(sharpnesses[perEdge ? edge : r] ?? 0);
      if (s) creases.push([indices[at + k - 1], indices[at + k], s]);
    }
    at += Math.max(0, lengths[r]);
  }
  const corners: [number, number][] = [];
  for (let i = 0; i < cornerIndices.length; i++) {
    const s = ofTen(cornerSharpnesses[i] ?? 0);
    if (s) corners.push([cornerIndices[i], s]);
  }
  return { creases, corners };
}

interface Edge {
  readonly a: number;
  readonly b: number;
  readonly faces: number[];
  sharp: number;
  point: number;
}

/** One level: every face split into quads, what is sharp carried down with a level less. */
export function subdivideLevel(mesh: SubdivMesh, from: readonly number[] | null = null): Subdivided {
  const { points, faces } = mesh;
  const n = points.length;
  const key = (a: number, b: number): number => (a < b ? a * n + b : b * n + a);
  const edges = new Map<number, Edge>();
  for (let fi = 0; fi < faces.length; fi++) {
    const f = faces[fi];
    for (let i = 0; i < f.length; i++) {
      const a = f[i];
      const b = f[(i + 1) % f.length];
      const k = key(a, b);
      let e = edges.get(k);
      if (!e) edges.set(k, (e = { a, b, faces: [], sharp: 0, point: -1 }));
      e.faces.push(fi);
    }
  }
  for (const [a, b, s] of mesh.creases) {
    const e = edges.get(key(a, b));
    if (e && s > 0) e.sharp = s;
  }
  const edgeList = [...edges.values()];
  for (let i = 0; i < edgeList.length; i++) {
    if (edgeList[i].faces.length !== 2) edgeList[i].sharp = Infinity;
    edgeList[i].point = n + i;
  }
  const faceBase = n + edgeList.length;
  const cornerSharp = new Map<number, number>();
  for (const [v, s] of mesh.corners) if (s > 0) cornerSharp.set(v, s);

  const facePts: number[][] = [];
  for (const f of faces) facePts.push(centroid(f, points));
  // what meets at each point
  const around: Edge[][] = [];
  const touching: number[][] = [];
  for (let i = 0; i < n; i++) {
    around.push([]);
    touching.push([]);
  }
  for (const e of edgeList) {
    around[e.a].push(e);
    around[e.b].push(e);
  }
  for (let fi = 0; fi < faces.length; fi++) for (const i of faces[fi]) touching[i].push(fi);

  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const es = around[i];
    const vs = cornerSharp.get(i) ?? 0;
    if (es.length < 2 || (es.length === 2 && mesh.keepCorners) || vs >= 1) {
      out.push([p[0], p[1], p[2]]);
      continue;
    }
    // the edges sharp now, and those still sharp a level down
    const now: Edge[] = [];
    const next: Edge[] = [];
    let passing = 0;
    let weight = 0;
    for (const e of es) {
      if (e.sharp > 0) now.push(e);
      if (e.sharp > 1) next.push(e);
      else if (e.sharp > 0) {
        passing++;
        weight += e.sharp;
      }
    }
    const place = (sharp: readonly Edge[]): number[] => {
      // a point where three creases meet stays put
      if (sharp.length > 2) return [p[0], p[1], p[2]];
      if (sharp.length === 2) {
        // along the crease: three quarters of itself and an eighth of each neighbour on it
        const q = points[sharp[0].a === i ? sharp[0].b : sharp[0].a];
        const r = points[sharp[1].a === i ? sharp[1].b : sharp[1].a];
        return [(6 * p[0] + q[0] + r[0]) / 8, (6 * p[1] + q[1] + r[1]) / 8, (6 * p[2] + q[2] + r[2]) / 8];
      }
      // smooth (or a dart, one crease ending here): (F + 2R + (k − 3)P) / k
      const k = es.length;
      const f = centroid(touching[i], facePts);
      let x = 0;
      let y = 0;
      let z = 0;
      for (const e of es) {
        const a = points[e.a];
        const b = points[e.b];
        x += (a[0] + b[0]) / 2;
        y += (a[1] + b[1]) / 2;
        z += (a[2] + b[2]) / 2;
      }
      return [(f[0] + 2 * (x / k) + (k - 3) * p[0]) / k, (f[1] + 2 * (y / k) + (k - 3) * p[1]) / k, (f[2] + 2 * (z / k) + (k - 3) * p[2]) / k];
    };
    let at = place(now);
    // a crease that ends within this level changes the point's rule: blend the two places by how sharp it still is
    if (passing > 0 && Math.min(now.length, 3) !== Math.min(next.length, 3) && (now.length >= 2 || next.length >= 2)) {
      at = lerp(place(next), at, Math.min(1, weight / passing));
    }
    out.push(vs > 0 ? lerp(at, p, vs) : at);
  }
  for (const e of edgeList) {
    const a = points[e.a];
    const b = points[e.b];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    if (e.sharp >= 1) {
      out.push(mid);
      continue;
    }
    const c = facePts[e.faces[0]];
    const d = facePts[e.faces[1]];
    const smooth = [(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4, (a[2] + b[2] + c[2] + d[2]) / 4];
    out.push(e.sharp > 0 ? lerp(smooth, mid, e.sharp) : smooth);
  }
  for (const fp of facePts) out.push(fp);

  // each face's corners become quads: corner, its next edge's point, the face's point, its last edge's point
  const quads: number[][] = [];
  const came: number[] = [];
  const uvs: number[][] | null = mesh.uvs ? [] : null;
  for (let fi = 0; fi < faces.length; fi++) {
    const f = faces[fi];
    const m = f.length;
    const uv = mesh.uvs?.[fi];
    let u = 0;
    let v = 0;
    if (uv) {
      for (let i = 0; i < m; i++) {
        u += uv[2 * i];
        v += uv[2 * i + 1];
      }
      u /= m;
      v /= m;
    }
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      const h = (i + m - 1) % m;
      quads.push([f[i], edges.get(key(f[i], f[j]))!.point, faceBase + fi, edges.get(key(f[h], f[i]))!.point]);
      came.push(from ? from[fi] : fi);
      if (uvs) {
        const t = uv!;
        uvs.push([t[2 * i], t[2 * i + 1], (t[2 * i] + t[2 * j]) / 2, (t[2 * i + 1] + t[2 * j + 1]) / 2, u, v, (t[2 * h] + t[2 * i]) / 2, (t[2 * h + 1] + t[2 * i + 1]) / 2]);
      }
    }
  }
  // a crease's two halves are creases a level less sharp; so is a sharp point
  const creases: [number, number, number][] = [];
  for (const e of edgeList) {
    if (e.faces.length !== 2 || !(e.sharp > 1)) continue;
    creases.push([e.a, e.point, e.sharp - 1], [e.point, e.b, e.sharp - 1]);
  }
  const corners: [number, number][] = [];
  for (const [v, s] of mesh.corners) if (s > 1) corners.push([v, s - 1]);
  return { points: out, faces: quads, creases, corners, keepCorners: mesh.keepCorners, uvs, from: came };
}

/** The mesh subdivided `levels` times. */
export function subdivideMesh(mesh: SubdivMesh, levels: number): Subdivided {
  let out: Subdivided | null = null;
  for (let i = 0; i < levels; i++) out = subdivideLevel(out ?? mesh, out?.from ?? null);
  return out ?? { ...mesh, from: mesh.faces.map((_, i) => i) };
}

/** The mean of the points `ring` names. */
function centroid(ring: readonly number[], points: readonly (readonly number[])[]): number[] {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const i of ring) {
    const p = points[i];
    x += p[0];
    y += p[1];
    z += p[2];
  }
  const d = Math.max(1, ring.length);
  return [x / d, y / d, z / d];
}

function lerp(a: readonly number[], b: readonly number[], t: number): number[] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
