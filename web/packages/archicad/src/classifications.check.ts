// Checks ./classifications.ts: synthetic classification objects built here in the measured layout (a class
// GUID, the 23-byte header whose byte 35 holds the first section's length, the first section with its
// length-prefixed UTF-16 strings, the links section), read back as a system, its item tree, and the item
// each element and building material is classified as. Then, with PLN_SAMPLES set to a folder of .pln/.pla
// files, every file in it, one row each: the systems, the items, the elements classified and by item name,
// the walls against the "Wall" item, and the items that reach no system.
//   npx tsx packages/archicad/src/classifications.check.ts
//   PLN_SAMPLES=~/samples npx tsx packages/archicad/src/classifications.check.ts

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CLASSIFICATION_CLASSES, CLASSIFICATION_LINKS, readClassifications, type ClassificationItem } from "./classifications.ts";
import { archicadBuilding } from "./building.ts";
import { objectsInFile, type ArchicadObject } from "./objects.ts";
import { decodeArchicad } from "./read.ts";
import { internals as construction } from "./construction.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- building records -----------------------------------------------------------------------------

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
  const header = [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 23);
  header.splice(19, 4, ...le32(first.length));
  const body: number[] = [1, 0];
  for (const l of links) {
    body.push(l.tag, ...hexBytes(l.type));
    if (l.tag === 1 || l.tag === 2) body.push(...le32(l.targets.length));
    for (const t of l.targets) body.push(...hexBytes(t));
  }
  body.push(0);
  const bytes = [...hexBytes(cls), ...header, ...first, ...le32(body.length), ...body];
  return { guid, data: new Uint8Array(bytes) };
}

// fixed GUIDs for the synthetic objects (hex as stored)
const SYSTEM = "11111111111111111111111111111111";
const ROOT = "22222222222222222222222222222222";
const WALL_ITEM = "33333333333333333333333333333333";
const SLAB_ITEM = "44444444444444444444444444444444";
const EXT_ITEM = "55555555555555555555555555555555";
const ORPHAN_ITEM = "66666666666666666666666666666666";
const E_WALL = "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1";
const E_EXT = "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2";
const E_UNKNOWN = "a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3";
const E_NOT_CLASSIFIED = "a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4";
const M_SLAB = "b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1";
const NAMELESS = "77777777777777777777777777777777";
const ELEMENT_CLASS = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const MATERIAL_CLASS = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const PARENT = CLASSIFICATION_LINKS.parent;

const items = CLASSIFICATION_CLASSES.item;
const built = new Map<string, ArchicadObject[]>([
  [
    CLASSIFICATION_CLASSES.system,
    [
      record(CLASSIFICATION_CLASSES.system, SYSTEM, [...utf16("ARCHICAD Classification"), ...utf16("v 2.0"), 1, 0, 0, 0, 0, 0, ...utf16("www.graphisoft.com")], [{ tag: 0x11, type: CLASSIFICATION_LINKS.root, targets: [ROOT] }]),
    ],
  ],
  [
    items,
    [
      record(items, ROOT, utf16("#TECHNICAL#"), [{ tag: 0x01, type: PARENT, targets: [WALL_ITEM, SLAB_ITEM] }]),
      record(items, WALL_ITEM, utf16("Wall"), [{ tag: 0x12, type: PARENT, targets: [ROOT] }, { tag: 0x01, type: PARENT, targets: [EXT_ITEM] }]),
      record(items, SLAB_ITEM, utf16("Slab"), [{ tag: 0x12, type: PARENT, targets: [ROOT] }]),
      record(items, EXT_ITEM, utf16("Exterior Wall"), [{ tag: 0x12, type: PARENT, targets: [WALL_ITEM] }]),
      // an item whose parent is not in the file: its parent is read as none, so it is a root of its own
      record(items, ORPHAN_ITEM, utf16("Lost"), [{ tag: 0x12, type: PARENT, targets: [NAMELESS] }]),
      // an item with no string at all in its first section: skipped and counted
      record(items, NAMELESS, [0x82, 0, 3, 0, 0, 0, 0, 0], []),
    ],
  ],
  [
    ELEMENT_CLASS,
    [
      record(ELEMENT_CLASS, E_WALL, [], [{ tag: 0x11, type: CLASSIFICATION_LINKS.element, targets: [WALL_ITEM] }]),
      record(ELEMENT_CLASS, E_EXT, [], [{ tag: 0x11, type: CLASSIFICATION_LINKS.element, targets: [EXT_ITEM] }]),
      // a link to an object that is no item of the file: counted as unresolved
      record(ELEMENT_CLASS, E_UNKNOWN, [], [{ tag: 0x11, type: CLASSIFICATION_LINKS.element, targets: ["c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"] }]),
      // a 12 link of the element type is not its classification
      record(ELEMENT_CLASS, E_NOT_CLASSIFIED, [], [{ tag: 0x12, type: CLASSIFICATION_LINKS.element, targets: [WALL_ITEM] }]),
    ],
  ],
  [MATERIAL_CLASS, [record(MATERIAL_CLASS, M_SLAB, [], [{ tag: 0x11, type: CLASSIFICATION_LINKS.buildingMaterial, targets: [SLAB_ITEM] }])]],
]);
// a truncated links section (the object ends inside an entry) must not throw
const cut = record(ELEMENT_CLASS, "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1", [], [{ tag: 0x11, type: CLASSIFICATION_LINKS.element, targets: [WALL_ITEM] }]);
built.set(ELEMENT_CLASS, [...(built.get(ELEMENT_CLASS) ?? []), { guid: cut.guid, data: cut.data.subarray(0, cut.data.length - 9) }]);

