import type { BBox, Pt } from "@rodeo.build/vwx";
// Doors and windows drawn from their record's parameters, as plain data: the plan shapes (NewShape, for addObjects), the
// prism faces (flat corner lists, for addMeshes) and the hole each one needs in its wall. No session in here, so the
// check runs under Node; doorWindow.ts sends the result to the drawing. Lengths are mm, in the object's own frame
// (doorWindowShapes.ts). Faces are given z above the layer, so their z is lifted by the layer's elevation: addMeshes adds
// that elevation back as it makes them, as massingModel does.

import type { NewShape, RecordValue, VwxDocument } from "@rodeo.build/vwx";
import { MATERIALS } from "../features/building/materials.ts";
import { DOOR_CONFIGS, WINDOW_CONFIGS, checkedDoor, checkedWindow, drawDoor, drawWindow, type Drawn, type PartRole, type PlanShape, type Solid } from "@rodeo.build/building/doorWindowShapes";
import { DOOR_FIELDS, WINDOW_FIELDS, doorParams, windowParams, type FieldDefault } from "@rodeo.build/building/doorWindowFields";
import { prism } from "@rodeo.build/building/kit";
import type { PluginWidget } from "./ext.ts";
import { startBuildingWasm } from "./buildingWasm.ts";

const PLUGIN = 86;

export const DOOR = "Door";
export const WINDOW = "Window";
export type Kind = "Door" | "Window";

/** what a parameter record holds, by field name */
export type Get = (field: string) => unknown;

/** the table's default for each field of a kind, as the Vectorworks record has it */
export function fieldsOf(kind: Kind): readonly FieldDefault[] {
  return kind === DOOR ? DOOR_FIELDS : WINDOW_FIELDS;
}

export function defaultsOf(kind: Kind): Record<string, string | number | boolean> {
  return Object.fromEntries(fieldsOf(kind).map((f) => [f.name, f.value as string | number | boolean]));
}

// each kind's defaults, made once: defaultsOf makes a new object, and getterOf is called on every pointer move over a wall
const KEPT_DEFAULTS = new Map<Kind, Record<string, unknown>>();

/**
 * the defaults overlaid with `values`, read by name: a field the record has (even as undefined, as the spread it replaces
 * had it) reads its value, the others their default. No merged object is made (2026-12-21: the old one cost ~26 µs a call).
 */
export function getterOf(kind: Kind, values: Readonly<Record<string, unknown>>): Get {
  let defaults = KEPT_DEFAULTS.get(kind);
  if (!defaults) {
    defaults = defaultsOf(kind);
    KEPT_DEFAULTS.set(kind, defaults);
  }
  const d = defaults;
  return (field) => (Object.hasOwn(values, field) ? values[field] : d[field]);
}

export interface Built {
  /** the parameters as checked (repaired ones) */
  params: unknown;
  notes: string[];
  drawn: Drawn;
}

/**
 * A door's or window's Jamb Depth as typed: the number, 0 included, or NaN when there is none. (`|| 100` would turn a typed
 * 0 into the default.)
 */
export function jambDepthOf(values: Readonly<Record<string, unknown>>): number {
  const v = values.JambDepth;
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 100;
}

/**
 * The wall thickness a door or window standing in no wall is drawn with: its Jamb Depth when that is above 0, else 100
 * (a wall cannot be 0 thick, so a typed 0 jamb draws no jamb, not a 0 wall).
 */
export function freeWallThicknessOf(values: Readonly<Record<string, unknown>>): number {
  const jamb = jambDepthOf(values);
  return jamb > 0 ? jamb : 100;
}

/** the door or window drawn from the parameters read by `get`, in a wall of `wallThickness` (mm) */
export function buildFrom(kind: Kind, get: Get, wallThickness: number): Built {
  startBuildingWasm();
  if (kind === DOOR) {
    const c = checkedDoor(doorParams(get, wallThickness));
    return { params: c.params, notes: c.notes, drawn: drawDoor(c.params) };
  }
  const c = checkedWindow(windowParams(get, wallThickness));
  return { params: c.params, notes: c.notes, drawn: drawWindow(c.params) };
}

