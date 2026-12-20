// Check-only: sitePath.ts's plan and redraw as main has them (the editor's own copy cannot load under Node: it imports
// the DOM and its styles). The same code, with the editor's session replaced by sitePathRedraw's plain inputs and the
// pens and fills written as the app's pen() and solid() write them (without the drawing's attributes). Frozen at
// 50ea3e873; the app never imports this file. sitePathRedrawWasm.check.ts holds the Rust and the TypeScript to it.

import { gridFaces, pathGrid, pathOutline, profileBreaks, profileHeight, sectionAt, sectionsLength, type CrossProfile, type ProfilePoint, type Section } from "./sitePathShapes.ts";
import type { PathLabel, PathRedrawInput } from "./sitePathRedraw.ts";

const pen = (colour: number, mils: number, lineStyle = 2) => ({ fillPattern: 0, lineStyle, lineWeight: mils, penFore: colour });
const solid = (colour: number, opacity = 100) => ({ fillPattern: 1, fillFore: colour, fillBack: colour, fillOpacity: opacity, lineStyle: 0 });

export interface MainRedraw {
  readonly figures: Record<string, number>;
  readonly shapes: Record<string, unknown>[];
  readonly looks: Record<string, unknown>[];
  readonly faces: number[][] | null;
}

/** main's plan(s, p): the shapes and their looks, in the order it draws them. */
function planMain(i: PathRedrawInput, selected: number, label: PathLabel): { shapes: Record<string, unknown>[]; looks: Record<string, unknown>[] } {
  const sections: readonly Section[] = i.sections;
  const profile: readonly ProfilePoint[] = i.profile;
  const crosses: readonly CrossProfile[] = i.crosses;
  const main = i.main;
  const textHeight = i.textPoints * (25.4 / 72) * i.layerScale;
  const turned = i.turned;
  const shapes: Record<string, unknown>[] = [];
  const looks: Record<string, unknown>[] = [];
  const add = (shape: Record<string, unknown>, look: Record<string, unknown>): void => {
    shapes.push(shape);
    looks.push(look);
  };
  const upright = (deg: number): number => {
    const world = (((deg + turned + 180) % 360) + 360) % 360 - 180;
    return world > 90 || world <= -90 ? deg + 180 : deg;
  };
  const text = (at: { x: number; y: number }, kind: number, value: number, angle: number, colourIndex = main): void =>
    add({ kind: "text", at, text: label(kind, value), height: textHeight, hAlign: 2, vAlign: 3, angle: upright(angle) }, { fillPattern: 0, penFore: colourIndex });
  const directionAt = (at: number): { x: number; y: number } => {
    const [a, b] = [sectionAt(sections, Math.max(0, at - 1)).c, sectionAt(sections, Math.min(sectionsLength(sections), at + 1)).c];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  };
  add({ kind: "polygon", points: pathOutline(sections), closed: true }, pen(main, 7));
  if (i.showLine) {
    add({ kind: "polygon", points: sections.map((x) => x.c), closed: false }, pen(main, 5, i.dashed));
    const labelled = profileBreaks(profile, textHeight * 8);
    for (let k = 0; k < labelled.length; k++) {
      const point = labelled[k];
      const here = sectionAt(sections, point.at);
      const d = directionAt(point.at);
      const angle = (Math.atan2(d.y, d.x) * 180) / Math.PI;
      const up = textHeight * 0.9;
      if (i.showElevation) text({ x: here.c.x - d.y * up, y: here.c.y + d.x * up }, 0, point.z, angle);
      const next = labelled[k + 1];
      if (!next || next.at <= point.at) continue;
      const midAt = (point.at + next.at) / 2;
      const mid = sectionAt(sections, midAt);
      const m = directionAt(midAt);
      const midAngle = (Math.atan2(m.y, m.x) * 180) / Math.PI;
      if (i.showSlopes) text({ x: mid.c.x - m.y * up, y: mid.c.y + m.x * up }, 1, Math.abs(next.z - point.z) / (next.at - point.at), midAngle);
      if (i.showSlopes && i.arrow && next.z !== point.z) {
        const way = next.z < point.z ? 1 : -1;
        const half = textHeight * 1.5;
        const [from, to] = [{ x: mid.c.x - m.x * way * half + m.y * up, y: mid.c.y - m.y * way * half - m.x * up }, { x: mid.c.x + m.x * way * half + m.y * up, y: mid.c.y + m.y * way * half - m.x * up }];
        const head = textHeight * 0.6;
        add({ kind: "line", a: from, b: to }, pen(main, 5));
        add({ kind: "polygon", points: [to, { x: to.x - m.x * way * head - m.y * head * 0.4, y: to.y - m.y * way * head + m.x * head * 0.4 }, { x: to.x - m.x * way * head + m.y * head * 0.4, y: to.y - m.y * way * head - m.x * head * 0.4 }], closed: true }, solid(main));
      }
    }
  }
  crosses.forEach((c, n) => {
    const here = sectionAt(sections, c.at);
    const look = n === selected ? i.highlight : main;
    add({ kind: "line", a: here.left, b: here.right }, pen(look, n === selected ? 10 : 5));
    const [dx, dy] = [here.left.x - here.right.x, here.left.y - here.right.y];
    const len = Math.hypot(dx, dy) || 1;
    const [ux, uy] = [dx / len, dy / len];
    const angle = (Math.atan2(uy, ux) * 180) / Math.PI;
    if (i.showNames) text({ x: here.left.x + ux * textHeight, y: here.left.y + uy * textHeight }, 2, n, angle, look);
    const sorted = [...c.points].sort((a, b) => a.off - b.off);
    const z = profileHeight(profile, c.at);
    if (i.showElevation) {
      for (const q of sorted) text({ x: here.c.x + ux * q.off - uy * textHeight * 0.9, y: here.c.y + uy * q.off + ux * textHeight * 0.9 }, 0, z + q.rise, angle, look);
    }
    if (i.showSlopes) {
      for (let k = 0; k + 1 < sorted.length; k++) {
        const [a, b] = [sorted[k], sorted[k + 1]];
        if (b.off <= a.off) continue;
        const off = (a.off + b.off) / 2;
        text({ x: here.c.x + ux * off + uy * textHeight * 0.9, y: here.c.y + uy * off - ux * textHeight * 0.9 }, 1, Math.abs(b.rise - a.rise) / (b.off - a.off), angle, look);
      }
    }
  });
  return { shapes, looks };
}

/** main's redraw(s, id): the figures it writes, then the plan and the 3D surface it draws. */
export function redrawMain(i: PathRedrawInput, label: PathLabel): MainRedraw {
  const length = sectionsLength(i.sections);
  const figures: Record<string, number> = {};
  const profile = i.profile;
  const crosses = i.crosses;
  const [first, last] = [profile[0], profile[profile.length - 1]];
  if (first && last) {
    figures.start = first.z;
    figures.end = last.z;
    figures.slope = length > 0 ? Math.round(((last.z - first.z) / length) * 100000) / 1000 : 0;
  }
  const index = Math.min(crosses.length - 1, Math.max(0, i.selected || 0));
  figures.index = Math.max(0, index);
  figures.count = crosses.length;
  if (i.sections.length < 2) return { figures, shapes: [], looks: [], faces: null };
  // the plan reads the index the record now holds, the clamped one
  const { shapes, looks } = planMain(i, Math.max(0, index), label);
  const faces = i.show3d ? gridFaces(pathGrid(i.sections, profile, crosses), Math.max(length / 500, 10) - i.layerElevation) : null;
  return { figures, shapes, looks, faces };
}
