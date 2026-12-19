// Tide Levels: a section through a shore with the tide's levels on it, where the sea reaches at the
// mean high and low waters of springs and neaps, at mean sea level and at chart datum, and, when
// asked, a design level with a storm surge and a sea level rise added. Three shores: a sloping beach,
// a sea wall, and a mudflat with a saltmarsh. Land is on the left, the sea on the right. The levels
// follow from the two ranges given (tide.ts), so they are what a coastal designer checks first.

import type { Pt } from "@rodeo.build/vwx";
import { ellipse, fill, line, pen, polygon, polyline, pt, rect, strokes, text, textWidth, type Item, type Pen } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import { type BuildContext, type FieldDef, type StudyKind, type Values } from "@rodeo.build/site/kind";
import { bracket, finish } from "@rodeo.build/site/kit";
import { material, materialColors, patternMarks } from "@rodeo.build/site/ground";
import { defaultMeanLevel, tideLevels, type TideLevels, type TideModel } from "@rodeo.build/astro/tide";

export type ShoreKind = "beach" | "wall" | "estuary";

/** The vertical exaggerations tried, smallest first, when a section is flatter than 1 in 4. */
const EXAGGERATIONS: readonly number[] = [2, 3, 5, 10];

const LEVEL_NAMES: Readonly<Record<string, string>> = {
  MHWS: "Mean high water springs",
  MHWN: "Mean high water neaps",
  MSL: "Mean sea level",
  MLWN: "Mean low water neaps",
  MLWS: "Mean low water springs",
};

/** The tide settings every tide study shares. */
function tideFields(): FieldDef[] {
  return [
    { name: "SpringRange", label: "Spring range (m)", type: "number", value: 4.8, min: 0.1, max: 16, step: 0.1, group: "Tide" },
    { name: "NeapRange", label: "Neap range (m)", type: "number", value: 2.2, min: 0.05, max: 16, step: 0.1, group: "Tide" },
    { name: "MeanLevel", label: "Mean sea level above datum (m, 0 = automatic)", type: "number", value: 0, min: 0, max: 20, step: 0.05, group: "Tide" },
  ];
}

/** The five standard levels the settings give. The levels follow from the ranges alone, so the tide's other settings do not enter. */
export function levelsOf(v: Values): TideLevels {
  const springRange = v.num("SpringRange");
  const meanSet = v.num("MeanLevel");
  const model: TideModel = {
    springRange,
    neapRange: Math.min(v.num("NeapRange"), springRange),
    lag: 0,
    age: 0,
    diurnal: 0,
    meanLevel: meanSet > 0 ? meanSet : defaultMeanLevel(springRange),
  };
  return tideLevels(model);
}

/** The shore's ground as a profile, in metres: x from the land's edge seaward, z above chart datum. */
export interface Shore {
  readonly kind: ShoreKind;
  readonly profile: readonly Pt[];
  readonly levels: TideLevels;
  /** the top of the shore, metres above datum (the bank or the crest) */
  readonly crest: number;
  /** the section's lowest and highest metres above datum */
  readonly bottom: number;
  readonly top: number;
  /** the section's width, metres */
  readonly width: number;
  /** the wall's face, metres from the land's edge (a sea wall only) */
  readonly wallX: number;
  /** paper mm per metre across, and per metre up (the up scale is the across scale times the exaggeration) */
  readonly across: number;
  readonly up: number;
  readonly exaggeration: number;
}

/** Where the ground's line crosses a level, metres from the land's edge: the first crossing from the land, or the far edge when it never does. */
export function crossing(profile: readonly Pt[], level: number): number {
  if (level >= profile[0].y) return profile[0].x;
  for (let i = 0; i + 1 < profile.length; i++) {
    const a = profile[i];
    const b = profile[i + 1];
    if (a.y >= level && b.y < level) return a.x + ((a.y - level) / (a.y - b.y)) * (b.x - a.x);
  }
  return profile[profile.length - 1].x;
}

/** The ground's height at `x` metres from the land's edge. */
export function heightAt(profile: readonly Pt[], x: number): number {
  if (x <= profile[0].x) return profile[0].y;
  for (let i = 0; i + 1 < profile.length; i++) {
    const a = profile[i];
    const b = profile[i + 1];
    if (x <= b.x) return b.x === a.x ? b.y : a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
  }
  return profile[profile.length - 1].y;
}

/** The design level: MHWS with the surge and the sea level rise added; null when neither is asked for. */
export function designLevel(lv: TideLevels, surge: number, rise: number): number | null {
  return surge + rise > 0 ? lv.mhws + surge + rise : null;
}

