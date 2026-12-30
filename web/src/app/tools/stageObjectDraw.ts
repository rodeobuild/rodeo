// How Rodeo's stage objects (stageObjects.ts) are drawn: a plan's parts and its 3D, put in the plug-in
// object at its own origin, which the object's matrix turns and moves. What it draws takes the object's
// own attributes and class, as the Attributes palette and Create Stage set them, so an object drawn
// again for a changed parameter keeps its look, and one given another look is drawn again in it
// (keepStageLooks, run after each edit).

import { OVERALL, TEXTURE_BY_CLASS, type Attributes, type ByClassGroup, type EditSession, type NewShape, type PluginFieldSpec, type Pt, type RecordValue } from "@rodeo.build/vwx";
import type { Point3, Solid } from "@rodeo.build/geom/solids3d";
import type { MarkerDrawing } from "@rodeo.build/stage/markerShapes";
import { store } from "../state.ts";
import { startStageWasm } from "../stageWasm.ts";
import { drawn } from "./detailing.ts";
import { markerParts } from "./markers.ts";
import { TEXT, valuesOf } from "./stageObjectFields.ts";

const PLUGIN = 86;
/** the UP or DN by steps' and ramps' arrows, on paper, mm */
const TEXT_MM = 2.5;
const GROUPS: Record<ByClassGroup, readonly (keyof Attributes)[]> = {
  fill: ["fillPattern", "fillFore", "fillBack"],
  lineStyle: ["lineStyle"],
  penColor: ["penFore", "penBack"],
  lineWeight: ["lineWeight"],
  opacity: ["fillOpacity", "penOpacity"],
};
const ALL_GROUPS = Object.keys(GROUPS) as ByClassGroup[];
/** what "__texture" holds for the class's texture, which no texture is named */
const CLASS_TEXTURE = "*";

/** "__look" of an object not drawn yet, which has its own look already */
const NEW = "new";

/** kept with every stage object: the look it was last drawn in, and its texture's name (a plug-in object takes no texture itself) */
const LOOK_FIELDS: readonly PluginFieldSpec[] = [
  { name: "__look", type: TEXT, value: "" },
  { name: "__texture", type: TEXT, value: "" },
];

/** What a new stage object is drawn in. */
export interface StageLook {
  readonly classIndex: number;
  /** its attributes over a new object's */
  readonly attrs: Partial<Attributes>;
  /** all of them from its class, and its texture too */
  readonly byClass: boolean;
  /** a texture's name, "" for none */
  readonly texture: string;
}

/** The look a tool places in: the drawing's attributes, in the active class. */
export const toolLook = (): StageLook => ({ classIndex: store.activeClassIndex, attrs: store.drawAttrs, byClass: false, texture: "" });

/** What a stage object draws, in its own frame. */
export interface StageDrawing {
  readonly plan: MarkerDrawing & { readonly hidden?: readonly (readonly Pt[])[]; readonly loci?: readonly Pt[]; readonly zone?: readonly (readonly Pt[])[] };
  /** z above its layer */
  readonly solid: Solid;
  /** lines of 3D points: projection cones' edges */
  readonly rays?: readonly (readonly Point3[])[];
}

interface OwnLook {
  readonly classIndex: number;
  readonly attrs: Attributes;
  readonly byClass: readonly ByClassGroup[];
}

const styledKeys = (byClass: readonly ByClassGroup[]): Set<keyof Attributes> => new Set(byClass.flatMap((g) => GROUPS[g]));

/** A look as the "__look" field keeps it: its class, what comes from it, and the rest's values. */
function lookText(l: OwnLook): string {
  const fromClass = styledKeys(l.byClass);
  const own = ALL_GROUPS.flatMap((g) => GROUPS[g]).flatMap((k) => (fromClass.has(k) ? [] : [l.attrs[k]]));
  return [l.classIndex, ALL_GROUPS.filter((g) => l.byClass.includes(g)).join("+"), ...own].join(" ");
}

