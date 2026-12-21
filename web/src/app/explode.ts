// View › Exploded View: the 3D view with the model's parts moved apart, as an assembly drawing shows
// them. Only what the view draws moves: the drawing, its exports and its saved file stay as they are.
//
// A few parts come apart as they would by hand (explodeOffsets): the largest stays, each other one
// leaves it along the straight way out that nothing of the largest blocks, and the outermost goes
// furthest. A model of many parts, a building say, spreads from its middle instead.

import type { Mesh3D } from "@rodeo.build/vwx/types";
import { store } from "./state.ts";

type V3 = [number, number, number];

/** more parts than this spread from the middle */
const FEW = 60;
/** a largest part of more triangles than this blocks its whole box: looking for ways out would take too long */
const SEARCHED = 100_000;
/** the space left between parts, as a share of the model's diagonal */
const GAP = 0.08;

interface Part {
  readonly key: string;
  readonly faces: Float32Array[];
  readonly min: V3;
  readonly max: V3;
}

/** What each mesh is moved with: its top-level object, or the objects in it when the model is a single group. */
function keyOf(meshes: readonly Mesh3D[]): (m: Mesh3D) => string {
  const one = meshes.every((m) => m.objectId === meshes[0].objectId);
  return one ? (m) => m.partId ?? m.insertId ?? m.objectId : (m) => m.objectId;
}

