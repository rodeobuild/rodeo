// Splits a big STEP file into smaller STEP files, each holding some of its solids and shells, so
// OpenCascade can read them one at a time (packages/step/src/read.ts). OpenCascade's WebAssembly memory is capped at
// 2 GB and, past roughly 25 MB of STEP text, runs out while meshing and gives every mesh empty, so a
// large file is cut where the solids can be read apart. Each batch is the file's header, the skeleton
// (every entity no solid or shell reaches: products, contexts, units, assembly placements, styles) and the
// closures of the batch's solids (everything each one refers to), with entity ids kept as they are. A
// skeleton entity that refers to a solid in another batch loses that reference where it sits in a list,
// and is left out where it sits outside one (a STYLED_ITEM's item), and so on for what refers to it.
//
// The file is worked on as bytes, never as one string: a browser or Node can't hold a string of more than
// about 512 MB, and a building's STEP file can be gigabytes. STEP's syntax is ASCII, and bytes of a UTF-8
// character are all 128 or more, so they never read as a quote, bracket or digit. The tables are typed
// arrays (offsets past 2 GB are kept exactly in Float64Arrays), and ids are looked up in an array, not a
// Map, which holds at most 16.7 million entries.

import { decodeLatin1Routed } from "./decodeLatin1Route.ts";

/** The entities that are solids or shells: each one's closure is kept in one batch whole. */
const ITEMS = new Set([
  "MANIFOLD_SOLID_BREP",
  "BREP_WITH_VOIDS",
  "FACETED_BREP",
  "SHELL_BASED_SURFACE_MODEL",
  "TRIANGULATED_FACE_SET",
  "TESSELLATED_SOLID",
  "TESSELLATED_SHELL",
  "GEOMETRIC_SET",
]);
const LONGEST_ITEM = Math.max(...[...ITEMS].map((w) => w.length));

/** A reference from an entity to another, with where it is and whether it sits in a list `( ... )` of its own. */
interface Ref {
  readonly id: number;
  readonly at: number;
  readonly end: number;
  readonly inList: boolean;
}

/** A STEP file's DATA section, its entities in file order, and what refers to what. */
interface Data {
  readonly bytes: Uint8Array;
  /** where the DATA section's entities start: the header is the bytes up to here */
  readonly dataStart: number;
  readonly n: number;
  readonly ids: Float64Array;
  readonly start: Float64Array;
  readonly end: Float64Array;
  readonly isItem: Uint8Array;
  /** entity k's references to entities in the file, as indices, are adj[adjStart[k] .. adjStart[k + 1]) */
  readonly adjStart: Float64Array;
  readonly adj: Int32Array;
  /** the index of the entity with this id, or -1 */
  readonly indexOf: (id: number) => number;
}

const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const isWord = (c: number): boolean => isDigit(c) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isSpace = (c: number): boolean => c <= 32;

/** A growing array of numbers held in a typed array. */
class Grow<T extends Float64Array | Int32Array> {
  length = 0;
  constructor(
    public a: T,
    private readonly make: (n: number) => T,
  ) {}
  push(v: number): void {
    if (this.length === this.a.length) {
      const b = this.make(Math.max(1024, this.a.length * 2));
      b.set(this.a);
      this.a = b;
    }
    this.a[this.length++] = v;
  }
  done(): T {
    return this.a.subarray(0, this.length) as T;
  }
}
const floats = (): Grow<Float64Array> => new Grow(new Float64Array(1024), (n) => new Float64Array(n));
const ints = (): Grow<Int32Array> => new Grow(new Int32Array(1024), (n) => new Int32Array(n));

/** Whether the bytes at `i` spell `word` (ASCII). */
function spells(bytes: Uint8Array, i: number, word: string): boolean {
  if (i + word.length > bytes.length) return false;
  for (let j = 0; j < word.length; j++) if (bytes[i + j] !== word.charCodeAt(j)) return false;
  return true;
}

/** Where `word` next starts at or after `from` as a word of its own on its left, or -1. */
function findWord(bytes: Uint8Array, word: string, from: number): number {
  const first = word.charCodeAt(0);
  for (let i = bytes.indexOf(first, from); i >= 0; i = bytes.indexOf(first, i + 1)) {
    if ((i === 0 || !isWord(bytes[i - 1])) && spells(bytes, i, word)) return i;
  }
  return -1;
}

