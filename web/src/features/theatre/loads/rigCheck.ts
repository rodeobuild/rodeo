// The drawn rigging checked against what hangs on it (Stage > Loads and Power > Load Check): each truss or pipe (a
// member) with its instruments and rigging loads, its own weight, its hoists in order, what each hoist carries and
// a status. A straight member with hoists is solved as a continuous beam (loadBeam.ts); a bent one is weighed only.
// Pure: points in plan mm, weights in kg (words in lb when `imperial`). A planning check, not an engineer's
// calculation: it leaves out cable, shackles, bridles and dynamic loads. The shapes come from rigging/types.ts.

import type { Pt } from "@rodeo.build/vwx";
import type { Fixture } from "@rodeo.build/stage/fixture";
import { solveBeam, type BeamResult, type PointLoad } from "@rodeo.build/stage/loadBeam";
import type { RigHoist, RigLoad, RigMember, Rigging } from "../rigging/types.ts";

/** A device or hoist is in reach of a member when its middle line passes within half its width plus this, mm. */
export const REACH_MM = 150;
/** A member on one hoist hangs level when its centre of gravity is this near the hoist, mm. */
const BALANCE_MM = 50;
/** A spread load is cut into point loads no longer than this, mm (at least MIN_SLICES of them). */
export const SLICE_MM = 100;
const MIN_SLICES = 8;
/** Pounds in a kilogram, as loadsUi.ts has it. */
const LB_PER_KG = 2.20462;
/** Reactions and totals within this many kg of zero are zero. */
const EPS_KG = 0.05;

/** One instrument hung on a member. */
export interface DeviceOn {
  readonly fixtureId: string;
  readonly label: string;
  readonly kg: number;
  /** mm from the member's first end of its middle line */
  readonly alongMm: number;
}

/** One rigging load on a member, from `fromMm` to `toMm` along it (the same for a point load). */
export interface LoadOn {
  readonly id: string;
  readonly name: string;
  readonly kg: number;
  readonly fromMm: number;
  readonly toMm: number;
}

/** One hoist on a member. `reactionKg` is what the member takes at it (null for a bent member, which isn't solved). */
export interface HoistOn {
  readonly id: string;
  readonly hoistId: string;
  readonly memberId: string;
  readonly memberName: string;
  /** where it is in plan, mm */
  readonly at: Pt;
  readonly alongMm: number;
  readonly reactionKg: number | null;
  /** the hoist's own weight with its chain, which its point carries besides what it lifts */
  readonly ownKg: number;
  /** the reaction plus the hoist's own weight: what its point carries (null when the member isn't solved) */
  readonly totalKg: number | null;
  /** what it may lift, kg; 0 when not set */
  readonly capacityKg: number;
  /** totalKg as a share of capacityKg (null when no capacity is set) */
  readonly usePct: number | null;
  /** the member pulls it up: the reaction is negative */
  readonly lifts: boolean;
  /** how far totalKg is over capacityKg, kg; 0 when not over */
  readonly overKg: number;
}

export interface MemberCheck {
  readonly member: RigMember;
  readonly devices: readonly DeviceOn[];
  readonly loads: readonly LoadOn[];
  /** the member's own weight, kg */
  readonly ownKg: number;
  /** the instruments and rigging loads on it, kg */
  readonly hungKg: number;
  /** all of it: hung plus its own weight */
  readonly totalKg: number;
  /** in order along the member */
  readonly hoists: readonly HoistOn[];
  /** the solved beam; null for a bent member or one with no hoists */
  readonly beam: BeamResult | null;
  readonly maxMomentKgM: number;
  readonly maxShearKg: number;
  readonly status: string;
  readonly level: "ok" | "unset" | "bad";
}

export interface RigCheck {
  readonly members: readonly MemberCheck[];
  /** instruments no drawn member takes: they are checked as positions, as before */
  readonly unassignedFixtures: readonly Fixture[];
  /** hoists no drawn member is in reach of */
  readonly unassignedHoists: readonly RigHoist[];
  /** rigging loads no drawn member is in reach of */
  readonly unassignedLoads: readonly RigLoad[];
}

interface Along {
  readonly alongMm: number;
  readonly dist: number;
}

/** Where a point lies along a member's middle line (from its first point, mm) and how far it is from that line. */
function alongOf(path: readonly Pt[], p: Pt): Along {
  if (path.length === 0) return { alongMm: 0, dist: Infinity };
  if (path.length === 1) return { alongMm: 0, dist: Math.hypot(p.x - path[0]!.x, p.y - path[0]!.y) };
  let best: Along = { alongMm: 0, dist: Infinity };
  let run = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const sx = b.x - a.x;
    const sy = b.y - a.y;
    const len2 = sx * sx + sy * sy;
    const len = Math.sqrt(len2);
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * sx + (p.y - a.y) * sy) / len2)) : 0;
    const d = Math.hypot(p.x - (a.x + t * sx), p.y - (a.y + t * sy));
    if (d < best.dist - 1e-9) best = { alongMm: run + t * len, dist: d };
    run += len;
  }
  return best;
}

