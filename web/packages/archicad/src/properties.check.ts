// Checks ./properties.ts: synthetic property objects built here in the measured layouts (a definition with its name,
// unit, kind GUID and links; a group; a classification item; a value with its kind GUID, its owner and its value),
// read back as definitions, groups and values. Then, with PLN_SAMPLES set to a folder of .pln/.pla files, every file in
// it, one row each: the definitions, groups and values, with the named definitions checked against what the file
// holds. PLN_PROPERTIES_SAMPLE names one more file (Archicad 30) whose element values are checked the same way.
//   npx tsx packages/archicad/src/properties.check.ts
//   PLN_SAMPLES=~/samples PLN_PROPERTIES_SAMPLE=~/samples/aut30.pln npx tsx packages/archicad/src/properties.check.ts

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PROPERTY_CLASSES, PROPERTY_KINDS, PROPERTY_LINKS, PROPERTY_VALUE_CLASSES, readProperties, type PropertyDefinition } from "./properties.ts";
import { CLASSIFICATION_CLASSES } from "./classifications.ts";
import { objectsInFile, type ArchicadObject, type ObjectsByClass } from "./objects.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- built records ----------------------------------------------------------------------------------

const hexBytes = (h: string): number[] => Array.from({ length: h.length / 2 }, (_, i) => parseInt(h.slice(2 * i, 2 * i + 2), 16));
const le32 = (n: number): number[] => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];

/** A length-prefixed UTF-16 string: 01 00, a u32 count of code units, the units. */
function utf16(s: string): number[] {
  const out = [1, 0, ...le32(s.length)];
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 255, s.charCodeAt(i) >> 8);
  return out;
}

interface Link {
  readonly tag: number;
  readonly type: string;
  readonly targets: readonly string[];
}

/** An object: its class GUID, the 23-byte header (byte 35 holds the first section's length), the first section, then the links section. */
function record(cls: string, guid: string, first: number[], links: readonly Link[]): ArchicadObject {
  const header = new Array<number>(23).fill(0);
  header[0] = 2;
  header.splice(19, 4, ...le32(first.length));
  const body: number[] = [1, 0];
  for (const l of links) {
    body.push(l.tag, ...hexBytes(l.type));
    if (l.tag === 1 || l.tag === 2) body.push(...le32(l.targets.length));
    for (const t of l.targets) body.push(...hexBytes(t));
  }
  body.push(0);
  return { guid, data: new Uint8Array([...hexBytes(cls), ...header, ...first, ...le32(body.length), ...body]) };
}

const DEF = "11111111111111111111111111111111";
const DEF_ENUM = "12121212121212121212121212121212";
const DEF_TEXT = "13131313131313131313131313131313";
const DEF_BOOL = "14141414141414141414141414141414";
const GROUP = "22222222222222222222222222222222";
const ITEM_A = "33333333333333333333333333333333";
const ITEM_B = "34343434343434343434343434343434";
const OWNER_WALL = "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1";
const OWNER_SLAB = "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2";
// value objects sit in the class Archicad 28 and 30 keep element values in (only those classes are read for values)
const VALUE_CLASS = PROPERTY_VALUE_CLASSES[0];
const OWNER_LINK = "2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d";
const DEF_LINK = "3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e";

/** A definition's first section: the name, a unit, then the kind's marker (01 00 01 00 and the kind GUID). */
function definitionSection(name: string, unit: string | null, kind: string): number[] {
  const out = [0x03, 0, 0x82, 0, 0x03, 0, 0, 0, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x01, 0, 0x02, 0, 0, 0, 0, 0, 0x01, 0, 0x01, 0];
  out.push(...utf16(name));
  if (unit !== null) out.push(...utf16(unit));
  out.push(1, 0, 1, 0, ...hexBytes(kind), 2, 0, 2, 0, 3, 0, 0, 0, 1);
  return out;
}

/** A value's first section: the 7-byte header, the kind GUID, 02 00 02 00 and eight zero bytes, then the value's bytes. */
function valueSection(kind: string, value: number[]): number[] {
  return [2, 0, 1, 0, 3, 0, 0, ...hexBytes(kind), 2, 0, 2, 0, 0, 0, 0, 0, ...value];
}
const f64Bytes = (x: number): number[] => {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, x, true);
  return Array.from(new Uint8Array(b.buffer));
};

