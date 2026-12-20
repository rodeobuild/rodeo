// Checks that the line types (96) of Vectorworks 2018 and 2019 files read, so that objects naming one draw dashed and
// Object Info offers it by name (instead of a disabled "Line type #n"). Two parts:
//   1. synthetic records (no client data): a 2019 line type already in the 2018+ shape (274-byte body, dashes in it)
//      is kept as it is; an 18-byte 2018 one takes its dashes from the dash table (30) of its name.
//   2. with VWX_LINETYPE_SAMPLES set to a folder of .vwx files, every file Rodeo reads as 2018 or 2019 is opened: each
//      object's negative line style must name a line type the drawing has. Only counts are printed.
// Run from web/:
//   npx tsx packages/vwx/src/legacyLineTypes.check.ts
//   VWX_LINETYPE_SAMPLES=/path/to/folder npx tsx packages/vwx/src/legacyLineTypes.check.ts

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openVwx } from "./index.ts";
import { readContainer } from "./container.ts";
import { earlyBody, earlyDashes } from "./legacyEarly.ts";
import { lineTypeBodies, LINE_TYPE_NEW, type OlderRecord } from "./legacyLate.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
function patterned(size: number, seed: number): Uint8Array {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i++) b[i] = (i * 7 + seed) & 0xff;
  return b;
}

// 1. a 2019 line type: 274 bytes of 2018+ body, kept as they are
const shaped = patterned(LINE_TYPE_NEW, 3);
const kept = earlyBody(96, shaped);
check(kept instanceof Uint8Array && same(kept, shaped), "2019 line type (274-byte body, dashes inside) is kept as it is");
check(earlyBody(96, patterned(18, 5)) === null, "a 2018 line type (18 bytes) is left out here, its dashes come from the dash table");

// 2. a 2018 line type: 18 bytes plus its dash table entry, made into the 274-byte shape
const dashes = patterned(90, 9);
const table = new Uint8Array(2 + 268);
table[0] = 1;
{
  const name = "CENTER";
  const bytes = Buffer.from(name, "utf16le");
  const tail = new Uint8Array(4 + bytes.length);
  new DataView(tail.buffer).setUint32(0, bytes.length, true);
  tail.set(bytes, 4);
  table.set(dashes, 2);
  const full = new Uint8Array(2 + 268 + tail.length);
  full.set(table.subarray(0, 2 + 268), 0);
  full.set(tail, 2 + 268);
  const lt: OlderRecord = { type: 96, name: 7, body: patterned(18, 1) };
  const made = lineTypeBodies([lt, { type: 30, name: 0, body: full }], new Map([[7, name]]), earlyDashes).get(lt);
  check(made !== undefined && made.length === LINE_TYPE_NEW && same(made.subarray(16, 106), dashes), "2018 line type gets its dashes from the table entry of its name");
}

// 3. public files, when a folder is given
const folder = process.env.VWX_LINETYPE_SAMPLES?.replace(/^~/, process.env.HOME ?? "~");
if (!folder) {
  console.log("   (VWX_LINETYPE_SAMPLES not set: the public 2018 and 2019 files are not opened)");
} else if (!existsSync(folder)) {
  check(false, "VWX_LINETYPE_SAMPLES is a folder");
} else {
  const files = readdirSync(folder, { recursive: true }).map(String).filter((n) => n.toLowerCase().endsWith(".vwx")).sort();
  let read = 0;
  let objects = 0;
  let unresolved = 0;
  let withTypes = 0;
  for (const rel of files) {
    const data = new Uint8Array(readFileSync(join(folder, rel)));
    let converted: string | null = null;
    try {
      converted = readContainer(data).converted;
    } catch {
      continue;
    }
    if (converted !== "2019" && converted !== "2018") continue;
    read++;
    const s = openVwx(data, "sample.vwx");
    const types = new Set(s.doc.lineTypes().map((l) => l.style));
    if (types.size > 0) withTypes++;
    for (const layer of s.doc.layers()) {
      for (const o of s.doc.objects(layer.id)) {
        const style = o.attrs?.lineStyle;
        if (typeof style !== "number" || style >= 0) continue;
        objects++;
        if (!types.has(style)) unresolved++;
      }
    }
    console.log(`   file ${read}: ${converted}, ${s.doc.lineTypes().length} line types`);
  }
  console.log(`   ${read} files read as 2018 or 2019, ${withTypes} with line types, ${objects} objects on a line type, ${unresolved} naming none`);
  check(read > 0, "at least one 2018 or 2019 file is in the folder");
  check(unresolved === 0, "every object's line type is in its drawing");
}

if (failures > 0) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("all line type checks passed");
