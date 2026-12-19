// What the Stake tool draws in plan (tools/paths.ts), as plain geometry: the stake's indicator in
// one of Vectorworks' eight styles, and its label beside it in one of six bubbles, with a leader
// line to the indicator once the label is moved off it. Kept apart from the tool so it runs
// without the page.

import type { Pt } from "@rodeo.build/vwx";
import { CHAR_WIDTH, type MarkerDrawing, type MarkerText } from "@rodeo.build/stage/markerShapes";
import { NO_WASM } from "@rodeo.build/format";
import { LINE_PITCH, roundCornersTs } from "./noteShapes.ts";
import { wasm } from "./wasm.ts";

// The stake runs in site.wasm (rust/src/stake_shapes.rs, module 21, op 2101) except for the label's text, which stays here:
// the module takes the longest line's length and the count of lines, and returns the text block's place; stakeOf places
// each line. The ...Ts body is the whole stake in TypeScript, used when the module is not in use.
const STYLE_CODE: Record<StakeStyle, number> = { none: 0, triangle: 1, filledTriangle: 2, circle: 3, dot: 4, cross: 5, circleCross: 6, tick: 7 };
const BUBBLE_CODE: Record<StakeBubble, number> = { none: 0, box: 1, roundRect: 2, cloud: 3, hexagonal: 4, circle: 5 };
const POSITION_CODE: Record<StakeLabelPosition, number> = { auto: 0, right: 1, left: 2, center: 3 };
const JUSTIFY = ["left", "right", "centre"] as const;

/** The stake's drawing from site.wasm's numbers: its shapes, then the texts placed here. */
function stakeOf(f: Float64Array, lines: readonly string[], look: StakeLook): StakeDrawing {
  let i = 0;
  const pts = (): Pt[] => {
    const n = f[i++];
    const out: Pt[] = [];
    for (let k = 0; k < n; k++) {
      out.push({ x: f[i], y: f[i + 1] });
      i += 2;
    }
    return out;
  };
  const list = (): Pt[][] => {
    const n = f[i++];
    const out: Pt[][] = [];
    for (let k = 0; k < n; k++) out.push(pts());
    return out;
  };
  const outlines = list();
  const lineList = list();
  const circles: { center: Pt; radius: number }[] = [];
  for (let k = f[i++]; k > 0; k--) {
    circles.push({ center: { x: f[i], y: f[i + 1] }, radius: f[i + 2] });
    i += 3;
  }
  const filled = list();
  const cloud = f[i++] ? pts() : null;
  const texts: MarkerText[] = [];
  if (f[i++]) {
    const [tx, cy, hh, j] = [f[i], f[i + 1], f[i + 2], f[i + 3]];
    // the same expressions as stakeTs, so the same values
    const h = look.textHeight;
    const pitch = h * LINE_PITCH;
    lines.forEach((text, k) => texts.push({ at: { x: tx, y: cy + hh - h / 2 - k * pitch }, text, height: h, justify: JUSTIFY[j]! }));
  }
  return { outlines, lines: lineList, circles, filled, texts, cloud };
}

export type StakeStyle = "none" | "triangle" | "filledTriangle" | "circle" | "dot" | "cross" | "circleCross" | "tick";
export type StakeBubble = "none" | "box" | "roundRect" | "cloud" | "hexagonal" | "circle";
export type StakeLabelPosition = "auto" | "right" | "left" | "center";

export interface StakeLook {
  readonly style: StakeStyle;
  readonly bubble: StakeBubble;
  /** the indicator's size across, in drawing units */
  readonly markSize: number;
  /** the indicator's centre from the stake's point */
  readonly markOffset: Pt;
  /** the indicator's turn, radians */
  readonly markRotation: number;
  readonly textHeight: number;
  /** between the bubble and the text */
  readonly margin: number;
  /** a Round Rect bubble's corners */
  readonly cornerRadius: number;
  readonly position: StakeLabelPosition;
  readonly leader: boolean;
}

export interface StakeDrawing extends MarkerDrawing {
  /** a Cloud bubble's outline, for the tool to draw as a cloud */
  readonly cloud: Pt[] | null;
}

/** points round a dot or a Circle bubble */
const ROUND_STEPS = 32;
/** a Circle Cross's circle against the cross's reach */
const CIRCLE_CROSS_SHARE = 0.7;

const turn = (p: Pt, a: number): Pt => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) });
const move = (pts: readonly Pt[], by: Pt): Pt[] => pts.map((p) => ({ x: p.x + by.x, y: p.y + by.y }));

function roundOutline(c: Pt, r: number): Pt[] {
  return Array.from({ length: ROUND_STEPS }, (_, k) => {
    const t = (2 * Math.PI * k) / ROUND_STEPS;
    return { x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) };
  });
}

/**
 * A stake at `at`, its label's `lines` beside it: by default just right of the indicator, else
 * with its control point at `labelAt` (the bubble's near side for Right and Left, its middle for
 * Center; Auto takes Right when the point is right of the indicator, else Left), and a leader line
 * from there to the indicator when the label lies off it.
 */
