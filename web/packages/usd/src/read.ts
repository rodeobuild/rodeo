// USD import, the reading side (no DOM): a USD layer, text (.usda) or binary (.usdc, read by
// usdc.ts; a .usd may hold either), or a .usdz package of one, as parts for
// app/meshImport.ts. The layer is read whole (prims, their properties and metadata, variant sets
// and time samples; a dictionary is passed over), then its defined prims are walked from the root
// through their transforms (the xformOps in xformOpOrder, matrices included), with each prim's
// selected variant applied, and the prims they reference (in this layer or in the package). Each Mesh is a part of its
// polygons, each GeomSubset bound to a material a part of its own; Cube, Sphere, Cylinder and Cone
// prims are made into polygons. A part's colour is its bound material's UsdPreviewSurface diffuse
// colour (bindings inherit down the tree), else its displayColor; its opacity is the surface's
// constant opacity input. A mesh's primvars:st and a UsdUVTexture's image (a PNG or JPEG in the
// .usdz beside it) come in as the part's texture, with its coordinates per face. Meshes are grouped
// by the prim under the default prim that holds them (a layer, as write.ts writes them). The
// file's metersPerUnit (0.01 when it says nothing, as USD has it) and upAxis (y when it says
// nothing) come back for the importer to apply. Other files' layers are left out, and counted. Lights (UsdLux) come in as lights: a DistantLight as a directional light,
// a SphereLight as a point light, and any sphere, disk, rect or cylinder light that has a ShapingAPI
// cone as a spot at its centre. A DomeLight, and an area light with no cone, are counted as left out.
// BasisCurves and NurbsCurves come in as lines and Points as points, in the tree (usdCurves.ts evaluates
// the curves); a PointInstancer's prototypes are symbols and its instances placed through the tree, as
// the FBX and Rhino readers do. A layer's own values (time codes, customLayerData) come back as the
// "USD layer" set on the file. Variants are indexed by path, nested selections are applied, and the
// UsdPreviewSurface inputs beyond the colour come in as a "USD material" set on each part.

import { SMOOTH_MAX_FACES, sharpRuns, smoothLevels, subdivideMesh } from "@rodeo.build/geom/subdivide";
import { placementOf, type MeshLight, type MeshLine, type MeshPart, type MeshTexture, type MeshTreeInstance, flatPart } from "@rodeo.build/format";
import { treeTop, type MeshFile, type MeshTree, type MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { Property, PropertySets } from "@rodeo.build/vwx/building";
import { basisLine, nurbsLines, triplesOf } from "./usdCurves.ts";
import { readCrate } from "./usdc.ts";
import { unzip } from "@rodeo.build/codecs";
import { tessellateNurbsSurface } from "@rodeo.build/geom/nurbsSurface";

export interface UsdFile extends MeshFile {
  /** metres per unit of the file's coordinates */
  readonly metersPerUnit: number;
  readonly upAxis: "Y" | "Z";
  /**
   * the layer's own values (its time codes, comment, documentation and customLayerData) as one Object Info set,
   * "USD layer": the model group has no place for a set in MeshFile, so the importer does not show it yet
   */
  readonly layerSets?: PropertySets;
  /** the pictures and layers it names that it was not given (parseUsd's `files`), by the names it gives them */
  readonly missingFiles?: readonly string[];
}

// ---- tokens -----------------------------------------------------------------------------------

type Tok = { readonly k: "id" | "num" | "str" | "asset" | "path" | "p"; readonly v: string };

function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i++;
    } else if (c === "#") {
      while (i < n && text[i] !== "\n") i++;
    } else if (c === '"' || c === "'") {
      const triple = text.startsWith(c.repeat(3), i);
      const q = triple ? c.repeat(3) : c;
      let j = i + q.length;
      let s = "";
      while (j < n && !text.startsWith(q, j)) {
        if (text[j] === "\\" && j + 1 < n) {
          const e = text[j + 1];
          s += e === "n" ? "\n" : e === "t" ? "\t" : e;
          j += 2;
        } else s += text[j++];
      }
      out.push({ k: "str", v: s });
      i = j + q.length;
    } else if (c === "@") {
      const q = text.startsWith("@@@", i) ? "@@@" : "@";
      const j = text.indexOf(q, i + q.length);
      out.push({ k: "asset", v: text.slice(i + q.length, j < 0 ? n : j) });
      i = j < 0 ? n : j + q.length;
    } else if (c === "<") {
      const j = text.indexOf(">", i);
      out.push({ k: "path", v: text.slice(i + 1, j < 0 ? n : j) });
      i = j < 0 ? n : j + 1;
    } else if (/[0-9.+-]/.test(c) && /[0-9.]/.test(text[i + 1] ?? "") || /[0-9]/.test(c) || ((c === "-" || c === "+") && /[iIn]/.test(text[i + 1] ?? ""))) {
      const m = /^[+-]?(?:inf|nan|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/i.exec(text.slice(i, i + 64));
      const v = m ? m[0] : c;
      out.push({ k: "num", v });
      i += v.length;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w:.]/.test(text[j])) j++;
      out.push({ k: "id", v: text.slice(i, j) });
      i = j;
    } else {
      out.push({ k: "p", v: c });
      i++;
    }
  }
  return out;
}

// ---- the layer --------------------------------------------------------------------------------

/** A value as a layer holds it: numbers, strings and tokens, asset paths, prim paths, and lists and tuples of them. */
export type Value = number | string | boolean | null | { readonly asset: string } | { readonly path: string } | { readonly asset: string; readonly path: string } | { readonly dict: { readonly [key: string]: Value } } | Value[];

/**
 * A prim as the layer defines it: its specifier ("def", "over", "class"), type, name, metadata and
 * properties (an attribute's value by its name, a connection as `name.connect`, a relationship's
 * target by its name, an attribute's interpolation as `name#interpolation`) and its children.
 */
export interface Prim {
  readonly spec: string;
  readonly type: string;
  readonly name: string;
  /** the metadata; a prim's variant selections are `variantSelection`, a list of [set, variant] pairs */
  readonly meta: Map<string, Value>;
  readonly attrs: Map<string, Value>;
  readonly children: Prim[];
  /** the variant sets the prim holds: each set's variants by name, each a prim of the variant's own opinions */
  variants?: Map<string, Map<string, Prim>>;
}

class Parser {
  private i = 0;
  constructor(private readonly toks: readonly Tok[]) {}

  private peek(o = 0): Tok | undefined {
    return this.toks[this.i + o];
  }
  private next(): Tok {
    const t = this.toks[this.i++];
    if (!t) throw new Error("the file ends too soon");
    return t;
  }
  private is(v: string, o = 0): boolean {
    const t = this.peek(o);
    return !!t && t.k === "p" && t.v === v;
  }
  private expect(v: string): void {
    const t = this.next();
    if (t.k !== "p" || t.v !== v) throw new Error(`expected ${v} but found ${t.v}`);
  }
  /** `{ time: value, … }`: the value at the earliest time, or undefined when there are no samples. */
  private samples(): Value | undefined {
    this.expect("{");
    let first: { time: number; value: Value } | undefined;
    while (!this.is("}")) {
      if (this.is(",")) {
        this.next();
        continue;
      }
      const time = this.value();
      this.expect(":");
      const value = this.value();
      if (typeof time === "number" && (!first || time < first.time)) first = { time, value };
    }
    this.next();
    return first?.value;
  }

  /** Passes over a bracketed run, its brackets matched, from its opening one. */
  private skipBalanced(): void {
    let depth = 0;
    do {
      const t = this.next();
      if (t.k === "p" && (t.v === "(" || t.v === "[" || t.v === "{")) depth++;
      else if (t.k === "p" && (t.v === ")" || t.v === "]" || t.v === "}")) depth--;
    } while (depth > 0);
  }

  value(): Value {
    const t = this.peek();
    if (!t) throw new Error("the file ends too soon");
    if (t.k === "p" && (t.v === "(" || t.v === "[")) {
      const close = t.v === "(" ? ")" : "]";
      this.next();
      const out: Value[] = [];
      while (!this.is(close)) {
        out.push(this.value());
        if (this.is(",")) this.next();
      }
      this.next();
      return out;
    }
    if (t.k === "p" && t.v === "{") return this.dictionary();
    this.next();
    if (t.k === "num") return Number(t.v.replace(/inf/i, "Infinity"));
    if (t.k === "str") return t.v;
    if (t.k === "asset") return { asset: t.v };
    if (t.k === "path") return { path: t.v };
    if (t.k === "id") return t.v === "true" ? true : t.v === "false" ? false : t.v === "None" ? null : t.v;
    throw new Error(`unexpected ${t.v}`);
  }