function ownLook(s: EditSession, id: string): OwnLook {
  const o = s.doc.object(id);
  if (!o?.attrs) throw new Error("That object has no attributes to draw with.");
  return { classIndex: o.classIndex, attrs: o.attrs, byClass: o.byClass ?? [] };
}

const kept = (s: EditSession, id: string, field: string): string => String(s.doc.records(id).find((r) => r.parametric)?.fields.find((f) => f.name === field)?.value ?? "");

/** Gives an object of an older Rodeo, and those of its kind, the fields of `fields` it lacks. */
export function growKept(s: EditSession, id: string, fields: readonly PluginFieldSpec[]): void {
  const rec = s.doc.records(id).find((r) => r.parametric);
  if (rec && fields.some((f) => !rec.fields.some((g) => g.name === f.name))) s.growPluginFields(rec.name, fields);
}

/** Sets a field an object of an older Rodeo may lack. */
export function setKept(s: EditSession, id: string, field: string, value: RecordValue): void {
  growKept(s, id, LOOK_FIELDS);
  const rec = s.doc.records(id).find((r) => r.parametric);
  if (rec) s.setRecordField(id, rec.format, field, value);
}

/**
 * The look an object drawn before looks were kept has: what its plan is drawn in, given to the object
 * itself when it has a new object's attributes still.
 */
function adoptLook(s: EditSession, id: string, layerId: string): void {
  const own = s.doc.object(id)?.attrs;
  const fresh = s.templateAttributes("polygon");
  const seen = s.doc.objects(layerId).find((o) => o.parentId === id && o.shape?.kind === "polygon")?.attrs;
  if (own && fresh && seen && JSON.stringify(own) === JSON.stringify(fresh) && JSON.stringify(own) !== JSON.stringify(seen)) s.setAttributes([id], seen);
}

/** within (−90°, 90°], so a text reads left to right or upward */
const upright = (deg: number): number => {
  const a = ((deg % 360) + 360) % 360;
  return a > 270 ? a - 360 : a > 90 ? a - 180 : a;
};

/** A plan's shapes in the look: what shows, what's out of sight under it dashed (left out in a drawing without a dashed line type), its loci, and a coverage zone unfilled. */
function planShapes(s: EditSession, d: StageDrawing["plan"], ink: number, turn: number): { shape: NewShape; own?: Partial<Attributes> }[] {
  const dashed = s.doc.lineTypes().find((t) => t.dashes.length > 0)?.style;
  const texts = d.texts.map((t) => ({ ...t, angle: upright((t.angle ?? 0) + turn) - turn }));
  return [
    ...drawn(d).map((shape) => ({ shape })),
    ...d.filled.map((points) => ({ shape: { kind: "polygon", points, closed: true } satisfies NewShape, own: { fillPattern: 1, fillFore: ink, fillBack: ink, fillOpacity: 100 } })),
    ...markerParts({ outlines: [], lines: [], circles: [], filled: [], texts }).map((p) => ({ shape: p as NewShape, own: { fillPattern: 0 } })),
    ...(dashed === undefined ? [] : (d.hidden ?? []).map((pts) => ({ shape: (pts.length > 2 ? { kind: "polygon", points: [...pts], closed: true } : { kind: "polyline", points: [...pts], closed: false }) satisfies NewShape, own: { lineStyle: dashed, fillPattern: 0 } }))),
    ...(d.loci ?? []).map((at) => ({ shape: { kind: "locus", at } satisfies NewShape })),
    ...(d.zone ?? []).map((points) => ({ shape: { kind: "polygon", points: [...points], closed: true } satisfies NewShape, own: { fillPattern: 0 } })),
  ];
}