/** The shore a setting describes, drawn to `size` mm across: its ground, its scales and its vertical exaggeration. */
export function shoreOf(v: Values, size: number): Shore {
  const lv = levelsOf(v);
  const kind = v.pick("Shore") as ShoreKind;
  const slope = v.num("Slope");
  const crestSet = v.num("Crest");
  // the automatic top of the shore: MHWS and 2.2 m, up to the next half metre
  const crest0 = Math.max(crestSet > 0 ? crestSet : Math.ceil((lv.mhws + 2.2) * 2) / 2, lv.msl + 0.5);
  const bottom = lv.mlws - 1.5;
  let profile: Pt[];
  let width: number;
  let wallX = 0;
  let crest = crest0;
  if (kind === "wall") {
    // flat ground, a wall face at 40% of the width down to a bed 1 m below MLWS, then a gently sloping bed
    width = 2.5 * (crest0 - bottom);
    wallX = 0.4 * width;
    const bed = lv.mlws - 1;
    profile = [pt(0, crest0), pt(wallX, crest0), pt(wallX, bed), pt(width, bottom)];
  } else if (kind === "estuary") {
    // a bank, a short slope to a saltmarsh at MHWN + 0.3 m, a 0.4 m step to a mudflat, and a channel below MLWS
    width = 10 * (crest0 - bottom);
    const marsh = lv.mhwn + 0.3;
    crest = Math.max(crest0, marsh + 0.5);
    const w = width;
    profile = [pt(0, crest), pt(0.1 * w, crest), pt(0.25 * w, marsh), pt(0.6 * w, marsh), pt(0.6 * w, marsh - 0.4), pt(0.85 * w, lv.mlws - 1.2), pt(w, bottom)];
  } else {
    // flat ground at the crest for 15% of the width, then down at 1 in the slope past MLWS
    width = ((crest0 - bottom) * slope) / 0.85;
    profile = [pt(0, crest0), pt(0.15 * width, crest0), pt(width, bottom)];
  }
  const top = crest + 1.5;
  // one scale both ways, unless the section would be flatter than 1 in 4: then the height is exaggerated by a whole factor
  const ratio = (top - bottom) / width;
  const exaggeration = ratio < 0.25 ? (EXAGGERATIONS.find((e) => ratio * e >= 0.25) ?? 10) : 1;
  const across = size / width;
  return { kind, profile, levels: lv, crest, bottom, top, width, wallX, across, up: across * exaggeration, exaggeration };
}

/** The five levels on paper: each one's paper y, and the paper x where the ground crosses it. */
export function levelsOnPaper(shore: Shore): { readonly key: string; readonly value: number; readonly y: number; readonly x0: number }[] {
  const lv = shore.levels;
  const rows: [string, number][] = [
    ["MHWS", lv.mhws],
    ["MHWN", lv.mhwn],
    ["MSL", lv.msl],
    ["MLWN", lv.mlwn],
    ["MLWS", lv.mlws],
  ];
  return rows.map(([key, value]) => ({ key, value, y: (value - shore.bottom) * shore.up, x0: crossing(shore.profile, value) * shore.across }));
}

/** The ground's outline between two levels, metres, for a band of water: from the upper level's crossing out to the far edge, down to the lower level and back along the ground. */
function bandOf(profile: readonly Pt[], hi: number, lo: number, width: number): Pt[] {
  const xh = crossing(profile, hi);
  const xl = crossing(profile, lo);
  const inner = profile.filter((p) => p.x > xh && p.x < xl).reverse();
  return [pt(xh, hi), pt(width, hi), pt(width, lo), pt(xl, lo), ...inner.map((p) => pt(p.x, p.y))];
}

/** The sea's outline above a level, metres: from the level's crossing out to the far edge and back along the ground. */
function seaOf(profile: readonly Pt[], level: number, width: number): Pt[] {
  const xm = crossing(profile, level);
  const inner = profile.filter((p) => p.x > xm).reverse();
  return [pt(xm, level), pt(width, level), ...inner.map((p) => pt(p.x, p.y))];
}

/** Heights pushed apart, top down, so that no two are nearer than `gap`. */
function spreadY(ys: readonly number[], gap: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => b.y - a.y);
  const out = new Array<number>(ys.length);
  let prev = Infinity;
  for (const { y, i } of order) {
    const v = Math.min(y, prev - gap);
    out[i] = v;
    prev = v;
  }
  return out;
}

