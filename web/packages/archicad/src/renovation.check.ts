// Checks the renovation filter reader. Run from web/:
//   npx tsx packages/archicad/src/renovation.check.ts
// Synthetic objects laid out as the MEP Designer sample keeps them (a 16-byte class GUID, the 23-byte object
// header, the data from byte 39; a filter's name is a u32 count and UTF-16 characters) are read first. Then,
// with PLN_SAMPLES set to a folder of Archicad files (skipped when unset or missing), each file's filters
// and their names are printed.

import { existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { FILTER_CLASS, RENOVATION_CLASSES, SET_CLASS, nameOf, readRenovationFilters, setMembers } from "./renovation.ts";
import { type ArchicadObject, type ObjectsByClass, readObjects } from "./objects.ts";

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
    const found = readRenovationFilters(await readObjects(read, size, new Set(RENOVATION_CLASSES)));
    console.log(`  ${name}: ${found.length} renovation filters: ${found.map((f) => f.name).join(" | ")}`);
  }
} else console.log("(PLN_SAMPLES not set: the sample projects are skipped)");

if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all passed");
