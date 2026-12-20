// A layer's fill and a shape's stroke: a solid colour (SoCo), a gradient (GdFl), a pattern (PtFl, which
// is read only as its kind) and the stroke of a vector shape (vstk). Each is an action descriptor, read
// with descriptor.ts. Colours are 0 to 255 per channel; gradient positions are 0 (the start) to 1 (the
// end) and angles are degrees as Photoshop has them (0 runs left to right, 90 bottom to top). No DOM here.

import { Reader } from "./bytes.ts";
import { descriptor, type Descriptor } from "./descriptor.ts";

/** An RGB colour, each channel 0 to 255. */
export type Rgb = readonly [number, number, number];

/** A gradient colour stop: where it is along the gradient (0 to 1), its colour, its opacity (0 to 1) and the midpoint to the next (0 to 1). */
export interface PsdStop {
  readonly at: number;
  readonly rgb: Rgb;
  readonly opacity: number;
  readonly midpoint: number;
}

/** A gradient fill's settings: its kind (linear or radial), its angle and scale, its offset (per cent of the canvas), whether its colours run the other way, and its stops. */
export interface PsdGradient {
  readonly name: string;
  readonly radial: boolean;
  readonly angle: number;
  /** per cent (100 is the whole canvas) */
  readonly scale: number;
  /** per cent of the canvas, from its centre */
  readonly offset: { readonly x: number; readonly y: number };
  readonly reverse: boolean;
  readonly stops: readonly PsdStop[];
}

/** A layer's fill: a solid colour, a gradient, or a pattern (its settings are not read). */
export type PsdPaint =
  | { readonly kind: "solid"; readonly rgb: Rgb }
  | { readonly kind: "gradient"; readonly gradient: PsdGradient }
  | { readonly kind: "pattern" };

/** A shape's stroke: whether it is on, its width in pixels, its colour (a solid colour only) and its opacity (0 to 1). */
export interface PsdStroke {
  readonly enabled: boolean;
  readonly width: number;
  readonly rgb?: Rgb;
  readonly opacity: number;
}

/** A fill or stroke block: a version (16), then the descriptor. */
function blockOf(data: Uint8Array): Descriptor {
  const r = new Reader(data);
  r.u32("descriptor version");
  return descriptor(r);
}

function numberOf(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/**
 * An RGB colour from a descriptor's 'Clr ': its Rd, Grn and Bl, or a grey's Gry (the one value, in a grey
 * document), each clamped to 0 to 255. Undefined for any other colour space.
 */
function rgbOf(v: unknown): Rgb | undefined {
  if (!(v instanceof Map)) return undefined;
  const clamp = (x: number): number => Math.min(255, Math.max(0, x));
  const grey = numberOf(v.get("Gry "));
  if (grey !== undefined) return [clamp(grey), clamp(grey), clamp(grey)];
  const r = numberOf(v.get("Rd  "));
  const g = numberOf(v.get("Grn "));
  const b = numberOf(v.get("Bl  "));
  if (r === undefined || g === undefined || b === undefined) return undefined;
  return [clamp(r), clamp(g), clamp(b)];
}

/** The value at `x` of a list of points sorted by position, linearly between the two around it (the end values outside). */
function interpolate(points: readonly { readonly at: number; readonly value: number }[], x: number): number {
  if (points.length === 0) return 0;
  if (x <= points[0].at) return points[0].value;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (x <= b.at) return b.at === a.at ? b.value : a.value + ((b.value - a.value) * (x - a.at)) / (b.at - a.at);
  }
  return points[points.length - 1].value;
}

/** A gradient's stops: each colour stop with the opacity at its place, and each opacity stop with the colour there, in order. */
function stopsOf(clrs: readonly unknown[], trns: readonly unknown[]): PsdStop[] {
  const colours: { at: number; rgb: Rgb; midpoint: number }[] = [];
  for (const c of clrs) {
    if (!(c instanceof Map)) continue;
    const rgb = rgbOf(c.get("Clr "));
    const at = numberOf(c.get("Lctn"));
    if (!rgb || at === undefined) continue;
    colours.push({ at: at / 4096, rgb, midpoint: (numberOf(c.get("Mdpn")) ?? 50) / 100 });
  }
  const opacities: { at: number; value: number }[] = [];
  for (const t of trns) {
    if (!(t instanceof Map)) continue;
    const at = numberOf(t.get("Lctn"));
    const opct = numberOf(t.get("Opct"));
    if (at === undefined || opct === undefined) continue;
    opacities.push({ at: at / 4096, value: Math.min(1, Math.max(0, opct / 100)) });
  }
  colours.sort((a, b) => a.at - b.at);
  opacities.sort((a, b) => a.at - b.at);
  if (colours.length === 0) return [];
  const positions = [...new Set([...colours.map((c) => c.at), ...opacities.map((o) => o.at)])].sort((a, b) => a - b);
  const reds = colours.map((c) => ({ at: c.at, value: c.rgb[0] }));
  const greens = colours.map((c) => ({ at: c.at, value: c.rgb[1] }));
  const blues = colours.map((c) => ({ at: c.at, value: c.rgb[2] }));
  return positions.map((at) => {
    const own = colours.find((c) => c.at === at);
    return {
      at,
      rgb: [interpolate(reds, at), interpolate(greens, at), interpolate(blues, at)] as const,
      opacity: opacities.length ? interpolate(opacities, at) : 1,
      midpoint: own ? own.midpoint : 0.5,
    };
  });
}

