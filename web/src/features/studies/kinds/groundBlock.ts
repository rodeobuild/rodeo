// Ground Block: a block cut out of the ground, drawn in axonometric with its layers stacked, the top
// layer on the surface and each below it, in their materials' colours and marks. The layers are to
// scale (the thin ones a little thicker, so they can be seen), or pulled apart to show each layer, the
// "layer cake". Or the same layers are made as real 3D boxes in the model, each at its true thickness.
// The layers are named and measured as the soil profile names them.

import type { Pt } from "@rodeo.build/vwx";
import { box, fill, line, polygon, pt, strokes, text, pen, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import type { BuildContext, StudyKind, Values } from "@rodeo.build/site/kind";
import { bracket, finish, legend } from "@rodeo.build/site/kit";
import { depths, drawLayer, layersOr, layersText, material, materialColors, PRESETS, type GroundLayer } from "@rodeo.build/site/ground";
import { ground, mix, tone, type Style } from "@rodeo.build/site/style";
import { labelCentres, unit } from "./soilProfile.ts";

/** cos 30°: the isometric's foreshortening of the two horizontal axes. */
export const COS30 = Math.cos(Math.PI / 6);

/** A point of the block (x across, y back, z up, metres) on the isometric sheet, before scaling to paper. */
export function isoOf(x: number, y: number, z: number): Pt {
  return pt((x - y) * COS30, (x + y) / 2 + z);
}

/** Each layer's drawn thickness, metres: its true thickness, or at least `thin` times the thickest layer's. */
export function drawnThicknesses(layers: readonly GroundLayer[], thin: number): number[] {
  const most = Math.max(0, ...layers.map((l) => l.thickness));
  return layers.map((l) => Math.max(l.thickness, thin * most));
}

/** The gap between layers when they are pulled apart, metres: `explode` times 0.8 of the mean drawn thickness. */
export function gapOf(drawn: readonly number[], explode: number): number {
  const mean = drawn.reduce((a, b) => a + b, 0) / Math.max(1, drawn.length);
  return explode * 0.8 * mean;
}

/** Each layer's top and bottom in block metres (z up, the surface at 0): layer k is lowered by k gaps. */
export function slabsOf(drawn: readonly number[], gap: number): { readonly top: number; readonly bottom: number }[] {
  let above = 0;
  return drawn.map((d, k) => {
    const top = -above - k * gap;
    above += d;
    return { top, bottom: -above - k * gap };
  });
}

/** The paper mm a metre of the block's projection takes, so the whole block is `size` mm wide. */
function scaleOf(size: number, width: number, breadth: number): number {
  return size / (COS30 * (width + breadth));
}

/** Grass blades on the ground surface: one strokes item, their places from a seeded scatter. */
function grass(width: number, breadth: number, at: (x: number, y: number) => Pt, s: number, st: Style): Item {
  const n = Math.min(240, Math.max(30, Math.round(width * breadth * 10)));
  const len = s * 0.18;
  const segs: (readonly [Pt, Pt])[] = [];
  for (let i = 0; i < n; i++) {
    const base = at(unit(i, 11) * width, unit(i, 12) * breadth);
    const lean = (unit(i, 13) - 0.5) * len * 0.6;
    const h = len * (0.7 + 0.6 * unit(i, 14));
    segs.push([base, pt(base.x + lean, base.y + h)]);
  }
  return strokes(segs, pen(tone(st.pal, "#4f9d5d"), 0.2 * st.weight));
}

/** The block as real boxes: one per layer at its true thickness, and the plan outline with a legend of the layers. */
function solidsOf(layers: readonly GroundLayer[], width: number, breadth: number, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const mm = 1000 / (ctx.scale > 0 ? ctx.scale : 1);
  const items: Item[] = [];
  let above = 0;
  for (const layer of layers) {
    const top = above;
    above += layer.thickness;
    items.push(box(0, 0, -above * mm, width * mm, breadth * mm, -top * mm, materialColors(material(layer.material), st).fill));
  }
  items.push(polygon([pt(0, 0), pt(width * mm, 0), pt(width * mm, breadth * mm), pt(0, breadth * mm)], { pen: st.line }));
  if (st.labels) {
    const legendRows = layers.map((l) => ({ label: l.name, fill: { color: materialColors(material(l.material), st).fill } }));
    items.push(...legend(st, pt(width * mm + st.text * 2.5, breadth * mm), legendRows));
  }
  return finish(items, ctx, {
    title: "Ground Block",
    subtitle: `${layers.length} ${layers.length === 1 ? "layer" : "layers"} to ${layers.reduce((a, l) => a + l.thickness, 0).toFixed(2)} m · block ${fmt(width)} × ${fmt(breadth)} m`,
    notes: ["3D solids: see them in the 3D view. Each layer is a box of its true thickness below the layer's level."],
  });
}

/** A number as few digits as it needs, for a subtitle: 6, 2.5. */
function fmt(n: number): string {
  return String(Number(n.toFixed(1)));
}

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const layers = layersOr(v.str("Layers"));
  const width = v.num("Width");
  const breadth = v.num("Breadth");
  if (v.pick("Make") === "solids") return solidsOf(layers, width, breadth, ctx);

  const explode = v.num("Explode");
  const drawn = drawnThicknesses(layers, v.num("Thin"));
  const thickened = layers.some((l, k) => drawn[k] > l.thickness + 1e-9);
  const slabs = slabsOf(drawn, gapOf(drawn, explode));
  const s = scaleOf(ctx.size, width, breadth);
  const shift = COS30 * ((width - breadth) / 2) * s;
  // a block point on paper: the isometric, scaled, and the block centred on the origin
  const at = (x: number, y: number, z: number): Pt => {
    const q = isoOf(x, y, z);
    return pt(q.x * s - shift, q.y * s);
  };
  const W = width;
  const B = breadth;
  const K = layers.length;
  const total = layers.reduce((a, l) => a + l.thickness, 0);
  const drawnDepth = drawn.reduce((a, d) => a + d, 0);
  const items: Item[] = [];

  // bottom layer first, so the layers above cover those below
  for (let k = K - 1; k >= 0; k--) {
    const mat = material(layers[k].material);
    const { top, bottom } = slabs[k];
    const right = [at(0, 0, top), at(W, 0, top), at(W, 0, bottom), at(0, 0, bottom)];
    const left = [at(0, 0, top), at(0, B, top), at(0, B, bottom), at(0, 0, bottom)];
    items.push(...drawLayer(mat, right, st, k));
    items.push(polygon(right, { fill: fill(st.pal.dark, 0.12) }));
    items.push(...drawLayer(mat, left, st, k + 1));
    // a top face shows only on the surface, or when the layers are pulled apart
    if (k === 0 || explode > 0) {
      const lit = mix(materialColors(mat, st).fill, ground(st.pal), 0.18);
      items.push(polygon([at(0, 0, top), at(W, 0, top), at(W, B, top), at(0, B, top)], { fill: fill(lit), pen: st.thin }));
    }
  }
  if (v.pick("Surface") === "grass") items.push(grass(W, B, (x, y) => at(x, y, 0), s, st));

  // the names to the right: one per layer, each with a leader from the block's front right edge
  if (st.labels) {
    const rightEdge = at(W, 0, 0).x;
    const labelX = rightEdge + st.text * 2.5;
    const two = st.numbers;
    const lh1 = st.text * 1.4;
    const lh2 = st.small * 1.4;
    const blockH = (two ? lh1 + lh2 : lh1) + st.small * 0.8;
    const anchors = slabs.map((sl) => at(W, 0, (sl.top + sl.bottom) / 2));
    const base = at(0, 0, slabs[K - 1].bottom).y;
    const centres = labelCentres(anchors.map((p) => p.y), blockH, base);
    const range = depths(layers);
    layers.forEach((layer, k) => {
      const c = centres[k];
      const mat = material(layer.material);
      items.push(line(anchors[k], pt(labelX - st.text * 0.6, c), st.thin));
      if (two) {
        const topY = c + (lh1 + lh2) / 2;
        const r = range[k];
        items.push(text(pt(labelX, topY - lh1 / 2), layer.name, st.text, st.pal.ink, { valign: "middle" }));
        items.push(text(pt(labelX, topY - lh1 - lh2 / 2), `${mat.label} · ${r.top.toFixed(2)} to ${r.bottom.toFixed(2)} m · ${layer.thickness.toFixed(2)} m`, st.small, st.pal.soft, { valign: "middle" }));
      } else items.push(text(pt(labelX, c), layer.name, st.text, st.pal.ink, { valign: "middle" }));
    });
  }

  // the block's size along its two front bottom edges, and its depth down the back left edge
  if (st.numbers) {
    const bottomZ = slabs[K - 1].bottom;
    const off = st.text * 1.2;
    const dim = (mid: Pt, angle: number, label: string): Item => {
      const t = (angle * Math.PI) / 180;
      const up = pt(-Math.sin(t), Math.cos(t));
      return text(pt(mid.x - up.x * off, mid.y - up.y * off), label, st.small * 0.9, st.pal.soft, { align: "centre", valign: "middle", angle });
    };
    items.push(dim(at(W / 2, 0, bottomZ), 30, `${W.toFixed(1)} m`));
    items.push(dim(at(0, B / 2, bottomZ), -30, `${B.toFixed(1)} m`));
    if (explode === 0) {
      const back = at(0, B, 0);
      const deep = at(0, B, -drawnDepth);
      const bx = back.x - st.text * 2;
      items.push(...bracket(st, pt(bx, back.y), pt(bx, deep.y), "", -1));
      items.push(text(pt(bx - st.small * 0.6, (back.y + deep.y) / 2), `${total.toFixed(2)} m deep`, st.small, st.pal.soft, { align: "right", valign: "middle" }));
    }
  }

  const notes = [
    `Total depth ${total.toFixed(2)} m, from the ground surface down.`,
    thickened ? "Thin layers are drawn thicker than true so they can be seen." : undefined,
    explode > 0 ? "Pulled apart to show each layer; they lie on one another in the ground." : undefined,
  ].filter((n): n is string => n !== undefined);
  return finish(items, ctx, {
    title: "Ground Block",
    subtitle: `${K} ${K === 1 ? "layer" : "layers"} to ${total.toFixed(2)} m · block ${fmt(W)} × ${fmt(B)} m`,
    notes,
  });
}

