// The building objects there are, and one in a drawing: a plug-in object named after its kind whose
// parameters are the kind's settings and whose drawing (a plan and solids) is what the kind's builder
// makes of them. Placing one, drawing one again, changing its settings and reading them back are
// here; the editor's side (tools, Object Info, menus) is in driver.ts, tool.ts and index.ts. Nothing
// here touches the window, so checks run it under Node on a blank drawing.

import { formatArea, formatLength, formatVolume } from "@rodeo.build/vwx/units";
import type { Attributes, EditSession, PluginFieldSpec, Pt, RecordValue, VwxDocument } from "@rodeo.build/vwx";
import { choicesOf, valuesOf, type BuildContext, type BuildingKind, type FieldDef, type Gesture, type Values } from "./kind.ts";
import { facesProblem, type Built, type PlanItem, type SolidPart } from "./kit.ts";
import { materialOf } from "./materials.ts";

const kinds: BuildingKind[] = [];

/** Adds a kind of building object; its file calls this when imported (kinds/index.ts imports them all). */
export function registerBuilding(kind: BuildingKind): void {
  if (!kind.name.startsWith("Rodeo ")) throw new Error(`a building object's name starts "Rodeo ": ${kind.name}`);
  if (kinds.some((k) => k.name === kind.name)) throw new Error(`two building objects are named ${kind.name}`);
  const names = kind.fields.map((f) => f.name.toLowerCase());
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) throw new Error(`${kind.name} has two settings named ${twice}`);
  const bad = kind.fields.find((f) => !/^[A-Za-z][A-Za-z0-9]{0,19}$/.test(f.name));
  if (bad) throw new Error(`${kind.name}: a setting's name is letters and digits, at most 20: ${bad.name}`);
  if (kind.pathField && !kind.fields.some((f) => f.name === kind.pathField && f.type === "hidden")) throw new Error(`${kind.name}: its path field must be one of its hidden fields`);
  kinds.push(kind);
}

export function buildingKinds(): readonly BuildingKind[] {
  return kinds;
}

export function buildingKind(name: string): BuildingKind | undefined {
  return kinds.find((k) => k.name === name);
}

/** Vectorworks' parameter types: a whole number, a checkbox, a number, text, a dimension, a popup. */
const TYPE_CODE: Readonly<Record<FieldDef["type"], number>> = { integer: 1, bool: 2, number: 3, text: 4, info: 4, hidden: 4, length: 7, choice: 8, material: 8 };

/** A kind's settings as a plug-in format's parameters. */
export function fieldSpecs(kind: BuildingKind): PluginFieldSpec[] {
  return kind.fields.map((f) => ({ name: f.name, type: TYPE_CODE[f.type], value: f.value }));
}

/** What a builder knows of a drawing in `units` on a layer at `scale`. */
export function contextOf(scale: number, units?: string): BuildContext {
  return { scale: scale || 1, len: (mm) => formatLength(mm, units), area: (mm2) => formatArea(mm2, units), volume: (mm3) => formatVolume(mm3, units) };
}

/** Why `values` can't be a kind's settings, in a sentence, or null. */
export function valuesProblem(kind: BuildingKind, values: Readonly<Record<string, RecordValue>>): string | null {
  for (const f of kind.fields) {
    const v = values[f.name];
    if (v === undefined) continue;
    if (f.type === "length" || f.type === "number" || f.type === "integer") {
      if (typeof v !== "number" || !Number.isFinite(v)) return `${f.label} takes a number.`;
      if (f.min !== undefined && v < f.min) return `${f.label} can't be less than ${f.type === "length" ? formatLength(f.min) : f.min}.`;
      if (f.max !== undefined && v > f.max) return `${f.label} can't be more than ${f.type === "length" ? formatLength(f.max) : f.max}.`;
    }
    if ((f.type === "choice" || f.type === "material") && !choicesOf(f)?.some((c) => c.value === v)) return `${f.label} has no choice "${String(v)}".`;
  }
  return null;
}

/** What a building object of `kind` with settings `given` draws; throws what the kind says is wrong with them. */
export function renderBuilding(kind: BuildingKind, given: Readonly<Record<string, RecordValue>> = {}, ctx: BuildContext = contextOf(1)): Built {
  const v = valuesOf(kind, given);
  const problem = kind.problem?.(v) ?? null;
  if (problem) throw new Error(problem);
  const built = kind.build(v, ctx);
  for (const part of built.solids) {
    const wrong = facesProblem(part.faces);
    if (wrong) throw new Error(`${kind.label}: its ${part.role.toLowerCase()} has ${wrong}.`);
  }
  return built;
}

/** The kind and settings of the building object `id`, or null when it isn't one. */
export function buildingOf(s: EditSession, id: string): { kind: BuildingKind; values: Record<string, RecordValue>; format: number } | null {
  for (const rec of s.doc.records(id)) {
    const kind = rec.parametric ? buildingKind(rec.name) : undefined;
    if (kind) return { kind, values: Object.fromEntries(rec.fields.map((f) => [f.name, f.value])), format: rec.format };
  }
  return null;
}

