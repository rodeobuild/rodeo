// The studies there are, and a study in a drawing: a plug-in object named after its kind whose
// parameters are the kind's settings and whose drawing is what the kind's builder makes of them
// (write.ts). Placing one, drawing one again and reading its settings back are here; the editor's
// side (menus, Object Info, the gallery) is in driver.ts and gallery.ts. Nothing here touches the
// window, so checks run it under Node on a blank drawing.

import type { EditSession, PluginFieldSpec, Pt, RecordValue } from "@rodeo.build/vwx";
import { withWasm } from "../../app/formatWasm.ts";
import type { Item } from "@rodeo.build/site/draw";
import { allFields, contextOf, parseDate, parseTime, valuesOf, type FieldDef, type ModelSource, type StudyKind } from "@rodeo.build/site/kind";
import { handDrawn } from "@rodeo.build/site/sketch";
import { writeItems } from "@rodeo.build/site/write";

const kinds: StudyKind[] = [];

/** Adds a kind of study; its file calls this when imported (kinds/index.ts imports them all). */
export function registerStudy(kind: StudyKind): void {
  if (!kind.name.startsWith("Rodeo ")) throw new Error(`a study's name starts "Rodeo ": ${kind.name}`);
  if (kinds.some((k) => k.name === kind.name)) throw new Error(`two studies are named ${kind.name}`);
  const names = allFields(kind).map((f) => f.name.toLowerCase());
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) throw new Error(`${kind.name} has two settings named ${twice}`);
  kinds.push(kind);
}

export function studyKinds(): readonly StudyKind[] {
  return kinds;
}

export function studyKind(name: string): StudyKind | undefined {
  return kinds.find((k) => k.name === name);
}

/** Vectorworks' parameter types: a whole number, a checkbox, a number, text, a popup. */
const TYPE_CODE: Readonly<Record<FieldDef["type"], number>> = { integer: 1, bool: 2, number: 3, text: 4, date: 4, time: 4, layers: 4, choice: 8 };

/** A kind's settings as a plug-in format's parameters. */
export function fieldSpecs(kind: StudyKind): PluginFieldSpec[] {
  return allFields(kind).map((f) => ({ name: f.name, type: TYPE_CODE[f.type], value: f.value }));
}

/** Where a study is drawn: its layer's scale, the drawing's north, and the model for those that read it. */
export interface StudyEnv {
  readonly scale: number;
  readonly north: number;
  readonly model?: ModelSource;
}

let astroStarted = false;

/**
 * Starts the sun, moon and tide maths' WebAssembly (@rodeo.build/astro) the first time a study is built: until it is
 * in use, and if it fails, the studies' TypeScript does the work, with the same values.
 */
function startAstro(): void {
  if (astroStarted) return;
  astroStarted = true;
  void withWasm(import("@rodeo.build/astro"), "astro").catch(() => undefined);
}

/** What a study of `kind` with settings `given` draws: its builder's items, by hand when it is set so. */
export function renderStudy(kind: StudyKind, given: Readonly<Record<string, RecordValue>>, env: StudyEnv = { scale: 1, north: 0 }): Item[] {
  startAstro();
  const v = valuesOf(kind, given);
  const items = kind.build(v, contextOf(v, env.scale, env.north, env.model));
  return v.bool("HandDrawn") ? handDrawn(items) : items;
}

/** Why `values` can't be a kind's settings (a date that isn't one), or null. */
export function valuesProblem(kind: StudyKind, values: Readonly<Record<string, RecordValue>>): string | null {
  for (const f of allFields(kind)) {
    const v = values[f.name];
    if (v === undefined) continue;
    if (f.type === "date" && !parseDate(String(v))) return `${f.label} takes a date such as 2026-06-21.`;
    if (f.type === "time" && parseTime(String(v)) === null) return `${f.label} takes a time such as 13:30.`;
    if ((f.type === "number" || f.type === "integer") && (typeof v !== "number" || !Number.isFinite(v))) return `${f.label} takes a number.`;
  }
  return null;
}

/** The kind and settings of the study `id`, or null when it isn't one. */
export function studyOf(s: EditSession, id: string): { kind: StudyKind; values: Record<string, RecordValue>; format: number } | null {
  for (const rec of s.doc.records(id)) {
    const kind = rec.parametric ? studyKind(rec.name) : undefined;
    if (kind) return { kind, values: Object.fromEntries(rec.fields.map((f) => [f.name, f.value])), format: rec.format };
  }
  return null;
}

