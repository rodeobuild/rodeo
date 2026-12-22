// Checks that the system clipboard's text, made in slices (clipboardText.ts jsonInSlices), is the text JSON.stringify gives
// for the copy, for copies of none, one, a slice's worth, a slice and a bit, and many records, with and without a held
// part's text and a drawing name with quotes and backslashes. Run from web/:
//   npx tsx src/app/clipboardText.check.ts

import type { ClipboardData } from "@rodeo.build/vwx";
import { jsonInSlices, TEXT_SLICE } from "./clipboardText.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const record = (k: number): ClipboardData["records"][number] => ({
  data: `AAAA${k}==`,
  parent: k === 0 ? -1 : 0,
  className: k % 3 === 0 ? "" : `Class "${k}" \\ x`,
  lineType: k % 5 === 0 ? "dash \u00e9" : undefined,
  colors: undefined,
} as ClipboardData["records"][number]);

for (const n of [0, 1, TEXT_SLICE, TEXT_SLICE + 1, 3 * TEXT_SLICE + 7, 2000]) {
  const data: ClipboardData = {
    format: "rodeo-clipboard" as ClipboardData["format"],
    records: Array.from({ length: n }, (_, k) => record(k)),
    bbox: { x0: 0, y0: 0, x1: 10, y1: 5 },
    drawing: 'Plan "B" \\ final\n.vwx',
  } as ClipboardData;
  const sliced = await jsonInSlices(data);
  check(sliced === JSON.stringify(data), `${n} records: the text is JSON.stringify's, ${sliced.length} characters`);
}
const bare = { format: "rodeo-clipboard", records: [], bbox: null, drawing: "d" } as unknown as ClipboardData;
check((await jsonInSlices(bare)) === JSON.stringify(bare), "a copy with no records has the same empty list");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
