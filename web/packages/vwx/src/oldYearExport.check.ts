// Node check of saving for every Vectorworks year Rodeo writes. Run from web/: npx tsx packages/vwx/src/oldYearExport.check.ts
// Needs no file: a blank drawing is saved for each year in VWX_EXPORT_YEARS and opens again with the same layers,
// classes and objects. With ROSETTA_DIR set (the public vwx-rosetta corpus), each of its 2027 sources is saved for
// each year and opened again, and a table says, per year, how many open with the same objects and which kinds of
// object went missing; OLD_YEARS=2016,2013 limits the years, ROSETTA_ONLY=planar limits the sources by name.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { VWX_EXPORT_YEARS } from "./info.ts";
import { openVwx } from "./index.ts";
import { exportForAnyYear } from "./oldYearExport.ts";

/** What a drawing holds, as the check compares it: layer and class counts and objects by kind. */
function summary(bytes: Uint8Array): { layers: number; classes: number; kinds: Map<string, number> } {
  const doc = openVwx(bytes).doc;
  const kinds = new Map<string, number>();
  for (const l of doc.layers()) for (const o of doc.objects(l.id)) kinds.set(o.kind, (kinds.get(o.kind) ?? 0) + 1);
  return { layers: doc.layers().length, classes: doc.classes().length, kinds };
}

/** The kinds `before` has more of than `after`, as "text:1 arc:2". */
function lost(before: Map<string, number>, after: Map<string, number>): string[] {
  const out: string[] = [];
  for (const [k, n] of before) if ((after.get(k) ?? 0) < n) out.push(`${k}:${n - (after.get(k) ?? 0)}`);
  return out;
}

const years = process.env.OLD_YEARS ? process.env.OLD_YEARS.split(",").map(Number) : [...VWX_EXPORT_YEARS].reverse();

// a blank drawing goes to every year and opens again
const blank = blankDrawing("mm");
const base = summary(blank);
for (const year of years) {
  const out = exportForAnyYear(blank, year);
  const back = summary(out.bytes);
  assert.equal(back.layers, base.layers, `blank for ${year}: layers`);
  assert.equal(back.classes, base.classes, `blank for ${year}: classes`);
  assert.deepEqual(lost(base.kinds, back.kinds), [], `blank for ${year}: objects`);
}
console.log(`ok   a blank drawing saved for ${years.join(", ")} opens again the same`);

const dir = process.env.ROSETTA_DIR;
if (!dir) {
  console.log("skip the rosetta sources (set ROSETTA_DIR to the vwx-rosetta folder)");
} else {
  const sources = join(dir, "sources");
  const only = process.env.ROSETTA_ONLY;
  const names = readdirSync(sources).filter((n) => n.endsWith(".vwx") && (!only || n.includes(only))).sort();
  const tally = new Map<number, { same: number; failed: number; lost: Map<string, number>; cases: Map<string, string[]> }>();
  for (const y of years) tally.set(y, { same: 0, failed: 0, lost: new Map(), cases: new Map() });
  for (const name of names) {
    const src = new Uint8Array(readFileSync(join(sources, name)));
    let before;
    try {
      before = summary(src);
    } catch {
      continue;
    }
    for (const year of years) {
      const t = tally.get(year)!;
      try {
        const back = summary(exportForAnyYear(src, year).bytes);
        const gone = lost(before.kinds, back.kinds);
        if (back.layers === before.layers && back.classes === before.classes && gone.length === 0) t.same++;
        for (const g of gone) {
          const [k, n] = g.split(":");
          t.lost.set(k, (t.lost.get(k) ?? 0) + Number(n));
          t.cases.set(k, [...(t.cases.get(k) ?? []), name.replace(/\.vwx$/, "")]);
        }
        if (back.layers !== before.layers || back.classes !== before.classes) t.cases.set("layers or classes", [...(t.cases.get("layers or classes") ?? []), name]);
      } catch (e) {
        t.failed++;
        t.cases.set("failed", [...(t.cases.get("failed") ?? []), `${name}: ${(e as Error).message.slice(0, 80)}`]);
      }
    }
  }
  console.log(`\nrosetta: ${names.length} sources saved for each year and opened again`);
  console.log("year   same  failed  objects lost by kind");
  for (const [year, t] of tally) {
    console.log(`${year}  ${String(t.same).padStart(5)}  ${String(t.failed).padStart(6)}  ${[...t.lost].map(([k, n]) => `${k}:${n}`).join(" ") || "-"}`);
  }
  if (process.env.VWX_SHOW) {
    for (const [year, t] of tally) for (const [k, list] of t.cases) console.log(`  ${year} ${k}: ${list.slice(0, 12).join(", ")}${list.length > 12 ? ` (+${list.length - 12})` : ""}`);
  }
}
console.log("ok  oldYearExport checks pass");
