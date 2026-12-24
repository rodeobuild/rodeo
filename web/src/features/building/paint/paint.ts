// Painting a material onto what is drawn: the decisions the Paint Material tool makes, as pure data,
// and the edits they make to a session. Nothing here touches the window, so paint.check.ts runs it
// under Node. Three kinds of object:
//   - a building object (engine.ts): its material settings are set, or its Layers text for a slab;
//   - a straight wall of a type (wallTypes.ts): the layer clicked is changed and the wall remade;
//   - anything else: its fill takes the material's colour, and its photo when it has one.
// Which setting or layer was clicked is worked out from the part's colour in 3D (the material's
// colour is how a part is shaded), with the nearer side of a wall breaking a tie; in plan, or when
// the colour says nothing, the caller offers a menu built from `options`.

import { OVERALL, TEXTURE_NONE, type EditSession, type ImageTextureSpec, type Pt, type RecordValue } from "@rodeo.build/vwx";
import { buildingOf, buildingsIn, editBuilding } from "../engine.ts";
import { valuesOf, type BuildingKind } from "../kind.ts";
import { formatLayers, parseLayers, type Layer } from "../layers.ts";
import { MATERIALS, materialOf, type Material } from "../materials.ts";
import { CUSTOM, retypeWall, wallTypeOf, type WallSide } from "../wallTypes.ts";

export type { Material };

// ---- the palette's and the tool's state (no DOM) ----

let picked: Material | null = null;
const pickListeners = new Set<() => void>();

/** what taking up a material does in the editor: paints the selection, or hands over Paint Material (index.ts says) */
let taker: (at: { readonly x: number; readonly y: number }) => void = () => {};

export function setMaterialTaker(fn: typeof taker): void {
  taker = fn;
}

/** Picks a material from a list (the Materials palette, a search in Resources) for use at once; `el` is the swatch pressed, where a menu of parts would open. */
export function takeUpMaterial(m: Material, el: { getBoundingClientRect(): { readonly left: number; readonly bottom: number } }): void {
  // the lists are drawn again as the material is picked: the swatch's place is read first
  const r = el.getBoundingClientRect();
  pickMaterial(m);
  taker({ x: r.left, y: r.bottom + 4 });
}

/** The material the Paint Material tool paints, or null before one is picked. */
export function pickedMaterial(): Material | null {
  return picked;
}

export function pickMaterial(m: Material | null): void {
  picked = m;
  for (const fn of pickListeners) fn();
}

export function onPickedMaterial(fn: () => void): () => void {
  pickListeners.add(fn);
  return () => pickListeners.delete(fn);
}

const PHOTO_KEY = "openvwx.paint.photoTextures";
let photo = readPhoto();
const photoListeners = new Set<() => void>();

function readPhoto(): boolean {
  try {
    return localStorage.getItem(PHOTO_KEY) !== "off";
  } catch {
    // storage blocked or absent: on, the default
    return true;
  }
}

/** Whether materials with a photo show it in the drawing (on by default). */
export function photoTextures(): boolean {
  return photo;
}

export function setPhotoTextures(on: boolean): void {
  photo = on;
  try {
    localStorage.setItem(PHOTO_KEY, on ? "on" : "off");
  } catch {
    // storage blocked: the choice lasts this page only
  }
  for (const fn of photoListeners) fn();
}

export function onPhotoTextures(fn: () => void): () => void {
  photoListeners.add(fn);
  return () => photoListeners.delete(fn);
}

/** The prepared photo of each material, by its label, once it has been read from the library (textures.ts). */
const prepared = new Map<string, ImageTextureSpec>();

export function preparedTexture(label: string): ImageTextureSpec | undefined {
  return prepared.get(label);
}

export function setPreparedTexture(label: string, spec: ImageTextureSpec): void {
  prepared.set(label, spec);
}

/** Whether `m` has a photo the drawing should show now. */
export function wantsPhoto(m: Material | null | undefined): boolean {
  return !!m && !!m.texture && photo;
}

// ---- colours ----

