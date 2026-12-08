// Checks the Chief Architect .plan refusal under Node. Run from web/:
//   npx tsx src/import/planSniff.check.ts
// The bytes are built here from the layout seen in the public sample plans (packages/plan/src/read.ts): 0x01 0xCA, the
// save version at byte 2, a PNG preview at byte 10 (X7 and X14) or byte 40 (X17). A text .plan, a .pln and a
// Chief-looking file with no preview keep the converter's own refusal or none. PLAN_SAMPLES=<folder> also
// walks a folder of real .plan files and prints one row per file (its save version, and what Rodeo says).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readAny } from "../convert/read.ts";
import { chiefPlanRefusal, chiefPlanSave } from "@rodeo.build/plan";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A Chief Architect plan's first 80 bytes: the magic, the save version and a PNG preview signature at `pngAt`. */
function chiefBytes(save: number, pngAt: number, size = 80): Uint8Array {
  const b = new Uint8Array(size);
  b[0] = 0x01;
  b[1] = 0xca;
  b[2] = save & 0xff;
  b[3] = save >> 8;
  PNG.forEach((v, i) => (b[pngAt + i] = v));
  return b;
}

const text = new TextEncoder().encode("# plan notes\nlink: https://example.com/plan\n");

/** Whether `f` throws an Error whose message has `text`. */
async function rejectsWith(f: () => Promise<unknown>, want: string): Promise<boolean> {
  try {
    await f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(want);
  }
}

const tail = " Rodeo can't read its model yet; export DWG or DXF from Chief Architect and open that.";

// the three layouts of the public samples: X7 (save 2347) and X14 (3418) with the preview at byte 10, X17 (3967) at byte 40
check(chiefPlanRefusal("Chic Cottage.plan", chiefBytes(2347, 10)) === `a Chief Architect X7 plan:${tail}`, "an X7 plan (save 2347, preview at byte 10) is refused as X7");
check(chiefPlanRefusal("Gardener House.plan", chiefBytes(3418, 10)) === `a Chief Architect X14 plan:${tail}`, "an X14 plan (save 3418, preview at byte 10) is refused as X14");
check(chiefPlanRefusal("Backcountry.plan", chiefBytes(3967, 40)) === `a Chief Architect X17 plan:${tail}`, "an X17 plan (save 3967, preview at byte 40) is refused as X17");
check(chiefPlanRefusal("Future.plan", chiefBytes(1234, 10)) === `a Chief Architect plan (save version 1234):${tail}`, "a save version not listed names the save version, not a guessed product");
check(chiefPlanRefusal("PLAN.PLAN", chiefBytes(2347, 10))?.startsWith("a Chief Architect X7 plan") === true, "the .plan name is matched without regard to case");

// what is not a Chief Architect plan keeps the converter's own refusal (null here)
check(chiefPlanRefusal("notes.plan", text) === null, "a text .plan (a Unix plan file) is not taken");
check(chiefPlanRefusal("Chic Cottage.pln", chiefBytes(2347, 10)) === null, "the same bytes under another name (.pln) are not taken");
check(chiefPlanRefusal("cut.plan", new Uint8Array([0x01, 0xca, 0x2b, 0x09, 0, 0])) === null, "the 0x01 0xCA start with no preview signature is not taken");
check(chiefPlanSave(chiefBytes(2347, 10))?.save === 2347, "the save version is read from bytes 2 and 3, little-endian");

// readAny is the converter's own entry point: it refuses a Chief plan by its version, and a text .plan as before
check(await rejectsWith(() => readAny(chiefBytes(2347, 10), "Chic Cottage.plan"), "a Chief Architect X7 plan: Rodeo can't read its model yet"), "readAny refuses an X7 plan naming X7");
check(await rejectsWith(() => readAny(text, "notes.plan"), "Rodeo doesn't read .plan files"), "readAny keeps the refusal for a text .plan");
check(await rejectsWith(() => readAny(chiefBytes(2347, 10), "junk.bin"), "Rodeo doesn't read .bin files"), "readAny keeps its own refusal for a name that is not .plan");

// optional: a folder of real plans, one row per file
const folder = process.env.PLAN_SAMPLES;
if (folder) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.plan$/i.test(n) ? [p] : [];
    });
  for (const path of walk(folder)) {
    const head = new Uint8Array(readFileSync(path).subarray(0, 80));
    const name = path.split("/").pop() ?? path;
    const chief = chiefPlanSave(head);
    const refusal = chiefPlanRefusal(name, head);
    console.log(`row  ${name}  save ${chief?.save ?? "-"}  ${refusal ? refusal.split(":")[0] : "not a Chief Architect plan layout"}`);
  }
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all plan refusal checks passed");