  /** `( key = value … )`: a layer's or prim's metadata, list edits (prepend, append…) taken as the value they set. */
  metadata(): Map<string, Value> {
    const out = new Map<string, Value>();
    this.expect("(");
    while (!this.is(")")) {
      const t = this.next();
      if (t.k === "str") {
        out.set("doc", t.v);
        continue;
      }
      if (t.k === "p" && t.v === ";") continue;
      let key = t.v;
      if (["prepend", "append", "add", "delete", "reorder"].includes(key) && this.peek()?.k === "id") key = this.next().v;
      if (key === "variants" && this.is("=") && this.is("{", 1)) {
        this.next();
        out.set("variantSelection", this.selection());
        continue;
      }
      if (this.is("=")) {
        this.next();
        out.set(key, key === "references" || key === "payload" ? this.refs() : this.value());
      }
    }
    this.next();
    return out;
  }

  /** A variant selection, `{ string set = "variant" … }`: its pairs as [set, variant] lists, at the `{`. */
  private selection(): Value[] {
    this.expect("{");
    const pairs: Value[] = [];
    while (!this.is("}")) {
      if (this.is(";") || this.is(",")) {
        this.next();
        continue;
      }
      this.next();
      const set = this.next().v;
      this.expect("=");
      pairs.push([set, this.value()]);
    }
    this.next();
    return pairs;
  }

  /**
   * `{ type name = value … }`: a dictionary, nested ones as they are written. A block that doesn't read as one
   * (time samples keyed by numbers, say) is passed over and read as null.
   */
  private dictionary(): Value {
    const start = this.i;
    try {
      this.expect("{");
      const out: Record<string, Value> = Object.create(null); // no prototype: a key like "__proto__" is a key
      while (!this.is("}")) {
        if (this.is(";") || this.is(",")) {
          this.next();
          continue;
        }
        this.next(); // the type: string, token, int, dictionary…
        if (this.is("[") && this.is("]", 1)) {
          this.next();
          this.next();
        }
        const name = this.next();
        if (name.k !== "id" && name.k !== "str") throw new Error("not a dictionary");
        this.expect("=");
        out[name.v] = this.value();
      }
      this.next();
      return { dict: out };
    } catch {
      this.i = start;
      this.skipBalanced();
      return null;
    }
  }

  /** A reference or payload, or a list of them: each `@file@`, `</prim>` or both, with an optional layer offset. */
  private refs(): Value {
    const one = (): Value => {
      const out: { asset?: string; path?: string } = {};
      if (this.peek()?.k === "asset") out.asset = this.next().v;
      if (this.peek()?.k === "path") out.path = this.next().v;
      if (this.is("(")) this.skipBalanced();
      return out.asset !== undefined && out.path !== undefined ? { asset: out.asset, path: out.path } : out.asset !== undefined ? { asset: out.asset } : { path: out.path ?? "" };
    };
    if (this.is("[")) {
      this.next();
      const items: Value[] = [];
      while (!this.is("]")) {
        if (this.is(",")) this.next();
        else {
          const at = this.i;
          items.push(one());
          // a reference that takes no token would loop here forever
          if (this.i === at) throw new Error(`unexpected ${this.peek()?.v ?? "end of file"}`);
        }
      }
      this.next();
      return items;
    }
    if (this.peek()?.k !== "asset" && this.peek()?.k !== "path") return this.value();
    return one();
  }

  layer(): { meta: Map<string, Value>; prims: Prim[] } {
    const meta = this.is("(") ? this.metadata() : new Map<string, Value>();
    const prims: Prim[] = [];
    while (this.peek()) {
      const t = this.next();
      if (t.k === "id" && (t.v === "def" || t.v === "over" || t.v === "class")) prims.push(this.prim(t.v));
    }
    return { meta, prims };
  }

  private prim(spec: string): Prim {
    const type = this.peek()?.k === "id" ? this.next().v : "";
    const name = this.next().v;
    const meta = this.is("(") ? this.metadata() : new Map<string, Value>();
    const prim: Prim = { spec, type, name, meta, attrs: new Map(), children: [] };
    this.block(prim);
    return prim;
  }

  /** A prim's body, `{ … }`: its children, properties, reorders and variant sets. */
  private block(prim: Prim): void {
    this.expect("{");
    while (!this.is("}")) {
      const t = this.next();
      if (t.k === "p") continue;
      if (t.k === "id" && (t.v === "def" || t.v === "over" || t.v === "class")) {
        prim.children.push(this.prim(t.v));
      } else if (t.v === "variantSet") {
        this.variantSet(prim);
      } else if (t.v === "variants" && this.is("=") && this.is("{", 1)) {
        // the body's own selection: the sets nested inside a variant, applied when it is picked
        this.next();
        prim.meta.set("variantSelection", this.selection());
      } else if (t.v === "reorder") {
        this.next();
        this.expect("=");
        this.value();
      } else {
        this.property(t, prim);
      }
    }
    this.next();
  }

  /** `variantSet "set" = { "variant" ( metadata ) { body } … }`: each variant's opinions as a prim, by name. */
  private variantSet(prim: Prim): void {
    const set = this.next().v;
    this.expect("=");
    this.expect("{");
    const variants = new Map<string, Prim>();
    while (!this.is("}")) {
      const name = this.next().v;
      const variant: Prim = { spec: "over", type: "", name, meta: this.is("(") ? this.metadata() : new Map<string, Value>(), attrs: new Map(), children: [] };
      this.block(variant);
      variants.set(name, variant);
    }
    this.next();
    prim.variants ??= new Map();
    prim.variants.set(set, variants);
  }

  /** A property from its first word: qualifiers, its type (with [] for an array), its name, its value and metadata. */
  private property(first: Tok, prim: Prim): void {
    let t = first;
    while (["custom", "uniform", "varying", "config", "prepend", "append", "add", "delete"].includes(t.v)) t = this.next();
    let name: string;
    if (t.v === "rel") name = this.next().v;
    else {
      if (this.is("[") && this.is("]", 1)) {
        this.next();
        this.next();
      }
      name = this.next().v;
    }
    if (this.is("=")) {
      this.next();
      if (name.endsWith(".timeSamples") && this.is("{")) {
        // a time-sampled attribute with no default is read at its earliest sample
        const base = name.slice(0, -".timeSamples".length);
        const first = this.samples();
        if (first !== undefined && !prim.attrs.has(base)) prim.attrs.set(base, first);
      } else prim.attrs.set(name, this.value());
    }
    if (this.is("(")) {
      const meta = this.metadata();
      const interp = meta.get("interpolation");
      if (typeof interp === "string") prim.attrs.set(`${name}#interpolation`, interp);
    }
  }
}

// ---- transforms ---------------------------------------------------------------------------------

/** A 4×4 matrix, column-major, acting on column vectors. */
type Mat = Float64Array;
const RAD = Math.PI / 180;

