// The rigging objects' plug-in formats: Rodeo's own (a truss, curved truss, pipe, hoist, rigging point and
// rigging load), each keeping everything its drawing is made from plus its load data, so the drawing can be
// made again from the record alone (draw.ts); and the names rigging.ts reads from Vectorworks' Lighting Pipe.
// Paths are the points relative to the insertion point, in mm, kept as JSON. Weights are text with their
// unit ("20 kg", "50 lb"), and weights along a member are per metre or per foot ("8 kg/m", "5.4 lb/ft"). A bare
// number is in the drawing's units; blank means not given.

import { parseWeight } from "@rodeo.build/stage/rigShapes";
import type { PluginFieldSpec } from "@rodeo.build/vwx";
import type { Pt } from "@rodeo.build/vwx";

/** the plug-in format names of Rodeo's rigging objects */
export const RIG = {
  truss: "Rodeo Truss",
  curved: "Rodeo Curved Truss",
  pipe: "Rodeo Pipe",
  hoist: "Rodeo Hoist",
  point: "Rodeo Rigging Point",
  load: "Rodeo Rigging Load",
} as const;

export type RigKind = "truss" | "curved" | "pipe" | "hoist" | "point" | "load";

/** Vectorworks' own lighting pipe, read but never written */
export const VW_PIPE = "Lighting Pipe";
export const VW_PIPE_FIELD = { name: "Name", totalLength: "TotalLength", diameter: "pipeW", weight: "Weight" } as const;

/** field names shared by the formats (Object Info's labels) */
export const F = {
  name: "Name",
  path: "Path",
  closed: "Closed",
  height: "Height",
  weightPerM: "Weight per Length",
  maxPoint: "Max Point Load",
  maxSpread: "Max Spread Load",
  width: "Width",
  profile: "Profile",
  chord: "Chord Width",
  ladderBar: "Ladder Bar Diameter",
  lacing: "Lacing Diameter",
  folding: "Folding",
  highlight: "Highlight",
  interval: "Connection Interval",
  ladderSpacing: "Ladder Bar Spacing",
  direction: "Show Direction",
  diameter: "Diameter",
  totalArc: "Total Arc",
  segmentArc: "Segment Arc",
  ladderArc: "Ladder Spacing Arc",
  lineType: "Line Type",
  ends: "End Marker",
  centreline: "Show Centerline Guide",
  ticks: "Display Ticks As",
  centers: "Centers",
  origin: "Origin",
  tickSize: "Tick Size",
  offset: "Offset",
  size: "Size",
  hoistId: "Hoist ID",
  position: "Hoist Position",
  scale: "Hoist Symbol Scale",
  showLabel: "Show Label",
  measure: "Show Measurement Label",
  measureX: "Measure X",
  measureY: "Measure Y",
  capacity: "Capacity",
  hoistWeight: "Hoist Weight",
  loadId: "Load ID",
  category: "Load Category",
  loadKind: "Load Kind",
  turn: "Label Turn",
  weightMode: "Weight Mode",
  loadWeight: "Load Weight",
  legend: "Legend Entry",
  showName: "Show Name",
  showCategory: "Show Load Category",
  textSize: "Text Size",
} as const;

const DIM = 7;
const NUM = 3;
const TEXT = 4;
const BOOL = 2;

const dim = (name: string, value: number): PluginFieldSpec => ({ name, type: DIM, value });
const num = (name: string, value: number): PluginFieldSpec => ({ name, type: NUM, value });
const text = (name: string, value: string): PluginFieldSpec => ({ name, type: TEXT, value });
const flag = (name: string, value: boolean): PluginFieldSpec => ({ name, type: BOOL, value });

/** the weights and load paths every member and load keeps */
const pathFields = (): PluginFieldSpec[] => [text(F.path, "[]"), flag(F.closed, false)];
const memberLoadFields = (weight: string): PluginFieldSpec[] => [dim(F.height, 6000), text(F.weightPerM, weight), text(F.maxPoint, ""), text(F.maxSpread, "")];

/** a truss section's fields, its defaults as the Truss tool starts with */
const sectionFields = (): PluginFieldSpec[] => [
  text(F.profile, "box"),
  dim(F.width, 290),
  dim(F.chord, 51),
  dim(F.ladderBar, 20),
  dim(F.lacing, 16),
  flag(F.folding, false),
  flag(F.highlight, true),
];

