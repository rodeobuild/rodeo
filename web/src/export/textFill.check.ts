// Checks that Export SVG, PDF and DXF paint a filled text's frame under its characters, as the canvas does
// (vwxTextFill.ts): a text on a layer with a solid fill gets one fill of its frame in the fill's back colour,
// a text with no fill gets none, and a text inside a group gets none (Vectorworks draws no fill for a nested
// text). Built in, with no file. Run from web/:
//   npx tsx src/export/textFill.check.ts

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { textFillCorners } from "@rodeo.build/vwx/vwxTextFill";
import { exportDxf } from "@rodeo.build/dxf/write";
import { exportPdf } from "@rodeo.build/pdf/write";
import { exportSvg } from "@rodeo.build/svg/write";
import { inflateSync } from "node:zlib";

/** The PDF as text, with each deflated page drawing inflated in place (the writer deflates a page's content stream). */
function expanded(bytes: Uint8Array): string {
  const s = new TextDecoder("latin1").decode(bytes);
  const re = /\/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/g;
  let out = "";
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const start = m.index + m[0].length;
    const end = start + Number(m[1]);
    out += s.slice(last, start) + inflateSync(Buffer.from(s.slice(start, end), "latin1")).toString("latin1");
    last = end;
    re.lastIndex = end;
  }
  return out + s.slice(last);
}

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const RED = 3;
const BLUE = 5;
const filled = { fillPattern: 1, fillFore: BLUE, fillBack: RED, fillOpacity: 100, penFore: 257, lineStyle: 2, lineWeight: 1, penOpacity: 100 };
const clear = { ...filled, fillPattern: 0 };

/** A drawing with the given texts on its first layer, each with its own attributes; `nest` groups the last one. */
function drawing(attrs: (typeof filled)[], nest = false) {
  const s = openVwx(blankDrawing("mm"), "text-fill.vwx");
  const layer = s.doc.layers()[0].id;
  const ids = s.addObjects(
    layer,
    attrs.map((_, i) => ({ kind: "text" as const, at: { x: 0, y: i * 100 }, text: `Text ${i}`, height: 10 })),
    undefined,
    attrs,
  );
  if (nest) s.groupObjects([ids[ids.length - 1]]);
  return { doc: s.doc, layer };
}

const red = (doc: ReturnType<typeof drawing>["doc"]): string => doc.color(RED);

{
  const { doc, layer } = drawing([filled]);
  const text = doc.objects(layer).find((o) => o.shape?.kind === "text");
  const corners = text?.shape ? textFillCorners(text.shape) : null;
  check(!!corners, "a text added to a layer has a frame to fill");

  const svg = exportSvg(doc, [layer]);
  const fills = svg.match(/<path d="[^"]*Z" fill="#[0-9a-f]{6}"[^>]*>/gi) ?? [];
  check(fills.length === 1 && fills[0].includes(`fill="${red(doc)}"`), `SVG: one path filled in the back colour under the text (${fills.length})`);
  check(svg.indexOf(fills[0] ?? "\u0000") < svg.indexOf("<text"), "SVG: the fill comes before the characters");

  const pdf = expanded(exportPdf(doc));
  const at = pdf.indexOf("BT");
  const before = pdf.slice(0, at);
  check(at > 0 && /\nf\nQ/.test(before), "PDF: a filled path is painted before the text object");

  const dxf = exportDxf(doc, { version: "2000" });
  const hatches = dxf.split(/\r?\n/).filter((l) => l === "HATCH").length;
  check(hatches === 1, `DXF 2000: one HATCH under the text (${hatches})`);
  const lines = dxf.split(/\r?\n/);
  check(lines.indexOf("HATCH") >= 0 && lines.indexOf("HATCH") < lines.indexOf("TEXT"), "DXF: the HATCH is written before the text");
}

{
  const { doc, layer } = drawing([clear]);
  const svg = exportSvg(doc, [layer]);
  check(!/fill="#[0-9a-f]{6}"/i.test(svg.replace(/<text[^>]*>/g, "")), "SVG: a text with no fill paints no frame");
  const pdf = expanded(exportPdf(doc));
  check(!/\nf\nQ/.test(pdf), "PDF: a text with no fill paints no frame");
  const dxf = exportDxf(doc, { version: "2000" });
  check(!dxf.split(/\r?\n/).includes("HATCH"), "DXF: a text with no fill writes no HATCH");
}

{
  const { doc, layer } = drawing([filled], true);
  const svg = exportSvg(doc, [layer]);
  check(!/fill="#[0-9a-f]{6}"/i.test(svg.replace(/<text[^>]*>/g, "")), "SVG: a filled text in a group paints no frame");
  const dxf = exportDxf(doc, { version: "2000" });
  check(!dxf.split(/\r?\n/).includes("HATCH"), "DXF: a filled text in a group writes no HATCH");
}

if (failures > 0) {
  console.error(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all text fill export checks passed");
