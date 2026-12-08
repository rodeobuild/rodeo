// Maya's polygon primitives, made from their attributes where a file keeps the history and not the vertices (no
// DOM). A polyCube that feeds a mesh is evaluated here: its vertices and faces come out as Maya's own construction
// gives them (corners shared between faces, a pole's triangles, a cap as one n-gon). The defaults are the values
// a new primitive has in Maya's Create menu, used where the file does not set an attribute; Maya writes only the
// attributes that differ from them. Subdivisions are the attributes Maya names: sw, sh, sd for a cube and a plane,
// sa (around the axis) and sh (along it) for a sphere, cylinder, cone and torus, sc for their caps.

/** The polygons of one primitive: its vertices as x, y, z triples, and each polygon as its vertex indexes. */
export interface PrimitiveMesh {
  vertices: number[];
  polygons: number[][];
}

/** Reads one attribute of the primitive, by its Maya name, with its default. */
export type AttrReader = (name: string, fallback: number) => number;

/** A growing mesh whose vertices are shared when they have the same position (so a cube's corners are one each). */
class Builder {
  vertices: number[] = [];
  polygons: number[][] = [];
  private index = new Map<string, number>();

  vertex(x: number, y: number, z: number): number {
    const key = `${Math.round(x * 1e9)}|${Math.round(y * 1e9)}|${Math.round(z * 1e9)}`;
    const found = this.index.get(key);
    if (found !== undefined) return found;
    const i = this.vertices.length / 3;
    this.vertices.push(x, y, z);
    this.index.set(key, i);
    return i;
  }

  /** A polygon with its own vertex indexes (no sharing: the rings of a sphere are made with them). */
  unshared(x: number, y: number, z: number): number {
    const i = this.vertices.length / 3;
    this.vertices.push(x, y, z);
    return i;
  }

  polygon(indexes: number[]): void {
    if (indexes.length >= 3) this.polygons.push(indexes);
  }

  done(): PrimitiveMesh {
    return { vertices: this.vertices, polygons: this.polygons };
  }
}

/** The primitive a polyX node makes, or null when this reader does not make it. */
export function makePrimitive(type: string, attr: AttrReader): PrimitiveMesh | null {
  switch (type) {
    case "polyCube":
      return cube(attr("w", 1), attr("h", 1), attr("d", 1), Math.max(1, Math.round(attr("sw", 1))), Math.max(1, Math.round(attr("sh", 1))), Math.max(1, Math.round(attr("sd", 1))));
    case "polyPlane":
      return plane(attr("w", 1), attr("h", 1), Math.max(1, Math.round(attr("sw", 1))), Math.max(1, Math.round(attr("sh", 1))));
    case "polySphere":
      return sphere(attr("r", 1), Math.max(3, Math.round(attr("sa", 20))), Math.max(2, Math.round(attr("sh", 20))));
    case "polyCylinder":
      return cylinder(attr("r", 1), attr("h", 2), Math.max(3, Math.round(attr("sa", 20))), Math.max(1, Math.round(attr("sh", 1))), false);
    case "polyCone":
      return cylinder(attr("r", 1), attr("h", 2), Math.max(3, Math.round(attr("sa", 20))), Math.max(1, Math.round(attr("sh", 1))), true);
    case "polyTorus":
      return torus(attr("r", 1), attr("sr", 0.5), Math.max(3, Math.round(attr("sa", 8))), Math.max(3, Math.round(attr("sh", 12))));
    default:
      return null;
  }
}

/** A box centred on the origin, each face a grid of sw by sh (or sh by sd, sw by sd) quads. */
function cube(w: number, h: number, d: number, sw: number, sh: number, sd: number): PrimitiveMesh {
  const b = new Builder();
  const hw = w / 2;
  const hh = h / 2;
  const hd = d / 2;
  // Each face: a point at its corner and the two directions across it, with the steps along each.
  const faces: { at: (u: number, v: number) => [number, number, number]; nu: number; nv: number }[] = [
    { nu: sw, nv: sh, at: (u, v) => [-hw + (w * u) / sw, -hh + (h * v) / sh, hd] }, // front
    { nu: sw, nv: sh, at: (u, v) => [hw - (w * u) / sw, -hh + (h * v) / sh, -hd] }, // back
    { nu: sd, nv: sh, at: (u, v) => [hw, -hh + (h * v) / sh, hd - (d * u) / sd] }, // right
    { nu: sd, nv: sh, at: (u, v) => [-hw, -hh + (h * v) / sh, -hd + (d * u) / sd] }, // left
    { nu: sw, nv: sd, at: (u, v) => [-hw + (w * u) / sw, hh, -hd + (d * v) / sd] }, // top
    { nu: sw, nv: sd, at: (u, v) => [-hw + (w * u) / sw, -hh, hd - (d * v) / sd] }, // bottom
  ];
  for (const f of faces) {
    for (let v = 0; v < f.nv; v++) {
      for (let u = 0; u < f.nu; u++) {
        const a = b.vertex(...f.at(u, v));
        const c = b.vertex(...f.at(u + 1, v));
        const e = b.vertex(...f.at(u + 1, v + 1));
        const g = b.vertex(...f.at(u, v + 1));
        b.polygon([a, c, e, g]);
      }
    }
  }
  return b.done();
}

