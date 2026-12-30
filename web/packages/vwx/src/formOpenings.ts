// The parameters of the plug-in objects Rodeo made, as Vectorworks keeps them: the byte a record has for each of its fields,
// and what a door or window says of itself (openings.ts).
//
// Rodeo's Door and Window formats are the ones of 2023 (building/doorWindowFields.ts). Vectorworks 2026 opens them, then shows
// a door of parameters it never had: fills that switch off and don't come back, parts of no texture. So from 2026 the
// format gains the fields of that year (openingFields.ts), and each of its records what a new door or window has there.

import { setU16, u16 } from "./bytes.ts";
import { maker } from "./formParts.ts";
import { type Form, type FormNode, typeOf } from "./formTree.ts";
import { DOOR_2026, WINDOW_2026 } from "./openingFields.ts";
import { type FieldDefault, type OpeningKind, openingValues } from "./openings.ts";
import { encodePluginFields, encodeRecord, type FormatDef, readFormat, readValues, RECORD, RECORD_FORMAT, recordFormat } from "./params.ts";
import type { RecordValue } from "./types.ts";

const NAME = 0x1a;
const PLUGIN = 86;
/** a record's count of fields, and a byte each after it */
const COUNT = 0x54;
const MARKS = 0x56;
/** the year from which each of those is 1; 0 in the files of the years before, and in what was carried on from them */
const MARKED = 2022;

/** What a plug-in object is to its wall: 8 on every door and window, 0x40 on what stands in none. */
const PLACED = 0x154;
const IN_WALLS = 8;
/** The number of its plug-in, one of each name: the same in every file of 2023 to 2027 here. */
const NUMBER = 0x152;
const NUMBERS: Readonly<Record<OpeningKind, number>> = { Door: 0x5c, Window: 0x1af };
const NUMBERED = 2023;

/** Rodeo's own format of each kind, by its number of fields and the last of them; what 2026 has after it; and that year's own version. */
const LATER: Readonly<Record<OpeningKind, { count: number; last: string; fields: readonly FieldDefault[] }>> = {
  Door: { count: 442, last: "FoldingDoorShowPassageLeafSwings", fields: DOOR_2026 },
  Window: { count: 385, last: "CustomSashOperation", fields: WINDOW_2026 },
};
const LATER_YEAR = 2026;
const VERSION = "__version";
const LATER_VERSION = 3140;

/**
 * Which way a swing door drawn by Rodeo opens, in the words of 2026: its hinge at the start of the opening and its leaf to the
 * left of the wall, which is Right and Out in a door that is on neither other side.
 */
const SWINGS = /^Swing (Simple|Bi-part|Dutch)$/;
const SWING: Readonly<Record<string, RecordValue>> = { SwingHingeSide: "Right", SwingDirection: "Out", rtFlipState: false, rtRightSideState: false };

const isKind = (name: string | undefined): name is OpeningKind => name === "Door" || name === "Window";
const ours = (n: FormNode): boolean => maker(n.data) === "rodeo";
/** Whether Rodeo made every one of these: one GUID in 16 is of either's making, two together hardly ever. */
export const allOurs = (...of: FormNode[]): boolean => of.every((n) => maker(n.data) !== "vectorworks" && maker(n.data) !== "neither");

function each(nodes: readonly FormNode[], f: (n: FormNode, parent: FormNode | null) => void, parent: FormNode | null = null): void {
  for (const n of nodes) {
    f(n, parent);
    each(n.aux, f, n);
    each(n.members, f, n);
  }
}
export const all = (form: Form, f: (n: FormNode, parent: FormNode | null) => void): void => {
  each(form.document, f);
  each(form.layers, f);
};

interface Opening {
  readonly kind: OpeningKind;
  readonly format: FormNode;
  readonly was: FormatDef;
  readonly records: { readonly node: FormNode; readonly of: FormNode | null }[];
}

/** The door and window formats of the drawing, each with its records. */
function openingsOf(form: Form, names: ReadonlyMap<number, string>): Opening[] {
  const found = new Map<number, Opening>();
  all(form, (n) => {
    if (typeOf(n.data) !== RECORD_FORMAT) return;
    const kind = names.get(u16(n.data, NAME));
    if (!isKind(kind)) return;
    const was = readFormat(n.data);
    if (was.parametric) found.set(u16(n.data, NAME), { kind, format: n, was, records: [] });
  });
  if (found.size) all(form, (node, of) => void (typeOf(node.data) === RECORD && found.get(recordFormat(node.data))?.records.push({ node, of })));
  return [...found.values()];
}

/** Goes through the drawing's doors and windows, each with how to read a parameter of it. */
export function eachOpening(form: Form, names: ReadonlyMap<number, string>, f: (node: FormNode, value: (name: string) => RecordValue | undefined) => void): void {
  for (const { was, records } of openingsOf(form, names))
    for (const { node, of } of records) {
      const values = of && typeOf(of.data) === PLUGIN ? readValues(node.data, was) : null;
      if (of && values) f(of, (name) => values.find((v) => v.name === name)?.value);
    }
}