const skipSpace = (bytes: Uint8Array, i: number, end = bytes.length): number => {
  while (i < end && isSpace(bytes[i])) i++;
  return i;
};

/** Where the string that opens at `i` ends (past its closing quote); a '' inside it is an escaped quote. */
function skipString(bytes: Uint8Array, i: number, end = bytes.length): number {
  let j = i + 1;
  while (j < end) {
    if (bytes[j] === 39) {
      if (bytes[j + 1] === 39) {
        j += 2;
        continue;
      }
      return j + 1;
    }
    j++;
  }
  return end;
}

/** Where a comment that opens at `i` ends (past its `*\/`), or `end`. */
function skipComment(bytes: Uint8Array, i: number, end = bytes.length): number {
  for (let j = i + 2; j + 1 < end; j++) if (bytes[j] === 42 && bytes[j + 1] === 47) return j + 2;
  return end;
}

/** Where the DATA section's entities start: past `ENDSEC;` (the header's end) and the next `DATA [(...)];`. */
function dataStartOf(bytes: Uint8Array): number {
  let header = -1;
  for (let i = findWord(bytes, "ENDSEC", 0); i >= 0; i = findWord(bytes, "ENDSEC", i + 1)) {
    if (bytes[skipSpace(bytes, i + 6)] === 59) {
      header = i;
      break;
    }
  }
  if (header < 0) return -1;
  for (let i = findWord(bytes, "DATA", header); i >= 0; i = findWord(bytes, "DATA", i + 1)) {
    let j = skipSpace(bytes, i + 4);
    if (bytes[j] === 40) {
      const close = bytes.indexOf(41, j);
      if (close < 0) continue;
      j = skipSpace(bytes, close + 1);
    }
    if (bytes[j] === 59) return j + 1;
  }
  return -1;
}

/** The DATA section's entities. A statement that isn't an entity (ENDSEC; and the like) is passed over. */
function parse(bytes: Uint8Array): Data | null {
  const dataStart = dataStartOf(bytes);
  if (dataStart < 0) return null;

  const ids = floats();
  const start = floats();
  const end = floats();
  const items = ints();
  const refStart = floats();
  const refIds = floats();
  let stmt = -1;
  let self = -1;
  let item = false;
  let stmtRefs = 0;
  const n = bytes.length;
  for (let i = dataStart; i < n; ) {
    const c = bytes[i];
    if (c === 39) {
      if (stmt < 0) stmt = i;
      i = skipString(bytes, i);
      continue;
    }
    if (c === 47 && bytes[i + 1] === 42) {
      i = skipComment(bytes, i);
      continue;
    }
    if (c === 59) {
      if (stmt >= 0 && bytes[stmt] === 35 && self >= 0) {
        ids.push(self);
        start.push(stmt);
        end.push(i + 1);
        items.push(item ? 1 : 0);
        refStart.push(stmtRefs);
        stmtRefs = refIds.length;
      } else {
        refIds.length = stmtRefs; // a statement that isn't an entity keeps none of its references
      }
      stmt = -1;
      self = -1;
      item = false;
      i++;
      continue;
    }
    if (c === 35) {
      let j = i + 1;
      let id = 0;
      while (j < n && isDigit(bytes[j])) id = id * 10 + (bytes[j++] - 48);
      if (stmt < 0) stmt = i;
      if (i === stmt) self = j > i + 1 ? id : -1;
      else if (j > i + 1) refIds.push(id);
      i = j;
      continue;
    }
    if (c > 32) {
      if (stmt < 0) stmt = i;
      if (c >= 65 && c <= 90 && (i === 0 || !isWord(bytes[i - 1]))) {
        let j = i;
        while (j < n && isWord(bytes[j])) j++;
        if (j - i <= LONGEST_ITEM && bytes[skipSpace(bytes, j)] === 40) {
          let word = "";
          for (let x = i; x < j; x++) word += String.fromCharCode(bytes[x]);
          if (ITEMS.has(word)) item = true;
        }
        i = j;
        continue;
      }
    }
    i++;
  }
  refStart.push(stmtRefs);

  const count = ids.length;
  const idArr = ids.done();
  // ids to indices: an array as long as the largest id where the ids are dense enough, else a sorted search
  let maxId = 0;
  for (let k = 0; k < count; k++) if (idArr[k] > maxId) maxId = idArr[k];
  let indexOf: (id: number) => number;
  if (maxId <= 4 * count + 1_000_000) {
    const table = new Int32Array(maxId + 1).fill(-1);
    for (let k = 0; k < count; k++) table[idArr[k]] = k;
    indexOf = (id) => (id >= 0 && id <= maxId ? table[id] : -1);
  } else {
    const order = new Int32Array(count);
    for (let k = 0; k < count; k++) order[k] = k;
    order.sort((a, b) => idArr[a] - idArr[b] || b - a); // a repeated id finds its last entity, as a table does
    indexOf = (id) => {
      let lo = 0;
      let hi = count - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const v = idArr[order[mid]];
        if (v === id) return order[mid];
        if (v < id) lo = mid + 1;
        else hi = mid - 1;
      }
      return -1;
    };
  }

  const rs = refStart.done();
  const ri = refIds.done();
  const adjStart = new Float64Array(count + 1);
  const adj = ints();
  for (let k = 0; k < count; k++) {
    adjStart[k] = adj.length;
    for (let r = rs[k]; r < rs[k + 1]; r++) {
      const j = indexOf(ri[r]);
      if (j >= 0) adj.push(j);
    }
  }
  adjStart[count] = adj.length;
  return { bytes, dataStart, n: count, ids: idArr, start: start.done(), end: end.done(), isItem: new Uint8Array(items.done()), adjStart, adj: adj.done(), indexOf };
}