/** the fields of each kind of rigging object, with the defaults its tool starts with */
export function fieldsOf(kind: RigKind): PluginFieldSpec[] {
  const base = [text(F.name, "")];
  switch (kind) {
    case "truss":
      return [...base, ...sectionFields(), dim(F.interval, 3000), dim(F.ladderSpacing, 500), flag(F.direction, false), ...memberLoadFields("8 kg/m"), ...pathFields()];
    case "curved":
      return [...base, ...sectionFields(), dim(F.diameter, 6000), num(F.totalArc, 180), num(F.segmentArc, 45), num(F.ladderArc, 7.5), ...memberLoadFields("8 kg/m"), ...pathFields()];
    case "pipe":
      return [
        ...base,
        text(F.lineType, "double"),
        dim(F.diameter, 48),
        text(F.ends, "both"),
        flag(F.centreline, false),
        flag(F.direction, false),
        text(F.ticks, "none"),
        dim(F.centers, 500),
        text(F.origin, "centre"),
        dim(F.tickSize, 150),
        dim(F.offset, 0),
        ...memberLoadFields("3 kg/m"),
        ...pathFields(),
      ];
    case "hoist":
      return [
        ...base,
        text(F.hoistId, "H1"),
        text(F.position, "up"),
        num(F.scale, 1),
        flag(F.showLabel, true),
        flag(F.measure, false),
        dim(F.measureX, 0),
        dim(F.measureY, 0),
        text(F.capacity, ""),
        text(F.hoistWeight, ""),
      ];
    case "point":
      return [...base, text(F.hoistId, ""), dim(F.size, 300), flag(F.showLabel, true), text(F.capacity, ""), text(F.hoistWeight, "")];
    case "load":
      return [
        ...base,
        text(F.loadId, ""),
        text(F.category, "Light"),
        text(F.loadKind, "point"),
        text(F.turn, "level"),
        text(F.weightMode, "distributed"),
        text(F.loadWeight, "50"),
        text(F.legend, ""),
        flag(F.showName, true),
        flag(F.showCategory, true),
        flag(F.showLabel, true),
        num(F.textSize, 10),
        ...pathFields(),
      ];
  }
}

/** the format name of a kind */
export const nameOf = (kind: RigKind): string => (kind === "truss" ? RIG.truss : kind === "curved" ? RIG.curved : kind === "pipe" ? RIG.pipe : kind === "hoist" ? RIG.hoist : kind === "point" ? RIG.point : RIG.load);

/** the kind a format name is, or undefined */
export function kindOf(name: string): RigKind | undefined {
  return (Object.keys(RIG) as (keyof typeof RIG)[]).find((k) => RIG[k] === name) as RigKind | undefined;
}

/** a path as its JSON text: its points relative to the insertion point, mm */
export function encodePath(points: readonly Pt[]): string {
  return JSON.stringify(points.map((p) => [round(p.x), round(p.y)]));
}

/** a path read back from its text (no points when it isn't one) */
export function decodePath(v: unknown): Pt[] {
  if (typeof v !== "string" || !v) return [];
  try {
    const raw = JSON.parse(v) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((p): Pt[] => (Array.isArray(p) && p.length === 2 && typeof p[0] === "number" && typeof p[1] === "number" ? [{ x: p[0], y: p[1] }] : []));
  } catch {
    return [];
  }
}

/** a number to 1/1000 mm, so a stored path reads back to the same points */
function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const KG_PER_LB = 0.45359237;
const M_PER_FT = 0.3048;
/** a number to 2 decimals, with no trailing zeros */
const short = (n: number): string => String(Number(n.toFixed(2)));

/** a weight as the drawing writes it: "20 kg" or "44.09 lb" */
export const weightText = (kg: number, imperial: boolean): string => (imperial ? `${short(kg / KG_PER_LB)} lb` : `${short(kg)} kg`);
/** a weight per length as the drawing writes it: "8 kg/m" or "5.38 lb/ft" */
export const perLengthText = (kgPerM: number, imperial: boolean): string => (imperial ? `${short((kgPerM * M_PER_FT) / KG_PER_LB)} lb/ft` : `${short(kgPerM)} kg/m`);

/**
 * A weight per length typed as a weight with /m or /ft after it if wished, in kg per metre; null when it isn't
 * one. With no length given, a weight in kg is per metre and one in lb per foot, and a bare number goes by the drawing's units.
 */
export function parsePerLength(text: string, imperial: boolean): number | null {
  const m = /^(.*?)(?:\/\s*(m|ft|'))?\s*$/i.exec(text);
  const kg = parseWeight(m?.[1] ?? "", imperial);
  if (!m || kg === null) return null;
  const perFoot = m[2] ? m[2].toLowerCase() !== "m" : /lb|#/i.test(m[1]!) || (imperial && !/kg/i.test(m[1]!));
  return perFoot ? kg / M_PER_FT : kg;
}

/** a pipe's default weight for its diameter, kg per metre: 3 at 48 mm, in proportion */
export const pipeKgPerM = (diameter: number): number => (3 * diameter) / 48;
/** whether a pipe's weight text is the default for its diameter (not one the user typed) */
export function isDefaultPipeWeight(text: string, diameter: number): boolean {
  const kg = parsePerLength(text, false);
  return kg !== null && Math.abs(kg - pipeKgPerM(diameter)) < 0.01;
}
