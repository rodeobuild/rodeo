// Checks the SVG writer's picture fills (a tiled picture, and a colour-only picture: its average colour) and mesh plan
// lines against the TypeScript, in both module routes: svg.wasm's flat gather (op 40, what exportSvgParts sends a
// drawing it gathers) and vwx.wasm's held export (op 1114, exportSvgHeld with always). Each drawing is written by
// exportSvgPartsTs and compared as text. Run from web/:
//   node --expose-gc --import tsx packages/svg/src/svgPictureMeshWasm.check.ts
// Made-up drawings only: picture records (top-level PREVIEW records a picture fill names) written into the file before it
// is opened, one with its own PNG and one colour-only (its own image taken out, its preview child kept, so pictureColour
// has a colour and pictureImage none); and a mesh model of flat plates placed upright, turned and stood (planLinesSvg).
// Prints ok or FAIL per check and exits non-zero on failure.

import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { flatFaces } from "@rodeo.build/format";
import { concat, crc32, setU32be } from "@rodeo.build/vwx/bytes";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { readContainer, writeContainer } from "@rodeo.build/vwx/container";
import { openVwx } from "@rodeo.build/vwx";
import { joinRecords, Rec, splitRecords } from "@rodeo.build/vwx/records";
import { newPreview } from "@rodeo.build/vwx/resources";
import { wasm as vwxWasm } from "@rodeo.build/vwx/wasm";
import type { EditSession } from "@rodeo.build/vwx/types";
import { exportSvgHeld, exportSvgPartsTs, flatGather, gatherSvg, warmExportSvg } from "./write.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../svg.wasm", import.meta.url)));
await vwxWasm.use(readFileSync(new URL("../../vwx/vwx.wasm", import.meta.url)));

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** An RGBA PNG of width by height pixels, each [r, g, b, a], rows top to bottom. */
function pngRgba(width: number, height: number, pixels: readonly number[][]): Uint8Array {
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    setU32be(out, 0, data.length);
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    out.set(data, 8);
    setU32be(out, 8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13);
  setU32be(head, 0, width);
  setU32be(head, 4, height);
  head[8] = 8;
  head[9] = 6;
  const row = 1 + 4 * width;
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(pixels[y * width + x]!, y * row + 1 + 4 * x);
  return concat([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]);
}

const PICTURE = 7;
const PICTURE_B = 8;
const PICTURE_C = 9;
const PNG = pngRgba(4, 2, Array.from({ length: 8 }, (_, i) => [i * 30, 120, 60, 255]));
const SMALL = pngRgba(2, 2, [[200, 30, 30, 255], [30, 200, 30, 128], [0, 0, 255, 255], [255, 255, 255, 0]]);
const SECOND = pngRgba(2, 2, [[10, 10, 10, 255], [20, 20, 20, 255], [30, 30, 30, 255], [40, 40, 40, 255]]);
const RED = 3;
const solid = { fillPattern: -PICTURE, fillFore: RED, fillBack: RED, fillOpacity: 100, penFore: 257, lineStyle: 2, lineWeight: 25, penOpacity: 100 };
const map = (o: { x: number; y: number }, du: { x: number; y: number }, dv: { x: number; y: number }) => ({
  origin: o,
  u: { x: o.x + du.x, y: o.y + du.y },
  v: { x: o.x + dv.x, y: o.y + dv.y },
  shape: 1,
});

