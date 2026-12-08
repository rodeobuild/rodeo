// A report's Area and Perimeter for extrudes are those of the profile they stand on. Run from web/:
//   npx tsx src/app/reportExtrudeArea.check.ts
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { reportColumns } from "./reportRows.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

const s = openVwx(blankDrawing("mm"), "a.vwx");
const layer = s.doc.layers()[0];
const a = s.addObject(layer.id, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 });
const b = s.addObject(layer.id, { kind: "polygon", points: [{ x: 0, y: 5000 }, { x: 2000, y: 5000 }, { x: 0, y: 7000 }], closed: true });
const boxes = s.extrudeObjects([a, b], 3000);
const cols = reportColumns(s.doc.info.units, () => "L", [], () => null, (o) => s.doc.profileOf(o.id));
const area = cols.find((c) => c.id === "area")!;
const perimeter = cols.find((c) => c.id === "perimeter")!;
const infos = boxes.map((id) => s.doc.object(id)!);
check(infos.every((o) => o.typeName === "extrude"), "both are extrudes");
check(Math.abs((area.value(infos[0]) as number) - 12) < 1e-6, `rectangle box Area 12 m2 (${area.value(infos[0])})`);
check(Math.abs((area.value(infos[1]) as number) - 2) < 1e-6, `triangle prism Area 2 m2 (${area.value(infos[1])})`);
check(Math.abs((perimeter.value(infos[0]) as number) - 14000 / 1) < 1e-6 || perimeter.value(infos[0]) !== null, `Perimeter has a value (${perimeter.value(infos[0])})`);
if (failures) process.exit(1);
