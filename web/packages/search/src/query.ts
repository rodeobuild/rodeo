// Select by Query: one line that says which objects to select. Grammar:
//
//   <kind> [where <cond> ((and | or) <cond>)*] [on <layer name> | on all]
//   cond  = <field> <op> <value>
//   op    = = | != | > | < | >= | <= | contains | startswith
//
// `and` binds tighter than `or`. Kinds: objects, lines, rectangles, polygons,
// polylines, arcs (circles, ovals), text, images, groups, symbols, other, or a
// plug-in's name (walls, doors, windows: singular or plural). Fields: kind, class,
// layer, name, text, symbol, linetype, fill, pen, lineweight, width, height, area,
// length, x, y, and record.<Field> or record.<Format>.<Field> for plug-in parameters
// and attached records. Lengths are millimetres: a bare number, or 500mm, 30cm, 1.5m.
// Areas are square millimetres: 10m2, 500mm2, 3cm2. x and y are the centre of the
// object's bounds. Colours are a name, a #rrggbb value or a palette index. Quote a
// value with spaces: "Ground Floor". Objects are the drawing's real objects, not the
// parts inside symbol instances (select the instance to reach them). Pure: no DOM.

import type { BBox, ObjectInfo, ObjectRecord, RecordValue, Shape, VwxDocument } from "@rodeo.build/vwx";
import { arcRadii, isClosedShape, isFullArc, shapeBBox } from "@rodeo.build/geom/appShapes";
import { dist, unionBBox } from "@rodeo.build/geom/geom";
import { isDerivedId, namesOf } from "./describe.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export type Op = "=" | "!=" | ">" | "<" | ">=" | "<=" | "contains" | "startswith";

/** The fields a condition can name; `record` is written record.<Field> or record.<Format>.<Field>. */
export type Field =
  | "kind"
  | "class"
  | "layer"
  | "name"
  | "text"
  | "symbol"
  | "linetype"
  | "fill"
  | "pen"
  | "lineweight"
  | "width"
  | "height"
  | "area"
  | "length"
  | "x"
  | "y"
  | "record";

type FieldType = "text" | "colour" | "length" | "area" | "record";

const FIELD_TYPES: Readonly<Record<Exclude<Field, "record">, FieldType>> = {
  kind: "text",
  class: "text",
  layer: "text",
  name: "text",
  text: "text",
  symbol: "text",
  linetype: "text",
  fill: "colour",
  pen: "colour",
  lineweight: "length",
  width: "length",
  height: "length",
  length: "length",
  x: "length",
  y: "length",
  area: "area",
};

/** The field names as the help lists them. */
export const FIELD_LIST = "kind, class, layer, name, text, symbol, linetype, fill, pen, lineweight, width, height, area, length, x, y, record.Name";

/** A value as typed: its text, and its number in millimetres (or square millimetres) when it has one. */
export interface Value {
  readonly text: string;
  readonly num: number | null;
  readonly pos: number;
}

export interface Comparison {
  readonly type: "cmp";
  readonly field: Field;
  /** record fields: the format's name, or null for any format */
  readonly format: string | null;
  /** record fields: the field's name */
  readonly sub: string;
  readonly op: Op;
  readonly value: Value;
  readonly pos: number;
}

export interface Junction {
  readonly type: "and" | "or";
  readonly items: readonly Condition[];
}

export type Condition = Comparison | Junction;

export interface Query {
  /** the kind word as typed */
  readonly kind: string;
  readonly where: Condition | null;
  /** the layer's name, or null for every layer */
  readonly layer: string | null;
  readonly layerPos: number;
}

export interface ParseError {
  readonly error: string;
  /** index in the text where the problem starts */
  readonly pos: number;
}

export type Parsed = { readonly ok: true; readonly query: Query } | ({ readonly ok: false } & ParseError);

// ---- lexing -------------------------------------------------------------------

type TokKind = "word" | "string" | "op" | "end";

interface Tok {
  readonly kind: TokKind;
  readonly text: string;
  readonly pos: number;
}

const OPS: readonly string[] = ["!=", ">=", "<=", "=", ">", "<"];
const KEYWORDS = new Set(["where", "on", "and", "or"]);

function lex(src: string): Tok[] | ParseError {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '"') {
      const close = src.indexOf('"', i + 1);
      if (close === -1) return { error: "A quoted value needs a closing quote.", pos: i };
      out.push({ kind: "string", text: src.slice(i + 1, close), pos: i });
      i = close + 1;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      out.push({ kind: "op", text: op, pos: i });
      i += op.length;
      continue;
    }
    let j = i;
    while (j < src.length && !/\s/.test(src[j]) && src[j] !== '"' && !"=!<>".includes(src[j])) j++;
    if (j === i) return { error: `Unexpected "${c}".`, pos: i };
    out.push({ kind: "word", text: src.slice(i, j), pos: i });
    i = j;
  }
  out.push({ kind: "end", text: "", pos: src.length });
  return out;
}

// ---- parsing ------------------------------------------------------------------

type Fail = ParseError;
const isFail = (x: unknown): x is Fail => typeof x === "object" && x !== null && "error" in x;

const NUMBER = /^(-?(?:\d+\.?\d*|\.\d+))(mm2|cm2|m2|mm|cm|m)?$/i;
/** multipliers to millimetres (and to square millimetres for the squared units) */
const UNIT_MM: Readonly<Record<string, number>> = { "": 1, mm: 1, cm: 10, m: 1000, mm2: 1, cm2: 100, m2: 1e6 };

function isKeyword(t: Tok, ...words: string[]): boolean {
  return t.kind === "word" && words.includes(t.text.toLowerCase());
}