const built = new Map<string, ArchicadObject[]>([
  [
    PROPERTY_CLASSES.definition,
    [
      // a real with a unit, in a group, applying to two items
      record(PROPERTY_CLASSES.definition, DEF, definitionSection("Cost Per Volume", "Dollars", PROPERTY_KINDS.real), [
        { tag: 0x12, type: PROPERTY_LINKS.group, targets: [GROUP] },
        { tag: 0x01, type: PROPERTY_LINKS.items, targets: [ITEM_A, ITEM_B] },
      ]),
      // an enumeration: its unit-like string and its value names, then the kind
      record(PROPERTY_CLASSES.definition, DEF_ENUM, [...definitionSection("Class of Surface", "mm", PROPERTY_KINDS.enumeration), ...utf16("A (3 mm)"), ...utf16("B (6 mm)")], [
        { tag: 0x12, type: PROPERTY_LINKS.group, targets: [GROUP] },
      ]),
      // a text, with no unit
      record(PROPERTY_CLASSES.definition, DEF_TEXT, definitionSection("Apartment ID", null, PROPERTY_KINDS.text), [{ tag: 0x12, type: PROPERTY_LINKS.group, targets: [GROUP] }]),
      // a boolean
      record(PROPERTY_CLASSES.definition, DEF_BOOL, definitionSection("Laminated", null, PROPERTY_KINDS.boolean), [{ tag: 0x12, type: PROPERTY_LINKS.group, targets: [GROUP] }]),
    ],
  ],
  [PROPERTY_CLASSES.group, [record(PROPERTY_CLASSES.group, GROUP, [...utf16("GLAZING"), ...utf16("Properties of glass")], [])]],
  [
    PROPERTY_CLASSES.item,
    [
      record(CLASSIFICATION_CLASSES.item, ITEM_A, utf16("Wall"), []),
      record(CLASSIFICATION_CLASSES.item, ITEM_B, utf16("Slab"), []),
    ],
  ],
  [
    VALUE_CLASS,
    [
      // a real value of 1.5 on a wall, through its owner link and its definition link
      record(VALUE_CLASS, "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1", valueSection(PROPERTY_KINDS.real, f64Bytes(1.5)), [
        { tag: 0x12, type: DEF_LINK, targets: [DEF] },
        { tag: 0x12, type: OWNER_LINK, targets: [OWNER_WALL] },
      ]),
      // a text value on a slab
      record(VALUE_CLASS, "d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2", valueSection(PROPERTY_KINDS.text, utf16("TOP 03")), [
        { tag: 0x12, type: DEF_LINK, targets: [DEF_TEXT] },
        { tag: 0x12, type: OWNER_LINK, targets: [OWNER_SLAB] },
      ]),
      // a boolean true on the wall
      record(VALUE_CLASS, "d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3", valueSection(PROPERTY_KINDS.boolean, [1]), [
        { tag: 0x12, type: DEF_LINK, targets: [DEF_BOOL] },
        { tag: 0x12, type: OWNER_LINK, targets: [OWNER_WALL] },
      ]),
      // an enumeration value (its name is not located from the definition, so it is counted)
      record(VALUE_CLASS, "d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4", valueSection(PROPERTY_KINDS.enumeration, hexBytes("c4e8cc711a9349aebfbb34db81d623a2")), [
        { tag: 0x12, type: DEF_LINK, targets: [DEF_ENUM] },
        { tag: 0x12, type: OWNER_LINK, targets: [OWNER_WALL] },
      ]),
      // a value whose kind is not the definition's: not a value of it (the definition's kind is text, the bytes say real)
      record(VALUE_CLASS, "d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5", valueSection(PROPERTY_KINDS.real, f64Bytes(9)), [
        { tag: 0x12, type: DEF_LINK, targets: [DEF_TEXT] },
        { tag: 0x12, type: OWNER_LINK, targets: [OWNER_WALL] },
      ]),
      // a value with no owner link: not read
      record(VALUE_CLASS, "d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6", valueSection(PROPERTY_KINDS.real, f64Bytes(4)), [{ tag: 0x12, type: DEF_LINK, targets: [DEF] }]),
    ],
  ],
]);
// a truncated value (its bytes end inside the value) must not throw
const cut = record(VALUE_CLASS, "d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7", valueSection(PROPERTY_KINDS.real, f64Bytes(2)), [
  { tag: 0x12, type: DEF_LINK, targets: [DEF] },
  { tag: 0x12, type: OWNER_LINK, targets: [OWNER_WALL] },
]);
built.set(VALUE_CLASS, [...(built.get(VALUE_CLASS) ?? []), { guid: cut.guid, data: cut.data.subarray(0, cut.data.length - 12) }]);

const read = readProperties(built as ObjectsByClass);
const def = (g: string): PropertyDefinition | undefined => read.definitions.get(g);

check(read.definitions.size === 4, `four definitions read (${read.definitions.size})`);
check(def(DEF)?.name === "Cost Per Volume" && def(DEF)?.kind === "real" && def(DEF)?.unit === "Dollars", "a real definition: name, kind and unit");
check(def(DEF)?.group === "GLAZING" && read.groups.get(GROUP)?.description === "Properties of glass", "its group's name, and the group's description");
check(def(DEF)?.items.join() === "Wall,Slab", `its items by name (${def(DEF)?.items.join()})`);
check(def(DEF)?.expression === false, "a definition in an ordinary group is not an expression");
check(def(DEF_ENUM)?.kind === "enumeration" && def(DEF_ENUM)?.unit === "" && def(DEF_ENUM)?.enumValues.join("|") === "A (3 mm)|B (6 mm)", `an enumeration: its value names, and no unit (the two-letter unit is not a name) (${def(DEF_ENUM)?.enumValues.join("|")})`);
check(def(DEF_TEXT)?.kind === "text" && def(DEF_TEXT)?.unit === "", "a text definition with no unit");
check(def(DEF_BOOL)?.kind === "boolean", "a boolean definition");