export const groundBlock: StudyKind = {
  name: "Rodeo Ground Block",
  label: "Ground Block",
  family: "ground",
  blurb: "The ground's layers as a block, pulled apart",
  size: 110,
  fields: [
    { name: "Layers", label: "Layers", type: "layers", value: layersText(PRESETS[0].layers), group: "Ground" },
    { name: "Width", label: "Block width (m)", type: "number", value: 6, min: 0.5, max: 500, step: 0.5, group: "Ground" },
    { name: "Breadth", label: "Block breadth (m)", type: "number", value: 6, min: 0.5, max: 500, step: 0.5, group: "Ground" },
    { name: "Explode", label: "Pull the layers apart (0 to 1)", type: "number", value: 0.3, min: 0, max: 1, step: 0.05, group: "Diagram" },
    {
      name: "Make",
      label: "Make",
      type: "choice",
      value: "drawing",
      choices: [
        { value: "drawing", label: "A drawing" },
        { value: "solids", label: "3D solids in the model" },
      ],
      group: "Diagram",
    },
    {
      name: "Surface",
      label: "Surface",
      type: "choice",
      value: "grass",
      choices: [
        { value: "grass", label: "Grass" },
        { value: "bare", label: "Bare" },
      ],
      group: "Diagram",
    },
    { name: "Thin", label: "Least layer thickness shown (0 to 1)", type: "number", value: 0.12, min: 0, max: 1, step: 0.02, group: "Diagram" },
  ],
  // the layers lifted apart and set down again, so the loop has no jump
  sweeps: () => [{ key: "apart", label: "Pull apart and back", type: "number", from: 0, to: 1, frames: 25, bounce: true, apply: (at) => ({ Explode: Number(at), Make: "drawing" }) }],
  build,
};

registerStudy(groundBlock);