function parseValue(t: Tok, type: FieldType): Value | Fail {
  if (t.kind === "end") return { error: "Add a value after the operator.", pos: t.pos };
  if (t.kind === "op" || isKeyword(t, "and", "or", "on", "where")) {
    return { error: "Add a value after the operator.", pos: t.pos };
  }
  if (t.kind === "string") return { text: t.text, num: null, pos: t.pos };
  const norm = t.text.replace(/²/g, "2");
  const m = NUMBER.exec(norm);
  const unit = (m?.[2] ?? "").toLowerCase();
  if (m && type !== "text" && type !== "colour") {
    const num = Number.parseFloat(m[1]) * UNIT_MM[unit];
    if (type === "length" && unit.endsWith("2")) {
      return { error: `Lengths take mm, cm or m, such as 500, 30cm or 1.5m.`, pos: t.pos };
    }
    if (type === "area" && unit !== "" && !unit.endsWith("2")) {
      return { error: `Areas take square units, such as 10m2 or 500mm2.`, pos: t.pos };
    }
    return { text: t.text, num, pos: t.pos };
  }
  // a number in a text field, or a plain word: its text is what is compared
  const num = m ? Number.parseFloat(m[1]) * UNIT_MM[unit] : null;
  return { text: t.text, num, pos: t.pos };
}

const TEXT_OPS: readonly Op[] = ["=", "!=", ">", "<", ">=", "<=", "contains", "startswith"];
const NUMBER_OPS: readonly Op[] = ["=", "!=", ">", "<", ">=", "<="];
const COLOUR_OPS: readonly Op[] = ["=", "!=", "contains", "startswith"];

function opsFor(field: Field): readonly Op[] {
  if (field === "record") return TEXT_OPS;
  const type = FIELD_TYPES[field];
  if (type === "length" || type === "area") return NUMBER_OPS;
  if (type === "colour") return COLOUR_OPS;
  return TEXT_OPS;
}

/** Parses the field token: a field name, or record.Name / record.Format.Name. */
function parseField(t: Tok): { field: Field; format: string | null; sub: string } | Fail {
  if (t.kind !== "word") return { error: `Expected a field such as ${FIELD_LIST}.`, pos: t.pos };
  if (KEYWORDS.has(t.text.toLowerCase())) return { error: `Expected a field, not "${t.text}".`, pos: t.pos };
  const parts = t.text.split(".");
  const base = parts[0].toLowerCase();
  if (base === "record") {
    if (parts.length < 2 || parts.length > 3 || parts[parts.length - 1] === "") {
      return { error: "Name the record field, such as record.Width or record.Door.Width.", pos: t.pos };
    }
    return parts.length === 2
      ? { field: "record", format: null, sub: parts[1] }
      : { field: "record", format: parts[1], sub: parts[2] };
  }
  if (parts.length === 1 && base in FIELD_TYPES) return { field: base as Field, format: null, sub: "" };
  return { error: `"${t.text}" is not a field. Try ${FIELD_LIST}.`, pos: t.pos };
}

/** The operator a token names (symbols, or the words contains and startswith), or null. */
function parseOp(t: Tok, word: string): Op | null {
  if (t.kind === "op") return OPS.find((o) => o === t.text) ? (t.text as Op) : null;
  return word === "contains" || word === "startswith" ? word : null;
}

function parseComparison(p: Parser): Condition | Fail {
  const ft = p.take();
  if (ft.kind === "end") return { error: "Add a condition after where, such as name = \"Door\".", pos: ft.pos };
  const f = parseField(ft);
  if (isFail(f)) return f;
  const ot = p.take();
  const opWord = ot.kind === "word" ? ot.text.toLowerCase() : "";
  const op = parseOp(ot, opWord);
  if (op === null) {
    const msg = ot.kind === "end" ? "Add an operator after the field: = != > < >= <= contains startswith." : `Expected an operator, not "${ot.text}".`;
    return { error: msg, pos: ot.pos };
  }
  if (!opsFor(f.field).includes(op)) {
    const type = f.field === "record" ? "text" : FIELD_TYPES[f.field];
    const hint =
      type === "colour"
        ? "Colours compare with =, !=, contains or startswith."
        : type === "length" || type === "area"
          ? "Measurements compare with =, !=, >, <, >= or <=."
          : "This field does not take that operator.";
    return { error: hint, pos: ot.pos };
  }
  const vt = p.take();
  const type: FieldType = f.field === "record" ? "record" : FIELD_TYPES[f.field];
  const value = parseValue(vt, type);
  if (isFail(value)) return value;
  if ((type === "length" || type === "area") && value.num === null) {
    return { error: type === "length" ? "Give a length, such as 500, 30cm or 1.5m." : "Give an area, such as 10m2 or 500mm2.", pos: vt.pos };
  }
  return { type: "cmp", field: f.field, format: f.format, sub: f.sub, op, value, pos: ft.pos };
}

function parseAnd(p: Parser): Condition | Fail {
  const first = parseComparison(p);
  if (isFail(first)) return first;
  const items: Condition[] = [first];
  while (isKeyword(p.peek(), "and")) {
    p.take();
    const next = parseComparison(p);
    if (isFail(next)) return next;
    items.push(next);
  }
  return items.length === 1 ? first : { type: "and", items };
}

function parseOr(p: Parser): Condition | Fail {
  const first = parseAnd(p);
  if (isFail(first)) return first;
  const items: Condition[] = [first];
  while (isKeyword(p.peek(), "or")) {
    p.take();
    const next = parseAnd(p);
    if (isFail(next)) return next;
    items.push(next);
  }
  return items.length === 1 ? first : { type: "or", items };
}

class Parser {
  private i = 0;
  constructor(private readonly toks: readonly Tok[]) {}
  peek(): Tok {
    return this.toks[this.i];
  }
  take(): Tok {
    const t = this.toks[this.i];
    if (t.kind !== "end") this.i++;
    return t;
  }
}

