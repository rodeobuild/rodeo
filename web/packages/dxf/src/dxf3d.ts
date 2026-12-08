// A 3D piece's triangles as the DXF writer puts them into a file: its corners as one list of distinct points,
// and its faces as triples of indexes into that list (a MESH or a polyface mesh holds them that way). Pure
// data, so it is checked under Node with the writer.

/** Distinct corners (x, y, z flat) and the triangles over them, each a triple of 0-based indexes. */
export interface PolyMesh {
  xyz: number[];
  faces: [number, number, number][];
}

/** A piece's 9-float triangles (three corners of x, y, z each) as a PolyMesh, its shared corners joined. */
export function polyMeshOf(triangles: Float32Array): PolyMesh {
  const xyz: number[] = [];
  const index = new Map<string, number>();
  const faces: [number, number, number][] = [];
  const corner = (i: number): number => {
    const x = triangles[i];
    const y = triangles[i + 1];
    const z = triangles[i + 2];
    const key = `${x},${y},${z}`;
    let at = index.get(key);
    if (at === undefined) {
      at = xyz.length / 3;
      index.set(key, at);
      xyz.push(x, y, z);
    }
    return at;
  };
  for (let i = 0; i + 8 < triangles.length; i += 9) {
    faces.push([corner(i), corner(i + 3), corner(i + 6)]);
  }
  return { xyz, faces };
}

/** The bounds of a piece's corners in x and y, or null when it has none. */
export function xyBoundsOf(triangles: Float32Array): { x0: number; y0: number; x1: number; y1: number } | null {
  if (triangles.length < 3) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i + 2 < triangles.length; i += 3) {
    x0 = Math.min(x0, triangles[i]);
    x1 = Math.max(x1, triangles[i]);
    y0 = Math.min(y0, triangles[i + 1]);
    y1 = Math.max(y1, triangles[i + 1]);
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}

/** A CSS hex colour as the 0xRRGGBB number a DXF true colour takes (0 for one that is not hex). */
export function rgbOf(css: string): number {
  const m = /^#([0-9a-fA-F]{6})/.exec(css);
  return m ? parseInt(m[1], 16) : 0;
}
