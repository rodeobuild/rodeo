// Cursor snapping. Object snaps come from the drawn layers and are ranked:
// end and intersection, then centre, midpoint, and nearest point on an edge.
// The grid is the fallback when no object snap is within the snap radius. The
// Snapping palette turns each kind of object snap on or off (store.snapKinds)
// and sets the radius and the grid spacing (store.snapSettings).
//
// Smart points, as Vectorworks has them: a point snap the cursor rests on for a
// moment is acquired (the last few are kept), and away from objects the cursor
// then lines up with them, horizontally, vertically or both, along dashed guides.
// An acquired end of a slanted straight edge also offers that edge's extension.
// The datum (store.datum, G over the drawing) lines the cursor up the same way, and with
// Use datum offset the points that far from it along its extensions snap ("datum").
//
// While a tool draws from a point (a line's start, a polyline's last vertex),
// the snaps also offer the points where a line from it would touch a circle or
// arc (tangent) or meet a straight edge square (perpendicular).
//
// Point candidates and edges are kept in uniform grids, brought up to date lazily
// after each change: a layer whose objects are the same keeps its points and
// edges, and one an edit changed swaps out those of the objects that changed.
// Intersections and nearest points are computed on the fly
// from the edges near the cursor, so they cost nothing elsewhere. Arcs are
// approximated by chords sized to the current zoom (a fraction of a pixel).

import type { Affine, ObjectInfo, Pt } from "@rodeo.build/vwx";
import { mapShape } from "@rodeo.build/vwx/model";
import { prefs } from "./prefs.ts";
import { store, type ObjectSnapKind } from "./state.ts";
import { hiddenVersion } from "./hiddenObjects.ts";
import { listChange, type Scene } from "./scene.ts";
import type { View } from "./view.ts";
import { ownLayout } from "./ownLayout.ts";
import { edgeOnPoint, movedSnaps, pickedPoint, type MovedSnaps } from "./moveSnap.ts";
import { niceStep } from "@rodeo.build/geom/geom";
import {
  edgeSnap,
  hitAt,
  packEdgeHead,
  packEdges,
  prefer,
  snapHitOf,
  type SnapHit as Hit,
} from "@rodeo.build/geom/snapCore";
import { HeldSnaps, moduleInUse } from "@rodeo.build/geom/snapHeld";
import {
  BoxGrid,
  flatShape,
  snapsOfFlat,
  type Edge,
  type FlatShape,
  type PointCand,
} from "@rodeo.build/geom/snapGrid";

/** The module lost the snaps it held (or cannot answer): the pass is made again in TypeScript. */
class ModuleLost extends Error {}

/** The point kinds by their number in the module (0 end, 1 mid, 2 center). */
const KIND_NAMES = ["end", "mid", "center", "quadrant"] as const;

/** What the cursor snapped to. "grid" is the fallback when no object snap is in range. */
export type SnapKind =
  | "end"
  | "mid"
  | "center"
  | "quadrant"
  | "intersection"
  | "tangent"
  | "perpendicular"
  | "nearest"
  | "align"
  | "extension"
  | "datum"
  | "grid";


export interface SnapResult {
  readonly pos: Pt;
  readonly kind: SnapKind | null;
  /** for "align" and "extension": the acquired points the cursor lines up with */
  readonly guides?: readonly Pt[];
}

/** Whether a point kind is on: quadrants come under the Centres switch, with the centres they belong to. */
function pointKindOn(on: Record<ObjectSnapKind, boolean>, kind: "end" | "mid" | "center" | "quadrant"): boolean {
  return kind === "quadrant" ? on.center : on[kind];
}

/** The snaps that can be acquired as smart points: those that stay put whatever the tool draws from. */
const ACQUIRABLE: ReadonlySet<SnapKind> = new Set<SnapKind>(["end", "mid", "center", "quadrant", "intersection"]);
/** Ends round a dragged object tried against its edges; where there are more it only snaps by its points. */
const MAX_POINTS_ROUND = 600;
/** Smart points kept; acquiring another drops the oldest. */
const MAX_ACQUIRED = 4;

