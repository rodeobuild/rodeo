// Checks the renovation filter reader. Run from web/:
//   npx tsx packages/archicad/src/renovation.check.ts
// Synthetic objects laid out as the MEP Designer sample keeps them (a 16-byte class GUID, the 23-byte object
// header, the data from byte 39; a filter's name is a u32 count and UTF-16 characters) are read first. Then,
// with PLN_SAMPLES set to a folder of Archicad files (skipped when unset or missing), each file's filters
// and their names are printed, and which statuses the filter in use hides. What it hides is put on a hidden layer of its
// own, checked on made-up projects in TypeScript and in the module (operation 43).

import { existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import type { ArchicadLayer } from "./attributes.ts";
import { FILTER_CLASS, FILTER_USE_CLASS, RENOVATION_CLASSES, RENOVATION_USE_CLASSES, SET_CLASS, STATUS_CLASS, nameOf, readRenovation, readRenovationFilters, renovationStepsTs, setMembers } from "./renovation.ts";
import { type ArchicadObject, type ObjectsByClass, readObjects } from "./objects.ts";
import { objectsFor, wasm } from "./wasm.ts";
import { archicadDoorsStage, archicadSetup, archicadSkylightsStage } from "./building.ts";
import type { ArchicadRead } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** Bytes of a GUID as an object keeps it (hex in, 16 bytes out). */
function guidBytes(hex: string): number[] {
  return hex.match(/../g)!.map((x) => parseInt(x, 16));
}

/** An object's payload: its class GUID, a 23-byte header (sequence and stamp zeroed), the data from byte 39. */
function payload(cls: string, data: number[]): Uint8Array {
  const head = [...guidBytes(cls), 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  return Uint8Array.from([...head, ...data]);
}

/** A u32 count and UTF-16 characters (no NUL): how a name is kept. */
function utf16Name(text: string): number[] {
  const out = [text.length, 0, 0, 0];
  for (const ch of text) out.push(ch.charCodeAt(0) & 0xff, 0);
  return out;
}

const guidA = "8870c00e25eea141abab26f413965be4";
const guidB = "5b2f010b7650ce4ba1a7f0e2c5a0dea3";
const guidC = "914409526a908447b1c5fc704ef4842c";
const filterA: ArchicadObject = { guid: guidA, data: payload(FILTER_CLASS, [0x12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...utf16Name("02 Demolition Plan")]) };
const filterB: ArchicadObject = { guid: guidB, data: payload(FILTER_CLASS, [0x0f, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...utf16Name("01 Existing Plan")]) };
const filterC: ArchicadObject = { guid: guidC, data: payload(FILTER_CLASS, [0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...utf16Name("x")]) };
const set: ArchicadObject = { guid: "13ed39d61f3d88449e8aca46d074a14d", data: payload(SET_CLASS, [0, 0, 0, 0, ...guidBytes(guidB), 1, 2, ...guidBytes(guidA)]) };
const objects: ObjectsByClass = new Map([
  [FILTER_CLASS, [filterA, filterB, filterC]],
  [SET_CLASS, [set]],
]);

const filters = readRenovationFilters(objects);
check(filters.length === 2, "a one-letter name is not a filter name; two filters read");
check(filters[0]?.name === "02 Demolition Plan" && filters[0].guid === guidA, "first filter keeps its name and GUID");
check(filters[1]?.name === "01 Existing Plan", "second filter keeps its name");
check(nameOf(payload(FILTER_CLASS, [1, 2, 3])) === null, "data with no name gives null");
const members = setMembers(objects);
check(members.join(",") === [guidB, guidA].join(","), "the set's members are the filters it names, in the set's order");
check(RENOVATION_CLASSES.length === 2, "two renovation classes are listed for the census");

// ---- what the filter in use hides ----------------------------------------------------------------

/** A record: its class, the 19 bytes before its section's length, its section, and its links. */
function record(cls: string, data: number[], links: [tag: number, type: string, targets: string[]][] = []): Uint8Array {
  const u32s = (n: number): number[] => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const list = [1, 0, ...links.flatMap(([tag, type, targets]) => [tag, ...guidBytes(type), ...(tag < 0x10 ? u32s(targets.length) : []), ...targets.flatMap(guidBytes)]), 0];
  return Uint8Array.from([...guidBytes(cls), ...Array<number>(19).fill(0), ...u32s(data.length), ...data, ...u32s(list.length), ...list]);
}
const id = (n: number): string => n.toString(16).padStart(2, "0").repeat(16);
const STATUS = { existing: "c44660b10acfaf4cadfc5735dc11300b", new: "83fa8b04bab36b4fa6fbe61fea6b4fd8", demolished: "0216b41a8ab4134cada588efe20187e2", none: "7365d4657e20c148a6bd9150f5a3302a" };
const [filterId, settingsId, nodeId] = [id(0xf1), id(0xf2), id(0xf3)];
/** A project whose stories are shown with a filter of these three bytes (Existing, New, To be demolished), and the elements of each status. */
function project(shows: number[], members: Partial<Record<keyof typeof STATUS, string[]>>, storyItem = true): ObjectsByClass {
  const statuses = Object.entries(STATUS).map(([k, key], i) => ({ guid: id(0xe0 + i), data: record(STATUS_CLASS, [1, 0, 1, 2, 0x1e, 0, 0, 0, 1, 1, 6, 0, 0, 0, 0x82, 0, 3, 0, 0, 0, ...guidBytes(key), 1, 1], members[k as keyof typeof STATUS] ? [[0x01, "afa867f322cd41499dc271def6f2d0a9", members[k as keyof typeof STATUS]!]] : []) }));
  return new Map<string, ArchicadObject[]>([
    [FILTER_CLASS, [{ guid: filterId, data: record(FILTER_CLASS, [...Array<number>(23).fill(1), 1, 0, ...utf16Name("05 Planned Status"), shows.length, 0, 0, 0, ...shows, 3, 0, 0, 0, 2, 0, 0, 0]) }]],
    [STATUS_CLASS, statuses],
    [FILTER_USE_CLASS, [{ guid: id(0xf4), data: record(FILTER_USE_CLASS, [1, 0], [[0x12, "2affd886e577284ea86aecf47f325bdd", [filterId]], [0x12, "b10b3ace4812124b99f4e78c83913fef", [settingsId]]]) }]],
    ["918a8d050b97e54eb8082c7aaae75328", [{ guid: nodeId, data: record("918a8d050b97e54eb8082c7aaae75328", [1, 0], [[0x11, "23e52b0ea0d0b64a8ff40a6ba7f0a15b", [settingsId]]]) }]],
    // the first story's node is missing: the next one's settings are read
    ["e49c0035c5183347a0163315aaa3ea70", storyItem ? [id(0xf6), nodeId].map((node, i) => ({ guid: id(0xf7 + i), data: record("e49c0035c5183347a0163315aaa3ea70", [1, 0], [[0x11, "b49a2580d8ba1e468ade1da4d0109d58", [node]]]) })) : []],
  ]);
}
const layer = (index: number, name: string): ArchicadLayer => ({ guid: id(index), index, name, hidden: false, locked: false, wireframe: false, intersectionGroup: 1 });
const attributes = { layers: [layer(7, "Walls"), layer(3, "Slabs")] };
const [old, added, gone, grid] = [id(0xa1), id(0xa2), id(0xa3), id(0xa4)];
const read = { problems: {}, databases: new Map([[id(1), "floorPlan"]]), walls: [old, added, gone, grid].map((guid) => ({ guid, id: "W", layer: 7, story: 0 })), openings: [{ guid: gone, wall: gone }], sizes: [1, 2] };
const byStatus = { new: [added], demolished: [gone], none: [grid] };

await wasm.use(readFileSync(new URL("../archicad.wasm", import.meta.url)));
/** The added layers' names and each wall's layer, by both sides. */
function steps(what: string, objects: ObjectsByClass, layers: string, walls: string): void {
  const out = renovationStepsTs(objects, attributes, read);
  check(out.attributes.layers.slice(2).map((l) => `${l.index} ${l.name}${l.hidden ? " hidden" : ""}`).join(", ") === layers && out.read.walls.map((w) => w.layer).join() === walls, `${what}: ${layers || "no layer added"}, walls on ${out.read.walls.map((w) => w.layer).join()}`);
  const differs = differ(wasm.strict(43, [objectsFor(objects, new Set(objects.keys())), attributes, read]), out);
  check(!differs, `  the module gives the same${differs ? `: ${differs}` : ""}`);
}
steps("a filter that hides what is to be demolished", project([0, 0, 2], byStatus), "8 Renovation-To Be Demolished hidden", "7,7,8,7");
steps("one that hides what is new", project([0, 2, 0], byStatus), "8 Renovation-New hidden", "7,8,7,7");
steps("one that hides both", project([0, 2, 2], byStatus), "8 Renovation-New hidden, 9 Renovation-To Be Demolished hidden", "7,8,9,7");
steps("one that hides what is existing (no status stored)", project([2, 0, 1], byStatus), "8 Renovation-Existing hidden", "8,7,7,7");
steps("one that shows everything, some of it its own way", project([0, 1, 1], byStatus), "", "7,7,7,7");
steps("one that hides a status nothing has", project([0, 0, 2], { new: [added] }), "", "7,7,7,7");
steps("filter bytes for two statuses", project([0, 2], byStatus), "", "7,7,7,7");
steps("no project map", project([0, 0, 2], byStatus, false), "", "7,7,7,7");

// ---- openings it hides -----------------------------------------------------------------------------

/** One wall, 4 m long and 200 mm thick, or a roof, with one opening in it, on a shown (7) or a hidden (8) layer each. */
function opened(hostLayer: number, layerOfIt: number) {
  const opening = { guid: id(0xb2), id: "D-1", floor: "", wall: id(0xb1), roof: id(0xb1), layer: layerOfIt, libPart: null, params: [], width: 0.9, height: 2.1, sill: 0, level: 0, azimuth: 0, pitch: 0.5, position: { x: 2, y: 0 }, at: 2 };
  const wall = { guid: id(0xb1), floor: "", layer: hostLayer, thickness: 0.2, begin: { x: 0, y: 0 }, end: { x: 4, y: 0 } };
  const list = { layers: [{ ...layer(7, "Walls") }, { ...layer(8, "Renovation-To Be Demolished"), hidden: true, renovation: true }], stories: [], modules: [], surfaces: [], materials: [], buildingMaterials: [], composites: [], profiles: [], fills: [], lineTypes: [], penSets: [], pens: { modelPens: [] }, layerCombinations: [], problems: {} };
  const r = { attributes: list, construction: { walls: [wall], roofs: [], openings: [] }, structure: {}, libparts: { doors: [opening], windows: [], skylights: [opening] }, library: null } as unknown as ArchicadRead;
  const setup = archicadSetup(r, () => 0);
  const host = { category: setup.categoryOf(hostLayer), storey: 0, centre: 0, thickness: 200, wall: 0, along: (d: number) => ({ p: { x: d, y: 0 }, dir: { x: 1, y: 0 } }) };
  const doors = archicadDoorsStage(r, setup, [], () => {}, new Map([[wall.guid, host]]) as never, new Set() as never).openings;
  const sky = archicadSkylightsStage(r, setup, []);
  return { doors, sky, setup };
}
const [shown, hiddenDoor, both] = [opened(7, 7), opened(7, 8), opened(8, 7)];
check(shown.doors.length === 1 && shown.sky.length === 1, "a door and a skylight the filter shows are made");
check(hiddenDoor.doors.length === 0 && hiddenDoor.sky.length === 0 && hiddenDoor.setup.skipped["doors the renovation filter hides"] === 1 && hiddenDoor.setup.skipped["skylights the renovation filter hides"] === 1, "hidden ones in what it shows leave no hole, and are counted");
check(both.doors.length === 1 && both.doors[0]!.category === both.setup.categoryOf(8), "a door in a wall it hides goes with the wall");

// ---- the sample projects -------------------------------------------------------------------------

const dir = process.env.PLN_SAMPLES;
if (dir && existsSync(dir)) {
  for (const name of readdirSync(dir).filter((f) => /\.pla$|\.pln$/i.test(f)).sort()) {
    const path = join(dir, name);
    const fd = openSync(path, "r");
    const size = statSync(path).size;
    const read = async (o: number, l: number): Promise<Uint8Array> => {
      const b = Buffer.alloc(l);
      const n = readSync(fd, b, 0, l, o);
      return new Uint8Array(b.buffer, b.byteOffset, n);
    };
    const objects = await readObjects(read, size, new Set([...RENOVATION_CLASSES, ...RENOVATION_USE_CLASSES]));
    const found = readRenovationFilters(objects);
    const hides = readRenovation(objects);
    console.log(`  ${name}: ${found.length} renovation filters: ${found.map((f) => f.name).join(" | ")}; the one in use hides ${hides ? hides.hides.join() : "nothing the project has"}`);
  }
} else console.log("(PLN_SAMPLES not set: the sample projects are skipped)");

if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all passed");
