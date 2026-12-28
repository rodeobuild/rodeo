// Checks an MTEXT's colours (DXF group 62 or 420, the text) against its background mask (90 with 63 or 421, the colour the
// mask is filled with): a text with a mask keeps its own colour, not the mask's (sample_AC1024_ascii.dxf has 62 = 151 with
// 63 = 97 and 421 = 0x36708 beside 90 = 1; the reader took the mask's colour for the text). Run from web/:
//   node --import tsx packages/dxf/src/dxfMtextMask.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { aciColor, parseDxf, type DxfEntity } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const lines = (pairs: readonly (readonly [number, string | number])[]): string => pairs.map(([c, v]) => `${c}\n${v}`).join("\n");
const mtext = (handle: string, extra: [number, string | number][]): string =>
  lines([[0, "MTEXT"], [5, handle], [8, "0"], [10, 0], [20, 0], [40, 5], [41, 40], [1, "MASKED"], [90, 1], [45, 1.5], ...extra]);
const dxf = [
  lines([[0, "SECTION"], [2, "ENTITIES"]]),
  mtext("1", [[62, 1], [63, 7], [421, 0x0000ff]]), // red text on a blue mask
  mtext("2", [[421, 0x0000ff]]), // no colour of its own: the layer's, not the mask's
  mtext("3", [[420, 0x00ff00], [63, 1]]), // a true colour of its own beside an index mask
  lines([[0, "ENDSEC"], [0, "EOF"]]),
].join("\n");

const texts = parseDxf(dxf).entities.filter((e: DxfEntity) => e.shape.kind === "text");
check(texts.length === 3, `three MTEXTs read (${texts.length})`);
check(texts[0]?.style?.color === aciColor(1), "the text with 62 = 1 is red, not the blue of its mask");
check(texts[1]?.style?.color !== 0x0000ff, "the text with only a mask colour is not drawn in the mask's colour");
check(texts[2]?.style?.color === 0x00ff00, "a text with its own true colour (420) keeps it beside an index mask");

// the mask is a filled box behind the text (drawn first, in the mask's colour): the text is 5 tall, 41 wide, at the top left
// of (0, 0), so its box runs from 0 to the right and from -(5 * 5/3) below, grown by (45 - 1) * 5 = 2.5 on every side
const boxed = lines([[0, "SECTION"], [2, "ENTITIES"]]) +
  "\n" + lines([[0, "MTEXT"], [5, "5"], [8, "0"], [10, 0], [20, 0], [40, 5], [41, 60], [71, 1], [1, "BOXED"], [90, 1], [63, 5], [45, 1.5]]) +
  "\n" + lines([[0, "MTEXT"], [5, "6"], [8, "0"], [10, 0], [20, 40], [40, 5], [41, 60], [71, 1], [1, "PLAIN"]]) +
  "\n" + lines([[0, "MTEXT"], [5, "7"], [8, "0"], [10, 0], [20, 80], [40, 5], [41, 60], [71, 1], [1, "WHITE"], [90, 2], [45, 1]]) +
  "\n" + lines([[0, "MTEXT"], [5, "8"], [8, "0"], [10, 0], [20, 120], [40, 5], [41, 60], [71, 1], [1, "FRAMED"], [90, 16], [63, 1], [45, 1.5]]) +
  "\n" + lines([[0, "ENDSEC"], [0, "EOF"]]);
{
  const ents = parseDxf(boxed).entities;
  const fill = ents[0];
  check(fill?.shape.kind === "fill", "a masked MTEXT's box is the first entity, a filled shape");
  if (fill?.shape.kind === "fill") {
    const xs = fill.shape.rings[0].map((p) => p.x);
    const ys = fill.shape.rings[0].map((p) => p.y);
    check(Math.min(...ys) < -10 && Math.max(...ys) > 2 && Math.min(...xs) < -2 && Math.max(...xs) > 10, `the box covers the text and its grown border (${Math.min(...ys).toFixed(2)} to ${Math.max(...ys).toFixed(2)})`);
  }
  check(fill?.style.color === aciColor(5), "the box is in the mask's index colour (63 = 5)");
  check(ents[1]?.shape.kind === "text" && ents[1].style.color !== aciColor(5), "the text follows it, in its own colour");
  check(ents.filter((e) => e.shape.kind === "fill").length === 2, "a plain MTEXT (no 90) and one with only a frame (90 = 16) have no box, and the white one (90 = 2) has one");
  const white = ents.find((e) => e.shape.kind === "fill" && e.style.color === 0xffffff);
  check(!!white, "90 bit 2 gives a white box");
}

// the editor reads with the module: the same drawing, to the bit
const typescript = parseDxf(dxf);
const boxedTs = parseDxf(boxed);
await wasm.use(await WebAssembly.compile(readFileSync(new URL("../dxf.wasm", import.meta.url))));
check(wasm.inUse(), "dxf.wasm starts");
check(!differ(parseDxf(dxf), typescript), "dxf.wasm reads the same");
check(!differ(parseDxf(boxed), boxedTs), "dxf.wasm reads the boxed text the same");

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