const MILS_PER_MM = 1000 / 25.4;
const mils = (mm: number): number => Math.max(1, Math.round(mm * MILS_PER_MM));

/** A plan item's look, its colours looked up in `color`. */
function planAttrs(p: PlanItem, color: (hex: string) => number): Partial<Attributes> {
  const a: Partial<Attributes> = {};
  if (p.pen === null) {
    a.lineStyle = 0;
    a.lineWeight = mils(0.05);
  } else {
    const c = color(p.pen ?? "#000000");
    a.lineStyle = 2;
    a.lineWeight = mils(p.weight ?? 0.18);
    a.penFore = c;
    a.penBack = c;
    a.penOpacity = 100;
  }
  if (p.fill) {
    const c = color(p.fill);
    a.fillPattern = 1;
    a.fillFore = c;
    a.fillBack = c;
    a.fillOpacity = Math.round((p.opacity ?? 1) * 100);
  } else a.fillPattern = 0;
  return a;
}

/** A solid part's look: its material's colour. */
function solidAttrs(part: SolidPart, color: (hex: string) => number): Partial<Attributes> {
  const m = materialOf(part.material);
  const c = color(m.color);
  return { lineStyle: 2, lineWeight: mils(0.05), penFore: color("#3a3a3a"), penBack: color("#3a3a3a"), penOpacity: 100, fillPattern: 1, fillFore: c, fillBack: c, fillOpacity: Math.round((m.opacity ?? 1) * 100) };
}

/** Something to do to an object's parts as they are drawn, before they go into the object (their textures): the meshes' ids in the order of `parts`. */
export type PartDresser = (s: EditSession, id: string, meshes: readonly string[], parts: readonly SolidPart[]) => void;
const dressers: PartDresser[] = [];
export function registerPartDresser(fn: PartDresser): void {
  dressers.push(fn);
}

/** Draws the building object `id` again from its settings, within the caller's batch. */
export function drawBuilding(s: EditSession, id: string): void {
  const obj = s.doc.object(id);
  const found = buildingOf(s, id);
  if (!obj || !found) throw new Error("That isn't one of Rodeo's building objects.");
  const layer = s.doc.layers().find((l) => l.id === obj.layerId);
  const built = renderBuilding(found.kind, found.values, contextOf(layer?.scale || 1, s.doc.info.units));
  for (const [field, value] of Object.entries(built.data ?? {})) {
    if (field in found.values && found.values[field] !== value) s.setRecordField(id, found.format, field, value);
  }
  const plan = built.plan.filter((p) => p.shape.kind !== "polygon" || p.shape.points.length >= (p.shape.closed ? 3 : 2));
  const parts = built.solids.filter((p) => p.faces.length > 0);
  const hexes = [...new Set(["#000000", "#3a3a3a", ...plan.flatMap((p) => [p.pen ?? undefined, p.fill ?? undefined]), ...parts.map((p) => materialOf(p.material).color)].filter((c): c is string => !!c))];
  const indices = s.addColors(hexes);
  const table = new Map(hexes.map((h, i) => [h, indices[i]]));
  const color = (hex: string): number => table.get(hex) ?? indices[0];
  const ids = plan.length ? s.addObjects(obj.layerId, plan.map((p) => p.shape), obj.classIndex, plan.map((p) => planAttrs(p, color))) : [];
  let meshes: string[] = [];
  if (parts.length && s.canAddMeshes()) {
    // the layer's elevation is added as the faces are made, and again when a plug-in's drawing is shown: they are given below it
    const lift = -(layer?.elevation ?? 0);
    meshes = s.addMeshes(
      obj.layerId,
      parts.map((p) => (lift ? p.faces.map((f) => f.map((v, i) => (i % 3 === 2 ? v + lift : v))) : p.faces)),
      obj.classIndex,
      parts.map((p) => solidAttrs(p, color)),
    );
  }
  // while the parts are still objects of the layer: once inside the plug-in they are other records
  for (const dress of dressers) dress(s, id, meshes, parts);
  s.setPluginDrawing(id, [...ids, ...meshes]);
}

/** The settings a gesture gives a new object of `kind`, over `given`. */
export function gestureValues(kind: BuildingKind, gesture: Gesture, given: Readonly<Record<string, RecordValue>> = {}): Record<string, RecordValue> {
  const out: Record<string, RecordValue> = { ...given };
  if (gesture.kind === "path" && kind.pathField) out[kind.pathField] = JSON.stringify(gesture.points.map((p) => ({ x: round(p.x), y: round(p.y) })));
  if (kind.from) Object.assign(out, kind.from(gesture, valuesOf(kind, out)));
  // what follows from the settings given and the shape drawn (a gable roof's gable edges on this outline)
  if (kind.follow) {
    const follows = kind.follow(valuesOf(kind, out), Object.keys(out));
    for (const [field, value] of Object.entries(follows)) if (kind.fields.some((f) => f.name === field)) out[field] = value;
  }
  return out;
}

