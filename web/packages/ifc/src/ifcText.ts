// IFC-JSON and IFC-XML, turned into IFC-SPF text, so that the STEP reader (ifc.ts, through web-ifc)
// can read them. The three encodings hold the same schema: an entity is an object (JSON) or an element
// (XML) with its attributes by name, a reference is an id (or a nested entity), a typed basic value is
// a wrapper (`{"type": "IfcLengthMeasure", "value": 3}`), and an enumeration, a list and an omitted
// optional are written in the encoding's own way. The writer needs each attribute's kind, which the
// JSON and XML do not carry: ifcKinds.ts (generated from web-ifc's declarations by web/scripts/ifc-kinds.ts)
// gives it, and web-ifc's runtime gives each entity's attributes in the schema's order and each basic
// type's own STEP kind.
//
// Three encodings are read: the buildingSMART ifcJSON form (camelCase keys, ids as bare strings), the
// ifcJSON form of GeometryGym (capital keys, `href` references, an `id` on each defined entity), and the
// IFC2JSON_python form (`ref` references, a `data` array and a header in camelCase). The XML is the
// ISO 10303-28 form buildingSMART publishes with IFC4_ADD2_TC1.xsd (element per entity, attributes for
// simple values, child elements for entities and lists, `ref` and `id`, lowercase enumerations).
import * as lib from "web-ifc";
import { NO_WASM } from "@rodeo.build/format";
import { IFC_KINDS } from "./ifcKinds.ts";
import { wasm } from "./wasm.ts";

/** One attribute of an entity: its name as the schema spells it, and its kind (see ifcKinds.ts). */
interface AttrInfo {
  name: string;
  kind: string;
}

/** An entity of a schema: its STEP name, and its attributes in order. */
interface EntityInfo {
  name: string;
  attrs: AttrInfo[];
}

/** The schema a file is written in, as web-ifc numbers it. */
type SchemaIndex = 1 | 2 | 3;

const SCHEMA_NAMES: Record<SchemaIndex, string> = { 1: "IFC2X3", 2: "IFC4", 3: "IFC4X3" };

/** web-ifc's exports, which name each entity and type in capitals and give its code. */
const exportsByName = lib as unknown as Record<string, unknown>;
const runtime = lib as unknown as {
  Constructors: Record<number, Record<number, (args: unknown[]) => Record<string, unknown>>>;
  TypeInitialisers: Record<number, Record<number, (v: unknown) => { type: number }>>;
};

const entityCache = new Map<SchemaIndex, Map<string, EntityInfo>>();

/** The entities of one schema, by capitalised name. Their attribute names come from web-ifc's classes. */
function entitiesOf(s: SchemaIndex): Map<string, EntityInfo> {
  const cached = entityCache.get(s);
  if (cached) return cached;
  const table = IFC_KINDS[s];
  const names = table.names ? table.names.split(" ") : [];
  const out = new Map<string, EntityInfo>();
  for (const entry of table.entities.split(";")) {
    if (!entry) continue;
    const colon = entry.indexOf(":");
    const name = entry.slice(0, colon);
    const rest = entry.slice(colon + 1);
    const kinds = rest === "" ? [] : rest.split(",");
    const code = exportsByName[name];
    const make = typeof code === "number" ? runtime.Constructors[s]?.[code] : undefined;
    if (!make) throw new Error(`ifcText: ${name} is in the kinds table but web-ifc has no class for it`);
    const attrNames = Object.keys(make([])).filter((k) => k !== "expressID" && k !== "type");
    if (attrNames.length !== kinds.length) throw new Error(`ifcText: ${name} has ${attrNames.length} attributes, the kinds table ${kinds.length}`);
    out.set(name, {
      name,
      attrs: attrNames.map((attr, i) => ({ name: attr, kind: resolveKind(kinds[i], names) })),
    });
  }
  entityCache.set(s, out);
  return out;
}

/** A kind with its declared class spelled out: `Lr15` is a list of references to the class names[0x15]. */
function resolveKind(kind: string, names: string[]): string {
  const depth = /^L*/.exec(kind)?.[0].length ?? 0;
  const base = kind.slice(depth);
  if (base.startsWith("r")) return `${"L".repeat(depth)}r:${names[parseInt(base.slice(1), 36)] ?? ""}`;
  return kind;
}

interface Kind {
  depth: number;
  base: string;
  /** the declared class of a reference, `IfcCartesianPoint` for a `Location` */
  decl: string;
}

function kindOf(kind: string): Kind {
  const depth = /^L*/.exec(kind)?.[0].length ?? 0;
  const rest = kind.slice(depth);
  if (rest.startsWith("r:")) return { depth, base: "r", decl: rest.slice(2) };
  return { depth, base: rest, decl: "" };
}

/** The STEP kind of a basic type: 10 INTEGER, 4 REAL, 1 STRING, 3 BOOLEAN or LOGICAL, and "list" for a list type. */
function basicType(s: SchemaIndex, name: string): number | "list" | undefined {
  const code = exportsByName[name.toUpperCase()];
  if (typeof code !== "number") return undefined;
  const init = runtime.TypeInitialisers[s]?.[code];
  if (!init) return undefined;
  try {
    return init(0).type;
  } catch {
    return "list"; // a list type's initialiser takes an array
  }
}

