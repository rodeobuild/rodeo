// Rodeo's rigging objects drawn from their records (fields.ts): a truss, curved truss, pipe, hoist, rigging
// point or rigging load is drawn in its own frame (its insertion point at the origin, unturned), so the plug-in
// turns and moves it. The plan is the tools' own drawing (rigShapes.ts) and the 3D its solid (rigSolids.ts),
// so a drawing made from the record alone is the one the tool made. Heights are drawn above the layer's
// elevation, which the plug-in's frame adds back.

import type { Attributes, EditSession, Pt, RecordValue } from "@rodeo.build/vwx";
import { formatLength } from "@rodeo.build/vwx/units";
import { placed } from "@rodeo.build/stage/detailShapes";
import type { MarkerDrawing } from "@rodeo.build/stage/markerShapes";
import type { Part } from "../../../app/tools/detailing.ts";
import { pathLength } from "@rodeo.build/stage/cableShapes";
import {
  curvedTruss,
  distributedLoad,
  distributedWeights,
  formatPerLength,
  formatWeight,
  hoist,
  imperialUnits,
  lightingPipe,
  parseWeight,
  pointLoad,
  riggingPoint,
  straightTruss,
  type CurvedTruss,
  type HoistPosition,
  type Pipe,
  type PipeEnds,
  type StraightTruss,
  type TickKind,
  type TickOrigin,
  type TrussPlan,
  type TrussProfile,
  type TrussSection,
} from "@rodeo.build/stage/rigShapes";
import { curvedTrussSolid, pipeSolid, straightTrussSolid } from "@rodeo.build/stage/rigSolids";
import type { Solid } from "@rodeo.build/geom/solids3d";
import { decodePath, F, fieldsOf, nameOf, type RigKind } from "./fields.ts";

export type Values = Readonly<Record<string, RecordValue>>;

/**
 * What the app supplies to drawing (host.ts), so this file runs without the editor: a marker drawing as parts,
 * a colour's index in the drawing, the drawing's dashed line type, a solid's metal look, a part added to a layer.
 */
export interface RigHost {
  markerParts(d: MarkerDrawing): Part[];
  colour(c: { readonly r: number; readonly g: number; readonly b: number }): number;
  dashed(): number | undefined;
  metal(): Partial<Attributes>;
  addPart(s: EditSession, layerId: string, part: Part): string;
  warm(): void;
  /** the class new objects take (the active class) */
  activeClass(): number | undefined;
}

let host: RigHost | null = null;

/** Installs what drawing needs from the app; the editor does it at start (host.ts). */
export function setRigHost(h: RigHost): void {
  host = h;
}

function h(): RigHost {
  if (!host) throw new Error("The rigging drawing has no host.");
  return host;
}

/**
 * `d` placed at `at`, turned by `angle` radians, its texts kept the right way up. `frame` is the turn (radians)
 * the drawing takes afterwards with the object it is in, so a text is the right way up once it has.
 */
function placedDrawing(d: MarkerDrawing, at: Pt, angle: number, frame = 0): MarkerDrawing {
  const move = (pts: readonly Pt[]): Pt[] => placed(pts, at, angle);
  const after = (frame * 180) / Math.PI;
  const deg = (angle * 180) / Math.PI + after;
  return {
    outlines: d.outlines.map(move),
    lines: d.lines.map(move),
    circles: d.circles.map((c) => ({ center: move([c.center])[0], radius: c.radius })),
    filled: d.filled.map(move),
    texts: d.texts.map((t) => {
      // turned to read left to right or upward: within (−90°, 90°]
      let a = ((((t.angle ?? 0) + deg) % 360) + 360) % 360;
      if (a > 270) a -= 360;
      else if (a > 90) a -= 180;
      return { ...t, at: move([t.at])[0], angle: a - after };
    }),
  };
}

/** what one object draws in its own frame: its plan and its solids */
export interface Drawn {
  readonly parts: readonly Part[];
  readonly solids: readonly Solid[];
}

