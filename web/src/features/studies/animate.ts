// A study as an animation: one of its settings run from one value to another, a frame for each
// step. Any date, time or number a study has can be run (the sun through a day or a year, the moon
// through its month, a block pulled apart), and a kind may add ways of its own (kind.ts's sweeps: a
// Shadow Plan's one shadow moving through the day). This file works out what can be run, the
// settings of each frame and the frames' items with one box round them all, so the picture holds
// still while its parts move. It is pure; animateWindow.ts plays and exports what it gives.

import type { RecordValue } from "@rodeo.build/vwx";
import { sunDay } from "@rodeo.build/astro/astro";
import { bounds, type Box, type Item } from "@rodeo.build/site/draw";
import { renderStudy, valuesProblem, type StudyEnv } from "./engine.ts";
import { allFields, isoDate, parseDate, parseTime, valuesOf, type DateParts, type StudyKind, type Sweep, type Values } from "@rodeo.build/site/kind";

const DAY_MS = 86_400_000;
/** Settings that make no animation worth having: the figure's size, and where its place's clock stands. */
const NEVER = new Set(["Size", "TextSize", "Longitude", "UtcOffset"]);
export const MAX_FRAMES = 240;

/** "13:30" for a time in hours; 24 stays "24:00". */
function clockText(hours: number): string {
  const m = Math.round(Math.min(24, Math.max(0, hours)) * 60);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function dayNumber(d: DateParts): number {
  return Math.round(Date.UTC(d.year, d.month - 1, d.day) / DAY_MS);
}

function dateOfDay(n: number): string {
  const d = new Date(n * DAY_MS);
  return isoDate({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() });
}

/** The day `days` after a date, as "2026-07-21". */
export function addDays(date: string, days: number): string {
  const d = parseDate(date);
  return d ? dateOfDay(dayNumber(d) + days) : date;
}

/** The hours of daylight to run a sun study's clock through: sunrise to sunset on its date at its place, to the quarter hour. */
function daylightSpan(kind: StudyKind, v: Values): [string, string] | null {
  const names = new Set(allFields(kind).map((f) => f.name));
  if (kind.family !== "sun" || !names.has("Latitude") || !names.has("Date")) return null;
  const d = v.date("Date");
  const light = sunDay(d.year, d.month, d.day, v.num("Latitude"), v.num("Longitude"), v.num("UtcOffset")).crossing(-0.833);
  if (light === "up" || light === "down") return null;
  const from = Math.max(0, Math.floor(light.rise * 4) / 4);
  const to = Math.min(24, Math.ceil(light.set * 4) / 4);
  return to - from >= 1 ? [clockText(from), clockText(to)] : null;
}

/** The ways a study of `kind` with settings `given` can be animated: its kind's own first, then its dates, times and numbers. */
export function sweepsOf(kind: StudyKind, given: Readonly<Record<string, RecordValue>>): Sweep[] {
  const v = valuesOf(kind, given);
  const fields = allFields(kind).filter((f) => !NEVER.has(f.name) && (!f.when || f.when(v)));
  const out: Sweep[] = [...(kind.sweeps?.(v) ?? [])];
  const light = daylightSpan(kind, v);
  for (const f of fields) {
    if (f.type === "date") {
      // a year for what follows the seasons, a month for what follows the moon
      const year = kind.family === "sun" || fields.some((x) => x.name === "Year");
      const from = isoDate(v.date(f.name));
      out.push({ key: `field:${f.name}`, label: f.label, type: "date", from, to: addDays(from, year ? 364 : 29), frames: year ? 53 : 30, apply: (at) => ({ [f.name]: String(at) }) });
    }
  }
  for (const f of fields) {
    if (f.type === "time") out.push({ key: `field:${f.name}`, label: f.label, type: "time", from: light?.[0] ?? "00:00", to: light?.[1] ?? "24:00", frames: 49, apply: (at) => ({ [f.name]: String(at) }) });
  }
  for (const f of fields) {
    if (f.type !== "number" && f.type !== "integer") continue;
    const now = v.num(f.name);
    const whole = f.type === "integer";
    // the whole of a short range (0 to 1, a few dozen steps); else from what it is to twice that, for the user to set
    const ranged = f.min !== undefined && f.max !== undefined && (f.max - f.min) / (f.step ?? 1) <= 120;
    const from = ranged ? f.min! : now;
    const to = ranged ? f.max! : Math.min(f.max ?? Infinity, now === 0 ? 1 : now * 2);
    out.push({ key: `field:${f.name}`, label: f.label, type: "number", from, to, frames: whole ? Math.min(49, Math.abs(to - from) + 1) : 25, apply: (at) => ({ [f.name]: whole ? Math.round(Number(at)) : Number(at) }) });
  }
  return out;
}

/** A sweep's end as a number to step between: a time in hours, a date in days, a number as it is; null when it isn't one. */
export function sweepNumber(type: Sweep["type"], value: RecordValue): number | null {
  if (type === "time") return parseTime(String(value));
  if (type === "date") {
    const d = parseDate(String(value));
    return d ? dayNumber(d) : null;
  }
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && String(value).trim() !== "" ? n : null;
}

/** What a sweep's step is called on a frame: "13:30", "2026-06-21" or a number to three places. */
export function sweepValue(type: Sweep["type"], n: number): RecordValue {
  if (type === "time") return clockText(n);
  if (type === "date") return dateOfDay(Math.round(n));
  return Math.round(n * 1000) / 1000;
}

export interface FramePlan {
  /** the settings each frame changes, in the order they play */
  readonly frames: readonly Record<string, RecordValue>[];
  /** what each frame's step is */
  readonly at: readonly RecordValue[];
  /** what each frame is labelled with: "13:30", "21 June 2026", "Strata dip (°) 4" */
  readonly captions: readonly string[];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A frame's label: the sweep's own, else its step written out. */
function captionOf(sweep: Sweep, at: RecordValue): string {
  if (sweep.caption) return sweep.caption(at);
  if (sweep.type === "date") {
    const d = parseDate(String(at));
    return d ? `${d.day} ${MONTHS[d.month - 1]} ${d.year}` : String(at);
  }
  return sweep.type === "time" ? String(at) : `${sweep.label} ${Math.round(Number(at) * 100) / 100}`;
}

/**
 * The frames of a sweep run from `from` to `to` in `count` steps (at least 2, at most MAX_FRAMES;
 * a date never steps by less than a day), there and back again with `bounce`. Throws, with what to
 * type, when an end is not a value of the sweep's sort.
 */
export function planFrames(sweep: Sweep, from: RecordValue, to: RecordValue, count: number, bounce = false): FramePlan {
  const a = sweepNumber(sweep.type, from);
  const b = sweepNumber(sweep.type, to);
  if (a === null || b === null) throw new Error(sweep.type === "time" ? "From and To take times such as 13:30." : sweep.type === "date" ? "From and To take dates such as 2026-06-21." : "From and To take numbers.");
  let n = Math.max(2, Math.min(MAX_FRAMES, Math.round(count) || 2));
  if (sweep.type === "date") n = Math.max(2, Math.min(n, Math.abs(b - a) + 1));
  const steps: number[] = Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
  // back again without showing either end twice running
  if (bounce) steps.push(...steps.slice(1, -1).reverse());
  const at = steps.map((x) => sweepValue(sweep.type, x));
  return { frames: at.map((x) => sweep.apply(x)), at, captions: at.map((x) => captionOf(sweep, x)) };
}

export interface Frames {
  readonly items: readonly (readonly Item[])[];
  /** one box round every frame's drawing */
  readonly box: Box;
}

/** The union of two boxes. */
function grown(a: Box | null, b: Box | null): Box | null {
  if (!a) return b && { ...b };
  if (!b) return a;
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

/** Why a plan's frames can't be a kind's settings (a step outside what a setting takes), or null. */
export function planProblem(kind: StudyKind, plan: FramePlan): string | null {
  for (const f of plan.frames) {
    const problem = valuesProblem(kind, f);
    if (problem) return problem;
  }
  return null;
}

/**
 * Draws a plan's frames, one a call of `step` (which may wait, so a window can stay live and show
 * how far it has got; it stops the work by answering false), and the box round them all.
 */
export async function drawFrames(kind: StudyKind, base: Readonly<Record<string, RecordValue>>, plan: FramePlan, env: StudyEnv, step?: (done: number, of: number) => boolean | Promise<boolean>): Promise<Frames | null> {
  const items: Item[][] = [];
  let box: Box | null = null;
  // a frame the same as the one before it (a date stepping slower than the frames) is drawn once
  let lastKey = "";
  for (const [i, f] of plan.frames.entries()) {
    const key = JSON.stringify(f);
    const drawn = key === lastKey && items.length ? items[items.length - 1] : renderStudy(kind, { ...base, ...f }, env);
    lastKey = key;
    items.push(drawn);
    box = grown(box, bounds(drawn));
    if (step && (await step(i + 1, plan.frames.length)) === false) return null;
  }
  return box ? { items, box } : null;
}

/** drawFrames at once, for checks and anything that need not stay live. */
export function drawFramesNow(kind: StudyKind, base: Readonly<Record<string, RecordValue>>, plan: FramePlan, env: StudyEnv = { scale: 1, north: 0 }): Frames | null {
  const items = plan.frames.map((f) => renderStudy(kind, { ...base, ...f }, env));
  const box = items.reduce<Box | null>((b, it) => grown(b, bounds(it)), null);
  return box ? { items, box } : null;
}
