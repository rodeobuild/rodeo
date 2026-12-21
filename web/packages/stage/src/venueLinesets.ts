// Linesets: the fly lines (battens) a show hangs instruments and cloth from, as data, and the checks
// Stage > Linesets… and its hang plot read. A lineset's load is its own weight plus the instruments whose
// Position is its name; the other checks flag what sits too close to another line, to heat or to the
// grid, or a cloth that reaches below the floor at trim. Pure: lengths in mm, weights in kg. Leaves out
// the hoists and the rigging's own limits (PositionInfo) and anything the drawing doesn't say.

import { NO_WASM } from "@rodeo.build/format";
import type { Lineset, LinesetKind, VenueInfo } from "./showTypes.ts";
import type { Fixture } from "./fixture.ts";
import { wasm } from "./wasm.ts";

/** The kinds a lineset can be, in the order the window lists them. */
export const LINESET_KINDS: readonly { readonly value: LinesetKind; readonly label: string }[] = [
  { value: "empty", label: "Empty" },
  { value: "electric", label: "Electric" },
  { value: "border", label: "Border" },
  { value: "leg", label: "Leg" },
  { value: "drop", label: "Drop" },
  { value: "scenery", label: "Scenery" },
  { value: "truss", label: "Truss" },
];

/** A kind as typed: its name in any case; anything else is "empty". */
export function kindOf(text: string): LinesetKind {
  const t = text.trim().toLowerCase();
  return LINESET_KINDS.find((k) => k.value === t)?.value ?? "empty";
}

/** The distances the checks use, mm. */
export const CLEARANCE = {
  /** two linesets closer than this are flagged */
  closeMm: 150,
  /** an electric within this of a drop or leg is flagged (heat and clearance) */
  heatMm: 300,
  /** an out trim this close to the grid is flagged */
  outGridMm: 1000,
} as const;

/** A new lineset's trim heights, mm: hung in at 6 m, flown out to 13 m. */
const IN_TRIM_MM = 6000;
const OUT_TRIM_MM = 13000;

/** A fresh id for a lineset. */
export function newLinesetId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return "ls" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/** The most linesets one call may make: more would never finish (stage.wasm refuses it too). */
export const MAX_LINESETS = 10000;

/**
 * `count` linesets from `firstUp` (upstage of the plaster line), `spacing` apart, numbered from `firstName`.
 * Each is an electric hung in at 6 m and flown out to 13 m, with no cloth and nothing on it yet. The heights come from
 * stage.wasm when it is in use; the ids and names are made here.
 */
export function newLinesets(count: number, firstUp: number, spacing: number, battenMm: number, capacityKg: number, firstName = 1): Lineset[] {
  if (count > MAX_LINESETS) throw new RangeError(`a venue has at most ${MAX_LINESETS} linesets`);
  const out = wasm.call(4902, [new Float64Array([count, firstUp, spacing])]);
  const ups = out === NO_WASM ? linesetUpsTs(count, firstUp, spacing) : Array.from(out as Float64Array);
  return ups.map((upMm, i) => ({
    id: newLinesetId(),
    name: String(firstName + i),
    upMm,
    battenMm,
    capacityKg,
    inTrimMm: IN_TRIM_MM,
    outTrimMm: OUT_TRIM_MM,
    kind: "electric",
    hung: "",
    weightKg: 0,
    clothMm: 0,
  }));
}

/** A hang plot label: where it starts (screen y runs down) and its length along the run. */
export interface HangLabel {
  readonly x: number;
  readonly base: number;
  readonly len: number;
}

/**
 * Each label's level in the hang plot, in the order given: the least level at which no earlier label runs into it (each
 * level is `level` above the one before, on screen). From stage.wasm when it is in use.
 */
// The fast lane's input and answer, kept between calls (made again only when a list's length changes): no array per call.
let HANG_IN = new Float64Array(0);
let HANG_OUT = new Float64Array(0);

