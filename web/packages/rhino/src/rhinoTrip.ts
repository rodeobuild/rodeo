// Rhino round trips: a drawing opened from a Rhino file is written back over that file. When a .3dm opens,
// rhinoPrints notes each top-level object it read as it came into the drawing (where its faces reach and
// their area and colour, a curve's or text's place, a block instance's block and placement), in the
// drawing's millimetres, rounded to the single precision the 3D view keeps. On export, matchRhino finds
// which of the drawing's objects are still those objects, unchanged: they stay in the file exactly as
// Rhino saved them (polysurfaces, extrusions and NURBS curves, their materials, layers, groups and
// hidden state), and only what was changed, added or deleted in Rodeo is written or taken out. Objects
// Rodeo doesn't read (hatches, dimensions, lights, SubD, surfaces without a render mesh) are never
// touched. No DOM and no rhino3dm, so it can be checked under Node.

import { meshPieces } from "@rodeo.build/vwx/edit";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { NewShape, Pt, Shape } from "@rodeo.build/vwx/types";
import type { FlatObject, Model3D, ModelObject } from "@rodeo.build/vwx/scene3d";
import { faceCount, facesOf } from "@rodeo.build/format";

/** What a Rhino file's top-level object was as it came in, in the drawing's millimetres, to know it by later. */
export interface RhinoPrint {
  /** the Rhino object's id */
  readonly id: string;
  readonly kind: "faces" | "path" | "arc" | "text" | "point" | "instance";
  /** where it reaches, x0, y0, z0, x1, y1, z1; flat 2D at z 0; a point's, an arc's centre's, a text's anchor's or an instance's origin's place twice */
  readonly box: readonly number[];
  /** faces: their area (mm²); arc: its radius; else 0 */
  readonly size: number;
  /** arc: its sweep (degrees); text: its text */
  readonly more?: number | string;
  /** faces: the colour they showed, "#rrggbb" */
  readonly color?: string;
  /** the class it came in: its Rhino layer's path (HIDDEN_TAG for one hidden on its own), none for None */
  readonly tag?: string;
  /** instance: its block (an index into RhinoPrints.symbols) and placement (the axes' images, then the origin's place in mm) */
  readonly symbol?: number;
  readonly matrix?: readonly number[];
  /** never taken out of the file, though nothing in the drawing is it (it may never have come in) */
  readonly stays?: boolean;
}

/** A block of the file as it came in: its 3D's reach and area, for knowing its symbol in the drawing. */
export interface RhinoSymbolPrint {
  /** the block definition's id; "" when the reader gave none */
  readonly id: string;
  readonly name: string;
  /** where its faces reach in its own frame; null when it has none (2D only), as its symbol then has no 3D */
  readonly box: readonly number[] | null;
  readonly area: number;
  /** how many of its objects have faces */
  readonly parts: number;
}

/** A Rhino file's objects and blocks as they came into a drawing. */
export interface RhinoPrints {
  readonly objects: readonly RhinoPrint[];
  readonly symbols: readonly RhinoSymbolPrint[];
}

/**
 * A file read by parse3dm, as RhinoPrints: each top-level object it read with an id, in millimetres; one whose faces
 * all fell away (none with any area) is left out, as it never came in. `shapesStay` marks the 2D ones as staying
 * in the file whatever the drawing has, for an import that couldn't bring every 2D object in.
 */