export const sameColour = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The material whose colour is `hex` (the first such), or null: what the eyedropper reads a part's colour as. */
export function materialOfColour(hex: string): Material | null {
  return MATERIALS.find((m) => sameColour(m.color, hex)) ?? null;
}

// ---- where a click falls: nearest triangle ----

export type Vec3 = readonly [number, number, number];

/** A mesh as the model gives it (Mesh3D): its object, its colour and its triangles, 9 floats each. */
export interface MeshLike {
  readonly objectId: string;
  readonly color: string;
  readonly triangles: ArrayLike<number>;
}

/** The distance from `p` to the triangle `a`, `b`, `c` (the closest point on it). */
export function distanceToTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const sub = (u: Vec3, v: Vec3): Vec3 => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  const dot = (u: Vec3, v: Vec3): number => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const add = (u: Vec3, v: Vec3, k: number): Vec3 => [u[0] + v[0] * k, u[1] + v[1] * k, u[2] + v[2] * k];
  // Ericson, Real-Time Collision Detection, closest point on a triangle
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  let q: Vec3;
  if (d1 <= 0 && d2 <= 0) q = a;
  else {
    const bp = sub(p, b);
    const d3 = dot(ab, bp);
    const d4 = dot(ac, bp);
    const cp = sub(p, c);
    const d5 = dot(ab, cp);
    const d6 = dot(ac, cp);
    const vc = d1 * d4 - d3 * d2;
    const vb = d5 * d2 - d1 * d6;
    const va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) q = b;
    else if (d6 >= 0 && d5 <= d6) q = c;
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) q = add(a, ab, d1 / (d1 - d3));
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) q = add(a, ac, d2 / (d2 - d6));
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
      q = add(b, sub(c, b), w);
    } else {
      const denom = 1 / (va + vb + vc);
      const v = vb * denom;
      const w = vc * denom;
      q = [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
    }
  }
  const e = sub(p, q);
  return Math.hypot(e[0], e[1], e[2]);
}

/** The mesh of `objectId` nearest `p`, with its distance; null when the object has none. */
export function nearestMesh(meshes: readonly MeshLike[], objectId: string, p: Vec3): { mesh: MeshLike; distance: number } | null {
  let best: { mesh: MeshLike; distance: number } | null = null;
  for (const mesh of meshes) {
    if (mesh.objectId !== objectId) continue;
    const t = mesh.triangles;
    for (let i = 0; i + 8 < t.length; i += 9) {
      const d = distanceToTriangle(p, [t[i], t[i + 1], t[i + 2]], [t[i + 3], t[i + 4], t[i + 5]], [t[i + 6], t[i + 7], t[i + 8]]);
      if (!best || d < best.distance) best = { mesh, distance: d };
    }
  }
  return best;
}

// ---- what a click means: the choices ----

/** One thing a paint can change: a material setting, a layer of a build-up, or all of them. */
export type PaintPick = { readonly kind: "all" } | { readonly kind: "field"; readonly field: string } | { readonly kind: "layer"; readonly index: number };

export interface PaintOption {
  readonly label: string;
  readonly pick: PaintPick;
}

/** Either the picks to change (the click told them), or the choices to offer the user. */
export type PaintDecision = { readonly auto: readonly PaintPick[] } | { readonly options: readonly PaintOption[] };

export interface MaterialField {
  readonly name: string;
  readonly label: string;
  readonly value: string;
}

/** The material settings of a building object that apply now (a "when" that is false hides one). */
export function materialFields(kind: BuildingKind, values: Readonly<Record<string, RecordValue>>): MaterialField[] {
  const v = valuesOf(kind, values);
  return kind.fields
    .filter((f) => f.type === "material" && (!f.when || f.when(v)))
    .map((f) => ({ name: f.name, label: f.label, value: String(values[f.name] ?? f.value) }));
}

