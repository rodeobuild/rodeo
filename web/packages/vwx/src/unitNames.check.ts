// The length unit of a drawing saved by Vectorworks in another language is told by its size. Run from web/:
//   npx tsx packages/vwx/src/unitNames.check.ts

import { blankHeader } from "./blank.ts";
import { unitsName, unitsPatch } from "./settings.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

for (const [own, theirs] of [["Millimeters", "Millimeter"], ["Centimeters", "Centimeter"], ["Meters", "Meter"], ["Inches", "Duim"], ["Feet & Inches", "Voet en duim"]]) {
  const h = blankHeader("mm").slice();
  const patch = unitsPatch(h, own);
  h.set(patch.bytes, patch.at);
  // the name's slot: UTF-16LE at 0x1c6
  h.fill(0, 0x1c6, 0x1c6 + 42);
  for (let i = 0; i < theirs.length; i++) h[0x1c6 + 2 * i] = theirs.charCodeAt(i);
  check(unitsName(h) === own, `"${theirs}" with ${own}'s sizes is ${own} (${unitsName(h)})`);
}

console.log(failures ? `${failures} failed` : "all ok");
process.exitCode = failures ? 1 : 0;
