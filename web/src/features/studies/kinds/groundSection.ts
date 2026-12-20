// Ground Section: a cross-section through the ground across a site: the surface rising and falling,
// the strata below following it, the water table, and optionally a building's foundation reaching
// into them. One scale both ways, so nothing is exaggerated. The building is context: a plain
// outline, with its footings, basement or piles drawn in concrete where they stand.

import type { Pt } from "@rodeo.build/vwx";
import { circle, fill, line, pen, polygon, polyline, pt, rect, strokes, text, textWidth, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import type { BuildContext, StudyKind, Values } from "@rodeo.build/site/kind";
import { finish } from "@rodeo.build/site/kit";
import { layersOr, layersText, material, materialColors, PRESETS } from "@rodeo.build/site/ground";
import { ground, mix, tone } from "@rodeo.build/site/style";
import { decimalsOf, depthStep, labelCentres, layerOf, layerOutline } from "./soilProfile.ts";
import { boundaryMetres, type Geo } from "@rodeo.build/site/groundSection";
import { sectionFrame } from "@rodeo.build/site/studies/groundSection";
import { startSiteWasm } from "../../../app/siteWasm.ts";

export { boundaryMetres, type Geo };

/** The sampled boundaries on paper in mm (`k` mm a metre), `samples` points each from the left edge to the right; row 0 is the surface and the last the flat base. */
export function boundaryPoints(g: Geo, k: number, samples = 60): Pt[][] {
  const xs = Array.from({ length: samples }, (_, i) => (g.width * i) / (samples - 1));
  return boundaryMetres(g, xs).map((row) => row.map((y, i) => pt(xs[i] * k, y * k)));
}

/** The name of the layer a foundation's toe lies in at the middle of the section, `toeDepth` metres below the ground there; the last layer when it goes deeper than the section. */
export function bearingName(g: Geo, toeDepth: number): string {
  const rows = boundaryMetres(g, [g.width / 2]);
  const toe = rows[0][0] - toeDepth;
  for (let i = 0; i < g.layers.length; i++) if (toe >= rows[i + 1][0]) return g.layers[i].name;
  return g.layers[g.layers.length - 1].name;
}

/** The nice length of the horizontal scale bar for a section `width` metres across: about a quarter of it. */
function barLength(width: number): number {
  const want = Math.max(0.5, width / 4);
  const nice = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  return nice.filter((n) => n <= want).pop() ?? 0.5;
}

function build(v: Values, ctx: BuildContext): Item[] {
  startSiteWasm();
  const st = ctx.style;
  const layers = layersOr(v.str("Layers"));
  const n = layers.length;
  const Wm = v.num("Width");
  const fit = v.pick("Fit") === "fit";
  const k = fit ? ctx.size / Wm : 1000 / (ctx.scale > 0 ? ctx.scale : 1);
  const Wp = Wm * k;
  const g: Geo = { layers, width: Wm, relief: v.num("Relief"), dip: v.num("Dip"), wavy: v.num("Wavy"), seed: v.int("Seed") };
  const bs = boundaryPoints(g, k);
  const base = bs[n][0].y;
  const top = Math.max(...bs[0].map((p) => p.y));
  const spacing = Math.max(2.4, 0.034 * Math.sqrt(Wp * (top - base)));
  const items: Item[] = [];
  // water and its marks: a darker blue than the palette's water, so it shows over the strata's marks
  const waterColour = mix(st.pal.water, st.pal.ink, 0.25);

  // the strata, each one closed polygon
  layers.forEach((layer, i) => items.push(...layerOf(material(layer.material), layerOutline(bs, i), st, i, spacing)));

  // the water table and its mark, the tree, the building and its foundation, and the scales: the geometry from site.wasm
  // (studies/groundSection.ts); the labels, colours and words stay here
  const wt = v.num("WaterTable");
  const total = layers.reduce((a, l) => a + l.thickness, 0);
  const showWater = wt > 0 && wt < total;
  const kind = v.pick("Building") as "none" | "pad" | "basement" | "piles";
  const hasBuilding = kind !== "none";
  const fd = v.num("FoundDepth");
  const s0 = bs[0][0].y;
  const deep = (s0 - base) / k;
  const step = depthStep(deep);
  const barL = barLength(Wm);
  const frame = sectionFrame({ geo: g, total, k, text: st.text, small: st.small, waterTable: wt, building: kind, foundDepth: fd, tree: v.bool("Tree"), base, s0, barLength: barL, depthStep: step });
  if (showWater) {
    items.push(polyline(frame.water, pen(waterColour, 0.35 * st.weight, { dash: [1.4, 1] })));
    items.push(polygon(frame.waterMark.triangle, { fill: fill(waterColour), pen: st.thin }));
    if (st.labels) items.push(text(frame.waterMark.label, "Water table", st.small, st.pal.ink, { align: "centre", valign: "bottom" }));
  }

  // the surface, and the section's edges
  items.push(polyline(bs[0], st.bold));
  items.push(line(bs[0][0], bs[n][0], st.line));
  items.push(line(bs[0][bs[0].length - 1], bs[n][bs[n].length - 1], st.line));
  items.push(line(bs[n][0], bs[n][bs[n].length - 1], st.line));

  // a tree on the surface, well clear of the building; it gives scale
  if (frame.tree) {
    const bark = tone(st.pal, "#6b4a2f");
    const [x0, y0, x1, y1] = frame.tree.trunk;
    items.push(rect(x0, y0, x1, y1, { fill: fill(bark) }));
    items.push(circle(frame.tree.crown.centre, frame.tree.crown.radius, { fill: fill(tone(st.pal, "#4f9d5d"), 0.7) }));
    items.push(strokes(frame.tree.roots, pen(bark, 0.15 * st.weight)));
  }

  // a building: its outline above the ground, and its foundation below it
  if (frame.building) {
    const concrete = materialColors(material("concrete"), st).fill;
    const [ox0, oy0, ox1, oy1] = frame.building.outline;
    items.push(rect(ox0, oy0, ox1, oy1, { pen: st.line, fill: fill(st.pal.light, 0.8) }));
    for (const b of frame.building.blocks) {
      const [x0, y0, x1, y1] = b.r;
      items.push(rect(x0, y0, x1, y1, { pen: st.line, fill: fill(b.tag === 1 ? concrete : ground(st.pal)) }));
    }
    if (st.labels) {
      // the right-most toe, with its name beside it on a small page-coloured panel
      const toe = frame.building.toe;
      const lead = 4;
      items.push(line(toe, pt(toe.x + lead, toe.y), pen(st.pal.ink, 0.15 * st.weight)));
      const label = `Bears on ${bearingName(g, fd)} at ${fd.toFixed(1)} m`;
      const x0 = toe.x + lead;
      const w = textWidth(label, st.small);
      const h = st.small * 1.6;
      items.push(rect(x0, toe.y - h / 2, x0 + w + 1.2, toe.y + h / 2, { fill: fill(ground(st.pal), 0.85) }));
      items.push(text(pt(x0 + 0.6, toe.y), label, st.small, st.pal.ink, { align: "left", valign: "middle" }));
    }
  }

  // scales: a horizontal bar under the section, and a depth scale at the left edge in the scientific look
  if (st.grid) {
    const yb = frame.bar.yb;
    const tk = frame.bar.tick;
    items.push(line(frame.bar.line[0], frame.bar.line[1], st.thin));
    items.push(strokes(frame.bar.ticks, st.thin));
    if (st.labels) {
      const half = barL / 2;
      items.push(text(pt(0, yb - tk - st.small * 0.4), "0", st.small, st.pal.soft, { align: "centre", valign: "top" }));
      items.push(text(pt((barL / 2) * k, yb - tk - st.small * 0.4), `${Number(half.toFixed(2))} m`, st.small, st.pal.soft, { align: "centre", valign: "top" }));
      items.push(text(pt(barL * k, yb - tk - st.small * 0.4), `${Number(barL.toFixed(2))} m`, st.small, st.pal.soft, { align: "centre", valign: "top" }));
    }
    if (st.numbers) {
      const dec = decimalsOf(step);
      for (const t of frame.depth.ticks) items.push(text(t.label, `${t.metres.toFixed(dec)} m`, st.small, st.pal.soft, { align: "right", valign: "middle" }));
      items.push(line(frame.depth.axis[0], frame.depth.axis[1], st.thin));
      items.push(strokes(frame.depth.ticks.map((t) => t.seg), st.thin));
    }
  }

  // the names of the layers at the right edge, each at the middle of the layer there
  if (st.labels) {
    const labelX = Wp + st.text * 2.5;
    const blockH = st.text * 1.4 + st.small * 0.8;
    const mids = layers.map((_, i) => (bs[i][bs[i].length - 1].y + bs[i + 1][bs[i + 1].length - 1].y) / 2);
    const centres = labelCentres(mids, blockH, base);
    layers.forEach((layer, i) => {
      const c = centres[i];
      items.push(line(pt(Wp, mids[i]), pt(labelX - st.text * 0.6, c), st.thin));
      const label = st.numbers ? `${layer.name} · ${layer.thickness.toFixed(1)} m` : layer.name;
      items.push(text(pt(labelX, c), label, st.text, st.pal.ink, { valign: "middle" }));
    });
  }

  const dep = (bs[0][0].y - base) / k;
  const subtitle = `${n} layers across ${Wm} m${fit ? "" : ` · 1:${Math.round(ctx.scale)}`}`;
  const bearing = hasBuilding ? `Foundations bear on ${bearingName(g, v.num("FoundDepth"))} at ${v.num("FoundDepth").toFixed(1)} m.` : "";
  const notes = [
    `Depth ${dep.toFixed(1)} m below the surface at the left edge. ${showWater ? `Water table ${wt.toFixed(1)} m down.` : "No water table shown."}`,
    `Strata dip ${g.dip}°.`,
    ...(bearing ? [bearing] : []),
    "Indicative: not from a survey.",
  ];
  return finish(items, ctx, { title: "Ground Section", subtitle, notes });
}

export const groundSection: StudyKind = {
  name: "Rodeo Ground Section",
  label: "Ground Section",
  family: "ground",
  blurb: "Strata across a site, with what stands on them",
  size: 200,
  fields: [
    { name: "Layers", label: "Layers", type: "layers", value: layersText((PRESETS.find((p) => p.key === "london") ?? PRESETS[0]).layers), group: "Ground" },
    { name: "Width", label: "Width of ground shown (m)", type: "number", value: 30, min: 2, max: 2000, step: 1, group: "Ground" },
    { name: "WaterTable", label: "Water table depth (m, 0 = none)", type: "number", value: 4.5, min: 0, max: 200, step: 0.1, group: "Ground" },
    { name: "Relief", label: "Surface rise and fall (m)", type: "number", value: 1.2, min: 0, max: 30, step: 0.1, group: "Shape" },
    { name: "Dip", label: "Strata dip (°)", type: "number", value: 4, min: -20, max: 20, step: 1, group: "Shape" },
    { name: "Wavy", label: "Uneven boundaries (0 to 1)", type: "number", value: 0.4, min: 0, max: 1, step: 0.05, group: "Shape" },
    { name: "Seed", label: "Variation", type: "integer", value: 1, min: 1, max: 999, group: "Shape" },
    {
      name: "Fit",
      label: "Scale",
      type: "choice",
      value: "fit",
      choices: [
        { value: "fit", label: "Fit the size" },
        { value: "true", label: "At the layer's scale" },
      ],
      group: "Diagram",
    },
    {
      name: "Building",
      label: "Foundations",
      type: "choice",
      value: "none",
      choices: [
        { value: "none", label: "None" },
        { value: "pad", label: "Shallow footings" },
        { value: "basement", label: "Basement" },
        { value: "piles", label: "Piles" },
      ],
      group: "Building",
    },
    { name: "FoundDepth", label: "Foundation depth (m)", type: "number", value: 2.5, min: 0.3, max: 60, step: 0.1, group: "Building" },
    { name: "Tree", label: "A tree", type: "bool", value: true, group: "Diagram" },
  ],
  build,
};

registerStudy(groundSection);
