// What the ground studies share: the layers of a ground (a list kept as text in a study's settings),
// the materials a layer can be (each with a colour of its own and the marks geologists draw it
// with), ready-made grounds, and the drawing of a material's marks inside an outline. The marks of
// one layer are a single "strokes" item, so a patterned section stays a few objects in the drawing.

import type { Pt } from "@rodeo.build/vwx";
import { fill, pen, polygon, strokes, type Item } from "./draw.ts";
import { NO_WASM } from "@rodeo.build/format";
import { mix, tone, type Style } from "./style.ts";
import { wasm } from "./wasm.ts";

export interface GroundLayer {
  readonly name: string;
  /** a material's key (MATERIALS) */
  readonly material: string;
  /** how thick it is, metres */
  readonly thickness: number;
}

type PatternKind = "none" | "dots" | "dashes" | "dotdash" | "rings" | "cobbles" | "peat" | "roots" | "brick" | "beds" | "laminae" | "crosses" | "hatch" | "rubble" | "ripples" | "wedges";

export interface Material {
  readonly key: string;
  readonly label: string;
  /** its own colour */
  readonly color: string;
  readonly pattern: PatternKind;
}

export const MATERIALS: readonly Material[] = [
  { key: "topsoil", label: "Topsoil", color: "#6b4a2f", pattern: "roots" },
  { key: "organic", label: "Leaf litter", color: "#3d3020", pattern: "peat" },
  { key: "subsoil", label: "Subsoil", color: "#a9825a", pattern: "dotdash" },
  { key: "loam", label: "Loam", color: "#8a6642", pattern: "dotdash" },
  { key: "clay", label: "Clay", color: "#a98466", pattern: "dashes" },
  { key: "silt", label: "Silt", color: "#c9b79a", pattern: "dotdash" },
  { key: "sand", label: "Sand", color: "#e6cf9a", pattern: "dots" },
  { key: "gravel", label: "Gravel", color: "#b9ad98", pattern: "rings" },
  { key: "cobbles", label: "Cobbles and boulders", color: "#a39b8e", pattern: "cobbles" },
  { key: "till", label: "Glacial till", color: "#9d9685", pattern: "rubble" },
  { key: "alluvium", label: "Alluvium", color: "#b7a888", pattern: "dotdash" },
  { key: "peat", label: "Peat", color: "#43322a", pattern: "peat" },
  { key: "chalk", label: "Chalk", color: "#efece0", pattern: "brick" },
  { key: "limestone", label: "Limestone", color: "#d8d2bf", pattern: "brick" },
  { key: "sandstone", label: "Sandstone", color: "#d9a66b", pattern: "beds" },
  { key: "mudstone", label: "Mudstone", color: "#8a8589", pattern: "laminae" },
  { key: "shale", label: "Shale", color: "#666870", pattern: "laminae" },
  { key: "granite", label: "Granite", color: "#cfb0a6", pattern: "crosses" },
  { key: "basalt", label: "Basalt", color: "#55555c", pattern: "wedges" },
  { key: "bedrock", label: "Bedrock", color: "#8d9299", pattern: "hatch" },
  { key: "fill", label: "Made ground", color: "#91877b", pattern: "rubble" },
  { key: "concrete", label: "Concrete", color: "#c2c2c2", pattern: "wedges" },
  { key: "permafrost", label: "Permafrost", color: "#cfe3ee", pattern: "hatch" },
  { key: "water", label: "Water", color: "#8ec5ea", pattern: "ripples" },
];

export function material(key: string): Material {
  return MATERIALS.find((m) => m.key === key) ?? MATERIALS[4];
}

export interface GroundPreset {
  readonly key: string;
  readonly label: string;
  readonly layers: readonly GroundLayer[];
  /** how far down the water stands, metres; 0 for none shown */
  readonly water: number;
}

const L = (name: string, mat: string, thickness: number): GroundLayer => ({ name, material: mat, thickness });