/** Parses a query. Errors carry the index where the problem starts, for the message's position. */
export function parseQuery(src: string): Parsed {
  const lexed = lex(src);
  if (!Array.isArray(lexed)) return { ok: false, ...lexed };
  const p = new Parser(lexed);
  const head = p.take();
  if (head.kind === "end") return { ok: false, error: "Say what to select: objects, lines, text, symbols or a plug-in such as walls.", pos: 0 };
  if (head.kind !== "word" || KEYWORDS.has(head.text.toLowerCase())) {
    return { ok: false, error: `Start with what to select, such as objects, lines or text, not "${head.text}".`, pos: head.pos };
  }
  let where: Condition | null = null;
  if (isKeyword(p.peek(), "where")) {
    const whereTok = p.take();
    if (p.peek().kind === "end") return { ok: false, error: "Add a condition after where.", pos: whereTok.pos };
    const cond = parseOr(p);
    if (isFail(cond)) return { ok: false, ...cond };
    where = cond;
  }
  let layer: string | null = null;
  let layerPos = -1;
  if (isKeyword(p.peek(), "on")) {
    const onTok = p.take();
    const t = p.peek();
    if (t.kind === "end") return { ok: false, error: "Name a layer after on, or write on all.", pos: onTok.pos };
    layerPos = t.pos;
    if (t.kind === "string") {
      p.take();
      layer = t.text;
    } else {
      const words: string[] = [];
      while (p.peek().kind === "word") words.push(p.take().text);
      layer = words.join(" ");
    }
    if (layer.toLowerCase() === "all") layer = null;
  }
  const rest = p.peek();
  if (rest.kind !== "end") {
    return { ok: false, error: `Unexpected "${rest.text}". Use where, on, and or or.`, pos: rest.pos };
  }
  return { ok: true, query: { kind: head.text, where, layer, layerPos } };
}

// ---- evaluation ---------------------------------------------------------------

/** Words for kinds of object; anything else is a plug-in's name. */
const KIND_WORDS: Readonly<Record<string, ObjectInfo["kind"] | "any">> = {
  object: "any",
  thing: "any",
  item: "any",
  line: "line",
  rect: "rect",
  rectangle: "rect",
  polygon: "polygon",
  polyline: "polyline",
  arc: "arc",
  circle: "arc",
  oval: "arc",
  ellipse: "arc",
  text: "text",
  image: "image",
  group: "group",
  symbol: "symbol",
  instance: "symbol",
  other: "other",
};

/** The singular of a word written in the plural ("walls" → "wall", "windows" → "window"). */
export function singularOf(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

interface KindTest {
  match(o: ObjectInfo, records: (o: ObjectInfo) => ObjectRecord[]): boolean;
}

function kindTest(word: string): KindTest {
  const w = word.toLowerCase();
  const kind = KIND_WORDS[w] ?? KIND_WORDS[singularOf(w)];
  if (kind !== undefined) {
    return { match: (o) => kind === "any" || o.kind === kind };
  }
  const single = singularOf(w);
  return {
    match: (o, records) =>
      o.typeName.toLowerCase() === single ||
      records(o).some((r) => {
        const name = r.name.toLowerCase();
        return name === single || name === w;
      }),
  };
}

interface Env {
  bounds(o: ObjectInfo): BBox | null;
  area(o: ObjectInfo): number | null;
  length(o: ObjectInfo): number | null;
  records(o: ObjectInfo): ObjectRecord[];
  layerName(id: string): string;
  symbolName(index: number): string;
  lineTypeName(style: number): string;
  colours(index: number): string[];
}

/** Text of a text object's box when the file gave it none: its anchor and an estimate of its size. */
function textBox(shape: Shape): BBox | null {
  const a = shape.anchor;
  if (!a) return null;
  const size = shape.textSize ?? 0;
  const w = (shape.text?.length ?? 0) * size * 0.6;
  return { x0: a.x, y0: a.y, x1: a.x + w, y1: a.y + size };
}

function ownBounds(shape: Shape): BBox | null {
  return shape.kind === "text" ? (shapeBBox(shape) ?? textBox(shape)) : shapeBBox(shape);
}

function shoelace(pts: readonly { x: number; y: number }[]): number {
  let twice = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    twice += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twice) / 2;
}

function ownArea(shape: Shape): number | null {
  if (shape.kind === "arc") {
    const r = arcRadii(shape);
    return r && isFullArc(shape) ? Math.PI * r.rx * r.ry : null;
  }
  if (!isClosedShape(shape) || shape.points.length < 3) return null;
  return shoelace(shape.points);
}

function ownLength(shape: Shape): number | null {
  if (shape.kind === "text" || shape.kind === "image") return null;
  if (shape.kind === "arc") {
    const r = arcRadii(shape);
    if (!r) return null;
    const sweep = isFullArc(shape) ? 2 * Math.PI : (Math.abs(shape.sweepAngle ?? 0) * Math.PI) / 180;
    return ((r.rx + r.ry) / 2) * sweep;
  }
  const pts = shape.points;
  if (pts.length < 2) return null;
  let total = 0;
  for (let i = 0; i + 1 < pts.length; i++) total += dist(pts[i], pts[i + 1]);
  if (isClosedShape(shape) && pts.length > 2) total += dist(pts[pts.length - 1], pts[0]);
  return total;
}

/** A shape's own numbers: its box, area and length (none of them depends on its object's children). */
interface Own {
  readonly box: BBox | null;
  readonly area: number | null;
  readonly length: number | null;
}

/**
 * Each shape's own numbers, kept by the shape's identity: the shape of an unchanged object is the same object from one
 * query to the next (the model keeps a record's shape while the record's bytes are), and an edit makes a new shape. So a
 * repeat query reads these instead of walking the geometry again.
 */
const ownNumbers = new WeakMap<Shape, Own>();

function ownOf(shape: Shape): Own {
  let own = ownNumbers.get(shape);
  if (!own) {
    own = { box: ownBounds(shape), area: ownArea(shape), length: ownLength(shape) };
    ownNumbers.set(shape, own);
  }
  return own;
}

