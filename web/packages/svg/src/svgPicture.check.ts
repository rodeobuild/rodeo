// Checks that Export SVG tiles a picture fill: the picture is written once in the defs, and each distinct fill
// mapping gets one pattern whose transform takes the picture's pixels to the drawing (origin at the bottom-left
// corner, u to the bottom-right, v to the top-left, y negated for SVG). A mirrored mapping flips the picture, an
// object with no picture in the file keeps its flat colour, and a picture is never written twice. Run from web/:
//   npx tsx packages/svg/src/svgPicture.check.ts
// Synthetic pictures only: a 4 by 2 PNG built in the check, stored as the top-level picture record a picture
// fill names. Prints ok or FAIL per check and exits non-zero on failure.

import { deflateSync } from "node:zlib";
import { concat, crc32, setU32be } from "@rodeo.build/vwx/bytes";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { Rec } from "@rodeo.build/vwx/records";
import { newPreview } from "@rodeo.build/vwx/resources";
import { exportSvg } from "./write.ts";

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
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(pixels[y * width + x], y * row + 1 + 4 * x);
  return concat([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]);
}

const PICTURE = 7;
const PNG = pngRgba(4, 2, Array.from({ length: 8 }, (_, i) => [i * 30, 120, 60, 255]));
const s = openVwx(blankDrawing("mm"), "svg-picture.vwx");
const layer = s.doc.layers()[0].id;
const RED = 3;
const solid = { fillPattern: -PICTURE, fillFore: RED, fillBack: RED, fillOpacity: 100, penFore: 257, lineStyle: 2, lineWeight: 0, penOpacity: 100 };
/** A fill mapping: the origin, and the u and v axis ends as offsets from it (drawing units). */
const map = (o: { x: number; y: number }, du: { x: number; y: number }, dv: { x: number; y: number }) => ({
  origin: o,
  u: { x: o.x + du.x, y: o.y + du.y },
  v: { x: o.x + dv.x, y: o.y + dv.y },
  shape: 1,
});
const at0 = { x: 0, y: 0 };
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
  [solid, solid, solid, { ...solid, fillPattern: -99 }, solid],
);
// two objects with the same mapping share a pattern; a mirrored mapping and one at another origin get their own;
// the last object names a picture the file does not hold
s.setFillMapping(ids[0], map(at0, { x: 40, y: 0 }, { x: 0, y: 20 }));
s.setFillMapping(ids[1], map(at0, { x: 40, y: 0 }, { x: 0, y: 20 }));
s.setFillMapping(ids[2], map({ x: 200, y: 20 }, { x: 40, y: 0 }, { x: 0, y: -20 }));
s.setFillMapping(ids[3], map({ x: 300, y: 0 }, { x: 40, y: 0 }, { x: 0, y: 20 }));
s.setFillMapping(ids[4], map({ x: 100, y: 0 }, { x: 40, y: 0 }, { x: 0, y: 20 }));

// the picture: its record is top-level, named by the index the fill pattern negates
const doc = s.doc as unknown as { recs: Rec[]; names: Map<number, string> };
const pictureRec = new Rec(newPreview(PNG, 4, 2, "image/png"));
pictureRec.nameIndex = PICTURE;
doc.names.set(PICTURE, "Check picture");
doc.recs.push(pictureRec);

const svg = exportSvg(s.doc, [layer]);
const patterns = [...svg.matchAll(/<pattern id="([^"]+)"[^>]*patternTransform="matrix\(([^)]*)\)"[^>]*>/g)];
const images = [...svg.matchAll(/<image id="(picture-fill[^"]*)" x="0" y="0" width="(\d+)" height="(\d+)"/g)];
const data = `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`;

check(images.length === 1, `the picture is written once in the defs (${images.length} image elements)`);
check(images.length === 1 && images[0][2] === "4" && images[0][3] === "2", "the image is its pixel size, 4 by 2");
check(svg.split(data).length - 1 === 1, "its data is in the file once");
check(patterns.length === 3, `one pattern per distinct mapping: the shared one, a mirrored one and one at another origin (${patterns.length})`);
const transforms = patterns.map((p) => p[2].trim().split(/\s+/).map(Number));
// first pattern: u = (40, 0), v = (0, 20) at the origin: pixel width 40/4 = 10 along x; height 20/2 = 10 down (SVG y is negated)
const near = (got: number[], want: number[]) => got.length === want.length && got.every((g, i) => Math.abs(g - want[i]) < 1e-9);
check(transforms.some((t) => near(t, [10, 0, 0, 10, 0, -20])), "a mapping at the origin, u along x and v up, is matrix(10 0 0 10 0 -20)");
// mirrored: v points down from the origin (200, 20), so the matrix's determinant is negative and the top row sits at y 0
check(transforms.some((t) => near(t, [10, 0, 0, -10, 200, 0])), "a mirrored mapping is matrix(10 0 0 -10 200 0)");
// origin at (100, 0): the pattern moves with it
check(transforms.some((t) => near(t, [10, 0, 0, 10, 100, -20])), "a mapping at another origin moves the pattern to it");

const fills = [...svg.matchAll(/<(?:path|rect)\b[^>]*\bfill="([^"]+)"/g)].map((m) => m[1]);
const urls = fills.filter((f) => f.startsWith("url(#pattern"));
check(urls.length === 4, `each picture-filled object names a pattern (${urls.length} of 4)`);
check(fills.filter((f) => f.startsWith("#")).length === 1, "the object with no picture in the file keeps its flat colour");
const ids3 = patterns.map((p) => `url(#${p[1]})`);
check(urls[0] === ids3[0] && urls[1] === ids3[0], "the two objects with the same mapping share one pattern");
const bodies = [...svg.matchAll(/<pattern id="[^"]+"[^>]*>(.*?)<\/pattern>/g)].map((m) => m[1]);
check(bodies.length === patterns.length && bodies.every((b) => b === `<use x="0" y="0" href="#${images[0][1]}" xlink:href="#${images[0][1]}"/>`), "each pattern's content is a use of the picture's one image");

// a picture the file does not hold leaves the flat colour, and no pattern is written
const plain = openVwx(blankDrawing("mm"), "svg-plain.vwx");
const plainLayer = plain.doc.layers()[0].id;
plain.addObjects(plainLayer, [{ kind: "rect", x0: 0, y0: 0, x1: 40, y1: 20 }], undefined, [{ ...solid, fillPattern: -PICTURE }]);
const plainSvg = exportSvg(plain.doc, [plainLayer]);
check(!plainSvg.includes("<pattern") && !plainSvg.includes("picture-fill"), "without the picture in the file, nothing is tiled");

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