/** A number as a short string: 4.8, 2.2, 0.3. */
function num(x: number): string {
  return String(Number(x.toFixed(2)));
}

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const shore = shoreOf(v, ctx.size);
  const { profile, levels: lv, width: W, bottom, top, across: sh, up: sv, kind, crest } = shore;
  const X = (x: number): number => x * sh;
  const Y = (z: number): number => (z - bottom) * sv;
  const toPaper = (p: Pt): Pt => pt(X(p.x), Y(p.y));
  const right = X(W);
  const slope = v.num("Slope");
  const surge = v.num("Surge");
  const rise = v.num("Rise");
  const design = designLevel(lv, surge, rise);
  const items: Item[] = [];

  // the ground below the profile, in the shore's material and its marks (not in the abstract look)
  const outline = [...profile.map(toPaper), pt(right, Y(bottom)), pt(0, Y(bottom))];
  const mat = kind === "beach" ? material("sand") : kind === "wall" ? material("fill") : material("clay");
  items.push(polygon(outline, { fill: fill(materialColors(mat, st).fill, st.look === "scientific" ? 0.82 : 1) }));
  if (st.look !== "abstract") items.push(...patternMarks(mat, outline, st, 1));
  if (kind === "wall") {
    const t = 0.05 * W;
    items.push(rect(X(shore.wallX - t), Y(lv.mlws - 1), X(shore.wallX), Y(crest), { fill: fill(materialColors(material("concrete"), st).fill), pen: st.thin }));
  }

  // the sea: the spring range's band lighter, the neap range's stronger, and the sea up to mean sea level
  if (kind === "wall") {
    // in front of the wall each band is a plain rectangle, from the face to the right edge, and the sea runs from the bed up to mean sea level
    const face = X(shore.wallX);
    items.push(rect(face, Y(lv.mlws), right, Y(lv.mhws), { fill: fill(st.pal.water, 0.3 * st.fills) }));
    items.push(rect(face, Y(lv.mlwn), right, Y(lv.mhwn), { fill: fill(st.pal.water, 0.5 * st.fills) }));
    const bed = lv.mlws - 1;
    items.push(polygon([pt(face, Y(lv.msl)), pt(right, Y(lv.msl)), pt(right, Y(bottom)), pt(face, Y(bed))], { fill: fill(st.pal.water, 0.8 * st.fills) }));
  } else {
    items.push(polygon(bandOf(profile, lv.mhws, lv.mlws, W).map(toPaper), { fill: fill(st.pal.water, 0.3 * st.fills) }));
    items.push(polygon(bandOf(profile, lv.mhwn, lv.mlwn, W).map(toPaper), { fill: fill(st.pal.water, 0.5 * st.fills) }));
    items.push(polygon(seaOf(profile, lv.msl, W).map(toPaper), { fill: fill(st.pal.water, 0.8 * st.fills) }));
  }
  items.push(polyline(profile.map(toPaper), st.bold));

  // the five levels, each from the ground out to the far edge
  const dashed: Pen = { ...st.thin, dash: [1.5, 1] };
  const penOf: Record<string, Pen> = { MHWS: st.thin, MHWN: dashed, MSL: st.line, MLWN: dashed, MLWS: st.thin };
  const levels = levelsOnPaper(shore);
  for (const l of levels) items.push(line(pt(l.x0, l.y), pt(right, l.y), penOf[l.key]));
  if (design !== null) items.push(line(pt(X(crossing(profile, design)), Y(design)), pt(right, Y(design)), st.data));
  const datum = 0 > bottom && 0 < top;
  if (datum) items.push(line(pt(X(crossing(profile, 0)), Y(0)), pt(right, Y(0)), { ...st.thin, dash: [0.6, 0.8] }));

  // the names, at the right and outside the section; a label pushed off its level gets a short leader
  const rows: { target: number; text: string }[] = levels.map((l) => ({
    target: l.y,
    text: st.numbers ? `${l.key}  ${LEVEL_NAMES[l.key]}  ${l.value.toFixed(2)} m` : `${l.key} ${l.value.toFixed(2)} m`,
  }));
  if (design !== null) {
    rows.push({ target: Y(design), text: st.numbers ? `Design level ${design.toFixed(2)} m (MHWS + ${surge.toFixed(2)} surge + ${rise.toFixed(2)} rise)` : `Design level ${design.toFixed(2)} m` });
  }
  if (datum) rows.push({ target: Y(0), text: "Chart datum 0.00 m" });
  if (st.labels) {
    const ys = spreadY(rows.map((r) => r.target), st.small * 1.5);
    rows.forEach((r, i) => {
      if (Math.abs(ys[i] - r.target) > 0.05) items.push(line(pt(right + st.small * 0.2, r.target), pt(right + st.small * 0.6, ys[i]), st.thin));
      items.push(text(pt(right + st.small * 0.8, ys[i]), r.text, st.small, st.pal.soft, { valign: "middle" }));
    });
    // the two ranges as brackets beyond the names
    const reach = Math.max(0, ...rows.map((r) => textWidth(r.text, st.small))) + st.small * 0.8;
    const bx = right + reach + st.text * 1.5;
    const neapText = `Neap range ${(lv.mhwn - lv.mlwn).toFixed(2)} m`;
    items.push(...bracket(st, pt(bx, Y(lv.mlwn)), pt(bx, Y(lv.mhwn)), neapText, -1));
    const bx2 = bx + textWidth(neapText, st.small) + st.text * 2.4;
    items.push(...bracket(st, pt(bx2, Y(lv.mlws)), pt(bx2, Y(lv.mhws)), `Spring range ${(lv.mhws - lv.mlws).toFixed(2)} m`, -1));
  }

  // the shore's zones, named just above the ground in the middle of each (where the zone is wide enough)
  if (st.labels && kind !== "wall") {
    // each zone: its name, its ground from x1 to x2 metres, and the levels above and below it (null for none)
    const zoneList: [string, number, number, number | null, number | null][] = [
      ["Splash zone", 0, crossing(profile, lv.mhws), null, lv.mhws],
      ["Upper shore", crossing(profile, lv.mhws), crossing(profile, lv.mhwn), lv.mhws, lv.mhwn],
      ["Middle shore", crossing(profile, lv.mhwn), crossing(profile, lv.mlwn), lv.mhwn, lv.mlwn],
      ["Lower shore", crossing(profile, lv.mlwn), crossing(profile, lv.mlws), lv.mlwn, lv.mlws],
      ["Always under water", crossing(profile, lv.mlws), W, lv.mlws, null],
    ];
    // every level line on paper, its height and where it starts: a zone's name never sits on one
    const lineRows = [
      ...levels.map((l) => ({ y: l.y, x0: l.x0 })),
      ...(design === null ? [] : [{ y: Y(design), x0: X(crossing(profile, design)) }]),
      ...(datum ? [{ y: Y(0), x0: X(crossing(profile, 0)) }] : []),
    ];
    const onLine = (yLow: number, yHigh: number, xEnd: number): boolean => lineRows.some((l) => l.y >= yLow - st.small * 0.2 && l.y <= yHigh + st.small * 0.2 && l.x0 < xEnd);
    for (const [name, x1, x2, upper, lower] of zoneList) {
      const w = textWidth(name, st.small);
      if ((x2 - x1) * sh < w * 1.1) continue;
      // first choice: just above the ground in the middle of the zone
      const mid = (x1 + x2) / 2;
      const half = w / 2 / sh;
      const z = Math.max(heightAt(profile, mid - half), heightAt(profile, mid + half), heightAt(profile, mid));
      const base = Y(z) + st.small * 0.6;
      if (!onLine(base, base + st.small * 1.3, X(mid) + w / 2)) {
        items.push(text(pt(X(mid), base), name, st.small, st.pal.ink, { align: "centre", valign: "bottom" }));
        continue;
      }
      // else, beside the ground where the zone's lower level meets it, between its two levels
      if (upper !== null && lower !== null && (Y(upper) - Y(lower)) > st.small * 2.4) {
        const yc = (Y(upper) + Y(lower)) / 2;
        const xl = X(x2) + st.small * 0.6;
        if (!onLine(yc - st.small * 0.65, yc + st.small * 0.65, xl + w)) items.push(text(pt(xl, yc), name, st.small, st.pal.ink, { align: "left", valign: "middle" }));
      }
    }
  }

  // the height scale on the left, in metres above chart datum
  if (st.grid) {
    const axisX = -st.text * 2;
    const tick = st.text * 0.5;
    const step = top - bottom < 6 ? 0.5 : 1;
    const marks: number[] = [];
    for (let n = Math.ceil(bottom / step); n * step <= top + 1e-9; n++) marks.push(n * step);
    items.push(line(pt(axisX, Y(bottom)), pt(axisX, Y(top)), st.thin));
    const labelOf = (m: number): string => (step < 1 ? m.toFixed(1) : m.toFixed(0));
    const widest = Math.max(0, ...marks.map((m) => textWidth(labelOf(m), st.small)));
    for (const m of marks) {
      items.push(line(pt(axisX - tick, Y(m)), pt(axisX, Y(m)), st.thin));
      if (st.numbers) items.push(text(pt(axisX - tick - st.small * 0.5, Y(m)), labelOf(m), st.small, st.pal.soft, { align: "right", valign: "middle" }));
    }
    if (st.labels) items.push(text(pt(axisX - tick - widest - st.small * 1.6, (Y(bottom) + Y(top)) / 2), "m above chart datum", st.small, st.pal.soft, { align: "centre", valign: "bottom", angle: 90 }));
  }

  // a person of 1.75 m on the top of the shore: at the section's scale, or, when the height is exaggerated, at the vertical scale in width too
  const figure = v.bool("Figure") && st.labels;
  if (figure) {
    const fx = (kind === "beach" ? 0.07 : kind === "wall" ? 0.2 : 0.05) * W;
    const z0 = heightAt(profile, fx);
    const x = X(fx);
    const across = shore.exaggeration > 1 ? sv : sh;
    const at = (dx: number, dz: number): Pt => pt(x + dx * across, Y(z0) + dz * sv);
    items.push(ellipse(at(0, 1.63), 0.12 * across, 0.12 * sv, { fill: fill(st.pal.ink) }));
    items.push(strokes([[at(0, 0.85), at(0, 1.5)], [at(0, 0.85), at(-0.15, 0)], [at(0, 0.85), at(0.15, 0)], [at(0, 1.35), at(-0.3, 0.95)], [at(0, 1.35), at(0.3, 0.95)]], pen(st.pal.ink, 0.3 * st.weight)));
  }

  // the notes: the levels, the beach's width uncovered, the design level, the exaggeration, and where the levels come from
  const slopeNote = kind === "beach" ? [`Beach uncovered between MLWS and MHWS: ${((lv.mhws - lv.mlws) * slope).toFixed(1)} m at 1 in ${slope} (range × slope).`] : [];
  const designNote = design === null ? [] : [`Design level ${design.toFixed(2)} m = MHWS ${lv.mhws.toFixed(2)} + surge ${surge.toFixed(2)} + rise ${rise.toFixed(2)}${design > crest ? `. The design level is ${(design - crest).toFixed(2)} m above the top of the shore.` : "."}`];
  const exaggerationNote = shore.exaggeration > 1 ? [`Vertical scale exaggerated ×${shore.exaggeration}.${figure ? " The person is drawn at the vertical scale." : ""}`] : [];
  const subtitleShore = kind === "beach" ? `Sloping beach, 1 in ${slope}` : kind === "wall" ? "Sea wall" : "Mudflat and saltmarsh";
  const notes = [
    `Levels above chart datum: MHWS ${lv.mhws.toFixed(2)} m, MHWN ${lv.mhwn.toFixed(2)} m, MSL ${lv.msl.toFixed(2)} m, MLWN ${lv.mlwn.toFixed(2)} m, MLWS ${lv.mlws.toFixed(2)} m.`,
    ...slopeNote,
    ...designNote,
    ...exaggerationNote,
    "Levels follow from the ranges given: check them against the local tide tables.",
  ];
  return finish(items, ctx, { title: "Tide Levels", subtitle: `${subtitleShore} · springs ${num(v.num("SpringRange"))} m, neaps ${num(v.num("NeapRange"))} m`, notes });
}