/** Whether a name is an entity of the schema (any case). */
function isEntity(s: SchemaIndex, name: string): boolean {
  return entitiesOf(s).has(name.toUpperCase());
}

/** The STEP form of a string: a quote doubled, a backslash doubled, other characters in \X2\ groups. */
export function stepString(text: string): string {
  let out = "";
  let wide = "";
  const flush = (): void => {
    if (wide) {
      out += `\\X2\\${wide}\\X0\\`;
      wide = "";
    }
  };
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x20 && code <= 0x7e) {
      flush();
      out += ch === "'" ? "''" : ch === "\\" ? "\\\\" : ch;
    } else {
      for (const unit of ch) {
        // UCS-2 units, four hex digits each, as \X2\ takes them
        const u = unit.codePointAt(0) ?? 0;
        const units = u > 0xffff ? [0xd800 + ((u - 0x10000) >> 10), 0xdc00 + ((u - 0x10000) & 0x3ff)] : [u];
        for (const v of units) wide += v.toString(16).toUpperCase().padStart(4, "0");
      }
    }
  }
  flush();
  return `'${out}'`;
}

/** A STEP REAL: always with a decimal point, as the writer keeps them. */
export function realText(x: number): string {
  if (!Number.isFinite(x)) throw new Error("a real value is not a finite number");
  let s = String(x);
  if (s.includes("e")) {
    let [mantissa, exponent] = s.split("e");
    if (!mantissa.includes(".")) mantissa += ".";
    s = `${mantissa}E${exponent}`;
  } else if (!s.includes(".")) s += ".";
  return s;
}

/** A STEP INTEGER. */
function integerText(x: number): string {
  if (!Number.isInteger(x)) throw new Error(`${x} is not a whole number, where an INTEGER is wanted`);
  return BigInt(x).toString();
}

/**
 * The numbers in a list written as one text. GeometryGym writes `"0 0 0"`; the ifcXML attribute of a
 * point list is a flat list of its coordinates, space-separated, with decimal commas (`"2,8 -79,5"` is
 * 2.8 and -79.5), grouped by the point's dimension (IfcCartesianPointList2D and 3D). Otherwise a list of
 * lists is written `"1,2 3,4"`.
 */
function numbersIn(text: string, depth: number, cls: string, notes: string[]): unknown[] {
  const words = text.trim().split(/\s+/).filter((w) => w !== "");
  const dim = /2D$/i.test(cls) ? 2 : /3D$/i.test(cls) ? 3 : 0;
  const read = (w: string): number => {
    if (/^[+-]?\d+,\d+(E[+-]?\d+)?$/i.test(w) && dim > 0) {
      notes.push(`${cls} has the coordinate ${w} with a decimal comma, and is read as a point`);
      return Number(w.replace(",", "."));
    }
    return Number(w);
  };
  if (depth <= 1) return words.map(read);
  if (dim > 0) {
    const flat = words.map(read);
    const points: number[][] = [];
    for (let i = 0; i + dim <= flat.length; i += dim) points.push(flat.slice(i, i + dim));
    return points;
  }
  return words.map((w) => w.split(",").map(Number));
}

/** An attribute's value as the SPF writer takes it, after the reader has read the encoding's text. */
interface Output {
  spf: string;
  notes: string[];
}

/** An entity as the readers build it: its `type`, its `id` when it has one, and its attributes by name. */
type Node = Record<string, unknown>;

/**
 * Writes the entities of a model (the readers' objects) as SPF. Pass one numbers every entity in the
 * order it is met and records each id; pass two writes each line, its attributes in the schema's order.
 */
class Writer {
  readonly entities: Map<string, EntityInfo>;
  readonly numbers = new Map<Node, number>();
  readonly ids = new Map<string, number>();
  readonly lines: { n: number; node: Node; info: EntityInfo }[] = [];
  readonly notes: string[] = [];

  constructor(readonly schema: SchemaIndex) {
    this.entities = entitiesOf(schema);
  }

  /** Pass one: number the entity `value` holds and every entity under it. */
  number(value: unknown, decl = ""): void {
    if (Array.isArray(value)) {
      for (const v of value) this.number(v, decl);
      return;
    }
    if (!isNode(value) || isReference(value)) return;
    // an entity written without its type (IFC.JAVA's unit assignment) takes the class its attribute declares
    if (typeof value.type !== "string" && decl !== "") value.type = decl;
    const type = typeof value.type === "string" ? value.type : "";
    if (type !== "" && !this.entities.has(type.toUpperCase()) && basicType(this.schema, type) === undefined) {
      throw new Error(`${type} is neither an entity nor a type of the schema`);
    }
    if (!this.entities.has(type.toUpperCase())) {
      for (const [k, v] of Object.entries(value)) if (k !== "type") this.number(v);
      return;
    }
    const id = idOf(value, this.entities.get(type.toUpperCase())!);
    if (id !== undefined && this.ids.has(id)) return; // met again: written once, referred to by its id
    const n = this.lines.length + 1;
    this.numbers.set(value, n);
    if (id !== undefined) this.ids.set(id, n);
    // an XML id (the file's own name for the entity, which its refs use) is also an id for refs, whatever its GlobalId is
    if (typeof value.id === "string" && !this.ids.has(value.id)) this.ids.set(value.id, n);
    const info = this.entities.get(type.toUpperCase())!;
    this.lines.push({ n, node: value, info });
    // each attribute's value is numbered with the class its kind declares; other keys (inverses) with none
    const kindOfKey = new Map(info.attrs.map((a) => [a.name.toLowerCase(), kindOf(a.kind).decl]));
    for (const [k, v] of Object.entries(value)) if (k !== "type" && k !== "id") this.number(v, kindOfKey.get(k.toLowerCase()) ?? "");
  }