/** Builds the lookups a run shares: children of each object, names, and memoised bounds, areas, lengths and records. */
function makeEnv(doc: VwxDocument, layerIds: readonly string[]): Env {
  const names = namesOf(doc);
  const kids = new Map<string, ObjectInfo[]>();
  for (const id of layerIds) {
    for (const o of doc.objects(id)) {
      if (o.parentId === null) continue;
      const list = kids.get(o.parentId);
      if (list) list.push(o);
      else kids.set(o.parentId, [o]);
    }
  }
  const childrenOf = (o: ObjectInfo): ObjectInfo[] => kids.get(o.id) ?? [];
  const boxes = new Map<string, BBox | null>();
  const areas = new Map<string, number | null>();
  const lengths = new Map<string, number | null>();
  const recs = new Map<string, ObjectRecord[]>();
  const lineTypes = new Map(doc.lineTypes().map((t) => [t.style, t.name]));
  const colourNames = new Map(doc.colors().map((c) => [c.index, c.name]));

  const sum = (o: ObjectInfo, own: (s: Shape) => number | null, memo: Map<string, number | null>): number | null => {
    const hit = memo.get(o.id);
    if (hit !== undefined) return hit;
    let value = o.shape ? own(o.shape) : null;
    if (value === null) {
      for (const k of childrenOf(o)) {
        const a = sum(k, own, memo);
        if (a !== null) value = (value ?? 0) + a;
      }
    }
    memo.set(o.id, value);
    return value;
  };

  const bounds = (o: ObjectInfo): BBox | null => {
    if (boxes.has(o.id)) return boxes.get(o.id) ?? null;
    let box = o.shape ? ownOf(o.shape).box : null;
    for (const k of childrenOf(o)) box = unionBBox(box, bounds(k));
    boxes.set(o.id, box);
    return box;
  };
  const records = (o: ObjectInfo): ObjectRecord[] => {
    if (isDerivedId(o.id)) return [];
    let list = recs.get(o.id);
    if (!list) {
      list = doc.records(o.id);
      recs.set(o.id, list);
    }
    return list;
  };
  return {
    bounds,
    area: (o) => sum(o, (s) => ownOf(s).area, areas),
    length: (o) => sum(o, (s) => ownOf(s).length, lengths),
    records,
    layerName: (id) => names.layers.get(id) ?? "",
    symbolName: (index) => names.symbols.get(index) ?? `Symbol ${index}`,
    lineTypeName: (style) => lineTypes.get(style) ?? "",
    colours(index) {
      const name = colourNames.get(index) ?? "";
      return [name, doc.color(index), String(index)].map((x) => x.toLowerCase()).filter((x) => x !== "");
    },
  };
}

function textMatch(op: Op, values: readonly string[], wanted: string): boolean {
  const v = wanted.toLowerCase();
  const eq = (x: string): boolean => x.toLowerCase() === v;
  switch (op) {
    case "=":
      return values.some(eq);
    case "!=":
      return !values.some(eq);
    case "contains":
      return values.some((x) => x.toLowerCase().includes(v));
    case "startswith":
      return values.some((x) => x.toLowerCase().startsWith(v));
    default:
      return values.some((x) => {
        const c = x.toLowerCase().localeCompare(v);
        return op === ">" ? c > 0 : op === "<" ? c < 0 : op === ">=" ? c >= 0 : c <= 0;
      });
  }
}

export function numMatchTs(op: Op, a: number, b: number): boolean {
  switch (op) {
    case "=":
      return Math.abs(a - b) < 1e-6;
    case "!=":
      return Math.abs(a - b) >= 1e-6;
    case ">":
      return a > b;
    case "<":
      return a < b;
    case ">=":
      return a >= b - 1e-6;
    case "<=":
      return a <= b + 1e-6;
    default:
      return false;
  }
}

/**
 * numMatch for each of a list of values (NaN where the object has none, which matches nothing), as 1 or 0 per value.
 * Routed to the module (op 101) as one call; numMatch per value otherwise.
 */
function numMatchAll(op: Op, values: Float64Array, b: number): Uint8Array {
  const out = wasm.call(101, [op, values, b]);
  if (out !== NO_WASM) return out as Uint8Array;
  const res = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i++) res[i] = numMatchTs(op, values[i], b) ? 1 : 0;
  return res;
}

const NUMERIC_FIELDS: ReadonlySet<Field> = new Set<Field>(["width", "height", "x", "y", "area", "length", "lineweight"]);
const TEXT_FIELDS: ReadonlySet<Field> = new Set<Field>(["kind", "class", "layer", "name", "text", "symbol", "linetype", "fill", "pen"]);

/** The texts a text field's comparison tests an object by (textMatch's values; none when the object has no such text). */
function textValues(field: Field, o: ObjectInfo, env: Env): string[] {
  switch (field) {
    case "kind":
      return [o.kind, o.typeName, ...env.records(o).map((r) => r.name)];
    case "class":
      return [o.className || "None"];
    case "layer":
      return [env.layerName(o.layerId)];
    case "name":
      return [o.name ?? ""];
    case "text":
      return [o.kind === "text" ? (o.shape?.text ?? "") : ""];
    case "symbol":
      return o.kind === "symbol" && o.symbol !== undefined ? [env.symbolName(o.symbol)] : [];
    case "linetype": {
      const style = o.attrs?.lineStyle;
      if (style === undefined) return [];
      return [style === 0 ? "none" : style > 0 ? "solid" : env.lineTypeName(style)];
    }
    case "fill":
      if (!o.attrs) return [];
      return o.attrs.fillPattern === 0 ? ["none"] : env.colours(o.attrs.fillFore);
    case "pen":
      if (!o.attrs) return [];
      return o.attrs.lineStyle === 0 ? ["none"] : env.colours(o.attrs.penFore);
    default:
      return [];
  }
}