/** A gradient fill's settings from its GdFl block, or undefined when they cannot be read. */
function gradientOf(d: Descriptor): PsdGradient | undefined {
  const grad = d.get("Grad");
  if (!(grad instanceof Map)) return undefined;
  const clrs = Array.isArray(grad.get("Clrs")) ? (grad.get("Clrs") as unknown[]) : [];
  const trns = Array.isArray(grad.get("Trns")) ? (grad.get("Trns") as unknown[]) : [];
  const stops = stopsOf(clrs, trns);
  if (stops.length === 0) return undefined;
  const offset = d.get("Ofst");
  const ox = offset instanceof Map ? numberOf(offset.get("Hrzn")) : undefined;
  const oy = offset instanceof Map ? numberOf(offset.get("Vrtc")) : undefined;
  const name = typeof grad.get("Nm  ") === "string" ? (grad.get("Nm  ") as string).replace(/\0+$/, "") : "Gradient";
  return {
    name,
    radial: d.get("Type") === "Rdl ",
    angle: numberOf(d.get("Angl")) ?? 90,
    scale: numberOf(d.get("Scl ")) ?? 100,
    offset: { x: ox ?? 0, y: oy ?? 0 },
    reverse: d.get("Rvrs") === true,
    stops,
  };
}

/**
 * A layer's fill from its SoCo (solid colour), GdFl (gradient) or PtFl (pattern) block, by which it has;
 * undefined when it has none. A block that can't be read gives undefined too.
 */
export function paintOf(info: ReadonlyMap<string, Uint8Array>): PsdPaint | undefined {
  try {
    const solid = info.get("SoCo");
    if (solid) {
      const rgb = rgbOf(blockOf(solid).get("Clr "));
      return rgb ? { kind: "solid", rgb } : undefined;
    }
    const grad = info.get("GdFl");
    if (grad) {
      const gradient = gradientOf(blockOf(grad));
      return gradient ? { kind: "gradient", gradient } : undefined;
    }
    if (info.has("PtFl")) return { kind: "pattern" };
    // a shape's fill is its vector content (vscg): the content's key (SoCo, GdFl or PtFl) then its block
    const content = info.get("vscg");
    if (content && content.length > 4) {
      const key = String.fromCharCode(content[0], content[1], content[2], content[3]);
      const body = content.subarray(4);
      if (key === "SoCo") {
        const rgb = rgbOf(blockOf(body).get("Clr "));
        return rgb ? { kind: "solid", rgb } : undefined;
      }
      // a gradient in vscg is read as a GdFl block is; no public file has one to check against
      if (key === "GdFl") {
        const gradient = gradientOf(blockOf(body));
        return gradient ? { kind: "gradient", gradient } : undefined;
      }
      if (key === "PtFl") return { kind: "pattern" };
    }
  } catch {
    // an unreadable fill is none
  }
  return undefined;
}

/** A shape's stroke from its vstk block, or undefined when it has none or it cannot be read. */
export function strokeOf(data: Uint8Array | undefined): PsdStroke | undefined {
  if (!data) return undefined;
  try {
    const d = blockOf(data);
    const width = numberOf(d.get("strokeStyleLineWidth")) ?? 1;
    const content = d.get("strokeStyleContent");
    const rgb = content instanceof Map ? rgbOf(content.get("Clr ")) : undefined;
    const opacity = Math.min(1, Math.max(0, (numberOf(d.get("strokeStyleOpacity")) ?? 100) / 100));
    return { enabled: d.get("strokeEnabled") === true, width, ...(rgb ? { rgb } : {}), opacity };
  } catch {
    return undefined;
  }
}

/** Whether a shape's vstk block says it is filled (fillEnabled; a shape without one is filled when it has a fill). */
export function fillEnabledOf(data: Uint8Array | undefined): boolean {
  if (!data) return true;
  try {
    return blockOf(data).get("fillEnabled") !== false;
  } catch {
    return true;
  }
}