  /** Pass two: one line per entity, its attributes in the schema's order. */
  lineFor(line: { n: number; node: Node; info: EntityInfo }): string {
    const { node, info } = line;
    const byLower = new Map<string, string>();
    for (const k of Object.keys(node)) byLower.set(k.toLowerCase(), k);
    const used = new Set<string>();
    const attrs = info.attrs.map((attr) => {
      const key = byLower.get(attr.name.toLowerCase());
      if (key === undefined) return "$";
      used.add(key);
      return this.step(node[key], attr.kind, `${info.name}.${attr.name}`);
    });
    // a key the schema does not have is an error when it holds a basic value, and an inverse when it holds entities
    for (const [k, v] of Object.entries(node)) {
      if (used.has(k) || k === "type" || k === "href" || k === "ref") continue;
      if (k.toLowerCase() === "id" || k.toLowerCase() === "globalid") continue; // an identity the file gives, not an attribute
      if (isNode(v) || Array.isArray(v)) this.notes.push(`${info.name}.${k} is an inverse attribute, which a STEP file does not store, so it is not written`);
      else throw new Error(`${info.name} has no attribute ${k}`);
    }
    return `#${line.n}=${info.name}(${attrs.join(",")});`;
  }

  /** One attribute's value: `$` for none, a list in brackets, or the value's STEP form. */
  step(value: unknown, kind: string, where: string): string {
    if (value === null || value === undefined) return "$";
    const k = kindOf(kind);
    if (k.depth > 0) return this.list(value, k, where);
    return this.scalar(value, k.base, k.decl, where);
  }

  /** A list: an array, or a text of numbers (GeometryGym writes `"0 0 0"`), or one item when the file gives one. */
  list(value: unknown, k: Kind, where: string): string {
    const inner: Kind = { depth: k.depth - 1, base: k.base, decl: k.decl };
    if (typeof value === "string") {
      if (k.base !== "n" && k.base !== "i") throw new Error(`${where} is a list written as one text`);
      const items = numbersIn(value, k.depth, where.split(".")[0], this.notes);
      return `(${items.map((v) => (Array.isArray(v) ? `(${v.map((x) => this.number1(x, k.base, where)).join(",")})` : this.number1(v, k.base, where))).join(",")})`;
    }
    const items = Array.isArray(value) ? value : [value];
    return `(${items.map((v) => (inner.depth > 0 ? this.list(v, inner, where) : this.scalar(v, inner.base, inner.decl, where))).join(",")})`;
  }

