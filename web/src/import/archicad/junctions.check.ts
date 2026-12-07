// Checks ./junctions.ts: synthetic junction records built here in the measured layout (a class GUID,
// the 23-byte header with its first-section length, the 9-byte first section, the links section with
// its entries and tail), read back with their elements, JunctionSet and tails; then, with PLN_SAMPLES set
// to a folder of .pln/.pla files, every junction of each file: decoded/total per kind, the element
// kinds each one links (against JUNCTION_PAIRS), and the JunctionSet each one names.
//   npx tsx src/import/archicad/junctions.check.ts
//   PLN_SAMPLES=~/samples npx tsx src/import/archicad/junctions.check.ts

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { JUNCTION_CLASSES, JUNCTION_PAIRS, readJunctions, type Junction, type JunctionKind } from "./junctions.ts";
import { objectsInFile, type ArchicadObject, type ObjectsByClass } from "./objects.ts";
import { internals as construction } from "./construction.ts";
import { internals as structure } from "./structure.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- building records -----------------------------------------------------------------------------

/** A payload in the measured layout: class GUID, 23-byte header (length of the first section at 35), the first section, then the links section. */
function record(cls: string, first: number[], links: { tag: number; type: string; targets: string[] }[], tail: number[]): ArchicadObject {
  const bytes: number[] = [];
  const hexBytes = (h: string): number[] => Array.from({ length: h.length / 2 }, (_, i) => parseInt(h.slice(2 * i, 2 * i + 2), 16));
  bytes.push(...hexBytes(cls));
  const header = new Array<number>(23).fill(0);
  header[0] = 2;
  header[19] = first.length;
  bytes.push(...header);
  bytes.push(...first);
  const body: number[] = [1, 0];
  for (const l of links) {
    body.push(l.tag, ...hexBytes(l.type));
    if (l.tag === 1 || l.tag === 2) body.push(l.targets.length, 0, 0, 0);
    for (const t of l.targets) body.push(...hexBytes(t));
  }
  body.push(0, ...tail);
  const len = body.length;
  bytes.push(len & 255, (len >> 8) & 255, (len >> 16) & 255, len >>> 24, ...body);
  return { guid: "", data: Uint8Array.from(bytes) };
}

const hexGuid = (n: number): string => n.toString(16).padStart(2, "0").repeat(16);
/** a link-type GUID for a test: its first eight hex digits and zeros after */
const guid32 = (prefix: string): string => prefix.padEnd(32, "0");
const JUNCTION_SET_LINK = "1e3613fefa07df408f0d9cea82798117";
const NWALL_GROUP_LINK = "ed57b59003581b41af47ef97d9d3e31e";
const NWALL_WALLS_LINK = "06027a0e53f8864c9f9e43266b0ab58a";
const FIRST = [1, 0, 2, 0, 3, 0, 0, 3, 0];

{
  const wall = hexGuid(0x11);
  const slab = hexGuid(0x22);
  const beamSeg = hexGuid(0x33);
  const colSeg = hexGuid(0x44);
  const jset = hexGuid(0x55);
  const group = hexGuid(0x66);
  const tail = [0xc0, 0xf0, 0x2e];
  const wallSlab = record(JUNCTION_CLASSES.wallSlab, FIRST, [
    { tag: 0x12, type: JUNCTION_SET_LINK, targets: [jset] },
    { tag: 0x12, type: guid32("41f0f688"), targets: [wall] },
    { tag: 0x12, type: guid32("f71618ae"), targets: [slab] },
  ], tail);
  const nWall = record(JUNCTION_CLASSES.nWall, FIRST, [
    { tag: 0x02, type: NWALL_WALLS_LINK, targets: [wall, hexGuid(0x12)] },
    { tag: 0x12, type: NWALL_GROUP_LINK, targets: [group] },
  ], []);
  const beamColumn = record(JUNCTION_CLASSES.beamColumn, FIRST, [
    { tag: 0x12, type: JUNCTION_SET_LINK, targets: [jset] },
    { tag: 0x12, type: guid32("37080bcd"), targets: [beamSeg] },
    { tag: 0x12, type: guid32("16a84663"), targets: [colSeg] },
  ], tail);
  // a record whose links section is cut short: its length runs past the record
  const broken = record(JUNCTION_CLASSES.beamSlab, FIRST, [{ tag: 0x12, type: JUNCTION_SET_LINK, targets: [jset] }], []);
  const bad = new Uint8Array(broken.data.subarray(0, broken.data.length - 4));
  const objects: ObjectsByClass = new Map<string, ArchicadObject[]>([
    [JUNCTION_CLASSES.wallSlab, [{ guid: "a1", data: wallSlab.data }]],
    [JUNCTION_CLASSES.nWall, [{ guid: "a2", data: nWall.data }]],
    [JUNCTION_CLASSES.beamColumn, [{ guid: "a3", data: beamColumn.data }]],
    [JUNCTION_CLASSES.beamSlab, [{ guid: "a4", data: bad }]],
    [construction.CLASS.wall, [{ guid: wall, data: new Uint8Array(4) }]],
    [construction.CLASS.slab, [{ guid: slab, data: new Uint8Array(4) }]],
    [structure.CLASS.beamSegment, [{ guid: beamSeg, data: new Uint8Array(4) }]],
    [structure.CLASS.columnSegment, [{ guid: colSeg, data: new Uint8Array(4) }]],
  ]);
  const r = readJunctions(objects);
  const by = (k: JunctionKind): Junction[] => r.junctions.filter((j) => j.kind === k);
  const ws = by("wallSlab");
  check(ws.length === 1 && ws[0].junctionSet === jset, "synthetic WallSlab: read, and its JunctionSet named");
  check(ws.length === 1 && ws[0].elements.map((e) => e.kind).join() === "wall,slab" && ws[0].elements[0].guid === wall, "synthetic WallSlab: its wall then its slab, by the classes of the objects it links");
  check(ws.length === 1 && ws[0].tail.length === tail.length && ws[0].tail.every((b, i) => b === tail[i]), "synthetic WallSlab: the tail after the links' 00 byte is kept as stored");
  check(ws.length === 1 && ws[0].firstSection.length === 9 && ws[0].firstSection[2] === 2, "synthetic WallSlab: the 9-byte first section is kept");
  const nw = by("nWall");
  check(nw.length === 1 && nw[0].elements.length === 2 && nw[0].elements[0].kind === "wall" && nw[0].elements[1].kind === null, "synthetic NWall: two walls from its tag 02 link (one not in the file: kind null)");
  check(r.groups.length === 1 && r.groups[0] === group, "synthetic NWall: its group is read, not taken as an element");
  const bc = by("beamColumn");
  check(bc.length === 1 && bc[0].elements.map((e) => e.kind).join() === "beamSegment,columnSegment", "synthetic BeamColumn: beam segment then column segment");
  check(r.failed.beamSlab === 1 && by("beamSlab").length === 0, "a junction whose links run past the section is counted as failed and left out");

  // a record whose link tag is unknown is refused, not guessed at
  const oddTag = record(JUNCTION_CLASSES.wallBeam, FIRST, [{ tag: 0x13, type: JUNCTION_SET_LINK, targets: [jset] }], []);
  const odd = readJunctions(new Map([[JUNCTION_CLASSES.wallBeam, [{ guid: "a5", data: oddTag.data }]]]));
  check(odd.junctions.length === 0 && odd.failed.wallBeam === 1, "a link with a tag that isn't known fails the record");
}

