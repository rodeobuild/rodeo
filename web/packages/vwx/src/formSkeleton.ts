// The records every Vectorworks drawing has beside its layers and resources: document settings, default wall, slab and
// roof styles, the class list's own records, a layer's view and bounds. All 370 public files here that Vectorworks 2020 to
// 2027 saved have every kind listed in ALWAYS. Two sorts of drawing Rodeo saves lacked most of them:
//
//   - one started before 2026-12-05, from a blank drawing of Rodeo's own that had 11 records
//   - one opened from a Vectorworks 2018 or older file, whose other records the converter leaves out
//
// completeSkeleton puts the missing ones in, each as Vectorworks' own blank drawing (blankTemplate.ts) has it. In a drawing
// started from Rodeo's old blank, the fields that blank left at 0 are filled the same way: a byte of the header, the class
// list, the class None or a layer that is still what the old blank had is set to what Vectorworks' blank has there.

import { BLANK_2026_BASE64 } from "./blankTemplate.ts";
import { OLD_BLANK_BASE64 } from "./oldBlankTemplate.ts";
import { type Container, findUnits, readContainer } from "./container.ts";
import { directoryNumbers, emptyDirectory } from "./formDirectory.ts";
import { type Form, type FormNode, readForm, tagOf, terminator, typeOf } from "./formTree.ts";
import { newGuid, Rec, splitRecords } from "./records.ts";
import { recordsForYear } from "./yearExport.ts";
import { readNameTable, writeNameTable } from "./names.ts";
import { unitsPatch } from "./settings.ts";
import { setF64, setU16, setU32, u16, u32 } from "./bytes.ts";

/** What a record is, for telling whether a drawing has one: its type, and a 76's four letters. */
export const kindOf = (d: Uint8Array): string => (typeOf(d) === 76 ? `76:${tagOf(d)}` : String(typeOf(d)));

/** The kinds in the document list of every genuine file, 2020 to 2027. */
const ALWAYS = ["33", "54", "55", "57", "65", "74", "79", "80", "88", "102", "107", "124", "127", "76:NCLS", "76:NCVS", "76:NDCD", "76:lgdr", "76:lpVU", "76:ocwr", "76:olts", "76:orwr", "76:pOfW", "76:shsm", "76:spVU", "76:tsBD", "76:vrpd", "76:xsae"];
/** Those attached to every genuine class list, and its members. */
const CLASS_LIST_AUX = ["76:OUER", "76:TMFH", "76:TSKS"];
const CLASS_LIST_MEMBERS = ["78", "112", "76:VtlM", "76:LTLL", "76:LTLS", "76:LRTS"];
/** and from 2026 on its phases */
const PHASES = "76:LSHP";
/** Those attached to every genuine layer. */
const LAYER_AUX = ["76:mgpl", "76:ccDT", "76:ldom"];

const NAME = 0x1a;
const CLASS_LIST = 57;
const VIEW = 43;
const NAME_TABLE = 55;
const LAYER = 31;
const CLASS = 94;
const DOCUMENT = 33;
/** a record's class, and the format a data record is of: name indices both */
const CLASS_AT = 0x20;
const DATA = 48;
const FORMAT_AT = 0x50;
const NONE = 2;
const COLOURS = "76:NDCD";
/** the colour table's columns, a value for each colour: C, M, Y, K, a flag, and its name's place and length */
const COLOUR_COLUMNS = [2, 3, 4, 5, 6, 7, 8];

const read = (base64: string): Container => readContainer(Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0)));
const formOf = (c: Container): Form => {
  const form = readForm(splitRecords(c.raw).map((r) => r.data));
  if (!form) throw new Error("the blank drawing doesn't read");
  return form;
};

let blanks: { now: Container; old: Container; nowForm: Form; oldForm: Form } | null = null;
function templates(): { now: Container; old: Container; nowForm: Form; oldForm: Form } {
  if (!blanks) {
    const now = read(BLANK_2026_BASE64);
    const old = read(OLD_BLANK_BASE64);
    blanks = { now, old, nowForm: formOf(now), oldForm: formOf(old) };
  }
  return blanks;
}

