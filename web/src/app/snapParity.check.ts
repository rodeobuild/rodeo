// Checks that the Snapper (snap.ts) gives the same answers with geom's module on and off. With the module on, the Snapper
// holds its snap grids in geom.wasm (snapHeld.ts: module 14, ops 1401 to 1409) and keeps only item ids; with it off it
// keeps the objects in TypeScript grids. The Snapper reads the module slot when it builds its layers, so the two runs
// go one after the other, each with its own Snapper, over a scene made again from the same seed.
//
// Each run takes 600 steps over a made-up scene (groups with children, lines, polylines, polygons, rectangles, arcs with
// no radius, text, loci, duplicate points, hidden and non-snappable objects, three layers, four classes). Pointer moves
// cover every snap mode: points, ends, mids, centres, intersections, nearest points, tangents from a point, the datum and
// its offset, align and extension from acquired smart points, and the grid. Between them come edits (add, move, delete,
// a rebuild with new object identities), layer and class visibility, hidden objects, the active layer, the snap kinds,
// the grid, the datum, the zoom, clearing acquired points, a plain invalidate, and a renewed module (a fresh instance).
// Every answer (position, kind, guides) and the acquired smart points are compared field by field with Object.is, in
// order and unsorted. After each module run the module's held count must return to its start once the Snapper is
// collected. Prints one summary line; exits 1 on any difference, short answer count, or missing kind. Needs
// --expose-gc. Run from web/ (under a minute):
//   node --expose-gc --import tsx src/app/snapParity.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { ObjectInfo, Pt, Shape } from "@rodeo.build/vwx/types";
import { wasm } from "@rodeo.build/geom/wasm";
import type { Scene } from "./scene.ts";
import { Snapper, type SnapResult } from "./snap.ts";
import { OBJECT_SNAP_KINDS, store, type ObjectSnapKind } from "./state.ts";
import { changeHidden, hiddenObjects } from "./hiddenObjects.ts";
import { View } from "./view.ts";

const SCENES = 60;
const STEPS = 600;
const MIN_ANSWERS = 20000;
const EXTENT = 600;
const LAYER_IDS = ["L0", "L1", "L2"];
const CLASSES = 4;
/** the kinds a Snapper answer can take (SnapKind); each must be seen in the answers */
const KINDS = ["end", "mid", "center", "intersection", "nearest", "tangent", "perpendicular", "align", "extension", "datum", "grid"];

const bytes = readFileSync(new URL("../../packages/geom/geom.wasm", import.meta.url));
const compiled = await WebAssembly.compile(bytes);

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What one answer holds, copied out so the two runs can be compared after both are over. */
interface Answer {
  x: number;
  y: number;
  kind: string | null;
  guides: Pt[] | null;
  acq: Pt[];
}

/** A made-up drawing: the objects of each layer in order, with the fields the Snapper reads. */
class FakeScene {
  revision = 0;
  /** the drawing's identity (the Snapper's skip-set signature reads it) */
  readonly document: object = {};
  readonly layers = LAYER_IDS.map((id) => ({ id, visible: true }));
  readonly classVis: ("visible" | "hidden")[] = ["visible", "visible", "visible", "visible"];
  private readonly othersSnap: boolean;
  private lists = new Map<string, ObjectInfo[]>(LAYER_IDS.map((id) => [id, []]));
  private byId = new Map<string, ObjectInfo>();
  private nextId = 1;

  constructor(private readonly rand: () => number) {
    this.othersSnap = rand() < 0.5;
    const n = 40 + Math.floor(rand() * 120);
    for (let i = 0; i < n; i++) this.add(LAYER_IDS[Math.floor(rand() * LAYER_IDS.length)]);
  }

  // ---- what the Snapper reads ----
  index(layerId: string): unknown {
    return { objects: this.lists.get(layerId) ?? [] };
  }
  snappableLayers(): unknown[] {
    return this.layers.filter((l) => l.visible);
  }
  classes(): unknown[] {
    return this.classVis.map((visibility, index) => ({ index, name: `C${index}`, visibility }));
  }
  isObjectSnappable(obj: ObjectInfo): boolean {
    return !hiddenObjects().has(obj.id) && this.classVis[obj.classIndex] === "visible" && (obj.classIndex === store.activeClassIndex || this.othersSnap);
  }
  viewports(): unknown[] {
    return [];
  }
  expand(ids: Iterable<string>): { obj: ObjectInfo }[] {
    const out: { obj: ObjectInfo }[] = [];
    const visit = (id: string): void => {
      const obj = this.byId.get(id);
      if (!obj) return;
      out.push({ obj });
      for (const o of this.byId.values()) if (o.parentId === id) visit(o.id);
    };
    for (const id of ids) visit(id);
    return out;
  }
  within(obj: ObjectInfo, ids: ReadonlySet<string>): boolean {
    for (let o: ObjectInfo | undefined = obj; o; o = o.parentId ? this.byId.get(o.parentId) : undefined) if (ids.has(o.id)) return true;
    return false;
  }

