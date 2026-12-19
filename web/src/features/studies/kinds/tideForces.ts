// Tide Forces: why the sea has springs and neaps. The Earth seen from above its north pole, the sea
// drawn (much exaggerated) as the bulge the moon's and the sun's pulls raise, the moon on its orbit at
// the chosen date's phase, and the sun off to the right. Pulls that line up make springs; pulls at
// right angles make neaps. The other view sets springs and neaps side by side at the mean pulls.

import type { Pt } from "@rodeo.build/vwx";
import { apsides, moonPhase, phaseEvents } from "@rodeo.build/astro/astro";
import { arc, arcPoints, bounds, circle, fill, pen, polar, polygon, pt, text, textWidth, type Box, type Item } from "@rodeo.build/site/draw";
import { registerStudy } from "../engine.ts";
import { lunarMonthSweep, type BuildContext, type StudyKind, type Values } from "@rodeo.build/site/kind";
import { arrow, clock, dateLabel, deg, finish, instant, localParts, sunDisc } from "@rodeo.build/site/kit";
import { mix, type Style } from "@rodeo.build/site/style";
import { tidalPull } from "@rodeo.build/astro/tide";

const RAD = Math.PI / 180;
const DAY = 86_400_000;

/** How far the pulls raise the sea in the picture, as a share of the sea's mean radius: visible, and never into the Earth. */
export const EXAGGERATION = 0.34;
/** The Earth's radius as a share of the picture's size. */
const EARTH = 0.085;
/** The Earth's radius as a share of the sea's mean radius: the sea's lowest point stays outside it. */
export const EARTH_OVER_SEA = 0.6;
/** The moon's orbit, the moon and the sun, as shares of the picture's size. */
const ORBIT = 0.36;
const MOON = 0.035;
const SUN_AT = 0.47;
const SUN = 0.06;
/** The mean pulls in metres (crest to trough), for the springs and neaps view. */
const MEAN_MOON = 0.536;
const MEAN_SUN = 0.246;
const MEAN_SHARE = MEAN_MOON / (MEAN_MOON + MEAN_SUN);
/** A pull of the average moon's share is this share of the size long. */
const ARROW = 0.11;
const SEA_POINTS = 72;

/** The two pulls combined at phase angle `a` (degrees): the bulge's height in metres, and the direction its crests point along (0 to 180). */
export function combined(M: number, S: number, a: number): { amplitude: number; axis: number } {
  const t = 2 * a * RAD;
  const amplitude = Math.sqrt(Math.max(0, M * M + S * S + 2 * M * S * Math.cos(t)));
  const axis = ((((Math.atan2(M * Math.sin(t), S + M * Math.cos(t)) / 2) / RAD) % 180) + 180) % 180;
  return { amplitude, axis };
}

/** The combined tide as a share of the biggest there is (springs, when the pulls line up). */
export function rangeShare(M: number, S: number, a: number): number {
  return combined(M, S, a).amplitude / (M + S);
}

/** The sea's radius at angle `theta` (degrees) as a share of its mean radius: both pulls, exaggerated. */
export function seaFactor(M: number, S: number, a: number, theta: number): number {
  const m = M / (M + S);
  const s = S / (M + S);
  return 1 + EXAGGERATION * (m * Math.cos(2 * (theta - a) * RAD) + s * Math.cos(2 * theta * RAD));
}

/** The sea's outline in paper mm about the Earth's centre, for a picture of `size`. */
export function seaOutline(M: number, S: number, a: number, size: number): Pt[] {
  const R = (EARTH * size) / EARTH_OVER_SEA;
  return Array.from({ length: SEA_POINTS }, (_, i) => {
    const t = (360 * i) / SEA_POINTS;
    return polar(pt(0, 0), R * seaFactor(M, S, a, t), t);
  });
}

/** The pulls at an instant: the moon's and the sun's in metres, the phase angle, the moon's distance and phase name. */
export function pullsAt(ms: number): { moon: number; sun: number; angle: number; km: number; phase: string; share: number } {
  const p = tidalPull(ms);
  const now = moonPhase(ms);
  return { moon: p.moon, sun: p.sun, angle: now.angle, km: now.km, phase: now.name, share: rangeShare(p.moon, p.sun, now.angle) };
}