// ---- the sample files -----------------------------------------------------------------------------

const folder = process.env.PLN_SAMPLES?.replace(/^~/, process.env.HOME ?? "~");
if (folder) {
  const files = readdirSync(folder)
    .filter((f) => /\.(pln|pla)$/i.test(f))
    .sort();
  const wanted = new Set<string>([...Object.values(JUNCTION_CLASSES), ...Object.values(construction.CLASS), ...Object.values(structure.CLASS)]);
  const kinds = Object.keys(JUNCTION_PAIRS) as JunctionKind[];
  const totals = new Map<JunctionKind, [number, number]>(kinds.map((k) => [k, [0, 0]]));
  for (const [i, file] of files.entries()) {
    const objects = objectsInFile(new Uint8Array(readFileSync(join(folder, file))), wanted);
    const r = readJunctions(objects);
    const sets = new Set((objects.get(JUNCTION_CLASSES.junctionSet) ?? []).map((o) => o.guid));
    const counts = kinds.map((k) => {
      const all = objects.get(JUNCTION_CLASSES[k])?.length ?? 0;
      const read = r.junctions.filter((j) => j.kind === k);
      const t = totals.get(k)!;
      t[0] += read.length;
      t[1] += all;
      return `${k} ${read.length}/${all}`;
    });
    console.log(`file ${i + 1}: ${counts.join(", ")}; JunctionSet objects ${sets.size}; failed ${Object.values(r.failed).reduce((a, b) => a + b, 0)}`);
    check(Object.values(r.failed).every((n) => n === 0), `file ${i + 1}: every junction record's links read`);
    const all = r.junctions;
    const owned = all.filter((j) => j.kind !== "nWall");
    const named = owned.filter((j) => j.junctionSet !== null && sets.has(j.junctionSet)).length;
    check(named === owned.length, `file ${i + 1}: every junction names a JunctionSet of the file ${named}/${owned.length} (an NWall names its group instead; ${r.groups.length} groups)`);
    const paired = all.filter((j) => {
      if (j.kind === "nWall") return j.elements.length >= 2 && j.elements.every((e) => e.kind === "wall");
      const want = [...JUNCTION_PAIRS[j.kind]].sort().join();
      const got = j.elements.map((e) => e.kind ?? "?").sort().join();
      return want === got;
    }).length;
    check(paired === all.length, `file ${i + 1}: each junction links the element kinds its class names (an NWall two or more walls) ${paired}/${all.length}`);
    const resolved = all.reduce((t, j) => t + j.elements.filter((e) => e.kind !== null).length, 0);
    const elements = all.reduce((t, j) => t + j.elements.length, 0);
    check(resolved === elements, `file ${i + 1}: every element a junction links is in the file ${resolved}/${elements}`);
  }
  console.log(`\nall files: ${kinds.map((k) => `${k} ${totals.get(k)![0]}/${totals.get(k)![1]}`).join(", ")}`);
}

if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
