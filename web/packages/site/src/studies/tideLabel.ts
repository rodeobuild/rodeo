// The label placement of the Tide Forces study, moved from kinds/tideForces.ts: the first spot, of the turns and gaps tried in
// turn, where a line of text lies clear of the picture's discs, its pulls, the sea's outline, the dots on the bulges and the
// texts already placed. placeLabel routes the search to site.wasm (module 41, op 4101, ../../rust/src/tide_label.rs), one
// call a label; placeLabelTs is its TypeScript body, which the module answers to the bit. The text, its pen and the picture
// stay in the kind.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { pt, textWidth, type Box } from "../draw.ts";
import { seaFactor } from "../seaOutline.ts";
import { wasm } from "../wasm.ts";

const RAD = Math.PI / 180;
const MARGIN = 0.4;

/** What a placement looks at: the picture's centre, the Earth's radius and the sea's, the pulls, and what is drawn so far. */
export interface TideScene {
  readonly c: Pt;
  /** the Earth's radius and the sea's mean radius, paper mm */
  readonly re: number;
  readonly R: number;
  /** the pulls in metres and the phase angle (degrees) the sea's outline is drawn at */
  readonly M: number;
  readonly S: number;
  readonly a: number;
  readonly discs: { readonly c: Pt; readonly r: number }[];
  readonly segs: [Pt, Pt][];
  readonly boxes: Box[];
  /** points on the bulge outlines: labels keep off them, but they are not solid */
  readonly dots: Pt[];
}

/** A placed line of text: its anchor point, its alignment and its box (as draw.ts measures it). */
export interface Placed {
  readonly at: Pt;
  readonly align: "left" | "centre" | "right";
  readonly valign: "top" | "middle" | "bottom";
  readonly box: Box;
}

const ALIGNS = ["left", "centre", "right"] as const;
const VALIGNS = ["top", "middle", "bottom"] as const;

/** The box a line of text takes, as draw.ts measures it. */
export function boxOf(str: string, size: number, at: Pt, align: "left" | "centre" | "right", valign: "top" | "middle" | "bottom"): Box {
  const w = textWidth(str, size);
  const h = size * 1.3;
  const dx = align === "centre" ? -w / 2 : align === "right" ? -w : 0;
  const dy = valign === "top" ? -h : valign === "middle" ? -h / 2 : 0;
  return { x0: at.x + dx, y0: at.y + dy, x1: at.x + dx + w, y1: at.y + dy + h };
}

/** The sea's outline at an angle (degrees): the Earth's sea radius there, as the picture draws it. */
function seaAt(s: TideScene, theta: number): number {
  return s.R * seaFactor(s.M, s.S, s.a, theta);
}

function insideSea(s: TideScene, p: Pt): boolean {
  const dx = p.x - s.c.x;
  const dy = p.y - s.c.y;
  const r = Math.hypot(dx, dy);
  if (r < s.re) return true;
  return r < seaAt(s, Math.atan2(dy, dx) / RAD);
}

/** Whether a text box lies clear of the picture's discs, its pulls, the sea, the other texts and the dots. */
export function clearOf(s: TideScene, b: Box): boolean {
  const m = MARGIN;
  for (const o of s.boxes) if (b.x0 < o.x1 + m && o.x0 < b.x1 + m && b.y0 < o.y1 + m && o.y0 < b.y1 + m) return false;
  for (const d of s.discs) {
    const nx = Math.max(b.x0, Math.min(d.c.x, b.x1));
    const ny = Math.max(b.y0, Math.min(d.c.y, b.y1));
    if (Math.hypot(nx - d.c.x, ny - d.c.y) < d.r + m) return false;
  }
  const mx = (b.x0 + b.x1) / 2;
  const my = (b.y0 + b.y1) / 2;
  const probes: Pt[] = [pt(b.x0, b.y0), pt(b.x1, b.y0), pt(b.x0, b.y1), pt(b.x1, b.y1), pt(mx, b.y0), pt(mx, b.y1), pt(b.x0, my), pt(b.x1, my), pt(mx, my)];
  if (probes.some((p) => insideSea(s, p))) return false;
  for (const q of s.dots) if (q.x > b.x0 - m && q.x < b.x1 + m && q.y > b.y0 - m && q.y < b.y1 + m) return false;
  for (const [a, c] of s.segs)
    for (let i = 0; i <= 16; i++) {
      const q = pt(a.x + ((c.x - a.x) * i) / 16, a.y + ((c.y - a.y) * i) / 16);
      if (q.x > b.x0 - m && q.x < b.x1 + m && q.y > b.y0 - m && q.y < b.y1 + m) return false;
    }
  return true;
}

