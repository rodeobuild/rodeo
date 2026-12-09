// Archicad's element properties (the Property Manager: "Fire Rating", "Cost Per Volume", "Concrete Cover at
// Main Bars" and the like), read from the objects ./objects.ts gathers. A property definition is one object of
// class 77a7111f…: its name (the first string of its first section), its kind and unit, its group (a link to a
// group object, class dcf1cde9…, with a name and a description), the classification items it applies to (a tag 1
// list of link type 7f3db1b0…, the items' class is d1f9e19b…, see classifications.ts) and, for an enumeration,
// the GUIDs of its values, stored in the definition's own bytes (each names an object of class f06074c5…).
//
// A value is one object that links (tag 12, one target) to a definition and whose first section holds the
// definition's kind GUID at byte 46, then the value. Its owner is the other link it holds: an element (in Archicad 30
// files) or a building material (the environmental values of Archicad 26). The value layout, the same for every
// kind: 02 00 02 00 and eight zero bytes at 62, then the value at 70: an f64 (real), one byte (boolean), a 16-byte
// enumeration value GUID (enumeration), or 01 00, a u32 count and UTF-16 text (text). Integers are not decoded
// (no file read has one with a value).
//
// Measured on the public samples (2026-12-07): the Packt Archicad 25 file (CH03_Result.pln) and Archicad 26
// (DEMO.pln) hold 160 and 168 definitions, 26 groups and 45 and 44 enumeration values, and no element object
// refers to a definition, so no element there stores a value of its own; DEMO's 344 environmental values belong to
// building materials. Graphisoft's Archicad 30 sample from Austria (aut30.pln) holds 363 element values (text,
// enumeration and boolean).
//
// What is not read: a definition's default value (no stored default was located), the expression properties'
// results (their values are computed by Archicad, so they are left out of the model), and the view property records.

import { hex, u32, f64, utf16At, type ObjectsByClass } from "./objects.ts";

/** Class GUIDs (hex as stored) of the property objects. */
export const PROPERTY_CLASSES = {
  /** a property definition: name, group, kind, unit, items, and the enumeration values of an enumeration */
  definition: "77a7111ff5d536439b5a963800153712",
  /** a group of definitions: name and description */
  group: "dcf1cde91791b646bd325adba41a52c2",
  /** an enumeration value: its name */
  enumValue: "f06074c56177324dac216305bd801bad",
  /** a classification item (the items a definition applies to) */
  item: "d1f9e19bd913ff45813e01c7846cd0c2",
} as const;

/**
 * The classes that hold property values (hex as stored): 5190d48d… in Archicad 28 and 30 files, c4e80f31… for the
 * environmental values of building materials (Archicad 26). A value object is read from these classes only.
 */
export const PROPERTY_VALUE_CLASSES: readonly string[] = ["5190d48d81b0204fa4a7f6375145640d", "c4e80f314c1b3b47a0db58c5c3d7a35b"];

/** Link types (hex as stored) of the property links. */
export const PROPERTY_LINKS = {
  /** a definition's link (tag 12, one target) to its group */
  group: "2219066ffd6cc740bb63bcb4ed6c577a",
  /** a definition's list (tag 1) of the classification items it applies to */
  items: "7f3db1b0e9534e4481aaa11e9b3227fd",
} as const;

/** The kind GUIDs a definition and its values carry (hex as stored). */
export const PROPERTY_KINDS = {
  integer: "23c3a7befbace44d83fa22f8439fb713",
  real: "7e33bfe0c240c44386e5fb8f2186d7f1",
  text: "4f5a48b0a8f79847a06a8efa6ec97e59",
  boolean: "b925cea2602c52488ac062fefe90d34f",
  enumeration: "5ba38b7f11ed5247aff1d4bcf0a0317d",
} as const;

export type PropertyKind = keyof typeof PROPERTY_KINDS;

/** One property definition as the file gives it. */
export interface PropertyDefinition {
  readonly guid: string;
  readonly name: string;
  /** the group's name, or "" when the definition names no group */
  readonly group: string;
  /** the kind of value, or null when the definition's kind GUID is not one of the known ones */
  readonly kind: PropertyKind | null;
  /** the unit as the file gives it (for example "mm", "Dollars", "years"), or "" */
  readonly unit: string;
  /** the definition's description, or "" */
  readonly description: string;
  /** true for an expression property: Archicad computes its value, so it has none stored */
  readonly expression: boolean;
  /** the names of the classification items it applies to, in the file's order */
  readonly items: readonly string[];
  /** the enumeration's value names, in the file's order (enumerations only) */
  readonly enumValues: readonly string[];
}

/** A property group: its name and description. */
export interface PropertyGroup {
  readonly guid: string;
  readonly name: string;
  readonly description: string;
}