/** What a click on a building object with material settings changes: its one setting, the settings `hitColour` matches, or a menu. */
export function fieldDecision(fields: readonly MaterialField[], hitColour: string | null): PaintDecision {
  if (fields.length === 1) return { auto: [{ kind: "field", field: fields[0].name }] };
  if (hitColour) {
    const same = fields.filter((f) => sameColour(materialOf(f.value).color, hitColour));
    if (same.length) return { auto: same.map((f): PaintPick => ({ kind: "field", field: f.name })) };
  }
  return { options: [...fields.map((f): PaintOption => ({ label: f.label, pick: { kind: "field", field: f.name } })), { label: "All", pick: { kind: "all" } }] };
}

/**
 * What a click on a build-up (a slab's, or a wall of a type's layers) changes: the layer whose colour
 * the click hit when only one has it, else the nearer one (`band`, the layer the click is across), else
 * a menu of the layers by name with "All Layers".
 */
export function layerDecision(layers: readonly Layer[], hitColour: string | null, band: number | null): PaintDecision {
  if (layers.length === 1) return { auto: [{ kind: "layer", index: 0 }] };
  if (hitColour) {
    const same = layers.map((_, i) => i).filter((i) => sameColour(materialOf(layers[i].material).color, hitColour));
    if (same.length === 1) return { auto: [{ kind: "layer", index: same[0] }] };
    if (same.length > 1 && band !== null && same.includes(band)) return { auto: [{ kind: "layer", index: band }] };
  }
  return { options: [...layers.map((l, i): PaintOption => ({ label: l.name, pick: { kind: "layer", index: i } })), { label: "All Layers", pick: { kind: "all" } }] };
}

/**
 * The layer of a straight wall that the point `p` is across, from the way the wall is drawn: its
 * first layer on the left (side "Left") or the right. Index into `layers` (as parseLayers gives them).
 */
export function layerAcross(start: Pt, end: Pt, side: WallSide, layers: readonly Layer[], p: Pt): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy) || 1;
  // signed distance of p from the way's line, positive on the left of the way drawn
  const d = ((p.x - start.x) * -dy + (p.y - start.y) * dx) / len;
  const total = layers.reduce((sum, l) => sum + l.thickness, 0);
  const order = layers.map((_, i) => i);
  if (side === "Right") order.reverse();
  let top = total / 2;
  let best = order[0];
  let bestGap = Infinity;
  for (const i of order) {
    const bottom = top - layers[i].thickness;
    if (d <= top && d >= bottom) return i;
    const gap = Math.min(Math.abs(d - top), Math.abs(d - bottom));
    if (gap < bestGap) {
      bestGap = gap;
      best = i;
    }
    top = bottom;
  }
  return best;
}

// ---- what a pick changes ----

/** The layers of a build-up text with the material of the picked ones changed, as text. */
export function layersWith(text: string, picks: readonly PaintPick[], material: Material): string {
  const layers = parseLayers(text);
  const all = picks.some((p) => p.kind === "all");
  const idx = new Set(picks.flatMap((p) => (p.kind === "layer" ? [p.index] : [])));
  const next = layers.map((l, i) => (all || idx.has(i) ? { ...l, material: material.label } : l));
  return formatLayers(next);
}

/** The material settings of a building object with the picked ones set to `material`. */
export function fieldsWith(fields: readonly MaterialField[], picks: readonly PaintPick[], material: Material): Record<string, string> {
  const all = picks.some((p) => p.kind === "all");
  const names = new Set(picks.flatMap((p) => (p.kind === "field" ? [p.field] : [])));
  const out: Record<string, string> = {};
  for (const f of fields) if (all || names.has(f.name)) out[f.name] = material.label;
  return out;
}

/** The photo texture index for `m` in the drawing: the resource named as the material, made from `spec` the first time. */
export function textureIndex(s: EditSession, m: Material, spec: ImageTextureSpec): number {
  const found = s.doc.resources().find((r) => r.kind === "texture" && r.name === m.label);
  if (found) return found.index;
  return s.addImageTexture(m.label, spec);
}

/**
 * Paints `picks` of a building object with `material`, within the caller's batch. A slab's or a
 * typed build-up's layers go through the Layers text; the material settings through their fields.
 */