export function rhinoPrints(file: MeshFile, options: { shapesStay?: boolean } = {}): RhinoPrints {
  const mm = file.frame?.mm ?? 1;
  const objects: RhinoPrint[] = [];
  const walk = (n: MeshTreeNode): void => {
    for (const p of n.parts) {
      if (!p.source || !faceCount(p)) continue;
      const { box, area } = facesPrint(facesOf(p), mm);
      if (!Number.isFinite(box[0])) continue;
      objects.push({ id: p.source, kind: "faces", box, size: area, ...(p.color ? { color: hexOf(p.color) } : {}), ...(p.tag ? { tag: p.tag } : {}) });
    }
    // 2D shapes are in millimetres already
    for (const s of n.shapes ?? []) {
      if (!s.source) continue;
      const print = newShapePrint(s.shape);
      if (print) objects.push({ id: s.source, ...print, ...(s.tag ? { tag: s.tag } : {}), ...(options.shapesStay ? { stays: true } : {}) });
    }
    for (const i of n.instances) {
      if (!i.source) continue;
      const matrix = i.matrix.map((v, k) => (k >= 9 ? v * mm : v));
      const o = matrix.slice(9, 12);
      objects.push({ id: i.source, kind: "instance", box: [...o, ...o], size: 0, symbol: i.symbol, matrix, ...(i.tag ? { tag: i.tag } : {}) });
    }
    n.groups.forEach(walk);
  };
  if (file.tree) walk(file.tree.top);
  const symbols = (file.tree?.symbols ?? []).map((s): RhinoSymbolPrint => {
    const parts = s.content.parts.filter((p) => faceCount(p));
    const own = parts.length ? facesPrint(parts.flatMap((p) => facesOf(p)), mm) : null;
    return { id: s.source ?? "", name: s.name, box: own?.box ?? null, area: own?.area ?? 0, parts: parts.length };
  });
  return { objects, symbols };
}

/** Which of a drawing's objects are still the Rhino file's, and what of the file is gone. */
export interface RhinoMatch {
  /** the file's objects to take out: read into the drawing, and none of its objects is them any more */
  readonly gone: readonly string[];
  /** each drawing object (by id) that is still one of the file's, unchanged: the print it matched */
  readonly kept: ReadonlyMap<string, RhinoPrint>;
  /** each of the model's symbols (Model3D.symbols) that is one of the file's blocks unchanged: that block's id; else null */
  readonly blocks: readonly (string | null)[];
}

/**
 * The drawing's objects matched to the Rhino file's they came from: `model` its 3D (modelOf with symbols) and
 * `flat` every 2D object on the same layers (flatOf with `every`), both as the export sees them. An object
 * matches a print of its kind that reaches as far (within a few single-precision steps at that distance), with
 * as much area (faces), radius and sweep (arcs), text (texts), or the same block placed the same way (instances);
 * each print matches one object at most. A file's object is gone when it is a kind the drawing shows (faces,
 * curves, points, text, instances of a block with faces) and nothing matched it.
 */
export function matchRhino(prints: RhinoPrints, model: Model3D, flat: readonly FlatObject[]): RhinoMatch {
  const blocks = (model.symbols ?? []).map((s) => symbolBlock(prints, s.name, s.objects));
  // the file's prints by kind, each sorted by where it starts in x
  const byKind = new Map<RhinoPrint["kind"], RhinoPrint[]>();
  for (const p of prints.objects) {
    const list = byKind.get(p.kind) ?? [];
    list.push(p);
    byKind.set(p.kind, list);
  }
  for (const list of byKind.values()) list.sort((a, b) => a.box[0] - b.box[0]);
  const taken = new Set<RhinoPrint>();
  const kept = new Map<string, RhinoPrint>();
  // of the file's objects that match, one on the layer the object's class is (twins on two layers, as Make2D draws
  // its visible and hidden lines, each stay on their own), else the first
  const find = (id: string, className: string, mine: Omit<RhinoPrint, "id">): void => {
    const list = byKind.get(mine.kind);
    if (!list) return;
    let first: RhinoPrint | null = null;
    const x = mine.box[0];
    const reach = slack(x);
    // the first that starts at least as far left as x can and still match
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (list[m].box[0] < x - reach) lo = m + 1;
      else hi = m;
    }
    for (let k = lo; k < list.length && list[k].box[0] <= x + reach; k++) {
      const p = list[k];
      if (taken.has(p) || !same(p, mine)) continue;
      // an instance is the file's only where its symbol is still the block it placed
      if (p.kind === "instance" && blocks[mine.symbol!] !== prints.symbols[p.symbol!]?.id) continue;
      first ??= p;
      if ((p.tag ?? "None") === className) {
        first = p;
        break;
      }
    }
    if (!first) return;
    taken.add(first);
    kept.set(id, first);
  };
  const objects = (model.layers ?? []).flatMap((l) => l.objects);
  for (const o of objects) {
    if (o.instance) {
      const m = o.instance.matrix;
      find(o.id, o.className, { kind: "instance", box: [m[9], m[10], m[11], m[9], m[10], m[11]], size: 0, symbol: o.instance.symbol, matrix: m });
    } else if (o.pieces.length) {
      const { box, area } = piecesPrint(o);
      find(o.id, o.className, { kind: "faces", box, size: area });
    }
  }
  for (const f of flat) {
    if (!f.id) continue;
    const print = shapePrint(f.shape);
    if (print) find(f.id, f.className, print);
  }
  // gone: what the drawing would show if it were there
  const gone = prints.objects.filter((p) => !taken.has(p) && !p.stays && (p.kind !== "instance" || prints.symbols[p.symbol!]?.box)).map((p) => p.id);
  return { gone, kept, blocks };
}

