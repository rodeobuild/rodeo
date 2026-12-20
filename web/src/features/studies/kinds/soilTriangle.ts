// Soil Texture: the USDA soil texture triangle, its twelve classes coloured by their mix of sand,
// silt and clay, with one soil sample (and any more) plotted on it and named by its class. Sand is
// the bottom left corner, silt the bottom right, clay the top; the grid reads each share along its
// side. Under the scientific look the samples' readings are drawn out to the three sides.

import type { Pt } from "@rodeo.build/vwx";
import { bounds, circle, fill, pen, polygon, polyline, pt, rect, strokes, text, textWidth, type Box, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import type { BuildContext, StudyKind, Values } from "@rodeo.build/site/kind";
import { finish, legend, type LegendRow } from "@rodeo.build/site/kit";
import { ground, mix, tone, type Style } from "@rodeo.build/site/style";

const SQRT3_2 = Math.sqrt(3) / 2;

/** A point of the triangle for a soil of `sand` and `clay` per cent (silt the rest), on a triangle `base` wide. */
export function plotOf(sand: number, clay: number, base = 1): Pt {
  const silt = 100 - sand - clay;
  return pt(base * ((silt + clay / 2) / 100), base * SQRT3_2 * (clay / 100));
}

export interface TextureClass {
  readonly name: string;
  /** the corners as [sand, clay] per cent */
  readonly corners: readonly (readonly [number, number])[];
}

export const CLASSES: readonly TextureClass[] = [
  { name: "Sand", corners: [[100, 0], [85, 0], [90, 10]] },
  { name: "Loamy sand", corners: [[85, 0], [70, 0], [85, 15], [90, 10]] },
  { name: "Sandy loam", corners: [[70, 0], [50, 0], [43, 7], [52, 7], [52, 20], [80, 20], [85, 15]] },
  { name: "Loam", corners: [[52, 7], [43, 7], [23, 27], [45, 27], [52, 20]] },
  { name: "Silt loam", corners: [[50, 0], [20, 0], [8, 12], [0, 12], [0, 27], [23, 27]] },
  { name: "Silt", corners: [[20, 0], [0, 0], [0, 12], [8, 12]] },
  { name: "Sandy clay loam", corners: [[80, 20], [52, 20], [45, 27], [45, 35], [65, 35]] },
  { name: "Clay loam", corners: [[45, 27], [20, 27], [20, 40], [45, 40]] },
  { name: "Silty clay loam", corners: [[20, 27], [0, 27], [0, 40], [20, 40]] },
  { name: "Sandy clay", corners: [[65, 35], [45, 35], [45, 55]] },
  { name: "Silty clay", corners: [[20, 40], [0, 40], [0, 60]] },
  { name: "Clay", corners: [[45, 40], [20, 40], [0, 60], [0, 100], [45, 55]] },
];

/** The USDA class of a soil of `sand` and `clay` per cent (silt is the rest), by the texture rules. */
export function classOf(sand: number, clay: number): string {
  const silt = 100 - sand - clay;
  if (silt + 1.5 * clay < 15) return "Sand";
  if (silt + 2 * clay < 30) return "Loamy sand";
  if ((clay >= 7 && clay < 20 && sand > 52 && silt + 2 * clay >= 30) || (clay < 7 && silt < 50 && silt + 2 * clay >= 30)) return "Sandy loam";
  if (clay >= 7 && clay < 27 && silt >= 28 && silt < 50 && sand <= 52) return "Loam";
  if ((silt >= 50 && clay >= 12 && clay < 27) || (silt >= 50 && silt < 80 && clay < 12)) return "Silt loam";
  if (silt >= 80 && clay < 12) return "Silt";
  if (clay >= 20 && clay < 35 && silt < 28 && sand > 45) return "Sandy clay loam";
  if (clay >= 27 && clay < 40 && sand > 20 && sand <= 45) return "Clay loam";
  if (clay >= 27 && clay < 40 && sand <= 20) return "Silty clay loam";
  if (clay >= 35 && sand > 45) return "Sandy clay";
  if (clay >= 40 && silt >= 40) return "Silty clay";
  if (clay >= 40 && sand <= 45 && silt < 40) return "Clay";
  return "Unclassed";
}

/** A per cent kept within 0 to 100; a value that isn't a number is 0. */
function percent(n: number): number {
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
}

/** A sand and clay pair scaled so that together they are at most 100 per cent. */
export function shares(sand: number, clay: number): { sand: number; clay: number } {
  const s = percent(sand);
  const c = percent(clay);
  const sum = s + c;
  return sum > 100 ? { sand: (s * 100) / sum, clay: (c * 100) / sum } : { sand: s, clay: c };
}

export interface Sample {
  readonly name: string;
  readonly sand: number;
  readonly clay: number;
}

/** The samples a "More" setting names: "Subsoil 25 45; River bank 10 8" (a name, then sand and clay per cent). Parts that don't parse are left out. */
export function parseMore(text: string): Sample[] {
  const out: Sample[] = [];
  for (const part of text.split(";")) {
    const tokens = part.trim().split(/\s+/).filter((t) => t !== "");
    if (tokens.length < 3) continue;
    const clay = Number(tokens[tokens.length - 1]);
    const sand = Number(tokens[tokens.length - 2]);
    const name = tokens.slice(0, -2).join(" ");
    if (!name || !Number.isFinite(sand) || !Number.isFinite(clay)) continue;
    out.push({ name, ...shares(sand, clay) });
  }
  return out;
}

/** The area centre of a polygon given in [sand, clay]. */
export function centroidOf(corners: readonly (readonly [number, number])[]): { sand: number; clay: number } {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < corners.length; i++) {
    const [x0, y0] = corners[i];
    const [x1, y1] = corners[(i + 1) % corners.length];
    const cross = x0 * y1 - x1 * y0;
    a += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  return { sand: cx / (3 * a), clay: cy / (3 * a) };
}

/** The colour of a soil's mix: sand, silt and clay tones blended by their shares. */
function mixColour(st: Style, sand: number, clay: number): string {
  const silt = Math.max(0, 100 - sand - clay);
  const sandC = tone(st.pal, "#e6cf9a");
  const siltC = tone(st.pal, "#b9ad98");
  const clayC = tone(st.pal, "#a0623c");
  const sandSilt = mix(sandC, siltC, sand + silt > 0 ? silt / (sand + silt) : 0);
  return mix(sandSilt, clayC, clay / 100);
}

/** The width of a polygon across the horizontal line at height `y`, between its outermost crossings. */
function chordWidth(poly: readonly Pt[], y: number): number {
  const xs: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (a.y > y !== b.y > y) xs.push(a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y));
  }
  return xs.length < 2 ? 0 : Math.max(...xs) - Math.min(...xs);
}

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const base = ctx.size;
  const P = (s: number, c: number): Pt => plotOf(s, c, base);
  const main = shares(v.num("Sand"), v.num("Clay"));
  const name = v.str("Name").trim() || "Sample";
  const samples: Sample[] = [{ name, ...main }, ...parseMore(v.str("More"))].slice(0, 12);
  const items: Item[] = [];
  const boxes: Box[] = [];
  const overlaps = (b: Box): boolean => boxes.some((o) => b.x0 < o.x1 && o.x0 < b.x1 && b.y0 < o.y1 && o.y0 < b.y1);
  /** adds `group` when its text boxes clear everything placed so far; a group is text and the page-coloured panel behind it */
  const placeGroup = (group: readonly Item[]): boolean => {
    const b = bounds(group);
    if (!b || overlaps(b)) return false;
    boxes.push(b);
    items.push(...group);
    return true;
  };
  const small = st.small;
  const tick = st.text * 0.5;

  // the class regions, each a blend of its sand, silt and clay tones
  if (v.bool("Classes")) {
    for (const cl of CLASSES) {
      const cen = centroidOf(cl.corners);
      items.push(
        polygon(
          cl.corners.map(([s, c]) => P(s, c)),
          { fill: fill(mixColour(st, cen.sand, cen.clay), Math.min(1, 0.35 + 0.6 * st.fills)), pen: st.look === "abstract" ? pen(ground(st.pal), 0.5) : st.thin },
        ),
      );
    }
  }

  // the grid: every 10 per cent (every 20 when not minor), each share one way
  const step = st.minor ? 10 : 20;
  if (st.grid) {
    const segs: (readonly [Pt, Pt])[] = [];
    const ticks: (readonly [Pt, Pt])[] = [];
    for (let k = step; k < 100; k += step) {
      segs.push([P(k, 0), P(k, 100 - k)]);
      segs.push([P(100 - k, k), P(0, k)]);
      segs.push([P(100 - k, 0), P(0, 100 - k)]);
    }
    for (let k = 0; k <= 100; k += step) {
      const b = P(k, 0);
      const l = P(100 - k, k);
      const r = P(0, 100 - k);
      ticks.push([b, pt(b.x, b.y - tick)], [l, pt(l.x - tick, l.y)], [r, pt(r.x + tick, r.y)]);
    }
    items.push(strokes(segs, st.hair));
    items.push(strokes(ticks, st.thin));
  }
  items.push(polygon([P(100, 0), P(0, 0), P(0, 100)], { pen: st.look === "abstract" ? { ...st.line, width: st.line.width * 1.4 } : st.line }));

  // the tick numbers, and the three names of the shares
  if (st.labels) {
    const num = (s: string, p: Pt, align: "centre" | "left" | "right", valign: "top" | "middle"): Item => text(p, s, small * 0.85, st.pal.soft, { align, valign });
    for (let k = 0; k <= 100; k += step) {
      const b = P(k, 0);
      placeGroup([num(String(k), pt(b.x, b.y - tick - small * 0.3), "centre", "top")]);
    }
    for (let k = 0; k <= 100; k += step) {
      const l = P(100 - k, k);
      placeGroup([num(String(k), pt(l.x - tick - small * 0.3, l.y), "right", "middle")]);
    }
    for (let k = 0; k <= 100; k += step) {
      const r = P(0, 100 - k);
      placeGroup([num(String(k), pt(r.x + tick + small * 0.3, r.y), "left", "middle")]);
    }
    {
      const off = small * 4.2;
      const left = P(50, 50);
      const right = P(0, 50);
      placeGroup([text(pt(left.x - 0.866 * off, left.y + 0.5 * off), "Clay %", small, st.pal.soft, { align: "centre", valign: "middle", angle: 60 })]);
      placeGroup([text(pt(right.x + 0.866 * off, right.y + 0.5 * off), "Silt %", small, st.pal.soft, { align: "centre", valign: "middle", angle: -60 })]);
      placeGroup([text(pt(base / 2, -small * 2.6), "Sand %", small, st.pal.soft, { align: "centre", valign: "top" })]);
    }
  }

  // the sample's readings, drawn out to the three sides in the scientific look: parallel to the grid
  const m = P(main.sand, main.clay);
  if (st.numbers) {
    const guide = pen(st.pal.soft, 0.15 * st.weight, { dash: [1.2, 0.9] });
    items.push(polyline([m, P(100 - main.clay, main.clay)], guide));
    items.push(polyline([m, P(main.sand, 0)], guide));
    items.push(polyline([m, P(0, main.sand + main.clay)], guide));
  }

  // the samples: a dot in a ring, and its name on a page-coloured panel beside it
  const colours = [st.pal.second, st.pal.third, st.pal.warm, st.pal.cool];
  const r = Math.max(0.9, st.text * 0.5);
  samples.forEach((sm, i) => {
    const p = P(sm.sand, sm.clay);
    const col = i === 0 ? st.pal.accent : colours[(i - 1) % colours.length];
    items.push(circle(p, r, { fill: fill(col) }));
    items.push(circle(p, r * 1.9, { pen: pen(col, st.thin.width * 1.4) }));
    // keep the class names off each sample's dot and ring
    boxes.push({ x0: p.x - r * 2, y0: p.y - r * 2, x1: p.x + r * 2, y1: p.y + r * 2 });
    if (!st.labels) return;
    const label = (x: number, align: "left" | "right"): Item[] => {
      const w = textWidth(sm.name, small);
      const x0 = align === "left" ? x - small * 0.3 : x - w - small * 0.3;
      const x1 = align === "left" ? x + w + small * 0.3 : x + small * 0.3;
      return [rect(x0, p.y - small * 0.8, x1, p.y + small * 0.8, { fill: fill(ground(st.pal)) }), text(pt(x, p.y), sm.name, small, st.pal.ink, { align, valign: "middle", bold: i === 0 })];
    };
    if (!placeGroup(label(p.x + r * 2.2, "left"))) placeGroup(label(p.x - r * 2.2, "right"));
  });

  // the class names, each at its region's centre, on one line or two; skipped where they don't fit
  if (st.labels) {
    for (const cl of CLASSES) {
      const cen = centroidOf(cl.corners);
      const p = P(cen.sand, cen.clay);
      const chord = chordWidth(cl.corners.map(([s, c]) => P(s, c)), p.y) * 0.85;
      let label = cl.name;
      if (textWidth(label, small) > chord) {
        const cut = label.lastIndexOf(" ");
        if (cut > 0) label = `${label.slice(0, cut)}\n${label.slice(cut + 1)}`;
      }
      const widest = Math.max(...label.split("\n").map((l) => textWidth(l, small)));
      if (widest > chord) continue;
      placeGroup([text(p, label, small, st.pal.ink, { align: "centre", valign: "middle" })]);
    }
  }

  // the samples' legend, to the right of the triangle
  const rows: LegendRow[] = samples.map((sm, i) => {
    const cls = classOf(sm.sand, sm.clay);
    const silt = 100 - sm.sand - sm.clay;
    return {
      label: `${sm.name}: ${cls} — ${Math.round(sm.sand)}% sand, ${Math.round(silt)}% silt, ${Math.round(sm.clay)}% clay`,
      dot: i === 0 ? st.pal.accent : colours[(i - 1) % colours.length],
    };
  });
  items.push(...legend(st, pt(base + st.text * 9, base * 0.85), rows));

  const first = samples[0];
  const notes = [
    `${first.name}: ${classOf(first.sand, first.clay)}, ${Math.round(first.sand)}% sand, ${Math.round(100 - first.sand - first.clay)}% silt, ${Math.round(first.clay)}% clay.`,
    "Sand 0.05 to 2 mm, silt 0.002 to 0.05 mm, clay under 0.002 mm (USDA).",
  ];
  return finish(items, ctx, { title: "Soil Texture", subtitle: "USDA texture classes", notes });
}

export const soilTriangle: StudyKind = {
  name: "Rodeo Soil Texture",
  label: "Soil Texture",
  family: "ground",
  blurb: "A soil's sand, silt and clay on the texture triangle",
  fields: [
    { name: "Name", label: "Sample name", type: "text", value: "Sample", group: "Sample" },
    { name: "Sand", label: "Sand (%)", type: "number", value: 40, min: 0, max: 100, step: 1, group: "Sample" },
    { name: "Clay", label: "Clay (%)", type: "number", value: 20, min: 0, max: 100, step: 1, group: "Sample" },
    { name: "More", label: "More samples (name sand clay; …)", type: "text", value: "", group: "Sample" },
    { name: "Classes", label: "Colour the classes", type: "bool", value: true, group: "Diagram" },
  ],
  size: 130,
  build,
};

registerStudy(soilTriangle);