/** An acquired smart point, with the outward directions of the slanted straight edges that end there. */
interface Acquired extends Pt {
  readonly dirs: readonly Pt[];
}

/**
 * A layer's snap points and edges, made from its objects in order: object i's points are
 * points[pointAt[i]] up to points[pointAt[i + 1]], and its edges likewise.
 */
/** A snap point or edge: the object (TypeScript mode) or its item id in the module's grids (module mode). */
type PointH = PointCand | number;
type EdgeH = Edge | number;

interface LayerSnaps {
  readonly objects: readonly ObjectInfo[];
  readonly points: readonly PointH[];
  readonly edges: readonly EdgeH[];
  readonly pointAt: Int32Array;
  readonly edgeAt: Int32Array;
}

/** Points and edges to take out of the grids or put in. */
interface Snaps {
  readonly points: PointH[];
  readonly edges: EdgeH[];
}

/** Puts the snaps of objects [from, to) of `s` in `into`. */
function take(into: Snaps, s: LayerSnaps, from = 0, to = s.objects.length): void {
  for (let i = s.pointAt[from]; i < s.pointAt[to]; i++) into.points.push(s.points[i]);
  for (let i = s.edgeAt[from]; i < s.edgeAt[to]; i++) into.edges.push(s.edges[i]);
}

export class Snapper {
  /** the grids of the TypeScript mode (mode "js"); fresh whenever the mode changes */
  private points = new BoxGrid<PointCand>();
  private edges = new BoxGrid<Edge>();
  /** the grids in geom.wasm (mode "module"), which hold the snaps' items and answer the queries */
  private readonly held = new HeldSnaps();
  /** where the snaps are kept: in the module, or as objects in TypeScript (null before the first build) */
  private mode: "module" | "js" | null = null;
  /** set when the module lost or cannot answer: the snaps are kept in TypeScript until the next invalidate */
  private moduleFailed = false;
  /** by layer id, kept while the layer's objects and what shows of them stay the same */
  private layers = new Map<string, LayerSnaps>();
  /** the layers whose snaps the grids hold */
  private gridded = new Map<string, LayerSnaps>();
  /** what decides which objects show (see visibilityKey) when the layers' snaps were made */
  private shows = "";
  private builtFor: string | null = null;
  /** the snaps under a viewport's open annotations (backdropSnaps), and the scene revision they were made at */
  private backdrop: { id: string; revision: number; snaps: LayerSnaps } | null = null;
  private stale = true;
  /** drawable ids under the last `exclude` set (selections hold containers) */
  private excluded: { ids: ReadonlySet<string>; leaves: ReadonlySet<string> } | null = null;
  /** smart points, oldest first */
  private acquired: Acquired[] = [];
  /** the point snap the cursor rests on, and since when */
  private resting: { x: number; y: number; since: number } | null = null;

  constructor(private readonly scene: Scene) {}

  /** The smart points acquired so far, oldest first. */
  get acquiredPoints(): readonly Pt[] {
    return this.acquired;
  }

  invalidate(): void {
    this.stale = true;
    this.excluded = null;
    this.moduleFailed = false;
  }

  /**
   * Snaps `raw`, ignoring the points and edges of `exclude` and everything inside those objects.
   * `from` is the point the tool draws from, if any, for tangent and perpendicular snaps.
   */
  snap(raw: Pt, view: View, exclude?: ReadonlySet<string>, from: Pt | null = null): SnapResult {
    try {
      return this.snapOnce(raw, view, exclude, from);
    } catch (e) {
      if (!(e instanceof ModuleLost)) throw e;
      // the module lost the snaps: they are made again in TypeScript
      this.moduleFailed = true;
      this.stale = true;
      return this.snapOnce(raw, view, exclude, from);
    }
  }

