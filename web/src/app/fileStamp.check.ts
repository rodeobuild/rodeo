// Checks what Save compares before it writes over a file: the file's size and time as the drawing last saw
// them (fileStamp.ts). Under Node: npx tsx src/app/fileStamp.check.ts
import { changedSince, stampOf } from "./fileStamp.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (ok) console.log(`ok   ${what}`);
  else {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const seen = stampOf({ size: 1200, lastModified: 1_700_000_000_000 });
check(seen.size === 1200 && seen.modified === 1_700_000_000_000, "a stamp holds the file's size and time");
const same = { size: 1200, lastModified: 1_700_000_000_000 };
check(!changedSince(seen, same), "a file as it was seen is not changed");
check(!changedSince(null, same), "a drawing with no file seen is never asked about");
check(!changedSince(seen, null), "a file that cannot be read now is not asked about");
check(changedSince(seen, { size: 1300, lastModified: 1_700_000_000_000 }), "a file of another size is changed");
check(changedSince(seen, { size: 1200, lastModified: 1_700_000_500_000 }), "a file written later, same size, is changed");

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all fileStamp checks passed");