/** A numeric field's number for an object (NaN where the object has none), as evalComparison reads it. */
function numberOf(field: Field, o: ObjectInfo, env: Env): number {
  switch (field) {
    case "width":
    case "height":
    case "x":
    case "y": {
      const box = env.bounds(o);
      if (!box) return NaN;
      return field === "width"
        ? box.x1 - box.x0
        : field === "height"
          ? box.y1 - box.y0
          : field === "x"
            ? (box.x0 + box.x1) / 2
            : (box.y0 + box.y1) / 2;
    }
    case "area":
      return env.area(o) ?? NaN;
    case "length":
      return env.length(o) ?? NaN;
    case "lineweight":
      return o.attrs !== null ? o.attrs.lineWeight * 0.0254 : NaN;
    default:
      return NaN;
  }
}

/** A numeric field over every object of a snapshot, made once per snapshot. */
function numberColumn(snap: Snapshot, field: Field): Float64Array {
  let col = snap.nums.get(field);
  if (!col) {
    col = new Float64Array(snap.objs.length);
    for (let i = 0; i < col.length; i++) col[i] = numberOf(field, snap.objs[i]!, snap.env);
    snap.nums.set(field, col);
  }
  return col;
}

/** A text field over every object of a snapshot, made once per snapshot: each distinct string once, then codes. */
function textColumn(snap: Snapshot, field: Field): Texts {
  let t = snap.texts.get(field);
  if (!t) {
    const n = snap.objs.length;
    const offsets = new Uint32Array(n + 1);
    const codes: number[] = [];
    const strings: string[] = [];
    const index = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      for (const s of textValues(field, snap.objs[i]!, snap.env)) {
        let k = index.get(s);
        if (k === undefined) {
          k = strings.length;
          index.set(s, k);
          strings.push(s);
        }
        codes.push(k);
      }
      offsets[i + 1] = codes.length;
    }
    t = { offsets, codes: Uint32Array.from(codes), strings };
    snap.texts.set(field, t);
  }
  return t;
}

/** textMatch's test of one value for an op (`!=` is the `=` test, inverted by the caller). */
function textTest(op: Op, wanted: string): (x: string) => boolean {
  const v = wanted.toLowerCase();
  switch (op) {
    case "=":
    case "!=":
      return (x) => x.toLowerCase() === v;
    case "contains":
      return (x) => x.toLowerCase().includes(v);
    case "startswith":
      return (x) => x.toLowerCase().startsWith(v);
    default:
      return (x) => {
        const c = x.toLowerCase().localeCompare(v);
        return op === ">" ? c > 0 : op === "<" ? c < 0 : op === ">=" ? c >= 0 : c <= 0;
      };
  }
}

/** A text comparison over a snapshot: the test run once per distinct string, then each object reads its codes. */
function textMask(c: Comparison, snap: Snapshot): Uint8Array {
  const { offsets, codes, strings } = textColumn(snap, c.field);
  const test = textTest(c.op, c.value.text);
  const table = new Uint8Array(strings.length);
  for (let k = 0; k < strings.length; k++) table[k] = test(strings[k]!) ? 1 : 0;
  const negate = c.op === "!=";
  const n = snap.objs.length;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let any = 0;
    for (let j = offsets[i]!; j < offsets[i + 1]!; j++) {
      if (table[codes[j]!]) {
        any = 1;
        break;
      }
    }
    out[i] = negate ? 1 - any : any;
  }
  return out;
}

/** A record comparison over a list of objects (1 or 0 each): numbers as numbers in one call (numMatchAll), text as text. */
function recordMask(c: Comparison, objs: readonly ObjectInfo[], env: Env): Uint8Array {
  const v = c.value;
  const n = objs.length;
  const out = new Uint8Array(n);
  const at: number[] = [];
  const values: number[] = [];
  for (let i = 0; i < n; i++) {
    const got = recordValue(c, objs[i]!, env);
    if (got === undefined) continue;
    if (typeof got === "number" && v.num !== null && c.op !== "contains" && c.op !== "startswith") {
      at.push(i);
      values.push(got);
      continue;
    }
    const text = typeof got === "string" ? got : String(got);
    out[i] = textMatch(c.op, [text], v.text) ? 1 : 0;
  }
  if (at.length) {
    const res = numMatchAll(c.op, Float64Array.from(values), v.num as number);
    for (let k = 0; k < at.length; k++) out[at[k]!] = res[k]!;
  }
  return out;
}

/**
 * A where condition's verdict on every object of a snapshot (1 or 0 each): the same verdicts as evalConditionTs. A numeric
 * field's column goes to the module (numMatchAll) once per comparison; a text field is tested per distinct string.
 */
function maskOf(cond: Condition, snap: Snapshot): Uint8Array {
  const n = snap.objs.length;
  if (cond.type !== "cmp") {
    const and = cond.type === "and";
    const out = new Uint8Array(n).fill(and ? 1 : 0);
    for (const item of cond.items) {
      const m = maskOf(item, snap);
      for (let i = 0; i < n; i++) out[i] = and ? out[i]! & m[i]! : out[i]! | m[i]!;
    }
    return out;
  }
  if (NUMERIC_FIELDS.has(cond.field)) {
    if (cond.value.num === null) return new Uint8Array(n);
    return numMatchAll(cond.op, numberColumn(snap, cond.field), cond.value.num);
  }
  if (TEXT_FIELDS.has(cond.field)) return textMask(cond, snap);
  return recordMask(cond, snap.objs, snap.env);
}


function recordValue(c: Comparison, o: ObjectInfo, env: Env): RecordValue | undefined {
  for (const r of env.records(o)) {
    if (c.format !== null && r.name.toLowerCase() !== c.format.toLowerCase()) continue;
    const f = r.fields.find((x) => x.name.toLowerCase() === c.sub.toLowerCase());
    if (f) return f.value;
  }
  return undefined;
}