/** One value a property holds on an owner (an element or a building material). */
export interface PropertyValue {
  /** the definition's GUID */
  readonly definition: string;
  /** the value: text, a number (real), a boolean, or the name of the enumeration value */
  readonly value: string | number | boolean;
}

/** What the file's property objects say. */
export interface Properties {
  /** every definition, by GUID */
  readonly definitions: ReadonlyMap<string, PropertyDefinition>;
  readonly groups: ReadonlyMap<string, PropertyGroup>;
  /** the stored values of each owner (an element or a building material), by the owner's GUID, in the file's order */
  readonly values: ReadonlyMap<string, readonly PropertyValue[]>;
  /** counts: the value objects found, the integer and enumeration values left unread (an enumeration value names a row of its definition that is not located), and the definitions with no known kind */
  readonly counts: { readonly values: number; readonly integers: number; readonly enumerations: number; readonly unknownKinds: number };
}

interface Link {
  readonly tag: number;
  readonly type: string;
  readonly targets: readonly string[];
}

/** The links section of an object, read as classifications.ts reads it: a u32 length, u16 1, then entries until a 00 byte. */
function linksOf(d: Uint8Array): Link[] {
  const out: Link[] = [];
  let p = 39 + u32(d, 35);
  if (p + 6 > d.length) return out;
  const end = Math.min(d.length, p + 4 + u32(d, p));
  p += 6;
  while (p < end) {
    const tag = d[p++];
    if (tag === 0 || p + 16 > end) break;
    const type = hex(d, p, 16);
    p += 16;
    let n = 1;
    if (tag === 0x01 || tag === 0x02) {
      if (p + 4 > end) break;
      n = u32(d, p);
      p += 4;
    } else if (tag !== 0x11 && tag !== 0x12) break;
    if (p + 16 * n > end) break;
    const targets: string[] = [];
    for (let i = 0; i < n; i++, p += 16) targets.push(hex(d, p, 16));
    out.push({ tag, type, targets });
  }
  return out;
}

/** True when every character of the text is printable (a line break is allowed: Archicad 30 lists some values one per line). */
function printable(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 32 && c !== 10) return false;
  }
  return true;
}

/** The strings of an object's first section, in order: each length-prefixed UTF-16 string that is printable (an empty one is kept as ""). */
function stringsOf(d: Uint8Array): string[] {
  const first = 39 + u32(d, 35);
  const out: string[] = [];
  let p = 39;
  while (p < first) {
    const s = utf16At(d, p);
    if (s && (s.text === "" || printable(s.text))) {
      if (s.text !== "") out.push(s.text);
      p = s.end;
    } else p++;
  }
  return out;
}

/** The first printable, non-empty string of the first section, or "". */
function nameOf(d: Uint8Array): string {
  return stringsOf(d)[0] ?? "";
}

/** A unit is one short run of printable characters (with ° ² ³ µ allowed), such as "mm", "m3", "kg/m" or "°C". */
const isUnit = (s: string): boolean => s.length > 0 && s.length <= 16 && /^[\x20-\x7e\u00b0\u00b2\u00b3\u00b5]+$/.test(s) && !/\s$/.test(s);

/** A description is a sentence (more than one word and longer than a unit could be); a unit is one short word. */
const isDescription = (s: string): boolean => s.length > 16 && s.includes(" ");

/**
 * The value names of an enumeration: the strings after its name and unit that have a letter or a digit, one per line
 * where a string holds several (Archicad 30 keeps a list of codes in one string). A string under three characters is a code or a unit and is not a name.
 */
function enumerationNames(rest: readonly string[]): string[] {
  const out: string[] = [];
  for (const s of rest) {
    if (s === "") continue;
    for (const line of s.split("\n")) {
      const t = line.trim();
      if (t.length >= 3 && t.length <= 80 && /[A-Za-z0-9]/.test(t)) out.push(t);
    }
  }
  return out;
}

/** Reads the property definitions, their groups and the values stored on owners, from the objects given. */
export function readProperties(objects: ObjectsByClass): Properties {
  // properties.rs (archicad.wasm's op 3) gives the same value to the bit but is not used here: on the largest public
  // project it takes 2 ms against this TypeScript's 1, the class map's copy included (archicadWasm.check.ts compares them)
  return readPropertiesTs(objects);
}