export function hangLevels(labels: readonly HangLabel[], level: number): number[] {
  const n = 2 + 3 * labels.length;
  if (HANG_IN.length !== n) HANG_IN = new Float64Array(n);
  HANG_IN[0] = level;
  HANG_IN[1] = labels.length;
  for (let k = 0; k < labels.length; k++) {
    const l = labels[k]!;
    HANG_IN[2 + 3 * k] = l.x;
    HANG_IN[3 + 3 * k] = l.base;
    HANG_IN[4 + 3 * k] = l.len;
  }
  if (HANG_OUT.length < labels.length) HANG_OUT = new Float64Array(labels.length);
  const k = wasm.fastInto(4903, HANG_IN, HANG_OUT);
  if (k < 0 || k > HANG_OUT.length) return hangLevelsTs(labels, level);
  const out: number[] = new Array(k);
  for (let i = 0; i < k; i++) out[i] = HANG_OUT[i]!;
  return out;
}

/** hangLevels' TypeScript body (the one that runs without stage.wasm). */
export function hangLevelsTs(labels: readonly HangLabel[], level: number): number[] {
  const placed: { x: number; y: number; len: number }[] = [];
  return labels.map((it) => {
    let L = 0;
    while (placed.some((s) => clashes(s, { x: it.x, y: it.base - L * level, len: it.len }))) L++;
    placed.push({ x: it.x, y: it.base - L * level, len: it.len });
    return L;
  });
}

/** Whether label b runs into label a: the two lie within a text's height across the run and overlap along it. */
function clashes(a: { x: number; y: number; len: number }, b: { x: number; y: number; len: number }): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const across = 0.71 * (dx + dy);
  const along = 0.71 * (dx - dy);
  return Math.abs(across) < 12 && along < a.len && along + b.len > 0;
}

/** newLinesets' heights (its TypeScript body, which runs without stage.wasm): firstUp + i * spacing for each of them. */
export function linesetUpsTs(count: number, firstUp: number, spacing: number): number[] {
  if (count > MAX_LINESETS) throw new RangeError(`a venue has at most ${MAX_LINESETS} linesets`);
  const ups: number[] = [];
  for (let i = 0; i < Math.max(0, Math.round(count)); i++) ups.push(firstUp + i * spacing);
  return ups;
}

/** What one lineset carries and what's wrong with it. */
export interface LinesetCheck {
  readonly id: string;
  /** the instruments whose Position is this lineset's name */
  readonly instruments: number;
  readonly instrumentKg: number;
  /** its own weight plus the instruments', kg */
  readonly usedKg: number;
  /** its capacity beyond its pipe, kg; 0 when not set (no limit) */
  readonly capacityKg: number;
  readonly overweight: boolean;
  readonly flags: readonly string[];
}

const kg = (n: number): string => `${Math.round(n * 10) / 10} kg`;
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

/** The kinds' indexes in LINESET_KINDS (venue_linesets.rs's codes); a kind not listed is 7. */
const kindCode = (k: LinesetKind): number => {
  const i = LINESET_KINDS.findIndex((x) => x.value === k);
  return i < 0 ? 7 : i;
};

/**
 * Each lineset's load and flags. The venue's checks (upstage of the stage depth, a batten wider than
 * the stage, trims above the grid) run only when there's a venue to check against. From stage.wasm when
 * it is in use: the instruments are matched by name here, the numbers and the which-lineset lists come
 * from the module, and the flags' text is written here.
 */