export function paintBuilding(s: EditSession, id: string, picks: readonly PaintPick[], material: Material): void {
  const found = buildingOf(s, id);
  if (!found) throw new Error("That isn't one of Rodeo's building objects.");
  const fields = materialFields(found.kind, found.values);
  if (fields.length) {
    const next = fieldsWith(fields, picks, material);
    if (Object.keys(next).length) editBuilding(s, id, next);
    return;
  }
  const text = found.values.Layers;
  if (typeof text !== "string") throw new Error("That building object has no material to change.");
  editBuilding(s, id, { Layers: layersWith(text, picks, material) });
}

/** Remakes straight wall `id` (a wall of a type) with its picked layers in `material`, within the caller's batch; its id. */
export function paintWallLayers(s: EditSession, id: string, picks: readonly PaintPick[], material: Material): string {
  const type = wallTypeOf(s, id);
  if (!type) throw new Error("That wall isn't of a type.");
  const layers = layersWith(type.layers, picks, material);
  if (layers === type.layers) return id;
  return retypeWall(s, id, { name: CUSTOM, layers }, type.side);
}

/**
 * Gives a plain object `id` the material's colour as its fill and, with `texture` (the prepared photo
 * of the material, or null), that photo on the whole object; any other texture is taken off. Within the
 * caller's batch.
 */
export function paintPlain(s: EditSession, id: string, material: Material, texture: ImageTextureSpec | null): void {
  const colour = s.addColors([material.color])[0];
  s.setAttributes([id], { fillPattern: 1, fillFore: colour, fillBack: colour, fillOpacity: Math.round((material.opacity ?? 1) * 100) });
  try {
    s.setObjectTexture(id, OVERALL, { texture: texture ? textureIndex(s, material, texture) : TEXTURE_NONE });
  } catch {
    // an object that takes no texture keeps its colour alone
  }
}

/** What a click on `id` changes: a building object, a wall of a type, or any other object. */
export function targetKind(s: EditSession, id: string): "building" | "wall" | "plain" {
  if (buildingOf(s, id)) return "building";
  if (wallTypeOf(s, id)) return "wall";
  return "plain";
}

// ---- eyedropper ----

/** The material under a click, when the click can tell: a part's colour in 3D, or a building's only material setting. */
export function materialUnder(s: EditSession, id: string, hitColour: string | null): Material | null {
  const found = buildingOf(s, id);
  if (found) {
    const fields = materialFields(found.kind, found.values);
    if (fields.length === 1) return materialOf(fields[0].value);
  }
  return hitColour ? materialOfColour(hitColour) : null;
}

// ---- the building objects and typed walls a drawing has, for its textures ----

/** Every material the drawing's building objects and typed walls use, once each. */
export function materialsInUse(s: EditSession): Material[] {
  const labels = new Set<string>();
  for (const { id } of buildingsIn(s)) {
    const found = buildingOf(s, id);
    if (!found) continue;
    for (const f of materialFields(found.kind, found.values)) labels.add(f.value);
    const text = found.values.Layers;
    if (typeof text === "string") for (const l of parseLayers(text)) labels.add(l.material);
  }
  for (const layer of s.doc.layers()) {
    for (const o of s.doc.objects(layer.id)) {
      if (!s.doc.wall(o.id)) continue;
      const type = wallTypeOf(s, o.id);
      if (type) for (const l of parseLayers(type.layers)) labels.add(l.material);
    }
  }
  return [...labels].map((l) => materialOf(l));
}


// ---- photos on a building object's parts (a part dresser, engine.ts) ----

/**
 * Puts the photo of each drawn part's material on its mesh, within the caller's batch. A material whose
 * photo isn't prepared yet is reported to `missing` (which starts reading it) and its part stays plain.
 */
export function dressParts(s: EditSession, meshes: readonly string[], parts: readonly { readonly material: string }[], missing: (m: Material) => void): void {
  if (!photo) return;
  parts.forEach((part, i) => {
    const mesh = meshes[i];
    const m = materialOf(part.material);
    if (!mesh || !wantsPhoto(m)) return;
    const spec = preparedTexture(m.label);
    if (!spec) {
      missing(m);
      return;
    }
    s.setObjectTexture(mesh, OVERALL, { texture: textureIndex(s, m, spec) });
  });
}