  private snapOnce(raw: Pt, view: View, exclude: ReadonlySet<string> | undefined, from: Pt | null): SnapResult {
    if (store.snapObjects) {
      this.ensureBuilt();
      const r = store.snapSettings.radiusPx / view.scale;
      const hit = this.objectSnap(raw, r, view.scale, exclude && this.leavesOf(exclude), from);
      const smart = store.snapKinds.smart;
      // the datum's offset points, where nearer than any object snap
      const off = smart ? datumOffsetSnap(raw, r) : null;
      if (off && (!hit || off.d < hit.d)) return { pos: off.at, kind: "datum" };
      if (hit) {
        if (smart && ACQUIRABLE.has(hit.kind)) this.rest(hit);
        return { pos: { x: hit.x, y: hit.y }, kind: hit.kind };
      }
      this.resting = null;
      const aligned = smart ? this.align(raw, r, view, from) : null;
      if (aligned) return aligned;
    }
    if (store.snapGrid) {
      // a rotated plan's grid lies along the screen, from its pivot
      const g = gridStep(view.scale);
      const q = view.toPlan(raw);
      return { pos: view.fromPlan({ x: Math.round(q.x / g) * g, y: Math.round(q.y / g) * g }), kind: "grid" };
    }
    return { pos: raw, kind: null };
  }

  /** What the objects of `ids` snap by as they are dragged, and the point of theirs the press at `at` picked them up by, if it was on one. */
  movedSnaps(ids: ReadonlySet<string>, at: Pt, view: View): { own: MovedSnaps; picked: Pt | null } {
    const own = movedSnaps(this.scene.expand(ids).flatMap(({ obj }) => (this.scene.isObjectVisible(obj) ? [obj] : [])));
    const on = store.snapKinds;
    return { own, picked: store.snapObjects ? pickedPoint(own, at, store.snapSettings.radiusPx / view.scale, (k) => pointKindOn(on, k)) : null };
  }

  /**
   * The snap of a selection dragged by `d`: the shift nearest it that puts a point of the selection's own on another
   * object's, else a point of either on the other's edge. `exclude` are the objects moved. Null when nothing is near.
   */
  snapMoved(own: MovedSnaps, d: Pt, view: View, exclude: ReadonlySet<string>): { d: Pt; pos: Pt; kind: SnapKind } | null {
    if (!store.snapObjects) return null;
    try {
      this.ensureBuilt();
      const r = store.snapSettings.radiusPx / view.scale;
      const on = store.snapKinds;
      const leaves = this.leavesOf(exclude);
      let best: { hit: Hit; d: Pt } | null = null;
      for (const p of own.points) {
        if (!pointKindOn(on, p.kind)) continue;
        const at = { x: p.x + d.x, y: p.y + d.y };
        const hit = this.objectSnap(at, r, view.scale, leaves, null);
        // a point anywhere on an edge ranks after every point, the nearest of each kind first
        if (hit && (!best || (hit.kind === "nearest") < (best.hit.kind === "nearest") || ((hit.kind === "nearest") === (best.hit.kind === "nearest") && hit.d < best.hit.d))) {
          best = { hit, d: { x: d.x + hit.x - at.x, y: d.y + hit.y - at.y } };
        }
      }
      if (best && best.hit.kind !== "nearest") return { d: best.d, pos: { x: best.hit.x, y: best.hit.y }, kind: best.hit.kind };
      const flush = on.nearest ? edgeOnPoint(own, d, this.pointsRound(own, d, r, leaves), r) : null;
      if (flush && (!best || flush.off < best.hit.d)) return { d: flush.d, pos: flush.pos, kind: "nearest" };
      return best && { d: best.d, pos: { x: best.hit.x, y: best.hit.y }, kind: best.hit.kind };
    } catch (e) {
      if (!(e instanceof ModuleLost)) throw e;
      // made again in TypeScript at the next move
      this.moduleFailed = true;
      this.stale = true;
      return null;
    }
  }

