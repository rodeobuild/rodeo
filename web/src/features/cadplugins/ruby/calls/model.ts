// The host calls behind the Model family (api/20_model.rb to api/24_sketchup_module.rb): the drawing's
// units, extents and document name, the selection, the classes (SketchUp's layers), undo and the status
// bar. Each reads or changes the drawing through GuestDoc only.

import type { Ent, V3 } from "../../guestDoc.ts";
import { needDoc, registerRubyCall, type RubySide } from "../bridge.ts";

declare module "../bridge.ts" {
  interface RubySide {
    /** the document's file name and path ("" when it is not saved) and whether it has changes not yet saved */
    documentInfo?(): { name: string; path: string; modified: boolean };
    /** the status bar: kind "prompt", "vcb_label" or "vcb_value"; the page shows it, a check may not */
    status?(kind: string, text: string): void;
  }
}

/** SketchUp's unit names for the drawing's units (Document Settings > Units), as Rodeo.length_format reads them. */
const UNIT_CODE: Readonly<Record<string, string>> = {
  Millimeters: "mm",
  Centimeters: "cm",
  Meters: "m",
  Kilometers: "km",
  Inches: "in",
  Feet: "ft",
  "Feet & Inches": "ft",
};

registerRubyCall("units", (_a, side) => {
  const doc = needDoc(side);
  const { name, mm } = doc.units();
  return { name, mm, unit: UNIT_CODE[name] ?? "in", architectural: name === "Feet & Inches" };
});

registerRubyCall("document", (_a, side: RubySide) => side.documentInfo?.() ?? { name: "", path: "", modified: false });

/** Every point a drawing object reaches, in millimetres: its corners, ends and centre, and its plan extent. */
function reach(e: Ent): V3[] {
  const pts: V3[] = [...(e.points ?? [])];
  if (e.a) pts.push(e.a);
  if (e.b) pts.push(e.b);
  if (e.at) pts.push(e.at);
  if (e.center) pts.push(e.center);
  const z = pts[0]?.[2] ?? 0;
  if (e.bounds) {
    const [x0, y0, x1, y1] = e.bounds;
    pts.push([x0, y0, z], [x1, y1, z]);
  }
  return pts;
}

/** The extent of everything in the drawing, groups included, as [x0, y0, z0, x1, y1, z1] in mm; null when empty. */
registerRubyCall("bounds", (_a, side) => {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const e of needDoc(side).all("*", true)) {
    for (const p of reach(e)) {
      for (let i = 0; i < 3; i++) {
        const v = Number(p[i] ?? 0);
        if (v < lo[i]!) lo[i] = v;
        if (v > hi[i]!) hi[i] = v;
      }
    }
  }
  return lo[0] === Infinity ? null : [...lo, ...hi];
});

/** The number of closed 3D polygons (SketchUp's faces) in the drawing, groups included. */
registerRubyCall("faces_count", (_a, side) => needDoc(side).all("*", true).filter((e) => e.kind === "poly3d" && e.closed === true).length);

/** The objects on the active design layer, top level: their ids and kinds, for Sketchup::Entities and invert. */
registerRubyCall("selection", (_a, side) => {
  const doc = needDoc(side);
  const out: { id: string; kind: string; typeName: string; closed: boolean; layer: string }[] = [];
  for (const id of doc.selection()) {
    const e = doc.get(id);
    if (e) out.push({ id: e.id, kind: e.kind, typeName: e.typeName, closed: e.closed === true, layer: e.layer });
  }
  return out;
});

registerRubyCall("selection_set", (a, side) => {
  needDoc(side).select(((a[0] ?? []) as unknown[]).map(String));
  return null;
});

/** Ids of the top-level objects on the active design layer, back to front. */
registerRubyCall("active_ids", (_a, side) => needDoc(side).all().map((e) => e.id));

// ---- classes (SketchUp's layers) -------------------------------------------------------------------

/** The class of this name; SketchUp's default layer "Layer0" and "Untagged" are Rodeo's class "None". */
function classNamed(name: string): string {
  return name === "Layer0" || name === "Untagged" ? "None" : name;
}

function nameOfIndex(side: RubySide, index: number): string {
  const found = needDoc(side).layers().find((l) => l.index === index);
  if (!found) throw new Error("that layer has been removed from the drawing");
  return found.name;
}

/** The classes in SketchUp's order: the default class (Rodeo's "None", SketchUp's Layer0) first, then by index. */
registerRubyCall("layers", (_a, side) =>
  needDoc(side)
    .layers()
    .map((l) => ({ index: l.index, name: l.name, visible: l.visible, grayed: l.grayed, pen: l.pen, weight: l.weight, count: l.count }))
    .sort((a, b) => (a.name === "None" ? -1 : 0) - (b.name === "None" ? -1 : 0) || a.index - b.index),
);

/** The index of the class with this name, made when there is none (Layers#add); Layer0 and Untagged are None. */
registerRubyCall("layer_ensure", (a, side) => needDoc(side).ensureLayer(classNamed(String(a[0]))));

/** Changes a class: its name (rename), pen colour "#rrggbb" or null, weight (mm) or visibility. */
registerRubyCall("layer_set", (a, side) => {
  const name = nameOfIndex(side, Number(a[0]));
  const change = (a[1] ?? {}) as { pen?: string; weight?: number; visible?: boolean; rename?: string };
  needDoc(side).setLayer(name, change);
  return null;
});

registerRubyCall("layer_current", (_a, side) => {
  const doc = needDoc(side);
  return doc.layers().find((l) => l.name === doc.currentLayer())?.index ?? null;
});

registerRubyCall("layer_current_set", (a, side) => {
  needDoc(side).setCurrentLayer(nameOfIndex(side, Number(a[0])));
  return null;
});

/** The drawing's symbol definitions (SketchUp's component definitions): names and indexes. */
registerRubyCall("blocks", (_a, side) => needDoc(side).blocks().map((b) => ({ name: b.name, index: b.index })));

// ---- the status bar, undo and redo -----------------------------------------------------------------

registerRubyCall("status", (a, side) => {
  side.status?.(String(a[0]), String(a[1] ?? ""));
  return null;
});

registerRubyCall("undo", (_a, side) => {
  needDoc(side).s.undo();
  return null;
});

registerRubyCall("redo", (_a, side) => {
  needDoc(side).s.redo();
  return null;
});
