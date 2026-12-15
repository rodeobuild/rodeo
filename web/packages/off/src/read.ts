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
// OFF has no units and no up axis, so the file comes in as its numbers and `frame` is left unset: the program reading it
// takes its default for a file that does not say. Nothing is turned or mirrored.

import { decodeText, triangulate, type MeshModel, type MeshPart, type Point3 as Pt, flatFaces } from "@rodeo.build/format";

const HEADER = /^(4?)(ST)?(C)?(N)?OFF$/;

export function readOff(bytes: Uint8Array, name: string, _files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  const lines = decodeText(bytes)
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
    parts.push({ name: many ? `${name} ${k}` : name, ...flatFaces(g.tris), ...(g.color ? { color: g.color } : {}) });
  }
  const warnings: string[] = [];
  if (dim === 4) warnings.push("4OFF: each vertex was divided by its w");
  return { parts, skipped, ...(warnings.length ? { warnings } : {}) };
}
