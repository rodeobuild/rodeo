// A STEP file's saved views, as cameras the import makes saved views of. In AP242 a saved view is a MODEL_GEOMETRIC_VIEW
// joining a DRAUGHTING_MODEL (what the view shows: its geometry and PMI) and a CAMERA_MODEL_D3 (where it is seen from); a
// file written before MODEL_GEOMETRIC_VIEW has only the camera among the draughting model's items. The reading follows the
// CAx-IF Recommended Practices for the Representation and Presentation of PMI (AP242), version 4.1 (20 June 2024):
// section 9.4.2 (the saved view and its name) and 9.4.2.6 (the camera). The camera's view_reference_system (an
// AXIS2_PLACEMENT_3D) has its origin at the eye, the projection point being that system's origin; its z axis is the way the
// camera looks, from the camera to the target; the view_plane_distance is the eye's distance to the target; and the
// view_window (a PLANAR_BOX, its placement at its lower left corner, centred on the axis) is the extent the view shows on
// the view plane. A .PARALLEL. view shows that extent; a .CENTRAL. one is a perspective through it.

import type { MeshView } from "@rodeo.build/format";
import { refsOf, stringsOf, type Statement, type StepLayers } from "./stepLayers.ts";
import { OCCURRENCES } from "./stepPmi.ts";
import { subsOf, valuesOf, type Value } from "./stepTessellated.ts";

type V3 = [number, number, number];

const isRef = (v: Value | undefined): v is { readonly ref: number } => typeof v === "object" && v !== null && "ref" in v;
const isEnum = (v: Value | undefined): v is { readonly enum: string } => typeof v === "object" && v !== null && "enum" in v;

/** An entity's simple parts: itself, or the parts of a complex instance. */
function partsOf(e: Statement | undefined): Statement[] {
  return !e ? [] : e.type === "" ? subsOf(e.args) : [e];
}

/**
 * A draughting model's own attributes (name, items, context): the entity itself, or, for a complex instance that is a
 * DRAUGHTING_MODEL among other types (a characterized representation), its REPRESENTATION part. Undefined for anything else.
 */
function draughtingModelOf(e: Statement | undefined): Statement | undefined {
  if (!e) return undefined;
  if (e.type !== "") return e.type.endsWith("DRAUGHTING_MODEL") ? e : undefined;
  const parts = subsOf(e.args);
  return parts.some((p) => p.type.endsWith("DRAUGHTING_MODEL")) ? parts.find((p) => p.type === "REPRESENTATION") : undefined;
}

/** The three numbers of a CARTESIAN_POINT or DIRECTION, or null. */
function tripleOf(e: Statement | undefined): V3 | null {
  if (e?.type !== "CARTESIAN_POINT" && e?.type !== "DIRECTION") return null;
  const list = valuesOf(e.args)[1];
  if (!Array.isArray(list)) return null;
  const n = list.map((x) => (typeof x === "number" ? x : NaN));
  if (n.length === 2) n.push(0);
  return n.length === 3 && n.every(Number.isFinite) ? (n as V3) : null;
}

