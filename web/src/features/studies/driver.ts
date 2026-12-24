// The studies in the editor: each kind is a plug-in Rodeo draws itself (app/ext.ts's PluginDriver),
// so Object Info lists its settings under their names and a change draws it again, a double-click
// opens its window (gallery.ts), and Reset All Plug-ins redraws it. Placing one by a click on the
// drawing, the settings a new one starts with (the place last used, today's date) and drawing those
// that read the model again are here too.

import { attempt, setSelection } from "../../app/commands.ts";
import { appContext, registerPluginDrivers, type PluginDriver, type PluginWidget, type PluginWidgetStates } from "../../app/ext.ts";
import { placeAtNextClick } from "../../app/placeAt.ts";
import { store } from "../../app/state.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import type { Part } from "../../app/tools/detailing.ts";
import type { NewShape, Pt, RecordValue } from "@rodeo.build/vwx";
import { bounds } from "@rodeo.build/site/draw";
import { drawStudy, editStudy, placeStudy, renderStudy, studiesIn, studyKinds, studyOf } from "./engine.ts";
import { allFields, isoDate, valuesOf, type FieldDef, type StudyKind } from "@rodeo.build/site/kind";
import { shapesOf } from "@rodeo.build/site/write";

const PLACE_KEY = "openvwx.studies.place";
/** where the Sun Study bar keeps its place: a new study starts there until a study has set one */
const SUN_STUDY_KEY = "openvwx.sunStudy.location";
const PLACE_FIELDS = ["Place", "Latitude", "Longitude", "UtcOffset"] as const;

/** The drawing's north, degrees counter-clockwise from up, as the 3D view's sun uses it. */
export function drawingNorth(): number {
  return store.viz3d.north || 0;
}

/** Hours this computer's clock is ahead of UTC today. */
function clockOffset(): number {
  return -new Date().getTimezoneOffset() / 60;
}

/**
 * The place last used: the one the Sun Study bar keeps (SUN_STUDY_KEY, which the studies write too, so
 * the two agree), else the one kept here, else the kind's own starting place. The time zone kept here
 * goes with the place kept here: another place's is this computer's until it is set.
 */
function savedPlace(): Record<string, RecordValue> {
  try {
    const own = JSON.parse(localStorage.getItem(PLACE_KEY) ?? "null") as Record<string, unknown> | null;
    const zone = typeof own?.UtcOffset === "number" ? own.UtcOffset : clockOffset();
    const sun = JSON.parse(localStorage.getItem(SUN_STUDY_KEY) ?? "null") as { latitude?: unknown; longitude?: unknown; name?: unknown } | null;
    if (sun && typeof sun.latitude === "number" && typeof sun.longitude === "number") {
      const same = own?.Latitude === sun.latitude && own.Longitude === sun.longitude;
      return { Place: typeof sun.name === "string" ? sun.name.split(",")[0] : "", Latitude: sun.latitude, Longitude: sun.longitude, UtcOffset: same ? zone : clockOffset() };
    }
    if (own && typeof own.Latitude === "number" && typeof own.Longitude === "number") {
      return { Place: typeof own.Place === "string" ? own.Place : "", Latitude: own.Latitude, Longitude: own.Longitude, UtcOffset: zone };
    }
  } catch {
    // nothing kept, or storage is off: the kind's own starting place
  }
  return {};
}

/** Keeps the place of `values` as where the next new study starts. */
export function rememberPlace(values: Readonly<Record<string, RecordValue>>): void {
  if (typeof values.Latitude !== "number" || typeof values.Longitude !== "number") return;
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify(Object.fromEntries(PLACE_FIELDS.map((f) => [f, values[f]]))));
    const name = typeof values.Place === "string" ? values.Place : "";
    localStorage.setItem(SUN_STUDY_KEY, JSON.stringify({ latitude: values.Latitude, longitude: values.Longitude, name }));
  } catch {
    // storage is off: the next study starts at the kind's own place
  }
}