  // ---- the made-up drawing and its edits ----
  allObjects(): ObjectInfo[] {
    return [...this.lists.values()].flat();
  }
  private touch(): void {
    this.revision++;
  }
  private make(layerId: string, shape: Shape | null, parentId: string | null, kind: string): ObjectInfo {
    const id = `o${this.nextId++}`;
    const obj = { id, type: 0, typeName: kind, kind, layerId, parentId, classIndex: Math.floor(this.rand() * CLASSES), className: "", shape, attrs: null } as unknown as ObjectInfo;
    this.byId.set(id, obj);
    return obj;
  }
  private shape(): Shape {
    const r = this.rand;
    const x = r() * EXTENT;
    const y = r() * EXTENT;
    const base = { bbox: null, closed: false, points: [] as Pt[] };
    const t = r();
    if (t < 0.12) return { ...base, kind: "line", points: [{ x, y }, { x: x + (r() - 0.5) * 200, y: y + (r() - 0.5) * 200 }] } as Shape;
    if (t < 0.3) {
      const n = 3 + Math.floor(r() * 4);
      const points = Array.from({ length: n }, () => ({ x: x + (r() - 0.5) * 160, y: y + (r() - 0.5) * 160 }));
      return { ...base, kind: "polyline", points, closed: r() < 0.4 } as Shape;
    }
    if (t < 0.38) {
      const n = 3 + Math.floor(r() * 3);
      const points = Array.from({ length: n }, () => ({ x: x + (r() - 0.5) * 120, y: y + (r() - 0.5) * 120 }));
      return { ...base, kind: "polygon", points, closed: true } as Shape;
    }
    if (t < 0.5) {
      const w = r() * 80;
      const h = r() * 80;
      const points = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
      return { ...base, kind: "rect", points, closed: true } as Shape;
    }
    if (t < 0.66) {
      const rx = r() < 0.05 ? 0 : r() * 120;
      const ry = r() < 0.7 ? rx : r() * 120;
      const sweepAngle = r() < 0.3 ? 360 : r() * 360;
      return { ...base, kind: "arc", center: { x, y }, rx, ry, startAngle: r() * 360, sweepAngle } as Shape;
    }
    if (t < 0.7) return { ...base, kind: "text", text: "T", points: [] } as Shape;
    if (t < 0.73) return { ...base, kind: "locus", points: [{ x, y }] } as Shape;
    if (t < 0.75) return { ...base, kind: "polyline", points: [{ x, y }, { x, y }, { x: x + 40, y }], closed: false } as Shape;
    return { ...base, kind: "polyline", points: [{ x, y }, { x: x + 50, y: y + 30 }], closed: false } as Shape;
  }
  add(layerId: string): void {
    const list = this.lists.get(layerId) ?? [];
    const at = Math.floor(this.rand() * (list.length + 1));
    const fresh: ObjectInfo[] = [];
    if (this.rand() < 0.15) {
      const g = this.make(layerId, null, null, "group");
      fresh.push(g);
      const k = 1 + Math.floor(this.rand() * 3);
      for (let i = 0; i < k; i++) fresh.push(this.make(layerId, this.shape(), g.id, "object"));
    } else {
      fresh.push(this.make(layerId, this.shape(), null, "object"));
    }
    this.lists.set(layerId, [...list.slice(0, at), ...fresh, ...list.slice(at)]);
    this.touch();
  }
  move(layerId: string): void {
    const list = this.lists.get(layerId) ?? [];
    if (!list.length) return;
    const i = Math.floor(this.rand() * list.length);
    const old = list[i];
    const obj = { ...old, shape: old.shape ? this.shape() : null } as ObjectInfo;
    this.byId.set(old.id, obj);
    const next = list.slice();
    next[i] = obj;
    this.lists.set(layerId, next);
    this.touch();
  }
  remove(layerId: string): void {
    const list = this.lists.get(layerId) ?? [];
    if (!list.length) return;
    const gone = list[Math.floor(this.rand() * list.length)];
    const ids = new Set([gone.id]);
    for (let changed = true; changed; ) {
      changed = false;
      for (const o of list) {
        if (o.parentId && ids.has(o.parentId) && !ids.has(o.id)) {
          ids.add(o.id);
          changed = true;
        }
      }
    }
    this.lists.set(layerId, list.filter((o) => !ids.has(o.id)));
    for (const id of ids) this.byId.delete(id);
    this.touch();
  }
  /** Every object of the layer comes again as a new object (the same shapes): the Snapper sees all of them change. */
  rebuild(layerId: string): void {
    const list = this.lists.get(layerId) ?? [];
    const next = list.map((o) => {
      const c = { ...o } as ObjectInfo;
      this.byId.set(o.id, c);
      return c;
    });
    this.lists.set(layerId, next);
    this.touch();
  }
}