/** A distance in km, to 100 km, with thousands marked. */
function kmText(n: number): string {
  return String(Math.round(n / 100) * 100).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** What a picture has drawn so far, so that its labels can be placed clear of it. */
interface Scene {
  readonly c: Pt;
  readonly re: number;
  readonly R: number;
  readonly sea: (theta: number) => number;
  readonly sun: Pt;
  readonly moon: Pt;
  moonTip: Pt;
  sunTip: Pt;
  readonly items: Item[];
  readonly discs: { readonly c: Pt; readonly r: number }[];
  readonly segs: [Pt, Pt][];
  readonly boxes: Box[];
  /** points on the bulge outlines: labels keep off them, but they are not solid */
  readonly dots: Pt[];
}

function insideSea(s: Scene, p: Pt): boolean {
  const dx = p.x - s.c.x;
  const dy = p.y - s.c.y;
  const r = Math.hypot(dx, dy);
  if (r < s.re) return true;
  return r < s.sea((Math.atan2(dy, dx) / RAD));
}

/** The box a line of text takes, as draw.ts measures it. */
function boxOf(str: string, size: number, at: Pt, align: "left" | "centre" | "right", valign: "top" | "middle" | "bottom"): Box {
  const w = textWidth(str, size);
  const h = size * 1.3;
  const dx = align === "centre" ? -w / 2 : align === "right" ? -w : 0;
  const dy = valign === "top" ? -h : valign === "middle" ? -h / 2 : 0;
  return { x0: at.x + dx, y0: at.y + dy, x1: at.x + dx + w, y1: at.y + dy + h };
}

/** Whether a text box lies clear of the picture's discs, its pulls, the sea and the other texts. */
function clearOf(s: Scene, b: Box): boolean {
  const m = 0.4;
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

/**
 * A line of text `gap` mm out from `anchor`, turned to `prefer` degrees, at the first spot in turn
 * clear of the picture and the texts already placed; it reads away from the anchor. When no spot is
 * clear it is left out rather than set over something.
 */
function label(s: Scene, str: string, size: number, color: string, anchor: Pt, prefer: number, gap: number): void {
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
      if (clearOf(s, box)) {
        s.items.push(text(at, str, size, color, { align, valign }));
        s.boxes.push(box);
        return;
      }
    }
  }
}

