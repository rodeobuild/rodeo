// VRML and X3D, the reading side (no DOM). parseVrml reads a VRML 1.0 file (#VRML V1.0 ascii), a VRML97 or
// X3D classic text file (#VRML V2.0 utf8, #X3D V3.x utf8, .wrl and .x3dv), or an X3D XML file (.x3d), gzipped
// or not, and walks its scene graph: each Shape's geometry is placed through the transforms above it, coloured
// by its material (or by its vertex or face colours) and textured by its image. An image, an Inline's file or an
// EXTERNPROTO's file is read from the files the caller passes beside the scene (its `siblings`, by base name);
// one that is not among them is left out and a warning says so. A VRML 1.0 ShapeHints that says CLOCKWISE turns
// its faces, as a `ccw FALSE` does in the newer forms. IndexedLineSet, LineSet and PointSet come in as the
// model's lines and points (its tree, z up, with the lines' and points' colours as classes). A PROTO's instances
// are expanded with their field values (the instance's, else the default), so the geometry in a prototype is
// drawn. Node kinds that give no geometry (lights, sensors, interpolators, viewpoints) are passed over silently;
// other kinds the walk meets are counted as skipped; ROUTE statements are dropped. X3D's UNIT length sets the
// millimetres per unit; VRML and X3D are metres and y up otherwise. X3D binary (.x3db) is refused.


import { child, crc32, deflate, gunzip, parseXml, pictureOf, type XmlNode } from "@rodeo.build/codecs";
import { decodeLatin1, type MeshModel, type MeshPart, type MeshTexture, type MeshTree, type MeshTreeNode, facesOf, type MeshPartDraft, flatPart, flatFaces } from "@rodeo.build/format";

/** A 4 × 4 matrix, row-major, applied to a column vector: p' = M · p. */
type M4 = number[];

/** A field's value: numbers, strings, a boolean, or the nodes it holds (a single node is a list of one). */
type Field = { t: "n"; v: number[] } | { t: "s"; v: string[] } | { t: "b"; v: boolean } | { t: "nodes"; v: VNode[] };

/** One node of a scene: its kind (the node type's name), its DEF name, and its fields by name. */
interface VNode {
  kind: string;
  def?: string;
  fields: Map<string, Field>;
}

/** Node kinds that give no geometry: passed over without a count. */
const SILENT = new Set([
  "Viewpoint",
  "OrthographicCamera",
  "PerspectiveCamera",
  "NavigationInfo",
  "Background",
  "TextureBackground",
  "Fog",
  "WorldInfo",
  "Script",
  "DirectionalLight",
  "PointLight",
  "SpotLight",
  "Sound",
  "AudioClip",
  "MetadataString",
  "MetadataFloat",
  "MetadataInteger",
  "MetadataDouble",
  "MetadataSet",
  "ShapeHints",
  "NormalBinding",
  "MaterialBinding",
  "Normal",
  "FontStyle",
  "Info",
  "Label",
  "Camera",
  "Environment",
  "Viewport",
  "Layer",
]);
const SILENT_SUFFIX = /(Sensor|Interpolator|Light)$/;

/** Faces the walk keeps at most, so a file that instances a large model many times is cut short, not run out of memory. */
const FACE_LIMIT = 3_000_000;
/** How many nodes deep the walk goes before it stops. */
const MAX_DEPTH = 200;
/** Segments round a Sphere, Cylinder or Cone (the primitives are tessellated). */
const SEGMENTS = 24;
/** Rings from pole to pole on a Sphere. */
const RINGS = 12;
/** Lines (polylines) and points the walk keeps at most, as FACE_LIMIT does for faces. */
const LINE_LIMIT = 500_000;
const POINT_LIMIT = 1_000_000;
/** How many files deep an Inline or an EXTERNPROTO may take the reader, and how deep a PROTO may call itself. */
const MAX_FILE_DEPTH = 8;
const MAX_PROTO_DEPTH = 16;
/** The most tokens PROTO instances may read in all, and the bytes of Inline and EXTERNPROTO files, for one file. */
const EXPAND_LIMIT = 50_000_000;
const READ_LIMIT = 256 * 1024 * 1024;
/** The most nodes the walk may visit in all (a USE shares its node, so a scene can reach one many times). */
const VISIT_LIMIT = 50_000_000;
/** The most grid points an Extrusion may have (its sides are two faces a grid point, and the faces past FACE_LIMIT are cut). */
const EXTRUSION_LIMIT = 2_000_000;

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const HEX = /^[+-]?0x[0-9a-fA-F]+$/;
const DATA_IMAGE = /^data:image\/(png|jpeg);base64,([\s\S]*)$/;

// ---- matrices (column vectors, row-major storage) ----

const I4 = (): M4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul(a: M4, b: M4): M4 {
  const out = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
      out[r * 4 + c] = s;
    }
  return out;
}

function transM(x: number, y: number, z: number): M4 {
  return [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
}

function scaleM(x: number, y: number, z: number): M4 {
  return [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
}

/** A rotation of `angle` radians about the axis (x, y, z), by Rodrigues' formula (identity for a zero axis). */
function rotM(x: number, y: number, z: number, angle: number): M4 {
  const len = Math.hypot(x, y, z);
  if (len < 1e-12 || angle === 0) return I4();
  const ax = x / len;
  const ay = y / len;
  const az = z / len;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [t * ax * ax + c, t * ax * ay - s * az, t * ax * az + s * ay, 0, t * ax * ay + s * az, t * ay * ay + c, t * ay * az - s * ax, 0, t * ax * az - s * ay, t * ay * az + s * ax, t * az * az + c, 0, 0, 0, 0, 1];
}

/** A point through a matrix. */
function at(m: M4, x: number, y: number, z: number): [number, number, number] {
  return [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];
}

/** The determinant of a matrix's 3 × 3 part: negative when it mirrors, so its faces' winding is turned. */
function det3(m: M4): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

/**
 * A VRML transform: T · C · R · SR · S · SR⁻¹ · C⁻¹, from its translation, centre, rotation (axis and angle),
 * scale orientation and scale, composed as the specification has them.
 */
function composeM(t: number[], c: number[], r: number[], so: number[], s: number[]): M4 {
  const rot = rotM(r[0] ?? 0, r[1] ?? 0, r[2] ?? 0, r[3] ?? 0);
  const sor = rotM(so[0] ?? 0, so[1] ?? 0, so[2] ?? 0, so[3] ?? 0);
  const sorInv = rotM(so[0] ?? 0, so[1] ?? 0, so[2] ?? 0, -(so[3] ?? 0));
  const cx = c[0] ?? 0;
  const cy = c[1] ?? 0;
  const cz = c[2] ?? 0;
  let m = transM(t[0] ?? 0, t[1] ?? 0, t[2] ?? 0);
  m = mul(m, transM(cx, cy, cz));
  m = mul(m, rot);
  m = mul(m, sor);
  m = mul(m, scaleM(s[0] ?? 1, s[1] ?? 1, s[2] ?? 1));
  m = mul(m, sorInv);
  return mul(m, transM(-cx, -cy, -cz));
}

// ---- fields ----

const nodesOf = (n: VNode, f: string): VNode[] => {
  const x = n.fields.get(f);
  return x?.t === "nodes" ? x.v : [];
};
const nodeOf = (n: VNode, f: string): VNode | undefined => nodesOf(n, f)[0];
const nums = (n: VNode, f: string): number[] => {
  const x = n.fields.get(f);
  return x?.t === "n" ? x.v : [];
};
const num1 = (n: VNode, f: string, d: number): number => {
  const v = nums(n, f);
  return v.length ? v[0] : d;
};
const strs = (n: VNode, f: string): string[] => {
  const x = n.fields.get(f);
  return x?.t === "s" ? x.v : [];
};
const flag = (n: VNode, f: string, d: boolean): boolean => {
  const x = n.fields.get(f);
  if (!x) return d;
  if (x.t === "b") return x.v;
  if (x.t === "n" && x.v.length) return x.v[0] !== 0;
  if (x.t === "s" && x.v.length) return x.v[0] === "TRUE" || x.v[0] === "true";
  return d;
};
/** The children a grouping node holds (X3D's and VRML97's `children`). */
const childrenOf = (n: VNode): VNode[] => nodesOf(n, "children");

// ---- tokens ----

interface Tok {
  k: "p" | "s" | "n" | "i";
  v: string | number;
  line: number;
}

/** The tokens of classic VRML97, X3D and VRML 1.0 text: punctuation, quoted strings, numbers (decimal and hex) and words. */
function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  let line = 1;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === "\n") {
      line++;
      i++;
    } else if (c === " " || c === "\t" || c === "\r" || c === ",") {
      i++;
    } else if (c === "#") {
      while (i < n && text[i] !== "\n") i++;
    } else if (c === "{" || c === "}" || c === "[" || c === "]" || c === ":") {
      out.push({ k: "p", v: c, line });
      i++;
    } else if (c === '"') {
      let s = "";
      i++;
      while (i < n && text[i] !== '"') {
        if (text[i] === "\\" && i + 1 < n) {
          i++;
          s += text[i];
        } else {
          if (text[i] === "\n") line++;
          s += text[i];
        }
        i++;
      }
      i++;
      out.push({ k: "s", v: s, line });
    } else {
      let j = i;
      while (j < n && !" \t\r\n,{}[]\"#:".includes(text[j])) j++;
      const w = text.slice(i, j);
      i = j;
      if (NUMBER.test(w) || HEX.test(w)) out.push({ k: "n", v: Number(w), line });
      else out.push({ k: "i", v: w, line });
    }
  }
  return out;
}

/** One interface field of a PROTO: its kind (field, exposedField, eventIn, eventOut), type, name and default value. */
interface ProtoField {
  kind: string;
  type: string;
  name: string;
  value: Field;
}

/** A PROTO: its interface, and its body kept as tokens, which each instance reads again with the instance's field values. */
interface ProtoDef {
  name: string;
  fields: ProtoField[];
  body: Tok[];
}

/**
 * What one file's classic readers share: its DEF names, PROTO definitions and warnings; the files beside it; how
 * deep its files nest; how deep a PROTO's instances nest; and the field values an IS reads inside a PROTO body.
 */
interface Shared {
  defs: Map<string, VNode>;
  protos: Map<string, ProtoDef>;
  warnings: string[];
  files: ReadonlyMap<string, Uint8Array> | undefined;
  fileDepth: number;
  depth: number;
  env: Map<string, Field> | null;
  budget: Budget;
}

/** What one parse has spent, shared by every file it reads: PROTO tokens expanded and Inline and EXTERNPROTO bytes read. */
interface Budget {
  expanded: number;
  read: number;
}

function newShared(files: ReadonlyMap<string, Uint8Array> | undefined, fileDepth: number, budget: Budget): Shared {
  return { defs: new Map(), protos: new Map(), warnings: [], files, fileDepth, depth: 0, env: null, budget };
}