/** A flat grid on the XZ plane (Maya's polyPlane lies flat), w across and h deep, centred on the origin. */
function plane(w: number, h: number, sw: number, sh: number): PrimitiveMesh {
  const b = new Builder();
  const at = (u: number, v: number): [number, number, number] => [-w / 2 + (w * u) / sw, 0, -h / 2 + (h * v) / sh];
  for (let v = 0; v < sh; v++) {
    for (let u = 0; u < sw; u++) {
      b.polygon([b.vertex(...at(u, v)), b.vertex(...at(u + 1, v)), b.vertex(...at(u + 1, v + 1)), b.vertex(...at(u, v + 1))]);
    }
  }
  return b.done();
}

/** A UV sphere on the Y axis: a triangle fan at each pole and sh - 2 rings of quads between. */
function sphere(r: number, sa: number, sh: number): PrimitiveMesh {
  const b = new Builder();
  const top = b.unshared(0, r, 0);
  const rings: number[][] = [];
  for (let j = 1; j < sh; j++) {
    const theta = (Math.PI * j) / sh;
    const ring: number[] = [];
    for (let i = 0; i < sa; i++) {
      const phi = (2 * Math.PI * i) / sa;
      ring.push(b.unshared(r * Math.sin(theta) * Math.cos(phi), r * Math.cos(theta), r * Math.sin(theta) * Math.sin(phi)));
    }
    rings.push(ring);
  }
  const bottom = b.unshared(0, -r, 0);
  if (rings.length === 0) return b.done();
  for (let i = 0; i < sa; i++) {
    b.polygon([top, rings[0][(i + 1) % sa], rings[0][i]]);
  }
  for (let j = 0; j + 1 < rings.length; j++) {
    for (let i = 0; i < sa; i++) {
      const i2 = (i + 1) % sa;
      b.polygon([rings[j][i], rings[j][i2], rings[j + 1][i2], rings[j + 1][i]]);
    }
  }
  const last = rings[rings.length - 1];
  for (let i = 0; i < sa; i++) {
    b.polygon([bottom, last[i], last[(i + 1) % sa]]);
  }
  return b.done();
}

/**
 * A cylinder (or, with `cone`, a cone with its apex on top) on the Y axis, centred on the origin, with sa sides and
 * sh rows of quads up its height. Its caps are single n-gons (sc is not divided).
 */
function cylinder(r: number, h: number, sa: number, sh: number, cone: boolean): PrimitiveMesh {
  const b = new Builder();
  const ringAt = (row: number): number[] => {
    const y = -h / 2 + (h * row) / sh;
    const radius = cone ? r * (1 - row / sh) : r;
    const ring: number[] = [];
    for (let i = 0; i < sa; i++) {
      const phi = (2 * Math.PI * i) / sa;
      ring.push(b.unshared(radius * Math.cos(phi), y, radius * Math.sin(phi)));
    }
    return ring;
  };
  const rows: number[][] = [];
  for (let row = 0; row <= sh; row++) {
    if (cone && row === sh) break;
    rows.push(ringAt(row));
  }
  for (let row = 0; row + 1 < rows.length; row++) {
    for (let i = 0; i < sa; i++) {
      const i2 = (i + 1) % sa;
      b.polygon([rows[row][i], rows[row][i2], rows[row + 1][i2], rows[row + 1][i]]);
    }
  }
  if (cone) {
    const apex = b.unshared(0, h / 2, 0);
    const last = rows[rows.length - 1];
    for (let i = 0; i < sa; i++) b.polygon([apex, last[i], last[(i + 1) % sa]]);
  }
  b.polygon([...rows[0]]);
  if (!cone) b.polygon([...rows[rows.length - 1]].reverse());
  return b.done();
}

/** A torus about the Y axis: r is the distance from the axis to the tube's centre, sr the tube's radius. */
function torus(r: number, sr: number, sa: number, sh: number): PrimitiveMesh {
  const b = new Builder();
  const grid: number[][] = [];
  for (let i = 0; i < sa; i++) {
    const theta = (2 * Math.PI * i) / sa;
    const row: number[] = [];
    for (let j = 0; j < sh; j++) {
      const phi = (2 * Math.PI * j) / sh;
      const rho = r + sr * Math.cos(phi);
      row.push(b.unshared(rho * Math.cos(theta), sr * Math.sin(phi), rho * Math.sin(theta)));
    }
    grid.push(row);
  }
  for (let i = 0; i < sa; i++) {
    const i2 = (i + 1) % sa;
    for (let j = 0; j < sh; j++) {
      const j2 = (j + 1) % sh;
      b.polygon([grid[i][j], grid[i2][j], grid[i2][j2], grid[i][j2]]);
    }
  }
  return b.done();
}