/** A copy of a blank's node, its records in the layout of `year` and with GUIDs of their own. */
function copyOf(node: FormNode, year: number): FormNode {
  const [data] = recordsForYear([node.data.slice()], 2026, year);
  if (data.subarray(0x38, 0x48).some((b) => b !== 0)) new Rec(data).guid = newGuid();
  return { data, aux: node.aux.map((n) => copyOf(n, year)), members: node.members.map((n) => copyOf(n, year)), end: node.end ? node.end.slice() : null };
}

/** The style of a type (102, 107, 127) a new 2026 drawing has. */
export function blankStyle(type: number): FormNode {
  return templates().nowForm.document.find((n) => typeOf(n.data) === type)!;
}

/** The view (43) of a new drawing, in the layout of `year`. */
export function blankView(year: number): FormNode {
  const list = templates().nowForm.document.find((n) => typeOf(n.data) === CLASS_LIST)!;
  return copyOf(list.members.find((n) => kindOf(n.data) === "76:VtlM")!.aux.find((n) => typeOf(n.data) === VIEW)!, year);
}

const each = (nodes: readonly FormNode[], f: (n: FormNode) => void): void => {
  for (const n of nodes) {
    f(n);
    each(n.aux, f);
    each(n.members, f);
  }
};

/** The name indices a drawing uses, handing out new ones, and its name table. */
export class Names {
  private last = 0;
  private readonly table: FormNode | undefined;
  readonly names: Map<number, string>;
  private added = false;

  constructor(form: Form) {
    this.table = form.document.find((n) => typeOf(n.data) === NAME_TABLE);
    this.names = this.table ? readNameTable(new Rec(this.table.data)) : new Map();
    for (const k of this.names.keys()) this.last = Math.max(this.last, k);
    const look = (n: FormNode): void => {
      this.last = Math.max(this.last, u16(n.data, NAME));
    };
    each(form.document, look);
    each(form.layers, look);
  }

  /** An index nothing has. */
  fresh(): number {
    return ++this.last;
  }

  /** The index of `name`, put in the table when it isn't there. */
  of(name: string): number {
    for (const [k, v] of this.names) if (v === name) return k;
    const k = this.fresh();
    this.names.set(k, name);
    this.added = true;
    return k;
  }

  /** Writes the table. (The directory of names, record 33, is written once the lists are: formDirectory.ts.) */
  finish(): void {
    if (!this.table || !this.added) return;
    const rec = new Rec(this.table.data.slice());
    writeNameTable(rec, this.names);
    this.table.data = rec.data;
  }
}

/** `ours` with each byte of [from, to) that is still `base`'s set to `theirs`; `ours` itself when none differs. */
function merged(ours: Uint8Array, base: Uint8Array, theirs: Uint8Array, from: number, to: number): Uint8Array {
  let out = ours;
  const end = Math.min(to, ours.length, base.length, theirs.length);
  for (let i = from; i < end; i++) {
    if (ours[i] !== base[i] || base[i] === theirs[i]) continue;
    if (out === ours) out = ours.slice();
    out[i] = theirs[i];
  }
  return out;
}

const LAYER_SCALE = 0xf8;
const PAGE_WIDTH = 0x190;
const PAGE_HEIGHT = 0x198;
/** a header as each blank has it in the drawing's own units */
function inUnits(header: Uint8Array, mm: boolean): Uint8Array {
  const h = header.slice();
  const units = unitsPatch(h, mm ? "Millimeters" : "Feet & Inches");
  h.set(units.bytes, units.at);
  setF64(h, PAGE_WIDTH, mm ? 420 / 25.4 : 17);
  setF64(h, PAGE_HEIGHT, mm ? 297 / 25.4 : 11);
  return h;
}

/** Whether the drawing was started from Rodeo's old blank: its colour table names no colour, which no Vectorworks file's does. */
function startedOld(form: Form): boolean {
  const colours = form.document.find((n) => kindOf(n.data) === COLOURS);
  if (!colours) return false;
  const pool = column(colours.data, 10);
  return pool !== null && pool.count <= 2;
}