const round = (v: number): number => Math.round(v * 1000) / 1000;

/** Places a building object of `kind` on a layer at `at`, turned `angle` degrees, with `given` over its starting settings, within the caller's batch; its id. */
export function placeBuilding(s: EditSession, layerId: string, kind: BuildingKind, at: Pt, angle = 0, given: Readonly<Record<string, RecordValue>> = {}, classIndex?: number): string {
  const problem = valuesProblem(kind, given);
  if (problem) throw new Error(problem);
  const specs = fieldSpecs(kind);
  // a drawing whose objects came before a setting was added takes it
  s.growPluginFields(kind.name, specs);
  const known = new Set(specs.map((f) => f.name));
  const values = Object.fromEntries(Object.entries(given).filter(([name]) => known.has(name)));
  const id = s.addPluginObject(layerId, kind.name, specs, values, at, angle, classIndex);
  drawBuilding(s, id);
  return id;
}

/**
 * Places a building object whose outline is `ring`, corners in the world (a slab on a polygon, a roof
 * over walls): its insertion point is the ring's first corner. Within the caller's batch; its id.
 */
export function placeOnRing(s: EditSession, layerId: string, kind: BuildingKind, ring: readonly Pt[], given: Readonly<Record<string, RecordValue>> = {}, classIndex?: number): string {
  if (!kind.pathField) throw new Error(`${kind.label} isn't drawn from an outline.`);
  if (ring.length < (kind.minPoints ?? 3)) throw new Error(`${kind.label} takes an outline of ${kind.minPoints ?? 3} corners or more.`);
  const at = ring[0];
  const points = ring.map((p) => ({ x: p.x - at.x, y: p.y - at.y }));
  return placeBuilding(s, layerId, kind, at, 0, gestureValues(kind, { kind: "path", points, closed: kind.closed !== false }, given), classIndex);
}

/** Sets settings of the building object `id` and draws it again, within the caller's batch. */
export function editBuilding(s: EditSession, id: string, values: Readonly<Record<string, RecordValue>>): void {
  let found = buildingOf(s, id);
  if (!found) throw new Error("That isn't one of Rodeo's building objects.");
  const kind = found.kind;
  const problem = valuesProblem(kind, values);
  if (problem) throw new Error(problem);
  if (kind.fields.some((f) => !(f.name in found!.values))) {
    s.growPluginFields(kind.name, fieldSpecs(kind));
    found = buildingOf(s, id)!;
  }
  const next: Record<string, RecordValue> = { ...found.values };
  const changed: string[] = [];
  for (const [field, value] of Object.entries(values)) {
    const def = kind.fields.find((f) => f.name === field);
    if (!def || def.type === "info" || next[field] === value) continue;
    next[field] = value;
    changed.push(field);
  }
  if (kind.follow && changed.length) {
    for (const [field, value] of Object.entries(kind.follow(valuesOf(kind, next), changed))) {
      if (field in next && next[field] !== value) {
        next[field] = value;
        if (!changed.includes(field)) changed.push(field);
      }
    }
  }
  const after = valuesOf(kind, next);
  const wrong = kind.problem?.(after) ?? null;
  if (wrong) throw new Error(wrong);
  for (const field of changed) s.setRecordField(id, found.format, field, next[field]);
  drawBuilding(s, id);
}

/** The corners of the building object `id` in its own frame, when its kind keeps a path. */
export function pathOf(s: EditSession, id: string): { points: Pt[]; closed: boolean } | null {
  const found = buildingOf(s, id);
  const field = found?.kind.pathField;
  if (!found || !field) return null;
  const points = valuesOf(found.kind, found.values).json<Pt[]>(field, []);
  return Array.isArray(points) && points.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)) ? { points, closed: found.kind.closed !== false } : null;
}

/** The building objects found in each drawing, for the change of it they were found at. */
const found = new WeakMap<VwxDocument, { readonly at: number; readonly list: readonly { id: string; kind: BuildingKind }[] }>();

/**
 * Every building object in the drawing, by id. Asked several times after every edit (the joins and curved doors kept in step),
 * so found once for each change, by each plug-in's name: reading every object's records took 46 ms of each edit of a
 * Revit project with none.
 */
export function buildingsIn(s: EditSession): readonly { id: string; kind: BuildingKind }[] {
  const doc = s.doc;
  const at = doc.revision();
  const known = found.get(doc);
  if (known?.at === at) return known.list;
  const list: { id: string; kind: BuildingKind }[] = [];
  for (const layer of doc.layers()) {
    for (const o of doc.objects(layer.id)) {
      const name = o.parentId === null ? doc.pluginNameOf(o.id) : null;
      const kind = name === null ? undefined : buildingKind(name);
      if (kind) list.push({ id: o.id, kind });
    }
  }
  found.set(doc, { at, list });
  return list;
}

export type { Values };