/** One picture: the sea, the Earth, the orbit, the sun and the moon at phase angle `a`, and the pulls as arrows. */
function picture(st: Style, c: Pt, U: number, a: number, M: number, S: number, o: { bulges: boolean; arrows: boolean; turn: boolean; sunAt?: number; sun?: boolean }): Scene {
  const re = EARTH * U;
  const R = re / EARTH_OVER_SEA;
  const sea = (theta: number): number => R * seaFactor(M, S, a, theta);
  const w = st.weight;
  const share = M / (M + S);
  const sunShare = S / (M + S);
  const at = (r: number, theta: number): Pt => polar(c, r, theta);
  const outline = (radius: (theta: number) => number): Pt[] =>
    Array.from({ length: SEA_POINTS }, (_, i) => {
      const t = (360 * i) / SEA_POINTS;
      return at(radius(t), t);
    });
  const sunC = at((o.sunAt ?? SUN_AT) * U, 0);
  const moonC = at(ORBIT * U, a);
  const items: Item[] = [];
  const sc: Scene = { c, re, R, sea, sun: sunC, moon: moonC, moonTip: c, sunTip: c, items, discs: [], segs: [], boxes: [], dots: [] };

  // the sea, then the moon's and the sun's own bulges over it, dashed
  items.push(polygon(outline(sea), { pen: pen(mix(st.pal.water, st.pal.ink, 0.35), 0.15 * w), fill: fill(st.pal.water, Math.min(1, 0.35 + 0.6 * st.fills)), smooth: true }));
  if (o.bulges && st.grid) {
    const own = [outline((t) => R * (1 + EXAGGERATION * share * Math.cos(2 * (t - a) * RAD))), outline((t) => R * (1 + EXAGGERATION * sunShare * Math.cos(2 * t * RAD)))];
    items.push(polygon(own[0], { pen: pen(st.pal.accent, 0.2 * w, { dash: [1.2, 0.9] }) }));
    items.push(polygon(own[1], { pen: pen(st.pal.warm, 0.2 * w, { dash: [1.2, 0.9] }) }));
    sc.dots.push(...own[0], ...own[1]);
  }

  // the Earth: its day half lit, its night half dark
  items.push(polygon(arcPoints(c, re, -90, 180, 6), { fill: fill(st.pal.cool) }));
  items.push(polygon(arcPoints(c, re, 90, 180, 6), { fill: fill(st.pal.dark) }));
  items.push(circle(c, re, { pen: pen(st.pal.soft, 0.15 * w) }));
  sc.discs.push({ c, r: re });
  if (o.turn && st.labels) {
    // the Earth turns counter-clockwise once a day
    const r = 0.55 * re;
    items.push(arc(c, r, 205, 75, pen(st.pal.light, 0.3 * w)));
    items.push(...arrow(at(r, 262), at(r, 281), pen(st.pal.light, 0.3 * w), 0.018 * U));
  }

  // the moon's orbit, the sun, and the moon on it: its sun side lit
  items.push(polygon(arcPoints(c, ORBIT * U, 0, 360, 4), { pen: pen(st.pal.soft, 0.15 * w, { dash: [1.2, 0.9] }) }));
  if (o.sun !== false) {
    items.push(...sunDisc(sunC, SUN * U, st));
    sc.discs.push({ c: sunC, r: SUN * U * 1.8 });
  }
  const mr = MOON * U;
  items.push(circle(moonC, mr, { fill: fill(st.pal.dark) }));
  items.push(polygon(arcPoints(moonC, mr, -90, 180, 10), { fill: fill(st.pal.light) }));
  items.push(circle(moonC, mr, { pen: pen(st.pal.soft, 0.1 * w) }));
  sc.discs.push({ c: moonC, r: mr + 0.3 });

  // the pulls: toward each body along its angle, and the far side's pull away from it, thinner
  if (o.arrows) {
    const d = 0.02 * U;
    const gap = 0.012 * U;
    const len = (s: number): number => Math.min(0.12 * U, (ARROW * U * s) / MEAN_SHARE);
    const pulls = [
      { th: a, l: len(share), color: st.pal.accent, side: -1, far: false, moon: true },
      { th: 0, l: len(sunShare), color: st.pal.warm, side: 1, far: false, moon: false },
      { th: a + 180, l: len(share), color: st.pal.accent, side: -1, far: true, moon: true },
      { th: 180, l: len(sunShare), color: st.pal.warm, side: 1, far: true, moon: false },
    ];
    for (const p of pulls) {
      // the moon's lanes run to the right of its arrow, the sun's to the left, so the two never share a line
      const base = polar(at(sea(p.th) + gap, p.th), d, p.th + 90 * p.side);
      const tip = polar(base, p.l, p.th);
      items.push(...arrow(base, tip, p.far ? pen(p.color, 0.3 * w, { opacity: 0.6 }) : pen(p.color, 0.45 * w), 0.02 * U));
      sc.segs.push([base, tip]);
      if (!p.far && p.moon) sc.moonTip = tip;
      if (!p.far && !p.moon) sc.sunTip = tip;
    }
  }
  return sc;
}