  number1(v: unknown, base: string, where: string): string {
    if (typeof v === "string" && /^[+-]?\d+,\d+(E[+-]?\d+)?$/i.test(v.trim())) {
      // buildingSMART's ADD2_TC1 ifcXML examples write one real with a decimal comma (Precision="0,0001"); read it as the point it is
      this.notes.push(`${where} is written "${v.trim()}" with a decimal comma, and is read as a point`);
      v = Number(v.trim().replace(",", "."));
    }
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) v = Number(v);
    if (typeof v !== "number" || Number.isNaN(v)) throw new Error(`${where} has a value that is not a number`);
    return base === "i" ? integerText(v) : realText(v);
  }

  /** A basic value, a reference, an enumeration or a typed wrapper, by its kind. */
  scalar(value: unknown, base: string, decl: string, where: string): string {
    if (value === null || value === undefined) return "$";
    if (value === "*") return "*"; // a derived attribute, which the file gives as `*`
    // a list of a type whose kind the table does not give: its items written as they come
    if (Array.isArray(value)) return `(${value.map((v) => this.scalar(v, "s", "", where)).join(",")})`;
    if (isNode(value)) {
      if (isReference(value)) return this.refText(value.ref ?? value.href, where);
      if (typeof value.type === "string" && this.entities.has(value.type.toUpperCase())) {
        const n = this.numbers.get(value);
        if (n !== undefined) return `#${n}`;
        return this.refText(idOf(value, this.entities.get(value.type.toUpperCase())!), where);
      }
      if (typeof value.type === "string") {
        // a SELECT takes its typed value (`IFCLABEL('x')`); a plain attribute takes the value inside the wrapper
        if (base === "x" || base === "r") return this.typed(value, where);
        return this.scalar(onlyValue(value, where), base, decl, where);
      }
      throw new Error(`${where} has an object with no type`);
    }
    if (base === "r") {
      if (typeof value === "string") return this.refText(value, where);
      throw new Error(`${where} should refer to ${decl || "an entity"}, and the value is not an id`);
    }
    if (base === "e") {
      if (typeof value !== "string") throw new Error(`${where} is an enumeration, and the value is not a name`);
      return `.${value.replace(/^\.|\.$/g, "").toUpperCase()}.`;
    }
    if (base === "b") {
      if (typeof value === "boolean") return value ? ".T." : ".F.";
      const t = String(value).toLowerCase();
      if (t === "true" || t === "t") return ".T.";
      if (t === "false" || t === "f") return ".F.";
      if (t === "unknown" || t === "u") return ".U.";
      throw new Error(`${where} is a boolean, and the value is ${JSON.stringify(value)}`);
    }
    if (base === "i" || base === "n") {
      if (typeof value === "string" && base === "n") return this.number1(value, "n", where);
      const x = typeof value === "string" ? Number(value) : value;
      if (typeof x !== "number" || Number.isNaN(x)) throw new Error(`${where} is a number, and the value is ${JSON.stringify(value)}`);
      return base === "i" ? integerText(x) : realText(x);
    }
    // a basic value of no known kind: a text, a boolean, or a number (an integer when it is whole)
    if (typeof value === "string") return stepString(value);
    if (typeof value === "boolean") return value ? ".T." : ".F.";
    if (typeof value === "number") return Number.isInteger(value) ? integerText(value) : realText(value);
    throw new Error(`${where} has a value the reader does not take`);
  }

  /** A typed wrapper: `IFCLENGTHMEASURE(3.)`. Its one value is the only key but `type`. */
  typed(node: Node, where: string): string {
    const type = String(node.type).toUpperCase();
    const v = onlyValue(node, where);
    const kind = basicType(this.schema, type);
    if (kind === undefined) throw new Error(`${where} has a type ${node.type} that the schema does not have`);
    if (kind === "list") return `${type}(${this.step(v, guessListKind(v), where)})`;
    if (kind === 10) return `${type}(${this.number1(typeof v === "string" ? Number(v) : v, "i", where)})`;
    if (kind === 4) return `${type}(${this.number1(typeof v === "string" ? Number(v) : v, "n", where)})`;
    if (kind === 1) return `${type}(${stepString(String(v))})`;
    return `${type}(${this.scalar(v, "b", "", where)})`;
  }

  refText(id: unknown, where: string): string {
    if (typeof id !== "string") throw new Error(`${where} refers to something that has no id`);
    const n = this.ids.get(id);
    if (n === undefined) throw new Error(`${where} refers to ${id}, which the file does not define`);
    return `#${n}`;
  }

  /** The whole file: header, data, and the notes for what was not written. */
  file(header: string[]): string {
    const data = this.lines.map((line) => this.lineFor(line));
    return [
      "ISO-10303-21;",
      "HEADER;",
      ...header,
      "ENDSEC;",
      "DATA;",
      ...data,
      "ENDSEC;",
      "END-ISO-10303-21;",
      "",
    ].join("\n");
  }
}

/** The kind of a list typed by a wrapper: integers when every number is whole, reals otherwise, nested when its items are lists. */
function guessListKind(v: unknown): string {
  const nums: number[] = [];
  let nested = false;
  const walk = (x: unknown, depth: number): void => {
    if (Array.isArray(x)) {
      if (depth > 0) nested = true;
      for (const y of x) walk(y, depth + 1);
    } else if (typeof x === "string") {
      for (const w of x.split(/[\s,]+/)) if (w !== "") nums.push(Number(w));
    } else if (typeof x === "number") nums.push(x);
  };
  walk(v, 0);
  const base = nums.every((n) => Number.isInteger(n)) ? "i" : "n";
  return (nested ? "LL" : "L") + base;
}

/** The one value a typed wrapper holds, besides its `type` and `id`. */
function onlyValue(node: Node, where: string): unknown {
  const keys = Object.keys(node).filter((k) => k !== "type" && k !== "id");
  // a typed value with no value (IFC.JAVA's `{"type": "IfcLabel"}` for an empty Phase) is an attribute with none: `$`
  if (keys.length === 0) return null;
  if (keys.length !== 1) throw new Error(`${where} has a typed value ${String(node.type)} with ${keys.length} values, where it has one`);
  return node[keys[0]];
}