/** The references an entity makes, each marked as in a list (a bare `( ... )`) or not (an entity's own arguments). */
function refsOf(data: Data, k: number): Ref[] {
  const { bytes } = data;
  const out: Ref[] = [];
  const stack: boolean[] = [];
  let prev = 0;
  const end = data.end[k];
  for (let i = data.start[k]; i < end; ) {
    const c = bytes[i];
    if (c === 39) {
      i = skipString(bytes, i, end);
      prev = 39;
      continue;
    }
    if (c === 47 && bytes[i + 1] === 42) {
      i = skipComment(bytes, i, end);
      continue;
    }
    if (c === 40) {
      // a list opens after a comma, an equals sign or another bracket; an entity's arguments after its name
      stack.push(!isWord(prev));
      prev = c;
      i++;
      continue;
    }
    if (c === 41) {
      stack.pop();
      prev = c;
      i++;
      continue;
    }
    if (c === 35) {
      let j = i + 1;
      let id = 0;
      while (j < end && isDigit(bytes[j])) id = id * 10 + (bytes[j++] - 48);
      if (j > i + 1 && i !== data.start[k]) out.push({ id, at: i, end: j, inList: stack[stack.length - 1] === true });
      prev = 48;
      i = j;
      continue;
    }
    if (c > 32) prev = c;
    i++;
  }
  return out;
}

/** The entity's bytes with its references to `gone` removed from its lists (a removed reference takes its comma with it). */
function withoutRefs(data: Data, k: number, refs: readonly Ref[], gone: (id: number) => boolean): Uint8Array {
  const s = data.start[k];
  const e = data.end[k];
  const { bytes } = data;
  const cut = new Uint8Array(e - s);
  const ws = (i: number, step: 1 | -1): number => {
    let j = i;
    while (j >= s && j < e && isSpace(bytes[j])) j += step;
    return j;
  };
  for (const r of refs) {
    if (!r.inList || !gone(r.id)) continue;
    let a = r.at - s;
    let b = r.end - s;
    const after = ws(r.end, 1);
    if (bytes[after] === 44) {
      b = after + 1 - s;
    } else {
      const before = ws(r.at - 1, -1);
      if (bytes[before] === 44) a = before - s;
    }
    cut.fill(1, a, b);
  }
  const out = new Uint8Array(e - s);
  let o = 0;
  for (let x = 0; x < cut.length; x++) if (!cut[x]) out[o++] = bytes[s + x];
  return out.subarray(0, o);
}

/** Whether removing the entity's references to `gone` (withoutRefs) leaves one of its lists empty: a `()` that was not there. */
function emptiesList(data: Data, k: number, gone: (id: number) => boolean): boolean {
  const refs = refsOf(data, k);
  if (!refs.some((r) => r.inList && gone(r.id))) return false;
  const empties = (b: Uint8Array): number => (decodeLatin1Routed(b).match(/\(\s*\)/g) ?? []).length;
  return empties(withoutRefs(data, k, refs, gone)) > empties(data.bytes.subarray(data.start[k], data.end[k]));
}