/** The settings a new study of `kind` starts with: the place last used and, for the dates that ask for it, today. */
export function startValues(kind: StudyKind): Record<string, RecordValue> {
  const fields = allFields(kind);
  const out: Record<string, RecordValue> = {};
  const place = savedPlace();
  for (const f of fields) {
    if (f.name in place && typeof place[f.name] === typeof f.value) out[f.name] = place[f.name];
    if (f.type === "date" && f.today) {
      const now = new Date();
      out[f.name] = isoDate({ year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() });
    }
  }
  return out;
}

/** A shape moved by (dx, dy). */
function moved(shape: NewShape, dx: number, dy: number): NewShape | null {
  const m = (p: Pt): Pt => ({ x: p.x + dx, y: p.y + dy });
  switch (shape.kind) {
    case "line":
      return { ...shape, a: m(shape.a), b: m(shape.b) };
    case "polygon":
    case "polyline":
      return { ...shape, points: shape.points.map(m) };
    case "arc":
      return { ...shape, center: m(shape.center) };
    default:
      return null;
  }
}

/** The layer a new study goes on and its scale, or null (the user is told) when none can take it. */
function target(): { layerId: string; scale: number } | null {
  const s = store.session;
  const layerId = store.activeLayerId;
  const layer = s && layerId ? s.doc.layers().find((l) => l.id === layerId) : undefined;
  if (!layer) {
    toast("Make a layer active first.", "info");
    return null;
  }
  return { layerId: layer.id, scale: layer.scale || 1 };
}

/** Steps the plan view back about its middle until a figure `w` by `h` (world mm) takes no more than half of it. */
function roomFor(w: number, h: number): void {
  const d = appContext()?.frontDrawing();
  if (!d) return;
  const v = d.visibleRect();
  const k = Math.max((w * 2) / Math.max(1e-9, v.x1 - v.x0), (h * 2) / Math.max(1e-9, v.y1 - v.y0));
  if (k <= 1) return;
  const [cx, cy, hw, hh] = [(v.x0 + v.x1) / 2, (v.y0 + v.y1) / 2, ((v.x1 - v.x0) * k) / 2, ((v.y1 - v.y0) * k) / 2];
  d.zoomTo({ x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh });
}

/** Brings `box` (world mm) into the plan view when part of it is out of sight. */
function showWhole(box: { x0: number; y0: number; x1: number; y1: number }): void {
  const d = appContext()?.frontDrawing();
  if (!d) return;
  const v = d.visibleRect();
  if (box.x0 >= v.x0 && box.y0 >= v.y0 && box.x1 <= v.x1 && box.y1 <= v.y1) return;
  const m = Math.max(box.x1 - box.x0, box.y1 - box.y0) * 0.12;
  d.zoomTo({ x0: box.x0 - m, y0: box.y0 - m, x1: box.x1 + m, y1: box.y1 + m });
}

/**
 * Asks for a click on the drawing and places a study of `kind` there with `values`, selected. What
 * the click would place follows the pointer. `done` runs once it is placed.
 */
