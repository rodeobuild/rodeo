// The lines a mesh is drawn with where the 3D view draws lines (Wireframe, Hidden Line, Dashed Hidden Line, Sketch).
// A Vectorworks mesh (and an import, which is placed as meshes) holds faces and no edges, so they are found here from
// its triangles, the first time such a mode needs them:
//  - creases: the rims, and the folds sharper than CREASE. Every line mode draws them.
//  - facets: the other sides where the surface turns at all. Wireframe draws them too, and the other modes only for a
//    mesh with no creases (a ball), which would show nothing.
// A side between two triangles in one plane is a face cut into triangles, and no line.

/** the folds the line modes draw, as the edges of an extruded circle's sides (vwx's csg.ts and model3d.ts) */
const CREASE = Math.cos((20 * Math.PI) / 180);
/** two triangles are in one plane within this */
const FLAT = Math.cos((0.5 * Math.PI) / 180);

export interface MeshEdges {
  /** corners of the mesh's triangles (three a triangle), two a line */
  readonly creases: Uint32Array;
  readonly facets: Uint32Array;
}

/** room the finder works in, grown to the largest mesh met and used again */
interface Room {
  corners: number;
  /** hash of a point to the first corner there, plus 1 */
  points: Int32Array;
  /** hash of a side to its number, plus 1 */
  sides: Int32Array;
  /** the first corner at each corner's point */
  at: Int32Array;
  normals: Float64Array;
  /** a side's two corners as first met, the triangle that had it, how many have it, and how sharp it is */
  from: Int32Array;
  to: Int32Array;
  tri: Int32Array;
  count: Uint8Array;
  kind: Uint8Array;
}

let room: Room | null = null;

function roomFor(corners: number): Room {
  if (room && room.corners >= corners) return room;
  const n = Math.max(1024, corners);
  const table = 2 ** Math.ceil(Math.log2(2 * n));
  room = {
    corners: n,
    points: new Int32Array(table),
    sides: new Int32Array(table),
    at: new Int32Array(n),
    normals: new Float64Array(n),
    from: new Int32Array(n),
    to: new Int32Array(n),
    tri: new Int32Array(n),
    count: new Uint8Array(n),
    kind: new Uint8Array(n),
  };
  return room;
}

/** Lets the finder's room go (a big model's is large). */
export function dropMeshEdgesRoom(): void {
  room = null;
}

const F64 = new Float64Array(3);
const BITS = new Int32Array(F64.buffer);

const FOLD_FLAT = 0;
const FOLD_FACET = 1;
const FOLD_CREASE = 2;

/** The lines of a mesh of triangles, nine numbers each. */
export function meshEdges(t: ArrayLike<number>): MeshEdges {
  const tris = Math.floor(t.length / 9);
  const corners = tris * 3;
  const { points, sides, at, normals, from, to, tri, count, kind } = roomFor(corners);
  const mask = 2 ** Math.ceil(Math.log2(Math.max(16, 2 * corners))) - 1;
  points.fill(0, 0, mask + 1);
  sides.fill(0, 0, mask + 1);

  for (let c = 0; c < corners; c++) {
    // -0 is 0
    const x = t[3 * c]! + 0;
    const y = t[3 * c + 1]! + 0;
    const z = t[3 * c + 2]! + 0;
    F64[0] = x;
    F64[1] = y;
    F64[2] = z;
    let h = Math.imul(BITS[0]! ^ Math.imul(BITS[1]!, 0x27d4eb2d), 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15) ^ BITS[2]! ^ Math.imul(BITS[3]!, 0x27d4eb2d), 0x85ebca77);
    h = Math.imul(h ^ (h >>> 13) ^ BITS[4]! ^ Math.imul(BITS[5]!, 0x27d4eb2d), 0xc2b2ae35);
    let s = (h ^ (h >>> 16)) & mask;
    for (;;) {
      const first = points[s]! - 1;
      if (first < 0) {
        points[s] = c + 1;
        at[c] = c;
        break;
      }
      if (t[3 * first] === x && t[3 * first + 1] === y && t[3 * first + 2] === z) {
        at[c] = first;
        break;
      }
      s = (s + 1) & mask;
    }
  }

  let n = 0;
  for (let f = 0; f < tris; f++) {
    const o = 9 * f;
    const ux = t[o + 3]! - t[o]!;
    const uy = t[o + 4]! - t[o + 1]!;
    const uz = t[o + 5]! - t[o + 2]!;
    const vx = t[o + 6]! - t[o]!;
    const vy = t[o + 7]! - t[o + 1]!;
    const vz = t[o + 8]! - t[o + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    // a sliver of no area has no side to speak of
    if (!(len > 0)) continue;
    normals[3 * f] = nx / len;
    normals[3 * f + 1] = ny / len;
    normals[3 * f + 2] = nz / len;
    for (let k = 0; k < 3; k++) {
      const a = at[3 * f + k]!;
      const b = at[3 * f + ((k + 1) % 3)]!;
      if (a === b) continue;
      const low = a < b ? a : b;
      const high = a < b ? b : a;
      let h = Math.imul(low ^ Math.imul(high, 0x27d4eb2d), 0x9e3779b1);
      h = Math.imul(h ^ (h >>> 15), 0x85ebca77);
      let s = (h ^ (h >>> 13)) & mask;
      for (;;) {
        const e = sides[s]! - 1;
        if (e < 0) {
          sides[s] = n + 1;
          from[n] = a;
          to[n] = b;
          tri[n] = f;
          count[n] = 1;
          kind[n] = FOLD_CREASE;
          n++;
          break;
        }
        const ea = from[e]!;
        if ((ea === a && to[e] === b) || (ea === b && to[e] === a)) {
          if (count[e] === 1) {
            count[e] = 2;
            const g = 3 * tri[e]!;
            const dot = normals[g]! * normals[3 * f]! + normals[g + 1]! * normals[3 * f + 1]! + normals[g + 2]! * normals[3 * f + 2]!;
            // two triangles that run the same way along their side are wound against each other
            const turn = ea === a ? -dot : dot;
            kind[e] = turn > FLAT ? FOLD_FLAT : turn > CREASE ? FOLD_FACET : FOLD_CREASE;
          } else {
            // three faces on a side: a rim of one of them
            kind[e] = FOLD_CREASE;
          }
          break;
        }
        s = (s + 1) & mask;
      }
    }
  }

  const pairs = (want: number): Uint32Array => {
    let lines = 0;
    for (let e = 0; e < n; e++) if (kind[e] === want) lines++;
    const out = new Uint32Array(2 * lines);
    let i = 0;
    for (let e = 0; e < n; e++) {
      if (kind[e] !== want) continue;
      out[i++] = from[e]!;
      out[i++] = to[e]!;
    }
    return out;
  };
  const creases = pairs(FOLD_CREASE);
  const facets = pairs(FOLD_FACET);
  return creases.length ? { creases, facets } : { creases: facets, facets: creases };
}