/** the Object Info rows of each kind, by field name; the friendly names are in LABELS */
export const DOOR_LAYOUT_FIELDS: readonly string[] = [
  "IDLabel",
  "IDPrefix",
  "OnSched",
  "Config",
  "DoorWidth",
  "DoorHeight",
  "LeafType",
  "DoorThickness",
  "JambWidth",
  "JambDepth",
  "OpenAngle",
  "Threshold",
  "Transom",
  "SideLights",
  "LeftLiteWidth",
  "RightLiteWidth",
  "IntTrim",
  "IntTrimWidth",
  "ExtTrim",
  "ExtTrimWidth",
];
export const WINDOW_LAYOUT_FIELDS: readonly string[] = [
  "IDLabel",
  "IDPrefix",
  "OnSchedule",
  "SashOperation",
  "Width",
  "Height",
  "Elevation",
  "ElevationSetAt",
  "JambWidth",
  "JambDepth",
  "SashWidth",
  "SashDepth",
  "Cols",
  "Rows",
  "IncludeSill",
  "SillDepth",
  "IntTrim",
  "IntTrimWidth",
  "ExtTrim",
  "ExtTrimWidth",
];

/** the friendly names Object Info shows for the fields above */
export const LABELS: Readonly<Record<string, string>> = {
  IDLabel: "Mark",
  IDPrefix: "Mark Prefix",
  OnSched: "On Schedule",
  OnSchedule: "On Schedule",
  Config: "Configuration",
  DoorWidth: "Width",
  DoorHeight: "Height",
  LeafType: "Leaf",
  DoorThickness: "Leaf Thickness",
  JambWidth: "Jamb Width",
  JambDepth: "Jamb Depth",
  OpenAngle: "Open Angle",
  Threshold: "Threshold",
  Transom: "Transom",
  SideLights: "Sidelights",
  LeftLiteWidth: "Left Sidelight Width",
  RightLiteWidth: "Right Sidelight Width",
  IntTrim: "Interior Trim",
  IntTrimWidth: "Interior Trim Width",
  ExtTrim: "Exterior Trim",
  ExtTrimWidth: "Exterior Trim Width",
  SashOperation: "Sash",
  Width: "Width",
  Height: "Height",
  Elevation: "Elevation",
  ElevationSetAt: "Elevation Set At",
  SashWidth: "Sash Width",
  SashDepth: "Sash Depth",
  Cols: "Columns",
  Rows: "Rows",
  IncludeSill: "Sill",
  SillDepth: "Sill Depth",
  IDSuffix: "Mark Suffix",
  ShowTagin2D: "Show Tag",
  DoorMaterial: "Leaf Material",
  DoorFinish: "Leaf Finish",
  WindowMaterial: "Sash Material",
  WindowFinish: "Sash Finish",
  FrameMaterial: "Frame Material",
  FrameFinish: "Frame Finish",
  Glazing: "Glazing",
  HWType: "Hardware Set",
  HWLockType: "Lock",
  HWCloserType: "Closer",
  HWStopType: "Stop",
  HWNotes: "Hardware Notes",
  FrameFR: "Fire Rating",
  Manuf: "Manufacturer",
  ManufSupplier: "Manufacturer",
  Model: "Model",
  Notes: "Notes",
};

/**
 * The mark a new door or window takes (its IDLabel, which a schedule's Mark column lists): the number after the
 * highest number any of `marks` ends in, "1" when none does. A mark someone typed that has no number is left alone.
 */
export function nextMark(marks: readonly string[]): string {
  let top = 0;
  for (const m of marks) {
    const n = /(\d+)\s*$/.exec(m)?.[1];
    if (n !== undefined) top = Math.max(top, Number(n));
  }
  return String(top + 1);
}

/** the marks (IDLabel) of the doors or windows already in the drawing */
function marksOf(doc: VwxDocument, kind: Kind): string[] {
  const out: string[] = [];
  for (const l of doc.layers()) {
    if (l.kind !== "design") continue;
    for (const o of doc.objects(l.id)) {
      if (o.type !== PLUGIN) continue;
      const rec = doc.records(o.id).find((r) => r.parametric && r.name === kind);
      const mark = rec?.fields.find((f) => f.name === "IDLabel")?.value;
      if (typeof mark === "string" && mark) out.push(mark);
    }
  }
  return out;
}

/** `values` with the next mark for a new door or window, unless they give one. */
export function withMark<V extends RecordValue>(doc: VwxDocument, kind: Kind, values: Readonly<Record<string, V>>): Record<string, V | string> {
  return values.IDLabel === undefined ? { ...values, IDLabel: nextMark(marksOf(doc, kind)) } : { ...values };
}