/** readProperties in TypeScript (the module's fallback, and the reference its check compares with). */
export function readPropertiesTs(objects: ObjectsByClass): Properties {
  // the classification items, by GUID, named (only for the definitions' item lists)
  const itemNames = new Map<string, string>();
  for (const o of objects.get(PROPERTY_CLASSES.item) ?? []) itemNames.set(o.guid, nameOf(o.data));

  // the groups
  const groups = new Map<string, PropertyGroup>();
  const groupNames = new Map<string, string>();
  for (const o of objects.get(PROPERTY_CLASSES.group) ?? []) {
    const s = stringsOf(o.data);
    groups.set(o.guid, { guid: o.guid, name: s[0] ?? "", description: s[1] ?? "" });
    groupNames.set(o.guid, s[0] ?? "");
  }

  // the definitions
  const kindOf = new Map<string, PropertyKind>();
  for (const [k, v] of Object.entries(PROPERTY_KINDS)) kindOf.set(v, k as PropertyKind);
  const definitions = new Map<string, PropertyDefinition>();
  const defKinds = new Map<string, string>();
  let unknownKinds = 0;
  const defObjects = objects.get(PROPERTY_CLASSES.definition) ?? [];
  for (const o of defObjects) {
    const d = o.data;
    const s = stringsOf(d);
    const kindHex = kindGuid(d);
    const kind = kindHex ? kindOf.get(kindHex) ?? null : null;
    if (!kind) unknownKinds++;
    if (kindHex) defKinds.set(o.guid, kindHex);
    const links = linksOf(d);
    const groupGuid = links.find((l) => l.tag === 0x12 && l.type === PROPERTY_LINKS.group)?.targets[0] ?? "";
    const group = groupNames.get(groupGuid) ?? "";
    const items = (links.find((l) => l.tag === 0x01 && l.type === PROPERTY_LINKS.items)?.targets ?? [])
      .map((g) => itemNames.get(g))
      .filter((x): x is string => x !== undefined && x !== "");
    // the strings after the name: for a number, a unit and a description; for a text, the strings are left as they are (a description or a default)
    const rest = s.slice(1);
    const description = kind === "enumeration" ? "" : rest.find(isDescription) ?? "";
    const unit = kind === "real" || kind === "integer" ? rest.find(isUnit) ?? "" : "";
    definitions.set(o.guid, {
      guid: o.guid,
      name: s[0] ?? "",
      group,
      kind,
      unit,
      description,
      expression: group.includes("(Expression)") || (s[0] ?? "").includes("(Expression)"),
      items,
      enumValues: kind === "enumeration" ? enumerationNames(rest) : [],
    });
  }

  // the values: every object of a value class with a tag 12 link to a definition whose kind GUID it holds at byte 46
  const values = new Map<string, PropertyValue[]>();
  let valueObjects = 0;
  let integers = 0;
  let enumerations = 0;
  for (const cls of PROPERTY_VALUE_CLASSES) {
    for (const o of objects.get(cls) ?? []) {
      const d = o.data;
      if (d.length < 70) continue;
      const links = linksOf(d);
      const defLink = links.find((l) => l.tag === 0x12 && l.targets.length === 1 && definitions.has(l.targets[0]));
      if (!defLink) continue;
      const def = definitions.get(defLink.targets[0]);
      if (!def || defKinds.get(def.guid) !== hex(d, 46, 16)) continue;
      const owner = links.find((l) => (l.tag === 0x11 || l.tag === 0x12) && l.targets.length === 1 && !definitions.has(l.targets[0]))?.targets[0];
      if (!owner) continue;
      valueObjects++;
      const value = decodeValue(d, def.kind);
      if (value === "integer") {
        integers++;
        continue;
      }
      if (value === null) continue;
      const list2 = values.get(owner) ?? [];
      if (value.kind === "enumeration") {
        enumerations++;
        continue;
      }
      list2.push({ definition: def.guid, value: value.value });
      values.set(owner, list2);
    }
  }

  return { definitions, groups, values, counts: { values: valueObjects, integers, enumerations, unknownKinds } };
}

/** The kind GUID of a definition: the 16 bytes after "01 00 01 00" in its first section, the one that is a known kind. */
function kindGuid(d: Uint8Array): string | null {
  const first = 39 + u32(d, 35);
  for (let p = 39; p + 20 <= first; p++) {
    if (d[p] === 1 && d[p + 1] === 0 && d[p + 2] === 1 && d[p + 3] === 0) {
      const h = hex(d, p + 4, 16);
      if (Object.values(PROPERTY_KINDS).includes(h as never)) return h;
    }
  }
  return null;
}

/** Decodes one value object's value by its kind; "integer" when the kind is integer, null when the bytes don't follow the layout. */
function decodeValue(d: Uint8Array, kind: PropertyKind | null): { kind: "value"; value: string | number | boolean } | { kind: "enumeration"; guid: string } | "integer" | null {
  if (hex(d, 62, 8) !== "0200020000000000") return null;
  switch (kind) {
    case "real":
      return d.length >= 78 ? { kind: "value", value: f64(d, 70) } : null;
    case "boolean":
      return d.length >= 71 ? { kind: "value", value: d[70] !== 0 } : null;
    case "enumeration":
      return d.length >= 86 ? { kind: "enumeration", guid: hex(d, 70, 16) } : null;
    case "text": {
      if (d[70] !== 1 || d[71] !== 0) return null;
      const s = utf16At(d, 70);
      return s ? { kind: "value", value: s.text } : null;
    }
    case "integer":
      return "integer";
    default:
      return null;
  }
}

