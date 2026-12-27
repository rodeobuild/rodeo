// Checks that a drawing whose model space is empty converts from its sheet, at the sheet's size: a made-up R2000 DXF in
// inches with nothing in its model, and one line 100 mm long on a layout plotted in millimetres. Run from web/:
//   npx tsx src/convert/sheetOnly.check.ts

import "./node.ts";
import { readAny } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const pairs = (...p: (string | number)[]): string => p.map((v) => `${v}\n`).join("");
const line = (paper: boolean, x1: number): string =>
  pairs(0, "LINE", 5, paper ? "31" : "30", 330, paper ? "1F" : "1E", 100, "AcDbEntity", ...(paper ? [67, 1] : []), 8, "0", 100, "AcDbLine", 10, 10, 20, 20, 11, x1, 21, 20);
const block = (name: string, handle: string): string =>
  pairs(0, "BLOCK", 5, `${handle}A`, 330, handle, 8, "0", 2, name, 70, 0, 10, 0, 20, 0, 3, name, 0, "ENDBLK", 5, `${handle}B`, 330, handle, 8, "0");
const file = (entities: string): string =>
  pairs(0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1015", 9, "$INSUNITS", 70, 1, 9, "$TILEMODE", 70, 0, 0, "ENDSEC") +
  pairs(0, "SECTION", 2, "TABLES", 0, "TABLE", 2, "BLOCK_RECORD", 70, 2, 0, "BLOCK_RECORD", 5, "1E", 2, "*Model_Space", 340, "2B", 0, "BLOCK_RECORD", 5, "1F", 2, "*Paper_Space", 340, "2A", 0, "ENDTAB", 0, "ENDSEC") +
  pairs(0, "SECTION", 2, "BLOCKS") + block("*Model_Space", "1E") + block("*Paper_Space", "1F") + pairs(0, "ENDSEC") +
  pairs(0, "SECTION", 2, "ENTITIES") + entities + pairs(0, "ENDSEC") +
  pairs(0, "SECTION", 2, "OBJECTS", 0, "LAYOUT", 5, "2A", 100, "AcDbPlotSettings", 1, "", 44, 297, 45, 210, 72, 1, 100, "AcDbLayout", 1, "Layout1", 70, 1, 71, 1, 330, "1F", 0, "ENDSEC", 0, "EOF");

const longest = async (text: string): Promise<{ length: number; count: number; notes: string }> => {
  const d = await readAny(new TextEncoder().encode(text), "sheet.dxf");
  const objects = d.session.doc.layers().flatMap((l) => [...d.session.doc.objects(l.id)]);
  const lines = objects.flatMap((o) => (o.shape?.kind === "line" ? [Math.hypot(o.shape.points[1].x - o.shape.points[0].x, o.shape.points[1].y - o.shape.points[0].y)] : []));
  return { length: Math.max(0, ...lines), count: lines.length, notes: d.notes.join(" ") };
};

const sheet = await longest(file(line(true, 110)));
check(sheet.count === 1 && Math.abs(sheet.length - 100) < 1e-6, `the sheet's 100 mm line is 100 mm (${sheet.count} line, ${sheet.length})`);
check(/paper space/.test(sheet.notes), `the note says so (${sheet.notes})`);
const both = await longest(file(line(false, 12) + line(true, 110)));
check(Math.abs(both.length - 50.8) < 1e-6, `with a model, the model is what converts, in its inches (${both.length})`);

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