function isNode(v: unknown): v is Node {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** A reference object: `{"ref": id}` or `{"href": id}`, with or without a type. */
function isReference(v: Node): boolean {
  return (typeof v.ref === "string" || typeof v.href === "string") && !Object.keys(v).some((k) => k !== "type" && k !== "ref" && k !== "href");
}

/**
 * An entity's id: its `globalId` (ifcJSON, IFC.JAVA), else its `id` (GeometryGym, XML). An `id` key is
 * no id when the entity has an attribute of that name (IfcPerson's Id).
 */
function idOf(node: Node, info: EntityInfo): string | undefined {
  const keys = Object.keys(node);
  const global = keys.find((k) => k.toLowerCase() === "globalid" && typeof node[k] === "string");
  if (global !== undefined) return node[global] as string;
  const hasIdAttr = info.attrs.some((a) => a.name.toLowerCase() === "id");
  const id = keys.find((k) => k.toLowerCase() === "id" && typeof node[k] === "string");
  return id !== undefined && !hasIdAttr ? (node[id] as string) : undefined;
}

/** The header of an SPF file, from the header the reader found, with the defaults for what it does not give. */
function headerLines(schemaName: string, h: Node): string[] {
  const text = (v: unknown, fallback: string): string => (typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v.join(", ") : fallback);
  const list = (v: unknown): string => (typeof v === "string" ? `(${stepString(v)})` : Array.isArray(v) ? `(${v.map((x) => stepString(String(x))).join(",")})` : "('')");
  const desc = isNode(h.FILE_DESCRIPTION) ? h.FILE_DESCRIPTION : {};
  const name = isNode(h.FILE_NAME) ? h.FILE_NAME : {};
  const description = desc.description ?? h.description;
  return [
    `FILE_DESCRIPTION(${list(description)},${stepString(text(desc.implementation_level, "2;1"))});`,
    `FILE_NAME(${stepString(text(name.name ?? h.name, ""))},${stepString(text(name.time_stamp ?? h.timeStamp, ""))},${list(name.author)},${list(name.organization)},${stepString(text(name.preprocessor_version ?? h.preprocessorVersion, ""))},${stepString(text(name.originating_system ?? h.originatingSystem, ""))},${stepString(text(name.authorization, ""))});`,
    `FILE_SCHEMA((${stepString(schemaName)}));`,
  ];
}

/** The schema a header names, as web-ifc numbers it; an IFC2X2 file, which web-ifc has no schema for, is refused by name. */
function schemaOf(name: string): SchemaIndex {
  const n = name.toUpperCase();
  if (n.startsWith("IFC2X3")) return 1;
  if (n.startsWith("IFC4X3")) return 3;
  if (n.startsWith("IFC4")) return 2;
  throw new Error(`it is ${name}, a schema Rodeo doesn't read`);
}

/** The IFC-JSON text as SPF, with the notes for what was not written (inverse attributes). */
/**
 * The IFC-JSON text as SPF, with the notes for what was not written (inverse attributes). Read in ifc.wasm (../rust/src/text.rs)
 * once the program hands the module over; the TypeScript below gives the same text and notes either way.
 */
export function ifcJsonToSpfWithNotes(text: string): Output {
  // the module holds the schema tables (rust/src/schema_tables.bin, schemaTablesBlob's); the TypeScript asks web-ifc itself
  const out = wasm.inUse() ? wasm.call(30, [text]) : NO_WASM;
  return out === NO_WASM ? ifcJsonToSpfWithNotesTs(text) : (out as Output);
}

export function ifcJsonToSpfWithNotesTs(text: string): Output {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    throw new Error("it isn't IFC-JSON: its text is not JSON");
  }
  const notes: string[] = [];
  // the entities: under `data` or `DATA` (with a header beside them), or the root itself, or a list of them
  let entities: unknown[];
  let header: Node = {};
  if (Array.isArray(root)) entities = root;
  else if (isNode(root) && (Array.isArray(root.data) || Array.isArray(root.DATA))) {
    entities = (root.data ?? root.DATA) as unknown[];
    header = isNode(root.HEADER) ? root.HEADER : root;
  } else if (isNode(root) && typeof root.type === "string") entities = [root];
  else throw new Error("it isn't IFC-JSON: it holds no entities");
  const fileSchema = isNode(header.FILE_SCHEMA) ? header.FILE_SCHEMA.schema_identifiers : header.schemaIdentifier ?? header.schemaIdentifiers;
  const schemaText = String(firstOf(fileSchema) ?? "");
  let s: SchemaIndex = 2;
  if (schemaText) s = schemaOf(schemaText);
  else notes.push("the file names no schema: IFC4 is assumed");
  const writer = new Writer(s);
  for (const e of entities) writer.number(e);
  for (const note of writer.notes) notes.push(note);
  const spf = writer.file(headerLines(schemaText || SCHEMA_NAMES[s], header));
  return { spf, notes: [...new Set(notes)] };
}

function firstOf(v: unknown): unknown {
  return Array.isArray(v) ? v[0] : v;
}

/** IFC-JSON as SPF text: what `parseIfc` reads. Throws an Error naming what it cannot read. */
export function ifcJsonToSpf(text: string): string {
  return ifcJsonToSpfWithNotes(text).spf;
}

/* ---------- IFC-XML ---------- */

/** An XML element, with its attributes and children; the text is what lies between its tags. */
interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string;
}

/** A small XML reader for the ifcXML files: elements, attributes, text, comments and the prolog. */
export function parseXml(text: string): XmlElement {
  const src = text.replace(/^﻿/, "");
  const decode = (s: string): string =>
    s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
      if (e === "amp") return "&";
      if (e === "lt") return "<";
      if (e === "gt") return ">";
      if (e === "quot") return '"';
      if (e === "apos") return "'";
      return String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    });
  const root: XmlElement = { name: "#document", attrs: {}, children: [], text: "" };
  const stack: XmlElement[] = [root];
  const tag = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tag.exec(src)) !== null) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) {
      top.text += m[1];
    } else if (m[6] !== undefined) {
      top.text += decode(m[6]);
    } else if (m[3] !== undefined) {
      const closing = m[2] === "/";
      if (closing) {
        if (stack.length > 1) stack.pop();
      } else {
        const el: XmlElement = { name: m[3].replace(/^[^:]*:/, ""), attrs: {}, children: [], text: "" };
        const attr = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let a: RegExpExecArray | null;
        while ((a = attr.exec(m[4] ?? "")) !== null) el.attrs[a[1]] = decode(a[2] ?? a[3] ?? "");
        top.children.push(el);
        if (m[5] !== "/") stack.push(el);
      }
    }
  }
  return root;
}

/** The local name of an attribute: `xsi:type` stays as it is, the rest drop any prefix. */
function localAttr(name: string): string {
  return name.startsWith("xsi:") ? name : name.replace(/^[^:]*:/, "");
}