/**
 * The member a point belongs to, from `pool` (the members it may be on). Those whose middle line the point is in
 * reach of; of those, the one whose height is nearest `heightMm` when given, then the nearest in plan.
 */
function choose(pool: readonly RigMember[], p: Pt, heightMm: number | null, named = false): { member: RigMember; along: Along } | null {
  const scored = pool.map((member) => ({ member, along: alongOf(member.path, p) }));
  // a device's named member takes it whatever the reach: the nearest of them when none is in reach
  const near = scored.filter((s) => s.along.dist <= s.member.widthMm / 2 + REACH_MM);
  const cands = near.length || !named ? near : scored;
  if (cands.length === 0) return null;
  cands.sort((a, b) => {
    if (heightMm !== null) {
      const dh = Math.abs(a.member.heightMm - heightMm) - Math.abs(b.member.heightMm - heightMm);
      if (Math.abs(dh) > 1e-6) return dh;
    }
    return a.along.dist - b.along.dist;
  });
  return { member: cands[0]!.member, along: cands[0]!.along };
}

/** The point loads a rigging load makes on its member: a point at once, or a spread one cut into slices. */
function pointsOf(fromMm: number, toMm: number, kg: number): PointLoad[] {
  if (toMm - fromMm < 1) return [{ atMm: fromMm, kg }];
  const n = Math.max(MIN_SLICES, Math.ceil((toMm - fromMm) / SLICE_MM));
  return Array.from({ length: n }, (_, i) => ({ atMm: fromMm + ((i + 0.5) * (toMm - fromMm)) / n, kg: kg / n }));
}

/** A kg figure in the drawing's units, as the status words say it: whole numbers. */
function unitWords(kg: number, imperial: boolean): string {
  return imperial ? `${Math.ceil(kg * LB_PER_KG - 0.01)} lb` : `${Math.ceil(kg - 0.01)} kg`;
}

/** The status of a straight member with hoists, from its solved reactions and its limits. */
function statusOf(
  member: RigMember,
  hoists: readonly HoistOn[],
  devices: readonly DeviceOn[],
  loads: readonly LoadOn[],
  hungKg: number,
  centreMm: number | null,
  imperial: boolean,
): { status: string; level: "ok" | "unset" | "bad" } {
  const words: string[] = [];
  let level: "ok" | "unset" | "bad" = "ok";
  const bad = (w: string): void => {
    words.push(w);
    level = "bad";
  };
  const label = (h: HoistOn, i: number): string => h.hoistId || `Hoist ${i + 1}`;
  hoists.forEach((h, i) => {
    if (h.lifts) bad(`${label(h, i)} lifts off`);
    if (h.overKg > EPS_KG) bad(`${label(h, i)} over by ${unitWords(h.overKg, imperial)}`);
  });
  if (member.maxPointKg > 0 && [...devices.map((d) => d.kg), ...loads.filter((l) => l.fromMm === l.toMm).map((l) => l.kg)].some((kg) => kg > member.maxPointKg)) bad("Over max point load");
  if (member.maxSpreadKgPerM > 0 && hungKg / (member.lengthMm / 1000) > member.maxSpreadKgPerM) bad("Over max spread load");
  if (hoists.length === 1 && centreMm !== null && Math.abs(hoists[0]!.alongMm - centreMm) > BALANCE_MM) bad("Not balanced on one hoist");
  // what the sums can't know is said, never passed as OK: a weight or a capacity that isn't given counts as nothing
  const unset = (w: string): void => {
    words.push(w);
    if (level === "ok") level = "unset";
  };
  const blank = devices.filter((d) => !(d.kg > 0)).length + loads.filter((l) => !(l.kg > 0)).length;
  if (blank > 0) unset(blank === 1 ? "1 thing on it has no weight" : `${blank} things on it have no weight`);
  if (!(member.kgPerM > 0)) unset("Its own weight isn't set");
  if (hoists.some((h) => h.capacityKg <= 0)) unset("No capacity set");
  return { status: words.length ? words.join(" · ") : "OK", level };
}

/**
 * Checks the drawn rigging against the instruments. A device belongs to the member its Position names; with none,
 * to the member in reach of it (nearest, and of crossing members the one at its height). Rigging loads and hoists
 * take the member in reach of them the same way. Loads past a member's end count at the end. A bent member is
 * weighed only, and its hoists are not shared with another member. `imperial` words the status in lb.
 */
