// Ground Section: a cross-section through the ground across a site: the surface rising and falling,
// the strata below following it, the water table, and optionally a building's foundation reaching
// into them. One scale both ways, so nothing is exaggerated. The building is context: a plain
// outline, with its footings, basement or piles drawn in concrete where they stand.

import type { Pt } from "@rodeo.build/vwx";
import { circle, fill, line, pen, polygon, polyline, pt, rect, strokes, text, textWidth, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import type { BuildContext, StudyKind, Values } from "@rodeo.build/site/kind";
import { finish } from "@rodeo.build/site/kit";
import { layersOr, layersText, material, materialColors, PRESETS, type GroundLayer } from "@rodeo.build/site/ground";
import { ground, mix, tone } from "@rodeo.build/site/style";
import { decimalsOf, depthStep, labelCentres, layerOf, layerOutline, unit } from "./soilProfile.ts";

type Seg = readonly [Pt, Pt];

const TWO_PI = 2 * Math.PI;

/** A ground section's shape: its layers, its width in metres, the surface's rise and fall, the strata's dip, the unevenness and the variation. */
export interface Geo {
  readonly layers: readonly GroundLayer[];
  readonly width: number;
  readonly relief: number;
  readonly dip: number;
  readonly wavy: number;
  readonly seed: number;
}

/** The ground surface in metres above the section's base reference, at x metres from the left edge. */
function surfaceAt(g: Geo, x: number): number {
  const u = x / g.width;
  const p1 = unit(g.seed, 11);
  const p2 = unit(g.seed, 12);
  const f = 0.6 * Math.sin(TWO_PI * (u + p1)) + 0.4 * Math.sin(TWO_PI * (2.2 * u + p2));
  return g.relief * (0.5 + 0.5 * f);
}

/**
 * The boundaries of the strata in metres at each x: row 0 is the surface, the rows between are the
 * boundaries under each layer (lowered by the layers' thickness, tilted by the dip and undulating),
 * pinched so that each stays at least 12% of the layer above below the one above it, and the last
 * row is a flat base under the lowest point of the last boundary.
 */
export function boundaryMetres(g: Geo, xs: readonly number[]): number[][] {
  const n = g.layers.length;
  const t = g.layers.map((l) => l.thickness);
  const cum = [0];
  for (const v of t) cum.push(cum[cum.length - 1] + v);
  const rows: number[][] = [xs.map((x) => surfaceAt(g, x))];
  const tilt = Math.tan((g.dip * Math.PI) / 180);
  for (let k = 1; k < n; k++) {
    const p1 = unit(g.seed, 30 + k);
    const p2 = unit(g.seed, 60 + k);
    const amp = g.wavy * 0.25 * Math.min(t[k - 1], t[k]);
    const prev = rows[k - 1];
    rows.push(
      xs.map((x, i) => {
        const u = x / g.width;
        const wob = 0.6 * Math.sin(TWO_PI * (1.3 * u + p1)) + 0.4 * Math.sin(TWO_PI * (2.7 * u + p2));
        const natural = surfaceAt(g, x) - cum[k] + tilt * (x - g.width / 2) + amp * wob;
        return Math.min(natural, prev[i] - 0.12 * t[k - 1]);
      }),
    );
  }
  const base = Math.min(...rows[n - 1]) - t[n - 1];
  rows.push(xs.map(() => base));
  return rows;
}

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

  // the water table: a flatter echo of the surface, lowered by the depth
  const wt = v.num("WaterTable");
  const total = layers.reduce((a, l) => a + l.thickness, 0);
  const showWater = wt > 0 && wt < total;
  const xs = Array.from({ length: 60 }, (_, i) => (Wm * i) / 59);
  const waterAt = (x: number): number => g.relief / 2 + 0.3 * (surfaceAt(g, x) - g.relief / 2) - wt;
  if (showWater) {
    items.push(polyline(xs.map((x) => pt(x * k, waterAt(x) * k)), pen(waterColour, 0.35 * st.weight, { dash: [1.4, 1] })));
    const tx = Wm / 3;
    const cx = tx * k;
    const yw = waterAt(tx) * k;
    const r = Math.max(1.2, st.text * 0.7);
    items.push(polygon([pt(cx - r, yw), pt(cx + r, yw), pt(cx, yw - r * 1.4)], { fill: fill(waterColour), pen: st.thin }));
    if (st.labels) items.push(text(pt(cx, yw + r + st.small * 0.4), "Water table", st.small, st.pal.ink, { align: "centre", valign: "bottom" }));
  }

  // the surface, and the section's edges
  items.push(polyline(bs[0], st.bold));
  items.push(line(bs[0][0], bs[n][0], st.line));
  items.push(line(bs[0][bs[0].length - 1], bs[n][bs[n].length - 1], st.line));
  items.push(line(bs[n][0], bs[n][bs[n].length - 1], st.line));

  // a tree on the surface, well clear of the building; it gives scale
  const hasBuilding = v.pick("Building") !== "none";
  const xc = Wm / 2;
  const gl = surfaceAt(g, xc);
  const bw = Math.min(9, 0.3 * Wm);
  const bx0 = xc - bw / 2;
  const bx1 = xc + bw / 2;
  const tx = 0.2 * Wm;
  if (v.bool("Tree") && Wm >= 8 && Wm <= 150 && (!hasBuilding || tx + 2.7 < bx0)) {
    const gt = surfaceAt(g, tx);
    const bark = tone(st.pal, "#6b4a2f");
    items.push(rect(
      (tx - 0.175) * k,
      gt * k,
      (tx + 0.175) * k,
      (gt + 3) * k,
      { fill: fill(bark) },
    ));
    items.push(circle(pt(tx * k, (gt + 3 + 2.2) * k), 2.2 * k, { fill: fill(tone(st.pal, "#4f9d5d"), 0.7) }));
    const roots: Seg[] = [-1, -0.5, 0.5, 1].map((dx) => [pt(tx * k, gt * k), pt((tx + dx) * k, (gt - 1.2) * k)] as const);
    items.push(strokes(roots, pen(bark, 0.15 * st.weight)));
  }

  // a building: its outline above the ground, and its foundation below it
  if (hasBuilding) {
    const fd = v.num("FoundDepth");
    const concrete = materialColors(material("concrete"), st).fill;
    const P = (x: number, y: number): Pt => pt(x * k, y * k);
    items.push(rect(bx0 * k, gl * k, bx1 * k, (gl + 7) * k, { pen: st.line, fill: fill(st.pal.light, 0.8) }));
    const kind = v.pick("Building");
    if (kind === "pad") {
      for (const x of [bx0, bx1]) items.push(rect((x - 0.6) * k, (gl - fd) * k, (x + 0.6) * k, gl * k, { pen: st.line, fill: fill(concrete) }));
    } else if (kind === "basement") {
      items.push(rect(bx0 * k, (gl - fd) * k, bx1 * k, gl * k, { pen: st.line, fill: fill(concrete) }));
      items.push(rect((bx0 + 0.4) * k, (gl - fd + 0.4) * k, (bx1 - 0.4) * k, (gl - 0.4) * k, { pen: st.line, fill: fill(ground(st.pal)) }));
    } else if (kind === "piles") {
      items.push(rect(bx0 * k, (gl - 0.6) * k, bx1 * k, gl * k, { pen: st.line, fill: fill(concrete) }));
      for (let i = 0; i < 4; i++) {
        const xp = bx0 + (bw * (i + 0.5)) / 4;
        items.push(rect((xp - 0.3) * k, (gl - fd) * k, (xp + 0.3) * k, (gl - 0.6) * k, { pen: st.line, fill: fill(concrete) }));
      }
    }
    if (kind !== "none" && st.labels) {
      // the right-most toe, with its name beside it on a small page-coloured panel
      const xT = kind === "piles" ? bx0 + (bw * 7) / 8 : bx1;
      const toe = P(xT, gl - fd);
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
    const L = barLength(Wm);
    const yb = base - st.text * 2.2;
    items.push(line(pt(0, yb), pt(L * k, yb), st.thin));
    const tk = st.text * 0.5;
    items.push(strokes([0, L / 2, L].map((d): Seg => [pt(d * k, yb), pt(d * k, yb - tk)]), st.thin));
    if (st.labels) {
      const half = L / 2;
      items.push(text(pt(0, yb - tk - st.small * 0.4), "0", st.small, st.pal.soft, { align: "centre", valign: "top" }));
      items.push(text(pt((L / 2) * k, yb - tk - st.small * 0.4), `${Number(half.toFixed(2))} m`, st.small, st.pal.soft, { align: "centre", valign: "top" }));
      items.push(text(pt(L * k, yb - tk - st.small * 0.4), `${Number(L.toFixed(2))} m`, st.small, st.pal.soft, { align: "centre", valign: "top" }));
    }
    if (st.numbers) {
      const s0 = bs[0][0].y;
      const axisX = -st.text * 1.2;
      const tick = st.text * 0.5;
      const deep = (s0 - base) / k;
      const step = depthStep(deep);
      const dec = decimalsOf(step);
      const segs: Seg[] = [];
      for (let j = 0; j * step <= deep + 1e-9; j++) {
        const d = j * step;
        const y = s0 - d * k;
        segs.push([pt(axisX, y), pt(axisX - tick, y)]);
        items.push(text(pt(axisX - tick - st.small * 0.6, y), `${d.toFixed(dec)} m`, st.small, st.pal.soft, { align: "right", valign: "middle" }));
      }
      items.push(line(pt(axisX, s0), pt(axisX, base), st.thin));
      items.push(strokes(segs, st.thin));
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
    `Depth shown ${dep.toFixed(1)} m below the surface at the left edge. ${showWater ? `Water table ${wt.toFixed(1)} m down.` : "No water table shown."}`,
    `Strata dip ${g.dip}°.`,
    ...(bearing ? [bearing] : []),
    "Indicative: drawn from the layer thicknesses given, not from a survey.",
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