/** The attribute of a relation that names the entity it is nested under, by the element's name. */
const INVERSE_TO: Record<string, string> = {
  IsDecomposedBy: "RelatingObject",
  ContainsElements: "RelatingStructure",
  IsDefinedBy: "RelatedObjects",
  HasAssociations: "RelatedObjects",
  ContainedInStructure: "RelatedElements",
  HasSubContexts: "ParentContext",
  IsTypedBy: "RelatedObjects",
};

/** The relation class an inverse element stands for, when its element has no xsi:type (IsTypedBy is an IfcRelDefinesByType). */
const INVERSE_CLASS: Record<string, string> = { IsTypedBy: "IfcRelDefinesByType" };

/** A relation that names its entity by reference (href) is set once the whole file is read: the entity may come later. */
let pendingBacks: { id: string; back: string; pid: string }[] = [];

/** The entities of a converted tree by their ids, found anywhere in it. */
function nodesById(nodes: Node[]): Map<string, Node> {
  const byId = new Map<string, Node>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) for (const x of v) walk(x);
    else if (isNode(v)) {
      if (typeof v.id === "string" && !byId.has(v.id)) byId.set(v.id, v);
      for (const x of Object.values(v)) walk(x);
    }
  };
  walk(nodes);
  return byId;
}

/**
 * The entities the file names by reference (ref or href) that the containment walk did not reach (a wall
 * named by a material association, where the wall sits under another relation): each is converted from its
 * own element, so that the reference has an entity to point at.
 */
function unreachedEntities(s: SchemaIndex, root: XmlElement, nodes: Node[], notes: string[]): Node[] {
  const refIds = new Set<string>();
  const raw = new Map<string, XmlElement>();
  const walk = (el: XmlElement): void => {
    if (el.attrs.ref !== undefined) refIds.add(el.attrs.ref);
    if (el.attrs.href !== undefined) refIds.add(el.attrs.href);
    if (el.attrs.id !== undefined && !raw.has(el.attrs.id)) raw.set(el.attrs.id, el);
    for (const c of el.children) walk(c);
  };
  walk(root);
  const extra: Node[] = [];
  const have = nodesById(nodes);
  for (let again = true; again; ) {
    again = false;
    for (const id of refIds) {
      if (have.has(id)) continue;
      const el = raw.get(id);
      if (el === undefined) continue;
      const t = el.attrs["xsi:type"] ?? el.name;
      if (!isEntity(s, t)) continue;
      const n = xmlNode(s, notes, el, entityName(s, t));
      extra.push(n);
      for (const [k, v] of nodesById([n])) have.set(k, v);
      again = true;
    }
  }
  return extra;
}

/** Sets the back attribute on every entity the file names by reference, found by its id anywhere in the tree. */
function applyPendingBacks(nodes: Node[]): void {
  const byId = nodesById(nodes);
  for (const p of pendingBacks) {
    const target = byId.get(p.id);
    if (target !== undefined) setBack(target, p.back, p.pid);
  }
  pendingBacks = [];
}

let autoIds = 0;
/** An id for an entity that has none, so that the relations nested under it can name it. */
function autoId(node: Node): string {
  const id = `ifcxml-${++autoIds}`;
  node.id = id;
  return id;
}

/** Sets a relation's attribute `name` to the entity `id` (a list gets it appended). */
function setBack(rel: Node, name: string, id: string): void {
  const key = Object.keys(rel).find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
  const v = rel[key];
  if (name === "RelatedObjects" || name === "RelatedElements") rel[key] = [...(Array.isArray(v) ? v : []), { ref: id }];
  else if (v === undefined) rel[key] = { ref: id };
}

/** An XML element as a reader Node: its class (the type it names, else `fallback`), its attributes and its children. */
function xmlNode(s: SchemaIndex, notes: string[], el: XmlElement, fallback: string): Node {
  const t = el.attrs["xsi:type"] ?? el.attrs.type;
  const cls = t !== undefined && isEntity(s, t) ? entityName(s, t) : fallback;
  const node: Node = { type: cls };
  for (const [k, v] of Object.entries(el.attrs)) {
    const name = localAttr(k);
    if (name === "type" || name.startsWith("xsi") || name.startsWith("xmlns") || name === "ref" || name === "href" || name === "path" || name === "pos") continue;
    if (name === "id") node.id = v;
    else node[name] = v;
  }
  if (el.attrs.ref !== undefined) node.ref = el.attrs.ref;
  const attrsOf = new Map((entitiesOf(s).get(cls.toUpperCase())?.attrs ?? []).map((a) => [a.name.toLowerCase(), a]));
  // a child named for an attribute holds its value; a child that holds entities (an inline entity, or an
  // inverse the file writes out) is kept under its name, so its entities are still numbered; any other
  // child is not an attribute of the entity, and is left out
  for (const child of el.children) {
    const attr = attrsOf.get(child.name.toLowerCase());
    const back = INVERSE_TO[child.name];
    const relClass = INVERSE_CLASS[child.name];
    // the relation element is checked before the attributes: IsTypedBy is an inverse, listed among the attributes
    if (back !== undefined && relClass !== undefined && holdsEntity(s, child)) {
      // a relation element named for its inverse (IsTypedBy): its own class, nested under the entity it relates
      const pid = idOf(node, entitiesOf(s).get(cls.toUpperCase()) ?? { name: cls, attrs: [] }) ?? autoId(node);
      const rel = xmlNode(s, notes, child, relClass);
      setBack(rel, back, pid);
      node[child.name] = rel;
    } else if (attr) node[attr.name] = xmlValue(s, notes, child, attr.kind);
    else if (back !== undefined && holdsEntity(s, child)) {
      // the file nests a relation under the entity it relates (IsDecomposedBy under its parent): the relation
      // names that entity in its attribute `back`, and is kept under its element's name to be numbered
      const pid = idOf(node, entitiesOf(s).get(cls.toUpperCase()) ?? { name: cls, attrs: [] }) ?? autoId(node);
      const rel = xmlValue(s, notes, child, "");
      const rels = Array.isArray(rel) ? rel : [rel];
      for (const r of rels) {
        if (isNode(r)) setBack(r, back, pid);
        else if (typeof (r as { ref?: unknown }).ref === "string") pendingBacks.push({ id: (r as { ref: string }).ref, back, pid });
      }
      node[child.name] = rel;
    } else if (holdsEntity(s, child)) node[child.name] = xmlValue(s, notes, child, "");
    else notes.push(`${cls}.${child.name} is not an attribute of ${cls}, so it is not written`);
  }
  return node;
}