export const PRESETS: readonly GroundPreset[] = [
  { key: "horizons", label: "Soil horizons", water: 0, layers: [L("O · Leaf litter", "organic", 0.06), L("A · Topsoil", "topsoil", 0.28), L("E · Leached layer", "silt", 0.16), L("B · Subsoil", "subsoil", 0.55), L("C · Weathered rock", "cobbles", 0.7), L("R · Bedrock", "bedrock", 0.9)] },
  { key: "london", label: "London basin", water: 4.5, layers: [L("Made ground", "fill", 1.5), L("Alluvium", "alluvium", 1.2), L("River terrace gravel", "gravel", 3.5), L("London Clay", "clay", 9), L("Chalk", "chalk", 5)] },
  { key: "chalk", label: "Chalk downland", water: 0, layers: [L("Topsoil", "topsoil", 0.25), L("Clay-with-flints", "clay", 1.1), L("Weathered chalk", "cobbles", 1.6), L("Chalk", "chalk", 5)] },
  { key: "coast", label: "Sandy coast", water: 1.8, layers: [L("Dune sand", "sand", 1.8), L("Beach sand and shingle", "gravel", 1.4), L("Estuarine clay", "clay", 2), L("Peat", "peat", 0.6), L("Glacial till", "till", 2.6), L("Sandstone", "sandstone", 3.5)] },
  { key: "bog", label: "Peat bog", water: 0.3, layers: [L("Living moss", "organic", 0.25), L("Peat", "peat", 2.4), L("Lake clay", "clay", 0.8), L("Glacial till", "till", 1.8), L("Granite", "granite", 2.5)] },
  { key: "urban", label: "Urban site", water: 3, layers: [L("Paving and sub-base", "concrete", 0.45), L("Made ground", "fill", 1.9), L("Soft clay", "clay", 2.4), L("Dense gravel", "gravel", 2.8), L("Mudstone", "mudstone", 3.5)] },
  { key: "tundra", label: "Tundra", water: 0, layers: [L("Active layer", "topsoil", 0.6), L("Permafrost", "permafrost", 3.2), L("Frozen gravel", "gravel", 1.8), L("Bedrock", "bedrock", 2)] },
];

/** A ground as its setting keeps it: "Topsoil | topsoil | 0.3; London Clay | clay | 9" (a name, a material and metres thick for each layer, top first). */
export function layersText(layers: readonly GroundLayer[]): string {
  return layers.map((l) => `${l.name.replaceAll(/[|;]/g, " ").trim()} | ${l.material} | ${Number(l.thickness.toFixed(3))}`).join("; ");
}

/** The layers a setting's text names, top first; those it gives no sense of are left out, so the list may be empty. */
export function parseLayers(text: string): GroundLayer[] {
  const out: GroundLayer[] = [];
  for (const part of text.split(/[;\n]/)) {
    const [name, mat, thick] = part.split("|").map((x) => x.trim());
    const thickness = Number(thick);
    if (!name || !(thickness > 0) || !Number.isFinite(thickness)) continue;
    out.push({ name, material: MATERIALS.some((m) => m.key === mat) ? mat : "clay", thickness });
  }
  return out;
}

/** A setting's layers, or the first ready-made ground when it names none. */
export function layersOr(text: string): GroundLayer[] {
  const got = parseLayers(text);
  return got.length ? got : [...PRESETS[0].layers];
}

/** The depth of each layer's top and bottom, metres down from the surface. */
export function depths(layers: readonly GroundLayer[]): { readonly layer: GroundLayer; readonly top: number; readonly bottom: number }[] {
  let at = 0;
  return layers.map((layer) => {
    const top = at;
    at += layer.thickness;
    return { layer, top, bottom: at };
  });
}

/** A material's fill colour in a style, and the colour of its marks. */
export function materialColors(mat: Material, st: Style): { readonly fill: string; readonly marks: string } {
  const base = tone(st.pal, mat.color);
  // marks darker than a light ground, lighter than a dark one
  const n = parseInt(base.slice(1), 16);
  const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return { fill: base, marks: lum > 0.42 ? mix(base, "#000000", 0.5) : mix(base, "#ffffff", 0.45) };
}

function inside(p: Pt, ring: readonly Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/** The stretches of the level line at height `y` that lie inside `ring`, as [x0, x1] pairs. */
function spans(ring: readonly Pt[], y: number): [number, number][] {
  const xs: number[] = [];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > y !== b.y > y) xs.push(a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y));
  }
  xs.sort((p, q) => p - q);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > 1e-6) out.push([xs[i], xs[i + 1]]);
  return out;
}

