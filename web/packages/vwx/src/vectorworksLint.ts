// What a .vwx file always holds, learned from files Vectorworks 2020 to 2027 saved itself (FORMAT.md, "What a genuine file
// always has"), and how a drawing departs from it. vectorworksForm.ts makes a drawing keep to these; vectorworksForm.check.ts
// runs them over drawings Rodeo makes, and over the public files the rules came from, which must come out clean.

import { formFaults, type FormNode, readForm, tagOf, typeOf } from "./formTree.ts";
import { missingRecords, Names } from "./formSkeleton.ts";
import { isActive } from "./activeLayer.ts";
import { u16, u32, u64 } from "./bytes.ts";
import { directoryFaults } from "./formDirectory.ts";
import { arcFaults } from "./formArcs.ts";
import { bareFaults } from "./formBareLooks.ts";
import { fillFaults } from "./formFills.ts";
import { cameraFaults } from "./formCameras.ts";
import { cropFaults } from "./formCrops.ts";
import { joinFaults } from "./formJoins.ts";
import { wallLookFaults } from "./formWallLooks.ts";
import { extentHolds } from "./formObjects.ts";
import { parameterFaults } from "./formOpenings.ts";
import { planeFaults } from "./formPlanes.ts";
import { slabFaults } from "./formSlabs.ts";
import { textFaults } from "./formTexts.ts";
import { viewFaults } from "./formViews.ts";
import { hasPart } from "./xtBody.ts";
import { fileYear, wallOfLaterYear } from "./yearExport.ts";
import { polylineClosed } from "./records.ts";

const NAME = 0x1a;
const DICTIONARY = 76;

/** The length of each record of a type, where every file has the one: the same in each year from 2021. */
const LENGTHS: Readonly<Record<number, number>> = {
  0: 88, 2: 140, 3: 188, 6: 210, 9: 126, 11: 204, 13: 204, 17: 120, 24: 324, 34: 356, 38: 324, 54: 156, 56: 192, 57: 156, 65: 156, 78: 156, 80: 1616, 81: 396, 94: 188,
};
/** and of a symbol definition and a plug-in object, by year; 2024 and 2025 aren't among the files here */
const LENGTHS_BY_YEAR: Readonly<Record<number, Readonly<Record<number, number>>>> = {
  16: { 2021: 346, 2022: 436, 2023: 370, 2026: 372, 2027: 372 },
  71: { 2021: 270, 2023: 309, 2026: 309, 2027: 309 },
  86: { 2021: 360, 2022: 458, 2023: 431, 2026: 433, 2027: 433 },
};

/** The value of the last step at or before `year`. */
const by = (year: number, steps: readonly (readonly [from: number, value: number])[]): number => steps.reduce((v, [from, value]) => (year >= from ? value : v), steps[0][1]);
/** the least a style's record holds: its fields, with no closure name from 2024 on */
const leastStyle = (year: number): number => 0x50 + by(year, [[2021, 74], [2022, 450], [2023, 683], [2024, 693], [2027, 698]]);
/** Whether a record whose length varies is laid out as its year lays it out. */
const LAYOUTS: Readonly<Record<number, (d: Uint8Array, year: number) => boolean>> = {
  // a layer's kind, and its name after it
  31: (d, year) => {
    const kind = 0x23c + by(year, [[2021, 0], [2025, 18], [2026, 16]]);
    return d.length > kind + 0x5a && d[kind] >= 1 && d[kind] <= 3 && u32(d, kind + 0x56) % 2 === 0 && kind + 0x5a + u32(d, kind + 0x56) + 4 <= d.length;
  },
  // a view: 18 zeros from 2025 on
  43: (d, year) => year < 2025 || d.subarray(0x130, 0x142).every((b) => b === 0),
  // layers of a wall, slab or style: a block each
  69: (d, year) => d.length === 0x52 + by(year, [[2021, 284], [2023, 294], [2026, 296]]) * u16(d, 0x50) + (year >= 2026 ? 2 : 0),
  // styles of roofs, slabs and walls
  102: (d, year) => d.length >= leastStyle(year),
  107: (d, year) => d.length >= leastStyle(year),
  127: (d, year) => d.length >= leastStyle(year),
  // a viewport ends with its list of layers and classes
  122: (d, year) => {
    const at = by(year, [[2021, 0x338], [2024, 0x33c], [2025, 0x34e], [2026, 0x354]]);
    return d.length >= at + 6 && u16(d, at) === 0 && at + 6 + 8 * (u16(d, at + 2) + u16(d, at + 4)) === d.length;
  },
};

/** The least a wall's record holds, by year: its own fields and one layer's; each layer more, and each opening, adds to it. */
const WALL_LENGTH: Readonly<Record<number, number>> = { 2023: 2183, 2024: 2257, 2025: 2257, 2026: 2257, 2027: 2262 };
const PER_LAYER = 88;
/** a curtain wall, the one wall with no list of layers, holds a layer's less */
const NO_LAYERS = PER_LAYER;