/** The file's block a symbol of the model still is: one of the same name whose faces reach as far with as much area; null for none. */
function symbolBlock(prints: RhinoPrints, name: string, objects: readonly ModelObject[]): string | null {
  const parts = objects.filter((o) => !o.instance && o.pieces.length);
  if (!parts.length) return null;
  const { box, area } = piecesPrint({ pieces: parts.flatMap((o) => o.pieces) });
  for (const s of prints.symbols) {
    if (!s.id || !s.box || s.name !== name || s.parts !== parts.length) continue;
    if (closeBox(s.box, box) && closeArea(s.area, area)) return s.id;
  }
  return null;
}

/** Whether a print of the drawing's matches one of the file's of the same kind. */
function same(p: RhinoPrint, mine: Omit<RhinoPrint, "id">): boolean {
  if (!closeBox(p.box, mine.box)) return false;
  switch (p.kind) {
    case "faces":
      return closeArea(p.size, mine.size);
    case "arc":
      return Math.abs(p.size - mine.size) <= slack(p.size) && Math.abs(Number(p.more) - Number(mine.more)) <= 1e-6;
    case "text":
      return p.more === mine.more;
    case "instance":
      return !!p.matrix && !!mine.matrix && p.matrix.every((v, k) => Math.abs(v - mine.matrix![k]) <= (k >= 9 ? slack(v) : 1e-9));
    default:
      return true;
  }
}

/** Whether two boxes reach as far, each side within a few single-precision steps at its distance. */
function closeBox(a: readonly number[], b: readonly number[]): boolean {
  for (let k = 0; k < 6; k++) if (!(Math.abs(a[k] - b[k]) <= slack(a[k]))) return false;
  return true;
}

/** Whether two areas are the same within 0.2%: a quad out of its plane splits either way, and slivers with no area go. */
function closeArea(a: number, b: number): boolean {
  return Math.abs(a - b) <= 2e-3 * Math.max(a, b) + 1e-6;
}

/** How far apart two coordinates near `v` may be and still be one: four single-precision steps there. */
function slack(v: number): number {
  const x = Math.abs(v);
  return x > 0 ? 4 * 2 ** (Math.floor(Math.log2(x)) - 23) + 1e-6 : 1e-6;
}

/**
 * Faces' reach and area as the drawing holds them: each face cut into the pieces a mesh object keeps (meshPieces,
 * as the import does, so a quad out of its plane splits as it does there), each piece a fan from its first corner,
 * in millimetres (`mm` to a file unit) at single precision, as the 3D view has them.
 */
function facesPrint(faces: readonly (readonly number[])[], mm: number): { box: number[]; area: number } {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  let area = 0;
  for (const f of faces) {
    for (const piece of meshPieces(f.map((v) => v * mm))) {
      const c = piece.map(Math.fround);
      for (let i = 0; i + 2 < c.length; i += 3) widen(box, c[i], c[i + 1], c[i + 2]);
      for (let i = 3; i + 5 < c.length; i += 3) area += triangleArea(c, 0, i, i + 3);
    }
  }
  return { box, area };
}

