// sitePath.ts's redraw of a path modifier, plain data in and out: its figures (the start, end and slope of its profile,
// the chosen profile's index and count), the plan's shapes with their looks, and the quads of its 3D surface. The plan's
// text is made by the caller (the label callback: a length needs the drawing's units, a slope its percentage, a name the
// transverse profile's name), so the same maths serves the editor and the check. One call of site.wasm does the whole
// redraw (module 4, op 415, rust/src/path_plan.rs); sitePathRedrawTs is the TypeScript it is checked against.

import type { NewShape, Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { flatCrosses, flatProfile, flatSections, gridFacesTs, pathGridTs, pathOutlineTs, profileBreaksTs, profileHeightTs, sectionAtTs, sectionsLength, type CrossProfile, type ProfilePoint, type Section } from "./sitePathShapes.ts";
import { wasm } from "./wasm.ts";

/** The kinds of text the plan labels: an elevation (a length), a slope (a ratio), a transverse profile's name. */
export const PATH_LABEL_ELEVATION = 0;
export const PATH_LABEL_SLOPE = 1;
export const PATH_LABEL_NAME = 2;

/** The text of one label: for an elevation or slope its value, for a name the number of the transverse profile. */
export type PathLabel = (kind: number, value: number) => string;

/** A look the plan draws with: a pen (colour, weight in mils, line style), text's colour, or a solid fill. */
export type PathLook =
  | { readonly kind: "pen"; readonly colour: number; readonly mils: number; readonly style: number }
  | { readonly kind: "text"; readonly colour: number }
  | { readonly kind: "solid"; readonly colour: number };

export interface PathRedrawInput {
  readonly sections: readonly Section[];
  readonly profile: readonly ProfilePoint[];
  readonly crosses: readonly CrossProfile[];
  /** the text size in points (the record's, or 8) */
  readonly textPoints: number;
  readonly layerScale: number;
  /** the plug-in's turn in degrees */
  readonly turned: number;
  /** the pen colours: the main one, and the chosen profile's */
  readonly main: number;
  readonly highlight: number;
  /** the centre line's line style: a dashed type's, or 2 */
  readonly dashed: number;
  readonly showLine: boolean;
  readonly showElevation: boolean;
  readonly showNames: boolean;
  readonly showSlopes: boolean;
  readonly arrow: boolean;
  /** the selected profile's index as written (0 when none) */
  readonly selected: number;
  readonly show3d: boolean;
  /** the layer's elevation */
  readonly layerElevation: number;
}

export interface PathFigures {
  readonly start?: number;
  readonly end?: number;
  readonly slope?: number;
  /** the chosen profile's index, kept in range */
  readonly index: number;
  readonly count: number;
}

export interface PathRedraw {
  readonly figures: PathFigures;
  readonly shapes: NewShape[];
  readonly looks: PathLook[];
  /** the 3D surface's quads, when it is shown in 3D and the path is drawn */
  readonly faces: number[][] | null;
}

/** The whole redraw: the module when it's in use, else sitePathRedrawTs. */
export function sitePathRedraw(i: PathRedrawInput, label: PathLabel): PathRedraw {
  const out = wasm.call(415, redrawArgs(i));
  return out === NO_WASM ? sitePathRedrawTs(i, label) : redrawOf(out, label);
}

/** The module's arguments for a redraw (rust/src/path_plan.rs). */
export function redrawArgs(i: PathRedrawInput): unknown[] {
  return [
    flatSections(i.sections),
    flatProfile(i.profile),
    flatCrosses(i.crosses),
    Float64Array.of(i.textPoints, i.layerScale, i.turned, i.main, i.highlight, i.dashed, +i.showLine, +i.showElevation, +i.showNames, +i.showSlopes, +i.arrow, i.selected, +i.show3d, i.layerElevation),
  ];
}

interface RedrawWire {
  readonly fig: Float64Array;
  readonly shapes: NewShape[];
  readonly looks: Float64Array;
  readonly labels: Float64Array;
  readonly faces: Float64Array | null;
}

/** The module's answer, as the redraw's plain data (the labels filled in by `label`). */
export function redrawOf(out: unknown, label: PathLabel): PathRedraw {
  const r = out as RedrawWire;
  const f = r.fig;
  const figures: PathFigures = { ...(f[0] === 1 ? { start: f[1], end: f[2], slope: f[3] } : {}), index: f[4], count: f[5] };
  const shapes = r.shapes;
  for (let k = 0; k < r.labels.length; k += 3) {
    (shapes[r.labels[k]] as { text: string }).text = label(r.labels[k + 1], r.labels[k + 2]);
  }
  const looks: PathLook[] = [];
  for (let k = 0; k < r.looks.length; k += 4) {
    const [type, colour, mils, style] = [r.looks[k], r.looks[k + 1], r.looks[k + 2], r.looks[k + 3]];
    looks.push(type === 0 ? { kind: "pen", colour, mils, style } : type === 1 ? { kind: "text", colour } : { kind: "solid", colour });
  }
  let faces: number[][] | null = null;
  if (r.faces) {
    faces = [];
    for (let k = 0; k < r.faces.length; k += 12) faces.push(Array.from(r.faces.subarray(k, k + 12)));
  }
  return { figures, shapes, looks, faces };
}

/** sitePathRedraw in TypeScript. */
export function sitePathRedrawTs(i: PathRedrawInput, label: PathLabel): PathRedraw {
  const length = sectionsLength(i.sections);
  const [first, last] = [i.profile[0], i.profile[i.profile.length - 1]];
  const index = Math.min(i.crosses.length - 1, Math.max(0, i.selected || 0));
  const figures: PathFigures = {
    ...(first && last ? { start: first.z, end: last.z, slope: length > 0 ? Math.round(((last.z - first.z) / length) * 100000) / 1000 : 0 } : {}),
    index: Math.max(0, index),
    count: i.crosses.length,
  };
  if (i.sections.length < 2) return { figures, shapes: [], looks: [], faces: null };
  const { shapes, looks } = planTs(i, label, Math.max(0, index));
  const faces = i.show3d ? gridFacesTs(pathGridTs(i.sections, i.profile, i.crosses), Math.max(length / 500, 10) - i.layerElevation) : null;
  return { figures, shapes, looks, faces };
}

/** plan(s, p) in sitePath.ts, its shapes and looks in the order it draws them. */
function planTs(i: PathRedrawInput, label: PathLabel, shown: number): { shapes: NewShape[]; looks: PathLook[] } {
  const { sections, profile, crosses } = i;
  const main = i.main;
  const textHeight = i.textPoints * (25.4 / 72) * i.layerScale;
  const shapes: NewShape[] = [];
  const looks: PathLook[] = [];
  const add = (shape: NewShape, look: PathLook): void => {
    shapes.push(shape);
    looks.push(look);
  };
  const upright = (deg: number): number => {
    const world = ((((deg + i.turned + 180) % 360) + 360) % 360) - 180;
    return world > 90 || world <= -90 ? deg + 180 : deg;
  };
  const text = (at: Pt, kind: number, value: number, angle: number, colour: number): void => {
    add({ kind: "text", at, text: label(kind, value), height: textHeight, hAlign: 2, vAlign: 3, angle: upright(angle) } as NewShape, { kind: "text", colour });
  };
  const directionAt = (at: number): { x: number; y: number } => {
    const a = sectionAtTs(sections, Math.max(0, at - 1)).c;
    const b = sectionAtTs(sections, Math.min(sectionsLength(sections), at + 1)).c;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  };
  add({ kind: "polygon", points: pathOutlineTs(sections), closed: true } as NewShape, { kind: "pen", colour: main, mils: 7, style: 2 });
  if (i.showLine) {
    add({ kind: "polygon", points: sections.map((x) => x.c), closed: false } as NewShape, { kind: "pen", colour: main, mils: 5, style: i.dashed });
    const labelled = profileBreaksTs(profile, textHeight * 8);
    for (let k = 0; k < labelled.length; k++) {
      const point = labelled[k];
      const here = sectionAtTs(sections, point.at);
      const d = directionAt(point.at);
      const angle = (Math.atan2(d.y, d.x) * 180) / Math.PI;
      const up = textHeight * 0.9;
      if (i.showElevation) text({ x: here.c.x - d.y * up, y: here.c.y + d.x * up }, PATH_LABEL_ELEVATION, point.z, angle, main);
      const next = labelled[k + 1];
      if (!next || next.at <= point.at) continue;
      const midAt = (point.at + next.at) / 2;
      const mid = sectionAtTs(sections, midAt);
      const m = directionAt(midAt);
      const midAngle = (Math.atan2(m.y, m.x) * 180) / Math.PI;
      if (i.showSlopes) text({ x: mid.c.x - m.y * up, y: mid.c.y + m.x * up }, PATH_LABEL_SLOPE, Math.abs(next.z - point.z) / (next.at - point.at), midAngle, main);
      if (i.showSlopes && i.arrow && next.z !== point.z) {
        // along the line, its head at the low end
        const way = next.z < point.z ? 1 : -1;
        const half = textHeight * 1.5;
        const [from, to] = [{ x: mid.c.x - m.x * way * half + m.y * up, y: mid.c.y - m.y * way * half - m.x * up }, { x: mid.c.x + m.x * way * half + m.y * up, y: mid.c.y + m.y * way * half - m.x * up }];
        const head = textHeight * 0.6;
        add({ kind: "line", a: from, b: to } as NewShape, { kind: "pen", colour: main, mils: 5, style: 2 });
        add({ kind: "polygon", points: [to, { x: to.x - m.x * way * head - m.y * head * 0.4, y: to.y - m.y * way * head + m.x * head * 0.4 }, { x: to.x - m.x * way * head + m.y * head * 0.4, y: to.y - m.y * way * head - m.x * head * 0.4 }], closed: true } as NewShape, { kind: "solid", colour: main });
      }
    }
  }
  crosses.forEach((c, n) => {
    const here = sectionAtTs(sections, c.at);
    const selected = n === shown;
    const look = selected ? i.highlight : main;
    add({ kind: "line", a: here.left, b: here.right } as NewShape, { kind: "pen", colour: look, mils: selected ? 10 : 5, style: 2 });
    const [dx, dy] = [here.left.x - here.right.x, here.left.y - here.right.y];
    const len = Math.hypot(dx, dy) || 1;
    const [ux, uy] = [dx / len, dy / len];
    const angle = (Math.atan2(uy, ux) * 180) / Math.PI;
    if (i.showNames) text({ x: here.left.x + ux * textHeight, y: here.left.y + uy * textHeight }, PATH_LABEL_NAME, n, angle, look);
    const sorted = [...c.points].sort((a, b) => a.off - b.off);
    const z = profileHeightTs(profile, c.at);
    if (i.showElevation) {
      for (const q of sorted) text({ x: here.c.x + ux * q.off - uy * textHeight * 0.9, y: here.c.y + uy * q.off + ux * textHeight * 0.9 }, PATH_LABEL_ELEVATION, z + q.rise, angle, look);
    }
    if (i.showSlopes) {
      for (let k = 0; k + 1 < sorted.length; k++) {
        const [a, b] = [sorted[k], sorted[k + 1]];
        if (b.off <= a.off) continue;
        const off = (a.off + b.off) / 2;
        text({ x: here.c.x + ux * off + uy * textHeight * 0.9, y: here.c.y + uy * off - ux * textHeight * 0.9 }, PATH_LABEL_SLOPE, Math.abs(b.rise - a.rise) / (b.off - a.off), angle, look);
      }
    }
  });
  return { shapes, looks };
}
