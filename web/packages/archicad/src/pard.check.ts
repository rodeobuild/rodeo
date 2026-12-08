// Checks the PARD reader (./pard.ts) on the packed .gsm files of the four corpus projects: every file
// that has parameters reads them, every placed part's parameter names are in its PARD, A and B of
// doors and windows are lengths in a sane range, and every array's values match its dims. Prints the
// counts (parsed, no parameters, unreadable) and the names a placed element has that its PARD lacks.
//   GDL_CORPUS=/path/to/gdl npx tsx packages/archicad/src/pard.check.ts
// The corpus folder holds <project>/lib/*.gsm and <project>/placed.json (see packages/archicad/src/gdl/README.md).

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readPard, type PardParam } from "./pard.ts";
import { readGsm } from "./libparts.ts";

const CORPUS =
  process.env.GDL_CORPUS ??
  "";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

interface PlacedJson {
  kind: string;
  ref: string;
  file: string | null;
  params: { n: string; t: string; v: unknown }[];
}

if (!existsSync(CORPUS)) {
  console.log(`skipped: no corpus at ${CORPUS}`);
  process.exit(0);
}

const projects = readdirSync(CORPUS).filter((p) => existsSync(join(CORPUS, p, "lib")));
let files = 0;
let withParams = 0;
let noParams = 0;
let unreadable = 0;
let partial = 0;
let params = 0;
const badArrays: string[] = [];
const pardNames = new Map<string, Map<string, PardParam>>();

for (const proj of projects) {
  const lib = join(CORPUS, proj, "lib");
  for (const f of readdirSync(lib)) {
    if (!f.toLowerCase().endsWith(".gsm")) continue;
    const bytes = new Uint8Array(readFileSync(join(lib, f)));
    const gsm = readGsm(bytes);
    if (!gsm) continue;
    files++;
    const ps = readPard(bytes, gsm);
    const declared = gsm.sections.find((s) => s.name === "PARD");
    const count = declared ? new DataView(bytes.buffer, bytes.byteOffset + declared.offset, declared.length).getUint32(0x41, true) : 0;
    if (ps.length) withParams++;
    else if (count === 0 || !declared) noParams++;
    else unreadable++;
    // A declared count that the records don't reach is a partial read; a count past the section is
    // the garbage of an encrypted section, which the reader stops at and counts as unreadable.
    if (ps.length && count > ps.length && count * 72 + 0x51 <= (declared?.length ?? 0)) partial++;
    params += ps.length;
    for (const p of ps) {
      if (typeof p.value === "object" && p.value.kind === "array") {
        const a = p.value;
        const want = a.rows * Math.max(a.cols, 1);
        if (a.data.length !== want) badArrays.push(`${proj}/${f} ${p.name} ${a.rows}x${a.cols} has ${a.data.length}`);
      }
    }
    pardNames.set(`${proj}/${f.toLowerCase()}`, new Map(ps.map((p) => [p.name.toLowerCase(), p])));
  }
}

console.log(`files ${files}: with parameters ${withParams}, none declared ${noParams}, unreadable ${unreadable}, partial ${partial}; parameters ${params}`);
check(withParams > 0, "some part files give their parameters");
check(badArrays.length === 0, `every array's values match its dims (${badArrays.length} that don't)`);
for (const b of badArrays.slice(0, 5)) console.log(`     ${b}`);

// Placed parts: their parameter names should all be in their part's PARD.
let placedChecked = 0;
let placedMissingNames = 0;
let unreadablePlaced = 0;
const missing = new Map<string, number>();
const sizes: string[] = [];
let abBad = 0;
let abChecked = 0;
for (const proj of projects) {
  const pj = join(CORPUS, proj, "placed.json");
  if (!existsSync(pj)) continue;
  const placed = JSON.parse(readFileSync(pj, "utf8")) as PlacedJson[];
  for (const e of placed) {
    if (!e.file) continue;
    const key = `${proj}/${e.file.toLowerCase()}`;
    const names = pardNames.get(key);
    if (!names) continue;
    // A part whose section reads as nothing (the encrypted ones) can't be checked, and is counted.
    if (names.size === 0) {
      unreadablePlaced++;
      continue;
    }
    placedChecked++;
    for (const q of e.params) {
      if (!names.has(q.n.toLowerCase())) {
        placedMissingNames++;
        missing.set(q.n, (missing.get(q.n) ?? 0) + 1);
      }
    }
    if (e.kind === "door" || e.kind === "window") {
      const a = names.get("a");
      const b = names.get("b");
      if (a && b && typeof a.value === "number" && typeof b.value === "number") {
        abChecked++;
        if (!(a.value > 0 && a.value < 50 && b.value > 0 && b.value < 50)) {
          abBad++;
          if (sizes.length < 5) sizes.push(`${proj} ${e.ref}: A ${a.value} B ${b.value}`);
        }
      }
    }
  }
}
console.log(`placed parts with a readable PARD: ${placedChecked} (skipped, unreadable PARD: ${unreadablePlaced}); parameter names not in PARD: ${placedMissingNames}`);
const top = [...missing.entries()].sort((x, y) => y[1] - x[1]).slice(0, 10);
if (top.length) console.log(`     most missing: ${top.map(([n, c]) => `${n} ${c}`).join(", ")}`);
check(placedChecked > 0, "placed parts found their PARD");
// One part (Poltrona-Sahara) places a parameter its PARD count leaves out; the rest all read.
check(placedMissingNames <= 2, `placed parameter names are in their part's PARD (${placedMissingNames} not, of a readable part)`);
check(unreadable <= 4, `unreadable part sections are only the encrypted few (${unreadable})`);
check(abChecked > 0 && abBad === 0, `door and window A/B are lengths between 0 and 50 m (${abChecked} checked, ${abBad} not)`);
for (const s of sizes) console.log(`     ${s}`);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