function evalComparison(c: Comparison, o: ObjectInfo, env: Env): boolean {
  const v = c.value;
  switch (c.field) {
    case "kind":
    case "class":
    case "layer":
    case "name":
    case "text":
    case "symbol":
    case "linetype":
    case "fill":
    case "pen":
      return textMatch(c.op, textValues(c.field, o, env), v.text);
    case "lineweight":
      return o.attrs !== null && v.num !== null && numMatchTs(c.op, o.attrs.lineWeight * 0.0254, v.num);
    case "width":
    case "height":
    case "x":
    case "y": {
      const box = env.bounds(o);
      if (!box || v.num === null) return false;
      const got =
        c.field === "width" ? box.x1 - box.x0 : c.field === "height" ? box.y1 - box.y0 : c.field === "x" ? (box.x0 + box.x1) / 2 : (box.y0 + box.y1) / 2;
      return numMatchTs(c.op, got, v.num);
    }
    case "area": {
      const a = env.area(o);
      return a !== null && v.num !== null && numMatchTs(c.op, a, v.num);
    }
    case "length": {
      const l = env.length(o);
      return l !== null && v.num !== null && numMatchTs(c.op, l, v.num);
    }
    case "record": {
      const got = recordValue(c, o, env);
      if (got === undefined) return false;
      if (typeof got === "number" && v.num !== null && c.op !== "contains" && c.op !== "startswith") {
        return numMatchTs(c.op, got, v.num);
      }
      const text = typeof got === "string" ? got : String(got);
      return textMatch(c.op, [text], v.text);
    }
  }
}

export function evalConditionTs(cond: Condition, o: ObjectInfo, env: Env): boolean {
  if (cond.type === "cmp") return evalComparison(cond, o, env);
  if (cond.type === "and") return cond.items.every((c) => evalConditionTs(c, o, env));
  return cond.items.some((c) => evalConditionTs(c, o, env));
}

/** An object a query selects: its id, its layer, and its bounds (for highlighting). */
export interface QueryHit {
  readonly id: string;
  readonly layerId: string;
  readonly bbox: BBox | null;
}

export interface QueryRun {
  readonly hits: readonly QueryHit[];
  /** the kind word as typed */
  readonly kind: string;
  /** objects of the kind (before the conditions and the visibility test), so a kind the drawing lacks can be told apart */
  readonly kindCount: number;
  /** true when the hits were stopped at the limit */
  readonly capped: boolean;
}

export type Outcome = { readonly ok: true; readonly run: QueryRun } | ({ readonly ok: false } & ParseError);

export interface RunOptions {
  /** objects that can be selected now (layer and class visibility); the others are not hits */
  readonly visible?: (o: ObjectInfo) => boolean;
  /** the most hits kept (default 5000) */
  readonly limit?: number;
}
/**
 * A scope's objects as a run reads them, kept between runs while the document's revision (doc.revision(): up on every
 * edit, undo, redo and index rebuild) stays the same. The index patches its arrays in place, but only inside a read that
 * follows a bump, so a snapshot made after its reads holds what the revision describes; keying on the arrays would not
 * catch a rename.
 */
interface Snapshot {
  /** the document's revision the snapshot was made at (after its objects were read) */
  readonly revision: number;
  readonly layerOf: readonly string[];
  readonly objs: readonly ObjectInfo[];
  readonly env: Env;
  readonly nums: Map<Field, Float64Array>;
  readonly texts: Map<Field, Texts>;
  /** the key its columns, codes, blobs and programs are held under in search.wasm (ops 102 to 108): dropped with the snapshot */
  readonly heldKey: number;
  /** the program state kept with it (blobs, programs, kind masks) */
  readonly held: Kept;
}

let nextSnapshotKey = 1;

/** Drops a snapshot's columns in the module when the snapshot is collected (an explicit drop comes first when it is replaced). */
const snapshotRegistry = new FinalizationRegistry<number>((key) => {
  wasm.call(104, [key]);
});

/** a text field's values per object: object i's are codes[offsets[i] .. offsets[i + 1]), each an index into strings */
interface Texts {
  readonly offsets: Uint32Array;
  readonly codes: Uint32Array;
  readonly strings: readonly string[];
}

const snapshots = new WeakMap<VwxDocument, Map<string, Snapshot>>();

/** How many snapshots runQuery built and how many it reused (the checks read these). */
export const snapshotStats = { built: 0, reused: 0 };

function snapshotOf(doc: VwxDocument, layerIds: readonly string[]): Snapshot {
  const key = layerIds.join("\n");
  // the objects first: reading them runs any index patch an edit left pending (patchNames and replaceInfo write into
  // the index's arrays in place, after the revision went up), so the revision read after them is never older than them
  const arrays = layerIds.map((id) => doc.objects(id));
  const revision = doc.revision();
  let per = snapshots.get(doc);
  if (!per) {
    per = new Map();
    snapshots.set(doc, per);
  }
  const held = per.get(key);
  if (held && held.revision === revision) {
    snapshotStats.reused++;
    return held;
  }
  if (held) wasm.call(104, [held.heldKey]);
  const objs: ObjectInfo[] = [];
  const layerOf: string[] = [];
  arrays.forEach((list, i) => {
    for (const o of list) {
      objs.push(o);
      layerOf.push(layerIds[i]!);
    }
  });
  const heldKey = nextSnapshotKey++;
  const kept: Kept = {
    blobIds: new Map(),
    blobs: new Map(),
    programs: new Map(),
    kinds: new Map(),
    ones: new Uint8Array(objs.length).fill(1),
    nextBlob: 2,
    nextProgram: 1,
    visNow: null,
  };
  const snap: Snapshot = { revision, layerOf, objs, env: makeEnv(doc, layerIds), nums: new Map(), texts: new Map(), heldKey, held: kept };
  snapshotRegistry.register(snap, heldKey);
  per.set(key, snap);
  snapshotStats.built++;
  return snap;
}

/** The column index of each numeric field in search.wasm's held columns (query.rs's column order). */
const COLUMN_INDEX: Partial<Record<Field, number>> = { width: 0, height: 1, x: 2, y: 3, area: 4, length: 5, lineweight: 6 };
/** The text field index in search.wasm's held codes (query.rs's TEXT_FIELDS order). */
const TEXT_INDEX: Partial<Record<Field, number>> = { kind: 0, class: 1, layer: 2, name: 3, text: 4, symbol: 5, linetype: 6, fill: 7, pen: 8 };
/** The comparison op's code in query.rs's OPS order. */
const OP_CODE: Partial<Record<Op, number>> = { "=": 0, "!=": 1, ">": 2, "<": 3, ">=": 4, "<=": 5 };
/** The blob of every object's visibility (all 1s until a run passes a visible test). */
const VISIBLE_BLOB = 1;

