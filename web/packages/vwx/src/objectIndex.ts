// The object index behind Model.objects() and Model.object(): every layer's objects in drawing
// order, and each by id. Building it whole takes about a second on a drawing of a few hundred
// thousand objects, so after an edit it keeps what the edit left alone.
//
// An object's ObjectInfo comes from the records of the object it sits in directly on its layer
// (its top-level object, with everything that holds) and from records outside the layers (names,
// classes, symbol definitions, worksheets) and the file header. When every record that changed
// since the last build lies inside one layer's objects, the other layers keep their lists, and
// the changed layer keeps the ObjectInfo of every top-level object before and after the change.
// When the changes lie inside several layers' objects (patchAcross), each is patched alone, as
// long as every record between the layers that the changes reach is the same record as before.
// Only the top-level objects the change touches are indexed again, and the lookups by id are
// patched; where such an object is a group, only the objects in it that changed are, when the edit
// put a record in the place of each (patchInside) or put whole objects in it or took them out (patchHeld). Anything else is
// indexed whole, as before.

import type { Rec } from "./records.ts";
import { changedSpan, type Span } from "./splice.ts";
import { type ListOf, itemAt } from "./chunked.ts";
import type { ObjectInfo } from "./types.ts";

/**
 * One layer's walk from the module (op 1471, model_index.rs's layer_objects), flat: the entries in visit order, unlisted
 * ones included; `recs` each one's record index (-1 when none), `hidden` 1 when unlisted, `partCounts` and `parts` the
 * records of its parts (mesh faces), `runs` as Layer.runs (3 numbers per object directly on the layer). `handOver`: the
 * module handed the walk back, so the layer is walked here.
 */
export interface ModuleLayer {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly handOver: boolean;
  readonly objects: readonly ObjectInfo[];
  readonly recs: ArrayLike<number>;
  readonly hidden: ArrayLike<number>;
  readonly partCounts: ArrayLike<number>;
  readonly parts: ArrayLike<number>;
  readonly runs: ArrayLike<number>;
}

export interface Index {
  byLayer: Map<string, ObjectInfo[]>;
  objects: Map<string, ObjectInfo>;
  recs: Map<string, Rec>;
  classCounts: Map<number, number>;
}

/**
 * Puts an object in the index; `rec` is its record, null for one drawn from a symbol or a worksheet.
 * `parts`: records it holds that are its own data, not objects (a mesh's faces: a model of a
 * million triangles has several hundred thousand). They are counted in their classes with it,
 * so a class only they are in still counts as used, and are found through the object, not by id. A caller that has counted
 * them already gives the counts (classPairs).
 * `unlisted`: found by its id but left out of its layer's list, which drawing, picking and the
 * exports go by (a plug-in's path, which the plug-in is reshaped through and nothing draws).
 */
export type AddObject = (info: ObjectInfo, rec: Rec | null, parts?: readonly Rec[] | Int32Array, unlisted?: boolean) => void;

/** Parts of an object to index: `targets` with all they hold, and the groups `through` which they are reached (from the object down). */
export interface Within {
  readonly through: ReadonlySet<Rec>;
  readonly targets: ReadonlySet<Rec>;
}

/** What the index is built from. */
export interface IndexSource {
  readonly recs: ListOf<Rec>;
  readonly header: Uint8Array;
  /** whatever else the objects are read with: nothing is kept across a change of it */
  readonly context: number;
  /**
   * the layers in order; an open symbol definition comes last, not counted towards its classes,
   * and open viewport annotations after that, inside their sheet's records
   */
  readonly layers: readonly { readonly rec: Rec; readonly id: string; readonly counted: boolean }[];
  /** the objects directly on a layer (or in any record) */
  kids(layer: Rec): readonly Rec[];
  /** kids(layer) of those at the records [from, to); null unless which children are objects is settled before `stable` */
  kidsIn?(layer: Rec, from: number, to: number, stable: number): readonly Rec[] | null;
  /** an object's id, from its record */
  idOf?(rec: Rec): string;
  /**
   * Where `to` (these records) can differ from `from`: outside [s, eb) of `from` and [s, ea) of `to` the records are
   * the same and hang where they hung. Null when not known.
   */
  readonly changed?: (Span & { readonly from: ListOf<Rec>; readonly to: ListOf<Rec> }) | null;
  /**
   * The name table the objects read their names from, and `fixed`: the name indexes of the top-level records (layers,
   * classes, symbols, worksheets) and of the class list. A change that is only to the name table, outside the layers,
   * and renames no name in `fixed` is patched into the objects' `name` in place (patchNames); any other change to a
   * name is built whole, as the objects of every layer may read it.
   */
  readonly names?: { readonly map: ReadonlyMap<number, string>; readonly fixed: ReadonlySet<number> } | null;
  /** No object draws from a worksheet (the drawing has no worksheet image), so a worksheet made, changed or gone leaves every object be. */
  readonly sheetsUnread?: boolean;
  /**
   * What indexes an object directly on `layer`, with everything it holds, through `add`; with `within`, only the parts of it
   * that names.
   */
  visitor(layer: Rec, layerId: string, add: AddObject): (top: Rec, within?: Within) => void;
  /**
   * The layers' walks from the module, in `layers` order (ModuleLayer), or null to walk them here. A whole build takes
   * them when they are there for these layers (the same ids and records); a walk the module hands back is walked here.
   */
  readonly fromModule?: (() => readonly ModuleLayer[] | null) | null;
}

interface Layer {
  readonly id: string;
  /** the layer's record and the last record of what it holds */
  readonly start: number;
  readonly end: number;
  readonly list: ObjectInfo[];
  /** `list` less its unlisted objects (AddObject): the layer's objects as Model.objects() gives them; `list` itself when it has none */
  readonly shown: ObjectInfo[];
  /**
   * Three numbers per object directly on the layer: its record and the last record it holds,
   * counted from the layer's, and where its objects start in `list`.
   */
  readonly runs: Int32Array;
}

interface Built {
  readonly recs: ListOf<Rec>;
  readonly header: Uint8Array;
  readonly context: number;
  readonly idx: Index;
  readonly layers: readonly Layer[];
}

