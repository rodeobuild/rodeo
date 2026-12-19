// Soil Profile: a column through the ground, the way a soil pit's face or a borehole log shows it:
// the layers top to bottom, each in its material's colour and marks, with a depth scale in metres,
// the layers named and the water table where it stands. The column is as tall as the ground is
// deep: fitted to the Size, or drawn at the layer's scale.

import type { Pt } from "@rodeo.build/vwx";
import { fill, line, pen, polygon, polyline, pt, rect, strokes, text, textWidth, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import type { BuildContext, StudyKind, Values } from "@rodeo.build/site/kind";
import { finish } from "@rodeo.build/site/kit";
import { depths, layersOr, layersText, materialColors, patternMarks, material, PRESETS, type GroundLayer, type Material } from "@rodeo.build/site/ground";
import { mix, tone, type Style } from "@rodeo.build/site/style";

type Seg = readonly [Pt, Pt];

/** The column as paper sizes it: its width and height in mm, paper mm per metre of depth, and the total depth in metres. */
export interface Column {
  readonly width: number;
  readonly height: number;
  readonly mmPerMetre: number;
  readonly total: number;
}

/** The column for `layers`: fitted to the Size (its height 1.6 × Size) or at the layer's scale (1000 / scale mm a metre). */
export function columnOf(layers: readonly GroundLayer[], size: number, fit: boolean, scale: number): Column {
  const total = layers.reduce((a, l) => a + l.thickness, 0);
  const mmPerMetre = fit ? (1.6 * size) / total : 1000 / (scale > 0 ? scale : 1);
  return { width: 0.5 * size, height: total * mmPerMetre, mmPerMetre, total };
}

/** A repeatable number from 0 to 1 for a pair of integers: the scatter of the grass and the wobble of each boundary. */
export function unit(a: number, b: number): number {
  let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 7, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * The boundaries between the layers on paper, top first: boundary 0 is the ground surface and the
 * last is the base of the column, both straight. An inner boundary sits at its natural depth and
 * wobbles up or down by up to 0.18 × `wavy` of the thinner layer beside it, so no layer vanishes or
 * crosses another. Each boundary is `samples` points from the left edge (x 0) to the right (x = width),
 * and the wobble dies out at both edges so the frame meets every boundary at its natural depth.
 */
export function boundaries(layers: readonly GroundLayer[], width: number, mmPerMetre: number, wavy: number, samples = 24): Pt[][] {
  const n = layers.length;
  const cum: number[] = [0];
  for (const l of layers) cum.push(cum[cum.length - 1] + l.thickness);
  const out: Pt[][] = [];
  for (let j = 0; j <= n; j++) {
    const base = -cum[j] * mmPerMetre;
    const amp = j === 0 || j === n ? 0 : 0.18 * wavy * Math.min(layers[j - 1].thickness, layers[j].thickness) * mmPerMetre;
    const p1 = unit(j, 1);
    const p2 = unit(j, 2);
    const row: Pt[] = [];
    for (let i = 0; i < samples; i++) {
      const s = i / (samples - 1);
      const wob = Math.sin(Math.PI * s) * (0.6 * Math.sin(2 * Math.PI * (1.1 * s + p1)) + 0.4 * Math.sin(2 * Math.PI * (2.3 * s + p2)));
      row.push(pt(width * s, base + amp * wob));
    }
    out.push(row);
  }
  return out;
}

/** The closed outline of layer `i`: its top boundary left to right, then its bottom boundary right to left. */
export function layerOutline(bs: readonly Pt[][], i: number): Pt[] {
  return [...bs[i], ...[...bs[i + 1]].reverse()];
}

/** A tick interval for a depth of `total` metres that gives about 5 to 10 major ticks: 0.1, 0.2, 0.5, 1, 2, 5 … */
export function depthStep(total: number): number {
  const mag = 10 ** Math.floor(Math.log10(total / 7));
  for (const m of [1, 2, 5, 10]) if (total / (m * mag) <= 10) return m * mag;
  return 10 * mag;
}

/**
 * Where each label's centre goes, top first: each at its layer's middle, pushed down so that none
 * sits closer than `spacing` to the one above; if the last then falls below `base`, the whole set is
 * lifted back so the last one ends at the base.
 */
export function labelCentres(mids: readonly number[], spacing: number, base: number): number[] {
  const out: number[] = [];
  mids.forEach((m, i) => out.push(i === 0 ? m : Math.min(m, out[i - 1] - spacing)));
  const low = out.length ? out[out.length - 1] : 0;
  const lift = low < base ? base - low : 0;
  return out.map((y) => y + lift);
}

/** A layer drawn as drawLayer does (colour, marks, edge), its marks `spacing` mm apart so a column of any size stays a few hundred marks. */
export function layerOf(mat: Material, outline: readonly Pt[], st: Style, seed: number, spacing: number): Item[] {
  const colors = materialColors(mat, st);
  const out: Item[] = [polygon(outline, { fill: fill(colors.fill, st.look === "scientific" ? 0.82 : 1) })];
  if (st.look !== "abstract") out.push(...patternMarks(mat, outline, st, seed, spacing));
  out.push(polygon(outline, { pen: st.look === "abstract" ? pen(colors.fill, 0.1) : st.thin }));
  return out;
}

/** A row of short grass blades along the top of the column: one strokes item. */
function grass(width: number, st: Style): Item {
  const step = Math.max(1.1, width / 160);
  const segs: Seg[] = [];
  let n = 0;
  for (let x = step / 2; x < width; x += step, n++) {
    const h = 1.5 + 1.0 * unit(n, 3);
    const lean = (unit(n, 4) - 0.5) * 1.0;
    segs.push([pt(x, 0), pt(x + lean, h)]);
    segs.push([pt(x + step * 0.35, 0), pt(x + step * 0.35 + lean * 0.5, h * 0.7)]);
  }
  return strokes(segs, pen(tone(st.pal, "#4f9d5d"), 0.2 * st.weight));
}

/** The decimals a depth scale of this step is written to. */
export function decimalsOf(step: number): number {
  return step >= 1 ? 0 : Math.ceil(-Math.log10(step));
}

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const layers = layersOr(v.str("Layers"));
  const fit = v.pick("Fit") === "fit";
  const col = columnOf(layers, ctx.size, fit, ctx.scale);
  const W = col.width;
  const H = col.height;
  const k = col.mmPerMetre;
  const D = col.total;
  const bs = boundaries(layers, W, k, v.num("Wavy"));
  // the marks' pitch grows with the column, so a big column keeps a few hundred marks per layer
  const spacing = Math.max(2.4, 0.034 * Math.sqrt(W * H));
  const items: Item[] = [];

  layers.forEach((layer, i) => items.push(...layerOf(material(layer.material), layerOutline(bs, i), st, i, spacing)));
  items.push(rect(0, -H, W, 0, { pen: st.line }));

  const surface = v.pick("Surface");
  if (surface === "grass") items.push(grass(W, st));
  if (surface === "paving") items.push(rect(0, 0, W, 1.2, { pen: st.thin, fill: fill(st.pal.soft) }));

  // the depth scale, just left of the column
  const showDepths = v.bool("Depths") && st.grid;
  const axisX = -st.text * 1.2;
  const tick = st.text * 0.5;
  const labelRight = axisX - tick - st.small * 0.6;
  const step = depthStep(D);
  const dec = decimalsOf(step);
  const majorLabel = (d: number): string => `${d.toFixed(dec)} m`;
  const majors: number[] = [];
  for (let j = 0; j * step <= D + 1e-9; j++) majors.push(j * step);
  const isMajor = (d: number): boolean => Math.abs(d / step - Math.round(d / step)) < 1e-9;
  const ticks = st.minor ? Array.from({ length: Math.floor(D / (step / 2) + 1e-9) + 1 }, (_, m) => (m * step) / 2) : majors;

  // the water table, when it stands within the ground: a dashed line across the column, a mark on it,
  // and its name at the right with the layers' names
  const wt = v.num("WaterTable");
  const showWater = wt > 0 && wt <= D;
  const yw = -wt * k;
  const waterColour = mix(st.pal.water, st.pal.ink, 0.25);

  if (showDepths) {
    items.push(line(pt(axisX, 0), pt(axisX, -H), st.thin));
    const segs: Seg[] = [];
    for (const d of ticks) {
      const major = isMajor(d);
      const y = -d * k;
      segs.push([pt(axisX, y), pt(axisX - (major ? tick : tick * 0.55), y)]);
      if (major && st.labels) items.push(text(pt(labelRight, y), majorLabel(d), st.small, st.pal.soft, { align: "right", valign: "middle" }));
    }
    items.push(strokes(segs, st.thin));
    if (st.numbers) {
      // the axis's name, turned, beyond the numbers
      const depthW = st.labels ? Math.max(0, ...majors.map((d) => textWidth(majorLabel(d), st.small))) : 0;
      const outer = labelRight - depthW;
      items.push(text(pt(outer - st.small * 0.6, -H / 2), "Depth below ground", st.small, st.pal.soft, { align: "centre", valign: "bottom", angle: 90 }));
    }
  }

  if (showWater) {
    items.push(polyline([pt(0, yw), pt(W, yw)], pen(waterColour, 0.35 * st.weight, { dash: [1.2, 0.8] })));
    // a downward triangle sitting on the water line, at the left third
    const cx = W / 3;
    const r = Math.max(1.2, st.text * 0.7);
    items.push(polygon([pt(cx - r, yw), pt(cx + r, yw), pt(cx, yw - r * 1.4)], { fill: fill(waterColour), pen: st.thin }));
  }

  // the names to the right: one per layer, and the water table's, each with a leader from its edge
  if (st.labels) {
    const labelX = W + st.text * 2.5;
    const two = st.numbers;
    const lh1 = st.text * 1.4;
    const lh2 = st.small * 1.4;
    const blockH = (two ? lh1 + lh2 : lh1) + st.small * 0.8;
    const mids = layers.map((_, i) => (bs[i][bs[i].length - 1].y + bs[i + 1][bs[i + 1].length - 1].y) / 2);
    // one entry per label, top first: a layer (its index) or the water table (null)
    const entries: { y: number; layer: number | null }[] = mids.map((y, i) => ({ y, layer: i }));
    if (showWater) entries.push({ y: yw, layer: null });
    entries.sort((a, b) => b.y - a.y);
    const centres = labelCentres(entries.map((e) => e.y), blockH, -H);
    const range = depths(layers);
    entries.forEach((e, j) => {
      const c = centres[j];
      if (e.layer === null) {
        items.push(line(pt(W, yw), pt(labelX - st.text * 0.6, c), pen(st.pal.water, 0.13 * st.weight)));
        items.push(text(pt(labelX, c), `Water table ${wt.toFixed(2)} m`, st.small, st.pal.ink, { valign: "middle" }));
        return;
      }
      const i = e.layer;
      const layer = layers[i];
      items.push(line(pt(W, mids[i]), pt(labelX - st.text * 0.6, c), st.thin));
      if (two) {
        const top = c + (lh1 + lh2) / 2;
        const r = range[i];
        const mat = material(layer.material);
        items.push(text(pt(labelX, top - lh1 / 2), layer.name, st.text, st.pal.ink, { valign: "middle" }));
        items.push(text(pt(labelX, top - lh1 - lh2 / 2), `${mat.label} · ${r.top.toFixed(2)} to ${r.bottom.toFixed(2)} m · ${layer.thickness.toFixed(2)} m thick`, st.small, st.pal.soft, { valign: "middle" }));
      } else items.push(text(pt(labelX, c), layer.name, st.text, st.pal.ink, { valign: "middle" }));
    });
  }

  const subtitle = `${layers.length} layers to ${D.toFixed(2)} m${fit ? "" : ` · 1:${Math.round(ctx.scale)}`}`;
  const notes = [
    `Total depth ${D.toFixed(2)} m, from the ground surface down.`,
    showWater ? `Water table ${wt.toFixed(2)} m below the surface.` : "No water table shown.",
    fit ? "Depth fitted to the figure's height." : `Drawn at 1:${Math.round(ctx.scale)}.`,
  ];
  return finish(items, ctx, { title: "Soil Profile", subtitle, notes });
}

export const soilProfile: StudyKind = {
  name: "Rodeo Soil Profile",
  label: "Soil Profile",
  family: "ground",
  blurb: "The ground's layers as a column",
  size: 70,
  fields: [
    { name: "Layers", label: "Layers", type: "layers", value: layersText(PRESETS[0].layers), group: "Ground" },
    { name: "WaterTable", label: "Water table depth (m, 0 = none)", type: "number", value: 0, min: 0, max: 200, step: 0.1, group: "Ground" },
    {
      name: "Fit",
      label: "Depth scale",
      type: "choice",
      value: "fit",
      choices: [
        { value: "fit", label: "Fit the size" },
        { value: "true", label: "At the layer's scale" },
      ],
      group: "Diagram",
    },
    { name: "Wavy", label: "Uneven boundaries (0 to 1)", type: "number", value: 0.35, min: 0, max: 1, step: 0.05, group: "Diagram" },
    {
      name: "Surface",
      label: "Surface",
      type: "choice",
      value: "grass",
      choices: [
        { value: "grass", label: "Grass" },
        { value: "bare", label: "Bare" },
        { value: "paving", label: "Paving" },
      ],
      group: "Diagram",
    },
    { name: "Depths", label: "Show the depth scale", type: "bool", value: true, group: "Diagram" },
  ],
  build,
};

registerStudy(soilProfile);