/** the choices of popup fields, by kind and field */
export function choicesOf(kind: Kind, field: string): readonly string[] | undefined {
  if (kind === DOOR) {
    if (field === "Config") return DOOR_CONFIGS;
    if (field === "LeafType") return ["Solid", "Panel", "Glass"];
    return undefined;
  }
  if (field === "SashOperation") return WINDOW_CONFIGS;
  if (field === "ElevationSetAt") return ["Sill of Window", "Head of Window"];
  return undefined;
}

/** a plan shape of the drawing as addObjects takes it, with its part's role */
export interface PartShape {
  readonly role: PartRole;
  readonly shape: NewShape;
}

export function planShapesOf(drawn: Drawn): PartShape[] {
  return drawn.plan.map((p): PartShape => {
    if (p.arc) {
      return { role: p.role, shape: { kind: "arc", center: p.arc.centre, radius: p.arc.radius, startAngle: p.arc.start, sweepAngle: p.arc.sweep } };
    }
    if (p.kind === "polyline") return { role: p.role, shape: { kind: "polyline", points: p.points, closed: p.closed } };
    return { role: p.role, shape: { kind: "polygon", points: p.points, closed: p.closed } };
  });
}

/**
 * The closed prism of a solid as flat corner lists (x, y, z triples, mm): the bottom, the top, then one
 * quadrilateral per side. Its z is lifted by `lift` (the layer's negated elevation).
 */
export function prismFaces(s: Solid, lift = 0): number[][] {
  return prism(s.outline, s.z0 + lift, s.z1 + lift).map((f) => Array.from(f));
}

/** the solids that have volume, each with its role, its faces and its material's colour (#rrggbb, or null for white) */
export function solidParts(drawn: Drawn, lift = 0, materials: Partial<Record<PartRole, string>> = {}): { role: PartRole; faces: number[][]; colour: string | null }[] {
  return drawn.solids
    .filter((s) => s.z1 > s.z0 && s.outline.length >= 3)
    .map((s) => ({ role: s.role, faces: prismFaces(s, lift), colour: materialColourOf(materials[s.role]) }));
}

/** The Object Info sections under the size rows: a divider's title, then its parameters. */
export interface DetailSection {
  readonly title: string;
  readonly fields: readonly string[];
}

// the Mark and its prefix are the first size rows (DOOR_LAYOUT_FIELDS); the rest of how a door is named and tagged is here
const IDENTITY: DetailSection = { title: "Identity", fields: ["IDSuffix", "ShowTagin2D"] };

export function detailSectionsOf(kind: Kind): readonly DetailSection[] {
  if (kind === DOOR) {
    return [
      IDENTITY,
      { title: "Materials", fields: ["DoorMaterial", "DoorFinish", "FrameMaterial", "FrameFinish"] },
      { title: "Hardware", fields: ["HWType", "HWLockType", "HWCloserType", "HWStopType", "HWNotes"] },
      { title: "Specification", fields: ["FrameFR", "Manuf", "Model", "Notes"] },
    ];
  }
  return [
    IDENTITY,
    { title: "Materials", fields: ["WindowMaterial", "WindowFinish", "FrameMaterial", "FrameFinish", "Glazing"] },
    { title: "Specification", fields: ["ManufSupplier", "Model"] },
  ];
}

/**
 * The Object Info rows for the parameters of a kind: the size rows (ids 1 on), then each detail section under its
 * divider (dividers 100 on, parameters 200 on). The flip buttons are the driver's.
 */
export function layoutRowsOf(kind: Kind): PluginWidget[] {
  const size = (kind === DOOR ? DOOR_LAYOUT_FIELDS : WINDOW_LAYOUT_FIELDS).map(
    (field, i): PluginWidget => ({ id: i + 1, kind: "param", field, label: LABELS[field] ?? "", level: 0 }),
  );
  let next = 200;
  const detail = detailSectionsOf(kind).flatMap((section, k): PluginWidget[] => [
    { id: 100 + k, kind: "divider", label: section.title, level: 0 },
    ...section.fields.map((field): PluginWidget => ({ id: next++, kind: "param", field, label: LABELS[field] ?? field, level: 0 })),
  ]);
  return [...size, ...detail];
}

