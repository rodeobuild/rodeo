// maya.wasm's flat scene (rust/src/flat.rs, operation 1) made into mayaScene.ts's MayaScene: the same nodes, keys in
// the same order and values to the bit, `byName` holding the same node objects as `nodes`. The module sends the nodes,
// attributes and connections as numbers, with each distinct text once (flat.rs's header has the layout); making the
// objects here costs far less than the module's objects crossing one by one.

import type { MayaAttr, MayaConnection, MayaNode, MayaScene, MayaValue } from "./mayaScene.ts";

/** Operation 1's answer. */
export interface FlatScene {
  format: "ascii" | "binary";
  version: string | null;
  fileInfo: [string, string][];
  units: MayaScene["units"];
  references: string[];
  requires: string[];
  unread: [string, number][];
  warnings: string[];
  text: string;
  ends: Uint32Array;
  u: Uint32Array;
  f: Float64Array;
}

/** a value that is the next number, among values that are texts */
const NUM = 0xffffffff;

/** What operation 2 takes: a scene in operation 1's layout, with of the rest only what buildMayaModel reads. */
export interface FlatSceneIn {
  units: { linear: string | null; angle: string | null };
  references: string[];
  warnings: string[];
  text: string;
  ends: Uint32Array;
  u: Uint32Array;
  f: Float64Array;
}

/** A Uint32Array filled from the front, doubled when full. */
class U32s {
  n = 0;
  a = new Uint32Array(1024);
  push(x: number): void {
    if (this.n === this.a.length) this.grow(1);
    this.a[this.n++] = x;
  }
  grow(k: number): void {
    const b = new Uint32Array(Math.max(this.a.length * 2, this.n + k));
    b.set(this.a);
    this.a = b;
  }
}

/** A Float64Array filled from the front, doubled when full. */
class F64s {
  n = 0;
  a = new Float64Array(1024);
  push(x: number): void {
    if (this.n === this.a.length) this.grow(1);
    this.a[this.n++] = x;
  }
  grow(k: number): void {
    const b = new Float64Array(Math.max(this.a.length * 2, this.n + k));
    b.set(this.a);
    this.a = b;
  }
}

const isText = (v: unknown): v is string => typeof v === "string";
const textsOnly = (a: unknown): a is string[] => Array.isArray(a) && a.every(isText);

/**
 * A scene as operation 2 takes it, or null for a scene the module cannot be handed as it is (made other than by
 * mayaSceneOf: `nodes` keyed other than by each node's path, `byName` other than the nodes by name in order, a value
 * that is neither a number nor a text, a start that is NaN), which buildMayaModel then reads in TypeScript.
 */
export function flatOfScene(scene: MayaScene): FlatSceneIn | null {
  const { units } = scene;
  if (!(units.linear === null || isText(units.linear)) || !(units.angle == null || isText(units.angle))) return null;
  if (!textsOnly(scene.references) || !textsOnly(scene.warnings)) return null;
  // the first node of each name, which is what findNode takes of byName
  const first = new Map<string, MayaNode>();
  for (const [key, node] of scene.nodes) {
    if (key !== node.path || !isText(node.name) || !isText(node.type) || !Array.isArray(node.parents) || !(node.attrs instanceof Map)) return null;
    if (!first.has(node.name)) first.set(node.name, node);
  }
  let named = 0;
  for (const [name, list] of scene.byName) {
    if (list.length === 0) continue;
    if (first.get(name) !== list[0]) return null;
    named++;
  }
  if (named !== first.size) return null;

  const ids = new Map<string, number>();
  const parts: string[] = [];
  const ends = new U32s();
  let units16 = 0;
  const id = (s: string): number => {
    let i = ids.get(s);
    if (i === undefined) {
      i = parts.length;
      ids.set(s, i);
      parts.push(s);
      units16 += s.length;
      ends.push(units16);
    }
    return i;
  };
  const u = new U32s();
  const f = new F64s();
  u.push(scene.nodes.size);
  for (const node of scene.nodes.values()) {
    u.push(id(node.type));
    u.push(id(node.name));
    u.push(id(node.path));
    u.push(node.parents.length);
    for (const p of node.parents) {
      if (!isText(p)) return null;
      u.push(id(p));
    }
    u.push(node.attrs.size);
    for (const [key, pieces] of node.attrs) {
      if (!isText(key) || !Array.isArray(pieces)) return null;
      u.push(id(key));
      u.push(pieces.length);
      for (const piece of pieces) {
        const { start, values } = piece;
        if (start === null) f.push(NaN);
        else if (typeof start === "number" && start === start) f.push(start);
        else return null;
        if (!Array.isArray(values)) return null;
        let words = 0;
        for (const v of values) {
          if (typeof v === "string") words++;
          else if (typeof v !== "number") return null;
        }
        u.push(values.length);
        u.push(words);
        if (words === 0) {
          const count = values.length;
          if (f.n + count > f.a.length) f.grow(count);
          const fa = f.a;
          let n = f.n;
          for (let k = 0; k < count; k++) fa[n++] = values[k] as number;
          f.n = n;
        } else
          for (const v of values) {
            if (typeof v === "string") u.push(id(v));
            else {
              f.push(v);
              u.push(NUM);
            }
          }
      }
    }
  }
  u.push(scene.connections.length);
  for (const c of scene.connections) {
    if (!isText(c.src) || !isText(c.dst)) return null;
    u.push(id(c.src));
    u.push(id(c.dst));
  }
  return {
    units: { linear: units.linear, angle: units.angle ?? null },
    references: scene.references,
    warnings: scene.warnings,
    text: parts.join(""),
    ends: ends.a.subarray(0, ends.n),
    u: u.a.subarray(0, u.n),
    f: f.a.subarray(0, f.n),
  };
}