/** A where clause compiled for one snapshot: the program's node list, and the pieces it needs held. */
interface Program {
  readonly id: number;
  readonly nodes: number[];
  readonly cols: readonly Field[];
  readonly texts: readonly Field[];
  readonly blobs: readonly number[];
}

/** A kind word's verdicts over a snapshot and their count (before visibility and the where clause). */
interface KindMask {
  readonly mask: Uint8Array;
  readonly count: number;
}

/**
 * Per snapshot, the program state: blobs (each a per-object or per-string verdict array, by id) and programs by query
 * text. The module holds the copies under the snapshot's key; a renewed module asks again (holdProgram).
 */
interface Kept {
  readonly blobIds: Map<string, number>;
  readonly blobs: Map<number, Uint8Array>;
  readonly programs: Map<string, Program>;
  readonly kinds: Map<string, KindMask>;
  /** all 1s, the visibility of a run that passes no visible test */
  readonly ones: Uint8Array;
  nextBlob: number;
  nextProgram: number;
  /** the visibility blob the module holds now (null: none held yet) */
  visNow: Uint8Array | null;
}

/** The parsed query text, kept for the repeats (parseQuery is pure). */
const parsedCache = new Map<string, Parsed>();
function parseCached(src: string): Parsed {
  let p = parsedCache.get(src);
  if (!p) {
    p = parseQuery(src);
    if (parsedCache.size >= 256) parsedCache.clear();
    parsedCache.set(src, p);
  }
  return p;
}

/** A kind word's verdicts over a snapshot, made once per snapshot. */
function kindOf(snap: Snapshot, word: string): KindMask {
  let k = snap.held.kinds.get(word);
  if (!k) {
    const test = kindTest(word);
    const n = snap.objs.length;
    const mask = new Uint8Array(n);
    let count = 0;
    for (let i = 0; i < n; i++) {
      const o = snap.objs[i]!;
      if (!isDerivedId(o.id) && test.match(o, (x) => snap.env.records(x))) {
        mask[i] = 1;
        count++;
      }
    }
    k = { mask, count };
    snap.held.kinds.set(word, k);
  }
  return k;
}

/** The blob for a key, made once per snapshot (make runs only when it is not kept yet); records the id in used. */
function blobOf(snap: Snapshot, key: string, make: () => Uint8Array, used: Pieces): number {
  let id = snap.held.blobIds.get(key);
  if (id === undefined) {
    id = snap.held.nextBlob++;
    snap.held.blobIds.set(key, id);
    snap.held.blobs.set(id, make());
  }
  used.blobs.add(id);
  return id;
}

interface Pieces {
  readonly cols: Set<Field>;
  readonly texts: Set<Field>;
  readonly blobs: Set<number>;
}

/** A text comparison's table over the snapshot's distinct strings: 1 where the string passes the test. */
function textTable(c: Comparison, snap: Snapshot): Uint8Array {
  const { strings } = textColumn(snap, c.field);
  const test = textTest(c.op, c.value.text);
  const table = new Uint8Array(strings.length);
  for (let k = 0; k < strings.length; k++) table[k] = test(strings[k]!) ? 1 : 0;
  return table;
}

/** A where condition as program nodes (postfix), or null when a part of it has no node (the TypeScript path runs it). */
function compileCond(cond: Condition, snap: Snapshot, used: Pieces): number[] | null {
  if (cond.type !== "cmp") {
    if (cond.items.length === 0) return [5, cond.type === "and" ? 1 : 0];
    const out: number[] = [];
    for (const item of cond.items) {
      const part = compileCond(item, snap, used);
      if (!part) return null;
      out.push(...part);
    }
    out.push(cond.type === "and" ? 3 : 4, cond.items.length);
    return out;
  }
  if (NUMERIC_FIELDS.has(cond.field)) {
    if (cond.value.num === null) return [5, 0];
    const index = COLUMN_INDEX[cond.field];
    const op = OP_CODE[cond.op];
    if (index === undefined || op === undefined) return null;
    used.cols.add(cond.field);
    return [1, index, op, cond.value.num];
  }
  if (TEXT_FIELDS.has(cond.field)) {
    const index = TEXT_INDEX[cond.field];
    if (index === undefined) return null;
    used.texts.add(cond.field);
    const blob = blobOf(snap, `t|${cond.field}|${cond.op}|${cond.value.text}`, () => textTable(cond, snap), used);
    return [2, index, blob, cond.op === "!=" ? 1 : 0];
  }
  const blob = blobOf(
    snap,
    `r|${cond.format ?? ""}|${cond.sub}|${cond.op}|${cond.value.text}|${cond.value.num}`,
    () => recordMask(cond, snap.objs, snap.env),
    used,
  );
  return [6, blob];
}

/** The program for a query text over a snapshot, made once per snapshot; null when the TypeScript path has to run it. */
function programOf(snap: Snapshot, src: string, q: Query): Program | null {
  const have = snap.held.programs.get(src);
  if (have) return have;
  const used: Pieces = { cols: new Set(), texts: new Set(), blobs: new Set() };
  const parts: number[][] = [];
  const kindId = blobOf(snap, `k|${q.kind}`, () => kindOf(snap, q.kind).mask, used);
  parts.push([6, kindId]);
  if (q.where) {
    const where = compileCond(q.where, snap, used);
    if (!where) return null;
    parts.push(where);
  }
  used.blobs.add(VISIBLE_BLOB);
  parts.push([6, VISIBLE_BLOB]);
  const nodes = parts.flat();
  nodes.push(3, parts.length);
  const prog: Program = {
    id: snap.held.nextProgram++,
    nodes,
    cols: [...used.cols],
    texts: [...used.texts],
    blobs: [...used.blobs],
  };
  snap.held.programs.set(src, prog);
  return prog;
}