const MATERIAL_SUGGESTIONS = ["Timber", "Aluminium", "Composite", "uPVC", "Steel", "Glass"];
const FINISH_SUGGESTIONS = ["Painted", "Stained", "Powder Coated", "Anodised", "Natural"];
const HARDWARE_SUGGESTIONS = ["Passage", "Privacy", "Entry", "Dummy", "Storeroom", "Classroom", "Bathroom", "Exit Device"];
const LOCK_SUGGESTIONS = ["None", "Latch", "Privacy Bolt", "Deadbolt", "Mortice Lock", "Multipoint Lock"];
const CLOSER_SUGGESTIONS = ["None", "Overhead", "Concealed", "Floor Spring"];
const STOP_SUGGESTIONS = ["None", "Floor", "Wall", "Overhead"];
const FIRE_SUGGESTIONS = ["None", "FD30", "FD60", "20 min", "45 min", "90 min"];
const GLAZING_SUGGESTIONS = ["Single", "Double", "Triple", "Laminated", "Toughened", "Obscure"];

/** the values offered for a text field (Object Info's suggestions), by field name; the user may type anything else */
const SUGGESTIONS: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([
  ["DoorMaterial", MATERIAL_SUGGESTIONS],
  ["WindowMaterial", MATERIAL_SUGGESTIONS],
  ["FrameMaterial", MATERIAL_SUGGESTIONS],
  ["DoorFinish", FINISH_SUGGESTIONS],
  ["WindowFinish", FINISH_SUGGESTIONS],
  ["FrameFinish", FINISH_SUGGESTIONS],
  ["HWType", HARDWARE_SUGGESTIONS],
  ["HWLockType", LOCK_SUGGESTIONS],
  ["HWCloserType", CLOSER_SUGGESTIONS],
  ["HWStopType", STOP_SUGGESTIONS],
  ["FrameFR", FIRE_SUGGESTIONS],
  ["Glazing", GLAZING_SUGGESTIONS],
]);

export function suggestionsOf(field: string): readonly string[] | undefined {
  return SUGGESTIONS.get(field);
}

/** names a material is drawn as when it has none of its own in the materials table */
const MATERIAL_ALIASES: ReadonlyMap<string, string> = new Map([
  ["timber", "Oak"],
  ["aluminium", "Aluminium"],
  ["composite", "Composite"],
  ["upvc", "uPVC White"],
  ["steel", "Steel"],
]);

/** The colour (#rrggbb) of a material named in a parameter, or null when it is empty or unknown: the name is any case. */
export function materialColourOf(text: unknown): string | null {
  const key = String(text ?? "").trim().toLowerCase();
  if (!key) return null;
  const name = (MATERIAL_ALIASES.get(key) ?? key).toLowerCase();
  return MATERIALS.find((m) => m.label.toLowerCase() === name)?.color ?? null;
}

/** the material parameter each part role takes its colour from: a door's leaf and frame, a window's sash and frame */
export function partMaterialsOf(kind: Kind, values: Readonly<Record<string, unknown>>): Partial<Record<PartRole, string>> {
  const pairs: [PartRole, string][] = kind === DOOR ? [["leaf", "DoorMaterial"], ["frame", "FrameMaterial"]] : [["sash", "WindowMaterial"], ["frame", "FrameMaterial"]];
  const out: Partial<Record<PartRole, string>> = {};
  for (const [role, field] of pairs) out[role] = String(values[field] ?? "");
  return out;
}

/** a door's or window's number as the tag shows it, and whether it is tagged in plan */
export interface Numbering {
  readonly prefix: string;
  readonly label: string;
  readonly suffix: string;
  readonly show: boolean;
}

export function numberingOf(values: Readonly<Record<string, unknown>>): Numbering {
  return { prefix: String(values.IDPrefix ?? ""), label: String(values.IDLabel ?? ""), suffix: String(values.IDSuffix ?? ""), show: values.ShowTagin2D === true };
}

export function tagTextOf(n: Numbering): string {
  return `${n.prefix}${n.label}${n.suffix}`;
}

/** the tag's text height, mm of paper (2.5); the tag's circle or hexagon radius (4 mm) and the gap to the frame (2 mm) */
export const TAG_TEXT_MM = 2.5;
const TAG_RADIUS_MM = 4;
const TAG_GAP_MM = 2;