/** Draws the plug-in object `id` in its own look, replacing its drawing. */
export function drawStageObject(s: EditSession, id: string, layerId: string, d: StageDrawing): void {
  startStageWasm();
  if (!kept(s, id, "__look")) adoptLook(s, id, layerId);
  const look = ownLook(s, id);
  const parts = planShapes(s, d.plan, look.attrs.penFore, s.pluginAngle(id));
  const ids = s.addObjects(layerId, parts.map((p) => p.shape), look.classIndex, parts.map((p) => ({ ...look.attrs, ...p.own })));
  // the plug-in's matrix and the new solid would each lift it by the layer's elevation
  const lift = s.doc.layers().find((l) => l.id === layerId)?.elevation ?? 0;
  const down = (at: readonly number[]): number[] => at.map((v, i) => (i % 3 === 2 ? v - lift : v));
  const meshes = d.solid.length ? s.addMeshes(layerId, [lift ? d.solid.map(down) : d.solid], look.classIndex, look.attrs) : [];
  const rays = d.rays?.length ? [s.add3DPolygons(layerId, d.rays.map((r) => ({ points: down(r.flat()), closed: false })), look.classIndex)] : [];
  if (look.byClass.length) {
    // what a part has of its own (an arrow's fill, a dashed line) stays its own
    const groups = new Map<string, string[]>();
    [...parts.map((p, i) => [ids[i], p.own] as const), ...meshes.map((m) => [m, undefined] as const)].forEach(([part, own]) => {
      const key = look.byClass.filter((g) => !GROUPS[g].some((k) => own?.[k] !== undefined)).join(" ");
      if (key) groups.set(key, [...(groups.get(key) ?? []), part]);
    });
    for (const [key, list] of groups) s.setAttributesByClass(list, key.split(" ") as ByClassGroup[], true);
  }
  const name = kept(s, id, "__texture");
  const texture = name === CLASS_TEXTURE ? TEXTURE_BY_CLASS : name ? s.doc.resources().find((r) => r.kind === "texture" && r.name === name)?.index : undefined;
  if (texture !== undefined) for (const m of meshes) s.setObjectTexture(m, OVERALL, { texture });
  s.setPluginDrawing(id, [...ids, ...meshes, ...rays]);
  const text = lookText(look);
  if (kept(s, id, "__look") !== text) setKept(s, id, "__look", text);
}

/**
 * Adds a stage object's plug-in at `at`, turned `angle` radians, in `look`, for its drawing to go in.
 * `fields` are its parameters; `later` those an older drawing's objects of the kind may lack, as such
 * an object has them, with this one's `values` for them.
 */
export function addStagePlugin(s: EditSession, layerId: string, name: string, fields: readonly PluginFieldSpec[], at: Pt, angle: number, look: StageLook, later: readonly PluginFieldSpec[] = [], values: Readonly<Record<string, RecordValue>> = {}): string {
  const texture = look.byClass ? CLASS_TEXTURE : look.texture;
  const id = s.addPluginObject(layerId, name, [...fields, ...later, ...LOOK_FIELDS], { ...valuesOf(fields), ...values, __look: NEW, __texture: texture }, at, (angle * 180) / Math.PI, look.classIndex);
  if (Object.keys(look.attrs).length) s.setAttributes([id], look.attrs);
  if (look.byClass) s.setAttributesByClass([id], ALL_GROUPS, true);
  return id;
}

/** The height of steps' and ramps' UP or DN on a layer, mm. */
export const arrowText = (s: EditSession, layerId: string): number => TEXT_MM * (s.doc.layers().find((l) => l.id === layerId)?.scale || 1);

/**
 * Draws again, through `redraw`, the stage objects among `ids` (their plug-in names `names`) that have
 * been given other attributes or another class since they were drawn.
 */
export function keepStageLooks(s: EditSession, ids: Iterable<string>, names: ReadonlySet<string>, redraw: (s: EditSession, id: string, name: string) => void): void {
  const changed: [string, string][] = [];
  for (const id of ids) {
    const o = s.doc.object(id);
    if (o?.type !== PLUGIN || !o.attrs) continue;
    const rec = s.doc.records(id).find((r) => r.parametric);
    if (!rec || !names.has(rec.name)) continue;
    const was = String(rec.fields.find((f) => f.name === "__look")?.value ?? "");
    if (was && was !== lookText({ classIndex: o.classIndex, attrs: o.attrs, byClass: o.byClass ?? [] })) changed.push([id, rec.name]);
  }
  if (changed.length) s.followOn(() => changed.forEach(([id, name]) => redraw(s, id, name)));
}