/** The base name of a URL (its last path part, without a `#fragment`, in lower case). */
function baseName(url: string): string {
  return (url.trim().replace(/^["']|["']$/g, "").split("#")[0].split(/[\\/]/).pop() ?? "").toLowerCase();
}

/** The bytes of the file beside the scene that a URL names (by base name), or undefined when none is in the import. */
function siblingOf(files: ReadonlyMap<string, Uint8Array> | undefined, url: string): Uint8Array | undefined {
  if (!files || /:\/\//.test(url)) return undefined;
  const name = baseName(url);
  return name ? files.get(name) : undefined;
}

/**
 * The interface kinds that carry a value (VRML97's field and exposedField, and X3D's classic inputOutput and
 * initializeOnly); the others are events, which have none.
 */
const FIELD_KINDS = new Set(["field", "exposedField", "inputOutput", "initializeOnly"]);

/** The value a field of this type has when an instance does not give it. */
function defaultOf(type: string): Field {
  if (type === "SFNode" || type === "MFNode") return { t: "nodes", v: [] };
  if (type === "SFString" || type === "MFString") return { t: "s", v: [] };
  if (type === "SFBool") return { t: "b", v: false };
  return { t: "n", v: [] };
}

/** Reads classic text into the scene's top-level nodes, with its DEF names, PROTO definitions and UNIT statement. */
class ClassicReader {
  private at = 0;
  readonly defs: Map<string, VNode>;
  readonly protos: Map<string, ProtoDef>;
  readonly warnings: string[];
  /** millimetres per unit, when the file gives an X3D UNIT length */
  unitMm: number | null = null;

  constructor(private readonly t: Tok[], private readonly shared: Shared) {
    this.defs = shared.defs;
    this.protos = shared.protos;
    this.warnings = shared.warnings;
  }

  private isP(c: string, o = 0): boolean {
    const x = this.t[this.at + o];
    return !!x && x.k === "p" && x.v === c;
  }

  private word(): string {
    const x = this.t[this.at++];
    return x ? String(x.v) : "";
  }

  /** whether the token `o` ahead starts a node: DEF, USE, or a type name followed by its brace */
  private startsNode(o = 0): boolean {
    const x = this.t[this.at + o];
    if (!x || x.k !== "i") return false;
    if (x.v === "DEF" || x.v === "USE") return true;
    return this.isP("{", o + 1);
  }

  /** the tokens on the line the current token is on, consumed (a header statement, a ROUTE) */
  private lineTokens(): Tok[] {
    const line = this.t[this.at].line;
    const out: Tok[] = [];
    while (this.at < this.t.length && this.t[this.at].line === line && !this.isP("{") && !this.isP("}")) out.push(this.t[this.at++]);
    return out;
  }

  /**
   * A PROTO or EXTERNPROTO statement: its name and interface, and its body (kept as tokens for each instance to read).
   * An EXTERNPROTO's definition is taken from the first of its files beside the scene that has one of that name.
   */
  private protoDef(): void {
    const external = this.t[this.at].v === "EXTERNPROTO";
    this.at++;
    const name = this.word();
    const fields: ProtoField[] = [];
    if (this.isP("[")) {
      this.at++;
      while (this.at < this.t.length && !this.isP("]")) {
        const kind = this.word();
        const type = this.word();
        const fieldName = this.word();
        // a PROTO's field has its default; an EXTERNPROTO's interface gives none (its file has them)
        const value = !external && FIELD_KINDS.has(kind) ? this.value() : undefined;
        fields.push({ kind, type, name: fieldName, value: value ?? defaultOf(type) });
      }
      this.at++;
    }
    if (external) {
      const urls: string[] = [];
      if (this.t[this.at]?.k === "s") urls.push(String(this.t[this.at++].v));
      else if (this.isP("[")) {
        this.at++;
        while (this.at < this.t.length && !this.isP("]")) {
          const y = this.t[this.at++];
          if (y.k === "s") urls.push(String(y.v));
        }
        this.at++;
      }
      this.externalProto(name, urls);
      return;
    }
    if (!this.isP("{")) {
      this.warnings.push(`PROTO ${name} has no body`);
      return;
    }
    // the body runs to the brace that closes the one it opens
    const from = this.at + 1;
    let to = from;
    let depth = 0;
    for (let i = this.at; i < this.t.length; i++) {
      const x = this.t[i];
      if (x.k !== "p") continue;
      if (x.v === "{") depth++;
      else if (x.v === "}") {
        depth--;
        if (depth === 0) {
          to = i;
          break;
        }
      }
    }
    this.protos.set(name, { name, fields, body: this.t.slice(from, to) });
    this.at = to + 1;
  }

  /** An EXTERNPROTO's definition, read from the first file beside the scene (of its URLs) that holds a PROTO of its name. */
  private externalProto(name: string, urls: string[]): void {
    for (const url of urls) {
      const bytes = siblingOf(this.shared.files, url);
      if (!bytes) continue;
      if (this.shared.budget.read + bytes.length > READ_LIMIT) {
        this.warnings.push(`EXTERNPROTO ${name} is in ${url}, which is not read: more than ${READ_LIMIT / 1024 / 1024} MB of files are read already`);
        return;
      }
      this.shared.budget.read += bytes.length;
      try {
        const found = readScene(bytes, this.shared.files, this.shared.fileDepth + 1, this.shared.budget).protos.get(name);
        if (found) {
          this.protos.set(name, found);
          return;
        }
      } catch (e) {
        this.warnings.push(`EXTERNPROTO ${name} is in ${url}, which is not read: ${e instanceof Error ? e.message : "it is not VRML or X3D"}`);
        return;
      }
    }
    this.warnings.push(`EXTERNPROTO ${name} is not in the import (pick or drop its file with the scene to read it): its instances are counted as skipped`);
  }

  /**
   * An instance of a PROTO: its body read again, where an IS names an interface field, with that field's value (the
   * instance's own, else its default). Its DEF, when it has one, names the root node the body gives.
   */
  private instance(proto: ProtoDef, fields: Map<string, Field>, def: string | undefined): VNode | undefined {
    if (this.shared.depth >= MAX_PROTO_DEPTH) {
      this.warnings.push(`PROTO ${proto.name} is nested more than ${MAX_PROTO_DEPTH} deep (or calls itself): this instance is left out`);
      return undefined;
    }
    if (this.shared.budget.expanded + proto.body.length > EXPAND_LIMIT) {
      if (!this.warnings.some((w) => w.startsWith("PROTO expansion"))) this.warnings.push(`PROTO expansion is cut past ${EXPAND_LIMIT} tokens: the rest of its instances are left out`);
      return undefined;
    }
    this.shared.budget.expanded += proto.body.length;
    const env = new Map<string, Field>();
    for (const f of proto.fields) if (FIELD_KINDS.has(f.kind)) env.set(f.name, fields.get(f.name) ?? f.value);
    const root = new ClassicReader(proto.body, { ...this.shared, env, depth: this.shared.depth + 1 }).scene()[0];
    if (!root) {
      this.warnings.push(`PROTO ${proto.name} has no node in its body`);
      return undefined;
    }
    if (def === undefined) return root;
    const named: VNode = { ...root, def };
    this.defs.set(def, named);
    return named;
  }

  /** the scene's top-level nodes; PROTO and EXTERNPROTO definitions are skipped */
  scene(): VNode[] {
    const top: VNode[] = [];
    while (this.at < this.t.length) {
      const x = this.t[this.at];
      if (x.k === "i" && (x.v === "PROTO" || x.v === "EXTERNPROTO")) {
        this.protoDef();
      } else if (x.k === "i" && x.v === "UNIT") {
        const toks = this.lineTokens();
        const category = String(toks[1]?.v ?? "");
        const factor = toks[3]?.k === "n" ? (toks[3].v as number) : null;
        if (category === "length" && factor !== null) this.unitMm = factor * 1000;
      } else if (x.k === "i" && ["PROFILE", "COMPONENT", "META", "EXPORT", "IMPORT", "ROUTE"].includes(String(x.v))) {
        this.lineTokens();
      } else if (this.startsNode()) {
        const c = this.node();
        if (c) top.push(c);
      } else {
        this.warnings.push(`unexpected ${String(x.v)} at the top of the file`);
        this.at++;
      }
    }
    return top;
  }

  /** a node: `DEF name Type { … }`, `USE name`, or `Type { … }` */
  private node(): VNode | undefined {
    const x = this.t[this.at++];
    if (x.v === "USE") {
      const name = this.word();
      const found = this.defs.get(name);
      if (!found) this.warnings.push(`USE ${name} has no DEF before it in the file`);
      return found;
    }
    let def: string | undefined;
    let kind = String(x.v);
    if (x.v === "DEF") {
      def = this.word();
      kind = this.word();
    }
    if (!this.isP("{")) {
      this.warnings.push(`${kind} has no body`);
      return undefined;
    }
    this.at++;
    const fields = new Map<string, Field>();
    this.body(fields);
    const proto = this.protos.get(kind);
    if (proto) return this.instance(proto, fields, def);
    const n: VNode = def !== undefined ? { kind, def, fields } : { kind, fields };
    if (def !== undefined) this.defs.set(def, n);
    return n;
  }

  /** a node's fields and child nodes, up to its closing brace; a child node without a field name goes to `children` */
  private body(fields: Map<string, Field>): void {
    while (this.at < this.t.length && !this.isP("}")) {
      const x = this.t[this.at];
      if (x.k === "i" && (x.v === "ROUTE" || x.v === "IS")) {
        this.lineTokens();
      } else if (x.k === "i" && (x.v === "PROTO" || x.v === "EXTERNPROTO")) {
        this.protoDef();
      } else if (this.startsNode()) {
        const c = this.node();
        if (c) {
          const prev = fields.get("children");
          if (prev?.t === "nodes") prev.v.push(c);
          else fields.set("children", { t: "nodes", v: [c] });
        }
      } else if (x.k === "i" && /^[a-z]/.test(String(x.v))) {
        this.at++;
        const v = this.value();
        if (v) fields.set(String(x.v), v);
      } else {
        this.warnings.push(`unexpected ${String(x.v)} inside a node`);
        this.at++;
      }
    }
    this.at++;
  }

  /** a field's value: a list, a node, a run of numbers or strings, a boolean or an enumeration */
  private value(): Field | undefined {
    const x = this.t[this.at];
    if (!x) return undefined;
    if (x.k === "p" && x.v === "[") {
      this.at++;
      const nodes: VNode[] = [];
      const ns: number[] = [];
      const ss: string[] = [];
      while (this.at < this.t.length && !this.isP("]") && !this.isP("}")) {
        if (this.startsNode()) {
          const c = this.node();
          if (c) nodes.push(c);
        } else {
          const y = this.t[this.at++];
          if (y.k === "n") ns.push(y.v as number);
          else if (y.k === "s" || y.k === "i") ss.push(String(y.v));
        }
      }
      this.at++;
      if (nodes.length) return { t: "nodes", v: nodes };
      if (ss.length && !ns.length) return { t: "s", v: ss };
      return { t: "n", v: ns };
    }
    if (this.startsNode()) {
      const c = this.node();
      return { t: "nodes", v: c ? [c] : [] };
    }
    if (x.k === "n") {
      const ns: number[] = [];
      while (this.t[this.at]?.k === "n") ns.push(this.t[this.at++].v as number);
      return { t: "n", v: ns };
    }
    if (x.k === "s") {
      const ss: string[] = [];
      while (this.t[this.at]?.k === "s") ss.push(String(this.t[this.at++].v));
      return { t: "s", v: ss };
    }
    if (x.k === "i" && x.v === "NULL") {
      this.at++;
      return { t: "nodes", v: [] };
    }
    if (x.k === "i" && (x.v === "TRUE" || x.v === "FALSE")) {
      this.at++;
      return { t: "b", v: x.v === "TRUE" };
    }
    if (x.k === "i" && x.v === "IS") {
      // a PROTO connection (IS): the interface field it names, as this instance gives it (nothing outside a PROTO body)
      const target = String(this.t[this.at + 1]?.v ?? "");
      this.at += 2;
      return this.shared.env?.get(target);
    }
    this.at++;
    return { t: "s", v: [String(x.v)] };
  }
}

// ---- XML (X3D's XML encoding) ----

/** The fields whose attribute values are strings even when they look like numbers. */
const STRING_ATTR = new Set(["url", "string", "description", "name", "type", "language", "filename", "key", "title"]);
/** The element names that are not nodes: the header, the routes and the prototype bodies. */
const NOT_NODE = new Set(["head", "meta", "component", "unit", "ROUTE", "IS", "connect", "ProtoDeclare", "ExternProtoDeclare", "ProtoInterface", "ProtoBody", "field", "fieldValue", "Scene", "X3D"]);
const TEXTURE_KIND = /^(ImageTexture|PixelTexture|MovieTexture|MultiTexture)$/;
/** The field a geometry's child element goes into, by the element's name. */
const GEOMETRY_FIELD: Record<string, string> = { Coordinate: "coord", CoordinateDouble: "coord", Normal: "normal", TextureCoordinate: "texCoord", Color: "color", ColorRGBA: "color" };

/** The field an XML child element goes into under its parent: the one the classic syntax names for it. */
function containerFor(parent: string, kind: string): string {
  if (parent === "Appearance") {
    if (kind === "TextureTransform") return "textureTransform";
    if (TEXTURE_KIND.test(kind)) return "texture";
    // a material is a Material (or one of its X3D kinds); other children (LineProperties, FillProperties) keep their own field
    if (/Material$/.test(kind)) return "material";
    return kind.charAt(0).toLowerCase() + kind.slice(1);
  }
  if (parent === "Shape") return kind === "Appearance" ? "appearance" : "geometry";
  return Object.hasOwn(GEOMETRY_FIELD, kind) ? GEOMETRY_FIELD[kind] : "children";
}

/** An XML attribute's value as a field: quoted strings, a boolean, numbers, or one string. */
function attrField(name: string, value: string): Field {
  if (/^\s*["']/.test(value) || STRING_ATTR.has(name)) {
    const out: string[] = [];
    const re = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g;
    for (let m = re.exec(value); m; m = re.exec(value)) out.push(m[1] ?? m[2] ?? "");
    return { t: "s", v: out.length ? out : [value] };
  }
  const t = value.trim();
  if (t === "true" || t === "false") return { t: "b", v: t === "true" };
  const parts = t.split(/[\s,]+/).filter((p) => p.length);
  if (parts.length && parts.every((p) => NUMBER.test(p) || HEX.test(p))) return { t: "n", v: parts.map(Number) };
  return { t: "s", v: [value] };
}

function pushNode(fields: Map<string, Field>, name: string, n: VNode): void {
  const prev = fields.get(name);
  if (prev?.t === "nodes") prev.v.push(n);
  else fields.set(name, { t: "nodes", v: [n] });
}

/** An XML element as a node: its attributes as fields, its element children as nodes under their fields. */
function nodeFromXml(el: XmlNode, defs: Map<string, VNode>, warnings: string[]): VNode | undefined {
  if (el.attrs.USE !== undefined) {
    const found = defs.get(el.attrs.USE);
    if (!found) warnings.push(`USE ${el.attrs.USE} has no DEF before it in the file`);
    return found;
  }
  const fields = new Map<string, Field>();
  for (const [k, v] of Object.entries(el.attrs)) {
    if (k === "DEF" || k === "containerField" || k.startsWith("xmlns") || k.startsWith("xsd") || k.startsWith("xsi")) continue;
    fields.set(k, attrField(k, v));
  }
  for (const c of el.children) {
    if (c.name === "ProtoInstance") {
      // a PROTO instance is a node of the name it was declared with: counted as skipped when the walk meets it
      pushNode(fields, c.attrs.containerField ?? "children", { kind: c.attrs.name ?? "ProtoInstance", fields: new Map() });
      continue;
    }
    if (NOT_NODE.has(c.name)) continue;
    const made = nodeFromXml(c, defs, warnings);
    if (made) pushNode(fields, c.attrs.containerField ?? containerFor(el.name, c.name), made);
  }
  const n: VNode = { kind: el.name, fields };
  if (el.attrs.DEF !== undefined) {
    n.def = el.attrs.DEF;
    defs.set(el.attrs.DEF, n);
  }
  return n;
}

// ---- geometry ----

/** One polygon: its corners as indices into its geometry's points, its (u, v) per corner, and a colour of its own. */
interface Poly {
  v: number[];
  uv?: number[];
  rgb?: [number, number, number];
}

/** A geometry: its points (x, y, z flat, in the node's own units) and its polygons. */
interface Geo {
  pts: number[];
  polys: Poly[];
}

/** What a Shape's appearance gives its faces. */
interface Look {
  rgb?: [number, number, number];
  opacity?: number;
  texture?: number;
  /** the texture transform: centre, scale, rotation about the centre in radians, translation */
  tt?: { c: [number, number]; s: [number, number]; r: number; t: [number, number] };
}

/** Splits a flat index list at its -1 separators into polygons, the indices as they are. */
function splitAt(flat: number[]): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  for (const v of flat) {
    if (v < 0) {
      if (cur.length) out.push(cur);
      cur = [];
    } else cur.push(v);
  }
  if (cur.length) out.push(cur);
  return out;
}

function chunk(flat: number[], n: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i + n <= flat.length; i += n) out.push(flat.slice(i, i + n));
  return out;
}

/** A triangle strip's triangles, alternating so that they keep one winding. */
function stripTris(s: number[]): number[][] {
  const out: number[][] = [];
  for (let k = 2; k < s.length; k++) out.push(k % 2 === 0 ? [s[k - 2], s[k - 1], s[k]] : [s[k - 1], s[k - 2], s[k]]);
  return out;
}

/** A triangle fan's triangles, from its first corner. */
function fanTris(s: number[]): number[][] {
  const out: number[][] = [];
  for (let k = 2; k < s.length; k++) out.push([s[0], s[k - 1], s[k]]);
  return out;
}

/** The average of the colours at the given indices (stride 3 or 4 channels), or undefined when there is none. */
function averageRgb(colours: number[], stride: number, idx: number[]): [number, number, number] | undefined {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (const i of idx) {
    const a = i * stride;
    if (i < 0 || a + 2 >= colours.length) continue;
    r += colours[a];
    g += colours[a + 1];
    b += colours[a + 2];
    n++;
  }
  return n ? [r / n, g / n, b / n] : undefined;
}

/** The (u, v) pairs of a polygon in reverse corner order. */
function reversePairs(a: number[]): number[] {
  const out: number[] = [];
  for (let i = a.length - 2; i >= 0; i -= 2) out.push(a[i], a[i + 1]);
  return out;
}

/** The mesh geometries of the indexed and triangle and quad node kinds. */
function meshGeometry(b: Build, node: VNode): Geo {
  const coord = nodeOf(node, "coord");
  const pts = coord ? nums(coord, "point") : [];
  const count = pts.length / 3;
  const kind = node.kind;
  // the polygons, each a list of point indices; an indexed face set's colour and texture indices run alongside them
  let polys: number[][];
  let colourIdx: number[][] | null = null;
  let texIdx: number[][] | null = null;
  if (kind === "IndexedFaceSet") {
    polys = splitAt(nums(node, "coordIndex"));
    const ci = nums(node, "colorIndex");
    if (ci.length) colourIdx = splitAt(ci);
    const ti = nums(node, "texCoordIndex");
    if (ti.length) texIdx = splitAt(ti);
  } else if (kind === "IndexedTriangleSet") polys = chunk(nums(node, "index"), 3);
  else if (kind === "IndexedQuadSet") polys = chunk(nums(node, "index"), 4);
  else if (kind === "IndexedTriangleStripSet") polys = splitAt(nums(node, "index")).flatMap(stripTris);
  else if (kind === "IndexedTriangleFanSet") polys = splitAt(nums(node, "index")).flatMap(fanTris);
  else if (kind === "TriangleSet") polys = chunk(Array.from({ length: count }, (_, i) => i), 3);
  else if (kind === "QuadSet") polys = chunk(Array.from({ length: count }, (_, i) => i), 4);
  else {
    // the points run in order, cut into strips or fans by the count each one takes
    const counts = nums(node, kind === "TriangleStripSet" ? "stripCount" : "fanCount");
    let at = 0;
    polys = [];
    for (const c of counts) {
      // a run takes c points (a whole number, else none); one that starts off the points, or runs past them, is
      // counted as bad faces (a triangle each) and not built, so a count can't make the reader run out of memory
      const n = Number.isInteger(c) && c > 0 ? c : 0;
      if (n >= 3 && !(Number.isInteger(at) && at >= 0 && at + n - 1 < count)) {
        b.skip("bad face", n - 2);
      } else {
        const run = Array.from({ length: n }, (_, i) => at + i);
        for (const t of kind === "TriangleStripSet" ? stripTris(run) : fanTris(run)) polys.push(t);
      }
      at += c;
    }
  }

  // the colours: per vertex (the corner's point, or the colour index beside it) or per face
  const colNode = nodeOf(node, "color");
  const colours = colNode ? nums(colNode, "color") : [];
  const stride = colNode?.kind === "ColorRGBA" ? 4 : 3;
  const perVertex = flag(node, "colorPerVertex", true);
  const texNode = nodeOf(node, "texCoord");
  const uvs = texNode ? nums(texNode, "point") : [];
  const ccw = flag(node, "ccw", true);
  const faceIdx = kind === "IndexedFaceSet" ? nums(node, "colorIndex") : [];

  let skipped = 0;
  const out: Poly[] = [];
  polys.forEach((corners, p) => {
    if (corners.length < 3 || corners.some((v) => !(v >= 0 && v < count))) {
      skipped++;
      return;
    }
    const poly: Poly = { v: ccw ? corners : [...corners].reverse() };
    if (colours.length) {
      if (perVertex) {
        const rgb = averageRgb(colours, stride, colourIdx ? colourIdx[p] ?? corners : corners);
        if (rgb) poly.rgb = rgb;
      } else {
        const rgb = averageRgb(colours, stride, [faceIdx.length ? faceIdx[p] ?? 0 : p]);
        if (rgb) poly.rgb = rgb;
      }
    }
    if (uvs.length) {
      const ti = texIdx ? texIdx[p] ?? corners : corners;
      const pairs: number[] = [];
      for (const i of ti) {
        const a = Number.isInteger(i) && i >= 0 && 2 * i + 1 < uvs.length ? 2 * i : -1;
        pairs.push(a >= 0 ? uvs[a] : 0, a >= 0 ? uvs[a + 1] : 0);
      }
      poly.uv = ccw ? pairs : reversePairs(pairs);
    }
    out.push(poly);
  });
  if (skipped) b.skip("bad face", skipped);
  return { pts, polys: out };
}

/** The points and triangles of a closed solid, built up by the caller. */
class Solid {
  readonly pts: number[] = [];
  readonly polys: Poly[] = [];

  point(x: number, y: number, z: number): number {
    this.pts.push(x, y, z);
    return this.pts.length / 3 - 1;
  }

  /** a quad, its corners in order, as triangles (a corner repeated, as at a pole, drops out) */
  quad(a: number, b: number, c: number, d: number, uv?: number[]): void {
    const corners: { i: number; uv: number[] }[] = [];
    [a, b, c, d].forEach((i, k) => {
      if (corners.length && corners[corners.length - 1].i === i) return;
      corners.push({ i, uv: uv ? [uv[2 * k], uv[2 * k + 1]] : [] });
    });
    while (corners.length > 1 && corners[corners.length - 1].i === corners[0].i) corners.pop();
    for (let k = 1; k + 1 < corners.length; k++) {
      const tri = [corners[0], corners[k], corners[k + 1]];
      this.polys.push({ v: tri.map((t) => t.i), ...(uv ? { uv: tri.flatMap((t) => t.uv) } : {}) });
    }
  }

  /** a triangle, with its (u, v) per corner when it is textured */
  tri(a: number, b: number, c: number, uv?: number[]): void {
    if (a !== b && b !== c && a !== c) this.polys.push({ v: [a, b, c], ...(uv ? { uv } : {}) });
  }

  /** The solid with each triangle turned outward, from its centre at the origin (every primitive is convex about it). */
  outward(): Geo {
    const p = this.pts;
    for (const poly of this.polys) {
      const [a, b, c] = poly.v;
      const ux = p[3 * b] - p[3 * a];
      const uy = p[3 * b + 1] - p[3 * a + 1];
      const uz = p[3 * b + 2] - p[3 * a + 2];
      const vx = p[3 * c] - p[3 * a];
      const vy = p[3 * c + 1] - p[3 * a + 1];
      const vz = p[3 * c + 2] - p[3 * a + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const gx = p[3 * a] + p[3 * b] + p[3 * c];
      const gy = p[3 * a + 1] + p[3 * b + 1] + p[3 * c + 1];
      const gz = p[3 * a + 2] + p[3 * b + 2] + p[3 * c + 2];
      if (nx * gx + ny * gy + nz * gz < 0) {
        poly.v.reverse();
        if (poly.uv) poly.uv = reversePairs(poly.uv);
      }
    }
    return { pts: this.pts, polys: this.polys };
  }
}

/** A box of sizes sx, sy, sz, centred at the origin, as twelve triangles; each face carries its own (u, v). */
function boxGeo(sx: number, sy: number, sz: number): Geo {
  const s = new Solid();
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;
  const P = [
    [-hx, -hy, -hz],
    [hx, -hy, -hz],
    [hx, hy, -hz],
    [-hx, hy, -hz],
    [-hx, -hy, hz],
    [hx, -hy, hz],
    [hx, hy, hz],
    [-hx, hy, hz],
  ].map(([x, y, z]) => s.point(x, y, z));
  const uv = [0, 0, 1, 0, 1, 1, 0, 1];
  s.quad(P[4], P[5], P[6], P[7], uv);
  s.quad(P[1], P[0], P[3], P[2], uv);
  s.quad(P[0], P[4], P[7], P[3], uv);
  s.quad(P[5], P[1], P[2], P[6], uv);
  s.quad(P[7], P[6], P[2], P[3], uv);
  s.quad(P[0], P[1], P[5], P[4], uv);
  return s.outward();
}

/** A sphere of radius r, centred at the origin, tessellated in rings of SEGMENTS. */
function sphereGeo(r: number): Geo {
  const s = new Solid();
  const top = s.point(0, r, 0);
  const bottom = s.point(0, -r, 0);
  // the rings' points follow the two poles, which are points 0 and 1
  for (let i = 1; i < RINGS; i++) {
    const phi = (Math.PI * i) / RINGS;
    for (let j = 0; j < SEGMENTS; j++) {
      const th = (2 * Math.PI * j) / SEGMENTS;
      s.point(r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
    }
  }
  const idx = (i: number, j: number): number => (i === 0 ? top : i === RINGS ? bottom : 2 + (i - 1) * SEGMENTS + (j % SEGMENTS));
  // (u, v): u round from the +x seam (the specification's seam is at the back), v from 1 at the top to 0 at the bottom
  const uOf = (j: number): number => j / SEGMENTS;
  const vOf = (i: number): number => 1 - i / RINGS;
  for (let i = 0; i < RINGS; i++)
    for (let j = 0; j < SEGMENTS; j++)
      s.quad(idx(i, j), idx(i, j + 1), idx(i + 1, j + 1), idx(i + 1, j), [uOf(j), vOf(i), uOf(j + 1), vOf(i), uOf(j + 1), vOf(i + 1), uOf(j), vOf(i + 1)]);
  return s.outward();
}

/** A cylinder of radius r and height h on the y axis, with its side, top and bottom as asked. */
function cylinderGeo(r: number, h: number, side: boolean, top: boolean, bottom: boolean): Geo {
  const s = new Solid();
  const low: number[] = [];
  const high: number[] = [];
  for (let j = 0; j < SEGMENTS; j++) {
    const a = (2 * Math.PI * j) / SEGMENTS;
    low.push(s.point(r * Math.cos(a), -h / 2, r * Math.sin(a)));
  }
  for (let j = 0; j < SEGMENTS; j++) {
    const a = (2 * Math.PI * j) / SEGMENTS;
    high.push(s.point(r * Math.cos(a), h / 2, r * Math.sin(a)));
  }
  const topCentre = s.point(0, h / 2, 0);
  const bottomCentre = s.point(0, -h / 2, 0);
  for (let j = 0; j < SEGMENTS; j++) {
    const k = (j + 1) % SEGMENTS;
    // the side's (u, v): u round the segments (unwrapped, so the last one ends at 1), v from the bottom to the top
    if (side) s.quad(low[j], low[k], high[k], high[j], [j / SEGMENTS, 0, (j + 1) / SEGMENTS, 0, (j + 1) / SEGMENTS, 1, j / SEGMENTS, 1]);
    if (top) s.tri(topCentre, high[j], high[k]);
    if (bottom) s.tri(bottomCentre, low[k], low[j]);
  }
  return s.outward();
}

/** A cone of bottom radius r and height h on the y axis, apex up, with its side and bottom as asked. */
function coneGeo(r: number, h: number, side: boolean, bottom: boolean): Geo {
  const s = new Solid();
  const apex = s.point(0, h / 2, 0);
  const base: number[] = [];
  for (let j = 0; j < SEGMENTS; j++) {
    const a = (2 * Math.PI * j) / SEGMENTS;
    base.push(s.point(r * Math.cos(a), -h / 2, r * Math.sin(a)));
  }
  const centre = s.point(0, -h / 2, 0);
  for (let j = 0; j < SEGMENTS; j++) {
    const k = (j + 1) % SEGMENTS;
    // the side's (u, v): the apex at the middle of its segment's u, the base's ring at v 0
    if (side) s.tri(apex, base[j], base[k], [(j + 0.5) / SEGMENTS, 1, j / SEGMENTS, 0, (j + 1) / SEGMENTS, 0]);
    if (bottom) s.tri(centre, base[k], base[j]);
  }
  return s.outward();
}

/** The rotation that turns the y axis onto a unit direction, as a 4 × 4 matrix. */
function turnY(d: number[]): M4 {
  const [dx, dy, dz] = d;
  const ax = dz;
  const az = -dx;
  const len = Math.hypot(ax, az);
  if (len < 1e-9) return dy >= 0 ? I4() : rotM(1, 0, 0, Math.PI);
  return rotM(ax, 0, az, Math.acos(Math.max(-1, Math.min(1, dy))));
}

/** A vector scaled to unit length (zero stays zero). */
function unitVec(v: number[]): number[] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
}

const same2 = (a: number[], b: number[]): boolean => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
const same3 = (a: number[], b: number[]): boolean => same2(a, b) && Math.abs(a[2] - b[2]) < 1e-9;

/**
 * An Extrusion: the cross-section swept along the spine, each section scaled and oriented as the file gives,
 * with caps at open ends. The winding is worked out from the sides (the file's `ccw` is not used), and each cap
 * faces away from the spine. Convexity and creaseAngle are not used.
 */
function extrusionGeo(b: Build, node: VNode): Geo | undefined {
  let cross: number[][] = chunk(nums(node, "crossSection"), 2);
  // the default section is a closed square, its first point repeated at the end
  if (cross.length < 3) cross = [[1, 1], [1, -1], [-1, -1], [-1, 1], [1, 1]];
  const closedCross = cross.length > 3 && same2(cross[0], cross[cross.length - 1]);
  if (closedCross) cross.pop();
  let spine: number[][] = chunk(nums(node, "spine"), 3);
  if (spine.length < 2) spine = [[0, 0, 0], [0, 1, 0]];
  const closedSpine = spine.length > 2 && same3(spine[0], spine[spine.length - 1]);
  if (closedSpine) spine.pop();
  const scales = chunk(nums(node, "scale"), 2);
  const orients = chunk(nums(node, "orientation"), 4);
  const beginCap = flag(node, "beginCap", true) && !closedSpine;
  const endCap = flag(node, "endCap", true) && !closedSpine;
  const n = spine.length;
  const nc = cross.length;
  if (n * nc > EXTRUSION_LIMIT) {
    b.warn(`an Extrusion of ${n} spine points by ${nc} section points is left out (more than ${EXTRUSION_LIMIT} grid points)`);
    b.skip("Extrusion");
    return undefined;
  }

  // each spine point's direction: the average of the segments meeting it (an end takes its one segment)
  const dirs: number[][] = spine.map((p, k) => {
    const prev = closedSpine ? spine[(k - 1 + n) % n] : k > 0 ? spine[k - 1] : null;
    const next = closedSpine ? spine[(k + 1) % n] : k < n - 1 ? spine[k + 1] : null;
    const din = prev ? unitVec([p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]]) : null;
    const dout = next ? unitVec([next[0] - p[0], next[1] - p[1], next[2] - p[2]]) : null;
    if (din && dout) {
      const sum = unitVec([din[0] + dout[0], din[1] + dout[1], din[2] + dout[2]]);
      return sum[0] || sum[1] || sum[2] ? sum : dout;
    }
    return (dout ?? din) ?? [0, 1, 0];
  });

  // the grid: each section point scaled and oriented in its own plane, then turned onto the spine
  const pts: number[] = [];
  for (let k = 0; k < n; k++) {
    const turn = turnY(dirs[k]);
    const sc = scales.length ? scales[Math.min(k, scales.length - 1)] : [1, 1];
    const o = orients.length ? orients[Math.min(k, orients.length - 1)] : [0, 0, 1, 0];
    const orient = rotM(o[0], o[1], o[2], o[3]);
    for (let i = 0; i < nc; i++) {
      const [cx, cy] = cross[i];
      const local = at(orient, cx * (sc[0] ?? 1), 0, cy * (sc[1] ?? 1));
      const p = at(turn, local[0], local[1], local[2]);
      pts.push(p[0] + spine[k][0], p[1] + spine[k][1], p[2] + spine[k][2]);
    }
  }
  const P = (k: number, i: number): number => k * nc + i;

  const sideCount = closedSpine ? n : n - 1;
  const cols = closedCross ? nc : nc - 1;
  const sides: number[][] = [];
  // the sides' normals against the radius from the spine: their sum says which way the surface faces
  let outward = 0;
  for (let k = 0; k < sideCount; k++) {
    const k2 = (k + 1) % n;
    for (let i = 0; i < cols; i++) {
      const i2 = (i + 1) % nc;
      const a = P(k, i);
      const b = P(k, i2);
      const c = P(k2, i2);
      const d = P(k2, i);
      for (const tri of [
        [a, b, c],
        [a, c, d],
      ]) {
        const q = tri.map((v) => [pts[3 * v], pts[3 * v + 1], pts[3 * v + 2]]);
        const u = [q[1][0] - q[0][0], q[1][1] - q[0][1], q[1][2] - q[0][2]];
        const w = [q[2][0] - q[0][0], q[2][1] - q[0][1], q[2][2] - q[0][2]];
        const nrm = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        const rx = (q[0][0] + q[1][0] + q[2][0]) / 3 - spine[k][0];
        const ry = (q[0][1] + q[1][1] + q[2][1]) / 3 - spine[k][1];
        const rz = (q[0][2] + q[1][2] + q[2][2]) / 3 - spine[k][2];
        outward += nrm[0] * rx + nrm[1] * ry + nrm[2] * rz;
        sides.push(tri);
      }
    }
  }
  const polys: Poly[] = sides.map((v) => ({ v: outward < 0 ? [v[0], v[2], v[1]] : v }));

  // a cap: a fan over one end's section, turned to face along `dir`, away from the spine
  const cap = (k: number, dir: number[]): void => {
    const fan = Array.from({ length: nc }, (_, i) => P(k, i));
    const tris = Array.from({ length: Math.max(0, nc - 2) }, (_, j) => [fan[0], fan[j + 1], fan[j + 2]]);
    if (!tris.length) return;
    const [a, b, c] = tris[0].map((v) => [pts[3 * v], pts[3 * v + 1], pts[3 * v + 2]]);
    const nrm = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    const faces = nrm[0] * dir[0] + nrm[1] * dir[1] + nrm[2] * dir[2] > 0;
    for (const t of tris) polys.push({ v: faces ? t : [t[0], t[2], t[1]] });
  };
  if (beginCap) cap(0, [-dirs[0][0], -dirs[0][1], -dirs[0][2]]);
  if (endCap) cap(n - 1, dirs[n - 1]);
  return { pts, polys };
}

/** An ElevationGrid: a height field of cells, each cell two triangles facing up (+y), coloured per vertex or per cell. */
function elevationGeo(b: Build, node: VNode): Geo | undefined {
  const xd = Math.floor(num1(node, "xDimension", 0));
  const zd = Math.floor(num1(node, "zDimension", 0));
  const xs = num1(node, "xSpacing", 1);
  const zs = num1(node, "zSpacing", 1);
  const height = nums(node, "height");
  if (xd < 2 || zd < 2 || height.length < xd * zd) {
    b.warn("an ElevationGrid with fewer than 2 by 2 heights is left out");
    return undefined;
  }
  const pts: number[] = [];
  for (let j = 0; j < zd; j++) for (let i = 0; i < xd; i++) pts.push(i * xs, height[j * xd + i], j * zs);
  const colNode = nodeOf(node, "color");
  const colours = colNode ? nums(colNode, "color") : [];
  const stride = colNode?.kind === "ColorRGBA" ? 4 : 3;
  const perVertex = flag(node, "colorPerVertex", true);
  const ccw = flag(node, "ccw", true);
  const polys: Poly[] = [];
  for (let j = 0; j < zd - 1; j++)
    for (let i = 0; i < xd - 1; i++) {
      const a = j * xd + i;
      const d = a + xd;
      const cell = j * (xd - 1) + i;
      for (const tri of [
        [a, d, d + 1],
        [a, d + 1, a + 1],
      ]) {
        const poly: Poly = { v: ccw ? tri : [tri[0], tri[2], tri[1]] };
        if (colours.length) {
          const rgb = perVertex ? averageRgb(colours, stride, tri) : averageRgb(colours, stride, [cell]);
          if (rgb) poly.rgb = rgb;
        }
        polys.push(poly);
      }
    }
  return { pts, polys };
}

// ---- the Build: faces into parts ----

interface Part {
  name: string;
  faces: number[][];
  uvs: number[][];
  rgb?: [number, number, number];
  opacity?: number;
  texture?: number;
}

/** Collects one file's parts, textures, skipped counts and warnings. */
class Build {
  readonly parts = new Map<string, Part>();
  readonly skipped = new Map<string, number>();
  readonly warnings: string[] = [];
  readonly textures: MeshTexture[] = [];
  /** the polylines and points the file's line and point sets give, placed, with their colour where they have one */
  readonly lines: { points: number[]; rgb?: RGB }[] = [];
  readonly loci: { at: number[]; rgb?: RGB }[] = [];
  /** the base names of the files being read (the scene, then each Inline's file within it), for a loop to be seen */
  readonly inlining: string[] = [];
  private readonly textureMade = new Map<string, number | undefined>();
  private faces = 0;
  private cut = false;
  private linesCut = false;
  private lociCut = false;

  /** `mm` is the scene's millimetres per unit; `files` are the files beside it, by base name in lower case */
  /** nodes the walk has visited (a USE shares its node, so one scene can reach the same node many times) */
  visits = 0;

  constructor(readonly mm: number, readonly files: ReadonlyMap<string, Uint8Array> | undefined, root: string, readonly budget: Budget) {
    if (root) this.inlining.push(baseName(root));
  }

  skip(kind: string, n = 1): void {
    this.skipped.set(kind, (this.skipped.get(kind) ?? 0) + n);
  }

  /** The bytes of the file beside the scene that a URL names, or undefined when none is in the import. */
  sibling(url: string): Uint8Array | undefined {
    return siblingOf(this.files, url);
  }

  /** Adds a polyline (x, y, z flat, placed in the file's units, y up) with its colour when it has one. */
  line(flat: number[], rgb?: RGB): void {
    if (flat.length < 6) {
      this.skip("line with fewer than two points");
      return;
    }
    if (this.lines.length >= LINE_LIMIT) {
      if (!this.linesCut) this.warn(`the file has more than ${LINE_LIMIT} lines; the rest are left out`);
      this.linesCut = true;
      this.skip("line past the limit");
      return;
    }
    this.lines.push(rgb ? { points: flat, rgb } : { points: flat });
  }

  /** Adds a point (x, y, z placed, y up) with its colour when it has one. */
  point(p: number[], rgb?: RGB): void {
    if (this.loci.length >= POINT_LIMIT) {
      if (!this.lociCut) this.warn(`the file has more than ${POINT_LIMIT} points; the rest are left out`);
      this.lociCut = true;
      this.skip("point past the limit");
      return;
    }
    this.loci.push(rgb ? { at: p, rgb } : { at: p });
  }

  warn(msg: string): void {
    if (!this.warnings.includes(msg)) this.warnings.push(msg);
  }

  /** The texture index of an ImageTexture or PixelTexture node (made once per image), undefined when its image is not in the file. */
  texture(node: VNode): number | undefined {
    if (node.kind === "PixelTexture") {
      const img = nums(node, "image");
      const [w, h, comp] = img;
      if (!(Number.isInteger(w) && Number.isInteger(h) && Number.isInteger(comp) && w > 0 && h > 0 && comp >= 1 && comp <= 4) || img.length < 3 + w * h) {
        this.warn("a PixelTexture with no usable image is left plain");
        return undefined;
      }
      const values = img.slice(3, 3 + w * h);
      const key = `pixels:${w}x${h}x${comp}:${values.join(",")}`;
      if (this.textureMade.has(key)) return this.textureMade.get(key);
      this.textures.push({ name: node.def ?? `pixels ${this.textures.length + 1}`, image: encodePng(w, h, comp, values), mime: "image/png", size: 1000 / this.mm });
      const index = this.textures.length - 1;
      this.textureMade.set(key, index);
      return index;
    }
    const urls = strs(node, "url");
    const url = urls.find((u) => u.startsWith("data:")) ?? urls.find((u) => this.sibling(u)) ?? urls[0] ?? "";
    if (!url) return undefined;
    const seen = `url:${url}`;
    if (this.textureMade.has(seen)) return this.textureMade.get(seen);
    const m = DATA_IMAGE.exec(url);
    const image = m ? fromBase64(m[2].replace(/\s+/g, "")) : null;
    let index: number | undefined;
    if (m && image) {
      this.textures.push({ name: node.def ?? `texture ${this.textures.length + 1}`, image, mime: m[1] === "png" ? "image/png" : "image/jpeg", size: 1000 / this.mm });
      index = this.textures.length - 1;
    } else if (m) {
      this.warn(`an embedded texture whose data is not base64 is left plain`);
    } else if (url.startsWith("data:")) {
      this.warn("an embedded texture that is not PNG or JPEG is left plain");
    } else {
      // a picture beside the scene is read as it is (PNG, JPEG, GIF, BMP or WebP); one not picked or dropped is not in the import
      const bytes = this.sibling(url);
      const pic = bytes ? pictureOf(bytes, url) : null;
      if (pic) {
        this.textures.push({ name: node.def ?? baseName(url), image: pic.image, mime: pic.mime, size: 1000 / this.mm });
        index = this.textures.length - 1;
      } else if (bytes) this.warn(`texture ${url} is not a picture this reader reads: its faces are plain`);
      else this.warn(`texture ${url} is not in the import (pick or drop it with the scene): its faces are plain`);
    }
    this.textureMade.set(seen, index);
    return index;
  }

  /** Adds a geometry's faces, placed by `m`, to the part for each name, colour, opacity and texture. */
  emit(geo: Geo, m: M4, name: string, look: Look): void {
    const flip = det3(m) < 0;
    const p = geo.pts;
    for (const poly of geo.polys) {
      if (this.faces >= FACE_LIMIT) {
        if (!this.cut) this.warn(`the file has more than ${FACE_LIMIT} faces; the rest are left out`);
        this.cut = true;
        this.skip("face past the limit");
        continue;
      }
      this.faces++;
      const order = flip ? [...poly.v].reverse() : poly.v;
      const flat: number[] = [];
      for (const v of order) {
        const q = at(m, p[3 * v], p[3 * v + 1], p[3 * v + 2]);
        flat.push(q[0], q[1], q[2]);
      }
      const textured = look.texture !== undefined && poly.uv !== undefined;
      let uv: number[] = [];
      if (textured && poly.uv) {
        const src = flip ? reversePairs(poly.uv) : poly.uv;
        for (let i = 0; i + 1 < src.length; i += 2) {
          if (look.tt) {
            const t = transformUv(look.tt, src[i], src[i + 1]);
            uv.push(t[0], t[1]);
          } else uv.push(src[i], src[i + 1]);
        }
      }
      const rgb = poly.rgb ?? look.rgb;
      // faces whose colours agree to 1/32 share a part (a per-vertex grid would otherwise make one part a face); the part keeps its first face's colour
      const shade = rgb ? rgb.map((c) => Math.round(c * 32)).join(",") : "-";
      const key = `${name.length}|${name}|${shade}|${look.opacity ?? 1}|${textured ? look.texture : "-"}`;
      let part = this.parts.get(key);
      if (!part) {
        part = {
          name,
          faces: [],
          uvs: [],
          ...(rgb ? { rgb } : {}),
          ...(look.opacity !== undefined && look.opacity < 1 ? { opacity: look.opacity } : {}),
          ...(textured ? { texture: look.texture } : {}),
        };
        this.parts.set(key, part);
      }
      part.faces.push(flat);
      if (textured) part.uvs.push(uv);
    }
  }

  finish(): MeshModel {
    const parts: MeshPart[] = [];
    for (const p of this.parts.values()) {
      const out: MeshPartDraft = { name: p.name, faces: p.faces };
      if (p.rgb) out.color = { r: p.rgb[0], g: p.rgb[1], b: p.rgb[2] };
      if (p.opacity !== undefined) out.opacity = p.opacity;
      if (p.texture !== undefined) {
        out.texture = p.texture;
        out.uvs = p.uvs;
      }
      parts.push(flatPart(out));
    }
    const file: MeshModel = { parts, skipped: Object.fromEntries(this.skipped), frame: { mm: this.mm, yUp: true } };
    if (this.textures.length) file.textures = this.textures;
    if (this.warnings.length) file.warnings = this.warnings;
    if (this.lines.length || this.loci.length) {
      // lines and points come in through the tree, which is z up: the model's y-up coordinates are turned here (y becomes
      // -z and z becomes y, as the frame's turn does), and the frame then says metres, z up, with no further turn
      const turn = (q: number[]): number[] => {
        const out = new Array<number>(q.length);
        for (let i = 0; i + 2 < q.length; i += 3) {
          out[i] = q[i];
          out[i + 1] = -q[i + 2];
          out[i + 2] = q[i + 1];
        }
        return out;
      };
      // each colour of a line or point is a class named for it, with the colour as the class's pen
      const tags = new Map<string, { name: string; color?: { r: number; g: number; b: number } }>();
      const tagOf = (kind: string, rgb: RGB | undefined): string => {
        const name = rgb ? `${kind} ${rgb.map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}` : kind;
        if (!tags.has(name)) tags.set(name, rgb ? { name, color: { r: rgb[0], g: rgb[1], b: rgb[2] } } : { name });
        return name;
      };
      const top: MeshTreeNode = {
        parts: parts.map((q) => ({ ...q, ...flatFaces(facesOf(q).map(turn)) })),
        groups: [],
        instances: [],
        lines: this.lines.map((l) => ({ points: turn(l.points), closed: false, tag: tagOf("Lines", l.rgb) })),
        points: this.loci.map((q) => ({ at: turn(q.at), tag: tagOf("Points", q.rgb) })),
      };
      const tree: MeshTree = { symbols: [], top };
      file.parts = [];
      file.tree = tree;
      file.frame = { mm: this.mm, yUp: false };
      if (tags.size) file.tags = [...tags.values()];
    }
    return file;
  }
}

/** A texture coordinate through a TextureTransform: moved to its centre, scaled, turned, moved back, then translated. */
function transformUv(tt: NonNullable<Look["tt"]>, u: number, v: number): [number, number] {
  const x = (u - tt.c[0]) * tt.s[0];
  const y = (v - tt.c[1]) * tt.s[1];
  const cos = Math.cos(tt.r);
  const sin = Math.sin(tt.r);
  return [cos * x - sin * y + tt.c[0] + tt.t[0], sin * x + cos * y + tt.c[1] + tt.t[1]];
}

/** Packed pixel values as a PNG of 8 bits a channel: grey (1), grey and alpha (2), RGB (3) or RGBA (4). */
function encodePng(w: number, h: number, comp: number, values: number[]): Uint8Array {
  const rowBytes = w * comp;
  const raw = new Uint8Array((rowBytes + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = values[y * w + x] >>> 0;
      for (let c = 0; c < comp; c++) raw[y * (rowBytes + 1) + 1 + x * comp + c] = (v >>> (8 * (comp - 1 - c))) & 255;
    }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = comp === 1 ? 0 : comp === 2 ? 4 : comp === 3 ? 2 : 6;
  const chunks = [pngChunk("IHDR", ihdr), pngChunk("IDAT", deflate(raw)), pngChunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(8 + chunks.reduce((n, c) => n + c.length, 0));
  out.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  let at = 8;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** The look a Shape's appearance gives its faces: the material's colour and transparency, and its texture. */
function lookOf(b: Build, app: VNode | undefined): Look {
  if (!app) return {};
  const look: Look = {};
  const mat = nodeOf(app, "material");
  if (mat) {
    const d = nums(mat, "diffuseColor");
    look.rgb = d.length >= 3 ? [d[0], d[1], d[2]] : [0.8, 0.8, 0.8];
    const t = num1(mat, "transparency", 0);
    if (t > 0) look.opacity = 1 - t;
  }
  const tex = nodeOf(app, "texture");
  if (tex) {
    if (tex.kind === "ImageTexture" || tex.kind === "PixelTexture") look.texture = b.texture(tex);
    else b.warn(`${tex.kind} is not read: its faces are plain`);
  }
  const tt = nodeOf(app, "textureTransform");
  if (tt) {
    const c = nums(tt, "center");
    const s = nums(tt, "scale");
    const tr = nums(tt, "translation");
    look.tt = { c: [c[0] ?? 0, c[1] ?? 0], s: [s[0] ?? 1, s[1] ?? 1], r: num1(tt, "rotation", 0), t: [tr[0] ?? 0, tr[1] ?? 0] };
  }
  return look;
}

/** The geometry a Shape's geometry node gives, or undefined (and counted) when it is not read. */
function geometryOf(b: Build, node: VNode): Geo | undefined {
  switch (node.kind) {
    case "IndexedFaceSet":
    case "IndexedTriangleSet":
    case "IndexedTriangleStripSet":
    case "IndexedTriangleFanSet":
    case "IndexedQuadSet":
    case "TriangleSet":
    case "TriangleStripSet":
    case "TriangleFanSet":
    case "QuadSet":
      return meshGeometry(b, node);
    case "Box": {
      const s = nums(node, "size");
      return boxGeo(s[0] ?? 2, s[1] ?? 2, s[2] ?? 2);
    }
    case "Sphere":
      return sphereGeo(num1(node, "radius", 1));
    case "Cylinder":
      return cylinderGeo(num1(node, "radius", 1), num1(node, "height", 2), flag(node, "side", true), flag(node, "top", true), flag(node, "bottom", true));
    case "Cone":
      return coneGeo(num1(node, "bottomRadius", 1), num1(node, "height", 2), flag(node, "side", true), flag(node, "bottom", true));
    case "ElevationGrid":
      return elevationGeo(b, node);
    case "Extrusion":
      return extrusionGeo(b, node);
    default:
      b.skip(node.kind);
      return undefined;
  }
}

type RGB = [number, number, number];

/** The line and point set kinds: they come in as the file's lines and points, not as faces. */
const LINE_KIND = new Set(["IndexedLineSet", "LineSet", "PointSet"]);

/** A point of a flat x, y, z list, placed by `m`. */
function placed(m: M4, flat: number[], i: number): number[] {
  const q = at(m, flat[3 * i], flat[3 * i + 1], flat[3 * i + 2]);
  return [q[0], q[1], q[2]];
}

/** The diffuse colour of an appearance's material, which a line or point without a colour of its own takes. */
function rgbOf(app: VNode | undefined): RGB | undefined {
  const mat = app ? nodeOf(app, "material") : undefined;
  const d = mat ? nums(mat, "diffuseColor") : [];
  return d.length >= 3 ? [d[0], d[1], d[2]] : undefined;
}

/**
 * An X3D or VRML97 IndexedLineSet, LineSet or PointSet: each polyline (or point) placed by `m`, coloured by its Color
 * node (per vertex, or per polyline with colorIndex, or per point) and else by the material's diffuse colour. A
 * polyline's colour is the average of its vertices' colours, since a line has one colour in the model.
 */
function lineSetOf(b: Build, node: VNode, m: M4, rgb: RGB | undefined): void {
  const coord = nodeOf(node, "coord");
  const pts = coord ? nums(coord, "point") : [];
  const count = pts.length / 3;
  const colNode = nodeOf(node, "color");
  const colours = colNode ? nums(colNode, "color") : [];
  const stride = colNode?.kind === "ColorRGBA" ? 4 : 3;
  if (node.kind === "PointSet") {
    for (let i = 0; i < count; i++) b.point(placed(m, pts, i), (colours.length ? averageRgb(colours, stride, [i]) : undefined) ?? rgb);
    return;
  }
  // the polylines: an IndexedLineSet's coordIndex (-1 ends one), or a LineSet's vertexCount points taken in order
  let polys: number[][];
  if (node.kind === "IndexedLineSet") polys = splitAt(nums(node, "coordIndex"));
  else {
    let first = 0;
    polys = [];
    for (const c of nums(node, "vertexCount")) {
      const n = Number.isInteger(c) && c > 0 ? c : 0;
      polys.push(n >= 1 && Number.isInteger(first) && first >= 0 && first + n - 1 < count ? Array.from({ length: n }, (_, i) => first + i) : []);
      first += c;
    }
  }
  const perVertex = flag(node, "colorPerVertex", true);
  const ci = nums(node, "colorIndex");
  const ciSplit = ci.length ? splitAt(ci) : null;
  polys.forEach((corners, p) => {
    if (corners.length < 2 || corners.some((v) => !(v >= 0 && v < count))) {
      b.skip("bad line");
      return;
    }
    let own = rgb;
    if (colours.length) {
      if (perVertex) own = averageRgb(colours, stride, ciSplit ? ciSplit[p] ?? corners : corners) ?? rgb;
      else own = averageRgb(colours, stride, [ci.length ? ci[p] ?? 0 : p]) ?? rgb;
    }
    const flat: number[] = [];
    for (const v of corners) flat.push(...placed(m, pts, v));
    b.line(flat, own);
  });
}

/** Walks an X3D or VRML97 scene from `node`, its geometry placed by `m` and named by its nearest DEF. */
function walk(b: Build, node: VNode | undefined, m: M4, name: string, depth: number): void {
  if (!node || depth > MAX_DEPTH) return;
  if (++b.visits > VISIT_LIMIT) {
    b.warn(`the walk of the scene is cut past ${VISIT_LIMIT} nodes (its USE nodes are drawn again each time): the rest are left out`);
    return;
  }
  const here = node.def ?? name;
  switch (node.kind) {
    case "Transform": {
      const local = composeM(nums(node, "translation"), nums(node, "center"), nums(node, "rotation"), nums(node, "scaleOrientation"), nums(node, "scale"));
      const inner = mul(m, local);
      for (const c of childrenOf(node)) walk(b, c, inner, here, depth + 1);
      return;
    }
    case "Group":
    case "Anchor":
    case "Billboard":
    case "Collision":
    case "StaticGroup":
    case "CADAssembly":
    case "CADLayer":
      for (const c of childrenOf(node)) walk(b, c, m, here, depth + 1);
      return;
    case "CADFace":
      for (const c of nodesOf(node, "shape")) walk(b, c, m, here, depth + 1);
      return;
    case "Switch": {
      // the choices are the `choice` field in the classic syntax, the children in XML
      const kids = nodesOf(node, "choice").length ? nodesOf(node, "choice") : childrenOf(node);
      const choice = num1(node, "whichChoice", -1);
      if (choice >= 0 && choice < kids.length) walk(b, kids[choice], m, here, depth + 1);
      return;
    }
    case "LOD": {
      const kids = nodesOf(node, "level").length ? nodesOf(node, "level") : childrenOf(node);
      walk(b, kids[0], m, here, depth + 1);
      return;
    }
    case "Shape": {
      const g = nodeOf(node, "geometry");
      if (!g) return;
      if (LINE_KIND.has(g.kind)) {
        lineSetOf(b, g, m, rgbOf(nodeOf(node, "appearance")));
        return;
      }
      const geo = geometryOf(b, g);
      if (geo) b.emit(geo, m, node.def ?? name, lookOf(b, nodeOf(node, "appearance")));
      return;
    }
    case "Inline": {
      if (!flag(node, "load", true)) {
        b.skip("Inline");
        return;
      }
      inlineOf(b, strs(node, "url"), m);
      return;
    }
    default:
      if (!SILENT.has(node.kind) && !SILENT_SUFFIX.test(node.kind)) b.skip(node.kind);
  }
}

/**
 * An Inline's file (the first of its URLs that is beside the scene) read in place, its scene walked under `m` with its
 * units scaled to the scene's. A file that is not in the import, that loops back, or that nests past the limit is
 * left out and counted under Inline; `s` is the VRML 1.0 state a WWWInline's file takes, when there is one.
 */
function inlineOf(b: Build, urls: string[], m: M4, s?: V1State): void {
  const url = urls.find((u) => b.sibling(u)) ?? urls[0] ?? "";
  const key = baseName(url);
  if (b.inlining.length >= MAX_FILE_DEPTH) {
    b.skip("Inline");
    b.warn(`Inline ${url || "(no url)"} is nested more than ${MAX_FILE_DEPTH} files deep: left out`);
    return;
  }
  if (key && b.inlining.includes(key)) {
    b.skip("Inline");
    b.warn(`Inline ${url} is a file already being read (a loop): left out`);
    return;
  }
  const bytes = b.sibling(url);
  if (!bytes) {
    b.skip("Inline");
    b.warn(`Inline ${url || "(no url)"} is another file, which is not in the import (pick or drop it with the scene to read it)`);
    return;
  }
  if (b.budget.read + bytes.length > READ_LIMIT) {
    b.skip("Inline");
    b.warn(`Inline ${url} is not read: more than ${READ_LIMIT / 1024 / 1024} MB of files are read already`);
    return;
  }
  b.budget.read += bytes.length;
  let sc: Scene;
  try {
    sc = readScene(bytes, b.files, b.inlining.length + 1, b.budget);
  } catch (e) {
    b.skip("Inline");
    b.warn(`Inline ${url} is not read: ${e instanceof Error ? e.message : "it is not VRML or X3D"}`);
    return;
  }
  for (const w of sc.early) b.warn(w);
  // the file's coordinates are in its own units: scaled to the scene's (an X3D UNIT says what they are)
  const k = sc.mm / b.mm;
  const inner = mul(m, scaleM(k, k, k));
  b.inlining.push(key);
  if (sc.version === "v1") {
    const st: V1State = s ? { ...s, m: inner } : { m: inner, coords: [], diffuse: [], binding: "DEFAULT", texcoords: [] };
    for (const n of sc.top) walk1(b, n, st, 0);
  } else for (const n of sc.top) walk(b, n, inner, "Shape", 0);
  b.inlining.pop();
}

// ---- VRML 1.0 ----

/** VRML 1.0's state as the walk carries it: the matrix, the coordinates, the material and its binding, and the texture. */
interface V1State {
  m: M4;
  coords: number[];
  diffuse: number[];
  binding: string;
  texcoords: number[];
  texture?: string;
  tt?: VNode;
  /** the ShapeHints' vertex order: a clockwise face list is turned so its faces point out, as counter-clockwise ones are */
  clockwise?: boolean;
}

/** Walks a VRML 1.0 scene: a Separator keeps its state for its children and drops it after. */
function walk1(b: Build, node: VNode, s: V1State, depth: number): void {
  if (depth > MAX_DEPTH) return;
  if (++b.visits > VISIT_LIMIT) {
    b.warn(`the walk of the scene is cut past ${VISIT_LIMIT} nodes (its USE nodes are drawn again each time): the rest are left out`);
    return;
  }
  switch (node.kind) {
    case "Separator": {
      const inner: V1State = { ...s };
      for (const c of nodesOf(node, "children")) walk1(b, c, inner, depth + 1);
      return;
    }
    case "Group":
    case "WWWAnchor":
      for (const c of nodesOf(node, "children")) walk1(b, c, s, depth + 1);
      return;
    case "Switch": {
      const kids = nodesOf(node, "children");
      const choice = num1(node, "whichChild", -1);
      if (choice >= 0 && choice < kids.length) walk1(b, kids[choice], s, depth + 1);
      return;
    }
    case "LOD": {
      const kids = nodesOf(node, "children");
      if (kids[0]) walk1(b, kids[0], s, depth + 1);
      return;
    }
    case "Transform":
      s.m = mul(s.m, composeM(nums(node, "translation"), nums(node, "center"), nums(node, "rotation"), nums(node, "scaleOrientation"), nums(node, "scaleFactor")));
      return;
    case "Translation": {
      const t = nums(node, "translation");
      s.m = mul(s.m, transM(t[0] ?? 0, t[1] ?? 0, t[2] ?? 0));
      return;
    }
    case "Rotation": {
      const r = nums(node, "rotation");
      s.m = mul(s.m, rotM(r[0] ?? 0, r[1] ?? 0, r[2] ?? 0, r[3] ?? 0));
      return;
    }
    case "Scale": {
      const k = nums(node, "scaleFactor");
      s.m = mul(s.m, scaleM(k[0] ?? 1, k[1] ?? 1, k[2] ?? 1));
      return;
    }
    case "MatrixTransform": {
      // the sixteen numbers hold the translation in their last row (a row-vector matrix), so they are transposed
      const f = nums(node, "matrix");
      if (f.length === 16) s.m = mul(s.m, [0, 1, 2, 3].flatMap((r) => [0, 1, 2, 3].map((c) => f[c * 4 + r])));
      return;
    }
    case "Coordinate3":
    case "Coordinate":
      s.coords = nums(node, "point");
      return;
    case "Material":
      s.diffuse = nums(node, "diffuseColor");
      return;
    case "MaterialBinding":
      s.binding = strs(node, "value")[0] ?? "DEFAULT";
      return;
    case "Texture2":
      s.texture = strs(node, "filename")[0];
      return;
    case "Texture2Transform":
      s.tt = node;
      return;
    case "ShapeHints":
      // a Separator's shape hints hold for the shapes below it, as its other state does
      s.clockwise = strs(node, "vertexOrdering")[0] === "CLOCKWISE";
      return;
    case "TextureCoordinate2":
      s.texcoords = nums(node, "point");
      return;
    case "IndexedFaceSet": {
      const geo = faceSet1(b, node, s);
      b.emit(geo, s.m, node.def ?? "Shape", look1(b, s, geo));
      return;
    }
    case "FaceSet": {
      const counts = nums(node, "numVertices");
      let at = 0;
      const polys: Poly[] = [];
      const count = s.coords.length / 3;
      for (const c of counts.length ? counts : [count]) {
        if (c >= 3) {
          if (!(Number.isInteger(c) && Number.isInteger(at) && at >= 0 && at + c - 1 < count)) {
            b.skip("bad face");
          } else {
            const v = Array.from({ length: c }, (_, i) => at + i);
            polys.push({ v: s.clockwise ? v.reverse() : v });
          }
        }
        at += c;
      }
      const geo: Geo = { pts: s.coords, polys };
      b.emit(geo, s.m, node.def ?? "Shape", look1(b, s, geo));
      return;
    }
    case "Cube":
      b.emit(boxGeo(num1(node, "width", 2), num1(node, "height", 2), num1(node, "depth", 2)), s.m, node.def ?? "Shape", look1(b, s, undefined));
      return;
    case "Sphere":
      b.emit(sphereGeo(num1(node, "radius", 1)), s.m, node.def ?? "Shape", look1(b, s, undefined));
      return;
    case "Cylinder": {
      const parts = strs(node, "parts")[0] ?? "ALL";
      const all = parts === "ALL";
      b.emit(cylinderGeo(num1(node, "radius", 1), num1(node, "height", 2), all || parts === "SIDES", all || parts === "TOP", all || parts === "BOTTOM"), s.m, node.def ?? "Shape", look1(b, s, undefined));
      return;
    }
    case "Cone": {
      const parts = strs(node, "parts")[0] ?? "ALL";
      const all = parts === "ALL";
      b.emit(coneGeo(num1(node, "bottomRadius", 1), num1(node, "height", 2), all || parts === "SIDES", all || parts === "BOTTOM"), s.m, node.def ?? "Shape", look1(b, s, undefined));
      return;
    }
    case "WWWInline":
      inlineOf(b, strs(node, "name"), s.m, s);
      return;
    case "IndexedLineSet":
      lineSet1(b, node, s);
      return;
    case "PointSet":
      pointSet1(b, node, s);
      return;
    case "Info":
    case "Camera":
    case "OrthographicCamera":
    case "PerspectiveCamera":
    case "DirectionalLight":
    case "PointLight":
    case "SpotLight":
    case "NormalBinding":
    case "Normal":
    case "FontStyle":
    case "Label":
      return;
    default:
      b.skip(node.kind);
  }
}

/** A VRML 1.0 IndexedFaceSet's faces, with a colour per face or per vertex as its material binding says. */
function faceSet1(b: Build, node: VNode, s: V1State): Geo {
  const count = s.coords.length / 3;
  const matIdx = nums(node, "materialIndex").length ? splitAt(nums(node, "materialIndex")) : null;
  const texSplit = nums(node, "textureCoordIndex").length ? splitAt(nums(node, "textureCoordIndex")) : null;
  const polys: Poly[] = [];
  splitAt(nums(node, "coordIndex")).forEach((corners, p) => {
    if (corners.length < 3 || corners.some((v) => !(v >= 0 && v < count))) {
      b.skip("bad face");
      return;
    }
    // the corners in the order the faces point out: a clockwise list is read backwards
    const order = s.clockwise ? [...corners].reverse() : corners;
    const poly: Poly = { v: order };
    if (s.diffuse.length >= 3) {
      if (s.binding.startsWith("PER_VERTEX")) {
        const rgb = averageRgb(s.diffuse, 3, matIdx ? matIdx[p] ?? corners : corners);
        if (rgb) poly.rgb = rgb;
      } else if (s.binding.startsWith("PER_PART") || s.binding.startsWith("PER_FACE")) {
        const rgb = averageRgb(s.diffuse, 3, [matIdx ? matIdx[p]?.[0] ?? p : p]);
        if (rgb) poly.rgb = rgb;
      }
    }
    if (s.texcoords.length) {
      const ti = texSplit ? texSplit[p] ?? corners : corners;
      const pairs: number[] = [];
      for (const i of ti) {
        const a = Number.isInteger(i) && i >= 0 && 2 * i + 1 < s.texcoords.length ? 2 * i : -1;
        pairs.push(a >= 0 ? s.texcoords[a] : 0, a >= 0 ? s.texcoords[a + 1] : 0);
      }
      poly.uv = s.clockwise ? reversePairs(pairs) : pairs;
    }
    polys.push(poly);
  });
  return { pts: s.coords, polys };
}

/**
 * A VRML 1.0 IndexedLineSet: each polyline (coordIndex, -1 ends one) placed by the state's matrix. Its colour is the
 * material's first colour when the binding is overall, else the colour its material index gives it (per vertex: the
 * average of its vertices').
 */
function lineSet1(b: Build, node: VNode, s: V1State): void {
  const count = s.coords.length / 3;
  const matIdx = nums(node, "materialIndex").length ? splitAt(nums(node, "materialIndex")) : null;
  const first: RGB | undefined = s.diffuse.length >= 3 ? [s.diffuse[0], s.diffuse[1], s.diffuse[2]] : undefined;
  const overall = s.binding === "OVERALL" || s.binding === "DEFAULT";
  splitAt(nums(node, "coordIndex")).forEach((corners, p) => {
    if (corners.length < 2 || corners.some((v) => !(v >= 0 && v < count))) {
      b.skip("bad line");
      return;
    }
    let own = first;
    if (s.diffuse.length >= 3 && !overall) {
      if (s.binding.startsWith("PER_VERTEX")) own = averageRgb(s.diffuse, 3, matIdx ? matIdx[p] ?? corners : corners) ?? first;
      else own = averageRgb(s.diffuse, 3, [matIdx ? matIdx[p]?.[0] ?? p : p]) ?? first;
    }
    const flat: number[] = [];
    for (const v of corners) flat.push(...placed(s.m, s.coords, v));
    b.line(flat, own);
  });
}

/**
 * A VRML 1.0 PointSet: the points from startIndex, numPoints of them (-1 for all), placed by the state's matrix. A
 * material per vertex (PER_VERTEX bindings) colours each point, else the first colour does.
 */
function pointSet1(b: Build, node: VNode, s: V1State): void {
  const count = s.coords.length / 3;
  const start = Math.max(0, Math.floor(num1(node, "startIndex", 0)));
  const n = num1(node, "numPoints", -1);
  const end = n < 0 ? count : Math.min(count, start + n);
  const first: RGB | undefined = s.diffuse.length >= 3 ? [s.diffuse[0], s.diffuse[1], s.diffuse[2]] : undefined;
  const perVertex = s.binding.startsWith("PER_VERTEX");
  for (let i = start; i < end; i++) {
    const own: RGB | undefined = perVertex && 3 * i + 2 < s.diffuse.length ? [s.diffuse[3 * i], s.diffuse[3 * i + 1], s.diffuse[3 * i + 2]] : first;
    b.point(placed(s.m, s.coords, i), own);
  }
}

/** The look a VRML 1.0 shape takes: the material's first colour when it is overall (or there is no face list), and its texture. */
function look1(b: Build, s: V1State, geo: Geo | undefined): Look {
  const look: Look = {};
  if (s.diffuse.length >= 3 && (s.binding === "OVERALL" || s.binding === "DEFAULT" || !geo)) look.rgb = [s.diffuse[0], s.diffuse[1], s.diffuse[2]];
  if (s.texture) {
    const url: VNode = { kind: "ImageTexture", fields: new Map([["url", { t: "s", v: [s.texture] }]]) };
    look.texture = b.texture(url);
  }
  if (s.tt) {
    const c = nums(s.tt, "center");
    const sc = nums(s.tt, "scaleFactor");
    const tr = nums(s.tt, "translation");
    look.tt = { c: [c[0] ?? 0, c[1] ?? 0], s: [sc[0] ?? 1, sc[1] ?? 1], r: num1(s.tt, "rotation", 0), t: [tr[0] ?? 0, tr[1] ?? 0] };
  }
  return look;
}

// ---- the entry ----


/**
 * The bytes a base64 text is, as atob reads it (the WHATWG forgiving-base64 rules: whitespace removed, one or two
 * trailing `=` dropped, a length of 4n + 1 or a character outside the alphabet refused); null where atob throws.
 */
function fromBase64(text: string): Uint8Array | null {
  let s = text.replace(/[\t\n\f\r ]/g, "");
  if (s.length % 4 === 0) s = s.replace(/={1,2}$/, "");
  if (s.length % 4 === 1 || !/^[A-Za-z0-9+/]*$/.test(s)) return null;
  const out = new Uint8Array(Math.floor((s.length * 6) / 8));
  let buf = 0;
  let bits = 0;
  let n = 0;
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    const v = c >= 65 && c <= 90 ? c - 65 : c >= 97 && c <= 122 ? c - 71 : c >= 48 && c <= 57 ? c + 4 : c === 43 ? 62 : 63;
    buf = ((buf << 6) | v) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (buf >> bits) & 255;
    }
  }
  return out;
}

/** The millimetres per unit an X3D XML file's `unit` element gives for length (a factor to metres), or null. */
function unitOfXml(root: XmlNode): number | null {
  for (const u of child(root, "head")?.children ?? []) {
    if (u.name !== "unit" || u.attrs.category !== "length") continue;
    const f = Number(u.attrs.conversionFactor);
    if (Number.isFinite(f) && f > 0) return f * 1000;
  }
  return null;
}

/** A file read down to its top-level nodes: its version, its nodes, its millimetres per unit, its PROTOs and its reading's warnings. */
interface Scene {
  version: "v1" | "classic" | "xml";
  top: VNode[];
  mm: number;
  early: string[];
  protos: Map<string, ProtoDef>;
}

/**
 * A VRML or X3D file read to its nodes (gunzipped first). `fileDepth` counts the files a scene is inside (an Inline or an
 * EXTERNPROTO's file is read one deeper). Throws an Error saying why a file is refused: X3D binary, not VRML or X3D, or damaged XML.
 */
function readScene(bytes: Uint8Array, files: ReadonlyMap<string, Uint8Array> | undefined, fileDepth: number, budget: Budget): Scene {
  if (fileDepth > MAX_FILE_DEPTH) throw new Error(`it is nested more than ${MAX_FILE_DEPTH} files deep`);
  const data = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzip(bytes) : bytes;
  const head = decodeLatin1(data.subarray(0, 64));
  if (head.includes("X3DB") || (data.subarray(0, 64).includes(0) && !/^\s*[#<]/.test(head))) throw new Error("X3D binary (.x3db) isn't read yet");
  const text = new TextDecoder("utf-8").decode(data);
  const trimmed = text.replace(/^\s+/, "");

  let top: VNode[];
  let mm = 1000;
  const early: string[] = [];
  let version: "v1" | "classic" | "xml";
  if (/^#VRML V1\.0/.test(trimmed)) version = "v1";
  else if (/^#(VRML V2\.0|X3D)/.test(trimmed)) version = "classic";
  else if (trimmed.startsWith("<")) version = "xml";
  else throw new Error("it isn't a VRML or X3D file");

  if (version === "xml") {
    let root: XmlNode;
    try {
      root = parseXml(text);
    } catch {
      throw new Error("it isn't an X3D XML file");
    }
    if (root.name.toLowerCase() === "x3d" && root.name !== "X3D") throw new Error("its root is <x3d>, not <X3D>: X3D XML names are case-sensitive, so it is not read");
    if (root.name !== "X3D") throw new Error("it isn't an X3D XML file");
    mm = unitOfXml(root) ?? mm;
    const defs = new Map<string, VNode>();
    top = [];
    for (const c of child(root, "Scene")?.children ?? []) {
      if (NOT_NODE.has(c.name) || c.name === "ProtoDeclare" || c.name === "ExternProtoDeclare") continue;
      const n = nodeFromXml(c, defs, early);
      if (n) top.push(n);
    }
    return { version, top, mm, early, protos: new Map() };
  }
  const shared = newShared(files, fileDepth, budget);
  const reader = new ClassicReader(tokenize(text), shared);
  top = reader.scene();
  early.push(...reader.warnings);
  if (version === "classic" && reader.unitMm !== null) mm = reader.unitMm;
  return { version, top, mm, early, protos: shared.protos };
}

/**
 * A VRML or X3D file's meshes, lines and points: its scene walked through the transforms above each Shape, with the
 * files beside it (`files`, by base name in lower case) read for its Inlines, EXTERNPROTOs and textures. `name` is
 * the scene's own file name, so that an Inline loop back to it is seen. Throws an Error saying why a file is refused:
 * X3D binary, not VRML or X3D, damaged XML, or no meshes, lines or points in it.
 */
export function parseVrml(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>, name = ""): MeshModel {
  const budget: Budget = { expanded: 0, read: 0 };
  const sc = readScene(bytes, files, 0, budget);
  const build = new Build(sc.mm, files, name, budget);
  for (const w of sc.early) build.warn(w);
  if (sc.version === "v1") {
    const state: V1State = { m: I4(), coords: [], diffuse: [], binding: "DEFAULT", texcoords: [] };
    for (const n of sc.top) walk1(build, n, state, 0);
  } else {
    for (const n of sc.top) walk(build, n, I4(), "Shape", 0);
  }
  const file = build.finish();
  if (file.parts.length === 0 && !file.tree) throw new Error("no meshes, lines or points in this VRML or X3D file");
  return file;
}