/**
 * The angle (degrees) to give a tag's text in the object's own frame, for an object turned `turned` degrees: the text
 * turns with the wall but is turned back when that would leave it upside down, so it reads left to right or bottom to top.
 */
export function tagAngleOf(turned: number): number {
  let world = ((turned % 180) + 180) % 180;
  if (world > 90) world -= 180;
  return world - turned;
}

/** the furthest the frame reaches from the wall's centre line, |y| (mm), in the object's frame; 0 with no frame */
function frameEdge(drawn: Drawn): number {
  let edge = 0;
  for (const p of drawn.plan as PlanShape[]) {
    if (p.role !== "frame") continue;
    for (const q of p.points) edge = Math.max(edge, Math.abs(q.y));
  }
  return edge;
}

/**
 * The tag beside a door or window in plan, in the object's own frame, and its text: a circle for a door, a hexagon for
 * a window, on the side the door swings to (the window's outside, the side below the wall's centre line), centred on
 * the opening's width and set off from the frame. Sizes are paper millimetres times the layer's scale, as text is. Nothing
 * when it isn't shown or has no number.
 */
export function tagShapesOf(kind: Kind, drawn: Drawn, n: Numbering, scale: number, turned: number): PartShape[] {
  const text = tagTextOf(n);
  if (!n.show || !text) return [];
  const k = scale > 0 ? scale : 1;
  const r = TAG_RADIUS_MM * k;
  const side = kind === DOOR ? 1 : -1;
  const cx = (drawn.opening.x0 + drawn.opening.x1) / 2;
  const cy = side * (frameEdge(drawn) + (TAG_GAP_MM + TAG_RADIUS_MM) * k);
  const outline: PartShape =
    kind === DOOR
      ? { role: "tag", shape: { kind: "arc", center: { x: cx, y: cy }, radius: r, startAngle: 0, sweepAngle: 360 } }
      : {
          role: "tag",
          shape: {
            kind: "polygon",
            points: Array.from({ length: 6 }, (_, i) => ({ x: cx + r * 1.15 * Math.cos((i * Math.PI) / 3), y: cy + r * 1.15 * Math.sin((i * Math.PI) / 3) })),
            closed: true,
          },
        };
  const label: PartShape = {
    role: "tag",
    shape: { kind: "text", at: { x: cx, y: cy }, text, height: TAG_TEXT_MM * k, hAlign: 2, vAlign: 3, angle: tagAngleOf(turned) },
  };
  return [outline, label];
}

/** The height range, mm, a door or window's opening holds, from its parameters (null when it has none). */
export function openingHeights(params: Readonly<Record<string, unknown>>, kind: Kind): { sill: number; head: number } | null {
  const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  if (kind === "Door") {
    const h = num(params.DoorHeight);
    return h === null ? null : { sill: 0, head: h };
  }
  const height = num(params.Height);
  const elevation = num(params.Elevation);
  if (height === null || elevation === null) return null;
  return params.ElevationSetAt === "Head of Window" ? { sill: elevation - height, head: elevation } : { sill: elevation, head: elevation + height };
}

/** a click this far (mm) outside an opening still counts, as the 2D pick allows */
const TOL_MM = 2;

/** A point in 3D world mm (z up). */
export interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Whether `p` lies in an opening's gap in its wall: within the band across the wall (the wall's thickness, plus TOL_MM),
 * within the opening's plan extent `bbox` (grown by TOL_MM), and, when its heights are known, between its sill and head,
 * which are from the wall's base (its layer's `elevation`, mm). `heights` null: any height.
 */
export function inOpeningGap(
  p: Point3,
  w: { readonly start: Pt; readonly end: Pt; readonly thickness: number },
  bbox: BBox,
  heights: { readonly sill: number; readonly head: number } | null,
  elevation: number,
): boolean {
  if (p.x < bbox.x0 - TOL_MM || p.x > bbox.x1 + TOL_MM || p.y < bbox.y0 - TOL_MM || p.y > bbox.y1 + TOL_MM) return false;
  const dx = w.end.x - w.start.x;
  const dy = w.end.y - w.start.y;
  const across = Math.abs((p.x - w.start.x) * dy - (p.y - w.start.y) * dx) / (Math.hypot(dx, dy) || 1);
  if (across > w.thickness / 2 + TOL_MM) return false;
  if (heights && (p.z < elevation + heights.sill - TOL_MM || p.z > elevation + heights.head + TOL_MM)) return false;
  return true;
}