/** The TypeScript body: the first spot clear of everything, in the order the turns and gaps are tried; null when none is. */
export function placeLabelTs(s: TideScene, str: string, size: number, anchor: Pt, prefer: number, gap: number): Placed | null {
  const turns = [0, ...Array.from({ length: 9 }, (_, k) => [20 * (k + 1), -20 * (k + 1)]).flat()];
  for (const extra of [0, 1.5, 3, 5.5, 8, 11, 15]) {
    for (const o of turns) {
      const beta = prefer + o;
      const cb = Math.cos(beta * RAD);
      const sb = Math.sin(beta * RAD);
      const align = cb > 0.3 ? "left" : cb < -0.3 ? "right" : "centre";
      const valign = sb > 0.3 ? "bottom" : sb < -0.3 ? "top" : "middle";
      const d = gap + extra;
      const at = pt(anchor.x + cb * d, anchor.y + sb * d);
      const box = boxOf(str, size, at, align, valign);
      if (clearOf(s, box)) return { at, align, valign, box };
    }
  }
  return null;
}

/** The module's input for a placement (see tide_label.rs). */
export function placeInput(s: TideScene, str: string, size: number, anchor: Pt, prefer: number, gap: number): unknown[] {
  return [
    s.c.x,
    s.c.y,
    s.re,
    s.R,
    s.M,
    s.S,
    s.a,
    textWidth(str, size),
    size * 1.3,
    anchor.x,
    anchor.y,
    prefer,
    gap,
    packed(s.discs, 3, (d, o, at) => {
      o[at] = d.c.x;
      o[at + 1] = d.c.y;
      o[at + 2] = d.r;
    }),
    packed(s.boxes, 4, (b, o, at) => {
      o[at] = b.x0;
      o[at + 1] = b.y0;
      o[at + 2] = b.x1;
      o[at + 3] = b.y1;
    }),
    packed(s.dots, 2, (p, o, at) => {
      o[at] = p.x;
      o[at + 1] = p.y;
    }),
    packed(s.segs, 4, ([a, c], o, at) => {
      o[at] = a.x;
      o[at + 1] = a.y;
      o[at + 2] = c.x;
      o[at + 3] = c.y;
    }),
  ];
}

/** A list of records as one Float64Array of `per` numbers each, written straight in (no intermediate arrays). */
function packed<T>(list: readonly T[], per: number, put: (item: T, out: Float64Array, at: number) => void): Float64Array {
  const out = new Float64Array(list.length * per);
  for (let i = 0; i < list.length; i++) put(list[i]!, out, i * per);
  return out;
}

/** The module's answer, decoded (found 0 is no spot). */
export function decodePlaced(f: Float64Array, str: string, size: number): Placed | null {
  if (f[0] !== 1) return null;
  const at = pt(f[1]!, f[2]!);
  const align = ALIGNS[f[3]!]!;
  const valign = VALIGNS[f[4]!]!;
  return { at, align, valign, box: boxOf(str, size, at, align, valign) };
}

/** The first clear spot for a line of text: site.wasm's answer (module 41, op 4101), or placeLabelTs when the module is not in. */
export function placeLabel(s: TideScene, str: string, size: number, anchor: Pt, prefer: number, gap: number): Placed | null {
  const out = wasm.call(4101, placeInput(s, str, size, anchor, prefer, gap));
  if (out === NO_WASM) return placeLabelTs(s, str, size, anchor, prefer, gap);
  return decodePlaced(out as Float64Array, str, size);
}