/** The segment k to k+1 of an object's points, or null. */
function segOf(o: ObjectInfo, k: number): [Pt, Pt] | null {
  const pts = o.shape?.points ?? [];
  if (o.shape?.kind === "arc" || k + 1 >= pts.length) return null;
  return [pts[k], pts[k + 1]];
}

/** Where two segments cross, or null. */
function crossing(a: [Pt, Pt], b: [Pt, Pt]): Pt | null {
  const d = (a[1].x - a[0].x) * (b[1].y - b[0].y) - (a[1].y - a[0].y) * (b[1].x - b[0].x);
  if (Math.abs(d) < 1e-9) return null;
  const t = ((b[0].x - a[0].x) * (b[1].y - b[0].y) - (b[0].y - a[0].y) * (b[1].x - b[0].x)) / d;
  const u = ((b[0].x - a[0].x) * (a[1].y - a[0].y) - (b[0].y - a[0].y) * (a[1].x - a[0].x)) / d;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a[0].x + t * (a[1].x - a[0].x), y: a[0].y + t * (a[1].y - a[0].y) };
}

/** A pointer position: mostly near the drawing's ends, mids, centres, crossings and arcs, sometimes anywhere. */
function pointerAt(rand: () => number, scene: FakeScene): Pt {
  const anywhere = (): Pt => ({ x: -30 + rand() * (EXTENT + 60), y: -30 + rand() * (EXTENT + 60) });
  const r = rand();
  const objs = scene.allObjects().filter((o) => o.shape);
  if (r < 0.2 || objs.length === 0) return anywhere();
  const jit = (): number => (rand() - 0.5) * 6;
  const o = objs[Math.floor(rand() * objs.length)];
  const s = o.shape as Shape;
  if (s.kind === "arc" && s.center) {
    if (r < 0.5) return { x: s.center.x + jit(), y: s.center.y + jit() };
    const a = rand() * Math.PI * 2;
    const rad = s.rx ?? 0;
    return { x: s.center.x + rad * Math.cos(a) + jit(), y: s.center.y + rad * Math.sin(a) + jit() };
  }
  const n = s.points.length;
  if (n === 0) return anywhere();
  const k = Math.floor(rand() * n);
  if (r < 0.45) return { x: s.points[k].x + jit(), y: s.points[k].y + jit() };
  const seg = n >= 2 ? segOf(o, Math.min(k, n - 2)) : null;
  if (r < 0.6 && seg) return { x: (seg[0].x + seg[1].x) / 2 + jit(), y: (seg[0].y + seg[1].y) / 2 + jit() };
  if (r < 0.75) {
    const other = objs[Math.floor(rand() * objs.length)];
    const sa = seg ?? segOf(o, 0);
    const sb = segOf(other, 0);
    const at = sa && sb ? crossing(sa, sb) : null;
    if (at) return { x: at.x + jit() * 0.1, y: at.y + jit() * 0.1 };
  }
  if (seg) {
    const t = rand();
    return { x: seg[0].x + t * (seg[1].x - seg[0].x) + jit(), y: seg[0].y + t * (seg[1].y - seg[0].y) + jit() };
  }
  return anywhere();
}

/** The store as one seed sets it (the same for both runs). */
function setStore(rand: () => number): void {
  store.snapObjects = rand() < 0.9;
  store.snapKinds = Object.fromEntries(OBJECT_SNAP_KINDS.map((k) => [k, rand() < 0.85])) as Record<ObjectSnapKind, boolean>;
  store.snapSettings = {
    radiusPx: 6 + rand() * 14,
    gridSpacing: rand() < 0.5 ? null : 5 + rand() * 40,
    acquireSec: 0,
    datumSec: null,
    datumOffset: rand() < 0.5 ? null : 10 + rand() * 60,
  };
  store.snapGrid = rand() < 0.5;
  store.datum = rand() < 0.5 ? { x: rand() * EXTENT, y: rand() * EXTENT } : null;
  store.activeLayerId = LAYER_IDS[0];
  store.activeClassIndex = 0;
  store.editGroupId = null;
  store.symbolEdit = null;
}