const onWall = read.values.get(OWNER_WALL) ?? [];
const onSlab = read.values.get(OWNER_SLAB) ?? [];
check(onWall.length === 2 && onWall[0].value === 1.5 && onWall[1].value === true, `the wall's values: a real 1.5 and a boolean true (${JSON.stringify(onWall.map((v) => v.value))})`);
check(onSlab.length === 1 && onSlab[0].value === "TOP 03", "the slab's text value");
check(read.counts.enumerations === 1, `an enumeration value is counted, not named (${read.counts.enumerations})`);
check(read.counts.values === 4, `four value objects with an owner and a kind that matches counted (${read.counts.values})`);
check(!read.values.has(OWNER_WALL) || (read.values.get(OWNER_WALL)?.every((v) => v.definition !== DEF_TEXT) ?? true), "a value whose bytes don't match its definition's kind is not read");

// ---- real files --------------------------------------------------------------------------------------

/** The class of the building materials (their environmental values name them as owners). */
const MATERIAL_CLASS = "9b5e0c2b5e608f4baaaecc166f03bee5";

const folder = process.env.PLN_SAMPLES?.replace(/^~/, process.env.HOME ?? "~");
if (folder) {
  const files = readdirSync(folder)
    .filter((f) => /\.(pln|pla|tpl)$/i.test(f))
    .sort();
  for (const file of files) {
    const objects = objectsInFile(new Uint8Array(readFileSync(join(folder, file))));
    const p = readProperties(objects);
    const kinds = new Map<string, number>();
    for (const d of p.definitions.values()) kinds.set(d.kind ?? "unknown", (kinds.get(d.kind ?? "unknown") ?? 0) + 1);
    const byName = new Map([...p.definitions.values()].map((d) => [d.name, d] as const));
    const groups = p.groups.size;
    console.log(`${file}: definitions ${p.definitions.size} (${[...kinds].map(([k, v]) => `${k} ${v}`).join(", ")}), groups ${groups}, owners with values ${p.values.size}, values ${p.counts.values} (integers ${p.counts.integers}, enumerations ${p.counts.enumerations})`);
    if (file === "CH03_Result.pln") {
      check(p.definitions.size === 160 && groups === 26, `CH03: 160 definitions and 26 groups (${p.definitions.size}, ${groups})`);
      check(byName.get("Cost Per Volume")?.kind === "real" && byName.get("Cost Per Volume")?.unit === "Dollars" && byName.get("Cost Per Volume")?.expression === true, "CH03: Cost Per Volume is an expression, real, in Dollars");
      check(byName.get("Class of Surface")?.enumValues.includes("A (3 mm)") === true, "CH03: Class of Surface's values include A (3 mm)");
      check(byName.get("Non-skid Surface")?.kind === "boolean" && byName.get("Non-skid Surface")?.group === "FLOORINGS", "CH03: Non-skid Surface is a boolean in FLOORINGS");
      check(p.values.size === 0 && p.counts.values === 0, "CH03: no element stores a value (no object links a definition to an element)");
    }
    if (file === "DEMO.pln") {
      check(p.definitions.size === 168 && groups === 26, `DEMO: 168 definitions and 26 groups (${p.definitions.size}, ${groups})`);
      check(p.counts.values === 344 && p.counts.integers === 0 && p.counts.enumerations === 0, `DEMO: 344 environmental values, all real (${p.counts.values})`);
      const gwp = [...p.values.values()].flat().filter((v) => p.definitions.get(v.definition)?.name === "Global Warming Potential (GWP)");
      check(gwp.length > 0 && gwp.every((v) => typeof v.value === "number"), `DEMO: the Global Warming Potential values are numbers (${gwp.length})`);
      const materials = new Set((objects.get(MATERIAL_CLASS) ?? []).map((o) => o.guid));
      check(p.values.size === 43 && [...p.values.keys()].every((g) => materials.has(g)), `DEMO: the values belong to 43 building materials, each an object of the material class (${p.values.size})`);
    }
  }
}

const aut = process.env.PLN_PROPERTIES_SAMPLE?.replace(/^~/, process.env.HOME ?? "~");
if (aut) {
  const p = readProperties(objectsInFile(new Uint8Array(readFileSync(aut))));
  let typed = 0, bad = 0;
  for (const list of p.values.values()) for (const v of list) {
    const k = p.definitions.get(v.definition)?.kind;
    const ok = (k === "text" && typeof v.value === "string") || (k === "real" && typeof v.value === "number") || (k === "boolean" && typeof v.value === "boolean");
    if (ok) typed++;
    else bad++;
  }
  console.log(`${aut.split("/").pop()}: definitions ${p.definitions.size}, owners ${p.values.size}, values read ${typed}, mistyped ${bad}, enumerations not named ${p.counts.enumerations}`);
  check(bad === 0 && typed > 0, `Archicad 30: every value read has the type of its definition (${typed} values)`);
  check(p.values.size > 0, "Archicad 30: elements hold their own values");
}

if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
