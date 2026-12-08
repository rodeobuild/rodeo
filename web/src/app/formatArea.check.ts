// Checks formatArea reads a part-sized area in mm² or cm² rather than "< 0.001 m²". Run from web/:
//   npx tsx src/app/formatArea.check.ts

import { formatArea } from "@rodeo.build/vwx/units";

let failures = 0;
const is = (got: string, want: string, what: string): void => {
  if (got !== want) {
    failures++;
    console.log(`FAIL ${what}: ${got} (wanted ${want})`);
  } else console.log(`ok   ${what}: ${got}`);
};

is(formatArea(6, "millimeters"), "6.00 mm²", "a 3-4-5 mm triangle");
is(formatArea(5000, "millimeters"), "50.00 cm²", "a small plate");
is(formatArea(2.5e6, "millimeters"), "2.500 m²", "a room");
is(formatArea(0, "millimeters"), "0.000 m²", "nothing");
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all checks passed");