/** Where a column of the colour table is: its first byte, how many values it has, and their size. */
function column(d: Uint8Array, id: number): { at: number; count: number; size: number } | null {
  const n = u16(d, 0x5a);
  for (let i = 0; i < n && 0x66 + 6 * i <= d.length; i++) {
    if (u16(d, 0x60 + 6 * i) !== id) continue;
    const at = 0x60 + u32(d, 0x62 + 6 * i);
    if (at + 6 > d.length) return null;
    return { at: at + 6, count: u32(d, at + 2), size: u16(d, at) === 8 ? 4 : 1 };
  }
  return null;
}

/** Vectorworks' own colour table with a drawing's colours over its slots from 258 up, where the old blank's had none. */
function coloursOver(theirs: Uint8Array, ours: Uint8Array): Uint8Array {
  const out = theirs.slice();
  for (const id of COLOUR_COLUMNS) {
    const from = column(ours, id);
    const to = column(out, id);
    if (!from || !to || from.size !== to.size || from.count > to.count) return ours;
    out.set(ours.subarray(from.at + 258 * from.size, from.at + from.count * from.size), to.at + 258 * to.size);
  }
  return out;
}

/** The kinds of record every genuine drawing has that `form` hasn't, as sentences. */
export function missingRecords(form: Form, year: number): string[] {
  const out: string[] = [];
  const lacks = (nodes: readonly FormNode[], kinds: readonly string[], what: string): void => {
    const have = new Set(nodes.map((n) => kindOf(n.data)));
    for (const k of kinds) if (!have.has(k)) out.push(`${what} no ${k} record`);
  };
  lacks(form.document, ALWAYS, "the drawing has");
  const list = form.document.find((n) => typeOf(n.data) === CLASS_LIST);
  if (list) {
    lacks(list.aux, CLASS_LIST_AUX, "the class list has");
    lacks(list.members, year >= 2026 ? [...CLASS_LIST_MEMBERS, PHASES] : CLASS_LIST_MEMBERS, "the class list has among its members");
  }
  for (const l of form.layers) if (typeOf(l.data) === LAYER) lacks(l.aux, LAYER_AUX, "a layer has");
  return out;
}

/** `mine` with what the blank has and it hasn't, in the blank's order, what only it has kept before the record `last` names. */
function filled(mine: readonly FormNode[], blank: readonly FormNode[], add: (n: FormNode) => FormNode, last: string): FormNode[] {
  const left = [...mine];
  const out: FormNode[] = [];
  for (const b of blank) {
    const kind = kindOf(b.data);
    if (kind === last) {
      const known = new Set(blank.map((n) => kindOf(n.data)));
      for (let i = 0; i < left.length; ) {
        if (known.has(kindOf(left[i].data))) i++;
        else out.push(...left.splice(i, 1));
      }
    }
    if (mine.some((n) => kindOf(n.data) === kind)) {
      for (let i = 0; i < left.length; ) {
        if (kindOf(left[i].data) === kind) out.push(...left.splice(i, 1));
        else i++;
      }
    } else out.push(add(b));
  }
  return [...out, ...left];
}

