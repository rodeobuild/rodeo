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
import { classOf, parseMore, plotOf, shares, soilFrame, type Sample } from "@rodeo.build/site/studies/soilTriangle";

// the classes, the texture rules, the shares and the triangle's points come from the package (studies/soilTriangle.ts)
export { CLASSES, centroidOf, chordWidth, classOf, parseMore, plotOf, shares } from "@rodeo.build/site/studies/soilTriangle";
export type { Sample, TextureClass } from "@rodeo.build/site/studies/soilTriangle";

/** The colour of a soil's mix: sand, silt and clay tones blended by their shares. */
function mixColour(st: Style, sand: number, clay: number): string {
  const silt = Math.max(0, 100 - sand - clay);
  const sandC = tone(st.pal, "#e6cf9a");
  const siltC = tone(st.pal, "#b9ad98");
  const clayC = tone(st.pal, "#a0623c");
  const sandSilt = mix(sandC, siltC, sand + silt > 0 ? silt / (sand + silt) : 0);
  return mix(sandSilt, clayC, clay / 100);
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
  // the grid's step, and the classes, grid, ticks and samples' points: one call a frame (the package)
  const step = st.minor ? 10 : 20;
  const frame = soilFrame(base, step, tick, samples);

  // the class regions, each a blend of its sand, silt and clay tones
  if (v.bool("Classes")) {
    for (const cl of frame.classes) {
      items.push(
        polygon(cl.polygon, {
          fill: fill(mixColour(st, cl.sand, cl.clay), Math.min(1, 0.35 + 0.6 * st.fills)),
          pen: st.look === "abstract" ? pen(ground(st.pal), 0.5) : st.thin,
        }),
      );
    }
  }

  // the grid: every 10 per cent (every 20 when not minor), each share one way
  if (st.grid) {
    items.push(strokes(frame.segments, st.hair));
    items.push(strokes(frame.ticks, st.thin));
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
    const p = frame.samples[i]!;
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
    for (const cl of frame.classes) {
      const p = cl.at;
      const chord = cl.chord * 0.85;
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