const unit = (v: V3): V3 => {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n === 0 ? [0, 0, 0] : [v[0] / n, v[1] / n, v[2] / n];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** An AXIS2_PLACEMENT_3D's origin and axes, an omitted axis taken as z (0, 0, 1) and an omitted reference direction as x. */
function frameOf(ents: StepLayers["ents"], id: number): { o: V3; x: V3; y: V3; z: V3 } | null {
  const e = ents.get(id);
  if (e?.type !== "AXIS2_PLACEMENT_3D") return null;
  const [, loc, axis, ref] = valuesOf(e.args);
  const o = isRef(loc) ? tripleOf(ents.get(loc.ref)) : null;
  if (!o) return null;
  const z = unit(isRef(axis) ? (tripleOf(ents.get(axis.ref)) ?? [0, 0, 1]) : [0, 0, 1]);
  let r: V3 = isRef(ref) ? (tripleOf(ents.get(ref.ref)) ?? [1, 0, 0]) : [1, 0, 0];
  // the reference direction made square to the axis (ISO 10303-42's first_proj_axis); one along the axis gives another
  const along = r[0] * z[0] + r[1] * z[1] + r[2] * z[2];
  r = [r[0] - along * z[0], r[1] - along * z[1], r[2] - along * z[2]];
  if (Math.hypot(...r) < 1e-12) r = Math.abs(z[0]) < 0.9 ? cross([0, 1, 0], z) : cross(z, [0, 0, 1]);
  const x = unit(r);
  return { o, x, y: cross(z, x), z };
}

/** The view window's edges on the view plane, from a PLANAR_BOX: its placement's location is its lower left corner. */
function windowOf(ents: StepLayers["ents"], id: number): { left: number; right: number; bottom: number; top: number } | null {
  const e = ents.get(id);
  if (e?.type !== "PLANAR_BOX") return null;
  const [, sx, sy, place] = valuesOf(e.args);
  if (typeof sx !== "number" || typeof sy !== "number" || sx <= 0 || sy <= 0) return null;
  // a 2D or 3D placement: its location is the corner (a rotated window is not what the practice writes, and is read unturned)
  const p = isRef(place) ? ents.get(place.ref) : undefined;
  const at = p && /^AXIS2_PLACEMENT_[23]D$/.test(p.type) ? tripleOf(ents.get(refsOf(p.args)[0] ?? -1)) : null;
  const [x0, y0] = at ?? [-sx / 2, -sy / 2];
  return { left: x0, right: x0 + sx, bottom: y0, top: y0 + sy };
}

/** A CAMERA_MODEL_D3 (or a subtype: with clipping, with hidden line removal) as a view in millimetres, with the camera's own name. */
function cameraOf(ents: StepLayers["ents"], id: number, mm: number): { name: string; view: Omit<MeshView, "name"> } | null {
  const cam = partsOf(ents.get(id)).find((p) => p.type.startsWith("CAMERA_MODEL_D3"));
  if (!cam) return null;
  const [name, system, volume] = valuesOf(cam.args);
  const frame = isRef(system) ? frameOf(ents, system.ref) : null;
  const vol = isRef(volume) ? ents.get(volume.ref) : undefined;
  if (!frame || vol?.type !== "VIEW_VOLUME") return null;
  // VIEW_VOLUME(projection_type, projection_point, view_plane_distance, front_plane_distance, front_plane_clipping,
  // back_plane_distance, back_plane_clipping, view_volume_sides_clipping, view_window)
  const [kind, point, distance, , , , , , win] = valuesOf(vol.args);
  const window = isRef(win) ? windowOf(ents, win.ref) : null;
  if (!isEnum(kind) || typeof distance !== "number" || !(distance > 0) || !window) return null;
  // the eye: the projection point in the view reference system (its origin, by the practice)
  const pp = isRef(point) ? (tripleOf(ents.get(point.ref)) ?? [0, 0, 0]) : [0, 0, 0];
  const world = (u: number, v: number, w: number): V3 => [0, 1, 2].map((i) => frame.o[i]! + u * frame.x[i]! + v * frame.y[i]! + w * frame.z[i]!) as V3;
  const eye = world(pp[0]!, pp[1]!, pp[2]!);
  const location = eye.map((c) => c * mm) as V3;
  const target = world(pp[0]!, pp[1]!, pp[2]! + distance).map((c) => c * mm) as V3;
  const perspective = kind.enum === "CENTRAL";
  // the view reference system's y is the view's up and its x points to the left: z, the way it looks, is x crossed with y, so a
  // picture seen the right way round has its right along −x (every Top, Front, Back, Bottom, Left, Right and Isometric view of
  // NIST's AP242 files is so: Top looks down −z with x along −X and y along +Y). The window's edges are about the axis through
  // the eye, at the view plane (a perspective's at its near distance), its left and right turned with x
  const across = { left: -(window.right - pp[0]!) * mm, right: -(window.left - pp[0]!) * mm, bottom: (window.bottom - pp[1]!) * mm, top: (window.top - pp[1]!) * mm };
  return {
    name: typeof name === "string" ? name.trim() : "",
    view: {
      projection: perspective ? "perspective" : "parallel",
      location,
      direction: frame.z,
      up: frame.y,
      right: [-frame.x[0], -frame.x[1], -frame.x[2]],
      frustum: { ...across, near: distance * mm },
      target,
    },
  };
}

/** A saved view with the draughting model it shows (its entity number and name), when it names one. */
export type StepView = MeshView & { readonly draughtingModel?: number; readonly modelName?: string };

/**
 * The file's saved views, in millimetres, z up, each named as the practice says to read a saved view's name (section 9.4.2):
 * the MODEL_GEOMETRIC_VIEW's name, or when that is empty the camera's; names that repeat take their draughting model's name
 * after them, and then a letter. A camera in a draughting model that no MODEL_GEOMETRIC_VIEW names (an older file) is a view
 * too. `skipped` counts the views that could not be read (a camera without its frame, volume or window). The cameras are taken
 * in the frame the file's own geometry is in (the draughting model's context); a camera of a part placed in an assembly is not
 * moved by the part's placement.
 */
export function savedViewsOf(layers: StepLayers, skipped: Record<string, number> = {}): StepView[] {
  const { ents } = layers;
  const mm = layers.mmPerUnit ?? 1;
  const found: { name: string; model: string; id: number | undefined; view: Omit<MeshView, "name"> }[] = [];
  const taken = new Set<string>();
  const add = (camera: number, model: number | undefined, given: string): void => {
    const key = `${camera}/${model ?? ""}`;
    if (taken.has(key)) return;
    taken.add(key);
    const cam = cameraOf(ents, camera, mm);
    if (!cam) {
      skipped["saved view not read"] = (skipped["saved view not read"] ?? 0) + 1;
      return;
    }
    const dm = model === undefined ? undefined : draughtingModelOf(ents.get(model));
    found.push({ name: given || cam.name, model: dm ? (stringsOf(dm.args)[0] ?? "").trim() : "", id: dm ? model : undefined, view: cam.view });
  };
  // MODEL_GEOMETRIC_VIEW (and DEFAULT_MODEL_GEOMETRIC_VIEW, a complex instance with a shape aspect): name, description, item, representation
  for (const e of ents.values()) {
    const parts = partsOf(e);
    if (!parts.some((p) => p.type.endsWith("MODEL_GEOMETRIC_VIEW"))) continue;
    // the attributes are on the simple instance, or on a complex instance's CHARACTERIZED_ITEM_WITHIN_REPRESENTATION part
    const mgv = e.type !== "" ? e : parts.find((p) => p.type === "CHARACTERIZED_ITEM_WITHIN_REPRESENTATION");
    if (!mgv) continue;
    const [, , item, rep] = valuesOf(mgv.args);
    if (!isRef(item)) continue;
    add(item.ref, isRef(rep) ? rep.ref : undefined, (stringsOf(mgv.args)[0] ?? "").trim());
  }
  // a camera among a draughting model's items that no MODEL_GEOMETRIC_VIEW names
  const named = new Set([...taken].map((k) => Number(k.split("/")[0])));
  for (const [id, e] of ents) {
    const dm = draughtingModelOf(e);
    if (!dm) continue;
    for (const item of refsOf(dm.args)) {
      if (named.has(item) || !partsOf(ents.get(item)).some((p) => p.type.startsWith("CAMERA_MODEL_D3"))) continue;
      add(item, id, "");
    }
  }
  // names: repeats take their draughting model's name, then a letter; an unnamed view its model's name, or "View n"
  const count = new Map<string, number>();
  for (const f of found) count.set(f.name, (count.get(f.name) ?? 0) + 1);
  const used = new Set<string>();
  return found.map((f, i) => {
    let name = f.name === "" ? f.model : (count.get(f.name) ?? 0) > 1 && f.model !== "" && f.model !== f.name ? `${f.name} ${f.model}` : f.name;
    if (name === "") name = `View ${i + 1}`;
    let unique = name;
    for (let n = 0; used.has(unique); n++) unique = `${name}_${String.fromCharCode(65 + (n % 26))}${n >= 26 ? Math.floor(n / 26) : ""}`;
    used.add(unique);
    return { name: unique, ...f.view, ...(f.id !== undefined ? { draughtingModel: f.id, modelName: f.model } : {}) };
  });
}

/** A draughting callout (DRAUGHTING_CALLOUT or one of its subtypes, the dimensions among them) or an annotation plane. */
const HOLDS_ANNOTATIONS = /^(ANNOTATION_PLANE|[A-Z_]*CALLOUT|(ANGULAR|CURVE|DIAMETER|LINEAR|ORDINATE|RADIUS)_DIMENSION|LEADER_DIRECTED_DIMENSION)$/;

/**
 * The draughting models of `models` each annotation occurrence is shown in, by the occurrence's entity number. A saved view's
 * draughting model lists among its items the annotation planes and draughting callouts the view shows (CAx-IF PMI RP 4.1,
 * section 9.4.2), a plane lists its callouts or occurrences, and a callout its occurrences; only those are followed, so the
 * model's other items (its camera, the part's shape through a MAPPED_ITEM) reach nothing.
 */
export function shownInOf(layers: StepLayers, models: Iterable<number>): Map<number, Set<number>> {
  const { ents } = layers;
  const out = new Map<number, Set<number>>();
  for (const m of models) {
    const dm = draughtingModelOf(ents.get(m));
    if (!dm) continue;
    const seen = new Set<number>();
    const visit = (id: number, depth: number): void => {
      if (depth > 4 || seen.has(id)) return;
      seen.add(id);
      const e = ents.get(id);
      if (!e) return;
      if (OCCURRENCES.has(e.type)) {
        let at = out.get(id);
        if (!at) out.set(id, (at = new Set()));
        at.add(m);
        return;
      }
      if (!partsOf(e).some((p) => HOLDS_ANNOTATIONS.test(p.type))) return;
      for (const r of refsOf(e.args)) visit(r, depth + 1);
    };
    for (const item of refsOf(dm.args)) visit(item, 0);
  }
  return out;
}

/** The class of the annotations no saved view shows, in a file whose views show some. */
export const PMI_IN_NO_VIEW = "PMI-Not in a view";

/**
 * Puts each annotation occurrence on a class by the saved views that show it, and gives each view the classes it shows and
 * hides, so that opening a view shows only its own PMI, as the practice has a saved view show its draughting model's
 * annotations and no others. An occurrence shown by the views of one draughting model goes on "PMI-" and that model's name
 * ("PMI-MBD_A"); one shown by several, on their names joined ("PMI-MBD_A+MBD_B", the first two and a count past three);
 * one no view shows, on "PMI-Not in a view". The class "PMI" (the PMI group's own) is shown by every view. When no view's
 * model lists any annotation (the views are cameras only), the classes are not made: the PMI stays on "PMI", and the
 * views leave the classes as they are.
 */
export function pmiClassesOf(views: readonly StepView[], shownIn: ReadonlyMap<number, ReadonlySet<number>>, occurrences: Iterable<number>): { classOf: Map<number, string>; views: MeshView[] } {
  const plain = (v: StepView): MeshView => {
    const { draughtingModel: _model, modelName: _name, ...view } = v;
    return view;
  };
  const viewModels = new Set(views.flatMap((v) => (v.draughtingModel !== undefined ? [v.draughtingModel] : [])));
  const signatureOf = (o: number): number[] => [...(shownIn.get(o) ?? [])].filter((m) => viewModels.has(m)).sort((a, b) => a - b);
  const all = [...new Set(occurrences)];
  if (!all.some((o) => signatureOf(o).length > 0)) return { classOf: new Map(), views: views.map(plain) };
  // a model's name: its own, else the first view's that shows it, else its entity number
  const nameOf = new Map<number, string>();
  for (const v of views) if (v.draughtingModel !== undefined && !nameOf.has(v.draughtingModel)) nameOf.set(v.draughtingModel, v.modelName || v.name || `#${v.draughtingModel}`);
  const classOfSignature = new Map<string, string>();
  const taken = new Set<string>(["PMI", PMI_IN_NO_VIEW]);
  const classOf = new Map<number, string>();
  for (const o of all) {
    const sig = signatureOf(o);
    const key = sig.join(",");
    let cls = classOfSignature.get(key);
    if (cls === undefined) {
      if (sig.length === 0) cls = PMI_IN_NO_VIEW;
      else {
        const names = [...new Set(sig.map((m) => nameOf.get(m) ?? `#${m}`))];
        const base = `PMI-${names.length <= 3 ? names.join("+") : `${names.slice(0, 2).join("+")}+${names.length - 2} more`}`;
        cls = base;
        for (let n = 2; taken.has(cls); n++) cls = `${base} ${n}`;
        taken.add(cls);
      }
      classOfSignature.set(key, cls);
    }
    classOf.set(o, cls);
  }
  const shows = new Map<string, number[]>();
  for (const [key, cls] of classOfSignature) shows.set(cls, key === "" ? [] : key.split(",").map(Number));
  return {
    classOf,
    views: views.map((v) => {
      const view = plain(v);
      if (v.draughtingModel === undefined) return view;
      const classes: Record<string, "visible" | "hidden"> = { PMI: "visible" };
      for (const [cls, models] of shows) classes[cls] = models.includes(v.draughtingModel) ? "visible" : "hidden";
      return { ...view, classes };
    }),
  };
}