interface Stats {
  kinds: Map<string, number>;
  moduleAnswers: number;
  fallbackAnswers: number;
  renewals: number;
  heldAlive: number;
  notJsInJsRun: number;
}

/**
 * One run of a seed's script with the module on or off. The scene and the store are made from the seed, and every
 * step's choices come from the seed's generator only, so the two runs take the same steps.
 */
async function run(seed: number, useModule: boolean, stats: Stats): Promise<{ log: Answer[]; start: number }> {
  const rand = rng(seed);
  const scene = new FakeScene(rand);
  setStore(rand);
  const view = new View();
  view.scale = 0.4 + rand() * 3;
  view.rotation = rand() < 0.3 ? rand() * Math.PI * 2 : 0;
  view.pivot = { x: EXTENT / 2, y: EXTENT / 2 };
  await wasm.use(useModule ? compiled : null);
  let start = wasm.held();
  const snapper = new Snapper(scene as unknown as Scene);
  const log: Answer[] = [];
  let prev: Pt | null = null;
  for (let step = 0; step < STEPS; step++) {
    const a = rand();
    if (a < 0.7) {
      const raw: Pt = prev && rand() < 0.2 ? prev : pointerAt(rand, scene);
      prev = raw;
      const from = rand() < 0.4 ? { x: rand() * EXTENT, y: rand() * EXTENT } : null;
      const exclude = rand() < 0.12 ? new Set(Array.from({ length: 1 + Math.floor(rand() * 3) }, () => `o${1 + Math.floor(rand() * 150)}`)) : undefined;
      const res: SnapResult = snapper.snap(raw, view, exclude, from);
      const mode = (snapper as unknown as { mode: string | null }).mode;
      // mode is null until the Snapper builds its layers (none are built while the object snaps are off)
      if (useModule) {
        if (mode === "module") stats.moduleAnswers++;
        else if (mode === "js") stats.fallbackAnswers++;
        stats.heldAlive = Math.max(stats.heldAlive, wasm.held());
      } else if (mode !== "js" && mode !== null) stats.notJsInJsRun++;
      const k = res.kind ?? "none";
      stats.kinds.set(k, (stats.kinds.get(k) ?? 0) + 1);
      log.push({
        x: res.pos.x,
        y: res.pos.y,
        kind: res.kind,
        guides: res.guides === undefined ? null : res.guides.map((p) => ({ x: p.x, y: p.y })),
        acq: snapper.acquiredPoints.map((p) => ({ x: p.x, y: p.y })),
      });
    } else if (a < 0.75) {
      scene.add(LAYER_IDS[Math.floor(rand() * LAYER_IDS.length)]);
    } else if (a < 0.79) {
      scene.move(LAYER_IDS[Math.floor(rand() * LAYER_IDS.length)]);
    } else if (a < 0.82) {
      scene.remove(LAYER_IDS[Math.floor(rand() * LAYER_IDS.length)]);
    } else if (a < 0.84) {
      scene.rebuild(LAYER_IDS[Math.floor(rand() * LAYER_IDS.length)]);
    } else if (a < 0.86) {
      const layer = scene.layers[Math.floor(rand() * scene.layers.length)];
      layer.visible = !layer.visible;
    } else if (a < 0.88) {
      scene.classVis[Math.floor(rand() * CLASSES)] = rand() < 0.5 ? "visible" : "hidden";
    } else if (a < 0.9) {
      const objs = scene.allObjects();
      if (objs.length) {
        const id = objs[Math.floor(rand() * objs.length)].id;
        if (hiddenObjects().has(id)) changeHidden([], [id]);
        else changeHidden([id], null);
      }
    } else if (a < 0.91) {
      store.activeLayerId = LAYER_IDS[Math.floor(rand() * LAYER_IDS.length)];
    } else if (a < 0.93) {
      const k = OBJECT_SNAP_KINDS[Math.floor(rand() * OBJECT_SNAP_KINDS.length)];
      store.snapKinds = { ...store.snapKinds, [k]: !store.snapKinds[k] };
    } else if (a < 0.94) {
      store.snapGrid = !store.snapGrid;
      store.snapSettings = { ...store.snapSettings, gridSpacing: rand() < 0.5 ? null : 5 + rand() * 40 };
    } else if (a < 0.95) {
      store.datum = rand() < 0.5 ? { x: rand() * EXTENT, y: rand() * EXTENT } : null;
    } else if (a < 0.96) {
      view.scale = 0.4 + rand() * 3;
    } else if (a < 0.965) {
      store.snapObjects = !store.snapObjects;
    } else if (a < 0.97) {
      snapper.clearAcquired();
    } else if (a < 0.975) {
      snapper.invalidate();
    } else if (a < 0.977) {
      // a renewed module: a fresh instance, so the Snapper's kept grids are gone (only the module run renews)
      if (useModule) {
        await wasm.use(null);
        await wasm.use(compiled);
        start = wasm.held();
        stats.renewals++;
      }
    }
    // the edits above keep the Snapper's answers in step with the drawing: an invalidate follows most of them
    if (a >= 0.7 && a < 0.86 && rand() < 0.85) snapper.invalidate();
  }
  // the Snapper is unreferenced once this returns: drainHeld then checks the held count against start
  return { log, start };
}