export function stake(at: Pt, labelAt: Pt | null, lines: readonly string[], look: StakeLook): StakeDrawing {
  // the unknown options are NaN so the module hands them back to stakeTs, which treats them its own way
  const input = Float64Array.of(
    STYLE_CODE[look.style] ?? Number.NaN,
    BUBBLE_CODE[look.bubble] ?? Number.NaN,
    look.markSize,
    look.markOffset.x,
    look.markOffset.y,
    look.markRotation,
    look.textHeight,
    look.margin,
    look.cornerRadius,
    POSITION_CODE[look.position] ?? Number.NaN,
    look.leader ? 1 : 0,
    at.x,
    at.y,
    labelAt ? 1 : 0,
    labelAt?.x ?? 0,
    labelAt?.y ?? 0,
    lines.length,
    lines.length ? Math.max(...lines.map((l) => l.length)) : 0,
    CHAR_WIDTH,
    LINE_PITCH,
  );
  const out = wasm.call(2101, [input]);
  return out !== NO_WASM ? stakeOf(out as Float64Array, lines, look) : stakeTs(at, labelAt, lines, look);
}

/** stake, in TypeScript. */
export function stakeTs(at: Pt, labelAt: Pt | null, lines: readonly string[], look: StakeLook): StakeDrawing {
  const d: { outlines: Pt[][]; lines: Pt[][]; circles: { center: Pt; radius: number }[]; filled: Pt[][]; texts: MarkerText[] } = { outlines: [], lines: [], circles: [], filled: [], texts: [] };
  const mark = { x: at.x + look.markOffset.x, y: at.y + look.markOffset.y };
  const r = look.markSize / 2;
  const placed = (pts: readonly Pt[]): Pt[] => move(pts.map((p) => turn(p, look.markRotation)), mark);
  const cross = (reach: number): void => {
    d.lines.push(placed([{ x: -reach, y: 0 }, { x: reach, y: 0 }]), placed([{ x: 0, y: -reach }, { x: 0, y: reach }]));
  };
  if (look.style === "triangle" || look.style === "filledTriangle") {
    const tri = placed([90, 210, 330].map((deg) => ({ x: r * Math.cos((deg * Math.PI) / 180), y: r * Math.sin((deg * Math.PI) / 180) })));
    (look.style === "triangle" ? d.outlines : d.filled).push(tri);
  } else if (look.style === "circle") d.circles.push({ center: mark, radius: r });
  else if (look.style === "dot") d.filled.push(roundOutline(mark, r));
  else if (look.style === "cross") cross(r);
  else if (look.style === "circleCross") {
    d.circles.push({ center: mark, radius: r * CIRCLE_CROSS_SHARE });
    cross(r);
  } else if (look.style === "tick") d.lines.push(placed([{ x: -r, y: 0 }, { x: r, y: 0 }]));

  if (lines.length === 0) return { ...d, cloud: null };
  // the text block and its bubble, centred on the origin first
  const h = look.textHeight;
  const pitch = h * LINE_PITCH;
  const hw = (Math.max(...lines.map((l) => l.length)) * CHAR_WIDTH * h) / 2;
  const hh = (h + (lines.length - 1) * pitch) / 2;
  const m = look.bubble === "none" ? 0 : look.margin;
  const bx = hw + m;
  const by = hh + m;
  const box = [{ x: -bx, y: -by }, { x: bx, y: -by }, { x: bx, y: by }, { x: -bx, y: by }];
  let outline: Pt[] | null = null;
  let reach = bx;
  if (look.bubble === "box" || look.bubble === "cloud") outline = box;
  else if (look.bubble === "roundRect") outline = roundCornersTs(box, Math.min(look.cornerRadius, bx, by));
  else if (look.bubble === "hexagonal") {
    reach = bx + by;
    outline = [{ x: -reach, y: 0 }, { x: -bx, y: by }, { x: bx, y: by }, { x: reach, y: 0 }, { x: bx, y: -by }, { x: -bx, y: -by }];
  } else if (look.bubble === "circle") {
    reach = Math.hypot(hw, hh) + look.margin;
    outline = roundOutline({ x: 0, y: 0 }, reach);
  }

  const point = labelAt ?? { x: mark.x + look.markSize, y: mark.y };
  const side = look.position === "auto" ? (point.x >= mark.x ? "right" : "left") : look.position;
  const centre = { x: side === "right" ? point.x + reach : side === "left" ? point.x - reach : point.x, y: point.y };
  const bubble = outline ? move(outline, centre) : null;
  if (bubble && look.bubble !== "cloud") d.outlines.push(bubble);
  const justify = side === "right" ? "left" : side === "left" ? "right" : "centre";
  const tx = side === "right" ? centre.x - hw : side === "left" ? centre.x + hw : centre.x;
  lines.forEach((text, i) => d.texts.push({ at: { x: tx, y: centre.y + hh - h / 2 - i * pitch }, text, height: h, justify }));

  // a leader once the label lies off the indicator, from the control point (a centred label's
  // bubble edge) to the indicator's edge
  const off = Math.hypot(point.x - mark.x, point.y - mark.y);
  if (look.leader && labelAt && off > 1.5 * look.markSize) {
    const u = { x: (mark.x - point.x) / off, y: (mark.y - point.y) / off };
    const edge = side !== "center" ? 0 : look.bubble === "circle" ? reach : Math.min(Math.abs(u.x) > 1e-9 ? bx / Math.abs(u.x) : Infinity, Math.abs(u.y) > 1e-9 ? by / Math.abs(u.y) : Infinity);
    if (off - r > edge) d.lines.push([{ x: point.x + u.x * edge, y: point.y + u.y * edge }, { x: mark.x - u.x * r, y: mark.y - u.y * r }]);
  }
  return { ...d, cloud: bubble && look.bubble === "cloud" ? bubble : null };
}
