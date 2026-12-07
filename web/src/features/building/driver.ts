// The building objects in the editor: each kind is a plug-in Rodeo draws itself (app/ext.ts's
// PluginDriver), so Object Info lists its settings under their names and a change draws it again,
// the Reshape tool moves the corners of those drawn from an outline, Clip Surface cuts holes in
// those that take them, and Reset All Plug-ins redraws it.

import polygonClipping, { type Pair, type Polygon } from "polygon-clipping";
import { attempt, setSelection } from "../../app/commands.ts";
import { registerPluginDrivers, type PluginDriver, type PluginWidget, type PluginWidgetStates } from "../../app/ext.ts";
import { store } from "../../app/state.ts";
import { registerClipTarget } from "../../app/surfaces.ts";
import { errorMessage } from "../../app/toast.ts";
import type { EditSession, ObjectInfo, Pt, RecordValue } from "../../core/index.ts";
import { buildingKinds, buildingOf, drawBuilding, editBuilding, gestureValues, pathOf, placeBuilding } from "./engine.ts";
import { choicesOf, valuesOf, type BuildingKind, type FieldDef, type Gesture } from "./kind.ts";
import { cleanRing } from "./kit.ts";

/** The settings the tool, the gallery and Create Similar keep for the next new object of each kind. */
const next = new Map<string, Record<string, RecordValue>>();

export function toolValues(kind: BuildingKind): Record<string, RecordValue> {
  return next.get(kind.name) ?? {};
}

export function setToolValues(kind: BuildingKind, values: Readonly<Record<string, RecordValue>>): void {
  // what an object is, not where it is or what was worked out of it
  const keep = kind.fields.filter((f) => f.type !== "info" && f.type !== "hidden" && f.name !== "Mark").map((f) => f.name);
  next.set(kind.name, Object.fromEntries(keep.filter((name) => values[name] !== undefined).map((name) => [name, values[name]])));
}

/** Where an object's own frame lies in the world. */
export function frameOf(o: ObjectInfo): { toWorld(q: Pt): Pt; toLocal(q: Pt): Pt } {
  const at = o.insertion ?? { x: 0, y: 0 };
  const turn = ((o.turned ?? 0) * Math.PI) / 180;
  const [c, n] = [Math.cos(turn), Math.sin(turn)];
  return {
    toWorld: (q) => ({ x: at.x + q.x * c - q.y * n, y: at.y + q.x * n + q.y * c }),
    toLocal: (q) => ({ x: (q.x - at.x) * c + (q.y - at.y) * n, y: -(q.x - at.x) * n + (q.y - at.y) * c }),
  };
}

/** Places a new object of `kind` as one undo step, selected; its id, or null (the user has been told). */
export function placeNew(kind: BuildingKind, layerId: string, at: Pt, angle: number, gesture: Gesture, values: Readonly<Record<string, RecordValue>> = toolValues(kind)): string | null {
  const made = attempt(`Add ${kind.label}`, (s) => s.batch(() => placeBuilding(s, layerId, kind, at, angle, gestureValues(kind, gesture, values), store.activeClassIndex ?? undefined)));
  if (!made) return null;
  setSelection([made.value]);
  return made.value;
}

/** Sets settings of the object `id` and draws it again, as one undo step; false if it failed (the user has been told). */
export function applyBuilding(id: string, values: Readonly<Record<string, RecordValue>>): boolean {
  const label = store.session ? buildingOf(store.session, id)?.kind.label : undefined;
  return attempt(`Edit ${label ?? "Object"}`, (s) => s.batch(() => editBuilding(s, id, values))) !== null;
}

/** The dialogs a kind's buttons open, set by the modules that have them (index.ts), so this file loads without them. */
export const buildingWindows = {
  /** the build-up editor on object `id`'s `field` */
  layers: (_id: string, _field: string): void => {},
  /** every setting of object `id` in one dialog */
  settings: (_id: string): void => {},
};

const SETTINGS_BUTTON = 9000;
const LAYERS_BUTTON = 9001;
const REDRAW_BUTTON = 9002;

/** The field that keeps a kind's build-up, when it has one. */
export const layersField = (kind: BuildingKind): FieldDef | undefined => kind.fields.find((f) => f.name === "Layers" && f.type === "text");

function widgets(kind: BuildingKind): PluginWidget[] {
  const out: PluginWidget[] = [{ id: SETTINGS_BUTTON, kind: "button", label: `${kind.label} Settings…`, level: 0 }];
  let group: string | undefined;
  kind.fields.forEach((f, i) => {
    if (f.type === "hidden") return;
    if (f.group !== group) {
      group = f.group;
      if (group) out.push({ id: 5000 + i, kind: "divider", label: group, level: 0 });
    }
    out.push({ id: i + 1, kind: "param", field: f.name, label: "", level: 0 });
    if (f === layersField(kind)) out.push({ id: LAYERS_BUTTON, kind: "button", label: "Edit Layers…", level: 0 });
  });
  return out;
}

