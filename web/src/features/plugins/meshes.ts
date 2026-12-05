// The 3D model as plug-ins read it (openvwx.doc.meshes and openvwx.doc.meshDigests): what the 3D view
// shows, one entry per top-level object (a group or symbol is one object, as picking it in 3D picks
// it), each with its faces in parts of one colour and opacity. A digest says when an object's faces,
// colours, name or layer change, so a plug-in that mirrors the model elsewhere (the live link to
// Blender) sends only the objects that did. Pure: no DOM, so check.ts runs it under Node.

import type { Mesh3D, VwxDocument } from "../../core/index.ts";

/** The model as the 3D view shows it: its meshes and the design layers it shows them on (null: every visible design layer). */
export interface ShownModel {
  readonly meshes: readonly Mesh3D[];
  readonly layers: ReadonlySet<string> | null;
}

/** One part of an object's faces: the triangles of one colour and opacity. */
export interface PluginMeshPart {
  /** CSS hex colour, "#rrggbb" */
  readonly color: string;
  /** 0..1 */
  readonly opacity: number;
  /** 9 numbers per triangle: its three corners' x, y, z in millimetres, z up, counter-clockwise seen from outside */
  readonly triangles: Float32Array;
}

/** One top-level object's 3D faces, as openvwx.doc.meshes gives them. */
export interface PluginMesh {
  readonly id: string;
  /** its own name (Object Info's Name), or "" */
  readonly name: string;
  /** what it is ("Wall", "Extrude", "Symbol"...) */
  readonly kind: string;
  readonly layerId: string;
  readonly layer: string;
  readonly classIndex: number;
  readonly className: string;
  /** changes when its faces, colours, name or layer change (openvwx.doc.meshDigests gives the same) */
  readonly digest: string;
  readonly parts: readonly PluginMeshPart[];
}

/** The most objects one doc.meshes call gives: ask for the rest by id. */
export const MAX_MESH_OBJECTS = 20_000;

/** The model of `doc` the 3D view shows, or (with no editor window, as under Node) every visible design layer's. */
export function shownModelOf(doc: VwxDocument, shown: ShownModel | null | undefined): ShownModel {
  if (shown) return shown;
  const layers = new Set(doc.layers().filter((l) => l.kind === "design" && l.visibility !== "hidden").map((l) => l.id));
  return { meshes: doc.model3d(), layers };
}

/** The shown model's meshes with faces, by top-level object, in model order. */
function byObject(model: ShownModel): Map<string, Mesh3D[]> {
  const out = new Map<string, Mesh3D[]>();
  for (const m of model.meshes) {
    if (m.triangles.length < 9 || (model.layers && !model.layers.has(m.layerId))) continue;
    const list = out.get(m.objectId);
    if (list) list.push(m);
    else out.set(m.objectId, [m]);
  }
  return out;
}

// a part's digest, kept for as long as the model keeps the mesh (model3d keeps an untouched object's meshes)
const partDigests = new WeakMap<Mesh3D, string>();

/** Two 32-bit hashes of `words`, as base-36 text. */
function hashWords(words: Uint32Array, seed: number): string {
  let a = 0x811c9dc5 ^ seed;
  let b = Math.imul(0x9747b28c ^ words.length, 0x5bd1e995) ^ seed;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    a = Math.imul(a ^ w, 0x01000193);
    b = Math.imul(b ^ w, 0x5bd1e995);
    b ^= b >>> 13;
  }
  return (a >>> 0).toString(36) + "." + (b >>> 0).toString(36);
}

function textWords(s: string): Uint32Array {
  const out = new Uint32Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function partDigest(m: Mesh3D): string {
  let d = partDigests.get(m);
  if (d === undefined) {
    const t = m.triangles;
    d = hashWords(new Uint32Array(t.buffer, t.byteOffset, t.length), 0) + "/" + m.color + "/" + m.opacity;
    partDigests.set(m, d);
  }
  return d;
}

function objectDigest(doc: VwxDocument, id: string, parts: readonly Mesh3D[]): string {
  const o = doc.object(id);
  const key = parts.map(partDigest).join("|") + "|" + (o?.name ?? "") + "|" + parts[0].layerId;
  return hashWords(textWords(key), 1);
}

/** Every shown object's digest, by its id. */
export function meshDigests(doc: VwxDocument, shown: ShownModel | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, parts] of byObject(shownModelOf(doc, shown))) out[id] = objectDigest(doc, id, parts);
  return out;
}

/** The top-level object `id` is part of (itself when it is one), or null when it isn't in the drawing. */
function topOf(doc: VwxDocument, id: string): string | null {
  let o = doc.object(id);
  for (let depth = 0; o && o.parentId !== null && depth < 64; depth++) {
    const up = doc.object(o.parentId);
    if (!up) break;
    o = up;
  }
  return o ? o.id : null;
}

/**
 * The shown 3D faces of the objects `ids` names (an object inside a group or symbol gives the
 * top-level one it is part of), or of every shown object without `ids`, at most MAX_MESH_OBJECTS of
 * them. An object that isn't shown in 3D (deleted, hidden, on a hidden layer, or flat) is left out.
 */
export function meshesOf(doc: VwxDocument, shown: ShownModel | null | undefined, ids?: readonly string[]): PluginMesh[] {
  const all = byObject(shownModelOf(doc, shown));
  let wanted: Iterable<string> = all.keys();
  if (ids) {
    const tops = new Set<string>();
    for (const id of ids) {
      const top = topOf(doc, id);
      if (top !== null) tops.add(top);
    }
    wanted = tops;
  }
  const layerNames = new Map(doc.layers().map((l) => [l.id, l.name]));
  const classNames = new Map(doc.classes().map((c) => [c.index, c.name]));
  const out: PluginMesh[] = [];
  for (const id of wanted) {
    const parts = all.get(id);
    if (!parts) continue;
    if (out.length >= MAX_MESH_OBJECTS) break;
    const o = doc.object(id);
    // parts of one colour and opacity together
    const joined = new Map<string, Mesh3D[]>();
    for (const m of parts) {
      const key = m.color + "/" + m.opacity;
      const list = joined.get(key);
      if (list) list.push(m);
      else joined.set(key, [m]);
    }
    out.push({
      id,
      name: o?.name ?? "",
      kind: o?.typeName ?? "Object",
      layerId: parts[0].layerId,
      layer: layerNames.get(parts[0].layerId) ?? "",
      classIndex: o?.classIndex ?? parts[0].classIndex,
      className: classNames.get(o?.classIndex ?? parts[0].classIndex) ?? "",
      digest: objectDigest(doc, id, parts),
      parts: [...joined.values()].map((list) => ({ color: list[0].color, opacity: list[0].opacity, triangles: concat(list) })),
    });
  }
  return out;
}

/** The meshes' triangles in one array (the model's own for one mesh: dispatch's plain() copies what crosses to a plug-in). */
function concat(list: readonly Mesh3D[]): Float32Array {
  if (list.length === 1) return list[0].triangles;
  const out = new Float32Array(list.reduce((n, m) => n + m.triangles.length, 0));
  let at = 0;
  for (const m of list) {
    out.set(m.triangles, at);
    at += m.triangles.length;
  }
  return out;
}
