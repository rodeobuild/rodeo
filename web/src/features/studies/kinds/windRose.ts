// Wind Rose: where the wind comes from over a year, in plan. A petal for each compass direction whose
// length is how often the wind blows from there, its darker outer end the part that is strong wind,
// the calm share in the middle, and the prevailing wind marked by an arrow. It turns with the
// drawing's north, so it reads straight onto a site plan. The figures are the user's own or one of
// the example tables for a kind of climate (not measurements).

import type { Pt } from "@rodeo.build/vwx";
import { arcPoints, circle, compass, fill, polygon, pt, strokes, text, textWidth, type Align, type Item, type VAlign } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import type { BuildContext, Choice, StudyKind, Values } from "@rodeo.build/site/kind";
import { arrow, finish, heavier, inked, legend, sector, type LegendRow } from "@rodeo.build/site/kit";
import { ground, mix } from "@rodeo.build/site/style";

export interface WindExample {
  readonly key: string;
  readonly label: string;
  /** shares from north, clockwise, 16 directions, in any units */
  readonly shares: readonly number[];
  /** each direction's part that is strong wind (over about 8 m/s), in the same units */
  readonly strong: readonly number[];
}

/** Example tables for kinds of climate: plausible shapes, not measurements. */
export const EXAMPLES: readonly WindExample[] = [
  { key: "temperate", label: "Temperate west coast (south-westerlies)", shares: [6, 5, 6, 5, 6, 5, 6, 7, 9, 11, 13, 10, 8, 6, 5, 5], strong: [0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 4, 3, 2, 1, 0, 0] },
  { key: "trade", label: "Trade winds (easterlies)", shares: [2, 4, 8, 20, 24, 16, 10, 5, 2, 2, 2, 1, 1, 1, 1, 1], strong: [0, 0, 1, 3, 6, 5, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0] },
  { key: "monsoon", label: "Monsoon (two seasons)", shares: [6, 9, 15, 7, 4, 2, 2, 2, 3, 6, 16, 9, 6, 4, 3, 2], strong: [0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 4, 2, 1, 0, 0, 0] },
  { key: "valley", label: "Valley (two-way)", shares: [4, 2, 2, 2, 3, 4, 18, 8, 4, 3, 3, 3, 4, 6, 18, 8], strong: [0, 0, 0, 0, 0, 1, 4, 2, 0, 0, 0, 0, 0, 1, 4, 2] },
  { key: "calm", label: "Sheltered (light, variable)", shares: [6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5, 6, 5], strong: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0] },
];

const DEFAULT_WINDS = "6 5 6 5 6 5 6 7 9 11 13 10 8 6 5 5";

const POINTS16 = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
const FULL16 = ["north", "north-north-east", "north-east", "east-north-east", "east", "east-south-east", "south-east", "south-south-east", "south", "south-south-west", "south-west", "west-south-west", "west", "west-north-west", "north-west", "north-north-west"];
const FULL8 = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];

/** Numbers in a text, separated by spaces or commas; negative and unreadable ones are left out. */
function numbersIn(text: string): number[] {
  return text
    .split(/[\s,]+/)
    .filter((s) => s !== "")
    .map(Number)
    .filter((n) => Number.isFinite(n) && n >= 0);
}

/** The shares typed: 8 or 16 (more than 8 keeps its first 8); anything else is the temperate example's. */
export function parseWinds(text: string): number[] {
  const nums = numbersIn(text);
  const counted = nums.length === 8 || nums.length === 16 ? nums : nums.length >= 8 ? nums.slice(0, 8) : [];
  const sum = counted.reduce((a, b) => a + b, 0);
  return sum > 0 ? counted : [...EXAMPLES[0].shares];
}

/** The strong-wind parts typed, one for each direction; none (all zero) when they don't match the count. */
export function parseStrong(text: string, n: number): number[] {
  const nums = numbersIn(text);
  return nums.length === n ? nums : new Array<number>(n).fill(0);
}

/** Shares as percentages of their sum, and each strong part as a percentage too, never more than its share. */
export function percentsOf(shares: readonly number[], strong: readonly number[]): { share: number[]; strong: number[] } {
  const sum = shares.reduce((a, b) => a + b, 0);
  const share = shares.map((s) => (100 * s) / sum);
  return { share, strong: share.map((p, i) => Math.min(p, (100 * (strong[i] ?? 0)) / sum)) };
}

const NICE_MAX = [5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 80, 100];