/**
 * After a module run (the Snapper gone, so no reference of this frame keeps it): the held count returns to `start` once
 * the Snapper's grids are collected and their keys dropped. Returns the count it ends at.
 */
async function drainHeld(start: number): Promise<number> {
  for (let i = 0; i < 400 && wasm.held() !== start; i++) {
    globalThis.gc?.();
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  return wasm.held();
}

/** The first field where two answers differ, or null. */
function differs(a: Answer, b: Answer): string | null {
  if (!Object.is(a.x, b.x)) return "pos.x";
  if (!Object.is(a.y, b.y)) return "pos.y";
  if (!Object.is(a.kind, b.kind)) return "kind";
  if ((a.guides === null) !== (b.guides === null)) return "guides";
  if (a.guides && b.guides) {
    if (a.guides.length !== b.guides.length) return "guides.length";
    for (let i = 0; i < a.guides.length; i++) {
      if (!Object.is(a.guides[i].x, b.guides[i].x) || !Object.is(a.guides[i].y, b.guides[i].y)) return `guides[${i}]`;
    }
  }
  if (a.acq.length !== b.acq.length) return "acquired.length";
  for (let i = 0; i < a.acq.length; i++) {
    if (!Object.is(a.acq[i].x, b.acq[i].x) || !Object.is(a.acq[i].y, b.acq[i].y)) return `acquired[${i}]`;
  }
  return null;
}

if (typeof globalThis.gc !== "function") {
  console.log("snapParity: run with --expose-gc (the held count is checked after a collection)");
  process.exit(1);
}

const t0 = performance.now();
const stats: Stats = { kinds: new Map(), moduleAnswers: 0, fallbackAnswers: 0, renewals: 0, heldAlive: 0, notJsInJsRun: 0 };
let answers = 0;
let differences = 0;
let heldMisses = 0;
let first = "";
for (let seed = 1; seed <= SCENES; seed++) {
  const ts = await run(seed, false, stats);
  const mod = await run(seed, true, stats);
  if ((await drainHeld(mod.start)) !== mod.start) heldMisses++;
  answers += ts.log.length;
  const n = Math.min(ts.log.length, mod.log.length);
  if (ts.log.length !== mod.log.length) {
    differences++;
    if (!first) first = `seed ${seed}: ${ts.log.length} answers against ${mod.log.length}`;
  }
  for (let i = 0; i < n; i++) {
    const what = differs(ts.log[i], mod.log[i]);
    if (what === null) continue;
    differences++;
    if (!first) first = `seed ${seed} step-answer ${i} field ${what}`;
    break;
  }
}
await wasm.use(null);

const missing = KINDS.filter((k) => !stats.kinds.has(k));
const secs = ((performance.now() - t0) / 1000).toFixed(1);
const kindLine = KINDS.map((k) => `${k} ${stats.kinds.get(k) ?? 0}`).join(", ");
const ok = differences === 0 && answers >= MIN_ANSWERS && missing.length === 0 && heldMisses === 0 && stats.notJsInJsRun === 0 && stats.moduleAnswers > 0;
console.log(
  `snapParity: ${SCENES} scenes, ${answers} answers compared field by field (${stats.moduleAnswers} in the module, ${stats.fallbackAnswers} after a renewal in TypeScript, ${stats.renewals} renewals), ` +
    `${differences} differ${first ? ` (first: ${first})` : ""}; kinds ${kindLine}${missing.length ? `; NOT SEEN: ${missing.join(", ")}` : ""}; ` +
    `module held count back to its start after collection in ${SCENES - heldMisses} of ${SCENES} runs (at most ${stats.heldAlive} held while alive); ` +
    `${secs} s; ${ok ? "PASS" : "FAIL"}`,
);
process.exitCode = ok ? 0 : 1;