/** A drawing whose file holds the picture records (named by the indexes the fills use), then its objects and a mesh. */
function pictureDrawing(name: string, colourOnly: boolean): EditSession {
  // a picture with its image in its own record
  const own = new Rec(newPreview(PNG, 4, 2, "image/png"));
  own.nameIndex = PICTURE;
  // a second picture with its own image
  const second = new Rec(newPreview(SECOND, 2, 2, "image/png"));
  second.nameIndex = PICTURE_B;
  // a colour-only picture: its own image taken out (the bytes after its header), its preview child kept (a small image)
  const shell = new Rec(newPreview(pngRgba(1, 1, [[0, 0, 0, 255]]), 1, 1, "image/png"));
  shell.data.fill(0, 0xe0, Math.min(shell.data.length, 0x240));
  shell.nameIndex = PICTURE_C;
  const child = new Rec(newPreview(SMALL, 2, 2, "image/png"));
  const dv = new DataView(child.data.buffer, child.data.byteOffset, child.data.byteLength);
  dv.setUint32(0x26, 0x0c0ffee1, true);
  dv.setUint32(0x2a, 0x1, true);
  const c = readContainer(blankDrawing("mm"));
  const recs = splitRecords(c.raw);
  // before the terminator, which ends the file
  recs.splice(recs.length - 1, 0, own, second, shell, child);
  const s = openVwx(writeContainer(c.header, joinRecords(recs)), name);
  const layer = s.doc.layers()[0]!.id;
  const ids = s.addObjects(
    layer,
    [
      { kind: "rect", x0: 0, y0: 0, x1: 40, y1: 20 },
      { kind: "rect", x0: 100, y0: 0, x1: 140, y1: 20 },
      { kind: "rect", x0: 200, y0: 0, x1: 240, y1: 20 },
      { kind: "rect", x0: 300, y0: 0, x1: 340, y1: 20 },
      { kind: "rect", x0: 400, y0: 0, x1: 440, y1: 20 },
    ],
    undefined,
    [solid, solid, { ...solid, fillPattern: -PICTURE_B }, { ...solid, fillPattern: -PICTURE_C }, { ...solid, fillPattern: -99 }],
  );
  s.setFillMapping(ids[0]!, map({ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 0, y: 20 }));
  s.setFillMapping(ids[1]!, map({ x: 100, y: 0 }, { x: 40, y: 0 }, { x: 0, y: 20 }));
  s.setFillMapping(ids[2]!, map({ x: 200, y: 20 }, { x: 40, y: 0 }, { x: 0, y: -20 }));
  s.setFillMapping(ids[3]!, map({ x: 300, y: 0 }, { x: 40, y: 0 }, { x: 0, y: 20 }));
  if (colourOnly) s.setFillMapping(ids[3]!, map({ x: 300, y: 0 }, { x: 40, y: 0 }, { x: 0, y: 20 }));
  // a mesh of flat plates, upright, turned and stood, with their plan lines in the layer
  const plate = [[0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0]];
  const at = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 1, 0, 0, 0, 1, x, y, z];
  const quarter = (x: number, y: number): number[] => [0, 1, 0, -1, 0, 0, 0, 0, 1, x, y, 0];
  const stood = (x: number, y: number): number[] => [1, 0, 0, 0, 0, 1, 0, -1, 0, x, y, 0];
  s.addMeshModel(layer, {
    symbols: [{ name: "Plate", content: { parts: [flatFaces(plate)] } }],
    top: { instances: [{ symbol: 0, matrix: at(500, 0, 0) }, { symbol: 0, matrix: quarter(600, 0) }, { symbol: 0, matrix: stood(700, 0) }] },
  } as never);
  return s;
}

const cases = [
  { name: "pictures and a mesh", drawing: pictureDrawing("svg-picture-mesh.vwx", false) },
  { name: "a colour-only picture", drawing: pictureDrawing("svg-picture-colour.vwx", true) },
];

for (const { name, drawing } of cases) {
  const doc = drawing.doc;
  const layers = doc.layers().map((l) => l.id);
  const g = gatherSvg(doc, layers);
  const meshes = g.layers.reduce((n, l) => n + (l.meshes?.length ?? 0), 0);
  const pictures = g.pictures?.length ?? 0;
  check(pictures >= 2 && meshes >= 1, `${name}: ${pictures} picture fills and ${meshes} meshes gathered`);
  const want = exportSvgPartsTs(doc, layers).join("");
  check(want.includes("picture-fill") && want.includes("<path d=\"M"), `${name}: the TypeScript writes tiled picture and mesh paths`);
  // the flat route: op 40 with the flat gather
  const flat = wasm.strict(40, flatGather(g)) as string[];
  check(flat.join("") === want, `${name}: svg.wasm's flat gather (op 40) writes the TypeScript's file`);
  // the held route: vwx.wasm's copy of the drawing (op 1114), built and kept first
  warmExportSvg(doc);
  const held = exportSvgHeld(doc, layers, true);
  check(held !== null && held.join("") === want, `${name}: vwx.wasm's held export writes the TypeScript's file`);
}

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