export function placeWithClick(kind: StudyKind, values: Readonly<Record<string, RecordValue>>, done?: (id: string) => void): void {
  const to = target();
  if (!to) return;
  const finish = (id: string): void => {
    rememberPlace(valuesOf(kind, values).all());
    setSelection([id]);
    appContext()?.requestDraw();
    done?.(id);
  };
  if (kind.readsModel) {
    // it lies where the model is, wherever it is put: no click to ask for
    const made = attempt(kind.label, (s) => s.batch(() => placeStudy(s, to.layerId, { x: 0, y: 0 }, kind, values, drawingNorth(), store.activeClassIndex ?? undefined)));
    if (!made) return;
    finish(made.value);
    // the box round what it drew: its parts' boxes, in the world
    let box: { x0: number; y0: number; x1: number; y1: number } | null = null;
    for (const o of store.session?.doc.objects(to.layerId) ?? []) {
      const b = o.parentId === made.value ? o.shape?.bbox : null;
      if (b) box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : { ...b };
    }
    if (box) showWhole(box);
    return;
  }
  let ghost: NewShape[] = [];
  try {
    const items = renderStudy(kind, values, { scale: to.scale, north: drawingNorth() });
    const b = bounds(items);
    // a figure larger than the view shows of the drawing: the view steps back so it can be seen while it is placed
    if (b) roomFor((b.x1 - b.x0) * to.scale, (b.y1 - b.y0) * to.scale);
    // the figure's lines (not its texts, and no more than a screen draws at ease), and its box
    ghost = shapesOf(items, to.scale)
      .shapes.filter((p) => p.shape.kind !== "text")
      .slice(0, 220)
      .map((p) => p.shape);
    if (b) ghost.push({ kind: "polygon", closed: true, points: [{ x: b.x0 * to.scale, y: b.y0 * to.scale }, { x: b.x1 * to.scale, y: b.y0 * to.scale }, { x: b.x1 * to.scale, y: b.y1 * to.scale }, { x: b.x0 * to.scale, y: b.y1 * to.scale }] });
  } catch (err) {
    toast(`${kind.label}: ${errorMessage(err)}`);
    return;
  }
  placeAtNextClick({
    what: kind.label,
    preview: (at): Part[] => ghost.flatMap((shape) => moved(shape, at.x, at.y) ?? []),
    place: (at) => {
      const made = attempt(kind.label, (s) => s.batch(() => placeStudy(s, to.layerId, at, kind, values, drawingNorth(), store.activeClassIndex ?? undefined)));
      if (made) finish(made.value);
    },
  });
}

/** Ready-made sets: several studies of one place placed side by side with one click, to start a board from. */
export const STUDY_SETS: readonly { readonly label: string; readonly kinds: readonly string[] }[] = [
  { label: "Site Analysis", kinds: ["Rodeo Sun Path", "Rodeo Sun Chart", "Rodeo Daylight", "Rodeo Wind Rose", "Rodeo Climate Chart"] },
  { label: "Moon and Tide", kinds: ["Rodeo Moon Phases", "Rodeo Moon Cycle", "Rodeo Tide Chart", "Rodeo Tide Forces", "Rodeo Tide Levels"] },
  { label: "Ground", kinds: ["Rodeo Soil Profile", "Rodeo Ground Section", "Rodeo Ground Block", "Rodeo Soil Texture"] },
];

/**
 * Asks for a click and places a set's studies in a row from there, tops level, a gap between them,
 * each with its starting settings and `shared` over them (a look, a palette): one undo step.
 */
export function placeSetWithClick(label: string, names: readonly string[], shared: Readonly<Record<string, RecordValue>> = {}): void {
  const to = target();
  if (!to) return;
  const kinds = names.map((n) => studyKinds().find((k) => k.name === n)).filter((k): k is StudyKind => !!k && !k.readsModel);
  if (!kinds.length) return;
  const GAP_MM = 18;
  // each study's box on paper, then where its origin goes so the boxes sit side by side with their tops level
  const plan: { kind: StudyKind; values: Record<string, RecordValue>; dx: number; dy: number; w: number; h: number }[] = [];
  let x = 0;
  for (const kind of kinds) {
    const values = { ...startValues(kind), ...shared };
    try {
      const b = bounds(renderStudy(kind, values, { scale: to.scale, north: drawingNorth() }));
      if (!b) continue;
      plan.push({ kind, values, dx: x - b.x0, dy: -b.y1, w: b.x1 - b.x0, h: b.y1 - b.y0 });
      x += b.x1 - b.x0 + GAP_MM;
    } catch (err) {
      console.warn(err);
    }
  }
  if (!plan.length) return;
  const k = to.scale;
  roomFor((x - GAP_MM) * k, Math.max(...plan.map((p) => p.h)) * k);
  const boxes = (at: Pt): Part[] => {
    let left = 0;
    return plan.map((p): Part => {
      const x0 = at.x + left * k;
      left += p.w + GAP_MM;
      return { kind: "polygon", closed: true, points: [{ x: x0, y: at.y }, { x: x0 + p.w * k, y: at.y }, { x: x0 + p.w * k, y: at.y - p.h * k }, { x: x0, y: at.y - p.h * k }] };
    });
  };
  placeAtNextClick({
    what: `${label} studies`,
    preview: boxes,
    place: (at) => {
      const made = attempt(label, (s) => s.batch(() => plan.map((p) => placeStudy(s, to.layerId, { x: at.x + p.dx * k, y: at.y + p.dy * k }, p.kind, p.values, drawingNorth(), store.activeClassIndex ?? undefined))));
      if (!made) return;
      setSelection(made.value);
      appContext()?.requestDraw();
    },
  });
}

