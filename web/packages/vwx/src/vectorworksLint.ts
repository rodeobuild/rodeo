// What a .vwx file always holds, learned from files Vectorworks 2020 to 2027 saved itself (FORMAT.md, "What a genuine file
// always has"), and how a drawing departs from it. vectorworksForm.ts makes a drawing keep to these; vectorworksForm.check.ts
// runs them over drawings Rodeo makes, and over the public files the rules came from, which must come out clean.

import { formFaults, type FormNode, readForm, tagOf, typeOf } from "./formTree.ts";
import { missingRecords } from "./formSkeleton.ts";
import { isActive } from "./activeLayer.ts";
import { u16, u64 } from "./bytes.ts";
import { directoryFaults } from "./formDirectory.ts";
import { hasPart } from "./xtBody.ts";
import { fileYear } from "./yearExport.ts";

const NAME = 0x1a;
const DICTIONARY = 76;

/** The length of each record of a type, where every file has the one: the same in each year from 2021. */
const LENGTHS: Readonly<Record<number, number>> = {
  0: 88, 2: 140, 3: 188, 6: 210, 9: 126, 11: 204, 13: 204, 17: 120, 24: 324, 34: 356, 38: 324, 54: 156, 56: 192, 57: 156, 65: 156, 80: 1616, 81: 396, 94: 188,
};
/** and of a symbol definition and a plug-in object, by year; 2024 and 2025 aren't among the files here */
const LENGTHS_BY_YEAR: Readonly<Record<number, Readonly<Record<number, number>>>> = {
  16: { 2021: 346, 2022: 436, 2023: 370, 2026: 372, 2027: 372 },
  86: { 2021: 360, 2022: 458, 2023: 431, 2026: 433, 2027: 433 },
};

/** What every object of a type has attached, a tag or a type's number each; one with "|" is either. From 2022 on. */
const ATTACHED: Readonly<Record<number, readonly string[]>> = {
  5: ["ldom"],
  16: ["lacs", "11", "ldom", "ccDT", "SCDT"],
  21: ["ldom|IhPO"],
  24: ["SCDT"],
  25: ["ttwr|ldom|ppsb"],
  34: ["SCDT"],
  38: ["42", "SCDT", "ttwr"],
  40: ["ttwr|ldom"],
  68: ["11", "nbSO", "ccDT", "ldom", "ttwr"],
  81: ["svwr|IhPO"],
  84: ["SCDT", "114"],
  86: ["48", "ldom", "ccDT", "ttwr"],
  116: ["ldom"],
  122: ["ndpv"],
};

/** What is wrong with one record for its type in `year`. */
function objectFaults(n: FormNode, under: number, year: number): string[] {
  const out: string[] = [];
  const type = typeOf(n.data);
  const length = LENGTHS[type] ?? LENGTHS_BY_YEAR[type]?.[year];
  if (length !== undefined && n.data.length !== length) out.push(`a record of type ${type} is ${n.data.length} bytes, not ${length}`);
  if (n.end && n.end.length !== LENGTHS[0]) out.push(`a terminator is ${n.end.length} bytes, not ${LENGTHS[0]}`);
  if (year < 2022) return out;
  const has = new Set(n.aux.map((a) => (typeOf(a.data) === DICTIONARY ? tagOf(a.data) : String(typeOf(a.data)))));
  for (const need of ATTACHED[type] ?? []) if (!need.split("|").some((k) => has.has(k))) out.push(`a record of type ${type} has no ${need.replaceAll("|", " or ")} attached`);
  if (type === 11 && n.aux.every((a) => typeOf(a.data) === 48)) out.push("a group has nothing attached");
  // the ones of a dictionary and of a dimension style are drawn lines alone
  if (type === 114 && under !== DICTIONARY && under !== 111 && !hasPart(n.data)) out.push("a body has no Parasolid part");
  return out;
}

/** Everything about a drawing's records that no file Vectorworks saved shows, as plain sentences. */
export function lintVectorworks(header: Uint8Array, records: readonly Uint8Array[]): string[] {
  const out = formFaults(records, 20);
  const form = readForm(records);
  const year = fileYear(header) ?? 0;
  if (!form) return [...out, "the records don't read as lists"];
  const say = (what: string): void => {
    if (!out.includes(what)) out.push(what);
  };
  for (const what of missingRecords(form)) say(what);
  const named = new Map<number, { type: number; address: bigint }>();
  const each = (nodes: readonly FormNode[], parent: FormNode | null): void => {
    for (const n of nodes) {
      const k = u16(n.data, NAME);
      if (k !== 0) {
        const child = n.aux[0]?.data ?? n.members[0]?.data ?? n.end;
        if (named.has(k)) say("two records with one name index");
        named.set(k, { type: typeOf(n.data), address: child ? u64(child, 0x26) : 0n });
      }
      place(n, parent);
      for (const what of objectFaults(n, parent ? typeOf(parent.data) : 0, year)) say(what);
      each(n.aux, n);
      each(n.members, n);
    }
  };
  const place = (n: FormNode, parent: FormNode | null): void => {
    const type = typeOf(n.data);
    const under = parent ? typeOf(parent.data) : 0;
    const attached = parent?.aux.includes(n) ?? false;
    if (type === 66 && under !== 65 && under !== 92) say("a hatch outside the hatch list");
    if (under === 57 && attached && type !== 76) say(`a record of type ${type} attached to the class list, not one of its members`);
    if (type === 76 && under === 11 && attached && tagOf(n.data) === "mnna") say("a viewport's annotation settings attached to the group, not a member of it");
  };
  each(form.document, null);
  each(form.layers, null);
  const layers = form.layers.filter((l) => typeOf(l.data) === 31).map((l) => u16(l.data, NAME));
  if (layers.includes(0)) say("a layer with no name index");
  if (new Set(layers).size !== layers.length) say("two layers with one name index");
  const active = form.layers.filter((l) => typeOf(l.data) === 31 && isActive(l.data)).length;
  if (active !== 1) say(`${active} layers are flagged as the active one, not 1`);
  const directory = form.document.find((n) => typeOf(n.data) === 33);
  if (directory) for (const what of directoryFaults(directory.data, named)) say(what);
  return out;
}