/** Records a change to the records inside a symbol definition or a worksheet reaches beyond its layer. */
const SYMBOL_DEF = 16;
/** the name table: the root record whose entries the objects' names and the classes' names are read from */
const NAME_TABLE = 55;
const WORKSHEET = 18;
const GROUP = 11;
const MESH = 40;
/** a group's bounds in its record: all an edit to what it holds changes of it */
const BOUNDS_AT = 0x68;
const BOUNDS_END = 0x88;
/** the bytes that say whether a record has a sibling after it, which settles which children are objects */
const NEXT_AT = 0x08;
const NEXT_END = 0x10;

/** Whether two records' bytes are the same outside [from, to). */
function sameBut(a: Uint8Array, b: Uint8Array, from: number, to: number): boolean {
  if (a.length !== b.length || a.length < to) return false;
  for (let i = 0; i < from; i++) if (a[i] !== b[i]) return false;
  for (let i = to; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Whether `b` is in `a`'s place: its type, its owner and its marker for a next sibling, so the records hang as they hung. */
function sameplace(a: Rec, b: Rec): boolean {
  if (a.type !== b.type || a.ownerLo !== b.ownerLo || a.ownerHi !== b.ownerHi) return false;
  for (let i = NEXT_AT; i < NEXT_END; i++) if (a.data[i] !== b.data[i]) return false;
  return true;
}

/** The last record in `rec`'s subtree. */
function lastOf(rec: Rec): number {
  let r = rec;
  while (r.children.length) r = r.children[r.children.length - 1];
  return r.index;
}

/** The classes of `parts`, as pairs of class and how many of them are in it. */
export function classPairs(parts: readonly Rec[]): Int32Array {
  // nearly always one class, the object's own
  const first = parts[0].classIndex;
  let same = 0;
  while (same < parts.length && parts[same].classIndex === first) same++;
  if (same === parts.length) return Int32Array.of(first, same);
  const counts = new Map<number, number>();
  for (const r of parts) counts.set(r.classIndex, (counts.get(r.classIndex) ?? 0) + 1);
  return Int32Array.from([...counts].flat());
}

/**
 * The module's walks of the layers (IndexSource.fromModule) when they are for these layers: the same number of layers,
 * each with its id and records; null otherwise, or when the module hands a walk back.
 */
function moduleLayersFor(src: IndexSource): readonly ModuleLayer[] | null {
  const mod = src.fromModule?.() ?? null;
  if (!mod || mod.length !== src.layers.length) return null;
  for (let k = 0; k < mod.length; k++) {
    const m = mod[k];
    const l = src.layers[k];
    if (m.handOver || m.id !== l.id || m.start !== l.rec.index || m.end !== lastOf(l.rec)) return null;
  }
  return mod;
}

/** Ids of objects drawn from a symbol or a worksheet ("<id>/<n>"); they have no record of their own. */
function derived(id: string): boolean {
  return id.includes("/");
}

export class ObjectIndex {
  private built: Built | null = null;
  /** the name table the built index read its names from (IndexSource.names), null when not known */
  private namesSeen: ReadonlyMap<number, string> | null = null;
  /** no object drew from a worksheet when the index was last built (IndexSource.sheetsUnread) */
  private sheetsUnread = false;
  /** ids more than one object has: looking one up finds the last indexed, as it always did */
  private dupIds = new Set<string>();
  /** the records of the objects with those ids */
  private dupRecs = new WeakMap<ObjectInfo, Rec>();
  /** the classes of an object's parts (AddObject), as pairs of class and how many, for taking them off the counts again */
  private partClasses = new WeakMap<ObjectInfo, Int32Array>();
  /** a patch found something it can't keep: the index is built whole */
  private bail = false;
  /** objects added unlisted (AddObject), kept in their layer's `list` so a patch finds them, and left out of its `shown` */
  private unlisted = new WeakSet<ObjectInfo>();
  /** objects with records added, and how many of those had an id already added */
  private own = 0;
  private clashes = 0;

  update(src: IndexSource): Index {
    const prev = this.built;
    this.built = (prev && this.patch(prev, src)) || this.whole(src);
    // the name table the objects now read their names from (null when the source does not say: the next change is built whole)
    this.namesSeen = src.names?.map ?? null;
    this.sheetsUnread = src.sheetsUnread === true;
    return this.built.idx;
  }

  /**
   * The change [s, eb) is only to name-table records (the root record of type 55) outside every layer, so no object's
   * records, class or layer changed: only the names read from the name table, which patchNames gives the objects.
   */
  private namesOnly(prev: Built, src: IndexSource, s: number, eb: number): boolean {
    for (const p of prev.layers) if (p.start < eb && s <= p.end) return false;
    for (let i = s; i < eb; i++) {
      const b = itemAt(prev.recs, i)!;
      const a = itemAt(src.recs, i)!;
      if (b === a) continue;
      if (b.type !== NAME_TABLE || a.type !== NAME_TABLE) return false;
    }
    return true;
  }

  /**
   * The objects read the renamed names (`renamed`) into their `name`. An object that had a name is changed in place, and
   * keeps its key order. An object with no name yet gets a new key, so it is built afresh (a copy with `name` after
   * `className`, where info_ sets it) and put in the old one's place in every structure that holds it. Null (built whole)
   * when an object has no name now, or has no className to put it after.
   */
  private patchNames(prev: Built, src: IndexSource, map: ReadonlyMap<number, string>, renamed: ReadonlySet<number>): Built | null {
    const todo: [ObjectInfo, string][] = [];
    const fresh: [string, ObjectInfo, string][] = [];
    for (const [id, rec] of prev.idx.recs) {
      if (!renamed.has(rec.nameIndex)) continue;
      const info = prev.idx.objects.get(id);
      const name = map.get(rec.nameIndex);
      if (!info || !name) return null;
      if ("name" in info) todo.push([info, name]);
      else if ("className" in info) fresh.push([id, info, name]);
      else return null;
    }
    for (const [info, name] of todo) info.name = name;
    for (const [id, old, name] of fresh) {
      const next: Record<string, unknown> = {};
      for (const k of Object.keys(old)) {
        next[k] = (old as unknown as Record<string, unknown>)[k];
        if (k === "className") next.name = name;
      }
      this.replaceInfo(prev, id, old, next as unknown as ObjectInfo);
    }
    return { recs: src.recs, header: src.header, context: src.context, idx: prev.idx, layers: prev.layers };
  }

  /**
   * Whether the name table changed only by creating names (what a first name does: a new entry, which no object read
   * before, and none of the top-level records' or classes' names), so a change to the records of one object may come
   * with it.
   */
  private onlyNewNames(src: IndexSource): boolean {
    if (!src.names || !this.namesSeen) return false;
    const renamed = renamedBetween(this.namesSeen, src.names.map);
    if (renamed.size === 0 || renamedFixed(renamed, src.names.fixed)) return false;
    for (const k of renamed) if (this.namesSeen.has(k)) return false;
    return true;
  }

  /**
   * `next` takes the place of `old` (object `id`) in the by-id map, in its layer's list and shown list (and the
   * layer's entry in byLayer, when that is another array), and keeps what was known of `old` by identity: unlisted,
   * its parts' classes and its duplicate record.
   */
  private replaceInfo(prev: Built, id: string, old: ObjectInfo, next: ObjectInfo): void {
    const { objects, byLayer } = prev.idx;
    objects.set(id, next);
    const arrays = new Set<ObjectInfo[]>();
    const layer = prev.layers.find((l) => l.id === old.layerId);
    if (layer) {
      arrays.add(layer.list);
      arrays.add(layer.shown);
    }
    const shown = byLayer.get(old.layerId);
    if (shown) arrays.add(shown);
    for (const list of arrays) {
      const at = list.indexOf(old);
      if (at >= 0) list[at] = next;
    }
    if (this.unlisted.has(old)) this.unlisted.add(next);
    const pairs = this.partClasses.get(old);
    if (pairs) this.partClasses.set(next, pairs);
    const rec = this.dupRecs.get(old);
    if (rec) this.dupRecs.set(next, rec);
  }

  private whole(src: IndexSource): Built {
    const mod = moduleLayersFor(src);
    const idx: Index = { byLayer: new Map(), objects: new Map(), recs: new Map(), classCounts: new Map() };
    this.dupIds = new Set();
    this.dupRecs = new WeakMap();
    this.partClasses = new WeakMap();
    this.unlisted = new WeakSet();
    this.bail = false;
    this.own = 0;
    this.clashes = 0;
    const layers: Layer[] = [];
    for (let li = 0; li < src.layers.length; li++) {
      const l = src.layers[li];
      idx.recs.set(l.id, l.rec);
      const list: ObjectInfo[] = [];
      const add = this.adder(idx, list, l.counted, null);
      const start = l.rec.index;
      let runs: Int32Array;
      if (mod) {
        // the module's walk: the same entries in the same order, with the records and parts they were added with
        const m = mod[li];
        for (let j = 0, p = 0; j < m.objects.length; j++) {
          const r = m.recs[j];
          const rec = r < 0 ? null : itemAt(src.recs, r)!;
          const n = m.partCounts[j];
          let parts: Rec[] | undefined;
          if (n) {
            parts = [];
            for (let q = 0; q < n; q++) parts.push(itemAt(src.recs, m.parts[p++])!);
          }
          add(m.objects[j], rec, parts, m.hidden[j] === 1);
        }
        runs = Int32Array.from(m.runs);
      } else {
        const visit = src.visitor(l.rec, l.id, add);
        const kids = src.kids(l.rec);
        runs = new Int32Array(kids.length * 3);
        for (let k = 0; k < kids.length; k++) {
          const c = kids[k];
          runs[3 * k] = c.index - start;
          runs[3 * k + 1] = lastOf(c) - start;
          runs[3 * k + 2] = list.length;
          visit(c);
        }
      }
      const shown = this.shownOf(list);
      idx.byLayer.set(l.id, shown);
      layers.push({ id: l.id, start, end: lastOf(l.rec), list, shown, runs });
    }
    // an object with a layer's id took its place among the records: keep nothing next time
    if (idx.recs.size !== layers.length + this.own - this.clashes) this.bail = true;
    return { recs: src.recs, header: src.header, context: src.context, idx, layers };
  }

  /**
   * Adds objects to `list` and the lookups. `recheck` (while patching) collects the ids several
   * objects have, whose last one is found again once every layer is done.
   */
  private adder(idx: Index, list: ObjectInfo[], counted: boolean, recheck: Set<string> | null): AddObject {
    const { objects, recs, classCounts } = idx;
    return (info, rec, parts, unlisted) => {
      list.push(info);
      if (unlisted) this.unlisted.add(info);
      const id = info.id;
      const had = objects.get(id);
      if (rec) this.own++;
      if (had !== undefined || this.dupIds.has(id)) {
        if (rec && had) this.clashes++;
        this.dupIds.add(id);
        const hadRec = rec && had && recs.get(id);
        if (had && hadRec && !this.dupRecs.has(had)) this.dupRecs.set(had, hadRec);
        if (rec) this.dupRecs.set(info, rec);
        recheck?.add(id);
      } else if (recheck && rec && recs.has(id)) {
        // a layer's id
        this.bail = true;
      }
      objects.set(id, info);
      if (!rec) return;
      recs.set(id, rec);
      if (counted) classCounts.set(rec.classIndex, (classCounts.get(rec.classIndex) ?? 0) + 1);
      if (!parts?.length) return;
      const pairs = parts instanceof Int32Array ? parts : classPairs(parts);
      this.partClasses.set(info, pairs);
      if (counted) for (let i = 0; i < pairs.length; i += 2) classCounts.set(pairs[i], (classCounts.get(pairs[i]) ?? 0) + pairs[i + 1]);
    };
  }

  /** The index after an edit, keeping what it can of `prev`; null when it must be built whole. */
  private patch(prev: Built, src: IndexSource): Built | null {
    if (this.bail || src.header !== prev.header || src.context !== prev.context || src.layers.length !== prev.layers.length) return null;
    const before = prev.recs;
    const after = src.recs;
    // where the records and the tree can have changed, when the source knows
    const known = src.changed && src.changed.from === before && src.changed.to === after ? src.changed : null;
    // the records that changed: [s, eb) before, [s, ea) after
    const { s, eb, ea } = changedSpan(before, after, known);
    const delta = ea - eb;
    const changed = eb > s || ea > s;
    // only the name table changed (outside the layers): the objects' names are patched in place
    if (changed && src.names && delta === 0 && this.namesSeen) {
      const renamed = renamedBetween(this.namesSeen, src.names.map);
      if (!renamedFixed(renamed, src.names.fixed) && this.namesOnly(prev, src, s, eb)) return this.patchNames(prev, src, src.names.map, renamed);
    }
    // the one layer whose objects held and hold every changed record (an open definition is not one)
    let at = -1;
    if (changed) {
      for (let k = 0; k < prev.layers.length; k++) {
        const p = prev.layers[k];
        if (p.start < s && Math.max(eb - 1, s) <= p.end && src.layers[k].counted) {
          at = k;
          break;
        }
      }
      // no one layer holds the whole change (reads since the last build spanned two layers): each layer it reaches is patched alone
      if (at < 0) return this.patchAcross(prev, src, s, eb, ea, this.onlyNewNames(src));
      // a layer held inside another (a viewport's annotations open on their sheet) is indexed whole after a change in it
      for (let k = 0; k < prev.layers.length; k++) {
        const p = prev.layers[k];
        if (k !== at && p.start <= Math.max(eb - 1, s) && p.end >= s) return null;
      }
      if (delta === 0) {
        const kept = this.patchInside(prev, src, at, s, ea);
        if (kept) return kept;
      }
      const held = this.patchHeld(prev, src, at, s, eb, ea);
      if (held) return held;
      for (let i = s; i < eb; i++) if (itemAt(before, i)!.type === SYMBOL_DEF || itemAt(before, i)!.type === WORKSHEET) return null;
      for (let i = s; i < ea; i++) {
        for (let r: Rec | null = itemAt(after, i)!; r; r = r.parent) if (r.type === SYMBOL_DEF || r.type === WORKSHEET) return null;
      }
    }
    const idx: Index = { byLayer: new Map(), objects: prev.idx.objects, recs: prev.idx.recs, classCounts: prev.idx.classCounts };
    const recheck = new Set<string>();
    const layers: Layer[] = [];
    for (let k = 0; k < src.layers.length; k++) {
      const l = src.layers[k];
      const p = prev.layers[k];
      const start = l.rec.index;
      const end = lastOf(l.rec);
      if (l.id !== p.id) return null;
      let next: Layer | null;
      if (k === at) {
        if (start !== p.start || end !== p.end + delta || Math.max(ea - 1, s) > end) return null;
        next = this.patchLayer(p, l, src, idx, recheck, s, ea, delta, known);
      } else {
        // wholly before the change, or wholly after it
        const shift = p.start >= eb && changed ? delta : 0;
        next = start === p.start + shift && end === p.end + shift ? (shift ? { ...p, start, end } : p) : null;
      }
      if (!next || this.bail) return null;
      layers.push(next);
      idx.byLayer.set(l.id, next.shown);
    }
    if (recheck.size && !this.relink(layers, recheck, idx)) return null;
    return { recs: after, header: src.header, context: src.context, idx, layers };
  }

  /**
   * The index after an edit that changed objects inside groups, each record in the place of the one before it (sameplace): an
   * imported drawing is one group, so patchLayer would read all of it again for one line moved. An object in plain groups
   * all the way up to its layer reads nothing of the others, nor they of it but whether it draws in plan (drawsPlan), and
   * the groups changed only in their bounds, so those objects and groups are read again and every other object is kept. Null,
   * having changed nothing, when the edit is any other, or when no object of it is in a group.
   */
  private patchInside(prev: Built, src: IndexSource, at: number, s: number, ea: number): Built | null {
    const p = prev.layers[at];
    const l = src.layers[at];
    if (l.rec.index !== p.start || lastOf(l.rec) !== p.end) return null;
    const { objects, recs } = prev.idx;
    // the objects to read again, the groups they are in, what of both is directly on the layer, and the groups that changed
    const targets = new Set<Rec>();
    const through = new Set<Rec>();
    const tops = new Set<Rec>();
    const groups = new Set<Rec>();
    let deep = false;
    for (let i = s; i < ea; i++) {
      const was = itemAt(prev.recs, i)!;
      const now = itemAt(src.recs, i)!;
      if (was === now) continue;
      if (!sameplace(was, now)) return null;
      const path: Rec[] = [];
      for (let r: Rec | null = now; r !== l.rec; r = r.parent) {
        if (!r) return null;
        path.push(r);
      }
      path.reverse();
      let k = 0;
      while (k < path.length && path[k].type === GROUP) k++;
      if (k === path.length) {
        // a group itself: only its bounds
        if (k === 0 || !sameBut(was.data, now.data, BOUNDS_AT, BOUNDS_END)) return null;
        groups.add(now);
        continue;
      }
      const target = path[k];
      if (k > 0) deep = true;
      targets.add(target);
      for (let j = 0; j < k; j++) through.add(path[j]);
      tops.add(path[0]);
    }
    // (many of them: reading the whole of it again costs no more)
    if (!deep || targets.size * 4 > p.list.length) return null;
    // a group that changed with nothing in it that did
    for (const g of groups) if (!through.has(g)) return null;
    // read them again, the index left alone: one walk of each group, whatever number of its objects changed
    type Added = Parameters<AddObject>;
    const read: { old: ObjectInfo; adds: Added[] }[] = [];
    const visit = src.visitor(l.rec, l.id, (...added) => {
      const rec = added[1];
      if (rec && (through.has(rec) || targets.has(rec))) read.push({ old: objects.get(added[0].id)!, adds: [added] });
      else read[read.length - 1].adds.push(added);
    });
    for (const top of tops) visit(top, { through, targets });
    if (read.length !== through.size + targets.size) return null;
    for (const { old, adds } of read) {
      if (!old) return null;
      const [info, rec] = adds[0];
      // it still draws in plan or still doesn't, which a mesh beside it goes by (a mesh's own shape is made when read, and never counts)
      if (rec!.type !== GROUP && rec!.type !== MESH && (old.shape === null) !== (info.shape === null)) return null;
    }
    // each is where it was, with as many objects of the same ids after it
    const list = p.list.slice();
    const places = new Map<ObjectInfo, number>();
    for (const r of read) places.set(r.old, -1);
    for (let i = 0; i < list.length; i++) if (places.has(list[i])) places.set(list[i], i);
    for (const { old, adds: own } of read) {
      const from = places.get(old)!;
      if (from < 0) return null;
      for (let k = 0; k < own.length; k++) {
        const o = list[from + k];
        const id = own[k][0].id;
        if (!o || o.id !== id || this.dupIds.has(id) || objects.get(id) !== o || this.unlisted.has(o) !== (own[k][3] === true)) return null;
      }
      const rec = own[0][1]!;
      if (rec.type === GROUP) continue;
      // what follows is no part of it: an object of a record past its last
      const next = list[from + own.length];
      const after = next && recs.get(next.id);
      if (next && (!after || after.index <= lastOf(rec))) return null;
    }
    const idx: Index = { byLayer: new Map(prev.idx.byLayer), objects, recs, classCounts: prev.idx.classCounts };
    const recheck = new Set<string>();
    for (const { old, adds: own } of read) {
      // a group as it was, on the way to what changed
      if (through.has(own[0][1]!) && !groups.has(own[0][1]!)) continue;
      const from = places.get(old)!;
      const made: ObjectInfo[] = [];
      const add = this.adder(idx, made, l.counted, recheck);
      for (let k = 0; k < own.length; k++) {
        this.drop(list[from + k], idx, l.counted, recheck);
        add(...own[k]);
        list[from + k] = made[k];
      }
    }
    const shown = p.shown === p.list ? list : this.shownOf(list);
    idx.byLayer.set(l.id, shown);
    const layers = prev.layers.slice();
    layers[at] = { ...p, list, shown };
    return { recs: src.recs, header: src.header, context: src.context, idx, layers };
  }

  /**
   * The index after an edit that put whole objects into a plain group, took them out of it or put others in their place
   * (one deleted, copied, grouped, or an undo of those). An imported drawing is one group, so patchLayer would read all of
   * it again for one line deleted. In plain groups all the way up to the layer, the objects beside those neither read them
   * nor are read by them, but that a mesh goes by whether anything beside it draws in plan (drawsPlan); and the groups they
   * are in change only in their bounds. So what is new is read, what is gone is dropped, those groups are read again and
   * every other object is kept. Null, having changed nothing, when the edit is any other.
   */
  private patchHeld(prev: Built, src: IndexSource, at: number, s: number, eb: number, ea: number): Built | null {
    const p = prev.layers[at];
    const l = src.layers[at];
    const idOf = src.idOf;
    if (!idOf) return null;
    const { recs: before } = prev;
    const { recs: after } = src;
    const { objects, recs } = prev.idx;
    const delta = ea - eb;
    if (l.rec.index !== p.start || lastOf(l.rec) !== p.end + delta) return null;
    // past the groups that changed only in their bounds, on the way to what changed: [s, eb) was there, [s, ea) is
    const groups = new Set<Rec>();
    for (; s < eb && s < ea; s++) {
      const was = itemAt(before, s)!;
      const now = itemAt(after, s)!;
      if (was === now) continue;
      if (now.type !== GROUP || !sameplace(was, now) || !sameBut(was.data, now.data, BOUNDS_AT, BOUNDS_END)) break;
      groups.add(now);
    }
    // and without the same records at the end of both, none of them in what changed
    const till = ea;
    while (eb > s && ea > s && itemAt(before, eb - 1) === itemAt(after, ea - 1)) {
      eb--;
      ea--;
    }
    for (let i = ea; i < till; i++) {
      const up = itemAt(after, i)!.parent;
      if (!up || (up.index >= s && up.index < ea)) return null;
    }
    if (eb === s && ea === s) return null;
    // the group they are in: found from a new record, else from an object taken out
    let holder: Rec | null = null;
    if (ea > s) {
      const path: Rec[] = [];
      for (let r: Rec | null = itemAt(after, s)!; r !== l.rec; r = r.parent) {
        if (!r) return null;
        path.unshift(r);
      }
      // the innermost of the plain groups from the layer down that start before them; an object in it that changed inside
      // is read from its start
      let k = 0;
      while (k < path.length && path[k].type === GROUP && path[k].index < s) k++;
      if (k === 0 || k === path.length) return null;
      holder = path[k - 1];
      s = path[k].index;
    } else {
      const was = objects.get(idOf(itemAt(before, s)!));
      const up = was?.parentId ? recs.get(was.parentId) : undefined;
      if (!up || up.type !== GROUP) return null;
      const id = was!.parentId!;
      holder = up;
      for (const g of groups) if (idOf(g) === id) holder = g;
    }
    if (!holder || holder.index >= s || itemAt(after, holder.index) !== holder) return null;
    const chain: Rec[] = [];
    for (let r: Rec | null = holder; r !== l.rec; r = r.parent) {
      if (!r || r.type !== GROUP) return null;
      chain.unshift(r);
    }
    // a group elsewhere that changed
    for (const g of groups) if (!chain.includes(g)) return null;
    const holderId = idOf(holder);
    // the objects there now, one after another with nothing between that is no object
    // which of the group's children are objects goes by the first of them with none after it (auxCount): it is settled when
    // that one is before the change, or is the terminator after it both before and now
    const all = holder.children;
    let end = 0;
    while (end < all.length && all[end].hasNext) end++;
    if (end === all.length || (all[end].index >= s && (all[end].type !== 0 || all[end].index < ea))) return null;
    const ends = all[end].index >= s;
    const kids = src.kids(holder).filter((c) => c.index >= s && c.index < ea);
    if (ea > s && kids.length === 0) return null;
    let next = s;
    for (const c of kids) {
      if (c.index !== next) return null;
      next = lastOf(c) + 1;
    }
    if (next < ea) return null;
    // the last one goes on into records the edit left alone
    eb += next - ea;
    ea = next;
    // (many of them: reading the whole of it again costs no more)
    if ((eb - s + (ea - s)) * 4 > p.list.length) return null;
    // the objects that were there: a run of the list, all in this group or in one another
    const list = p.list;
    const gone = new Set<Rec>();
    let known = 0;
    for (let i = s; i < eb; i++) {
      const r = itemAt(before, i)!;
      if (r.type === SYMBOL_DEF || r.type === WORKSHEET) return null;
      gone.add(r);
      if (recs.get(idOf(r)) === r) {
        known++;
        if (ends && !r.hasNext && objects.get(idOf(r))?.parentId === holderId) return null;
      }
      else if (i === s || (r.parent && idOf(r.parent) === holderId)) return null;
    }
    for (let i = s; i < ea; i++) {
      const t = itemAt(after, i)!.type;
      if (t === SYMBOL_DEF || t === WORKSHEET) return null;
    }
    let from: number;
    if (eb > s) from = list.indexOf(objects.get(idOf(itemAt(before, s)!))!);
    else {
      // after the object the record before them is in, and what follows it from before them
      let r: Rec | null = itemAt(after, s - 1)!;
      while (r && r !== l.rec && (recs.get(idOf(r))?.index ?? -1) !== r.index) r = r.parent;
      const beside = r && r !== l.rec ? objects.get(idOf(r)) : undefined;
      from = beside ? list.indexOf(beside) : -1;
      if (from >= 0) {
        from++;
        while (from < list.length && (derived(list[from].id) || (recs.get(list[from].id)?.index ?? Infinity) < s)) from++;
      }
    }
    if (from < 0) return null;
    const ids = new Set<string>([holderId]);
    let to = from;
    let owned = 0;
    let draws = false;
    const plan = (o: ObjectInfo): boolean => o.type !== MESH && o.type !== GROUP && o.shape !== null;
    for (; to < list.length; to++) {
      const o = list[to];
      if (!derived(o.id)) {
        if (!gone.has(recs.get(o.id)!)) break;
        if (o.parentId === null || !ids.has(o.parentId)) return null;
        ids.add(o.id);
        owned++;
      }
      if (this.dupIds.has(o.id) || objects.get(o.id) !== o) return null;
      draws ||= plan(o);
    }
    if (owned !== known) return null;
    // read what is there now, the index left alone
    type Added = Parameters<AddObject>;
    const heads: Added[] = [];
    const adds: Added[] = [];
    const visit = src.visitor(l.rec, l.id, (...added) => void (heads.length < chain.length ? heads : adds).push(added));
    visit(chain[0], { through: new Set(chain), targets: new Set(kids) });
    if (heads.length !== chain.length || heads.some((h, k) => h[1] !== chain[k] || this.dupIds.has(h[0].id))) return null;
    const were = new Set<ObjectInfo>();
    for (let i = from; i < to; i++) were.add(list[i]);
    const fresh = new Set<string>();
    for (const [o] of adds) {
      const had = objects.get(o.id);
      if (this.dupIds.has(o.id) || fresh.has(o.id) || (had && !were.has(had)) || prev.layers.some((x) => x.id === o.id)) return null;
      fresh.add(o.id);
      draws ||= plan(o);
    }
    const places = chain.map((g) => {
      const o = objects.get(idOf(g));
      return o ? list.indexOf(o) : -1;
    });
    if (places.some((i) => i < 0 || i >= from)) return null;
    // the run the top group has among the layer's objects
    const start = p.start;
    let run = 0;
    let hi = p.runs.length / 3;
    while (run < hi) {
      const mid = (run + hi) >>> 1;
      if (p.runs[3 * mid] + start < chain[0].index) run = mid + 1;
      else hi = mid;
    }
    const count = p.runs.length / 3;
    if (run >= count || p.runs[3 * run] + start !== chain[0].index || p.runs[3 * run + 1] + start + delta !== lastOf(chain[0])) return null;
    // something that draws in plan came or went beside a mesh
    if (draws) for (let i = p.runs[3 * run + 2], e = run + 1 < count ? p.runs[3 * run + 5] : list.length; i < e; i++) if (list[i].type === MESH) return null;
    // the other layers, moved along when after it
    const layers: Layer[] = [];
    for (let k = 0; k < src.layers.length; k++) {
      const q = prev.layers[k];
      const now = src.layers[k];
      if (k === at) {
        layers.push(p);
        continue;
      }
      const shift = q.start > p.end ? delta : 0;
      if (now.id !== q.id || now.rec.index !== q.start + shift || lastOf(now.rec) !== q.end + shift) return null;
      layers.push(shift ? { ...q, start: q.start + shift, end: q.end + shift } : q);
    }
    const idx: Index = { byLayer: new Map(prev.idx.byLayer), objects, recs, classCounts: prev.idx.classCounts };
    const recheck = new Set<string>();
    for (let i = from; i < to; i++) this.drop(list[i], idx, l.counted, recheck);
    const made: ObjectInfo[] = [];
    const add = this.adder(idx, made, l.counted, recheck);
    for (const a of adds) add(...a);
    const now = list.slice(0, from).concat(made, list.slice(to));
    chain.forEach((g, k) => {
      if (!groups.has(g)) return;
      const one: ObjectInfo[] = [];
      this.drop(list[places[k]], idx, l.counted, recheck);
      this.adder(idx, one, l.counted, recheck)(...heads[k]);
      now[places[k]] = one[0];
    });
    if (this.bail) return null;
    const moved = made.length - (to - from);
    const runs = p.runs.slice();
    runs[3 * run + 1] += delta;
    for (let k = run + 1; k < count; k++) {
      runs[3 * k] += delta;
      runs[3 * k + 1] += delta;
      runs[3 * k + 2] += moved;
    }
    const shown = p.shown === list && !made.some((o) => this.unlisted.has(o)) ? now : this.shownOf(now);
    idx.byLayer.set(l.id, shown);
    layers[at] = { id: p.id, start, end: p.end + delta, list: now, shown, runs };
    return { recs: after, header: src.header, context: src.context, idx, layers };
  }

  /**
   * The index after an edit whose changed records (the span [s, eb) before, [s, ea) after) lie across
   * more than one layer: the layers the span reaches are patched one at a time, each with the part of
   * the change inside it (patchChanged); the layers wholly before or after it keep their lists, moved
   * along as in patch. Null when it must be built whole.
   */
  private patchAcross(prev: Built, src: IndexSource, s: number, eb: number, ea: number, newNames: boolean): Built | null {
    const before = prev.recs;
    const after = src.recs;
    // a layer held inside another is built whole, as in patch
    for (let k = 0; k < prev.layers.length; k++) {
      const p = prev.layers[k];
      for (let j = 0; j < k; j++) {
        const q = prev.layers[j];
        if (p.start <= q.end && q.start <= p.end) return null;
      }
    }
    const now = src.layers.map((l) => ({ start: l.rec.index, end: lastOf(l.rec) }));
    // the records outside the layers that the span reaches unchanged, the very same records: a name, a class, a symbol's
    // definition or any record between the layers is read by objects of every layer, so a change to one is built whole (as
    // patch builds whole a change outside one layer). Definitions the span only passes over are no reason to: naming an
    // object and then adding another spans them all, the name table being before them and the layers after
    if (!gapsKept(prev.layers, now, before, after, s, eb, ea, newNames, src.sheetsUnread === true && this.sheetsUnread)) return null;
    const idx: Index = { byLayer: new Map(), objects: prev.idx.objects, recs: prev.idx.recs, classCounts: prev.idx.classCounts };
    const recheck = new Set<string>();
    const layers: Layer[] = [];
    for (let k = 0; k < src.layers.length; k++) {
      const l = src.layers[k];
      const p = prev.layers[k];
      if (l.id !== p.id) return null;
      const start = l.rec.index;
      const end = lastOf(l.rec);
      let next: Layer | null;
      if (p.end < s || p.start >= eb) {
        // wholly before the change, or wholly after it: its records are the same, moved along by the change
        const shift = p.start >= eb ? ea - eb : 0;
        next = start === p.start + shift && end === p.end + shift ? (shift ? { ...p, start, end } : p) : null;
      } else {
        if (!l.counted) return null;
        next = this.patchChanged(prev, p, l, src, idx, recheck, start, end);
      }
      if (!next || this.bail) return null;
      layers.push(next);
      idx.byLayer.set(l.id, next.shown);
    }
    if (recheck.size && !this.relink(layers, recheck, idx)) return null;
    return { recs: after, header: src.header, context: src.context, idx, layers };
  }

  /**
   * Layer `p` (now at [start, end] in the records) after the change inside it: the part of its records that
   * differ, found by comparing them from both ends, is patched as patchLayer does it. Records of the layer the
   * change left alone are kept as they are, so a layer the change only moved is patched with nothing to do.
   */
  private patchChanged(prev: Built, p: Layer, l: IndexSource["layers"][number], src: IndexSource, idx: Index, recheck: Set<string>, start: number, end: number): Layer | null {
    const before = prev.recs;
    const after = src.recs;
    const oldLen = p.end - p.start + 1;
    const newLen = end - start + 1;
    const n = Math.min(oldLen, newLen);
    let i = 0;
    while (i < n && itemAt(before, p.start + i)! === itemAt(after, start + i)!) i++;
    // the layer's own record changed (renamed, its settings): patchLayer works inside a layer's objects, so build whole
    if (i === 0) return null;
    if (i === oldLen && oldLen === newLen) return start === p.start ? p : { ...p, start, end };
    let j = 0;
    while (j < n - i && itemAt(before, p.end - j)! === itemAt(after, end - j)!) j++;
    // a change to a definition or a worksheet inside the layer is built whole, as in patch
    for (let k = p.start + i; k <= p.end - j; k++) if (itemAt(before, k)!.type === SYMBOL_DEF || itemAt(before, k)!.type === WORKSHEET) return null;
    for (let k = start + i; k <= end - j; k++) {
      for (let r: Rec | null = itemAt(after, k)!; r; r = r.parent) if (r.type === SYMBOL_DEF || r.type === WORKSHEET) return null;
    }
    // the layer now as its records are: its runs are relative to its start, so moving the start moves nothing in them
    const moved: Layer = { ...p, start, end: p.end + (start - p.start) };
    return this.patchLayer(moved, l, src, idx, recheck, start + i, end - j + 1, newLen - oldLen, null);
  }

  /**
   * Layer `p` after an edit to the records [s, ea) (as they now are) inside it, which moved what
   * follows by `delta`: the top-level objects on either side keep their objects. With `known`
   * (IndexSource.changed), only the objects around it are looked at: those wholly before `s` are
   * the old ones (found in the old runs), and so are those from where the records hang as they
   * hung (known.eb), moved along; the objects between are found among the layer's children.
   */
  private patchLayer(
    p: Layer,
    l: IndexSource["layers"][number],
    src: IndexSource,
    idx: Index,
    recheck: Set<string>,
    s: number,
    ea: number,
    delta: number,
    known: Span | null,
  ): Layer | null {
    const start = p.start;
    const runs = p.runs;
    const m = runs.length / 3;
    // the layer's objects now: the first `a` as they were, then `nk` of `kids` from `ko`, then the old ones from `tail`
    // on, moved along
    let a = 0;
    let tail = m;
    let kids: readonly Rec[] | null = null;
    let ko = 0;
    if (known && src.kidsIn) {
      // the objects wholly before s
      let hi = m;
      while (a < hi) {
        const mid = (a + hi) >>> 1;
        if (runs[3 * mid + 1] + start < s) a = mid + 1;
        else hi = mid;
      }
      // and from where the records hang as they hung
      tail = a;
      hi = m;
      while (tail < hi) {
        const mid = (tail + hi) >>> 1;
        if (runs[3 * mid] + start < known.eb) tail = mid + 1;
        else hi = mid;
      }
      // the last before s ends where it ended (a record put in after it could hang in it), and those after are past the change
      const last = a > 0 ? itemAt(src.recs, runs[3 * (a - 1)] + start)! : null;
      if ((!last || lastOf(last) === runs[3 * (a - 1) + 1] + start) && (tail === m || runs[3 * tail] + start + delta >= ea)) {
        kids = src.kidsIn(l.rec, last ? runs[3 * (a - 1) + 1] + start + 1 : start + 1, tail < m ? runs[3 * tail] + start + delta : Infinity, s);
      }
    }
    if (!kids) {
      const all = src.kids(l.rec);
      // the objects before the change, as they were
      a = 0;
      for (; a < all.length && a < m; a++) {
        const c = all[a];
        const e = lastOf(c);
        if (e >= s || runs[3 * a] !== c.index - start || runs[3 * a + 1] !== e - start) break;
      }
      tail = m;
      kids = all;
      ko = a;
    }
    const nk = kids.length - ko;
    const count = a + nk + (m - tail);
    // where object k (from a on) starts and ends now
    const startOf = (k: number): number => (k < a + nk ? kids[ko + k - a].index : runs[3 * (tail + k - a - nk)] + start + delta);
    const endOf = (k: number): number => (k < a + nk ? lastOf(kids[ko + k - a]) : runs[3 * (tail + k - a - nk) + 1] + start + delta);
    // and after it, moved along (those from `tail` on are)
    let b = m - tail;
    for (; b < count - a && b < m - a; b++) {
      const c = kids[ko + count - 1 - b - a];
      const r = 3 * (m - 1 - b);
      if (c.index < ea || runs[r] + delta !== c.index - start || runs[r + 1] + delta !== lastOf(c) - start) break;
    }
    // every changed record is, and was, in the objects between: not the layer's own (its aux data)
    const eb = ea - delta;
    if (ea > s && (a >= count - b || s < startOf(a) || ea - 1 > endOf(count - b - 1))) return null;
    if (eb > s && (a >= m - b || s < runs[3 * a] + start || eb - 1 > runs[3 * (m - b - 1) + 1] + start)) return null;
    const from = a < m ? runs[3 * a + 2] : p.list.length;
    const to = b > 0 ? runs[3 * (m - b) + 2] : p.list.length;
    for (let i = from; i < to; i++) this.drop(p.list[i], idx, l.counted, recheck);
    const mid: ObjectInfo[] = [];
    const visit = src.visitor(l.rec, l.id, this.adder(idx, mid, l.counted, recheck));
    const out = new Int32Array(count * 3);
    out.set(runs.subarray(0, 3 * a));
    for (let k = a; k < count - b; k++) {
      const c = kids[ko + k - a];
      out[3 * k] = c.index - start;
      out[3 * k + 1] = lastOf(c) - start;
      out[3 * k + 2] = from + mid.length;
      visit(c);
    }
    const moved = from + mid.length - to;
    if (delta === 0 && moved === 0) out.set(runs.subarray(3 * (m - b)), 3 * (count - b));
    else {
      for (let t = 0; t < b; t++) {
        const r = 3 * (m - b + t);
        const w = 3 * (count - b + t);
        out[w] = runs[r] + delta;
        out[w + 1] = runs[r + 1] + delta;
        out[w + 2] = runs[r + 2] + moved;
      }
    }
    const list = from === 0 && to === p.list.length ? mid : p.list.slice(0, from).concat(mid, p.list.slice(to));
    // a layer with no unlisted objects has none now unless one is among those just indexed
    const shown = p.shown === p.list && !mid.some((o) => this.unlisted.has(o)) ? list : this.shownOf(list);
    return { id: p.id, start, end: p.end + delta, list, shown, runs: out };
  }

  /** `list` less its unlisted objects; `list` itself when it has none, as nearly every layer has. */
  private shownOf(list: ObjectInfo[]): ObjectInfo[] {
    return list.some((o) => this.unlisted.has(o)) ? list.filter((o) => !this.unlisted.has(o)) : list;
  }

  /** Takes an object the edit replaced out of the lookups. */
  private drop(info: ObjectInfo, idx: Index, counted: boolean, recheck: Set<string>): void {
    const id = info.id;
    const own = !derived(id);
    if (own && counted) {
      const less = (cls: number, by: number): void => {
        const n = (idx.classCounts.get(cls) ?? 0) - by;
        if (n > 0) idx.classCounts.set(cls, n);
        else idx.classCounts.delete(cls);
      };
      less(info.classIndex, 1);
      const pairs = this.partClasses.get(info);
      if (pairs) for (let i = 0; i < pairs.length; i += 2) less(pairs[i], pairs[i + 1]);
    }
    if (this.dupIds.has(id) || idx.objects.get(id) !== info) {
      recheck.add(id);
      return;
    }
    idx.objects.delete(id);
    if (own) idx.recs.delete(id);
  }

  /** Points each id in `ids` at the last object that has it, as building the index whole does. */
  private relink(layers: readonly Layer[], ids: ReadonlySet<string>, idx: Index): boolean {
    const last = new Map<string, ObjectInfo>();
    for (const l of layers) for (const o of l.list) if (ids.has(o.id)) last.set(o.id, o);
    for (const id of ids) {
      const o = last.get(id);
      if (!o) {
        idx.objects.delete(id);
        if (!derived(id)) idx.recs.delete(id);
        continue;
      }
      idx.objects.set(id, o);
      if (derived(id)) continue;
      const r = this.dupRecs.get(o);
      if (!r) return false;
      idx.recs.set(id, r);
    }
    return true;
  }
}

/**
 * Whether each run of records outside the layers that the change's span reaches ([s, eb) before, [s, ea) after) is the
 * same records, in the same number, before and after. `was` and `now` are the layers' extents, paired by position.
 */
/** The name indexes whose text differs between two name tables. */
export function renamedBetween(was: ReadonlyMap<number, string>, now: ReadonlyMap<number, string>): Set<number> {
  const out = new Set<number>();
  if (was === now) return out;
  for (const [k, v] of now) if (was.get(k) !== v) out.add(k);
  for (const k of was.keys()) if (!now.has(k)) out.add(k);
  return out;
}

function renamedFixed(renamed: ReadonlySet<number>, fixed: ReadonlySet<number>): boolean {
  for (const k of renamed) if (fixed.has(k)) return true;
  return false;
}

function gapsKept(
  was: readonly { readonly start: number; readonly end: number }[],
  now: readonly { readonly start: number; readonly end: number }[],
  before: ListOf<Rec>,
  after: ListOf<Rec>,
  s: number,
  eb: number,
  ea: number,
  newNames: boolean,
  sheetsUnread: boolean,
): boolean {
  const inSheet = (r: Rec): boolean => {
    for (let p: Rec | null = r; p; p = p.parent) if (p.type === WORKSHEET) return true;
    return false;
  };
  if (was.length !== now.length) return false;
  const order = was.map((_, k) => k).sort((a, b) => was[a].start - was[b].start);
  // the gaps: before the first layer, between each two, after the last
  for (let g = 0; g <= order.length; g++) {
    const b0 = g === 0 ? 0 : was[order[g - 1]].end + 1;
    const b1 = g === order.length ? before.length : was[order[g]].start;
    const a0 = g === 0 ? 0 : now[order[g - 1]].end + 1;
    const a1 = g === order.length ? after.length : now[order[g]].start;
    if (b1 < b0 || a1 < a0) return false;
    const reached = (b0 < eb && s < b1) || (a0 < ea && s < a1);
    if (!reached) continue;
    if (b1 - b0 !== a1 - a0 && !sheetsUnread) return false;
    let i = b0;
    let j = a0;
    while (i < b1 || j < a1) {
      const b = i < b1 ? itemAt(before, i)! : null;
      const a = j < a1 ? itemAt(after, j)! : null;
      // the name table may differ where names were created (onlyNewNames): no object read one before
      if (b && (b === a || (newNames && b.type === NAME_TABLE && a?.type === NAME_TABLE))) {
        i++;
        j++;
      } else if (sheetsUnread && a && inSheet(a)) j++;
      else if (sheetsUnread && b && inSheet(b)) i++;
      else return false;
    }
  }
  return true;
}