  /** The ends of other objects round the moved edges; none where the drawing is so dense that no one of them is meant. */
  private pointsRound(own: MovedSnaps, d: Pt, r: number, exclude: ReadonlySet<string>): Pt[] {
    if (!own.edges.length || !store.snapKinds.end) return [];
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const e of own.edges) {
      x0 = Math.min(x0, e.ax, e.bx);
      y0 = Math.min(y0, e.ay, e.by);
      x1 = Math.max(x1, e.ax, e.bx);
      y1 = Math.max(y1, e.ay, e.by);
    }
    const win = [x0 + d.x - r, y0 + d.y - r, x1 + d.x + r, y1 + d.y + r] as const;
    const hidden = this.hiddenOwner();
    const skipped = (owner: string): boolean => !!(exclude.has(owner) || hidden?.(owner));
    const out: Pt[] = [];
    if (this.mode === "module") {
      const sig = [exclude, store.editGroupId, prefs().showOthersEditing, this.scene.document, this.scene.revision];
      const got = this.held.points(...win, sig, skipped);
      if (got === null) throw new ModuleLost();
      for (let i = 0; i < got.length; i += 3) if (got[i + 2] === 0) out.push({ x: got[i], y: got[i + 1] });
    } else {
      for (const c of this.points.query(...win)) if (c.kind === "end" && !skipped(c.owner)) out.push({ x: c.x, y: c.y });
    }
    return out.length > MAX_POINTS_ROUND ? [] : out;
  }

  /** Forgets the smart points. */
  clearAcquired(): void {
    this.acquired = [];
    this.resting = null;
  }

  /** Notes the cursor on a point snap; once it has rested there as long as Smart Point Settings say, the point is acquired. */
  private rest(hit: Hit): void {
    const now = performance.now();
    const r = this.resting;
    if (!r || r.x !== hit.x || r.y !== hit.y) {
      this.resting = { x: hit.x, y: hit.y, since: now };
      return;
    }
    if (now - r.since < store.snapSettings.acquireSec * 1000 || this.acquired.some((a) => a.x === hit.x && a.y === hit.y)) return;
    this.acquired = [...this.acquired, { x: hit.x, y: hit.y, dirs: this.edgeEndsAt(hit) }].slice(-MAX_ACQUIRED);
  }

  /**
   * Unit directions pointing out of `p` along the straight edges that end there,
   * leaving out horizontal and vertical ones (lining up covers those).
   */
  private edgeEndsAt(p: Pt): Pt[] {
    const eps = 1e-6 * Math.max(1, Math.abs(p.x), Math.abs(p.y));
    const dirs: Pt[] = [];
    for (const e of this.straightEdgesNear(p.x - eps, p.y - eps, p.x + eps, p.y + eps)) {
      const atA = Math.abs(e.ax - p.x) <= eps && Math.abs(e.ay - p.y) <= eps;
      const atB = Math.abs(e.bx - p.x) <= eps && Math.abs(e.by - p.y) <= eps;
      if (atA === atB) continue;
      const dx = atA ? e.ax - e.bx : e.bx - e.ax;
      const dy = atA ? e.ay - e.by : e.by - e.ay;
      const len = Math.hypot(dx, dy);
      if (!(len > 0)) continue;
      const u = { x: dx / len, y: dy / len };
      if (Math.abs(u.x) < 1e-9 || Math.abs(u.y) < 1e-9) continue;
      if (!dirs.some((d) => Math.abs(d.x - u.x) < 1e-9 && Math.abs(d.y - u.y) < 1e-9)) dirs.push(u);
    }
    return dirs;
  }

  /**
   * Lines `raw` up with the nearest smart point in x, in y, or both, within `r`;
   * the other coordinate stays free (on the grid when grid snapping is on). Or,
   * when nearer, puts it on the extension of an edge ending at a smart point.
   * Null when no smart point is in line. In Rodeo's own layout the point a tool draws from (`from`) is
   * one too, so a line comes out level or upright without holding a key.
   */
  private align(raw: Pt, r: number, view: View, from: Pt | null): SnapResult | null {
    let vx: { a: Pt; d: number } | null = null;
    let hy: { a: Pt; d: number } | null = null;
    let ext: { a: Pt; at: Pt; d: number } | null = null;
    const datum = store.datum;
    // lined up along the screen's axes: a rotated plan's
    const q = view.toPlan(raw);
    const own = from !== null && ownLayout() ? { x: from.x, y: from.y, dirs: [] } : null;
    const points = [...this.acquired];
    if (datum) points.push({ x: datum.x, y: datum.y, dirs: [] });
    if (own) points.push(own);
    for (const a of points) {
      const qa = view.toPlan(a);
      const dx = Math.abs(q.x - qa.x);
      const dy = Math.abs(q.y - qa.y);
      // still on the point it draws from: nothing to line up yet
      if (a === own && dx <= r && dy <= r) continue;
      if (dx <= r && (!vx || dx < vx.d)) vx = { a, d: dx };
      if (dy <= r && (!hy || dy < hy.d)) hy = { a, d: dy };
      for (const u of a.dirs) {
        const t = (raw.x - a.x) * u.x + (raw.y - a.y) * u.y;
        const d = Math.abs((raw.x - a.x) * u.y - (raw.y - a.y) * u.x);
        if (t > 0 && d <= r && (!ext || d < ext.d)) ext = { a, at: { x: a.x + u.x * t, y: a.y + u.y * t }, d };
      }
    }
    // one guide along an axis gives way to a nearer extension; two guides (a corner) do not
    const axis = vx && hy ? null : (vx ?? hy);
    if (ext && !(vx && hy) && (!axis || ext.d < axis.d)) return { pos: ext.at, kind: "extension", guides: [ext.a] };
    if (!vx && !hy) return null;
    const g = store.snapGrid ? gridStep(view.scale) : 0;
    const free = (v: number): number => (g > 0 ? Math.round(v / g) * g : v);
    const pos = view.fromPlan({ x: vx ? view.toPlan(vx.a).x : free(q.x), y: hy ? view.toPlan(hy.a).y : free(q.y) });
    const guides = [vx?.a, hy?.a].filter((a): a is Pt => !!a && (a.x !== pos.x || a.y !== pos.y));
    if (guides.length === 2 && guides[0] === guides[1]) guides.pop();
    return guides.length ? { pos, kind: "align", guides } : null;
  }

  /**
   * Whether an object's snaps are left out: those outside the group being edited, while
   * Preferences > Display hides them; null when none are.
   */
  private hiddenOwner(): ((owner: string) => boolean) | null {
    const group = store.editGroupId;
    const doc = this.scene.document;
    if (!group || !doc || prefs().showOthersEditing) return null;
    const ids = new Set([group]);
    return (owner) => {
      const obj = doc.object(owner);
      return !obj || !this.scene.within(obj, ids);
    };
  }

  /** Best object snap within `r` document units of p, or null. */
  private objectSnap(p: Pt, r: number, scale: number, exclude: ReadonlySet<string> | undefined, from: Pt | null): Hit | null {
    const on = store.snapKinds;
    const hidden = this.hiddenOwner();
    const skipped = (owner: string): boolean => !!(exclude?.has(owner) || hidden?.(owner));
    // what skipped depends on: the excluded leaves, the group being edited, the preference, and the drawing
    const sig = [exclude ?? null, store.editGroupId, prefs().showOthersEditing, this.scene.document, this.scene.revision];
    let best: Hit | null = null;
    // the tangent, the crossings and the nearest points come from one query of the edges near the cursor (snapCore's edgeSnap)
    const tangent = from !== null && on.tangent;
    const wantAnswer = tangent || on.intersection || on.nearest;
    if (this.mode === "module") {
      // one call for the whole pointer move: the points in the window, then the edges' answer (its head's noPointHit is
      // the module's own, from those points)
      const head = packEdgeHead(p, r, scale, tangent ? from : null, on.intersection, on.nearest, false).subarray(0, 9);
      const got = this.held.gesture([p.x - r, p.y - r, p.x + r, p.y + r], head, [on.end, on.mid, on.center, wantAnswer], sig, skipped);
      if (got === null) throw new ModuleLost();
      for (let i = 0; i < got.points.length; i += 3) {
        const kind = KIND_NAMES[got.points[i + 2] as number];
        if (!pointKindOn(on, kind)) continue;
        best = prefer(best, hitAt(p, got.points[i] as number, got.points[i + 1] as number, kind, r));
      }
      if (!wantAnswer) return best;
      best = prefer(best, snapHitOf(got.answer, 0));
      best = prefer(best, snapHitOf(got.answer, 1));
      best = prefer(best, snapHitOf(got.answer, 2));
      return best;
    }
    for (const c of this.points.query(p.x - r, p.y - r, p.x + r, p.y + r)) {
      if (skipped(c.owner) || !pointKindOn(on, c.kind)) continue;
      best = prefer(best, hitAt(p, c.x, c.y, c.kind, r));
    }
    if (!wantAnswer) return best;
    const head = packEdgeHead(p, r, scale, tangent ? from : null, on.intersection, on.nearest, best === null);
    const out = this.edgeAnswer(p, r, head, sig, skipped);
    best = prefer(best, snapHitOf(out, 0));
    best = prefer(best, snapHitOf(out, 1));
    best = prefer(best, snapHitOf(out, 2));
    return best;
  }

  /**
   * op 1400's answer for the edges near p: from the grids held in geom.wasm (snapHeld.ts), or, in TypeScript mode, copied
   * per query from the grid's candidates (through op 1400 or the TypeScript body).
   */
  private edgeAnswer(p: Pt, r: number, head: Float64Array, sig: readonly unknown[], skipped: (owner: string) => boolean): ArrayLike<number> {
    if (this.mode === "module") {
      const out = this.held.answer(head, sig, skipped);
      if (out === null) throw new ModuleLost();
      return out;
    }
    const edges = this.edges.query(p.x - r, p.y - r, p.x + r, p.y + r);
    return edgeSnap(head, packEdges(edges, (e) => skipped(e.owner)));
  }

  /** The straight edges whose box overlaps the window, in query order, as their ends (ax, ay, bx, by). */
  private straightEdgesNear(x0: number, y0: number, x1: number, y1: number): { ax: number; ay: number; bx: number; by: number }[] {
    const out: { ax: number; ay: number; bx: number; by: number }[] = [];
    if (this.mode === "module") {
      const geo = this.held.edges(x0, y0, x1, y1);
      if (geo === null) throw new ModuleLost();
      // seven numbers an edge: the flag (1 for an arc), then the ends
      for (let i = 0; i < geo.length; i += 7) if (geo[i] === 0) out.push({ ax: geo[i + 1], ay: geo[i + 2], bx: geo[i + 3], by: geo[i + 4] });
      return out;
    }
    for (const e of this.edges.query(x0, y0, x1, y1)) if (e.arc === null) out.push({ ax: e.ax, ay: e.ay, bx: e.bx, by: e.by });
    return out;
  }

  private leavesOf(ids: ReadonlySet<string>): ReadonlySet<string> {
    if (this.excluded?.ids !== ids) {
      this.excluded = { ids, leaves: new Set(this.scene.expand(ids).map((s) => s.obj.id)) };
    }
    return this.excluded.leaves;
  }

  private ensureBuilt(): void {
    try {
      this.buildLayers();
    } catch (e) {
      if (!(e instanceof ModuleLost)) throw e;
      // the module lost its snaps: they are made again in TypeScript
      this.moduleFailed = true;
      this.stale = true;
      this.buildLayers();
    }
  }

  private buildLayers(): void {
    const layerId = store.activeLayerId;
    if (!this.stale && layerId === this.builtFor) return;
    // smart points belong to the layer they were acquired on
    if (layerId !== this.builtFor) this.clearAcquired();
    this.builtFor = layerId;
    this.stale = false;
    const mode = this.moduleFailed || !moduleInUse() ? "js" : "module";
    const shows = this.visibilityKey();
    if (mode !== this.mode) {
      // a new mode starts from fresh grids, so both modes give the same candidates in the same order
      this.layers.clear();
      this.gridded.clear();
      this.backdrop = null;
      this.points = new BoxGrid<PointCand>();
      this.edges = new BoxGrid<Edge>();
      this.held.drop();
      if (mode === "module" && !this.held.open()) throw new ModuleLost();
    } else if (shows !== this.shows) {
      this.layers.clear();
      this.gridded.clear();
      this.backdrop = null;
      this.points.build([]);
      this.edges.build([]);
      if (mode === "module" && !this.held.reset()) throw new ModuleLost();
    }
    this.mode = mode;
    this.shows = shows;
    const gone: Snaps = { points: [], edges: [] };
    const added: Snaps = { points: [], edges: [] };
    const snappable = this.scene.snappableLayers(layerId);
    const next = new Map<string, LayerSnaps>();
    for (const layer of snappable) {
      const objects = this.scene.index(layer.id).objects;
      const had = this.layers.get(layer.id);
      let was = this.gridded.get(layer.id);
      let now = had;
      if (!now || now.objects !== objects) {
        const change = had && listChange(had.objects, objects);
        // a small change swaps the snaps of the objects it changed; a large one makes the layer's again
        if (had && change && change.endA - change.start + (change.endB - change.start) <= objects.length) {
          now = this.patched(had, objects, change);
          if (was === had) {
            take(gone, had, change.start, change.endA);
            take(added, now, change.start, change.endB);
            was = now;
          }
        } else {
          now = { objects, ...this.snapsOf(objects, 0, objects.length) };
        }
        this.layers.set(layer.id, now);
      }
      next.set(layer.id, now);
      if (was === now) continue;
      if (was) take(gone, was);
      take(added, now);
    }
    // under a viewport's open annotations, what the viewport shows snaps where it is drawn there
    const backdrop = this.backdropSnaps();
    if (backdrop) {
      const was = this.gridded.get(backdrop.id);
      next.set(backdrop.id, backdrop.snaps);
      if (was !== backdrop.snaps) {
        if (was) take(gone, was);
        take(added, backdrop.snaps);
      }
    }
    for (const [id, was] of this.gridded) if (!next.has(id)) take(gone, was);
    this.gridded = next;
    this.updateGrids(gone, added);
    // forget the layers that are not snappable now: their items left the grids, so they are made again if they return
    const snappableIds = new Set(snappable.map((l) => l.id));
    for (const id of [...this.layers.keys()]) if (!snappableIds.has(id)) this.layers.delete(id);
  }

  /** Takes `gone` out of the grids and puts `added` in, in the grids of the current mode. */
  private updateGrids(gone: Snaps, added: Snaps): void {
    if (this.mode === "module") {
      const ok = this.held.update(gone.points as number[], added.points as number[], gone.edges as number[], added.edges as number[]);
      if (!ok) throw new ModuleLost();
      return;
    }
    this.points.update(gone.points as PointCand[], added.points as PointCand[]);
    this.edges.update(gone.edges as Edge[], added.edges as Edge[]);
  }

  /**
   * While a viewport's annotations are open: the snaps of what the viewport shows, its plan drawing
   * and what it caches, in the annotations' coordinates (the sheet's times its scale), as Vectorworks
   * snaps dimensions to them. Kept while the drawing is the same.
   */
  private backdropSnaps(): { id: string; snaps: LayerSnaps } | null {
    const open = store.symbolEdit;
    const sheet = open?.from.layerId;
    if (!open?.viewport || !sheet) return null;
    const id = `annotated:${open.viewport}`;
    const revision = this.scene.revision;
    if (this.backdrop?.id === id && this.backdrop.revision === revision) return this.backdrop;
    const k = open.layer.scale;
    const placed: { obj: ObjectInfo; m: Affine }[] = [];
    const live = this.scene.viewports(sheet).find((v) => v.id === open.viewport);
    if (live) {
      const { a, b, c, d, e, f } = live.m;
      const m = { a: a * k, b: b * k, c: c * k, d: d * k, e: e * k, f: f * k };
      for (const l of live.layers) {
        if (l.visibility === "hidden" || l.via) continue;
        for (const obj of this.scene.index(l.id).objects) placed.push({ obj, m });
      }
    }
    const onSheet = { a: k, b: 0, c: 0, d: k, e: 0, f: 0 };
    const own = new Set([open.viewport]);
    for (const obj of this.scene.index(sheet).objects) if (obj.id !== open.viewport && this.scene.within(obj, own)) placed.push({ obj, m: onSheet });
    const flats = placed.map(({ obj, m }) => flatShape(obj.shape && this.scene.isObjectSnappable(obj) ? mapShape(obj.shape, m) : undefined, obj.id));
    const snaps: LayerSnaps = { objects: placed.map((p) => p.obj), ...this.snapsOfFlats(flats) };
    this.backdrop = { id, revision, snaps };
    return this.backdrop;
  }

  /** What decides which objects show (Scene.isObjectVisible): the class options, the active class, each class's own visibility and the hidden objects. */
  private visibilityKey(): string {
    return [store.classMode, store.activeClassIndex, hiddenVersion(), ...this.scene.classes().map((c) => `${c.index}:${c.visibility}`)].join(" ");
  }

  /** `had`'s snaps for `objects`, the layer's objects after an edit changed `had.objects[start..endA)` to `objects[start..endB)`. */
  private patched(had: LayerSnaps, objects: readonly ObjectInfo[], { start, endA, endB }: ReturnType<typeof listChange>): LayerSnaps {
    const mid = this.snapsOf(objects, start, endB);
    const p0 = had.pointAt[start];
    const p1 = had.pointAt[endA];
    const e0 = had.edgeAt[start];
    const e1 = had.edgeAt[endA];
    return {
      objects,
      points: had.points.slice(0, p0).concat(mid.points, had.points.slice(p1)),
      edges: had.edges.slice(0, e0).concat(mid.edges, had.edges.slice(e1)),
      pointAt: spliceAt(had.pointAt, mid.pointAt, start, endA, endB),
      edgeAt: spliceAt(had.edgeAt, mid.edgeAt, start, endA, endB),
    };
  }

  /** The snap points and edges of objects[from] up to objects[to], with where each object's start (pointAt[0] = 0). */
  private snapsOf(objects: readonly ObjectInfo[], from: number, to: number): Omit<LayerSnaps, "objects"> & Snaps {
    const flats: FlatShape[] = [];
    for (let i = from; i < to; i++) {
      const obj = objects[i];
      flats.push(flatShape(obj.shape && this.scene.isObjectSnappable(obj) ? obj.shape : undefined, obj.id));
    }
    return this.snapsOfFlats(flats);
  }

  /** The snaps of flat shapes: their items in the module's grids (module mode), or as objects (TypeScript mode). */
  private snapsOfFlats(flats: FlatShape[]): Omit<LayerSnaps, "objects"> & Snaps {
    if (this.mode === "module") {
      const items = this.held.items(flats);
      if (items === null) throw new ModuleLost();
      return { points: items.points, edges: items.edges, pointAt: items.pointAt, edgeAt: items.edgeAt };
    }
    return snapsOfFlat(flats);
  }
}