const ZERO: Pt = { x: 0, y: 0 };
/** a curved truss's arc is sampled this many degrees apart in its path */
const ARC_STEP_DEG = 2;
/** a load's line weight and colours (as the Rigging Load tool draws them) */
const LOAD_WEIGHT = 70;
const LOAD_GREEN = { r: 0.2, g: 0.8, b: 0.2 };
const LOAD_YELLOW = { r: 1, g: 0.8, b: 0 };
/** a point load's circle across on paper, mm, and mm in a point of text size */
const LOAD_MM = 5;
const POINT_MM = 25.4 / 72;
/** a hoist's schematic across at a Hoist Symbol Scale of 1, mm */
const HOIST_SIZE = 500;

const PROFILES: readonly TrussProfile[] = ["box", "triangle", "ladder"];
const ENDS: readonly PipeEnds[] = ["none", "start", "end", "both"];
const TICKS: readonly TickKind[] = ["none", "line", "dot"];
const ORIGINS: readonly TickOrigin[] = ["centre", "split"];
const POSITIONS: readonly HoistPosition[] = ["up", "down", "none"];

const num = (v: Values, k: string, d = 0): number => {
  const x = v[k];
  return typeof x === "number" && Number.isFinite(x) ? x : d;
};
const txt = (v: Values, k: string, d = ""): string => (typeof v[k] === "string" ? (v[k] as string) : d);
const flag = (v: Values, k: string, d = false): boolean => (typeof v[k] === "boolean" ? (v[k] as boolean) : d);
const pick = <T extends string>(list: readonly T[], value: string, fallback: T): T => (list as readonly string[]).includes(value) ? (value as T) : fallback;

/** a truss's plan and its 3D are made from its section fields */
function sectionOf(v: Values): TrussSection {
  return {
    profile: pick(PROFILES, txt(v, F.profile), "box"),
    width: num(v, F.width),
    chord: num(v, F.chord),
    ladderBar: num(v, F.ladderBar),
    lacing: num(v, F.lacing),
    folding: flag(v, F.folding),
    highlight: flag(v, F.highlight),
  };
}

/** the Layer's elevation the plug-in's frame adds back, mm */
function elevationOf(s: EditSession, layerId: string): number {
  return s.doc.layers().find((l) => l.id === layerId)?.elevation ?? 0;
}

/** the plan of a truss or a mother-grid's piece, its parts placed at `at` turned `angle` (radians), its short last section in red */
export function trussParts(plan: TrussPlan, at: Pt, angle: number): Part[] {
  const red = redIndex();
  const odd = placedDrawing({ ...plan.odd, circles: [], filled: [], texts: [] }, at, angle);
  const oddRed = odd.outlines.length || odd.lines.length ? red : 0;
  return [
    ...h().markerParts(placedDrawing(plan, at, angle)),
    ...h().markerParts(odd).map((part): Part => ("shape" in part ? { ...part, attrs: { ...part.attrs, penFore: oddRed } } : { shape: part, attrs: { penFore: oddRed } })),
  ];
}

/** Highlight's red: the drawing's colour nearest pure red. */
export const redIndex = (): number => h().colour({ r: 1, g: 0, b: 0 });

/** The drawing's first dashed line type, for what's drawn dashed. */
export const dashedStyle = (): number | undefined => h().dashed();

/** a curved truss's centre line in its own frame: its middle up (+y), the arc round the origin */
export function arcPath(t: CurvedTruss): Pt[] {
  const mid = t.diameter / 2 - t.width / 2;
  const steps = Math.max(1, Math.ceil(t.totalArc / ARC_STEP_DEG));
  const out: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const deg = 90 - t.totalArc / 2 + (t.totalArc * i) / steps;
    const r = (deg * Math.PI) / 180;
    out.push({ x: mid * Math.cos(r), y: mid * Math.sin(r) });
  }
  return out;
}


/** A point load's label turn in degrees, for rigging running `rig` radians. */
function labelTurn(turn: string, rig: number): number {
  if (turn === "level") return 0;
  const a = ((((rig * 180) / Math.PI + (turn === "across" ? 90 : 45)) % 360) + 360) % 360;
  return a > 90 && a <= 270 ? a - 180 : a > 270 ? a - 360 : a;
}

/**
 * What a rigging object of `kind` with its record `v` draws in its own frame on the layer `layerId` (its
 * scale and elevation), or why it can't be drawn. `rig` is the object's turn, radians.
 */