/** Whether Rodeo drew the object: made it, or changed it since. */
export const drawnHere = (n: FormNode): boolean => n.members.length > 0 && allOurs(...n.members) && [...n.members, ...n.members.flatMap((m) => m.aux), n, ...n.aux].some(ours);

function settle({ kind, format, was, records }: Opening, year: number): void {
  const { count, last, fields } = LATER[kind];
  const values = records.map((r) => readValues(r.node.data, was)?.map((f) => f.value) ?? null);
  // a format gains fields only with all of its records
  const made = allOurs(format, ...format.aux, ...format.members);
  const grows = year >= LATER_YEAR && made && was.fields.length === count && was.fields[count - 1].name === last && values.every((v) => v !== null);
  if (grows) format.data = encodePluginFields(format.data, fields);
  const now = grows ? readFormat(format.data) : was;
  // the first of a name, as everything that reads one by its name has it
  const at = new Map<string, number>();
  now.fields.forEach((f, i) => void (at.has(f.name) || at.set(f.name, i)));
  records.forEach(({ node, of }, r) => {
    const held = values[r];
    if (!held) return;
    const object = of && typeOf(of.data) === PLUGIN ? of : null;
    const next: RecordValue[] = grows ? [...held, ...fields.map((f) => f.value)] : held.slice();
    const get = (name: string): RecordValue | undefined => next[at.get(name) ?? -1];
    const set = (change: Readonly<Record<string, RecordValue>>): void => {
      for (const [name, value] of Object.entries(change)) if (typeof get(name) === typeof value) next[at.get(name)!] = value;
    };
    if (grows) set({ [VERSION]: LATER_VERSION });
    // the format's own record is what a new one starts from
    if (object ? drawnHere(object) : made) set(openingValues(kind, get));
    if (object && allOurs(object, node) && drawnHere(object)) {
      if (SWINGS.test(String(get("Config")))) set(SWING);
      const number = year >= NUMBERED && u16(object.data, NUMBER) === 0;
      if (object.data[PLACED] !== IN_WALLS || number) {
        object.data = object.data.slice();
        object.data[PLACED] = IN_WALLS;
        if (number) setU16(object.data, NUMBER, NUMBERS[kind]);
      }
    }
    if (grows || next.some((v, i) => v !== held[i])) node.data = encodeRecord(node.data, now, next, was, now.fields.map((_, i) => (i < held.length ? i : -1)));
  });
}

/** Each field of a record Rodeo made has its byte set. */
function markFields(n: FormNode, of: FormNode | null): void {
  if (typeOf(n.data) !== RECORD || n.data.length < MARKS) return;
  const count = u16(n.data, COUNT);
  const made = ours(n) || (of !== null && allOurs(n) && (ours(of) || drawnHere(of)));
  if (!count || MARKS + count > n.data.length || !made || n.data.subarray(MARKS, MARKS + count).some((b) => b)) return;
  n.data = n.data.slice();
  n.data.fill(1, MARKS, MARKS + count);
}

/** Brings the parameters of the plug-in objects Rodeo made, and of the doors and windows it drew, to what Vectorworks keeps. */
export function settleParameters(form: Form, names: ReadonlyMap<number, string>, year: number): void {
  for (const o of openingsOf(form, names)) settle(o, year);
  if (year >= MARKED) all(form, markFields);
}

/** What is wrong with the drawing's doors and windows: a rule each for a record that doesn't fit, one that says two things, and a format of an earlier year. */
export function parameterFaults(form: Form, names: ReadonlyMap<number, string>, year: number): string[] {
  const out = new Set<string>();
  for (const { kind, format, was, records } of openingsOf(form, names)) {
    if (year >= LATER_YEAR && ours(format) && was.fields.length < LATER[kind].count + LATER[kind].fields.length) out.add(`a ${kind.toLowerCase()} without the parameters of ${LATER_YEAR}`);
    for (const { node, of } of records) {
      if (of && year >= NUMBERED && typeOf(of.data) === PLUGIN && u16(of.data, NUMBER) !== NUMBERS[kind]) out.add(`a ${kind.toLowerCase()} without the number of its plug-in`);
      const held = readValues(node.data, was);
      if (!held) {
        out.add(`a ${kind.toLowerCase()}'s parameters don't fit their format`);
        continue;
      }
      const values = new Map(held.map((f) => [f.name, f.value]));
      const said = openingValues(kind, (f) => values.get(f)).Configuration;
      if (said !== undefined && values.has("Configuration") && values.get("Configuration") !== said) out.add(`a ${kind.toLowerCase()} of two configurations`);
    }
  }
  return [...out];
}
