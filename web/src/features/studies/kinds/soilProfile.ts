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
import { boundaries, layerOutline, unit } from "@rodeo.build/site/soilBoundaries";
import { columnFrame } from "@rodeo.build/site/studies/soilProfile";
import { startSiteWasm } from "../../../app/siteWasm.ts";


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

// unit, boundaries and layerOutline are pure and live in the site package (soilBoundaries.ts, routed to site.wasm).
export { boundaries, layerOutline, unit };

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

/** The decimals a depth scale of this step is written to. */
export function decimalsOf(step: number): number {
  return step >= 1 ? 0 : Math.ceil(-Math.log10(step));
}

function build(v: Values, ctx: BuildContext): Item[] {
  startSiteWasm();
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

  // the column's own geometry in one call (site.wasm, or its TypeScript): the grass, the depth scale's strokes, the water table's
  // triangle and the names' leaders, top first
  const labelX = W + st.text * 2.5;
  const two = st.numbers;
  const lh1 = st.text * 1.4;
  const lh2 = st.small * 1.4;
  const blockH = (two ? lh1 + lh2 : lh1) + st.small * 0.8;
  const geo = columnFrame({
    width: W,
    mmPerMetre: k,
    total: D,
    axisX,
    tick,
    labelX,
    gap: st.text * 0.6,
    blockH,
    base: -H,
    grass: surface === "grass",
    ticks: ticks.map((d) => ({ depth: d, major: isMajor(d) })),
    water: showWater ? { y: yw, radius: Math.max(1.2, st.text * 0.7) } : null,
    boundaryEnds: bs.map((row) => row[row.length - 1]!.y),
  });
  if (surface === "grass") items.push(strokes(geo.grass, pen(tone(st.pal, "#4f9d5d"), 0.2 * st.weight)));

  if (showDepths) {
    items.push(line(pt(axisX, 0), pt(axisX, -H), st.thin));
    items.push(strokes(geo.depth, st.thin));
    for (const d of ticks) if (isMajor(d) && st.labels) items.push(text(pt(labelRight, -d * k), majorLabel(d), st.small, st.pal.soft, { align: "right", valign: "middle" }));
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
    items.push(polygon(geo.triangle!, { fill: fill(waterColour), pen: st.thin }));
  }

  // the names to the right: one per layer, and the water table's, each with a leader from its edge (top first)
  if (st.labels) {
    const range = depths(layers);
    geo.entries.forEach((e) => {
      const c = e.centre;
      if (e.layer === null) {
        items.push(line(e.from, e.to, pen(st.pal.water, 0.13 * st.weight)));
        items.push(text(pt(labelX, c), `Water table ${wt.toFixed(2)} m`, st.small, st.pal.ink, { valign: "middle" }));
        return;
      }
      const i = e.layer;
      const layer = layers[i];
      items.push(line(e.from, e.to, st.thin));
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