/** The smallest round percentage at or above `largest`: the rose's outer ring. */
export function niceMax(largest: number): number {
  const need = Math.max(0, largest);
  return NICE_MAX.find((n) => n >= need) ?? Math.ceil(need / 10) * 10;
}

/** The index of the direction the wind blows from most. */
export function prevailingIndex(shares: readonly number[]): number {
  return shares.indexOf(Math.max(...shares));
}

function build(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const example = v.pick("Example");
  const ex = EXAMPLES.find((e) => e.key === example);
  const shares = ex ? [...ex.shares] : parseWinds(v.str("Winds"));
  const strongRaw = ex ? [...ex.strong] : parseStrong(v.str("Strong"), shares.length);
  const n = shares.length;
  const slot = 360 / n;
  const span = 0.8 * slot;
  const { share, strong } = percentsOf(shares, strongRaw);
  const calm = example === "calm" ? Math.max(v.num("Calm"), 25) : v.num("Calm");

  const R = ctx.size / 2;
  const c = pt(0, 0);
  const scaleMax = niceMax(Math.max(...share));
  const rOf = (p: number): number => (R * p) / scaleMax;
  const at = (r: number, b: number): Pt => compass(c, r, b, ctx.north);
  // the calm disc hides the petals' middles, so the petals are drawn from the centre out
  const CALM_R = 0.09 * R;
  const opacity = Math.min(1, 0.35 + 0.6 * st.fills);
  const darkTone = mix(st.pal.accent, st.pal.ink, 0.45);
  const items: Item[] = [];

  // the percentage rings, and the gap between two petals where their labels go
  let gapK = 0;
  let gapSum = Infinity;
  for (let k = 0; k < n; k++) {
    const s = share[k] + share[(k + 1) % n];
    if (s < gapSum) {
      gapSum = s;
      gapK = k;
    }
  }
  const gapBearing = (gapK + 0.5) * slot;
  const rings: number[] = [];
  if (st.grid && v.bool("Rings")) {
    const step = scaleMax <= 25 ? 5 : scaleMax <= 50 ? 10 : 20;
    for (let p = step; p < scaleMax; p += step) rings.push(p);
    rings.push(scaleMax);
    for (const p of rings) items.push(circle(c, rOf(p), { pen: st.hair }));
  }

  // the direction lines, one object
  if (st.grid) items.push(strokes(Array.from({ length: n }, (_, i) => [at(CALM_R, i * slot), at(R, i * slot)] as const), st.hair));

  // the petals: the light part from the centre out to (share - strong), the darker strong part beyond
  share.forEach((s, i) => {
    if (!(s > 0)) return;
    const a0 = 90 - i * slot + ctx.north - span / 2;
    const rIn = rOf(s - strong[i]);
    const rOut = rOf(s);
    if (rIn > 0.05) items.push(polygon([c, ...arcPoints(c, rIn, a0, span, 2)], { fill: fill(st.pal.accent, opacity), pen: st.thin }));
    if (rOut - rIn > 0.05) items.push(polygon(sector(c, rIn, rOut, a0, span), { fill: fill(darkTone, opacity), pen: st.thin }));
  });

  // the calm disc in the middle, and the outer ring
  items.push(circle(c, CALM_R, { fill: fill(ground(st.pal)), pen: st.thin }));
  items.push(circle(c, R, { pen: st.thin }));

  if (st.labels) {
    for (const r of rings) {
      if (!st.numbers && r !== scaleMax) continue;
      items.push(text(at(rOf(r), gapBearing), `${r}%`, st.small * 0.85, st.pal.soft, { align: "left", valign: "bottom" }));
    }
    // the calm share in the disc (or under it when the disc is too small)
    const word = `${calm}%`;
    const inside = CALM_R >= 2.2 * st.small && textWidth(word, st.small) <= CALM_R * 1.4;
    if (inside) {
      items.push(text(pt(0, st.numbers ? st.small * 0.7 : 0), word, st.small, st.pal.ink, { align: "centre", valign: "middle" }));
      if (st.numbers) items.push(text(pt(0, -st.small * 0.7), "calm", st.small, st.pal.soft, { align: "centre", valign: "middle" }));
    } else items.push(text(pt(0, -CALM_R - st.small * 0.4), `calm ${word}`, st.small, st.pal.soft, { align: "centre", valign: "top" }));

    // the compass points outside the rose: N bigger, then the eight main points; the sixteen-point names only when there is room
    const letter = R + 2.6 + st.text * 0.7;
    items.push(text(at(letter, 0), "N", st.text * 1.25, st.pal.ink, { align: "centre", valign: "middle", bold: true }));
    for (const [b, name] of [[90, "E"], [180, "S"], [270, "W"], [45, "NE"], [135, "SE"], [225, "SW"], [315, "NW"]] as const) {
      items.push(text(at(letter, b), name, st.text, st.pal.ink, { align: "centre", valign: "middle" }));
    }
    if (st.numbers && n === 16 && ctx.size >= 90) {
      for (let i = 1; i < n; i += 2) {
        items.push(text(at(letter, i * slot), POINTS16[i], st.small, st.pal.soft, { align: "centre", valign: "middle" }));
      }
    }
  }

  // the prevailing wind: an arrow from outside the rose pointing in, named at its outer end
  const top = prevailingIndex(share);
  const pb = top * slot;
  if (v.bool("Arrow")) {
    items.push(...arrow(at(1.38 * R, pb), at(1.12 * R, pb), heavier(inked(st.bold, st.pal.second), 1.5), st.text * 0.9));
    if (st.labels) {
      const a = at(1.38 * R + st.text * 0.6, pb);
      const len = Math.hypot(a.x, a.y) || 1;
      const ux = a.x / len;
      const uy = a.y / len;
      const align: Align = ux > 0.25 ? "left" : ux < -0.25 ? "right" : "centre";
      const valign: VAlign = uy > 0.25 ? "bottom" : uy < -0.25 ? "top" : "middle";
      const words = st.numbers ? `Prevailing wind: from the ${fullNames(n)[top]}, ${Math.round(share[top])}% of the time` : "Prevailing wind";
      items.push(text(a, words, st.small, st.pal.ink, { align, valign }));
    }
  }

  // the legend, down at the right of the rose
  if (st.labels) {
    const rows: LegendRow[] = [{ label: "Wind from each direction (% of the time)", fill: { color: st.pal.accent, opacity } }];
    if (strong.some((s) => s > 0)) rows.push({ label: "of which strong winds", fill: { color: darkTone, opacity } });
    items.push(...legend(st, pt(R * 1.2 + st.text * 4, -R * 0.7), rows));
  }

  const top3 = [...share].sort((a, b) => b - a).slice(0, 3).reduce((a, b) => a + b, 0);
  const place = v.str("Place").trim();
  const notes = [
    `Prevailing wind from the ${fullNames(n)[top]}, ${Math.round(share[top])}% of the time.`,
    `The top three directions together: ${Math.round(top3)}% of the time. Calm: ${calm}%.`,
    "Petals point to where the wind comes FROM.",
  ];
  if (ex) notes.push("Example figures for this kind of climate, not measurements: type your own from local records.");
  const what = ex ? ex.label : "typed figures";
  return finish(items, ctx, { title: "Wind Rose", subtitle: place ? `${place} · ${what}` : what, notes });
}

