// Checks the file name a save to a drive gets (names.ts drawingName): a name with no extension, or one ending in a dot,
// takes the chosen format's extension; a name with an extension Rodeo writes keeps it; the refusal for a read-only
// format names a real extension. Run: node --import tsx src/features/drives/names.check.ts
import { drawingName } from "./names.ts";
import { SAVE_FORMATS } from "../../app/saveFormats.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const fallback = SAVE_FORMATS.find((f) => f.id === "rodeo")!;
const dxf = SAVE_FORMATS.find((f) => f.id === "dxf")!;

for (const [typed, want] of [
  ["plan", "plan.rodeo"],
  ["plan.", "plan.rodeo"],
  ["plan..", "plan.rodeo"],
  ["my.house", "my.house.rodeo"],
  ["my.house.", "my.house.rodeo"],
  ["Plan 1.0", "Plan 1.0.rodeo"],
] as const) {
  const r = drawingName(typed, fallback);
  check("name" in r && r.name === want, `"${typed}" saves as ${want}${"error" in r ? ` (got error: ${r.error})` : ""}`);
}
const withDxf = drawingName("plan.", dxf);
check("name" in withDxf && withDxf.name === "plan.dxf" && withDxf.format.id === "dxf", "a name with a trailing dot takes the chosen format's extension, not Rodeo's");
const kept = drawingName("house.dxf.", fallback);
check("name" in kept && kept.name === "house.dxf", "a name that ends in a format Rodeo writes keeps that format");
const read = drawingName("house.dwg.", fallback);
check("error" in read && read.error === "Rodeo doesn't save .dwg files.", `a format Rodeo only reads is refused by its real extension (${JSON.stringify(read)})`);
for (const typed of ["plan", "plan.", "x"]) {
  const r = drawingName(typed, fallback);
  check(!("error" in r) || !/ \. |\.\s+files/.test(r.error), `"${typed}" never gets a refusal with an empty extension`);
}

console.log(failures ? `${failures} failures` : "all checks ok");
if (failures) process.exit(1);