/** Pieces of bytes joined into one array. */
function concat(pieces: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of pieces) total += p.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of pieces) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const NEWLINE = new Uint8Array([10]);
const TAIL = new TextEncoder().encode("\nENDSEC;\nEND-ISO-10303-21;\n");

/**
 * The file cut into STEP files of about `target` bytes each (a batch with one solid bigger than that is
 * kept whole), or null when the file is within `target`, or has no solid or shell to split by. Each file
 * reads as the whole does, holding the solids and shells of its batch.
 */
export function splitStepBytes(bytes: Uint8Array, target: number): Uint8Array[] | null {
  return splitStepWithShapes(bytes, target)?.batches ?? null;
}

/**
 * splitStepBytes, with the whole file's product groupings (productShapesOf) from the same parse, so a big file that is
 * batched is parsed once for both.
 */
export function splitStepWithShapes(bytes: Uint8Array, target: number): { readonly batches: Uint8Array[]; readonly shapes: ProductShapes } | null {
  if (bytes.length <= target) return null;
  const data = parse(bytes);
  if (!data || !data.isItem.some((x) => x === 1)) return null;
  return { batches: splitData(bytes, data, target), shapes: shapesOfData(data) };
}

/** The batches of a parsed file (splitStepBytes). */
function splitData(bytes: Uint8Array, data: Data, target: number): Uint8Array[] {
  const { n, adj, adjStart } = data;
  const size = (k: number): number => data.end[k] - data.start[k] + 1;

  // the entities `root` reaches that are not yet in `mark`; each is marked and listed. A solid or shell that an
  // earlier batch holds (`held`) is not taken again, so a set of solids doesn't put one solid in two batches.
  const reach = (root: number, mark: Uint8Array, held: Uint8Array, added: number[] | null): number => {
    let total = 0;
    const stack = [root];
    while (stack.length > 0) {
      const k = stack.pop() as number;
      if (mark[k] || (k !== root && held[k])) continue;
      mark[k] = 1;
      added?.push(k);
      total += size(k);
      for (let r = adjStart[k]; r < adjStart[k + 1]; r++) if (!mark[adj[r]]) stack.push(adj[r]);
    }
    return total;
  };

  const items: number[] = [];
  for (let k = 0; k < n; k++) if (data.isItem[k]) items.push(k);
  const underItems = new Uint8Array(n);
  const none = new Uint8Array(n);
  for (const item of items) reach(item, underItems, none, null);
  const skeleton: number[] = [];
  let skeletonSize = 0;
  for (let k = 0; k < n; k++) {
    if (underItems[k]) continue;
    skeleton.push(k);
    skeletonSize += size(k);
  }

  // greedy: each solid or shell joins the batch as long as the batch stays within the target
  const budget = target - skeletonSize;
  const batches: number[][] = [];
  const placed = new Uint8Array(n);
  let cur: number[] = [];
  let mark = new Uint8Array(n);
  let curSize = 0;
  for (const item of items) {
    if (placed[item]) continue;
    let added: number[] = [];
    let add = reach(item, mark, placed, added);
    if (curSize + add > budget && cur.length > 0) {
      batches.push(cur);
      cur = [];
      curSize = 0;
      mark = new Uint8Array(n);
      added = [];
      add = reach(item, mark, placed, added);
    }
    for (const k of added) cur.push(k);
    curSize += add;
    for (const k of added) if (data.isItem[k]) placed[k] = 1;
  }
  if (cur.length > 0) batches.push(cur);

  const header = bytes.subarray(0, data.dataStart);
  const keep = new Uint8Array(n);
  // whether an entity refers to one the batch leaves out: read from the table, so the entity's text is read
  // (refsOf) only for those that do, which are few
  const missesSome = (k: number): boolean => {
    for (let r = adjStart[k]; r < adjStart[k + 1]; r++) if (!keep[adj[r]]) return true;
    return false;
  };
  return batches.map((closure) => {
    keep.fill(0);
    for (const k of skeleton) keep[k] = 1;
    for (const k of closure) keep[k] = 1;
    const gone = (id: number): boolean => {
      const k = data.indexOf(id);
      return k >= 0 && !keep[k];
    };
    // what refers to a missing entity outside a list goes too, and what refers to that, until none does; so does
    // an entity whose list the batch empties (INVISIBILITY(()) reads as an error in OpenCascade, and says nothing)
    let candidates = skeleton;
    for (let changed = true; changed; ) {
      changed = false;
      for (const k of candidates) {
        if (!keep[k] || !missesSome(k)) continue;
        if (refsOf(data, k).some((r) => !r.inList && gone(r.id)) || emptiesList(data, k, gone)) {
          keep[k] = 0;
          changed = true;
        }
      }
      if (!changed) break;
      candidates = [];
      for (let k = 0; k < n; k++) if (keep[k] && missesSome(k)) candidates.push(k);
    }
    const pieces: Uint8Array[] = [header];
    for (let k = 0; k < n; k++) {
      if (!keep[k]) continue;
      pieces.push(NEWLINE);
      const refs = missesSome(k) ? refsOf(data, k) : null;
      pieces.push(refs?.some((r) => r.inList && gone(r.id)) ? withoutRefs(data, k, refs, gone) : bytes.subarray(data.start[k], data.end[k]));
    }
    pieces.push(TAIL);
    return concat(pieces);
  });
}