/** mayaSceneOf's scene from operation 1's answer. */
export function sceneOfFlat(a: FlatScene): MayaScene {
  const { text, ends, u, f } = a;
  const texts: string[] = new Array(ends.length);
  for (let i = 0, s = 0; i < ends.length; i++) {
    const e = ends[i]!;
    texts[i] = text.slice(s, e);
    s = e;
  }
  let ui = 0;
  let fi = 0;
  const nodes = new Map<string, MayaNode>();
  const byName = new Map<string, MayaNode[]>();
  for (let n = u[ui++]!; n > 0; n--) {
    const type = texts[u[ui]!]!;
    const name = texts[u[ui + 1]!]!;
    const path = texts[u[ui + 2]!]!;
    const parentCount = u[ui + 3]!;
    ui += 4;
    const parents: string[] = new Array(parentCount);
    for (let p = 0; p < parentCount; p++) parents[p] = texts[u[ui++]!]!;
    const attrs = new Map<string, MayaAttr[]>();
    for (let k = u[ui++]!; k > 0; k--) {
      const key = texts[u[ui]!]!;
      const pieceCount = u[ui + 1]!;
      ui += 2;
      const pieces: MayaAttr[] = new Array(pieceCount);
      for (let p = 0; p < pieceCount; p++) {
        const start = f[fi++]!;
        const count = u[ui]!;
        const words = u[ui + 1]!;
        ui += 2;
        const values: MayaValue[] = new Array(count);
        if (words === 0) {
          for (let v = 0; v < count; v++) values[v] = f[fi++]!;
        } else {
          for (let v = 0; v < count; v++) {
            const w = u[ui++]!;
            values[v] = w === NUM ? f[fi++]! : texts[w]!;
          }
        }
        pieces[p] = { start: start === start ? start : null, values };
      }
      attrs.set(key, pieces);
    }
    const node: MayaNode = { type, name, path, parents, attrs };
    nodes.set(path, node);
    const same = byName.get(name);
    if (same) same.push(node);
    else byName.set(name, [node]);
  }
  const connections: MayaConnection[] = new Array(u[ui++]!);
  for (let c = 0; c < connections.length; c++, ui += 2) connections[c] = { src: texts[u[ui]!]!, dst: texts[u[ui + 1]!]! };
  const unread = Object.create(null) as Record<string, number>;
  for (const [what, count] of a.unread) unread[what] = count;
  return {
    format: a.format,
    version: a.version,
    fileInfo: a.fileInfo,
    units: a.units,
    nodes,
    byName,
    connections,
    references: a.references,
    requires: a.requires,
    unread,
    warnings: a.warnings,
  };
}