function fullNames(n: number): readonly string[] {
  return n === 16 ? FULL16 : FULL8;
}

const CHOICES: readonly Choice[] = [{ value: "own", label: "My own figures" }, ...EXAMPLES.map((e) => ({ value: e.key, label: e.label }))];
const ownOnly = (v: Values): boolean => v.pick("Example") === "own";

export const windRose: StudyKind = {
  name: "Rodeo Wind Rose",
  label: "Wind Rose",
  family: "climate",
  blurb: "Where the wind blows from, and how often",
  size: 110,
  fields: [
    { name: "Place", label: "Place name", type: "text", value: "London", group: "Wind" },
    { name: "Example", label: "Start from", type: "choice", value: "temperate", choices: CHOICES, group: "Wind" },
    { name: "Winds", label: "Share from each direction, N first, clockwise", type: "text", value: DEFAULT_WINDS, group: "Wind", when: ownOnly },
    { name: "Strong", label: "Of which strong winds (same order, optional)", type: "text", value: "", group: "Wind", when: ownOnly },
    { name: "Calm", label: "Calm (% of the time)", type: "number", value: 4, min: 0, max: 90, step: 1, group: "Wind" },
    { name: "Rings", label: "Percentage rings", type: "bool", value: true, group: "Diagram" },
    { name: "Arrow", label: "Mark the prevailing wind", type: "bool", value: true, group: "Diagram" },
  ],
  build,
};

registerStudy(windRose);