function identity(): Mat {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

function mul(a: Mat, b: Mat): Mat {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}

function invert(m: Mat): Mat {
  // a general 4×4 inverse by cofactors
  const a = m;
  const inv = new Float64Array(16);
  inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
  inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
  inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
  inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
  inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
  inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
  inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
  inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
  inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
  inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
  inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
  inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
  inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
  inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
  inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
  inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
  const det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
  if (!det) return identity();
  for (let i = 0; i < 16; i++) inv[i] /= det;
  return inv;
}

function translate(x: number, y: number, z: number): Mat {
  const m = identity();
  m[12] = x;
  m[13] = y;
  m[14] = z;
  return m;
}

function scale(x: number, y: number, z: number): Mat {
  const m = identity();
  m[0] = x;
  m[5] = y;
  m[10] = z;
  return m;
}

function rotate(axis: number, deg: number): Mat {
  const m = identity();
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  const [a, b] = axis === 0 ? [1, 2] : axis === 1 ? [2, 0] : [0, 1];
  m[a * 4 + a] = c;
  m[a * 4 + b] = s;
  m[b * 4 + a] = -s;
  m[b * 4 + b] = c;
  return m;
}

/** A quaternion (real first, as USD writes it) as a rotation. */
function orient(q: readonly number[]): Mat {
  const [w, x, y, z] = q;
  const n = Math.hypot(w, x, y, z) || 1;
  const [a, b, c, d] = [w / n, x / n, y / n, z / n];
  const m = identity();
  m[0] = 1 - 2 * (c * c + d * d);
  m[1] = 2 * (b * c + a * d);
  m[2] = 2 * (b * d - a * c);
  m[4] = 2 * (b * c - a * d);
  m[5] = 1 - 2 * (b * b + d * d);
  m[6] = 2 * (c * d + a * b);
  m[8] = 2 * (b * d + a * c);
  m[9] = 2 * (c * d - a * b);
  m[10] = 1 - 2 * (b * b + c * c);
  return m;
}

const nums = (v: Value | undefined): number[] => (Array.isArray(v) ? v.flat(3).map(Number) : typeof v === "number" ? [v] : []);

/** One xformOp as a matrix; null for an op the prim doesn't hold. */
function opMatrix(op: string, v: Value | undefined): Mat | null {
  if (v === undefined) return null;
  const kind = op.split(":")[1] ?? "";
  const n = nums(v);
  if (kind === "translate") return translate(n[0] ?? 0, n[1] ?? 0, n[2] ?? 0);
  if (kind === "scale") return n.length === 1 ? scale(n[0], n[0], n[0]) : scale(n[0] ?? 1, n[1] ?? 1, n[2] ?? 1);
  if (kind === "orient") return orient(n);
  if (kind === "transform") {
    // USD writes a matrix row by row for row vectors: its transpose acts on columns, which is the same numbers column by column
    return n.length === 16 ? Float64Array.from(n) : null;
  }
  const single = /^rotate([XYZ])$/.exec(kind);
  if (single) return rotate("XYZ".indexOf(single[1]), n[0] ?? 0);
  // rotateXYZ and the other five orders: the three axes in the order the name gives, each turned by
  // its own component of the value (x, y, z), the first one named turned first
  const triple = /^rotate([XYZ]{3})$/.exec(kind);
  if (triple && new Set(triple[1]).size === 3) {
    let m = identity();
    for (const ch of triple[1]) m = mul(rotate("XYZ".indexOf(ch), n["XYZ".indexOf(ch)] ?? 0), m);
    return m;
  }
  return null;
}

/** A prim's own transform, from its xformOpOrder; `reset` when it ignores its parents'. */
function localTransform(p: Prim): { m: Mat; reset: boolean } {
  const order = p.attrs.get("xformOpOrder");
  let m = identity();
  let reset = false;
  if (!Array.isArray(order)) return { m, reset };
  for (const raw of order) {
    if (typeof raw !== "string") continue;
    if (raw === "!resetXformStack!") {
      reset = true;
      m = identity();
      continue;
    }
    const inverse = raw.startsWith("!invert!");
    const op = inverse ? raw.slice(8) : raw;
    const o = opMatrix(op, p.attrs.get(op));
    if (o) m = mul(m, inverse ? invert(o) : o);
  }
  return { m, reset };
}

function apply(m: Mat, x: number, y: number, z: number): [number, number, number] {
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

// ---- primitives ---------------------------------------------------------------------------------

/** sides round a sphere, cylinder or cone */
const SEGMENTS = 24;

/** A Cube, Sphere, Cylinder or Cone as polygons (x, y, z triples), or null for another type. */
/**
 * A NurbsPatch as triangles (x, y, z per corner), tessellated from its knots, control points and
 * weights (USD lists the points U fastest, as the FBX reader does), or the reason it is left out.
 * A closed form is read as open: with its knots at the ends, the two draw the same surface.
 */
function nurbsPatchFaces(p: Prim): number[][] | string {
  const count = (k: string): number => nums(p.attrs.get(k))[0] ?? NaN;
  const nu = count("uVertexCount");
  const nv = count("vVertexCount");
  if (!(nu >= 2 && nv >= 2 && Number.isInteger(nu) && Number.isInteger(nv))) return "surface with no control points";
  const points = nums(p.attrs.get("points"));
  if (points.length !== 3 * nu * nv) return "surface whose points do not fit its counts";
  const weights = nums(p.attrs.get("pointWeights"));
  const ctrl = new Float64Array(4 * nu * nv);
  for (let i = 0; i < nu * nv; i++) {
    ctrl[4 * i] = points[3 * i];
    ctrl[4 * i + 1] = points[3 * i + 1];
    ctrl[4 * i + 2] = points[3 * i + 2];
    ctrl[4 * i + 3] = weights.length === nu * nv ? weights[i] : 1;
  }
  const form = (k: string): string => (p.attrs.get(k) === "periodic" ? "Periodic" : "Open");
  let surface;
  try {
    surface = tessellateNurbsSurface({
      order: [count("uOrder"), count("vOrder")],
      dimensions: [nu, nv],
      form: [form("uForm"), form("vForm")],
      knots: [nums(p.attrs.get("uKnots")), nums(p.attrs.get("vKnots"))],
      points: ctrl,
      // a USD surface has no display setting of its own: eight samples a knot span, which for a patch with its knots at the ends is eight in each direction
      step: [8, 8],
    });
  } catch (e) {
    return e instanceof Error ? e.message : "surface not read";
  }
  // the triangles: three corners each, the last one written ~index, as the tessellator leaves them
  const polys: number[][] = [];
  const { verts, pvi } = surface;
  for (let i = 0; i + 2 < pvi.length; i += 3) {
    const corners = [pvi[i], pvi[i + 1], ~pvi[i + 2]];
    polys.push(corners.flatMap((c) => [verts[3 * c], verts[3 * c + 1], verts[3 * c + 2]]));
  }
  return polys;
}

function primitiveFaces(p: Prim): number[][] | null {
  const num = (k: string, d: number): number => {
    const v = p.attrs.get(k);
    return typeof v === "number" ? v : d;
  };
  if (p.type === "Cube") {
    const h = num("size", 2) / 2;
    const c = (i: number): number[] => [i & 1 ? h : -h, i & 2 ? h : -h, i & 4 ? h : -h];
    return [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ].map((f) => f.flatMap(c));
  }
  const axis = p.attrs.get("axis");
  const along = axis === "X" ? 0 : axis === "Y" ? 1 : 2;
  /** a point at angle a round the axis, r out, h along it */
  const at = (a: number, r: number, h: number): number[] => {
    const u = r * Math.cos(a);
    const v = r * Math.sin(a);
    return along === 2 ? [u, v, h] : along === 0 ? [h, u, v] : [v, h, u];
  };
  const ring = (r: number, h: number): number[][] => Array.from({ length: SEGMENTS }, (_, i) => at((2 * Math.PI * i) / SEGMENTS, r, h));
  if (p.type === "Sphere") {
    const r = num("radius", 1);
    const rows = SEGMENTS / 2;
    const faces: number[][] = [];
    for (let j = 0; j < rows; j++) {
      const a0 = -Math.PI / 2 + (Math.PI * j) / rows;
      const a1 = -Math.PI / 2 + (Math.PI * (j + 1)) / rows;
      const lo = ring(r * Math.cos(a0), r * Math.sin(a0));
      const hi = ring(r * Math.cos(a1), r * Math.sin(a1));
      for (let i = 0; i < SEGMENTS; i++) {
        const k = (i + 1) % SEGMENTS;
        if (j === 0) faces.push([...lo[i], ...hi[k], ...hi[i]]);
        else if (j === rows - 1) faces.push([...lo[i], ...lo[k], ...hi[i]]);
        else faces.push([...lo[i], ...lo[k], ...hi[k], ...hi[i]]);
      }
    }
    return faces;
  }
  if (p.type === "Cylinder" || p.type === "Cone") {
    const r = num("radius", 1);
    const h = num("height", 2) / 2;
    const lo = ring(r, -h);
    const faces: number[][] = [lo.slice().reverse().flat()];
    if (p.type === "Cylinder") {
      const hi = ring(r, h);
      faces.push(hi.flat());
      for (let i = 0; i < SEGMENTS; i++) faces.push([...lo[i], ...lo[(i + 1) % SEGMENTS], ...hi[(i + 1) % SEGMENTS], ...hi[i]]);
    } else {
      const tip = at(0, 0, h);
      for (let i = 0; i < SEGMENTS; i++) faces.push([...lo[i], ...lo[(i + 1) % SEGMENTS], ...tip]);
    }
    return faces;
  }
  if (p.type === "Capsule") {
    // a cylinder of `height` between two hemispheres of `radius`: the profile runs from the bottom pole, up
    // the bottom cap to its rim, along the side and over the top cap to the top pole (6 steps per cap)
    const r = num("radius", 0.5);
    const h = num("height", 1) / 2;
    const profile: [number, number][] = [];
    for (let j = 0; j <= 6; j++) {
      const a = -Math.PI / 2 + ((Math.PI / 2) * j) / 6;
      profile.push([r * Math.cos(a), -h + r * Math.sin(a)]);
    }
    for (let j = 0; j <= 6; j++) {
      const a = ((Math.PI / 2) * j) / 6;
      profile.push([r * Math.cos(a), h + r * Math.sin(a)]);
    }
    const rings = profile.map(([rr, hh]) => ring(rr, hh));
    const faces: number[][] = [];
    for (let k = 0; k + 1 < rings.length; k++) {
      for (let i = 0; i < SEGMENTS; i++) {
        const j = (i + 1) % SEGMENTS;
        // a pole's ring is one point, so its corners repeat: the repeats are dropped, leaving a triangle
        const corners = [rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]];
        const kept = corners.filter((c, n) => !(n > 0 && c.every((v, d) => v === corners[n - 1][d])));
        if (kept.length >= 3) faces.push(kept.flat());
      }
    }
    return faces;
  }
  if (p.type === "Plane") {
    // a rectangle across the axis, as pxr's extents have it: width along X for a Z or Y axis, along Z for an X axis;
    // length along Y for Z and X, along Z for Y. The corners are turned round where the normal would point down
    const w = num("width", 2) / 2;
    const l = num("length", 2) / 2;
    const corners: [number, number][] = [[-w, -l], [w, -l], [w, l], [-w, l]];
    const pts = corners.map(([u, v]) => (along === 2 ? [u, v, 0] : along === 1 ? [u, 0, v] : [0, v, u]));
    if (along !== 2) pts.reverse();
    return [pts.flat()];
  }
  return null;
}

// ---- the scene ----------------------------------------------------------------------------------

const PRIMITIVES = new Set(["Cube", "Sphere", "Cylinder", "Cone", "Capsule", "Plane"]);
/** The UsdLux light types, each read as its MeshLight kind or counted (see lightOf). */
const LIGHT_TYPES = new Set(["DistantLight", "SphereLight", "DiskLight", "RectLight", "CylinderLight", "DomeLight"]);
const SKIPPED_TYPES: Readonly<Record<string, string>> = {};

/**
 * A UsdLux light as a MeshLight at the place its prim's transform `m` gives, or the reason it is
 * left out. Brightness: inputs:intensity times 2 to the inputs:exposure, taken as the factor when it
 * is 10 or less (1 otherwise, as the other readers do); a light at 0 is off. A directional light and
 * a spot shine down the prim's -z, turned by `m` and not scaled. A ShapingAPI cone gives the spot's
 * spread as twice its half angle (degrees in the file, radians here) and its beam as the spread
 * less its softness. A colour temperature the light enables is counted, and its inputs:color read instead.
 */
function lightOf(p: Prim, m: Mat, skip: (kind: string) => void): MeshLight | string {
  const num = (name: string, fallback: number): number => {
    const n = nums(p.attrs.get(name));
    return n.length >= 1 && Number.isFinite(n[0]) ? n[0] : fallback;
  };
  if (p.type === "DomeLight") return "ambient light";
  const shaped = p.attrs.has("inputs:shaping:cone:angle");
  if (p.type !== "DistantLight" && !shaped && p.type !== "SphereLight") return "area light";
  const kind: MeshLight["kind"] = p.type === "DistantLight" ? "directional" : shaped ? "spot" : "point";
  const v = num("inputs:intensity", 1) * Math.pow(2, num("inputs:exposure", 0));
  const at = apply(m, 0, 0, 0);
  const light: MeshLight = {
    kind,
    name: p.name,
    on: v !== 0,
    brightness: v > 0 && v <= 10 ? v : 1,
    at,
  };
  if (kind !== "point") {
    const tip = apply(m, 0, 0, -1);
    const d = [tip[0] - at[0], tip[1] - at[1], tip[2] - at[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    if (!(len > 1e-12)) return "light pointing nowhere";
    light.direction = [d[0] / len, d[1] / len, d[2] / len];
  }
  if (kind === "spot") {
    const spread = 2 * num("inputs:shaping:cone:angle", 90) * RAD;
    const soft = Math.min(1, Math.max(0, num("inputs:shaping:cone:softness", 0)));
    light.spread = spread;
    light.beam = spread * (1 - soft);
  }
  const c = nums(p.attrs.get("inputs:color"));
  if (c.length >= 3) light.color = { r: c[0], g: c[1], b: c[2] };
  if (p.attrs.get("inputs:enableColorTemperature") === true) skip("light colour temperature");
  return light;
}

function pathOf(v: Value | undefined): string | null {
  if (v && typeof v === "object" && !Array.isArray(v) && "path" in v) return v.path;
  if (Array.isArray(v) && v.length > 0) return pathOf(v[0]);
  return null;
}

/** What a material's surface gives the parts it is bound to. */
interface Surface {
  color?: MeshPart["color"];
  opacity?: number;
  /** a texture's image, in the package beside the layer */
  image?: { name: string; bytes: Uint8Array; mime: MeshTexture["mime"] };
  /** the texture's coordinates as they reach the image: its UV transform and wrap modes */
  uv?: (u: number, v: number) => [number, number];
  /** the UsdPreviewSurface inputs beyond the base colour and opacity, as properties (the part's "USD material" set) */
  props?: Property[];
}

/** A layer's asset path as the file writes it, without a leading "./". */
function assetOf(v: Value | undefined): string | null {
  if (v && typeof v === "object" && !Array.isArray(v) && "asset" in v) return v.asset.replace(/^\.\//, "");
  if (Array.isArray(v) && v.length > 0) return assetOf(v[0]);
  return null;
}

/**
 * Each corner's (u, v) of a mesh's primvars:st, per face, as flat pairs, or null when the mesh has
 * none. The interpolation is the one the file names; without one it is read from the count of values
 * (corners, points, faces or one), as the file's arrays must match one of them.
 */
function faceUvs(body: Prim, counts: readonly number[], faceVertices: readonly number[]): number[][] | null {
  const values = nums(body.attrs.get("primvars:st"));
  if (values.length < 2) return null;
  const count = values.length / 2;
  const points = nums(body.attrs.get("points")).length / 3;
  const named = body.attrs.get("primvars:st#interpolation");
  const mode =
    typeof named === "string"
      ? named
      : count === faceVertices.length
        ? "faceVarying"
        : count === points
          ? "vertex"
          : count === counts.length
            ? "uniform"
            : count === 1
              ? "constant"
              : null;
  if (!mode) return null;
  const indices = body.attrs.get("primvars:st:indices") !== undefined ? nums(body.attrs.get("primvars:st:indices")) : null;
  const out: number[][] = [];
  let corner = 0;
  for (let f = 0; f < counts.length; f++) {
    const uv: number[] = [];
    for (let j = 0; j < counts[f]; j++) {
      const domain = mode === "faceVarying" ? corner + j : mode === "vertex" ? faceVertices[corner + j] : mode === "uniform" ? f : 0;
      const at = indices ? indices[domain] : domain;
      if (at === undefined || !Number.isFinite(values[at * 2]) || !Number.isFinite(values[at * 2 + 1])) return null;
      uv.push(values[at * 2], values[at * 2 + 1]);
    }
    out.push(uv);
    corner += counts[f];
  }
  return out;
}

/**
 * A prim path as one key: a variant selection (`{set=variant}`) takes no slash on either side, as the text
 * writes it (`/Model{look=red}Mat`), and the binary's paths are written with them (`/Model/{look=red}/Mat`).
 */
function keyOf(path: string): string {
  return path.replace(/\/?(\{[^=}]+=[^}]+\})\/?/g, "$1");
}

/** Where a path is looked up: the prims of the file a reference went to, then those of the files it was reached from. */
interface Scope {
  readonly maps: readonly ReadonlyMap<string, Prim>[];
  get(key: string): Prim | undefined;
}
function scopeOf(first: ReadonlyMap<string, Prim>, outer?: Scope): Scope {
  const maps = outer ? [first, ...outer.maps.filter((m) => m !== first)] : [first];
  return {
    maps,
    get(key) {
      for (const m of maps) {
        const p = m.get(key);
        if (p) return p;
      }
      return undefined;
    },
  };
}

/** Every prim under `prims`, by its key; a variant's contents are indexed under its own `{set=variant}` path. */
function indexPrims(prims: readonly Prim[]): Map<string, Prim> {
  const out = new Map<string, Prim>();
  const index = (p: Prim, path: string): void => {
    out.set(path, p);
    for (const c of p.children) index(c, keyOf(`${path}/${c.name}`));
    for (const [set, variants] of p.variants ?? []) for (const [name, v] of variants) index(v, keyOf(`${path}/{${set}=${name}}`));
  };
  for (const p of prims) index(p, `/${p.name}`);
  return out;
}

/** The references or payloads a metadata value holds, each as the file it names and the prim in it. */
function refsOf(v: Value | undefined): { asset?: string; path?: string }[] {
  if (Array.isArray(v)) return v.flatMap((x) => refsOf(x));
  if (!v || typeof v !== "object") return [];
  const out: { asset?: string; path?: string } = {};
  if ("asset" in v && v.asset) out.asset = v.asset;
  if ("path" in v && v.path) out.path = v.path;
  return out.asset !== undefined || out.path !== undefined ? [out] : [];
}

/** The [set, variant] pairs a variant selection holds. */
function pairsOf(v: Value | undefined): [string, string][] {
  if (!Array.isArray(v)) return [];
  const out: [string, string][] = [];
  for (const x of v) if (Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "string") out.push([x[0], x[1]]);
  return out;
}

/**
 * A prim with the variants its selections pick applied, one set after another: a variant's
 * attributes come in under the prim's own, its children are added to the prim's (a child the prim
 * already has keeps its own), and the variant's own variant sets are applied in turn. The selections
 * are the prim's, then each picked variant's own (a set nested in a variant is picked by the variant).
 */
function withVariants(p: Prim): Prim {
  let out = p;
  const done = new Set<string>();
  const selected = pairsOf(p.meta.get("variantSelection"));
  for (let guard = 0; guard < 64; guard++) {
    const variants = out.variants;
    if (!variants) break;
    const pick = selected.find(([set, name]) => !done.has(set) && variants.get(set)?.has(name));
    if (!pick) break;
    const variant = variants.get(pick[0])!.get(pick[1])!;
    done.add(pick[0]);
    selected.push(...pairsOf(variant.meta.get("variantSelection")));
    const names = new Set(out.children.map((c) => c.name));
    out = {
      ...out,
      meta: new Map([...variant.meta, ...out.meta]),
      attrs: new Map([...variant.attrs, ...out.attrs]),
      children: [...out.children, ...variant.children.filter((c) => !names.has(c.name))],
      variants: new Map([...variants, ...(variant.variants ?? [])]),
    };
  }
  return out;
}

/** A layer's metadata and root prims from its bytes, binary or text. */
function parseLayer(bytes: Uint8Array): { meta: Map<string, Value>; prims: Prim[] } {
  const magic = new TextDecoder().decode(bytes.subarray(0, 8));
  if (magic === "PXR-USDC") {
    try {
      return readCrate(bytes);
    } catch (err) {
      // reads past the end come back as RangeErrors
      throw err instanceof RangeError ? new Error("the binary USD is cut short or damaged") : err;
    }
  }
  const text = new TextDecoder().decode(bytes);
  if (!/^\s*#usda\b/.test(text)) throw new Error("it isn't a text USD layer");
  return new Parser(tokenize(text)).layer();
}

/** A text USD layer as parts. */
export function parseUsda(text: string, asset?: (name: string) => Uint8Array | undefined): UsdFile {
  if (!/^\s*#usda\b/.test(text)) throw new Error("it isn't a text USD layer");
  const { meta, prims } = new Parser(tokenize(text)).layer();
  return sceneOf(meta, prims, asset);
}

/** What the walk fills: the top of the model, or one prototype's content. */
interface Bucket {
  parts: MeshPart[];
  lines: MeshLine[];
  points: { at: number[]; tag?: string }[];
  instances: (MeshTreeInstance & { group?: string })[];
}

const newBucket = (): Bucket => ({ parts: [], lines: [], points: [], instances: [] });

/** The UsdPreviewSurface inputs beyond the base colour and opacity, which come in as the part's "USD material" set. */
const PREVIEW_INPUTS = ["roughness", "metallic", "emissiveColor", "specularColor", "useSpecularWorkflow", "ior", "clearcoat", "clearcoatRoughness", "opacityThreshold", "normal", "displacement", "occlusion"];

/** A layer value as an Object Info property (numbers, booleans and text; a list or asset as text). */
function propOf(name: string, v: Value | undefined): Property | null {
  if (typeof v === "number") return Number.isFinite(v) ? { name, kind: "number", value: v } : null;
  if (typeof v === "boolean") return { name, kind: "boolean", value: v };
  if (typeof v === "string") return { name, kind: "text", value: v };
  if (Array.isArray(v)) return { name, kind: "text", value: v.flat(3).map((x) => (typeof x === "object" && x !== null && "asset" in x ? x.asset : typeof x === "object" && x !== null && "path" in x ? x.path : String(x))).join(", ") };
  if (v && typeof v === "object" && "asset" in v) return { name, kind: "text", value: v.asset };
  return null;
}

/** A layer's dictionary, flattened into properties with dotted names (`customLayerData.key`). */
function dictProps(v: Value | undefined, name: string, out: Property[]): void {
  if (v && typeof v === "object" && !Array.isArray(v) && "dict" in v) {
    for (const [key, x] of Object.entries(v.dict)) dictProps(x, `${name}.${key}`, out);
    return;
  }
  const prop = propOf(name, v);
  if (prop) out.push(prop);
}

/** A colour's hex (#rrggbb) for a class name that tells one colour's curves or points from another's. */
/** the most classes a file's curves and points make from their prims' names and colours */
const MAX_LINE_TAGS = 64;
/** A chain of references longer than this ends there. */
const MAX_REFERENCES = 64;

function hexOf(c: { r: number; g: number; b: number }): string {
  return `#${[c.r, c.g, c.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** A matrix's row-major 4 × 4 from the column-major one this file uses. */
function rowMajor(m: Mat): number[] {
  return Array.from({ length: 16 }, (_, k) => m[(k & 3) * 4 + (k >> 2)]);
}

/** The paths a relationship (prototypes, say) names: one, or a list. */
function targetsOf(v: Value | undefined): string[] {
  const items = Array.isArray(v) ? v : [v];
  return items.flatMap((x) => {
    if (!x || typeof x !== "object" || Array.isArray(x) || !("path" in x)) return [];
    return [x.path];
  });
}

/**
 * A layer's metadata and root prims (read from text or from binary) as parts. `asset` gives the bytes
 * of a file the layer names (a package's entries); without it, a texture is counted as left out.
 */
export function sceneOf(meta: ReadonlyMap<string, Value>, prims: readonly Prim[], asset?: (name: string) => Uint8Array | undefined): UsdFile {
  // the prims by key of the file the walk is in: this layer's, or a package file a reference brought in
  let byPath: Scope = scopeOf(indexPrims(prims));
  interface Layer {
    readonly index: Map<string, Prim>;
    readonly defaultPrim: string | null;
  }
  const layers = new Map<string, Layer | null>();
  /** A package file a reference names, read once; null when the package doesn't hold it or it is damaged. */
  const layerNamed = (name: string): Layer | null => {
    const key = name.replace(/^\.\//, "");
    if (layers.has(key)) return layers.get(key) ?? null;
    let layer: Layer | null = null;
    const bytes = asset?.(key);
    if (bytes) {
      try {
        const parsed = parseLayer(bytes);
        const dp = parsed.meta.get("defaultPrim");
        layer = { index: indexPrims(parsed.prims), defaultPrim: typeof dp === "string" ? `/${dp}` : null };
      } catch {
        skip("damaged reference file");
      }
    }
    layers.set(key, layer);
    return layer;
  };

  const top = newBucket();
  /** where the walk puts what it finds: the top of the model, or the prototype it is inside */
  let sink = top;
  const symbols: { name: string; content: MeshTreeNode }[] = [];
  const lights: MeshLight[] = [];
  const textures: MeshTexture[] = [];
  const textureOf = new Map<string, number>();
  const tagList: { name: string; color?: { r: number; g: number; b: number } }[] = [];
  const tagNames = new Set<string>();
  /**
   * A curve's or point's class: its prim's name, with its colour when it has one. A file's first 64 of them are
   * classes; past that (a point cloud coloured point by point, thousands of curve prims) a line or point goes on no
   * class of its own, and that is counted, so an import does not make a class per point.
   */
  const tagFor = (name: string, color: { r: number; g: number; b: number } | undefined): string | undefined => {
    const tag = color ? `${name} ${hexOf(color)}` : name;
    if (!tagNames.has(tag)) {
      if (tagNames.size >= MAX_LINE_TAGS) {
        skip(`line or point on None (past ${MAX_LINE_TAGS} classes)`);
        return undefined;
      }
      tagNames.add(tag);
      tagList.push(color ? { name: tag, color } : { name: tag });
    }
    return tag;
  };
  const skipped: Record<string, number> = {};
  const skip = (kind: string): void => {
    skipped[kind] = (skipped[kind] ?? 0) + 1;
  };
  const missing: string[] = [];
  const counted = new Set<string>();
  const defaultPrim = typeof meta.get("defaultPrim") === "string" ? `/${meta.get("defaultPrim")}` : null;
  const mpu = meta.get("metersPerUnit");
  const metersPerUnit = typeof mpu === "number" && mpu > 0 ? mpu : 0.01;

  /** The image a UsdUVTexture names, from the package, when it is a PNG or JPEG. */
  const imageOf = (node: Prim | undefined): Surface["image"] => {
    const name = assetOf(node?.attrs.get("inputs:file"));
    if (!name) return undefined;
    const mime: MeshTexture["mime"] | null = /\.png$/i.test(name) ? "image/png" : /\.jpe?g$/i.test(name) ? "image/jpeg" : null;
    if (!mime) {
      skip("texture image type");
      return undefined;
    }
    const bytes = asset?.(name);
    if (!bytes) {
      skip("texture outside the file");
      if (!missing.includes(name)) missing.push(name);
      return undefined;
    }
    return { name, bytes, mime };
  };

  /**
   * The coordinates a UsdUVTexture's image is sampled at: the UsdTransform2d nodes feeding `inputs:st`
   * (each gives in * scale * rotate + translation, the rotation in degrees counter-clockwise, the one
   * nearest the texture applied last), then its wrap modes. Repeat (and useMetadata) is left to the
   * renderer, which repeats; clamp holds a coordinate to the image's edge and mirror folds it back.
   * A wrap mode is applied per corner, which is exact for faces inside the image's unit square.
   */
  const uvMapOf = (node: Prim | undefined): ((u: number, v: number) => [number, number]) => {
    const steps: { sx: number; sy: number; rot: number; tx: number; ty: number }[] = [];
    let at = pathOf(node?.attrs.get("inputs:st.connect"));
    for (let guard = 0; at && guard < 32; guard++) {
      const n = byPath.get(keyOf(at.split(".")[0]));
      if (n?.attrs.get("info:id") !== "UsdTransform2d") break;
      const sc = nums(n.attrs.get("inputs:scale"));
      const tr = nums(n.attrs.get("inputs:translation"));
      steps.push({ sx: sc[0] ?? 1, sy: sc[1] ?? 1, rot: nums(n.attrs.get("inputs:rotation"))[0] ?? 0, tx: tr[0] ?? 0, ty: tr[1] ?? 0 });
      at = pathOf(n.attrs.get("inputs:in.connect"));
    }
    const wrapS = node?.attrs.get("inputs:wrapS");
    const wrapT = node?.attrs.get("inputs:wrapT");
    if (wrapS === "black" || wrapT === "black") skip("texture wrap black");
    const wrap = (mode: Value | undefined, x: number): number => {
      if (mode === "clamp") return Math.min(1, Math.max(0, x));
      if (mode === "mirror") {
        const f = ((x % 2) + 2) % 2;
        return f > 1 ? 2 - f : f;
      }
      return x;
    };
    return (u, v) => {
      let x = u;
      let y = v;
      for (let i = steps.length - 1; i >= 0; i--) {
        const st = steps[i];
        const a = x * st.sx;
        const b = y * st.sy;
        const c = Math.cos(st.rot * RAD);
        const sn = Math.sin(st.rot * RAD);
        x = a * c - b * sn + st.tx;
        y = a * sn + b * c + st.ty;
      }
      return [wrap(wrapS, x), wrap(wrapT, y)];
    };
  };

  /**
   * The surface a material gives: its diffuse colour, opacity, the image its diffuse colour reads, and the
   * UsdPreviewSurface inputs beyond those as a "USD material" set. A shader of another kind (MaterialX, say)
   * is counted by its id, once per material, and the part keeps its displayColor.
   */
  const surfaceOf = (path: string | null): Surface => {
    const mat = path ? byPath.get(keyOf(path)) : undefined;
    if (!mat || !path) return {};
    const surface = pathOf(mat.attrs.get("outputs:surface.connect"));
    const shader = surface ? byPath.get(keyOf(surface.split(".")[0])) : mat.children.find((c) => c.attrs.get("info:id") === "UsdPreviewSurface");
    for (const c of mat.children) {
      const id = c.attrs.get("info:id");
      if (typeof id === "string" && !id.startsWith("Usd") && !counted.has(`${path}|${id}`)) {
        counted.add(`${path}|${id}`);
        skip(`shader ${id}`);
      }
    }
    if (!shader) return {};
    const id = shader.attrs.get("info:id");
    if (id !== undefined && id !== "UsdPreviewSurface") return {};
    const out: Surface = {};
    const c = nums(shader.attrs.get("inputs:diffuseColor"));
    if (c.length >= 3) out.color = { r: c[0], g: c[1], b: c[2] };
    const o = nums(shader.attrs.get("inputs:opacity"));
    if (o.length === 1 && Number.isFinite(o[0]) && o[0] < 1) out.opacity = Math.max(0, o[0]);
    if (pathOf(shader.attrs.get("inputs:opacity.connect"))) skip("opacity texture");
    // a texture's colour isn't read, its fallback is, when it gives one
    const tex = pathOf(shader.attrs.get("inputs:diffuseColor.connect"));
    if (tex) {
      const node = byPath.get(keyOf(tex.split(".")[0]));
      const fallback = nums(node?.attrs.get("inputs:fallback"));
      if (!out.color && fallback.length >= 3) out.color = { r: fallback[0], g: fallback[1], b: fallback[2] };
      out.image = imageOf(node);
      if (out.image) {
        out.uv = uvMapOf(node);
        // a texel is taken as the image has it: its value * scale + bias is not applied, and that is counted
        const scale = nums(node?.attrs.get("inputs:scale"));
        const bias = nums(node?.attrs.get("inputs:bias"));
        if (scale.some((x) => x !== 1) || bias.some((x) => x !== 0)) skip("texture colour scale or bias");
      }
    }
    // the other inputs: a constant as it is, a linked one as the texture it reads (its file) or where it links
    const props: Property[] = [{ name: "material", kind: "text", value: path }];
    for (const name of PREVIEW_INPUTS) {
      const link = pathOf(shader.attrs.get(`inputs:${name}.connect`));
      if (link) {
        const file = assetOf(byPath.get(keyOf(link.split(".")[0]))?.attrs.get("inputs:file"));
        props.push({ name, kind: "text", value: file ? `texture ${file}` : `linked to ${link}` });
      } else {
        const prop = propOf(name, shader.attrs.get(`inputs:${name}`));
        if (prop) props.push(prop);
      }
    }
    out.props = props;
    return out;
  };
  const displayColour = (p: Prim): MeshPart["color"] | undefined => {
    const n = nums(p.attrs.get("primvars:displayColor"));
    return n.length >= 3 ? { r: n[0], g: n[1], b: n[2] } : undefined;
  };

  /** Adds a part to the sink; `uvs` (per face, flat pairs) places its image when it has one. */
  const addPart = (name: string, polys: number[][], m: Mat, surface: Surface, colour: MeshPart["color"] | undefined, group: string, flip: boolean, uvs?: number[][]): void => {
    if (polys.length === 0) return;
    const texture = surface.image && uvs ? surface.image : undefined;
    if (surface.image && !texture) skip("texture without coordinates");
    const out = polys.map((f) => {
      const pts: number[] = [];
      for (let i = 0; i < f.length; i += 3) pts.push(...apply(m, f[i], f[i + 1], f[i + 2]));
      if (!flip) return pts;
      const rev: number[] = [];
      for (let i = pts.length - 3; i >= 0; i -= 3) rev.push(pts[i], pts[i + 1], pts[i + 2]);
      return rev;
    });
    let texIndex: number | undefined;
    if (texture) {
      texIndex = textureOf.get(texture.name);
      if (texIndex === undefined) {
        texIndex = textures.length;
        // a USD texture has no size of its own: one metre across, in the file's units
        textures.push({ name: texture.name.replace(/\.[^.]+$/, ""), image: texture.bytes, mime: texture.mime, size: 1 / metersPerUnit });
        textureOf.set(texture.name, texIndex);
      }
    }
    const mapUv = surface.uv;
    const faceUv = texture && uvs ? uvs.map((uv) => {
      // through the texture's UV transform and wrap, then in the order the face's corners run
      const mapped: number[] = [];
      for (let i = 0; i < uv.length; i += 2) {
        const [a, b] = mapUv ? mapUv(uv[i], uv[i + 1]) : [uv[i], uv[i + 1]];
        mapped.push(a, b);
      }
      if (!flip) return mapped;
      const pairs: number[] = [];
      for (let i = mapped.length - 2; i >= 0; i -= 2) pairs.push(mapped[i], mapped[i + 1]);
      return pairs;
    }) : undefined;
    // the bound material's colour wins over the mesh's displayColor
    const surfaceColour = surface.color ?? colour;
    sink.parts.push(flatPart({
      name,
      faces: out,
      ...(surfaceColour ? { color: surfaceColour } : {}),
      ...(surface.opacity !== undefined ? { opacity: surface.opacity } : {}),
      ...(texIndex !== undefined && faceUv ? { texture: texIndex, uvs: faceUv } : {}),
      ...(group ? { group } : {}),
      ...(surface.props ? { extras: { ifc: { psets: { "USD material": surface.props } } } } : {}),
    }));
  };

  /**
   * A BasisCurves or NurbsCurves prim as lines in the sink, each curve through `m`. Its colour is its
   * displayColor (per curve, or one for all); the curves of each colour go in a class named for the prim.
   */
  const curvesOf = (body: Prim, m: Mat): void => {
    const ctrl = triplesOf(nums(body.attrs.get("points")));
    const counts = nums(body.attrs.get("curveVertexCounts"));
    const colours = triplesOf(nums(body.attrs.get("primvars:displayColor")));
    let lines: ({ points: number[]; closed: boolean } | null)[];
    if (body.type === "BasisCurves") {
      const type = String(body.attrs.get("type") ?? "linear");
      const basis = String(body.attrs.get("basis") ?? "bezier");
      const periodic = body.attrs.get("wrap") === "periodic";
      let at = 0;
      lines = counts.map((c) => {
        const pts = ctrl.slice(at, at + c);
        at += c;
        return basisLine(pts, type, basis, periodic);
      });
    } else {
      lines = nurbsLines({ points: ctrl, counts, order: nums(body.attrs.get("order")), knots: nums(body.attrs.get("knots")), ranges: nums(body.attrs.get("ranges")), weights: nums(body.attrs.get("pointWeights")) });
    }
    lines.forEach((line, i) => {
      if (!line) {
        skip("curve not read");
        return;
      }
      const c = colours.length === 0 ? undefined : colours.length === 1 ? colours[0] : colours[i];
      const colour = c ? { r: c[0], g: c[1], b: c[2] } : undefined;
      const points: number[] = [];
      for (let k = 0; k < line.points.length; k += 3) points.push(...apply(m, line.points[k], line.points[k + 1], line.points[k + 2]));
      sink.lines.push({ points, closed: line.closed, tag: tagFor(body.name, colour) });
    });
  };

  /** A Points prim as points in the sink, each through `m`, in a class by its colour. */
  const pointsOf = (body: Prim, m: Mat): void => {
    const pts = triplesOf(nums(body.attrs.get("points")));
    const colours = triplesOf(nums(body.attrs.get("primvars:displayColor")));
    pts.forEach((q, i) => {
      const c = colours.length === 0 ? undefined : colours.length === 1 ? colours[0] : colours[i];
      const colour = c ? { r: c[0], g: c[1], b: c[2] } : undefined;
      sink.points.push({ at: [...apply(m, q[0], q[1], q[2])], tag: tagFor(body.name, colour) });
    });
  };

  /**
   * A PointInstancer: each prototype as a symbol (what its prim holds, walked with no transform of its own),
   * then each instance as a placement of its prototype: the instancer's transform, then the instance's
   * position, orientation and scale, in that order (as USD composes them). Instances in `invisibleIds` are left out.
   */
  const instancerOf = (inst: Prim, m: Mat, bound: string | null, group: string, depth: number, seen: ReadonlySet<Prim>): void => {
    const here = sink;
    const protos = targetsOf(inst.attrs.get("prototypes"));
    const base = symbols.length;
    for (const path of protos) {
      const bucket = newBucket();
      const pp = byPath.get(keyOf(path));
      const lightsBefore = lights.length;
      sink = bucket;
      try {
        if (pp) walk(pp, path, identity(), bound, "", depth + 1, seen);
      } finally {
        sink = here;
      }
      if (lights.length > lightsBefore) {
        lights.length = lightsBefore;
        skip("light in a point instancer");
      }
      symbols.push({ name: pp?.name ?? path, content: { parts: bucket.parts, groups: [], instances: bucket.instances, ...(bucket.lines.length ? { lines: bucket.lines } : {}), ...(bucket.points.length ? { points: bucket.points } : {}) } });
    }
    const pos = triplesOf(nums(inst.attrs.get("positions")));
    const quats = nums(inst.attrs.get("orientations"));
    const sizes = triplesOf(nums(inst.attrs.get("scales")));
    const which = nums(inst.attrs.get("protoIndices"));
    const ids = inst.attrs.has("ids") ? nums(inst.attrs.get("ids")) : null;
    const hidden = new Set(nums(inst.attrs.get("invisibleIds")));
    pos.forEach((q, i) => {
      if (hidden.has(ids ? ids[i] : i)) return;
      const k = which[i] ?? 0;
      if (!Number.isInteger(k) || k < 0 || k >= protos.length) {
        skip("instance with no prototype");
        return;
      }
      let world = mul(m, translate(q[0], q[1], q[2]));
      if (quats.length >= 4 * (i + 1)) world = mul(world, orient(quats.slice(4 * i, 4 * i + 4)));
      if (sizes.length > i) world = mul(world, scale(sizes[i][0], sizes[i][1], sizes[i][2]));
      here.instances.push({ symbol: base + k, matrix: placementOf(rowMajor(world)), ...(group ? { group } : {}) });
    });
  };

  /**
   * A prim with what it references: the variant each set selects comes in first; then each prim of this file, or of
   * another file, that it names, itself with what it references (`inside` holds the ones being read, so a loop ends),
   * with the prim's own attributes over it; and where the paths in it are looked up.
   */
  const composed = (p0: Prim, scope: Scope, inside: ReadonlySet<Prim>): { body: Prim; scope: Scope } => {
    const p = withVariants(p0);
    let body = p;
    let where = scope;
    for (const r of [...refsOf(p.meta.get("references")), ...refsOf(p.meta.get("payload"))]) {
      let target: Prim | undefined;
      let from = where;
      if (r.asset) {
        const layer = layerNamed(r.asset);
        if (!layer) {
          skip("reference to another file");
          if (!missing.includes(r.asset)) missing.push(r.asset);
          continue;
        }
        const want = r.path ?? layer.defaultPrim;
        target = want ? layer.index.get(keyOf(want)) : undefined;
        from = scopeOf(layer.index, where);
      } else if (r.path) target = scope.get(keyOf(r.path));
      if (!target || inside.has(target) || inside.size >= MAX_REFERENCES) continue;
      const t = composed(target, from, new Set(inside).add(target));
      body = { ...t.body, name: p.name, meta: body.meta, attrs: new Map([...t.body.attrs, ...body.attrs]), children: [...t.body.children, ...body.children] };
      where = t.scope;
    }
    return { body, scope: where };
  };

  // the faces the file's subdivision surfaces may still have
  let room = SMOOTH_MAX_FACES;

  /**
   * A mesh that says `subdivisionScheme = "catmullClark"`, subdivided: its faces' corners, their texture coordinates
   * and, for each face of the mesh, the faces made from it; null for any other mesh, or past the file's face budget.
   * USD's default scheme is catmullClark too, but a mesh that only leaves the attribute out is taken for the polygons
   * it lists, since a box from an exporter that leaves it out would come in as a ball. USD names no level: 2.
   */
  const smoothed = (body: Prim, pts: readonly number[], idx: readonly number[], counts: readonly number[], polys: readonly number[][], uvAll: number[][] | null): { polys: number[][]; uvs: number[][] | null; pieces: number[][] } | null => {
    if (body.attrs.get("subdivisionScheme") !== "catmullClark") return null;
    // the faces that are whole, each a ring of point numbers
    const of: number[] = [];
    const faces: number[][] = [];
    let at = 0;
    for (let f = 0; f < counts.length; f++) {
      const ring = polys[f].length ? idx.slice(at, at + counts[f]) : [];
      at += counts[f];
      if (!Number.isInteger(counts[f]) || !ring.length || !ring.every((v) => Number.isInteger(v) && v >= 0)) continue;
      of.push(f);
      faces.push(ring);
    }
    if (!faces.length) return null;
    const sides = faces.reduce((n, f) => n + f.length, 0);
    const levels = smoothLevels(sides, 2, room);
    if (!levels) {
      skip("smooth mesh kept as its cage");
      return null;
    }
    room -= sides * 4 ** (levels - 1);
    const points: number[][] = [];
    for (let i = 0; i + 2 < pts.length; i += 3) points.push([pts[i], pts[i + 1], pts[i + 2]]);
    const fine = subdivideMesh(
      {
        points,
        faces,
        ...sharpRuns(nums(body.attrs.get("creaseIndices")), nums(body.attrs.get("creaseLengths")), nums(body.attrs.get("creaseSharpnesses")), nums(body.attrs.get("cornerIndices")), nums(body.attrs.get("cornerSharpnesses"))),
        keepCorners: body.attrs.get("interpolateBoundary") !== "edgeOnly",
        uvs: uvAll ? of.map((f) => uvAll[f]) : null,
      },
      levels,
    );
    const pieces: number[][] = counts.map(() => []);
    fine.faces.forEach((_, k) => pieces[of[fine.from[k]]].push(k));
    return { polys: fine.faces.map((f) => f.flatMap((v) => [fine.points[v][0], fine.points[v][1], fine.points[v][2]])), uvs: fine.uvs as number[][] | null, pieces };
  };

  /** The meshes under `p` (at `path`), through `parent`'s transform, bound to `binding` unless they bind their own. */
  let walk: (p0: Prim, path: string, parent: Mat, binding: string | null, group: string, depth: number, seen: ReadonlySet<Prim>) => void = () => undefined;
  walk = (p0, path, parent, binding, group, depth, seen) => {
    if (p0.spec !== "def" || p0.meta.get("active") === false || seen.has(p0)) return;
    const outer = byPath;
    const { body, scope } = composed(p0, byPath, new Set([p0]));
    byPath = scope;
    try {
      const visible = body.attrs.get("visibility") !== "invisible" && body.attrs.get("purpose") !== "guide" && body.attrs.get("purpose") !== "proxy";
      if (!visible) return;
      const { m: local, reset } = localTransform(body);
      const m = reset ? local : mul(parent, local);
      const bound = pathOf(body.attrs.get("material:binding")) ?? binding;
      // the prim under the default one (a layer) groups what it holds
      const g = depth === 1 && body.children.length > 0 ? body.name : group;
      const kind = Object.prototype.hasOwnProperty.call(SKIPPED_TYPES, body.type) ? SKIPPED_TYPES[body.type] : undefined;
      if (kind) skip(kind);
      else if (LIGHT_TYPES.has(body.type)) {
        const made = lightOf(body, m, skip);
        if (typeof made === "string") skip(made);
        else lights.push(g ? { ...made, tag: g } : made);
      } else if (PRIMITIVES.has(body.type)) {
        const polys = primitiveFaces(body);
        if (polys) addPart(body.name, polys, m, surfaceOf(bound), displayColour(body), g, false);
      } else if (body.type === "NurbsPatch") {
        const made = nurbsPatchFaces(body);
        if (typeof made === "string") skip(made);
        else addPart(body.name, made, m, surfaceOf(bound), displayColour(body), g, false);
      } else if (body.type === "Mesh") {
        const pts = nums(body.attrs.get("points"));
        const counts = nums(body.attrs.get("faceVertexCounts"));
        const idx = nums(body.attrs.get("faceVertexIndices"));
        let polys: number[][] = [];
        let at = 0;
        for (const c of counts) {
          const f: number[] = [];
          let whole = c >= 3;
          // a face with a point missing is left out: a damaged count of billions ends at its first, not at the longest array there is
          for (let k = 0; whole && k < c; k++) {
            const v = idx[at + k];
            const [x, y, z] = [pts[v * 3], pts[v * 3 + 1], pts[v * 3 + 2]];
            whole = Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
            f.push(x, y, z);
          }
          at += c;
          polys.push(whole ? f : []);
        }
        // a skinned mesh's points are at its bind pose, which its geomBindTransform takes to the skeleton's space
        const geomBind = nums(body.attrs.get("primvars:skel:geomBindTransform"));
        const mm = geomBind.length === 16 ? mul(m, Float64Array.from(geomBind)) : m;
        const flip = body.attrs.get("orientation") === "leftHanded";
        let uvAll = faceUvs(body, counts, idx);
        // a subdivision surface comes in smoothed; a face's pieces stand for it from here on
        let pieces: number[][] | null = null;
        const fine = smoothed(body, pts, idx, counts, polys, uvAll);
        if (fine) ({ polys, uvs: uvAll, pieces } = fine);
        // faces a subset binds to a material of its own come in as parts of their own
        const taken = new Set<number>();
        for (const s of body.children) {
          if (s.type !== "GeomSubset" || s.attrs.get("familyName") !== "materialBind") continue;
          const sub = pathOf(s.attrs.get("material:binding"));
          const named = nums(s.attrs.get("indices"));
          const ids = (pieces ? named.flatMap((i) => pieces[i] ?? []) : named).filter((i) => polys[i]?.length && !taken.has(i));
          ids.forEach((i) => taken.add(i));
          const surface = surfaceOf(sub ?? bound);
          addPart(`${body.name}_${s.name}`, ids.map((i) => polys[i]), mm, surface, displayColour(body), g, flip, uvAll ? ids.map((i) => uvAll[i]) : undefined);
        }
        const rest = polys.map((_, i) => i).filter((i) => polys[i].length > 0 && !taken.has(i));
        addPart(body.name, rest.map((i) => polys[i]), mm, surfaceOf(bound), displayColour(body), g, flip, uvAll ? rest.map((i) => uvAll[i]) : undefined);
      } else if (body.type === "BasisCurves" || body.type === "NurbsCurves") curvesOf(body, m);
      else if (body.type === "Points") pointsOf(body, m);
      else if (body.type === "PointInstancer") instancerOf(body, m, bound, g, depth, seen);
      else if (body.type === "Skeleton") skip("skeleton");
      else if (body.type === "SkelAnimation") skip("animation");
      const next = new Set(seen).add(p0);
      // a point instancer's children are its prototypes, drawn only where it places them
      if (body.type !== "PointInstancer") for (const c of body.children) if (c.type !== "GeomSubset" && c.type !== "Material" && c.type !== "Shader") walk(c, `${path}/${c.name}`, m, bound, g, depth + 1, next);
    } finally {
      byPath = outer;
    }
  };
  const roots = defaultPrim && byPath.get(defaultPrim) ? [byPath.get(defaultPrim)!] : prims;
  for (const p of roots) walk(p, `/${p.name}`, identity(), null, "", 0, new Set());

  // the layer's own values, as one set; its sublayers are not composed, so each is counted
  const layerProperties: Property[] = [];
  for (const k of ["startTimeCode", "endTimeCode", "timeCodesPerSecond", "doc", "documentation", "comment"]) dictProps(meta.get(k), k, layerProperties);
  dictProps(meta.get("customLayerData"), "customLayerData", layerProperties);
  const subLayers = meta.get("subLayers");
  for (let i = 0; i < (Array.isArray(subLayers) ? subLayers.length : 0); i++) skip("sublayer");

  const hasTree = symbols.length > 0 || top.lines.length > 0 || top.points.length > 0 || top.instances.length > 0;
  const common = {
    skipped,
    metersPerUnit,
    upAxis: meta.get("upAxis") === "Z" ? ("Z" as const) : ("Y" as const),
    ...(textures.length > 0 ? { textures } : {}),
    ...(lights.length > 0 ? { lights } : {}),
    ...(tagList.length > 0 ? { tags: tagList } : {}),
    ...(layerProperties.length > 0 ? { layerSets: { "USD layer": layerProperties } } : {}),
    ...(missing.length > 0 ? { missingFiles: missing } : {}),
  };
  if (!hasTree) return { parts: top.parts, ...common };
  // curves, points and instances make a tree: the parts and instances at its top, its prototypes as symbols
  const node = treeTop(top.parts, top.instances);
  const tree: MeshTree = { symbols, top: { ...node, ...(top.lines.length ? { lines: top.lines } : {}), ...(top.points.length ? { points: top.points } : {}) } };
  return { parts: [], tree, ...common };
}

/** A .usd, .usda, .usdc or .usdz file's bytes as parts. */
export function parseUsd(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>): UsdFile {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    // a .usdz: its first USD file is the root layer, and the other files are the images it names
    const files = unzip(bytes);
    const root = [...files.keys()].find((k) => /\.usd[ac]?$/i.test(k));
    if (!root) throw new Error("the package holds no USD layer");
    return layerOf(files.get(root)!(), (name) => files.get(name)?.());
  }
  // the other files the picks gave: a reference names one by its file name (or its path beside this file), found by name
  return layerOf(bytes, files ? (name) => fileNamed(files, name) : undefined);
}

/** The picked file a layer names: by its name as given (a leading "./" dropped), else by its base name without case. */
function fileNamed(files: ReadonlyMap<string, Uint8Array>, name: string): Uint8Array | undefined {
  const key = name.replace(/^\.\//, "");
  const exact = files.get(key);
  if (exact) return exact;
  const base = (key.split(/[\\/]/).pop() ?? "").toLowerCase();
  for (const [k, v] of files) if ((k.split(/[\\/]/).pop() ?? "").toLowerCase() === base) return v;
  return undefined;
}

/** One layer's bytes, binary or text, as parts; `asset` gives the bytes of the files it names. */
function layerOf(bytes: Uint8Array, asset: ((name: string) => Uint8Array | undefined) | undefined): UsdFile {
  const layer = parseLayer(bytes);
  return sceneOf(layer.meta, layer.prims, asset);
}