export function linesetProblems(linesets: readonly Lineset[], fixtures: readonly Fixture[], venue: VenueInfo | null): LinesetCheck[] {
  const hungOf = linesets.map((ls) => fixtures.filter((f) => f.position.trim() === ls.name.trim()));
  const instrumentKgs = hungOf.map((hung) => sum(hung.map((f) => f.weightKg)));
  // the first lineset with each id: another lineset is one with another id
  const firstOf = new Map<string, number>();
  linesets.forEach((ls, k) => {
    if (!firstOf.has(ls.id)) firstOf.set(ls.id, k);
  });
  const flat = new Float64Array(5 + 10 * linesets.length);
  flat[0] = linesets.length;
  flat[1] = venue ? 1 : 0;
  flat[2] = venue?.stageDepthMm ?? 0;
  flat[3] = venue?.stageWidthMm ?? 0;
  flat[4] = venue?.gridHeightMm ?? 0;
  linesets.forEach((ls, k) => {
    const b = 5 + 10 * k;
    flat[b] = ls.upMm;
    flat[b + 1] = ls.battenMm;
    flat[b + 2] = ls.capacityKg;
    flat[b + 3] = ls.inTrimMm;
    flat[b + 4] = ls.outTrimMm;
    flat[b + 5] = ls.weightKg;
    flat[b + 6] = ls.clothMm;
    flat[b + 7] = kindCode(ls.kind);
    flat[b + 8] = instrumentKgs[k]!;
    flat[b + 9] = firstOf.get(ls.id)!;
  });
  const out = wasm.call(4901, [flat]);
  if (out === NO_WASM) return linesetProblemsTs(linesets, fixtures, venue);
  const f = out as Float64Array;
  let at = 0;
  return linesets.map((ls, k) => {
    const hung = hungOf[k]!;
    const instrumentKg = instrumentKgs[k]!;
    const usedKg = f[at++]!;
    const overweight = f[at++] === 1;
    const bits = f[at++]!;
    const close: number[] = [];
    for (let n = f[at++]!; n > 0; n--) close.push(f[at++]!);
    const near: number[] = [];
    for (let n = f[at++]!; n > 0; n--) near.push(f[at++]!);
    const flags: string[] = [];
    if (overweight) flags.push(`Overweight: ${kg(usedKg)} on ${kg(ls.capacityKg)}`);
    if (close.length) flags.push(`Within ${CLEARANCE.closeMm} mm of ${close.map((j) => linesets[j]!.name).join(", ")}`);
    if (near.length) flags.push(`Within ${CLEARANCE.heatMm} mm of ${near.map((j) => `${linesets[j]!.kind} ${linesets[j]!.name}`).join(", ")}`);
    if (venue) {
      if (bits & 1) flags.push("Upstage of the stage depth");
      if (bits & 2) flags.push("Batten wider than the stage");
      if (bits & 4) flags.push("In trim above the grid");
      if (bits & 8) flags.push(`Out trim within ${CLEARANCE.outGridMm / 1000} m of the grid`);
    }
    if (bits & 16) flags.push("Cloth reaches below the floor at trim");
    return { id: ls.id, instruments: hung.length, instrumentKg, usedKg, capacityKg: ls.capacityKg, overweight, flags };
  });
}

/** linesetProblems' TypeScript body (the one that runs without stage.wasm). */
export function linesetProblemsTs(linesets: readonly Lineset[], fixtures: readonly Fixture[], venue: VenueInfo | null): LinesetCheck[] {
  return linesets.map((ls) => {
    const hung = fixtures.filter((f) => f.position.trim() === ls.name.trim());
    const instrumentKg = sum(hung.map((f) => f.weightKg));
    const usedKg = ls.weightKg + instrumentKg;
    const overweight = ls.capacityKg > 0 && usedKg > ls.capacityKg;
    const flags: string[] = [];
    if (overweight) flags.push(`Overweight: ${kg(usedKg)} on ${kg(ls.capacityKg)}`);

    const close = linesets.filter((o) => o.id !== ls.id && Math.abs(o.upMm - ls.upMm) < CLEARANCE.closeMm);
    if (close.length) flags.push(`Within ${CLEARANCE.closeMm} mm of ${close.map((o) => o.name).join(", ")}`);

    if (ls.kind === "electric") {
      const near = linesets.filter((o) => (o.kind === "drop" || o.kind === "leg") && Math.abs(o.upMm - ls.upMm) < CLEARANCE.heatMm);
      if (near.length) flags.push(`Within ${CLEARANCE.heatMm} mm of ${near.map((o) => `${o.kind} ${o.name}`).join(", ")}`);
    }

    if (venue) {
      if (ls.upMm > venue.stageDepthMm) flags.push("Upstage of the stage depth");
      if (ls.battenMm > venue.stageWidthMm) flags.push("Batten wider than the stage");
      if (ls.inTrimMm > venue.gridHeightMm) flags.push("In trim above the grid");
      if (ls.outTrimMm > venue.gridHeightMm - CLEARANCE.outGridMm) flags.push(`Out trim within ${CLEARANCE.outGridMm / 1000} m of the grid`);
    }

    if ((ls.kind === "border" || ls.kind === "leg") && ls.clothMm > 0 && ls.inTrimMm - ls.clothMm < 0) flags.push("Cloth reaches below the floor at trim");

    return { id: ls.id, instruments: hung.length, instrumentKg, usedKg, capacityKg: ls.capacityKg, overweight, flags };
  });
}