/**
 * Where each object's snaps start (LayerSnaps.pointAt) once objects [start, endA) of the old list
 * became [start, endB): `mid` holds the new objects' own, from 0.
 */
function spliceAt(at: Int32Array, mid: Int32Array, start: number, endA: number, endB: number): Int32Array {
  const n = at.length - 1 - (endA - start) + (endB - start);
  const out = new Int32Array(n + 1);
  out.set(at.subarray(0, start + 1));
  const base = at[start];
  for (let k = 1; k <= endB - start; k++) out[start + k] = base + mid[k];
  const moved = base + mid[endB - start] - at[endA];
  for (let i = endB + 1; i <= n; i++) out[i] = at[i - endB + endA] + moved;
  return out;
}

/** Grid spacing in document units: the fixed spacing when one is set, else one that follows the zoom. */
/** The points Use datum offset marks: that far from the datum along its horizontal and vertical extensions; none without both. */
export function datumOffsetPoints(): Pt[] {
  const d = store.datum;
  const o = store.snapSettings.datumOffset;
  if (!d || o === null) return [];
  return [
    { x: d.x + o, y: d.y },
    { x: d.x - o, y: d.y },
    { x: d.x, y: d.y + o },
    { x: d.x, y: d.y - o },
  ];
}

/** The datum offset point nearest `p` within `r`, or null. */
function datumOffsetSnap(p: Pt, r: number): { at: Pt; d: number } | null {
  let best: { at: Pt; d: number } | null = null;
  for (const at of datumOffsetPoints()) {
    const d = Math.hypot(at.x - p.x, at.y - p.y);
    if (d <= r && (!best || d < best.d)) best = { at, d };
  }
  return best;
}

export function gridStep(scale: number): number {
  return store.snapSettings.gridSpacing ?? niceStep(scale);
}
