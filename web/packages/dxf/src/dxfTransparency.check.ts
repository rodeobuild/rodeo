// Checks the transparency a DXF is written with (group 440, from 2004 on): a line's pen, a fill's, and an opaque object that
// must have none, read back at the opacity they had; the module and the TypeScript write the same file, and R12 and 2000
// files, which have no such group, have none. Run from web/:
//   npx tsx packages/dxf/src/dxfTransparency.check.ts </dev/null

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { parseDxf } from "./read.ts";
import { DXF_VERSIONS, exportDxf, exportDxfPartsTs } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "transparency.vwx");
const layer = s.doc.layers().find((l) => l.kind === "design")!;
const add = (x: number, attrs: Parameters<typeof s.setAttributes>[1]): string => {
  const id = s.addObject(layer.id, { kind: "rect", x0: x, y0: 0, x1: x + 1000, y1: 1000 });
  s.setAttributes([id], attrs);
  return id;
};
add(0, { fillPattern: 0, penOpacity: 30 });
add(2000, { fillPattern: 1, fillOpacity: 60, penOpacity: 100 });
add(4000, { fillPattern: 1, fillOpacity: 100, penOpacity: 100 });
add(6000, { fillPattern: 0, penOpacity: 4 });

/** The 440 values of a DXF's text, in order. */
const alphas = (text: string): number[] => {
  const lines = text.split("\n");
  const out: number[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) if (lines[i] === "440") out.push(Number(lines[i + 1]) - 0x02000000);
  return out;
};

for (const version of DXF_VERSIONS) {
  const text = exportDxf(s.doc, { version });
  check(text === exportDxfPartsTs(s.doc, { version }).join(""), `${version}: the module and the TypeScript write the same file`);
  const got = alphas(text);
  if (version === "r12" || version === "2000") {
    check(got.length === 0, `${version}: no transparency, which it has no group for`);
    continue;
  }
  // 30% is 76 of 255 as AutoCAD writes it, 60% is 153, and 4% is AutoCAD's least, 10%
  check(got.join() === "76,153,25", `${version}: a line's, a fill's and the least there is (${got.join()})`);
  const read = parseDxf(new TextEncoder().encode(text)).entities.map((e) => ("style" in e && e.style?.opacity !== undefined ? Math.round(100 * e.style.opacity) : 100));
  check(read.filter((o) => o < 100).join() === "30,60,10", `${version}: read back at the same opacity (${read.join()})`);
}

if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("all checks passed");
