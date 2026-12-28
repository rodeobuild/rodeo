// Checks that a DWG's current layer is read from its header's CLAYER handle, looked up in the layer table: the file
// cadcraft's sample-bracket.dwg (public, from the storytold CADCraft corpus) was saved on layer "Outline", which is
// shown, and its entities sit on it. A DWG saved on layer 0 reads "0". The file is read from the scratch corpus when it
// is there (not in the repository); without it the check says so and passes. Run from web/:
//   npx tsx packages/dwg/src/dwgCurrentLayer.check.ts </dev/null

import { existsSync, readFileSync } from "node:fs";
import { parseDwgTs } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const SAMPLE = "/private/tmp/claude-501/s/496438387231/scratchpad/corpus/storytold_cadcraft-corpus/cadcraft/sample-bracket.dwg";
if (!existsSync(SAMPLE)) {
  console.log("skip  sample-bracket.dwg is not in the scratch corpus");
} else {
  const d = parseDwgTs(new Uint8Array(readFileSync(SAMPLE)));
  check(d.currentLayer === "Outline", `the layer the file was saved on is read by name (${String(d.currentLayer)})`);
  check(d.entities.some((e) => e.layer === "Outline"), "and it holds entities on that layer");
  check(!d.hiddenLayers.has("Outline"), "which is not hidden");
}

console.log(failures ? `${failures} failure(s)` : "all DWG currentLayer checks pass");
process.exit(failures ? 1 : 0);