const read = readClassifications(built);

check(read.systems.length === 1, `one system read (${read.systems.length})`);
const sys = read.systems[0];
check(sys !== undefined && sys.name === "ARCHICAD Classification" && sys.version === "v 2.0" && sys.url === "www.graphisoft.com", `the system's name, version and address: ${sys?.name} / ${sys?.version} / ${sys?.url}`);
check(sys?.root === ROOT, "the system's root is the item its link names");

const item = (g: string): ClassificationItem | undefined => read.items.get(g);
check(item(WALL_ITEM)?.name === "Wall" && item(EXT_ITEM)?.name === "Exterior Wall", "item names read from the first section");
check(item(WALL_ITEM)?.parent === ROOT && item(EXT_ITEM)?.parent === WALL_ITEM && item(ROOT)?.parent === null, "parents follow the 12 link; the root has none");
check(item(ROOT)?.children.join() === [WALL_ITEM, SLAB_ITEM].join() && item(WALL_ITEM)?.children.join() === EXT_ITEM, "children follow the 1 list");
check(item(EXT_ITEM)?.system === SYSTEM && item(SLAB_ITEM)?.system === SYSTEM, "every item under the root names the system");
check(item(ORPHAN_ITEM)?.parent === null && item(ORPHAN_ITEM)?.system === null, "a parent that is no item of the file is read as none, and the item names no system");
check(read.elements.get(E_WALL) === WALL_ITEM && read.elements.get(E_EXT) === EXT_ITEM, "each element names the item its 11 link gives");
check(!read.elements.has(E_NOT_CLASSIFIED), "a 12 link of the element type is not a classification");
check(!read.elements.has(E_UNKNOWN), "a link to an object that is no item is not taken");
check(read.materials.get(M_SLAB) === SLAB_ITEM, "a building material names its item");
check(read.skipped.items === 1, `an item with no name is skipped and counted (${read.skipped.items})`);
check(read.skipped.unresolved === 1, `a link to no item is counted (${read.skipped.unresolved})`);
check(!read.elements.has("d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"), "a truncated links section keeps only the entries it holds whole, and does not throw");

// ---- real files -------------------------------------------------------------------------------------

const folder = process.env.PLN_SAMPLES?.replace(/^~/, process.env.HOME ?? "~");
if (folder) {
  const files = readdirSync(folder)
    .filter((f) => /\.(pln|pla|tpl)$/i.test(f))
    .sort();
  for (const [i, file] of files.entries()) {
    const objects = objectsInFile(new Uint8Array(readFileSync(join(folder, file))));
    const r = readClassifications(objects);
    const byItem = new Map<string, number>();
    for (const item of r.elements.values()) {
      const name = r.items.get(item)?.name ?? "?";
      byItem.set(name, (byItem.get(name) ?? 0) + 1);
    }
    const top = [...byItem].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, c]) => `${n} ${c}`).join(", ");
    const sysText = r.systems.map((s) => `${s.name} ${s.version}`).join("; ") || "none";
    console.log(`file ${i + 1} (${file}): systems ${sysText}; items ${r.items.size}; elements classified ${r.elements.size}; materials ${r.materials.size}; by item: ${top}; skipped items ${r.skipped.items}, unresolved links ${r.skipped.unresolved}`);
    const noSystem = [...r.items.values()].filter((it) => it.system === null).length;
    check(noSystem === 0 || r.systems.length === 0, `file ${i + 1}: every item reaches a system's root ${r.items.size - noSystem}/${r.items.size}`);
    const walls = objects.get(construction.CLASS.wall) ?? [];
    const named = walls.map((w) => r.items.get(r.elements.get(w.guid) ?? "")?.name ?? "(none)");
    const wallItems = new Map<string, number>();
    for (const n of named) wallItems.set(n, (wallItems.get(n) ?? 0) + 1);
    console.log(`file ${i + 1}: walls ${walls.length}, by item ${[...wallItems].map(([n, c]) => `${n} ${c}`).join(", ")}`);
    // the import: every wall of the building model (a wall, or a body when it isn't straight) carries its item in its
    // "Archicad Classification" set, the same items the reader gives the file's walls
    const model = archicadBuilding(decodeArchicad(objects), file, () => 0);
    const modelItems = [...model.walls, ...model.slabs, ...model.objects]
      .filter((e) => e.properties["Archicad Wall"])
      .map((e) => String(e.properties["Archicad Classification"]?.find((p) => p.name === "Item")?.value ?? "(none)"));
    const tally = (xs: readonly string[]): string => [...xs].sort().join("|");
    check(tally(modelItems) === tally(named), `file ${i + 1}: the import's ${modelItems.length} walls carry their items (${[...new Set(modelItems)].join(", ")})`);
  }
}

if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