/** The 3D model about the study `id`, in mm on its paper: every object's faces but the studies' own. */
function modelAbout(s: EditSession, id: string, scale: number): ModelSource {
  return {
    solids() {
      const obj = s.doc.object(id);
      const at = obj?.insertion ?? { x: 0, y: 0 };
      const own = new Set<string>();
      const out = new Map<string, number[]>();
      for (const m of s.doc.model3d()) {
        if (own.has(m.objectId)) continue;
        if (!out.has(m.objectId) && s.doc.records(m.objectId).some((r) => r.parametric && studyKind(r.name))) {
          own.add(m.objectId);
          continue;
        }
        const list = out.get(m.objectId) ?? [];
        const t = m.triangles;
        for (let i = 0; i < t.length; i += 3) list.push((t[i] - at.x) / scale, (t[i + 1] - at.y) / scale, t[i + 2] / scale);
        out.set(m.objectId, list);
      }
      return [...out].map(([objectId, triangles]) => ({ id: objectId, triangles }));
    },
  };
}

/** Where the study `id` is drawn: its layer's scale, `north`, and the model about it when its kind reads it. */
export function envOf(s: EditSession, id: string, north = 0): StudyEnv {
  const obj = s.doc.object(id);
  const found = studyOf(s, id);
  const scale = (obj && s.doc.layers().find((l) => l.id === obj.layerId)?.scale) || 1;
  return { scale, north, model: found?.kind.readsModel ? modelAbout(s, id, scale) : undefined };
}

/** Draws the study `id` again from its settings, within the caller's batch. `north` is the drawing's. */
export function drawStudy(s: EditSession, id: string, north = 0): void {
  const obj = s.doc.object(id);
  const found = studyOf(s, id);
  if (!obj || !found) throw new Error("That isn't a study.");
  const env = envOf(s, id, north);
  const scale = env.scale;
  const items = renderStudy(found.kind, found.values, env);
  // drawn in its own frame on its layer, then moved into it
  const ids = writeItems(s, obj.layerId, items, scale, obj.classIndex);
  s.setPluginDrawing(id, ids);
}

/** Places a study of `kind` on a layer at `at` with `given` over its starting settings, within the caller's batch; its id. */
export function placeStudy(s: EditSession, layerId: string, at: Pt, kind: StudyKind, given: Readonly<Record<string, RecordValue>> = {}, north = 0, classIndex?: number): string {
  const problem = valuesProblem(kind, given);
  if (problem) throw new Error(problem);
  const specs = fieldSpecs(kind);
  // a drawing whose studies came before a setting was added takes it
  s.growPluginFields(kind.name, specs);
  const known = new Set(specs.map((f) => f.name));
  const values = Object.fromEntries(Object.entries(given).filter(([name]) => known.has(name)));
  const id = s.addPluginObject(layerId, kind.name, specs, values, at, 0, classIndex);
  drawStudy(s, id, north);
  return id;
}

/** Sets settings of the study `id` and draws it again, within the caller's batch. */
export function editStudy(s: EditSession, id: string, values: Readonly<Record<string, RecordValue>>, north = 0): void {
  let found = studyOf(s, id);
  if (!found) throw new Error("That isn't a study.");
  const problem = valuesProblem(found.kind, values);
  if (problem) throw new Error(problem);
  if (Object.keys(values).some((f) => !(f in found!.values))) {
    s.growPluginFields(found.kind.name, fieldSpecs(found.kind));
    found = studyOf(s, id)!;
  }
  for (const [field, value] of Object.entries(values)) if (field in found.values) s.setRecordField(id, found.format, field, value);
  drawStudy(s, id, north);
}

/** Every study in the drawing, by id. */
export function studiesIn(s: EditSession): { id: string; kind: StudyKind }[] {
  const out: { id: string; kind: StudyKind }[] = [];
  for (const layer of s.doc.layers()) {
    for (const o of s.doc.objects(layer.id)) {
      const found = o.parentId === null ? studyOf(s, o.id) : null;
      if (found) out.push({ id: o.id, kind: found.kind });
    }
  }
  return out;
}
