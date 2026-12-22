// Checks failureReason (failures.ts): each real message a reader or opener gives for a file that
// won't open, with the reason the admin page counts it under. The messages are copied from the
// readers and openers (web/src/app, web/packages/*), with the numbers left as they are.
// Run from web/: npx tsx src/platform/failures.check.ts

import { failureReason, type Reason } from "./failures.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const CASES: readonly [string, Reason][] = [
  // a reader's trap, as the page shows it (readerFailure.ts) and as the trap itself gives it
  ["Rodeo's Revit reader stopped on this file. Send it with Help > Report a Bug…", "stopped"],
  ["RuntimeError: memory access out of bounds", "stopped"],
  ["unreachable", "stopped"],
  // memory
  ["RangeError: Array buffer allocation failed", "memory"],
  ["Out of memory", "memory"],
  ["Rodeo's Revit reader ran out of memory. Send it with Help > Report a Bug…", "memory"],
  // too big
  ["this solid has more than 2,000,000 faces, too many to cap", "toobig"],
  ["the file is too large to show", "toobig"],
  ["a symbol dictionary has too many symbols", "toobig"],
  ["an object of 99999 bytes is too large for a DWG object", "toobig"],
  ["the result would be 9000 × 9000 px: over the limit of 8000 px a side", "toobig"],
  // a model that opened with nothing of the building in it
  ["… opened with no walls, floors or other elements.", "empty"],
  // an old or a newer version
  ["saved by Vectorworks 2010, which Rodeo can't read yet", "oldversion"],
  ["not an Archicad 17 or later file", "oldversion"],
  ["it is an AutoCAD 2.5 drawing (AC1.2); Rodeo reads DWG files from AutoCAD 2.10 to 2018", "oldversion"],
  ["this DWF 5.5 file is an older text DWF; only DWF 6 and DWFx are read", "oldversion"],
  ["Alembic library version 3 is not one Rodeo reads.", "oldversion"],
  ["it was saved by a newer Rodeo (Rodeo file version 9; this Rodeo reads up to 8): update Rodeo to open it", "newversion"],
  ["this drawing is from Vectorworks 2030, which is newer than Rodeo can save back from (2026)", "newversion"],
  // a locked file
  ["this PDF is encrypted in a way Rodeo doesn't read", "locked"],
  ["password required", "locked"],
  // a download cut short
  ["sample not available (HTTP 404)", "network"],
  ["NetworkError when attempting to fetch resource.", "network"],
  // a damaged file
  ["bad chunk 2 at 0xad0: truncated", "damaged"],
  ["the file is 4096 bytes but its header says 8192: the file is short or truncated", "damaged"],
  ["the zlib stream has a bad code", "damaged"],
  ["the gzip file is damaged", "damaged"],
  ["not a MicroStation V7 DGN: no TCB (type 9) element was found", "damaged"],
  ["not an ASCII DXF file (line 3 should hold a group code)", "damaged"],
  ["the .gh file has a bad string length at byte 40", "damaged"],
  ["the header puts the points at byte 900, past the 800 bytes of the file: the file is short or truncated", "damaged"],
  ["its header is damaged", "damaged"],
  // a kind or version Rodeo doesn't read
  ["Rodeo can't open this kind of file yet.", "notsupported"],
  ["Excel 97–2004 workbooks (.xls) can't be read yet. Save as .xlsx or CSV.", "notsupported"],
  ["it is a glTF 1 file; only glTF 2 is read", "notsupported"],
  // none of the above
  ["this browser can't draw the picture", "other"],
  ["something went wrong", "other"],
];

for (const [message, reason] of CASES) {
  const got = failureReason(message);
  check(got === reason, `${JSON.stringify(message.slice(0, 70))} is ${reason}${got === reason ? "" : ` (got ${got})`}`);
}
check(CASES.length >= 20, `${CASES.length} real messages checked (at least 20)`);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log(`all ${CASES.length} messages classified`);