export function drawRig(s: EditSession, layerId: string, kind: RigKind, v: Values, rig: number): Drawn | string {
  h().warm();
  const layer = s.doc.layers().find((l) => l.id === layerId);
  const scale = layer?.scale || 1;
  const elevation = elevationOf(s, layerId);
  const units = s.doc.info.units;
  const imperial = imperialUnits(units);
  if (kind === "truss") {
    const length = pathLength(decodePath(v[F.path]));
    const t: StraightTruss = { ...sectionOf(v), interval: num(v, F.interval), ladderSpacing: num(v, F.ladderSpacing), direction: flag(v, F.direction) };
    const plan = straightTruss(t, length);
    if (typeof plan === "string") return plan;
    const solid = straightTrussSolid(t, length, num(v, F.height) - elevation);
    if (typeof solid === "string") return solid;
    return { parts: trussParts(plan, ZERO, 0), solids: [solid] };
  }
  if (kind === "curved") {
    const t: CurvedTruss = { ...sectionOf(v), diameter: num(v, F.diameter), totalArc: num(v, F.totalArc), segmentArc: num(v, F.segmentArc), ladderArc: num(v, F.ladderArc) };
    const plan = curvedTruss(t);
    if (typeof plan === "string") return plan;
    const solid = curvedTrussSolid(t, num(v, F.height) - elevation);
    if (typeof solid === "string") return solid;
    return { parts: trussParts(plan, ZERO, 0), solids: [solid] };
  }
  if (kind === "pipe") {
    const points = decodePath(v[F.path]);
    const p: Pipe = {
      double: txt(v, F.lineType, "double") === "double",
      diameter: num(v, F.diameter),
      ends: pick(ENDS, txt(v, F.ends), "both"),
      centreline: flag(v, F.centreline),
      direction: flag(v, F.direction),
      ticks: pick(TICKS, txt(v, F.ticks), "none"),
      centers: num(v, F.centers),
      origin: pick(ORIGINS, txt(v, F.origin), "centre"),
      tickSize: num(v, F.tickSize),
      offset: num(v, F.offset),
    };
    const closed = flag(v, F.closed);
    const plan = lightingPipe(points, closed, p);
    if (typeof plan === "string") return plan;
    const solid = pipeSolid(points, closed, p.diameter, num(v, F.height) - elevation);
    if (typeof solid === "string") return solid;
    const dashed = dashedStyle();
    const hidden = dashed === undefined ? [] : plan.hidden.map((pts): Part => ({ shape: { kind: "polyline", points: pts, closed: false }, attrs: { lineStyle: dashed } }));
    return { parts: [...h().markerParts(plan), ...hidden], solids: [solid] };
  }
  if (kind === "hoist") {
    const show = flag(v, F.showLabel, true);
    const measure = flag(v, F.measure) ? [`X: ${formatLength(num(v, F.measureX), units)}`, `Y: ${formatLength(num(v, F.measureY), units)}`] : [];
    const plan = hoist(HOIST_SIZE * num(v, F.scale, 1), pick(POSITIONS, txt(v, F.position), "up"), show ? txt(v, F.hoistId) : "", measure);
    if (typeof plan === "string") return plan;
    return { parts: h().markerParts(placedDrawing(plan, ZERO, 0, rig)), solids: [] };
  }
  if (kind === "point") {
    const show = flag(v, F.showLabel, true);
    const plan = riggingPoint(num(v, F.size, 300), show ? [txt(v, F.name), txt(v, F.hoistId)] : []);
    if (typeof plan === "string") return plan;
    return { parts: h().markerParts(placedDrawing(plan, ZERO, 0, rig)), solids: [] };
  }
  // a rigging load: a point load's circle green, or a distributed load's yellow line
  const name = txt(v, F.name).trim();
  const loadId = txt(v, F.loadId).trim();
  const category = txt(v, F.category);
  const weight = txt(v, F.loadWeight);
  if (txt(v, F.loadKind) !== "distributed") {
    const kg = parseWeight(weight, imperial);
    if (kg === null) return "Set the Point Load Weight in Preferences.";
    const head = [flag(v, F.showName, true) ? name : "", formatWeight(kg, imperial), loadId ? `#${loadId}` : ""].filter(Boolean).join(" ");
    const label = flag(v, F.showLabel, true) ? [head, flag(v, F.showCategory, true) ? category : ""] : [];
    const textHeight = num(v, F.textSize, 10) * POINT_MM * scale;
    const plan = placedDrawing(pointLoad(LOAD_MM * scale, txt(v, F.legend), label, textHeight, labelTurn(txt(v, F.turn, "level"), rig)), ZERO, -rig, rig);
    const green = h().colour(LOAD_GREEN);
    const fill = { fillPattern: 1, fillFore: green, fillBack: green, fillOpacity: 100 };
    return {
      parts: [...plan.circles.map((c): Part => ({ shape: { kind: "arc", center: c.center, radius: c.radius, startAngle: 0, sweepAngle: 360 }, attrs: fill })), ...h().markerParts({ ...plan, circles: [] })],
      solids: [],
    };
  }
  const points = decodePath(v[F.path]);
  const closed = flag(v, F.closed);
  const path = closed && points.length ? [...points, points[0]] : points;
  const length = pathLength(path);
  const w = distributedWeights(weight, txt(v, F.weightMode) === "total", length, units);
  if (typeof w === "string") return w;
  const textHeight = num(v, F.textSize, 10) * POINT_MM * scale;
  const label = flag(v, F.showLabel, true)
    ? [flag(v, F.showName, true) ? txt(v, F.name) : "", flag(v, F.showCategory, true) ? category : "", formatWeight(w.total, imperial), formatPerLength(w.perMm, imperial), formatLength(length, units)]
    : [];
  const plan = distributedLoad(path, label, textHeight);
  if (typeof plan === "string") return plan;
  const line: Part = { shape: { kind: "polyline", points, closed }, attrs: { lineWeight: LOAD_WEIGHT, penFore: h().colour(LOAD_YELLOW) } };
  return { parts: [line, ...h().markerParts({ ...plan, lines: [] })], solids: [] };
}


