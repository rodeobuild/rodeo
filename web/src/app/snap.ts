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
import { store } from "./state.ts";
import { hiddenVersion } from "./hiddenObjects.ts";
import { listChange, type Scene } from "./scene.ts";
import type { View } from "./view.ts";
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
import { HeldEdges } from "@rodeo.build/geom/snapHeld";
import {
  BoxGrid,
  flatShape,
  snapsOfFlat,
  type Edge,
  type FlatShape,
  type PointCand,
} from "@rodeo.build/geom/snapGrid";

/** What the cursor snapped to. "grid" is the fallback when no object snap is in range. */
export type SnapKind =
  | "end"
  | "mid"
  | "center"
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

/** The snaps that can be acquired as smart points: those that stay put whatever the tool draws from. */
const ACQUIRABLE: ReadonlySet<SnapKind> = new Set<SnapKind>(["end", "mid", "center", "intersection"]);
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
interface LayerSnaps {
  readonly objects: readonly ObjectInfo[];
  readonly points: readonly PointCand[];
  readonly edges: readonly Edge[];
  readonly pointAt: Int32Array;
  readonly edgeAt: Int32Array;
}

/** Points and edges to take out of the grids or put in. */
interface Snaps {
  readonly points: PointCand[];
  readonly edges: Edge[];
}

/** Puts the snaps of objects [from, to) of `s` in `into`. */
function take(into: Snaps, s: LayerSnaps, from = 0, to = s.objects.length): void {
  for (let i = s.pointAt[from]; i < s.pointAt[to]; i++) into.points.push(s.points[i]);
  for (let i = s.edgeAt[from]; i < s.edgeAt[to]; i++) into.edges.push(s.edges[i]);
}

export class Snapper {
  private readonly points = new BoxGrid<PointCand>();
  private readonly edges = new BoxGrid<Edge>();
  /** the edge grid's copy in geom.wasm, dropped whenever the grid changes */
  private readonly held = new HeldEdges();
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
  }

  /**
   * Snaps `raw`, ignoring the points and edges of `exclude` and everything inside those objects.
   * `from` is the point the tool draws from, if any, for tangent and perpendicular snaps.
   */
  snap(raw: Pt, view: View, exclude?: ReadonlySet<string>, from: Pt | null = null): SnapResult {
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
      const aligned = smart ? this.align(raw, r, view) : null;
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
    for (const e of this.edges.query(p.x - eps, p.y - eps, p.x + eps, p.y + eps)) {
      if (e.arc !== null) continue;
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
   * Null when no smart point is in line.
   */
  private align(raw: Pt, r: number, view: View): SnapResult | null {
    let vx: { a: Pt; d: number } | null = null;
    let hy: { a: Pt; d: number } | null = null;
    let ext: { a: Pt; at: Pt; d: number } | null = null;
    const datum = store.datum;
    // lined up along the screen's axes: a rotated plan's
    const q = view.toPlan(raw);
    for (const a of datum ? [...this.acquired, { x: datum.x, y: datum.y, dirs: [] }] : this.acquired) {
      const qa = view.toPlan(a);
      const dx = Math.abs(q.x - qa.x);
      const dy = Math.abs(q.y - qa.y);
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
    let best: Hit | null = null;
    for (const c of this.points.query(p.x - r, p.y - r, p.x + r, p.y + r)) {
      if (exclude?.has(c.owner) || hidden?.(c.owner) || !on[c.kind]) continue;
      best = prefer(best, hitAt(p, c.x, c.y, c.kind, r));
    }
    // the tangent, the crossings and the nearest points come from one query of the edges near the cursor (snapCore's edgeSnap)
    const tangent = from !== null && on.tangent;
    if (!tangent && !on.intersection && !on.nearest) return best;
    const head = packEdgeHead(p, r, scale, tangent ? from : null, on.intersection, on.nearest, best === null);
    const out = this.edgeAnswer(p, r, head, exclude, hidden);
    best = prefer(best, snapHitOf(out, 0));
    best = prefer(best, snapHitOf(out, 1));
    best = prefer(best, snapHitOf(out, 2));
    return best;
  }

  /**
   * op 1400's answer for the edges near p: from the grid held in geom.wasm (snapHeld.ts), or, with no module, copied
   * per query from the grid's candidates (through op 1400 or the TypeScript body).
   */
  private edgeAnswer(
    p: Pt,
    r: number,
    head: Float64Array,
    exclude: ReadonlySet<string> | undefined,
    hidden: ((owner: string) => boolean) | null,
  ): ArrayLike<number> {
    const skipped = (owner: string): boolean => !!(exclude?.has(owner) || hidden?.(owner));
    // what skipped depends on: the excluded leaves, the group being edited, the preference, and the drawing
    const sig = [exclude ?? null, store.editGroupId, prefs().showOthersEditing, this.scene.document, this.scene.revision];
    const held = this.held.answer(this.edges, head, sig, skipped);
    if (held) return held;
    const edges = this.edges.query(p.x - r, p.y - r, p.x + r, p.y + r);
    return edgeSnap(head, packEdges(edges, (e) => skipped(e.owner)));
  }

  private leavesOf(ids: ReadonlySet<string>): ReadonlySet<string> {
    if (this.excluded?.ids !== ids) {
      this.excluded = { ids, leaves: new Set(this.scene.expand(ids).map((s) => s.obj.id)) };
    }
    return this.excluded.leaves;
  }

  private ensureBuilt(): void {
    const layerId = store.activeLayerId;
    if (!this.stale && layerId === this.builtFor) return;
    // smart points belong to the layer they were acquired on
    if (layerId !== this.builtFor) this.clearAcquired();
    this.builtFor = layerId;
    this.stale = false;
    const shows = this.visibilityKey();
    if (shows !== this.shows) {
      this.layers.clear();
      this.gridded.clear();
      this.points.build([]);
      this.edges.build([]);
      this.held.drop();
    }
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
    this.points.update(gone.points, added.points);
    this.edges.update(gone.edges, added.edges);
    if (gone.edges.length || added.edges.length) this.held.drop();
    // forget the layers the drawing no longer has
    const known = new Set([...this.scene.layers().map((l) => l.id), ...snappable.map((l) => l.id)]);
    for (const id of [...this.layers.keys()]) if (!known.has(id)) this.layers.delete(id);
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
    const snaps: LayerSnaps = { objects: placed.map((p) => p.obj), ...snapsOfFlat(flats) };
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
