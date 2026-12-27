// The Trim tool's plan for one hovered path: the stretch a click at a point removes, given the
// paths of the other objects it can be cut by. Pure: no DOM, no store. The tool reads the
// objects and their paths; this only decides the range.
//
// One call per pointer move in geom.wasm (trimPlan.rs, module 90, op 9001): the hovered path,
// the click, and every boundary path as one flat list with the start of each. trimPlanTs is the
// TypeScript body the module matches to the bit. A Trim hover over one layer holds the boundary list in the module
// (HeldTrimBoundaries, ops 9002 to 9004), so a move sends only the hovered path, the click and the object to leave out.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { intersections, needsTs, nearestParam, pathArg, selfCrossings, trimRange, type CutPath } from "./cutting.ts";
import { wasm } from "./wasm.ts";

/** The stretch a trim click at `at` removes from `path`, cut by `boundaries`; null when there is none (a closed path with fewer than two crossings). */
export function trimPlan(path: CutPath, at: Pt, boundaries: readonly CutPath[]): { readonly t0: number; readonly t1: number } | null {
  // the module knows circles and straight chains only: ellipses and polylines with arcs are cut here
  if (needsTs(path) || boundaries.some(needsTs)) return trimPlanTs(path, at, boundaries);
  const args = trimPlanArgs(path, at, boundaries);
  const out = wasm.call(9001, args);
  if (out === NO_WASM) return trimPlanTs(path, at, boundaries);
  return rangeOf(out);
}

/** The module's arguments for trimPlan: [path, at, boundaries end to end, the start of each boundary]. */
export function trimPlanArgs(path: CutPath, at: Pt, boundaries: readonly CutPath[]): [Float64Array, number[], Float64Array, Float64Array] {
  const parts = boundaries.map(pathArg);
  let total = 0;
  for (const part of parts) total += part.length;
  const flat = new Float64Array(total);
  const starts = new Float64Array(parts.length);
  let at0 = 0;
  parts.forEach((part, i) => {
    starts[i] = at0;
    flat.set(part, at0);
    at0 += part.length;
  });
  return [pathArg(path), [at.x, at.y], flat, starts];
}

/** The module's answer as the range: [t0, t1], or null. */
export function rangeOf(out: unknown): { readonly t0: number; readonly t1: number } | null {
  if (out === null) return null;
  const f = out as number[];
  return { t0: f[0]!, t1: f[1]! };
}

/** The TypeScript body of trimPlan (trimPlanTs, the module's fallback). */
export function trimPlanTs(path: CutPath, at: Pt, boundaries: readonly CutPath[]): { readonly t0: number; readonly t1: number } | null {
  const own = selfCrossings(path);
  const hits = intersections(path, boundaries);
  return trimRange(path, nearestParam(path, at), own.length > 0 ? [...hits, ...own].sort((x, y) => x - y) : hits);
}

const HOLD_OP = 9002;
const DROP_OP = 9003;
const PLAN_HELD_OP = 9004;

let nextKey = 1;

/** Drops a list whose holder was collected without an explicit drop. */
const registry = new FinalizationRegistry<number>((key) => {
  wasm.call(DROP_OP, [key]);
});

/** A layer's boundary list as the module keeps it: its paths, and each object's id by position. */
export interface BoundaryList {
  readonly ids: readonly string[];
  readonly paths: readonly CutPath[];
}

/**
 * One layer's boundaries kept in geom.wasm under a key (ops 9002 to 9004), so a Trim hover sends the hovered path, the
 * click and the position of the object to leave out, not the whole layer. The list is made on the first ask for a layer
 * signature `sig` (what the boundaries depend on: a change of it drops the copy and makes the next one), and again when the
 * module lost it. `plan` answers trimPlanTs over the list without the object `skip`; undefined when no module answers, and
 * the caller then runs trimPlanTs over its own list.
 *
 * The module knows circles and straight chains only. An ellipse or a polyline with arcs on the layer is kept aside: the
 * module's answer stands while none of them crosses the hovered path, and TypeScript plans over the whole list when one
 * does, or when the hovered path is such a shape itself.
 */
export class HeldTrimBoundaries {
  private key = 0;
  private token: object | null = null;
  private sig: string | null = null;
  /** each object's position in the module's list */
  private positions = new Map<string, number>();
  private list: BoundaryList = { ids: [], paths: [] };
  /** the boundaries only TypeScript cuts exactly, left out of the module's list: their positions in `list` */
  private aside: number[] = [];

  /** Lets the module drop the list (the layer changed). */
  drop(): void {
    const key = this.key;
    this.key = 0;
    this.sig = null;
    this.positions = new Map();
    this.list = { ids: [], paths: [] };
    this.aside = [];
    if (!key) return;
    if (this.token) registry.unregister(this.token);
    this.token = null;
    wasm.call(DROP_OP, [key]);
  }

  /** trimPlanTs's answer for `path` at `at` over the layer `sig`, the object `skip` left out. */
  plan(sig: string, load: () => BoundaryList, path: CutPath, at: Pt, skip: string): { readonly t0: number; readonly t1: number } | null | undefined {
    if (sig !== this.sig) {
      this.drop();
      if (!this.hold(load)) return undefined;
      this.sig = sig;
    }
    const { ids, paths } = this.list;
    if (needsTs(path) || (this.aside.length > 0 && intersections(path, this.aside.filter((i) => ids[i] !== skip).map((i) => paths[i]!)).length > 0)) {
      return trimPlanTs(path, at, paths.filter((_, i) => ids[i] !== skip));
    }
    let out = this.ask(path, at, skip);
    if (out === -1) {
      // the module lost the list: make it again and ask once more
      this.drop();
      if (!this.hold(load)) return undefined;
      this.sig = sig;
      out = this.ask(path, at, skip);
    }
    if (out === -1 || out === NO_WASM) return undefined;
    return rangeOf(out);
  }

  private ask(path: CutPath, at: Pt, skip: string): unknown {
    return wasm.call(PLAN_HELD_OP, [this.key, pathArg(path), [at.x, at.y], this.positions.get(skip) ?? -1]);
  }

  /** Keeps the list in the module under a new key. False when no module answers. */
  private hold(load: () => BoundaryList): boolean {
    const list = load();
    const aside: number[] = [];
    const plain: number[] = [];
    list.paths.forEach((path, i) => (needsTs(path) ? aside : plain).push(i));
    const parts = plain.map((i) => pathArg(list.paths[i]!));
    let total = 0;
    for (const part of parts) total += part.length;
    const flat = new Float64Array(total);
    const starts = new Float64Array(parts.length);
    let at0 = 0;
    parts.forEach((part, i) => {
      starts[i] = at0;
      flat.set(part, at0);
      at0 += part.length;
    });
    const key = nextKey++;
    if (wasm.call(HOLD_OP, [key, flat, starts]) === NO_WASM) return false;
    this.key = key;
    this.token = {};
    registry.register(this, key, this.token);
    this.positions = new Map(plain.map((i, k): [string, number] => [list.ids[i]!, k]));
    this.list = list;
    this.aside = aside;
    return true;
  }
}