function partsOf(meshes: readonly Mesh3D[], key: (m: Mesh3D) => string): Part[] {
  const parts = new Map<string, Part>();
  for (const m of meshes) {
    const k = key(m);
    let p = parts.get(k);
    if (!p) parts.set(k, (p = { key: k, faces: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
    p.faces.push(m.triangles);
    for (const list of [m.triangles, m.edges]) {
      for (let i = 0; i < list.length; i++) {
        const c = i % 3;
        if (list[i] < p.min[c]) p.min[c] = list[i];
        if (list[i] > p.max[c]) p.max[c] = list[i];
      }
    }
  }
  return [...parts.values()].filter((p) => p.max[0] >= p.min[0]);
}

const middle = (p: Part): V3 => [0, 1, 2].map((k) => (p.min[k] + p.max[k]) / 2) as V3;
const half = (p: Part, k: number): number => (p.max[k] - p.min[k]) / 2;

/** How many of five lines from inside `part` along each way of `axis` meet a face of `base`: up it, then down it. */
function blocked(part: Part, base: Part, axis: number): [number, number] {
  const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
  const at = middle(part);
  let [up, down] = [0, 0];
  // off the middle a little: faces fanned from a centre have their corners there
  for (const [a, b] of [[0.013, 0.021], [0.35, 0.31], [-0.33, 0.36], [-0.36, -0.32], [0.31, -0.35]]) {
    const [pu, pv] = [at[u] + a * half(part, u), at[v] + b * half(part, v)];
    let [above, below] = [false, false];
    for (const t of base.faces) {
      for (let i = 0; i + 8 < t.length && !(above && below); i += 9) {
        const [au, av, bu, bv, cu, cv] = [t[i + u] - pu, t[i + v] - pv, t[i + 3 + u] - pu, t[i + 3 + v] - pv, t[i + 6 + u] - pu, t[i + 6 + v] - pv];
        const [wa, wb, wc] = [bu * cv - bv * cu, cu * av - cv * au, au * bv - av * bu];
        if (!((wa > 0 && wb > 0 && wc > 0) || (wa < 0 && wb < 0 && wc < 0))) continue;
        const h = (wa * t[i + axis] + wb * t[i + 3 + axis] + wc * t[i + 6 + axis]) / (wa + wb + wc);
        if (h > at[axis]) above = true;
        else below = true;
      }
    }
    if (above) up++;
    if (below) down++;
  }
  return [up, down];
}

/** How far each part of the model goes when it is fully exploded, mm, by the part's key; those that stay are left out. */
export function explodeOffsets(meshes: readonly Mesh3D[]): Map<string, V3> {
  const out = new Map<string, V3>();
  if (!meshes.length) return out;
  const parts = partsOf(meshes, keyOf(meshes));
  if (parts.length < 2) return out;
  const lo = [0, 1, 2].map((k) => parts.reduce((n, p) => Math.min(n, p.min[k]), Infinity));
  const hi = [0, 1, 2].map((k) => parts.reduce((n, p) => Math.max(n, p.max[k]), -Infinity));
  if (parts.length > FEW) {
    for (const p of parts) {
      const m = middle(p);
      out.set(p.key, [0, 1, 2].map((k) => m[k] - (lo[k] + hi[k]) / 2) as V3);
    }
    return out;
  }
  const gap = GAP * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const size = (p: Part): number => [0, 1, 2].reduce((n, k) => n * Math.max(p.max[k] - p.min[k], gap / 100), 1);
  const base = parts.reduce((best, p) => (size(p) > size(best) ? p : best));
  const from = middle(base);
  const searched = base.faces.reduce((n, t) => n + t.length / 9, 0) <= SEARCHED;
  // each part's way out: the least blocked, then the one it already lies furthest along, then up
  const ways = new Map<string, Part[]>();
  for (const p of parts) {
    if (p === base) continue;
    const m = middle(p);
    let best = { axis: 2, way: 1, score: -Infinity };
    for (const axis of [2, 0, 1]) {
      const [up, down] = searched ? blocked(p, base, axis) : [0, 0];
      const along = (m[axis] - from[axis]) / Math.max(1e-6, half(p, axis) + half(base, axis));
      for (const way of [1, -1]) {
        const score = -10 * (way > 0 ? up : down) + along * way + (axis === 2 && way > 0 ? 0.1 : 0);
        if (score > best.score + 1e-6) best = { axis, way, score };
      }
    }
    const key = `${best.axis} ${best.way}`;
    ways.set(key, [...(ways.get(key) ?? []), p]);
  }
  const eps = gap / 1000;
  const over = (a: Part, b: Part, k: number): boolean => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]) > eps;
  for (const [key, list] of ways) {
    const [axis, way] = key.split(" ").map(Number);
    const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
    const far = (p: Part): number => (way > 0 ? p.max[axis] : -p.min[axis]);
    const near = (p: Part): number => (way > 0 ? p.min[axis] : -p.max[axis]);
    list.sort((a, b) => far(a) - far(b));
    const gone: { p: Part; by: number }[] = [{ p: base, by: 0 }];
    for (const p of list) {
      let by = gap;
      for (const o of gone) if (over(p, o.p, u) && over(p, o.p, v)) by = Math.max(by, far(o.p) + o.by + gap - near(p));
      gone.push({ p, by });
      const move: V3 = [0, 0, 0];
      move[axis] = by * way;
      out.set(p.key, move);
    }
    // two that went the same way and still touch: the outer one goes aside as well
    for (const a of gone.slice(1)) {
      for (const b of gone.slice(1)) {
        if (a === b || Math.abs(a.by - b.by) > gap / 2) continue;
        if (![0, 1, 2].every((k) => Math.min(a.p.max[k], b.p.max[k]) - Math.max(a.p.min[k], b.p.min[k]) > -gap / 20)) continue;
        const [ma, mb] = [middle(a.p), middle(b.p)];
        const apart = (k: number): number => Math.abs(ma[k] - mb[k]) / Math.max(1e-6, half(a.p, k) + half(b.p, k));
        const side = apart(u) > apart(v) ? u : v;
        if (Math.abs(ma[side] - from[side]) > Math.abs(mb[side] - from[side]) + eps) out.get(a.p.key)![side] = gap * Math.sign(ma[side] - from[side]);
      }
    }
  }
  return out;
}

let amount = 0;
const listeners: (() => void)[] = [];

/** How far apart the 3D view shows the parts: 0 as they are, 1 fully exploded. */
export function exploded(): number {
  return amount;
}

/** Sets how far apart the 3D view shows the parts. */
export function setExploded(to: number): void {
  const next = store.session ? Math.min(1, Math.max(0, to)) : 0;
  if (next === amount || Number.isNaN(next)) return;
  amount = next;
  for (const f of listeners) f();
}

/** Calls `f` whenever the parts move apart or together. */
export function onExplode(f: () => void): void {
  listeners.push(f);
}

/** the last model's offsets, while its faces are the same ones */
let kept: { faces: Float32Array[]; offsets: Map<string, V3> } | null = null;

/** `meshes` as the 3D view draws them: moved apart when it is exploded, counting only those on the layers it shows. */
export function explodedMeshes(meshes: Mesh3D[], layers: ReadonlySet<string>): Mesh3D[] {
  if (amount === 0) {
    kept = null;
    return meshes;
  }
  const shown = meshes.filter((m) => layers.has(m.layerId));
  if (!shown.length) return meshes;
  if (kept?.faces.length !== shown.length || !shown.every((m, i) => m.triangles === kept!.faces[i])) kept = { faces: shown.map((m) => m.triangles), offsets: explodeOffsets(shown) };
  const { offsets } = kept;
  const key = keyOf(shown);
  const moved = (list: Float32Array, by: V3): Float32Array => {
    const to = new Float32Array(list.length);
    for (let i = 0; i < list.length; i++) to[i] = list[i] + by[i % 3] * amount;
    return to;
  };
  return meshes.map((m) => {
    const by = layers.has(m.layerId) ? offsets.get(key(m)) : undefined;
    return by ? { ...m, triangles: moved(m.triangles, by), edges: moved(m.edges, by) } : m;
  });
}
