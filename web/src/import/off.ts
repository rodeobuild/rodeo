// The OFF reader (.off): the polygon mesh file of Princeton (ModelNet and the Princeton Shape Benchmark) and Geomview.
// Read from the public description of the format (the Geomview OFF manual page, and the Princeton notes on it); no code
// is taken from another reader. Variants: OFF; COFF (a colour after each face's corners); NOFF (a normal after each
// vertex's position); STOFF (texture coordinates after each vertex); 4OFF (four numbers per vertex, x y z w, divided by
// w); and any combination of those letters in the header. Numbers a vertex carries past its position are read past.
//
// Each face comes in as its corners' triangles: a fan when convex, earcut when not (the same as the LightWave reader).
// Colours are read as RGB, 0..1 or 0..255 (a channel above 1 means 0..255). A face with trailing numbers after its
// corners takes them as a colour even without the C letter, because many OFF files in the wild write them that way.
//
// OFF has no units and no up axis, so the file comes in as its numbers and `frame` is left unset: the import takes its
// default for a file that does not say. Nothing is turned or mirrored.

import earcut from "earcut";
import { objText, type MeshFile, type MeshPart } from "./mesh.ts";

export type Pt = readonly [number, number, number];
/** a triangle as indices into the polygon's corners */
export type Tri = [number, number, number];

/** The triangles of a polygon's corners, as indices into `pts`: a fan when convex, earcut when not. None when flat. */
export function triangulate(pts: readonly Pt[]): Tri[] {
  const n = pts.length;
  if (n < 3) return [];
  if (n === 3) return isFlat(pts) ? [] : [[0, 1, 2]];
  // Newell's normal of the whole polygon
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const len2 = nx * nx + ny * ny + nz * nz;
  if (len2 < 1e-30) return [];
  let convex = true;
  for (let i = 0; i < n && convex; i++) {
    const p = pts[(i + n - 1) % n]!;
    const q = pts[i]!;
    const r = pts[(i + 1) % n]!;
    const ax = q[0] - p[0];
    const ay = q[1] - p[1];
    const az = q[2] - p[2];
    const bx = r[0] - q[0];
    const by = r[1] - q[1];
    const bz = r[2] - q[2];
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    if (cx * nx + cy * ny + cz * nz < -1e-12 * len2) convex = false;
  }
  if (convex) {
    const out: Tri[] = [];
    for (let i = 1; i + 1 < n; i++) out.push([0, i, i + 1]);
    return out;
  }
  // concave: project onto the plane that loses the normal's largest axis, then earcut
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  const pick: [number, number] = ax >= ay && ax >= az ? [1, 2] : ay >= az ? [0, 2] : [0, 1];
  const flat: number[] = [];
  for (const p of pts) flat.push(p[pick[0]]!, p[pick[1]]!);
  const idx = earcut(flat, undefined, 2);
  const out: Tri[] = [];
  for (let i = 0; i + 2 < idx.length; i += 3) out.push([idx[i]!, idx[i + 1]!, idx[i + 2]!]);
  return out;
}

function isFlat(pts: readonly Pt[]): boolean {
  const [a, b, c] = pts as [Pt, Pt, Pt];
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const cx = uy * vz - uz * vy;
  const cy = uz * vx - ux * vz;
  const cz = ux * vy - uy * vx;
  return cx * cx + cy * cy + cz * cz < 1e-30;
}

const HEADER = /^(4?)(ST)?(C)?(N)?OFF$/;