/** Whether an element is an entity, or holds one (an inline entity or a list of them) at any depth. */
function holdsEntity(s: SchemaIndex, el: XmlElement): boolean {
  const t = el.attrs["xsi:type"] ?? el.attrs.type;
  return isEntity(s, el.name) || (t !== undefined && isEntity(s, t)) || el.children.some((c) => holdsEntity(s, c));
}

/** The value of a child element: a reference, an entity, a typed wrapper, a list of them, or the text of a basic value. */
function xmlValue(s: SchemaIndex, notes: string[], el: XmlElement, kind: string): unknown {
  const k = kindOf(kind);
  if (el.attrs.ref !== undefined) return { ref: el.attrs.ref };
  if (el.attrs.href !== undefined) return { ref: el.attrs.href };
  const type = el.attrs["xsi:type"] ?? el.attrs.type;
  if (type !== undefined && isEntity(s, type)) return xmlNode(s, notes, el, entityName(s, type));
  if (type !== undefined && basicType(s, type) !== undefined) return { type, value: el.attrs.value ?? el.text.trim() };
  if (el.name.endsWith("-wrapper")) return { type: el.name.slice(0, -"-wrapper".length), value: el.text.trim() };
  // a single entity whose element holds its attributes, with no element of its class (the unit assignment's Units)
  if (k.base === "r" && k.depth === 0 && k.decl && !el.children.some((c) => isEntity(s, c.name) || c.attrs.ref !== undefined)) {
    if (el.children.length > 0 || Object.keys(el.attrs).length > 0) return xmlNode(s, notes, el, entityName(s, k.decl));
  }
  if (el.children.length > 0) {
    const items = el.children.map((c) => {
      if (c.attrs.ref !== undefined || c.attrs.href !== undefined) return { ref: c.attrs.ref ?? c.attrs.href };
      if (isEntity(s, c.name)) return xmlNode(s, notes, c, entityName(s, c.name));
      return xmlValue(s, notes, c, k.decl ? `r:${k.decl}` : "");
    });
    if (k.depth > 0) return items;
    return items.length === 1 ? items[0] : items;
  }
  // no children: a reference, or an entity of the attribute's declared class with its values as attributes
  const hasValues = Object.keys(el.attrs).some((a) => !["id", "value", "type", "xsi:type"].includes(a));
  if (k.base === "r" && k.decl && (hasValues || el.attrs.id !== undefined)) return xmlNode(s, notes, el, k.decl);
  if (k.depth > 0) return el.text.trim() === "" ? [] : el.text.trim();
  return el.attrs.value ?? el.text.trim();
}

/** The schema's spelling of an entity's name (the XML may spell it in another case). */
function entityName(s: SchemaIndex, name: string): string {
  return entitiesOf(s).get(name.toUpperCase())?.name ?? name;
}

/** IFC-XML as SPF text: what `parseIfc` reads. Throws an Error naming what it cannot read. */
/** The IFC-XML text as SPF, with its notes: read in ifc.wasm once handed over, else as ifcXmlToSpfWithNotesTs. */
export function ifcXmlToSpfWithNotes(text: string): Output {
  // the module holds the schema tables (rust/src/schema_tables.bin, schemaTablesBlob's); the TypeScript asks web-ifc itself
  const out = wasm.inUse() ? wasm.call(31, [text]) : NO_WASM;
  return out === NO_WASM ? ifcXmlToSpfWithNotesTs(text) : (out as Output);
}