export function checkRig(rigging: Rigging, fixtures: readonly Fixture[], imperial = false): RigCheck {
  const members = rigging.members;
  const devicesBy = new Map<string, DeviceOn[]>();
  const loadsBy = new Map<string, LoadOn[]>();
  const hoistsBy = new Map<string, Array<{ hoist: RigHoist; alongMm: number }>>();
  const unassignedFixtures: Fixture[] = [];
  const unassignedHoists: RigHoist[] = [];
  const unassignedLoads: RigLoad[] = [];

  for (const f of fixtures) {
    const name = f.position.trim();
    const named = name === "" ? [] : members.filter((m) => m.name !== "" && m.name === name);
    const hit = named.length ? choose(named, f.at, f.heightMm, true) : choose(members, f.at, f.heightMm);
    if (!hit) {
      unassignedFixtures.push(f);
      continue;
    }
    const list = devicesBy.get(hit.member.id) ?? [];
    list.push({ fixtureId: f.id, label: f.label, kg: f.weightKg, alongMm: hit.along.alongMm });
    devicesBy.set(hit.member.id, list);
  }

  for (const load of rigging.loads) {
    const pts = load.path;
    if (pts.length === 0) {
      unassignedLoads.push(load);
      continue;
    }
    const mid: Pt = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
    const hit = choose(members, mid, null);
    if (!hit) {
      unassignedLoads.push(load);
      continue;
    }
    // the load lies from where its first point is along the member to where its last is, past an end counting at it
    const a = Math.min(hit.member.lengthMm, alongOf(hit.member.path, pts[0]!).alongMm);
    const b = Math.min(hit.member.lengthMm, alongOf(hit.member.path, pts[pts.length - 1]!).alongMm);
    const list = loadsBy.get(hit.member.id) ?? [];
    list.push({ id: load.id, name: load.name, kg: load.kg, fromMm: Math.min(a, b), toMm: Math.max(a, b) });
    loadsBy.set(hit.member.id, list);
  }

  for (const hoist of rigging.hoists) {
    const hit = choose(members, hoist.at, null);
    if (!hit) {
      unassignedHoists.push(hoist);
      continue;
    }
    const list = hoistsBy.get(hit.member.id) ?? [];
    list.push({ hoist, alongMm: hit.along.alongMm });
    hoistsBy.set(hit.member.id, list);
  }

  const out = members.map((member): MemberCheck => {
    const devices = devicesBy.get(member.id) ?? [];
    const loads = loadsBy.get(member.id) ?? [];
    const ownKg = (member.kgPerM * member.lengthMm) / 1000;
    const hungKg = devices.reduce((s, d) => s + d.kg, 0) + loads.reduce((s, l) => s + l.kg, 0);
    const sorted = [...(hoistsBy.get(member.id) ?? [])].sort((p, q) => p.alongMm - q.alongMm);
    const solved = member.straight && sorted.length > 0;
    const pointLoads: PointLoad[] = [...devices.map((d) => ({ atMm: d.alongMm, kg: d.kg })), ...loads.flatMap((l) => pointsOf(l.fromMm, l.toMm, l.kg))];
    const beam = solved ? solveBeam(member.lengthMm, sorted.map((s) => s.alongMm), pointLoads, member.kgPerM) : null;

    const hoists: HoistOn[] = sorted.map((s, i) => {
      const reactionKg = beam ? beam.reactionsKg[i] ?? 0 : null;
      const hoistOwnKg = s.hoist.ownKg;
      const totalKg = reactionKg === null ? null : reactionKg + hoistOwnKg;
      const cap = s.hoist.capacityKg;
      return {
        id: s.hoist.id,
        hoistId: s.hoist.hoistId,
        memberId: member.id,
        memberName: member.name,
        at: s.hoist.at,
        alongMm: s.alongMm,
        reactionKg,
        ownKg: hoistOwnKg,
        totalKg,
        capacityKg: cap,
        usePct: cap > 0 && totalKg !== null ? (totalKg / cap) * 100 : null,
        lifts: reactionKg !== null && reactionKg < -EPS_KG,
        overKg: cap > 0 && totalKg !== null && totalKg > cap ? totalKg - cap : 0,
      };
    });

    let status: string;
    let level: MemberCheck["level"];
    if (!member.straight) {
      status = "Bent: total only";
      level = "unset";
    } else if (sorted.length === 0) {
      status = "No hoists on it";
      level = "unset";
    } else {
      // where the member and all it holds would balance
      const all = hungKg + ownKg;
      const turn = devices.reduce((s, d) => s + d.kg * d.alongMm, 0) + loads.reduce((s, l) => s + (l.kg * (l.fromMm + l.toMm)) / 2, 0) + (ownKg * member.lengthMm) / 2;
      ({ status, level } = statusOf(member, hoists, devices, loads, hungKg, all > 0 ? turn / all : null, imperial));
    }
    return {
      member,
      devices,
      loads,
      ownKg,
      hungKg,
      totalKg: hungKg + ownKg,
      hoists,
      beam,
      maxMomentKgM: beam?.maxMomentKgM ?? 0,
      maxShearKg: beam?.maxShearKg ?? 0,
      status,
      level,
    };
  });
  return { members: out, unassignedFixtures, unassignedHoists, unassignedLoads };
}
