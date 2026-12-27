// The roof pitch a Landmark massing model is drawn with (massing.ts reads Landmark's RoofPitch; massingModel.ts's slopeOf
// gives the pitch the massing model really uses, the same as its own write). A typed 0 is the module's minimum, 1 degree,
// not the default 30, and a missing pitch is 30. Run from web/:
//   node_modules/.bin/tsx --expose-gc src/features/landmark/massingSlope.check.ts
import { slopeOf } from "@rodeo.build/building/massingShapes";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

check(slopeOf(0) === 1, "a typed 0 roof pitch is the module's minimum, 1 degree, not 30");
check(slopeOf("0") === 1, "a 0 typed as text is the same");
check(slopeOf(45) === 45 && slopeOf("45") === 45, "a pitch is read as typed");
check(slopeOf(120) === 80, "a pitch above 80 degrees is 80");
check(slopeOf(undefined) === 30 && slopeOf(null) === 30 && slopeOf("") === 30, "a missing pitch is 30");
check(slopeOf("abc") === 30, "a pitch that is not a number is the default");
check(slopeOf(undefined, 1) === 1, "the default can be given");

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