export function ifcXmlToSpfWithNotesTs(text: string): Output {
  autoIds = 0; // the ids the reader gives entities count within one file, so a file's output does not depend on the files before it
  const doc = parseXml(text);
  const root = doc.children[0];
  if (!root) throw new Error("it isn't IFC-XML: it has no element");
  // the schema from the namespace or the schema location the root names
  const where = `${root.attrs.xmlns ?? ""} ${Object.values(root.attrs).join(" ")}`;
  const notes: string[] = [];
  let s: SchemaIndex = 2;
  if (/IFC2X3/i.test(where)) s = 1;
  else if (/IFC4X3/i.test(where)) s = 3;
  else if (/IFC4/i.test(where)) s = 2;
  else notes.push("the file names no schema: IFC4 is assumed");
  // the root holds the entities, or is the one entity (IFC.JAVA's XML, whose root is the project)
  const holder = isEntity(s, root.name) || root.attrs.type !== undefined ? { ...root, children: [root] } : root;
  const entities = holder.children.filter((c) => isEntity(s, c.name) || c.attrs["xsi:type"] !== undefined);
  const others = holder.children.filter((c) => !entities.includes(c));
  for (const c of others) if (!/header/i.test(c.name)) notes.push(`${c.name} is not an entity, so it is not written`);
  if (others.length && others.some((c) => /header/i.test(c.name))) notes.push("the XML header is not read: the SPF header is written with defaults");
  const writer = new Writer(s);
  pendingBacks = [];
  const nodes = entities.map((c) => xmlNode(s, notes, c, entityName(s, c.name)));
  applyPendingBacks(nodes);
  for (const n of unreachedEntities(s, doc, nodes, notes)) nodes.push(n);
  for (const n of nodes) writer.number(n);
  for (const note of writer.notes) notes.push(note);
  const spf = writer.file(headerLines(SCHEMA_NAMES[s], {}));
  return { spf, notes: [...new Set(notes)] };
}

/** IFC-XML as SPF text: what `parseIfc` reads. Throws an Error naming what it cannot read. */
export function ifcXmlToSpf(text: string): string {
  return ifcXmlToSpfWithNotes(text).spf;
}

let schemaTablesCache: unknown;
/**
 * What ifc.wasm needs of the three schemas, once: `[table(IFC2X3), table(IFC4), table(IFC4X3)]`, each table
 * `[entities, types]`. An entity is `[name, [attr, kind, attr, kind, …]]` with the attributes in web-ifc's order and
 * each kind resolved (entitiesOf's own); a type is `[name, kind]`, kind its basic type's code or "list" (basicType's
 * answer). Every upper-case name web-ifc exports is listed, so any name the converter asks about gets the same answer.
 */
export function schemaTables(): unknown {
  if (schemaTablesCache !== undefined) return schemaTablesCache;
  const exp = lib as unknown as Record<string, unknown>;
  const out = ([1, 2, 3] as const).map((s) => {
    const entities = [...entitiesOf(s).values()].map((e) => [e.name, e.attrs.flatMap((a) => [a.name, a.kind])]);
    const types: [string, number | "list"][] = [];
    for (const key of Object.keys(exp)) {
      const code = exp[key];
      if (typeof code !== "number" || key !== key.toUpperCase()) continue;
      const init = runtime.TypeInitialisers[s]?.[code];
      if (!init) continue;
      let kind: number | "list";
      try {
        kind = init(0).type;
      } catch {
        kind = "list";
      }
      types.push([key, kind]);
    }
    return [entities, types];
  });
  schemaTablesCache = out;
  return out;
}

/**
 * schemaTables as the bytes ifc.wasm is built with (rust/src/schema_tables.bin, written by rust/schema_tables_gen.ts and
 * checked against this by ifcWasm.check.ts), so the module needs no tables at run time: building them walks every type
 * web-ifc has (65 to 70 ms on a first call) and their encoding is 525 KB. Every string once (a count, then each as a
 * length byte and its UTF-8), then for each schema its entities (a count, then the name's string, the attribute count,
 * and each attribute's name and kind strings, all u16 little-endian) and its types (a count, then the name's string and
 * the kind, an i16 with -1 for "list").
 */
export function schemaTablesBlob(tables = schemaTables() as [[string, string[]][], [string, number | "list"][]][]): Uint8Array {
  const strings: string[] = [];
  const at = new Map<string, number>();
  const id = (t: string): number => {
    let i = at.get(t);
    if (i === undefined) {
      i = strings.length;
      strings.push(t);
      at.set(t, i);
    }
    return i;
  };
  const body: number[] = [];
  const u16 = (n: number): void => {
    if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new Error(`schemaTablesBlob: ${n} does not fit a u16`);
    body.push(n & 0xff, n >> 8);
  };
  for (const [entities, types] of tables) {
    u16(entities.length);
    for (const [name, flat] of entities) {
      u16(id(name));
      if (flat.length / 2 > 0xff) throw new Error(`schemaTablesBlob: ${name} has ${flat.length / 2} attributes`);
      body.push(flat.length / 2);
      for (const t of flat) u16(id(t));
    }
    u16(types.length);
    for (const [name, kind] of types) {
      u16(id(name));
      const k = kind === "list" ? -1 : kind;
      if (!Number.isInteger(k) || k < -0x8000 || k > 0x7fff) throw new Error(`schemaTablesBlob: ${name}'s kind ${kind} does not fit an i16`);
      u16(k & 0xffff);
    }
  }
  const text = new TextEncoder();
  const head: number[] = [];
  head.push(strings.length & 0xff, strings.length >> 8);
  for (const t of strings) {
    const b = text.encode(t);
    if (b.length > 0xff) throw new Error(`schemaTablesBlob: a name of ${b.length} bytes`);
    head.push(b.length, ...b);
  }
  const out = new Uint8Array(head.length + body.length);
  out.set(head, 0);
  out.set(body, head.length);
  return out;
}