/** A repeatable number from 0 to 1 for a cell of a grid. */
function hash(i: number, j: number, k: number): number {
  let h = (i * 374761393 + j * 668265263 + k * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

type Seg = [Pt, Pt];

/**
 * The marks of a material inside a closed outline, as one "strokes" item (none for a material
 * without marks, or an outline too small to hold any). `spacing` is the marks' pitch in mm on paper
 * (about 2.4 reads well); `seed` varies the scatter between layers.
 */
/** The materials' pattern names, in the order site module 40 (ground_hatch.rs) counts them. */
export const PATTERNS: readonly PatternKind[] = ["none", "dots", "dashes", "dotdash", "rings", "cobbles", "peat", "roots", "brick", "beds", "laminae", "crosses", "hatch", "rubble", "ripples", "wedges"];

/**
 * The segments of a material's marks inside an outline (see patternMarks). Routed to site.wasm (module 40, op 4001, ../rust/src/ground_hatch.rs);
 * patternSegsTs is its TypeScript body, which the module answers to the bit.
 */
export function patternSegs(mat: Material, outline: readonly Pt[], seed = 0, spacing = 2.4): Seg[] {
  const out = wasm.call(4001, [PATTERNS.indexOf(mat.pattern), Float64Array.from(outline.flatMap((p) => [p.x, p.y])), spacing, seed]);
  if (out === NO_WASM) return patternSegsTs(mat, outline, seed, spacing);
  const f = out as Float64Array;
  const segs: Seg[] = [];
  for (let k = 0; k < f.length; k += 4) segs.push([{ x: f[k]!, y: f[k + 1]! }, { x: f[k + 2]!, y: f[k + 3]! }]);
  return segs;
}

/** The marks of a material inside a closed outline, as one "strokes" item (none for a material without marks). */
export function patternMarks(mat: Material, outline: readonly Pt[], st: Style, seed = 0, spacing = 2.4): Item[] {
  const segs = patternSegs(mat, outline, seed, spacing);
  if (!segs.length) return [];
  return [strokes(segs, pen(materialColors(mat, st).marks, 0.13 * st.weight))];
}

/** The TypeScript body of patternSegs: the marks' segments, in the order they are drawn. */
export function patternSegsTs(mat: Material, outline: readonly Pt[], seed = 0, spacing = 2.4): Seg[] {
  if (mat.pattern === "none" || outline.length < 3) return [];
  const x0 = Math.min(...outline.map((p) => p.x));
  const x1 = Math.max(...outline.map((p) => p.x));
  const y0 = Math.min(...outline.map((p) => p.y));
  const y1 = Math.max(...outline.map((p) => p.y));
  if (x1 - x0 < spacing * 0.6 || y1 - y0 < spacing * 0.35) return [];
  const segs: Seg[] = [];
  // a large outline gets wider-spaced marks, so that no layer is more than a few thousand of them
  const s = spacing * Math.max(1, Math.sqrt(((x1 - x0) * (y1 - y0)) / (spacing * spacing) / 2500));
  /** calls `mark` at the points of a staggered, jittered grid of pitch (dx, dy) that fall inside the outline, well clear of its edge */
  const scatter = (dx: number, dy: number, jitter: number, mark: (x: number, y: number, r: (k: number) => number) => void): void => {
    const rows = Math.ceil((y1 - y0) / dy);
    const cols = Math.ceil((x1 - x0) / dx) + 1;
    // a thin layer still gets one row of marks along its middle
    for (let j = 0; j < Math.max(1, rows); j++) {
      for (let i = 0; i < cols; i++) {
        const r = (k: number): number => hash(i, j, seed * 31 + k);
        const x = x0 + (i + (j % 2 ? 0.5 : 0) + (r(1) - 0.5) * jitter) * dx;
        const y = rows <= 1 ? (y0 + y1) / 2 : y1 - (j + 0.5 + (r(2) - 0.5) * jitter) * dy;
        const m = Math.min(dx, dy) * 0.3;
        if (inside({ x, y }, outline) && inside({ x: x - m, y }, outline) && inside({ x: x + m, y }, outline)) mark(x, y, r);
      }
    }
  };
  const dot = (x: number, y: number): void => void segs.push([{ x: x - 0.13, y }, { x: x + 0.13, y }]);
  const ring = (x: number, y: number, rad: number, r: (k: number) => number, sides = 7): void => {
    const pts = Array.from({ length: sides }, (_, i) => {
      const t = (i / sides) * 2 * Math.PI + r(7) * 3;
      const k = rad * (0.78 + 0.44 * r(10 + i));
      return { x: x + k * Math.cos(t), y: y + k * 0.8 * Math.sin(t) };
    });
    pts.forEach((p, i) => segs.push([p, pts[(i + 1) % sides]]));
  };
  /** level lines every `dy`, each cut to the outline, drawn whole or as dashes */
  const levels = (dy: number, dash?: { on: number; off: number }): number[] => {
    const ys: number[] = [];
    for (let y = y1 - dy * 0.6, j = 0; y > y0 + dy * 0.2; y -= dy, j++) {
      ys.push(y);
      for (const [a, b] of spans(outline, y)) {
        if (!dash) segs.push([{ x: a, y }, { x: b, y }]);
        else for (let x = a + (j % 2 ? dash.on * 0.6 : 0) + hash(j, 0, seed) * dash.off; x < b; x += dash.on + dash.off) segs.push([{ x, y }, { x: Math.min(b, x + dash.on), y }]);
      }
    }
    return ys;
  };
  /** parallel lines `gap` apart at `angle` degrees, cut to the outline */
  const hatch = (angle: number, gap: number): void => {
    const t = (angle * Math.PI) / 180;
    const c = Math.cos(t);
    const n = Math.sin(t);
    const turned = outline.map((p) => ({ x: p.x * c + p.y * n, y: -p.x * n + p.y * c }));
    const lo = Math.min(...turned.map((p) => p.y));
    const hi = Math.max(...turned.map((p) => p.y));
    for (let y = Math.ceil(lo / gap) * gap + gap * 0.5; y < hi; y += gap) for (const [a, b] of spans(turned, y)) segs.push([{ x: a * c - y * n, y: a * n + y * c }, { x: b * c - y * n, y: b * n + y * c }]);
  };
  switch (mat.pattern) {
    case "dots":
      scatter(s * 0.62, s * 0.62, 0.9, dot);
      break;
    case "dashes":
      scatter(s * 1.5, s * 0.62, 0.25, (x, y) => segs.push([{ x: x - s * 0.33, y }, { x: x + s * 0.33, y }]));
      break;
    case "dotdash":
      scatter(s * 1.1, s * 0.7, 0.4, (x, y, r) => (r(3) < 0.45 ? segs.push([{ x: x - s * 0.24, y }, { x: x + s * 0.24, y }]) : dot(x, y)));
      break;
    case "rings":
      scatter(s * 1.05, s * 0.95, 0.7, (x, y, r) => ring(x, y, s * (0.16 + 0.16 * r(4)), r));
      break;
    case "cobbles":
      scatter(s * 2.3, s * 1.7, 0.6, (x, y, r) => ring(x, y, s * (0.42 + 0.34 * r(4)), r, 8));
      break;
    case "peat":
      scatter(s * 1.5, s * 0.7, 0.35, (x, y, r) => {
        segs.push([{ x: x - s * 0.36, y }, { x: x + s * 0.36, y }]);
        if (r(3) < 0.6) segs.push([{ x, y }, { x, y: y + s * 0.2 }]);
      });
      break;
    case "roots":
      scatter(s * 1.15, s * 0.85, 0.8, (x, y, r) => {
        if (r(3) < 0.4) {
          segs.push([{ x: x - s * 0.14, y: y + s * 0.2 }, { x, y }]);
          segs.push([{ x, y }, { x: x + s * 0.14, y: y + s * 0.2 }]);
        } else dot(x, y);
      });
      break;
    case "brick": {
      const ys = levels(s * 1.1);
      ys.forEach((y, j) => {
        const below = ys[j + 1] ?? y - s * 1.1;
        for (const [a, b] of spans(outline, (y + below) / 2)) for (let x = Math.ceil((a - (j % 2) * s * 1.4) / (s * 2.8)) * s * 2.8 + (j % 2) * s * 1.4; x < b; x += s * 2.8) if (x > a && inside({ x, y: below + 0.05 }, outline)) segs.push([{ x, y }, { x, y: below }]);
      });
      break;
    }
    case "beds":
      levels(s * 1.25);
      scatter(s * 0.9, s * 1.25, 0.7, dot);
      break;
    case "laminae":
      levels(s * 0.5, { on: s * 1.9, off: s * 0.5 });
      break;
    case "crosses":
      scatter(s * 1.35, s * 1.2, 0.7, (x, y, r) => {
        const t = r(3) * Math.PI;
        const k = s * 0.2;
        segs.push([{ x: x - k * Math.cos(t), y: y - k * Math.sin(t) }, { x: x + k * Math.cos(t), y: y + k * Math.sin(t) }]);
        segs.push([{ x: x + k * Math.sin(t), y: y - k * Math.cos(t) }, { x: x - k * Math.sin(t), y: y + k * Math.cos(t) }]);
      });
      break;
    case "hatch":
      hatch(55, s * 0.95);
      break;
    case "rubble":
      hatch(45, s * 1.5);
      scatter(s * 1.7, s * 1.4, 0.8, (x, y, r) => ring(x, y, s * (0.2 + 0.2 * r(4)), r, 3));
      break;
    case "wedges":
      scatter(s * 1.3, s * 1.15, 0.8, (x, y, r) => (r(3) < 0.35 ? ring(x, y, s * 0.22, r, 3) : dot(x, y)));
      break;
    case "ripples":
      levels(s * 0.75, { on: s * 2.4, off: s * 0.9 });
      break;
  }
  return segs;
}

/**
 * A layer of ground drawn inside `outline`: its colour, then its material's marks (not in the
 * abstract look), then its edge. `seed` varies the scatter from layer to layer.
 */
export function drawLayer(mat: Material, outline: readonly Pt[], st: Style, seed = 0, edge = true): Item[] {
  const colors = materialColors(mat, st);
  const out: Item[] = [polygon(outline, { fill: fill(colors.fill, st.look === "scientific" ? 0.82 : 1) })];
  if (st.look !== "abstract") out.push(...patternMarks(mat, outline, st, seed));
  if (edge) out.push(polygon(outline, { pen: st.look === "abstract" ? pen(colors.fill, 0.1) : st.thin }));
  return out;
}