/**
 * Places one rigging object of `kind` with the record `values` (its path already set, in its own frame) at
 * `at`, turned `turn` degrees, on `layerId` in class `classIndex`: one plug-in object drawn in its own frame.
 * Its id; throws with why it can't be drawn (the caller's attempt tells the user).
 */
export function placeRig(s: EditSession, layerId: string, kind: RigKind, at: Pt, turn: number, values: Values, classIndex?: number): string {
  const cls = classIndex ?? h().activeClass();
  const drawn = drawRig(s, layerId, kind, values, (turn * Math.PI) / 180);
  if (typeof drawn === "string") throw new Error(drawn);
  const id = s.addPluginObject(layerId, nameOf(kind), fieldsOf(kind), values, at, turn, cls);
  s.setPluginDrawing(id, pieces(s, layerId, drawn, cls));
  return id;
}

/** the drawing's objects on the layer: its parts as objects, its solids as meshes, all in the frame of the object */
function pieces(s: EditSession, layerId: string, drawn: Drawn, classIndex: number | undefined): string[] {
  const ids = drawn.parts.map((part) => h().addPart(s, layerId, part));
  if (drawn.solids.length) ids.push(...s.addMeshes(layerId, drawn.solids, classIndex, h().metal()));
  return ids;
}

/** Draws the rigging object `id` again from its record (in the session's open batch); null when done, else why. */
export function redrawRig(s: EditSession, id: string, kind: RigKind): string | null {
  const obj = s.doc.object(id);
  const rec = s.doc.records(id).find((r) => r.parametric && r.name === nameOf(kind));
  if (!obj || !rec) return "That isn't a rigging object.";
  const values: Record<string, RecordValue> = Object.fromEntries(rec.fields.map((f) => [f.name, f.value as RecordValue]));
  const drawn = drawRig(s, obj.layerId, kind, values, ((s.pluginAngle(id) ?? 0) * Math.PI) / 180);
  if (typeof drawn === "string") return drawn;
  s.setPluginDrawing(id, pieces(s, obj.layerId, drawn, obj.classIndex));
  return null;
}