export function readOff(bytes: Uint8Array, name: string, _files?: ReadonlyMap<string, Uint8Array>): MeshFile {
  const lines = objText(bytes)
    .split(/\r\n|\r|\n/)
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter((l) => l !== "");
  if (lines.length === 0) throw new Error("the OFF file is empty");
  const head = (lines[0] ?? "").split(/\s+/);
  const kw = head[0] ?? "";
  if (/^(\d+|n)OFF$/.test(kw) && kw !== "4OFF") throw new Error(`${kw} (an n-dimensional OFF) is not read: export it as OFF, 4OFF or NOFF`);
  const m = HEADER.exec(kw);
  if (!m) throw new Error(`not an OFF file: its first line starts "${kw}"`);
  const dim = m[1] ? 4 : 3;
  let cur = 1;
  let counts = head.slice(1).map(Number);
  if (counts.length < 3) {
    const more = (lines[cur++] ?? "").split(/\s+/).map(Number);
    counts = [...counts, ...more];
  }
  const [nv, nf] = counts;
  if (!Number.isInteger(nv) || !Number.isInteger(nf) || (nv ?? -1) < 0 || (nf ?? -1) < 0) {
    throw new Error(`the OFF counts line is not vertex, face and edge counts: "${lines.slice(0, cur).join(" | ")}"`);
  }

  const verts: Pt[] = [];
  for (let v = 0; v < (nv as number); v++) {
    const t = (lines[cur++] ?? "").split(/\s+/).map(Number);
    if (t.length < dim || t.slice(0, dim).some((x) => !Number.isFinite(x))) throw new Error(`vertex ${v + 1} is not ${dim} numbers`);
    const w = dim === 4 ? t[3]! : 1;
    verts.push(w && w !== 1 ? [t[0]! / w, t[1]! / w, t[2]! / w] : [t[0]!, t[1]!, t[2]!]);
  }

  const skipped: Record<string, number> = {};
  const groups = new Map<string, { color?: { r: number; g: number; b: number }; tris: number[][] }>();
  let faces = 0;
  let degenerate = 0;
  for (let f = 0; f < (nf as number); f++) {
    const t = (lines[cur++] ?? "").split(/\s+/).map(Number);
    const n = t[0];
    if (!Number.isInteger(n) || (n as number) < 0 || t.length < (n as number) + 1) {
      throw new Error(`face ${f + 1} lists ${n} corners but its line has ${t.length - 1}: "${lines[cur - 1] ?? ""}"`);
    }
    const idx = t.slice(1, 1 + (n as number));
    for (const i of idx) {
      if (!Number.isInteger(i) || i < 0 || i >= (nv as number)) throw new Error(`face ${f + 1} uses vertex ${i}, but the file has ${nv} vertices`);
    }
    const rest = t.slice(1 + (n as number));
    let color: { r: number; g: number; b: number } | undefined;
    if (rest.length >= 3 && rest.slice(0, 3).every(Number.isFinite)) {
      const big = Math.max(rest[0]!, rest[1]!, rest[2]!) > 1;
      const k = big ? 255 : 1;
      color = { r: rest[0]! / k, g: rest[1]! / k, b: rest[2]! / k };
    }
    if ((n as number) < 3) {
      skipped.face = (skipped.face ?? 0) + 1;
      continue;
    }
    faces++;
    const pts = idx.map((i) => verts[i]!);
    const key = color ? `${color.r},${color.g},${color.b}` : "";
    let g = groups.get(key);
    if (!g) {
      g = { ...(color ? { color } : {}), tris: [] };
      groups.set(key, g);
    }
    const tris = triangulate(pts);
    if (tris.length === 0) degenerate++;
    for (const [a, b, c] of tris) {
      const pa = pts[a]!;
      const pb = pts[b]!;
      const pc = pts[c]!;
      g.tris.push([pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2]]);
    }
  }
  if (degenerate) skipped["degenerate face"] = degenerate;
  if (faces === 0 || [...groups.values()].every((g) => g.tris.length === 0)) throw new Error("the OFF file has no faces to draw");

  const parts: MeshPart[] = [];
  const many = groups.size > 1;
  let k = 0;
  for (const g of groups.values()) {
    k++;
    if (g.tris.length === 0) continue;
    parts.push({ name: many ? `${name} ${k}` : name, faces: g.tris, ...(g.color ? { color: g.color } : {}) });
  }
  const warnings: string[] = [];
  if (dim === 4) warnings.push("4OFF: each vertex was divided by its w");
  return { parts, skipped, ...(warnings.length ? { warnings } : {}) };
}