/** An object's pieces' reach and area. */
function piecesPrint(o: Pick<ModelObject, "pieces">): { box: number[]; area: number } {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  let area = 0;
  for (const p of o.pieces) {
    const t = p.triangles;
    for (let i = 0; i + 8 < t.length; i += 9) {
      widen(box, t[i], t[i + 1], t[i + 2]);
      widen(box, t[i + 3], t[i + 4], t[i + 5]);
      widen(box, t[i + 6], t[i + 7], t[i + 8]);
      area += triangleArea(t, i, i + 3, i + 6);
    }
  }
  return { box, area };
}

function widen(box: number[], x: number, y: number, z: number): void {
  box[0] = Math.min(box[0], x);
  box[1] = Math.min(box[1], y);
  box[2] = Math.min(box[2], z);
  box[3] = Math.max(box[3], x);
  box[4] = Math.max(box[4], y);
  box[5] = Math.max(box[5], z);
}

/** The area of the triangle whose corners start at a, b and c in `v`. */
function triangleArea(v: ArrayLike<number>, a: number, b: number, c: number): number {
  const ux = v[b] - v[a];
  const uy = v[b + 1] - v[a + 1];
  const uz = v[b + 2] - v[a + 2];
  const wx = v[c] - v[a];
  const wy = v[c + 1] - v[a + 1];
  const wz = v[c + 2] - v[a + 2];
  return Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
}

/** A 2D object as the Rhino reader made it, as a print (no id). */
function newShapePrint(s: NewShape): Omit<RhinoPrint, "id"> | null {
  switch (s.kind) {
    case "line":
      return { kind: "path", box: planBox([s.a, s.b]), size: 0 };
    case "polyline":
    case "polygon":
      return s.points.length ? { kind: "path", box: planBox(s.points), size: 0 } : null;
    case "arc":
      return { kind: "arc", box: planBox([s.center]), size: s.radius, more: sweepOf(s.sweepAngle) };
    case "text":
      return { kind: "text", box: planBox([s.at]), size: 0, more: textOf(s.text) };
    case "locus":
      return { kind: "point", box: planBox([s.at]), size: 0 };
    default:
      return null;
  }
}

/** A 2D object of the drawing, as a print (no id). */
function shapePrint(s: Shape): Omit<RhinoPrint, "id"> | null {
  switch (s.kind) {
    case "line":
    case "polyline":
    case "polygon":
    case "rect":
      return s.points.length ? { kind: "path", box: planBox(s.points), size: 0 } : null;
    case "arc":
      return s.center && s.rx !== undefined ? { kind: "arc", box: planBox([s.center]), size: Math.abs(s.rx), more: sweepOf(s.sweepAngle ?? 360) } : null;
    case "text": {
      const at = s.anchor ?? (s.bbox ? { x: s.bbox.x0, y: s.bbox.y0 } : null);
      return at && s.text !== undefined ? { kind: "text", box: planBox([at]), size: 0, more: textOf(s.text) } : null;
    }
    case "locus":
      return s.points.length ? { kind: "point", box: planBox([s.points[0]]), size: 0 } : null;
    default:
      return null;
  }
}

/** A sweep as a print keeps it: its size up to a whole turn, as readers and the drawing may start it either way. */
function sweepOf(deg: number): number {
  return Math.min(Math.abs(deg), 360);
}

/** A text as a print keeps it: its lines joined by newlines, trimmed. */
function textOf(text: string): string {
  return text.replace(/\r\n|\r/g, "\n").trim();
}

function planBox(pts: readonly Pt[]): number[] {
  const box = [Infinity, Infinity, 0, -Infinity, -Infinity, 0];
  for (const p of pts) {
    box[0] = Math.min(box[0], p.x);
    box[1] = Math.min(box[1], p.y);
    box[3] = Math.max(box[3], p.x);
    box[4] = Math.max(box[4], p.y);
  }
  return box;
}

function hexOf(c: { r: number; g: number; b: number }): string {
  return "#" + [c.r, c.g, c.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
}