/** Puts in the records `form` lacks (above), and fills what the old blank left empty; returns the header it goes with. */
export function completeSkeleton(header: Uint8Array, form: Form, names: Names, year: number): Uint8Array {
  if (missingRecords(form, year).length === 0) return header;
  const { now, old, nowForm, oldForm } = templates();
  const started = startedOld(form);
  // the blank's names under indices this drawing has free: None, the class every drawing has at 2, stays 2
  const blankNames = new Names(nowForm).names;
  const renamed = new Map<number, number>();
  const indexOf = (k: number): number => {
    let to = renamed.get(k);
    if (to === undefined) {
      const name = blankNames.get(k);
      to = name ? names.of(name) : names.fresh();
      renamed.set(k, to);
    }
    return to;
  };
  const add = (n: FormNode): FormNode => {
    const node = copyOf(n, year);
    each([node], (m) => {
      const k = u16(m.data, NAME);
      if (k !== 0) setU16(m.data, NAME, indexOf(k));
      const cls = u32(m.data, CLASS_AT);
      if (cls > NONE && blankNames.has(cls)) setU32(m.data, CLASS_AT, indexOf(cls));
      if (typeOf(m.data) === DATA) {
        const format = u16(m.data, FORMAT_AT);
        if (format !== 0) setU16(m.data, FORMAT_AT, indexOf(format));
      }
    });
    return node;
  };
  const hadDirectory = form.document.some((n) => typeOf(n.data) === DOCUMENT);
  form.document = filled(form.document, nowForm.document, add, "54");
  const list = form.document.find((n) => typeOf(n.data) === CLASS_LIST)!;
  const blankList = nowForm.document.find((n) => typeOf(n.data) === CLASS_LIST)!;
  list.aux = filled(list.aux, blankList.aux, add, "");
  // its classes and resources stay as they are; the list's own records go after them
  const members = new Set(list.members.map((n) => kindOf(n.data)));
  const dimension = [...blankNames].find(([, v]) => v === "Dimension")?.[0];
  const hasDimension = list.members.some((n) => typeOf(n.data) === CLASS && names.names.get(u16(n.data, NAME)) === "Dimension");
  for (const b of blankList.members) {
    if (kindOf(b.data) === PHASES && year < 2026) continue;
    const isDimension = typeOf(b.data) === CLASS && u16(b.data, NAME) === dimension;
    if (isDimension ? !hasDimension : !members.has(kindOf(b.data))) list.members.push(add(b));
  }
  list.end ??= terminator();
  const blankLayer = nowForm.layers[0];
  for (const layer of form.layers) {
    if (typeOf(layer.data) !== LAYER) continue;
    if (!layer.aux.length) layer.aux = blankLayer.aux.map(add);
    else {
      const has = layer.aux.map((n) => kindOf(n.data));
      for (const kind of LAYER_AUX) if (!has.includes(kind)) layer.aux.push(add(blankLayer.aux.find((n) => kindOf(n.data) === kind)!));
    }
  }
  if (!hadDirectory) {
    // the blank's directory is of its own names: here they are elsewhere
    const directory = form.document.find((n) => typeOf(n.data) === DOCUMENT)!;
    const numbers = [...directoryNumbers(directory.data)].flatMap(([k, n]): [number, number][] => (renamed.has(k) ? [[renamed.get(k)!, n]] : k === NONE ? [[k, n]] : []));
    directory.data = emptyDirectory(directory.data, new Map(numbers));
  }
  if (!started) return header;
  const oldOf = (d: Uint8Array): FormNode | undefined => oldForm.document.find((n) => kindOf(n.data) === kindOf(d));
  for (const node of form.document) {
    const base = oldOf(node.data);
    if (!base) continue;
    const theirs = nowForm.document.find((n) => kindOf(n.data) === kindOf(node.data))!;
    if (kindOf(node.data) === COLOURS) node.data = coloursOver(theirs.data, node.data);
    else if (typeOf(node.data) === CLASS_LIST) node.data = merged(node.data, base.data, theirs.data, 0x50, node.data.length);
  }
  const none = (of: Form): Uint8Array => of.document.find((n) => typeOf(n.data) === CLASS_LIST)!.members.find((n) => typeOf(n.data) === CLASS)!.data;
  for (const n of list.members) if (typeOf(n.data) === CLASS) n.data = merged(n.data, none(oldForm), none(nowForm), 0x50, n.data.length);
  // the layer's name ends its record: past it the two needn't line up. Its scale is the drawing's, whatever either blank has.
  for (const layer of form.layers) {
    if (typeOf(layer.data) !== LAYER) continue;
    const own = layer.data;
    layer.data = merged(own, oldForm.layers[0].data, blankLayer.data, 0x50, 0x2a2);
    if (layer.data !== own) layer.data.set(own.subarray(LAYER_SCALE, LAYER_SCALE + 8), LAYER_SCALE);
  }
  const mm = findUnits(header) !== findUnits(inUnits(old.header, false));
  return merged(header, inUnits(old.header, mm), inUnits(now.header, mm), 0x2c, header.length);
}