export const tideLevelsKind: StudyKind = {
  name: "Rodeo Tide Levels",
  label: "Tide Levels",
  family: "moon",
  blurb: "A shore in section with its tide levels",
  size: 180,
  fields: [
    ...tideFields(),
    { name: "Shore", label: "Shore", type: "choice", value: "beach", choices: [{ value: "beach", label: "Sloping beach" }, { value: "wall", label: "Sea wall" }, { value: "estuary", label: "Mudflat and saltmarsh" }], group: "Shore" },
    { name: "Slope", label: "Beach slope (1 in …)", type: "number", value: 12, min: 2, max: 100, step: 1, group: "Shore" },
    { name: "Crest", label: "Top of the shore above datum (m, 0 = automatic)", type: "number", value: 0, min: 0, max: 30, step: 0.1, group: "Shore" },
    { name: "Figure", label: "Show a person for scale", type: "bool", value: true, group: "Shore" },
    { name: "Surge", label: "Storm surge allowance (m)", type: "number", value: 0, min: 0, max: 6, step: 0.1, group: "Design level" },
    { name: "Rise", label: "Sea level rise allowance (m)", type: "number", value: 0, min: 0, max: 5, step: 0.05, group: "Design level" },
  ],
  build,
};

registerStudy(tideLevelsKind);