/** Sets settings of the study `id` and draws it again, as one undo step; false if it failed (the user has been told). */
export function applyStudy(id: string, values: Readonly<Record<string, RecordValue>>): boolean {
  const ok = attempt("Edit Study", (s) => s.batch(() => editStudy(s, id, values, drawingNorth()))) !== null;
  if (ok && PLACE_FIELDS.some((f) => f in values)) {
    const s = store.session;
    const found = s ? studyOf(s, id) : null;
    if (found) rememberPlace(found.values);
  }
  return ok;
}

/** Draws again the studies that read the model (shadows), or every study with `all`: one undo step. The number drawn. */
export function updateStudies(all = false): number {
  const s = store.session;
  if (!s) return 0;
  const list = studiesIn(s).filter((x) => all || x.kind.readsModel);
  if (!list.length) return 0;
  const done = attempt("Update Studies", (session) => session.batch(() => list.forEach((x) => drawStudy(session, x.id, drawingNorth()))));
  return done ? list.length : 0;
}

/** The study window, opened on an object: set by gallery.ts, which reads this file. */
export const studyWindow = { open: (_id: string): void => {} };

const OPEN_BUTTON = 9000;

function widgets(kind: StudyKind): PluginWidget[] {
  const out: PluginWidget[] = [{ id: OPEN_BUTTON, kind: "button", label: "Edit Study…", level: 0 }];
  let group: string | undefined;
  allFields(kind).forEach((f, i) => {
    if (f.group !== group) {
      group = f.group;
      if (group) out.push({ id: 5000 + i, kind: "divider", label: group, level: 0 });
    }
    out.push({ id: i + 1, kind: "param", field: f.name, label: "", level: 0 });
  });
  return out;
}

function driverOf(kind: StudyKind): PluginDriver {
  const fields = allFields(kind);
  const byName = new Map<string, FieldDef>(fields.map((f) => [f.name, f]));
  const layout = widgets(kind);
  return {
    name: kind.name,
    shape: "point",
    builtIn: true,
    label: (field) => byName.get(field)?.label,
    readOnly: () => false,
    choices: (field) => byName.get(field)?.choices,
    place(layerId, at) {
      attempt(kind.label, (s) => s.batch(() => placeStudy(s, layerId, at, kind, startValues(kind), drawingNorth(), store.activeClassIndex ?? undefined)));
    },
    edit(id, values) {
      applyStudy(id, values);
    },
    async reset(id) {
      const s = store.session;
      if (!s) return "No drawing is open.";
      try {
        s.batch(() => drawStudy(s, id, drawingNorth()));
        return null;
      } catch (err) {
        return errorMessage(err);
      }
    },
    layout: () => layout,
    widgetStates(id, apply) {
      const s = store.session;
      const found = s ? studyOf(s, id) : null;
      if (!found) return;
      const v = valuesOf(kind, found.values);
      const states = new Map<number, { enabled: boolean; visible: boolean }>();
      fields.forEach((f, i) => {
        if (f.when && !f.when(v)) states.set(i + 1, { enabled: false, visible: false });
      });
      apply(states as PluginWidgetStates);
    },
    press(id, widget) {
      if (widget === OPEN_BUTTON) studyWindow.open(id);
    },
    open: (id) => studyWindow.open(id),
  };
}

let drivers: PluginDriver[] | null = null;
registerPluginDrivers(() => (drivers ??= studyKinds().map(driverOf)));