/** The type word of entity k (its name after its `#n =`), "" for a complex entity whose statement opens with a bracket. */
function typeOfEntity(data: Data, k: number): string {
  const { bytes } = data;
  let i = data.start[k] as number;
  const end = data.end[k] as number;
  while (i < end && bytes[i] !== 61) i++;
  i = skipSpace(bytes, i + 1, end);
  let word = "";
  while (i < end && isWord(bytes[i])) word += String.fromCharCode(bytes[i++]);
  return word;
}

/**
 * The file with each GEOMETRIC_ITEM_SPECIFIC_USAGE that names an ADVANCED_FACE as its definition left out. OpenCascade
 * refuses a file holding such a usage beside a GD&T item and a datum reference frame, and gives no mesh for it (NIST's
 * nist_stc_07_asme1_ap242-e3.stp: the usage's face is the solid's, in the solid's own representation). Rodeo reads no
 * usage at all (its PMI comes from the other entities), so only the text handed to OpenCascade loses them. A usage that
 * something else refers to is kept, as it is then part of a chain. Only a file that also holds a DATUM_SYSTEM is parsed for them (the refusal needs a datum
 * reference frame), so a big file without one is not parsed twice. Returns the bytes as they are when there is none to leave out.
 */
export function withoutFaceUsages(bytes: Uint8Array): Uint8Array {
  if (findWord(bytes, "GEOMETRIC_ITEM_SPECIFIC_USAGE", 0) < 0 || findWord(bytes, "DATUM_SYSTEM", 0) < 0) return bytes;
  const data = parse(bytes);
  if (!data) return bytes;
  const { n, adj } = data;
  const referred = new Uint8Array(n);
  for (let r = 0; r < adj.length; r++) referred[adj[r] as number] = 1;
  const cuts: number[] = [];
  for (let k = 0; k < n; k++) {
    if (referred[k] || typeOfEntity(data, k) !== "GEOMETRIC_ITEM_SPECIFIC_USAGE") continue;
    // item, representation and definition: the definition is the fifth argument, the last reference
    const refs = refsOf(data, k);
    const def = refs[refs.length - 1];
    if (refs.length !== 3 || !def || def.inList) continue;
    const j = data.indexOf(def.id);
    if (j < 0 || typeOfEntity(data, j) !== "ADVANCED_FACE") continue;
    cuts.push(k);
  }
  if (cuts.length === 0) return bytes;
  const pieces: Uint8Array[] = [];
  let at = 0;
  for (const k of cuts) {
    const s = data.start[k] as number;
    let e = data.end[k] as number;
    if (bytes[e] === 10) e++;
    pieces.push(bytes.subarray(at, s));
    at = e;
  }
  pieces.push(bytes.subarray(at));
  return concat(pieces);
}

