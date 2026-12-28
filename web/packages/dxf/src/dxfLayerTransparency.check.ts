// Checks that a see-through class is written as a DXF layer with its transparency: the LAYER's AcCmTransparency extended
// data (1071, 0x02000000 with the alpha in the low byte, as an object's 440 has it), named in the APPID table, from
// AutoCAD 2004 on; an opaque class gets none, and R12 gets none. Read back by read.ts (opacityOfXdata), which must give
// the layer's opacity. Run from web/:
//   node_modules/.bin/tsx --expose-gc packages/dxf/src/dxfLayerTransparency.check.ts </dev/null

import { readFileSync } from "node:fs";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportDxf } from "./write.ts";
import { parseDxf } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// the LAYER record named `name` in the file's text, as its group code and value pairs
function layerRecord(text: string, name: string): [number, string][] {
  const lines = text.split(/\r?\n/);
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i].trim(), 10), lines[i + 1].trim()]);
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] !== 0 || pairs[i][1] !== "LAYER") continue;
    let j = i + 1;
    while (j < pairs.length && pairs[j][0] !== 0) j++;
    const rec = pairs.slice(i + 1, j);
    if (rec.some((p) => p[0] === 2 && p[1] === name)) return rec;
  }
  return [];
}

const s = openVwx(blankDrawing("mm"), "layerTransparency.vwx");
const classes = s.doc.classes().filter((c) => c.name !== "None");
const see = classes[0]!.index;
s.setClassAttributes(see, { penOpacity: 40 });
const seeName = classes[0]!.name;
const rect = s.addObject(s.doc.layers().find((l) => l.kind === "design")!.id, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 });
s.setObjectClass([rect], see);
s.setAttributesByClass([rect], "opacity", true);
// an object of its own on the same class, opaque: it must not take its layer's transparency
const solid = s.addObject(s.doc.layers().find((l) => l.kind === "design")!.id, { kind: "line", a: { x: 0, y: 5000 }, b: { x: 4000, y: 5000 } });
s.setObjectClass([solid], see);
s.setAttributes([solid], { penOpacity: 100 });

// 2004 and later: the see-through class's layer carries the extended data, and the APPID table names the application
for (const version of ["2004", "2018"] as const) {
  const text = exportDxf(s.doc, { version, layersFrom: "classes" });
  const rec = layerRecord(text, seeName.replace(/[^A-Za-z0-9_-]/g, "_"));
  const tail = rec.slice(rec.findIndex((p) => p[0] === 6));
  check(tail.some((p) => p[0] === 1001 && p[1] === "AcCmTransparency"), `${version}: the see-through layer names AcCmTransparency after its own groups`);
  const t = rec.find((p, i) => p[0] === 1071 && rec[i - 1]?.[1] === "AcCmTransparency");
  check(t !== undefined && (Number(t[1]) >>> 0) === 0x02000000 + 102, `${version}: its 1071 is 0x02000000 + 102 (40% of 255, floored)`);
  check(text.includes("\nAcCmTransparency\n") && /APPID[\s\S]*?\n2\nAcCmTransparency\n/.test(text), `${version}: APPID names AcCmTransparency`);
  const read = parseDxf(text);
  // read back, the objects on the layer take its opacity (their own pen is ByLayer)
  const onLayer = read.entities.filter((e) => e.layer === seeName.replace(/[^A-Za-z0-9_-]/g, "_"));
  const [clear, whole] = [onLayer.find((e) => e.shape.kind !== "line"), onLayer.find((e) => e.shape.kind === "line")];
  check(onLayer.length === 2 && clear?.style.opacity !== undefined && Math.abs(clear.style.opacity - 102 / 255) < 1e-9, `${version}: read back, the object on it is 102/255 opaque (${clear?.style.opacity})`);
  check(whole !== undefined && whole.style.opacity === undefined, `${version}: read back, the opaque object on it stays opaque (${whole?.style.opacity})`);
  // the same class, opaque: its layer gets no extended data
  const o = openVwx(blankDrawing("mm"), "opaque.vwx");
  const oc = o.doc.classes().find((c) => c.name !== "None")!;
  o.setClassAttributes(oc.index, { penOpacity: 100 });
  const orect = o.addObject(o.doc.layers().find((l) => l.kind === "design")!.id, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 });
  o.setObjectClass([orect], oc.index);
  const opaqueText = exportDxf(o.doc, { version, layersFrom: "classes" });
  const opaque = layerRecord(opaqueText, oc.name.replace(/[^A-Za-z0-9_-]/g, "_"));
  check(opaque.length > 0 && !opaque.some((p) => p[0] === 1001), `${version}: an opaque class's layer gets no AcCmTransparency`);
  check(!opaqueText.includes("\nAcCmTransparency\n"), `${version}: and APPID does not name it`);
}

// R12 has no extended data, so the see-through class's layer is written as before
{
  const text = exportDxf(s.doc, { version: "r12", layersFrom: "classes" });
  const rec = layerRecord(text, seeName.replace(/[^A-Za-z0-9_-]/g, "_"));
  check(rec.length > 0 && !rec.some((p) => p[0] === 1001), "R12: no extended data on the layer");
}

// the module's writer gives the same file
{
  const files = (): string[] => (["2004", "2018"] as const).map((version) => exportDxf(s.doc, { version, layersFrom: "classes" }));
  const typescript = files();
  await wasm.use(await WebAssembly.compile(readFileSync(new URL("../dxf.wasm", import.meta.url))));
  check(wasm.inUse(), "dxf.wasm starts");
  files().forEach((text, i) => check(text === typescript[i], `the module writes the same file (${i ? "2018" : "2004"})`));
}

console.log(failures ? `${failures} failure(s)` : "all layer transparency checks pass");
process.exit(failures ? 1 : 0);