function dateView(v: Values, ctx: BuildContext): Item[] {
  const st = ctx.style;
  const U = ctx.size;
  const zone = v.num("UtcOffset");
  const date = v.date("Date");
  const hours = v.time("Time");
  const t0 = instant(date, hours, zone);
  const p = pullsAt(t0);
  const M = p.moon;
  const S = p.sun;
  const a = p.angle;
  const sc = picture(st, pt(0, 0), U, a, M, S, { bulges: v.bool("Bulges"), arrows: v.bool("Arrows"), turn: true });

  if (st.labels) {
    label(sc, st.numbers ? `Moon · ${kmText(p.km)} km` : "Moon", st.text, st.pal.ink, sc.moon, a, MOON * U + 1);
    label(sc, "Sun", st.text, st.pal.ink, sc.sun, 90, SUN * U * 1.8 + 1);
  }
  if (st.numbers) {
    label(sc, "150 million km away, not to scale", st.small, st.pal.soft, sc.sun, -90, SUN * U * 1.8 + 1);
    if (v.bool("Arrows")) {
      label(sc, `Moon's pull ${M.toFixed(2)} m`, st.small, st.pal.ink, sc.moonTip, a - 90, 1);
      label(sc, `Sun's pull ${S.toFixed(2)} m`, st.small, st.pal.ink, sc.sunTip, 90, 1);
    }
  }
  if (st.labels) {
    // high and low water: at the bulge's crests and the sides between them
    const phi = combined(M, S, a).axis;
    for (const [th, str] of [
      [phi, "High water"],
      [phi + 180, "High water"],
      [phi + 90, "Low water"],
      [phi + 270, "Low water"],
    ] as const) {
      label(sc, str, st.small, st.pal.ink, polar(pt(0, 0), sc.sea(th), th), th, 0.8);
    }
    label(sc, "one turn a day", st.small, st.pal.soft, polar(pt(0, 0), sc.R * 1.05, 235), 235, 0.6);
  }

  // the caption under the picture: the phase, the angle between the moon and the sun, and what the pulls do
  const r = ((a % 180) + 180) % 180;
  const gap = Math.min(r, 180 - r);
  const wording = gap < 20 ? "The pulls line up: spring tides." : gap > 70 ? "The pulls are at right angles: neap tides." : "The pulls partly add: tides between neaps and springs.";
  if (st.labels) {
    const b = bounds(sc.items) ?? { x0: 0, y0: 0, x1: U, y1: U };
    const caption = [`${dateLabel(date)}: ${p.phase}, the moon ${deg(Math.round(a) % 360)} from the sun.`, wording, `Tides about ${Math.round(p.share * 100)}% of the biggest springs.`].join("\n");
    sc.items.push(text(pt(b.x0, b.y0 - st.text * 1.2), caption, st.small, st.pal.soft, { valign: "top" }));
  }

  const notes: string[] = [];
  if (st.numbers) {
    notes.push(`Pulls at this moment: the moon ${M.toFixed(2)} m, the sun ${S.toFixed(2)} m, a ratio of ${(M / S).toFixed(1)} to 1.`);
    const near = apsides(t0 - 16 * DAY, t0 + 16 * DAY).find((e) => Math.abs(e.ms - t0) < 2 * DAY);
    if (near) {
      const days = Math.round((t0 - near.ms) / DAY);
      const when = days === 0 ? `on the day of ${near.kind === "perigee" ? "perigee" : "apogee"}` : `${Math.abs(days)} day${Math.abs(days) > 1 ? "s" : ""} ${days > 0 ? "after" : "before"} ${near.kind}`;
      notes.push(`Moon ${kmText(p.km)} km away, ${when}: the moon's pull is ${near.kind === "perigee" ? "stronger" : "weaker"} than average.`);
    } else notes.push(`Moon ${kmText(p.km)} km away.`);
    const next = phaseEvents(t0, t0 + 35 * DAY).find((e) => e.ms > t0 && (e.quarter === 0 || e.quarter === 2));
    if (next) {
      const l = localParts(next.ms, zone);
      notes.push(`Next springs follow the ${next.quarter === 0 ? "new" : "full"} moon of ${dateLabel(l, false)} at ${clock(l.hours)} (a day or two after it).`);
    }
    notes.push("A picture of the forces only: the real sea lags behind them and each coast answers in its own way.");
  }
  return finish(sc.items, ctx, { title: "Tide Forces", subtitle: "The Earth from above the north pole; the sea's bulge much exaggerated", notes });
}