/** What is wrong with a wall: its record, its list of layers (69) and the solid of each. */
function wallFaults(n: FormNode, year: number): string[] {
  if (year >= 2023 && wallOfLaterYear(n.data, year)) return ["a wall laid out as a later year lays one out"];
  const least = WALL_LENGTH[year];
  if (least === undefined) return [];
  const list = n.aux.find((a) => typeOf(a.data) === 69);
  if (!list) return n.data.length < least - NO_LAYERS ? [`a wall of ${n.data.length} bytes with no list of layers`] : [];
  const out: string[] = [];
  const layers = u16(list.data, 0x50);
  if (n.data.length < least + PER_LAYER * (layers - 1)) out.push(`a wall of ${layers} layers is only ${n.data.length} bytes`);
  if (year >= 2026 && u16(list.data, list.data.length - 2) !== layers) out.push("a wall's list of layers doesn't end with their number");
  if (!n.aux.some((a) => tagOf(a.data) === "lwew")) out.push("a wall of layers has no lwew attached");
  if (n.members.filter((m) => typeOf(m.data) === 84).length !== layers) out.push("a wall hasn't one solid for each layer");
  return out;
}

/** What every object of a type has attached, a tag or a type's number each; one with "|" is either. From 2022 on. */
const ATTACHED: Readonly<Record<number, readonly string[]>> = {
  5: ["ldom"],
  16: ["lacs", "11", "ldom", "ccDT", "SCDT"],
  21: ["ldom|IhPO"],
  24: ["SCDT"],
  34: ["SCDT"],
  38: ["42", "SCDT", "ttwr"],
  40: ["ttwr|ldom"],
  68: ["nbSO", "ccDT", "ldom", "ttwr"],
  81: ["svwr|IhPO"],
  84: ["SCDT", "114"],
  86: ["48", "ldom", "ccDT", "ttwr"],
  // (a style of a roof, a slab or a wall need not have its materials, "frew", "lsew" and "lwew": Vectorworks saves some without)
  107: ["70"],
  116: ["ldom"],
  122: ["ndpv"],
};

/** The letters of the ten texts a plug-in object of `length` bytes without any ends with, a u32 count of bytes ahead of each. */
function lettersOf(d: Uint8Array, length: number): number {
  let at = length - 40;
  for (let i = 0; i < 10 && at + 4 <= d.length; i++) at += 4 + u32(d, at);
  return at === d.length ? d.length - length : 0;
}

/** What is wrong with one record for its type in `year`. */
function objectFaults(n: FormNode, under: number, year: number): string[] {
  const out: string[] = [];
  const type = typeOf(n.data);
  const length = LENGTHS[type] ?? LENGTHS_BY_YEAR[type]?.[year];
  if (length !== undefined && n.data.length - (type === 86 ? lettersOf(n.data, length) : 0) !== length) out.push(`a record of type ${type} is ${n.data.length} bytes, not ${length}`);
  if (LAYOUTS[type] && !LAYOUTS[type](n.data, year)) out.push(`a record of type ${type} (${n.data.length} bytes) isn't laid out as ${year} lays one out`);
  if (n.end && n.end.length !== LENGTHS[0]) out.push(`a terminator is ${n.end.length} bytes, not ${LENGTHS[0]}`);
  if (year < 2022) return out;
  const has = new Set(n.aux.map((a) => (typeOf(a.data) === DICTIONARY ? tagOf(a.data) : String(typeOf(a.data)))));
  for (const need of ATTACHED[type] ?? []) if (!need.split("|").some((k) => has.has(k))) out.push(`a record of type ${type} has no ${need.replaceAll("|", " or ")} attached`);
  if (type === 11 && n.aux.every((a) => typeOf(a.data) === 48)) out.push("a group has nothing attached");
  if (type === 68) out.push(...wallFaults(n, year));
  if (type === 10) out.push(...textFaults(n.data, year));
  if (type === 21 && lastSideDrawn(n.data) && !polylineClosed(n.data)) out.push("a polyline drawn back to its start would be read as an open one");
  if ((type === 24 || type === 38) && !extentHolds(n.data)) out.push("an extrude's height isn't its 3D box's");
  // the ones of a dictionary and of a NURBS curve are drawn lines alone
  if (type === 114 && under !== DICTIONARY && under !== 111 && !hasPart(n.data)) out.push("a body has no Parasolid part");
  return out;
}

/** Whether a polyline's last vertex draws the side back to its first. */
function lastSideDrawn(d: Uint8Array): boolean {
  const word = 0xa0 + 36 * (u16(d, 0x8e) - 1);
  return u16(d, 0x8e) > 2 && word < d.length && (d[word] & 0x80) !== 0;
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
  for (const what of missingRecords(form, year)) say(what);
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
  for (const what of viewFaults(form, year)) say(what);
  for (const what of cropFaults(form)) say(what);
  for (const what of planeFaults(form)) say(what);
  for (const what of wallLookFaults(form, year)) say(what);
  for (const what of joinFaults(form, year)) say(what);
  for (const what of arcFaults(form)) say(what);
  for (const what of fillFaults(form)) say(what);
  for (const what of bareFaults(form, new Names(form).names)) say(what);
  for (const what of slabFaults(form, new Names(form).names)) say(what);
  for (const what of parameterFaults(form, new Names(form).names, year)) say(what);
  for (const what of cameraFaults(form, new Names(form).names, year)) say(what);
  const directory = form.document.find((n) => typeOf(n.data) === 33);
  if (directory) for (const what of directoryFaults(directory.data, named)) say(what);
  return out;
}