/** The B-rep solids and shells a representation holds as items (the ones OpenCascade gives a part of their own). */
const BREP_ITEMS = new Set(["MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "FACETED_BREP", "SHELL_BASED_SURFACE_MODEL"]);
/** The items of a representation that are placements and points, not shapes. */
const NOT_SHAPES = /^(AXIS2_PLACEMENT|CARTESIAN_POINT$|DIRECTION$)/;

/**
 * How OpenCascade groups a STEP file's solids and shells, as a whole read gives them (step.ts names a batch's parts so).
 * `groups` holds each product definition whose shape is two or more representations that each hold a B-rep solid or shell:
 * OpenCascade gives such a product a group, with a part for each representation's shape. `compound` holds each B-rep item
 * whose representation holds two or more of them: that shape is a compound, so its part is named COMPOUND. A product with one
 * such representation is a single shape, a part named after the product, and needs no grouping.
 */
export interface ProductShapes {
  readonly groups: ReadonlySet<number>;
  readonly compound: ReadonlySet<number>;
}

/**
 * The product groupings of a whole STEP file (ProductShapes), from the file's bytes rather than its batches: a batch holds only
 * some of a product's representations, so the batches cannot tell a whole read's grouping from their own.
 */
export function productShapesOf(bytes: Uint8Array): ProductShapes {
  const data = parse(bytes);
  return data ? shapesOfData(data) : { groups: new Set(), compound: new Set() };
}

/** productShapesOf on a parsed file: one pass over its entities for their types, then the few that matter. */
function shapesOfData(data: Data): ProductShapes {
  const groups = new Set<number>();
  const compound = new Set<number>();
  // each PRODUCT_DEFINITION_SHAPE's definition, by its own entity number; the shape definition representations (the shape,
  // then the representation); representations related by a SHAPE_REPRESENTATION_RELATIONSHIP, which hold the solids of one
  // another (stepAssembly.ts walks the same way); and the shape representations
  const definitionOfShape = new Map<number, number>();
  const shapeReps: [number, number][] = [];
  const linked = new Map<number, number[]>();
  const reps: number[] = [];
  for (let k = 0; k < data.n; k++) {
    const type = typeOfEntity(data, k);
    if (type === "PRODUCT_DEFINITION_SHAPE") {
      const first = refsOf(data, k)[0];
      if (first) definitionOfShape.set(data.ids[k] as number, first.id);
    } else if (type === "SHAPE_DEFINITION_REPRESENTATION") {
      const [shape, rep] = refsOf(data, k);
      if (shape && rep) shapeReps.push([shape.id, rep.id]);
    } else if (type === "SHAPE_REPRESENTATION_RELATIONSHIP") {
      const [a, b] = refsOf(data, k);
      if (!a || !b) continue;
      linked.set(a.id, [...(linked.get(a.id) ?? []), b.id]);
      linked.set(b.id, [...(linked.get(b.id) ?? []), a.id]);
    } else if (type.endsWith("SHAPE_REPRESENTATION")) reps.push(k);
  }
  // the representations of each definition
  const repsOf = new Map<number, Set<number>>();
  for (const [shape, rep] of shapeReps) {
    const definition = definitionOfShape.get(shape);
    if (definition === undefined) continue;
    const set = repsOf.get(definition) ?? new Set<number>();
    set.add(rep);
    repsOf.set(definition, set);
  }
  // each representation's B-rep items, and whether it holds any shape at all
  const shapeIn = new Set<number>();
  for (const k of reps) {
    const items: number[] = [];
    let shape = false;
    for (const r of refsOf(data, k)) {
      if (!r.inList) continue;
      const at = data.indexOf(r.id);
      if (at < 0) continue;
      const type = typeOfEntity(data, at);
      if (BREP_ITEMS.has(type)) items.push(r.id);
      if (!NOT_SHAPES.test(type)) shape = true;
    }
    if (shape) shapeIn.add(data.ids[k] as number);
    if (items.length >= 2) for (const id of items) compound.add(id);
  }
  for (const [definition, own] of repsOf) {
    const all = new Set<number>(own);
    for (const rep of own) for (const other of linked.get(rep) ?? []) all.add(other);
    let withShape = 0;
    for (const rep of all) if (shapeIn.has(rep)) withShape++;
    if (withShape >= 2) groups.add(definition);
  }
  return { groups, compound };
}

/** splitStepBytes for a file held as text (ASCII, as STEP is), giving each batch as text. */
export function splitStep(text: string, target: number): string[] | null {
  const batches = splitStepBytes(new TextEncoder().encode(text), target);
  return batches ? batches.map((b) => new TextDecoder().decode(b)) : null;
}