/** Springs and neaps side by side at the mean pulls, each its own picture. */
function springNeapView(ctx: BuildContext, bulges: boolean, arrows: boolean): Item[] {
  const st = ctx.style;
  const U = ctx.size;
  const H = U / 2;
  const M = MEAN_MOON;
  const S = MEAN_SUN;
  const items: Item[] = [];
  const cells = [
    { cx: -0.27 * U, a: 0, faint: 180, faintText: "or full moon", title: "Springs", sub: "The moon and the sun pull along one line" },
    { cx: 0.27 * U, a: 90, faint: 270, faintText: "or last quarter", title: "Neaps", sub: "They pull at right angles" },
  ];
  for (const k of cells) {
    // one sun stands at the far right for both pictures, so the moon never looks to be in front of it
    const sunAt = 0.62;
    const sc = picture(st, pt(k.cx, 0), H, k.a, M, S, { bulges, arrows, turn: false, sunAt, sun: false });
    const faintC = polar(sc.c, ORBIT * H, k.faint);
    sc.items.push(circle(faintC, MOON * H, { pen: pen(st.pal.soft, 0.12 * st.weight, { dash: [0.8, 0.8] }) }));
    sc.discs.push({ c: faintC, r: MOON * H });
    const share = rangeShare(M, S, k.a);
    if (st.labels) {
      label(sc, k.faintText, st.small, st.pal.soft, faintC, k.faint, MOON * H + 1);
      // the title and the line under it sit over the picture, centred on it
      const xT = k.cx + ((sunAt + SUN - (ORBIT + MOON)) / 2) * H;
      const top = (ORBIT + MOON) * H;
      const yS = top + 2;
      const yT = yS + st.small * 1.3 + st.text * 0.8;
      sc.items.push(text(pt(xT, yS), k.sub, st.small, st.pal.soft, { align: "centre" }));
      sc.items.push(text(pt(xT, yT), k.title, st.text, st.pal.ink, { align: "centre", bold: true }));
      if (st.numbers) sc.items.push(text(pt(xT, -top - st.text * 3.5), `${Math.round(share * 100)}% of the spring range`, st.small, st.pal.soft, { align: "centre", valign: "top" }));
    }
    items.push(...sc.items);
  }
  const sunC = pt(0.27 * U + 0.62 * H, 0);
  items.push(...sunDisc(sunC, SUN * H, st));
  const notes: string[] = [];
  if (st.numbers) {
    notes.push(`Mean pulls: the moon ${M.toFixed(2)} m, the sun ${S.toFixed(2)} m (crest to trough, on an ocean-covered Earth).`);
    notes.push(`Springs: the pulls add, a range of ${combined(M, S, 0).amplitude.toFixed(2)} m. Neaps: they partly cancel, ${combined(M, S, 90).amplitude.toFixed(2)} m.`);
    notes.push("A picture of the forces only: the real sea lags behind them and each coast answers in its own way.");
  }
  return finish(items, ctx, { title: "Tide Forces", subtitle: "Springs and neaps from above the north pole, at mean pulls; the bulge much exaggerated", notes });
}

function build(v: Values, ctx: BuildContext): Item[] {
  if (v.pick("View") === "springneap") return springNeapView(ctx, v.bool("Bulges"), v.bool("Arrows"));
  return dateView(v, ctx);
}

const onDate = (v: Values): boolean => v.pick("View") === "date";

export const tideForces: StudyKind = {
  name: "Rodeo Tide Forces",
  label: "Tide Forces",
  family: "moon",
  blurb: "How the moon and the sun pull the sea into tides",
  size: 170,
  fields: [
    { name: "View", label: "Show", type: "choice", value: "date", choices: [{ value: "date", label: "On a date" }, { value: "springneap", label: "Springs and neaps side by side" }], group: "Tide" },
    { name: "Date", label: "Date", type: "date", value: "2026-06-25", group: "Tide", today: true, when: onDate },
    { name: "Time", label: "Clock time", type: "time", value: "12:00", group: "Tide", when: onDate },
    { name: "UtcOffset", label: "Clock ahead of UTC (h)", type: "number", value: 0, min: -12, max: 14, step: 0.5, group: "Tide", when: onDate },
    { name: "Bulges", label: "Show the moon's and the sun's own bulges", type: "bool", value: true, group: "Diagram" },
    { name: "Arrows", label: "Show the pulls", type: "bool", value: true, group: "Diagram" },
  ],
  // the moon round its orbit and the sea's bulge following it, from springs to neaps and back
  sweeps: (v) => [lunarMonthSweep(v, "Date", "Time", { View: "date" })],
  build,
};

registerStudy(tideForces);