/** Holds everything a program needs under the snapshot's key (each piece again when the module lost it). */
function holdProgram(snap: Snapshot, prog: Program): void {
  const key = snap.heldKey;
  for (const field of prog.cols) wasm.call(102, [key, COLUMN_INDEX[field]!, numberColumn(snap, field)]);
  for (const field of prog.texts) {
    const t = textColumn(snap, field);
    wasm.call(105, [key, TEXT_INDEX[field]!, t.offsets, t.codes]);
  }
  for (const id of prog.blobs) wasm.call(106, [key, id, snap.held.blobs.get(id)!]);
  wasm.call(107, [key, prog.id, Float64Array.of(snap.objs.length, ...prog.nodes)]);
}

/** The visibility verdicts a run uses: all 1s, or the caller's test per object; the module holds them as blob 1. */
function visibilityOf(snap: Snapshot, options: RunOptions): Uint8Array {
  let vis = snap.held.ones;
  if (options.visible) {
    const n = snap.objs.length;
    vis = new Uint8Array(n);
    for (let i = 0; i < n; i++) vis[i] = options.visible(snap.objs[i]!) ? 1 : 0;
  }
  snap.held.blobs.set(VISIBLE_BLOB, vis);
  return vis;
}

/** Runs a program in the module: its verdicts as bytes, or null when the module is not in use or cannot answer. */
function runProgram(snap: Snapshot, prog: Program, vis: Uint8Array): Uint8Array | null {
  if (snap.held.visNow !== vis) {
    if (wasm.call(106, [snap.heldKey, VISIBLE_BLOB, vis]) === NO_WASM) return null;
    snap.held.visNow = vis;
  }
  let out = wasm.call(108, [snap.heldKey, prog.id]);
  if (out === NO_WASM) return null;
  if (typeof out === "number") {
    holdProgram(snap, prog);
    out = wasm.call(108, [snap.heldKey, prog.id]);
    if (typeof out === "number") return null;
  }
  return out as Uint8Array;
}

/** A where condition's verdicts over a snapshot in TypeScript (the path with no module): one object at a time. */
function fallbackPass(q: Query, snap: Snapshot, kind: Uint8Array, vis: Uint8Array): Uint8Array {
  const n = snap.objs.length;
  const where = q.where ? maskOf(q.where, snap) : null;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = kind[i]! & vis[i]! & (where ? where[i]! : 1);
  return out;
}

/** Runs a query over the drawing: the hits in layer order, then object order. */
export function runQuery(doc: VwxDocument, src: string, options: RunOptions = {}): Outcome {
  const parsed = parseCached(src);
  if (!parsed.ok) return { ok: false, error: parsed.error, pos: parsed.pos };
  const q = parsed.query;
  const layers = doc.layers();
  const scope = q.layer === null ? layers : layers.filter((l) => l.name.toLowerCase() === (q.layer ?? "").toLowerCase());
  if (scope.length === 0) return { ok: false, error: `No layer named "${q.layer}".`, pos: q.layerPos };
  const snap = snapshotOf(
    doc,
    scope.map((l) => l.id),
  );
  const kind = kindOf(snap, q.kind);
  const vis = visibilityOf(snap, options);
  // the verdicts of the kind, the visibility and the where clause over every object: one call to the module when it is in
  // use (a program compiled once per query text and snapshot), the TypeScript otherwise
  let pass: Uint8Array | null = null;
  if (wasm.inUse()) {
    const prog = programOf(snap, src, q);
    if (prog) pass = runProgram(snap, prog, vis);
  }
  if (!pass) pass = fallbackPass(q, snap, kind.mask, vis);
  // the walk in order keeps the same kind count and cap as runQueryTs
  const limit = options.limit ?? 5000;
  const hits: QueryHit[] = [];
  let kindCount = 0;
  let capped = false;
  const { objs, env } = snap;
  for (let i = 0; i < objs.length; i++) {
    if (!kind.mask[i]) continue;
    kindCount++;
    if (!pass[i]) continue;
    if (hits.length >= limit) {
      capped = true;
      break;
    }
    const o = objs[i]!;
    hits.push({ id: o.id, layerId: snap.layerOf[i]!, bbox: env.bounds(o) });
  }
  return { ok: true, run: { hits, kind: q.kind, kindCount, capped } };
}


/**
 * runQuery's TypeScript body: the objects one at a time, each through evalConditionTs. runQuery gives the same answer;
 * the check holds the two to each other.
 */
export function runQueryTs(doc: VwxDocument, src: string, options: RunOptions = {}): Outcome {
  const parsed = parseQuery(src);
  if (!parsed.ok) return { ok: false, error: parsed.error, pos: parsed.pos };
  const q = parsed.query;
  const layers = doc.layers();
  const scope = q.layer === null ? layers : layers.filter((l) => l.name.toLowerCase() === (q.layer ?? "").toLowerCase());
  if (scope.length === 0) return { ok: false, error: `No layer named "${q.layer}".`, pos: q.layerPos };
  const env = makeEnv(doc, scope.map((l) => l.id));
  const kind = kindTest(q.kind);
  const limit = options.limit ?? 5000;
  const hits: QueryHit[] = [];
  let kindCount = 0;
  let capped = false;
  for (const layer of scope) {
    for (const o of doc.objects(layer.id)) {
      if (isDerivedId(o.id) || !kind.match(o, (x) => env.records(x))) continue;
      kindCount++;
      if (options.visible && !options.visible(o)) continue;
      if (q.where && !evalConditionTs(q.where, o, env)) continue;
      if (hits.length >= limit) {
        capped = true;
        break;
      }
      hits.push({ id: o.id, layerId: layer.id, bbox: env.bounds(o) });
    }
    if (capped) break;
  }
  return { ok: true, run: { hits, kind: q.kind, kindCount, capped } };
}