function driverOf(kind: BuildingKind): PluginDriver {
  const byName = new Map<string, FieldDef>(kind.fields.map((f) => [f.name, f]));
  const layout = widgets(kind);
  return {
    name: kind.name,
    shape: kind.place,
    builtIn: true,
    label: (field) => byName.get(field)?.label,
    readOnly: (field) => byName.get(field)?.type === "info",
    choices: (field) => {
      const f = byName.get(field);
      return f ? choicesOf(f) : undefined;
    },
    place(layerId, at, angle, size) {
      const gesture: Gesture = kind.place === "linear" && size ? { kind: "linear", length: size.width } : kind.place === "rect" && size ? { kind: "rect", width: size.width, height: size.height } : { kind: "point" };
      placeNew(kind, layerId, at, angle, gesture);
    },
    placePath(layerId, points, closed) {
      const at = points[0];
      placeNew(kind, layerId, at, 0, { kind: "path", points: points.map((p) => ({ x: p.x - at.x, y: p.y - at.y })), closed });
    },
    edit(id, values) {
      applyBuilding(id, values);
    },
    async reset(id) {
      const s = store.session;
      if (!s) return "No drawing is open.";
      try {
        s.batch(() => drawBuilding(s, id));
        return null;
      } catch (err) {
        return errorMessage(err);
      }
    },
    layout: () => layout,
    widgetStates(id, apply) {
      const s = store.session;
      const found = s ? buildingOf(s, id) : null;
      if (!found) return;
      const v = valuesOf(kind, found.values);
      const states = new Map<number, { enabled: boolean; visible: boolean }>();
      kind.fields.forEach((f, i) => {
        if (f.when && !f.when(v)) states.set(i + 1, { enabled: false, visible: false });
      });
      apply(states as PluginWidgetStates);
    },
    press(id, widget) {
      if (widget === SETTINGS_BUTTON) buildingWindows.settings(id);
      else if (widget === LAYERS_BUTTON) buildingWindows.layers(id, "Layers");
      else if (widget === REDRAW_BUTTON) attempt(`Redraw ${kind.label}`, (s) => s.batch(() => drawBuilding(s, id)));
    },
    open: (id) => buildingWindows.settings(id),
    path(id) {
      const s = store.session;
      const o = s?.doc.object(id);
      const path = s ? pathOf(s, id) : null;
      return o && path ? { points: path.points.map(frameOf(o).toWorld), closed: path.closed } : null;
    },
    setPath(s, id, corners) {
      const o = s.doc.object(id);
      if (!o || !kind.pathField) return;
      setCorners(s, id, kind, corners.map(frameOf(o).toLocal));
    },
  };
}

/** Writes new corners (in the object's own frame) to the object `id` and draws it again, within the caller's batch. */
export function setCorners(s: EditSession, id: string, kind: BuildingKind, local: readonly Pt[]): void {
  if (!kind.pathField) return;
  const clean = kind.closed === false ? local.filter((p, i) => i === 0 || Math.hypot(p.x - local[i - 1].x, p.y - local[i - 1].y) > 1) : cleanRing(local, 1);
  const least = kind.minPoints ?? (kind.closed === false ? 2 : 3);
  if (clean.length < least) throw new Error(`${kind.label} takes ${least} corners or more.`);
  editBuilding(s, id, { [kind.pathField]: JSON.stringify(clean.map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }))) });
}

let drivers: PluginDriver[] | null = null;
registerPluginDrivers(() => (drivers ??= buildingKinds().map(driverOf)));

// Clip Surface on a kind that keeps holes (a hidden "Holes" field beside its outline): the top-most
// closed shape cuts a hole in it, or takes a piece off its edge
registerClipTarget({
  is: (doc, id) => {
    const s = store.session;
    const found = s && s.doc === doc ? buildingOf(s, id) : null;
    return !!found && !!found.kind.pathField && found.kind.closed !== false && found.kind.fields.some((f) => f.name === "Holes" && f.type === "hidden");
  },
  cut(s, id, cutter) {
    const found = buildingOf(s, id);
    const o = s.doc.object(id);
    const path = pathOf(s, id);
    if (!found || !o || !path || !found.kind.pathField) return false;
    const v = valuesOf(found.kind, found.values);
    const pair = (ring: readonly Pt[]): Pair[] => ring.map((p): Pair => [p.x, p.y]);
    const holes = v.json<Pt[][]>("Holes", []);
    const face: Polygon = [pair(path.points), ...holes.map(pair)];
    const knife: Polygon = [pair(cutter.map(frameOf(o).toLocal))];
    if (polygonClipping.intersection(face, knife).length === 0) return false;
    const left = polygonClipping.difference(face, knife);
    if (left.length === 0) throw new Error(`That would leave nothing of the ${found.kind.label.toLowerCase()}.`);
    if (left.length > 1) throw new Error(`That would cut the ${found.kind.label.toLowerCase()} in two.`);
    const [outer, ...inner] = left[0].map((r) => cleanRing(r.map(([x, y]): Pt => ({ x, y }))));
    editBuilding(s, id, { [found.kind.pathField]: JSON.stringify(outer), Holes: JSON.stringify(inner.filter((h) => h.length >= 3)) });
    return true;
  },
});
