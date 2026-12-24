// Checks how an Archicad import puts the pictures and PDF pages of the drawings on layouts into the drawing
// (archicadViewFiles.ts), and the TIFFs among them (import/tiffPicture.ts). Run from web/:
//   npx tsx src/app/archicadViewFiles.check.ts
// A made-up PNG goes in as it is, a PDF's page as its line and text at the size of its box, TIFFs (plain, LZW with the
// predictor, PackBits, tiles, a palette, grey) as PNGs of the same pixels; one that can't be read is counted, not thrown.

import { decodePng, encodePng, encodeTiff } from "@rodeo.build/codecs";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { ArchicadView, ArchicadViewFile } from "@rodeo.build/archicad/building";
import { tiffPng } from "../import/tiffPicture.ts";
import { addViewFiles, readViewFiles } from "./archicadViewFiles.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, by = 1e-3): boolean => Math.abs(a - b) < by;

// ---- TIFFs ----------------------------------------------------------------------------------------

const [W, H] = [40, 30];
const rgb = Uint8Array.from({ length: W * H * 3 }, (_, i) => (i * 7 + (i >> 5) * 13) & 0xff);
type Tags = readonly (readonly [tag: number, values: readonly number[]])[];

/** A TIFF of `parts` (its strips or tiles, packed) and `tags`, big-endian; its offsets go in `at`, its lengths in `size`. */
function tiff(parts: readonly Uint8Array[], tags: Tags, at = 273, size = 279): Uint8Array {
  const all = [...tags, [at, parts.map(() => 0)], [size, parts.map((p) => p.length)]].sort((a, b) => (a[0] as number) - (b[0] as number)) as unknown as Tags;
  let end = 8 + 2 + 12 * all.length + 4;
  const place = all.map(([, v]) => {
    const from = end;
    if (v.length > 1) end += 4 * v.length;
    return from;
  });
  const starts = parts.map((p) => (end += p.length) - p.length);
  const b = new Uint8Array(end);
  const d = new DataView(b.buffer);
  b.set([0x4d, 0x4d, 0, 42]);
  d.setUint32(4, 8);
  d.setUint16(8, all.length);
  all.forEach(([tag, values], i) => {
    const q = 10 + 12 * i;
    const v = tag === at ? starts : values;
    d.setUint16(q, tag);
    d.setUint16(q + 2, 4);
    d.setUint32(q + 4, v.length);
    if (v.length === 1) d.setUint32(q + 8, v[0]!);
    else {
      d.setUint32(q + 8, place[i]!);
      v.forEach((n, k) => d.setUint32(place[i]! + 4 * k, n));
    }
  });
  parts.forEach((p, i) => b.set(p, starts[i]));
  return b;
}

/** LZW with a clear code before every 200 letters, so that no code is longer than 9 bits. */
function packLzw(d: Uint8Array): Uint8Array {
  const out: number[] = [];
  let held = 0;
  let bits = 0;
  const put = (code: number): void => {
    held = (held << 9) | code;
    for (bits += 9; bits >= 8; bits -= 8) out.push((held >> (bits - 8)) & 0xff);
    held &= (1 << bits) - 1;
  };
  d.forEach((v, i) => {
    if (i % 200 === 0) put(256);
    put(v);
  });
  put(257);
  out.push((held << (8 - bits)) & 0xff);
  return Uint8Array.from(out);
}
/** Each row's bytes as the difference from the pixel before. */
const predicted = (d: Uint8Array, row: number, samples: number): Uint8Array => d.map((v, i) => (i % row < samples ? v : v - d[i - samples]!));
const packBits = (d: Uint8Array): Uint8Array => Uint8Array.from([...d].flatMap((v, i) => (i % 100 === 0 ? [Math.min(100, d.length - i) - 1, v] : [v])));
const rowsOf = (from: number, to: number): Uint8Array => rgb.subarray(from * W * 3, to * W * 3);
const base: Tags = [[256, [W]], [257, [H]], [258, [8, 8, 8]], [262, [2]], [277, [3]], [278, [16]]];
const same = async (b: Uint8Array, want: (i: number) => number): Promise<boolean> => {
  const got = await tiffPng(b);
  if (!got || got.width !== W || got.height !== H) return false;
  const { rgba } = decodePng(got.bytes);
  for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) if (rgba[4 * i + c] !== want(3 * i + c)) return false;
  return true;
};
const strips = [rowsOf(0, 16), rowsOf(16, H)];
check(await same(tiff(strips, base), (i) => rgb[i]!), "a TIFF in two strips, not packed");
check(await same(tiff(strips.map((s) => packLzw(predicted(s, W * 3, 3))), [...base, [259, [5]], [317, [2]]]), (i) => rgb[i]!), "packed by LZW, over the differences from pixel to pixel");
check(await same(tiff(strips.map(packBits), [...base, [259, [32773]]]), (i) => rgb[i]!), "packed by PackBits");
const tile = (tx: number, ty: number): Uint8Array => Uint8Array.from({ length: 32 * 16 * 3 }, (_, i) => rgb[((ty * 16 + Math.floor(i / 96)) * W + tx * 32 + (Math.floor(i / 3) % 32)) * 3 + (i % 3)] ?? 0);
check(await same(tiff([tile(0, 0), tile(1, 0), tile(0, 1), tile(1, 1)], [...base.filter(([t]) => t !== 278), [322, [32]], [323, [16]]], 324, 325), (i) => rgb[i]!), "in tiles, those at its edges cut");
const grey = Uint8Array.from({ length: W * H }, (_, i) => i & 0xff);
const one = base.filter(([t]) => t !== 258 && t !== 262 && t !== 277 && t !== 278);
check(await same(tiff([grey], [...one, [258, [8]], [262, [1]]]), (i) => grey[Math.floor(i / 3)]!), "in greys");
check(await same(tiff([grey], [...one, [258, [8]], [262, [3]], [320, Array.from({ length: 768 }, (_, i) => ((i * 5) & 0xff) << 8)]]), (i) => ((256 * (i % 3) + grey[Math.floor(i / 3)]!) * 5) & 0xff), "in a palette's colours");
const rgba = Uint8ClampedArray.from({ length: W * H * 4 }, (_, i) => (i % 4 === 3 ? 128 : i & 0xff));
const seen = await tiffPng(encodeTiff({ data: rgba, width: W, height: H }, { alpha: true, gray: false, dpi: 72 }));
check(!!seen && decodePng(seen.bytes).rgba.every((v, i) => v === rgba[i]), "see-through pixels stay so");
check((await tiffPng(tiff([grey], [...one, [258, [16]], [262, [1]]]))) === null && (await tiffPng(tiff([grey], [...one, [258, [8]], [262, [1]], [259, [7]]]))) === null && (await tiffPng(rgb)) === null, "one of 16 bits, one packed as a JPEG, and one that is no TIFF are none");

// ---- on a drawing ---------------------------------------------------------------------------------

/** A PDF of one page, 200 by 100 points: a dashed line across its middle, and a word. */
function pdf(): Uint8Array {
  const content = "0.2 0.4 0.6 RG 2 w [6 3] 0 d 20 50 m 180 50 l S BT /F1 12 Tf 20 20 Td (North) Tj ET";
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>", `<</Length ${content.length}>>\nstream\n${content}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let text = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const from = text.length;
    text += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return from;
  });
  const xref = text.length;
  text += `xref\n0 6\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

const png = encodePng(W, H, 3, rgb);
const box = { x0: 0, y0: 0, x1: 400, y1: 300, width: W, height: H };
const view = (name: string, files: ArchicadViewFile[]): ArchicadView => ({ name, sheet: false, items: [], files });
const views: ArchicadView[] = [
  view("Bird", [{ ...box, mime: "image/png", bytes: png }]),
  view("Scan", [{ ...box, mime: "image/tiff", bytes: tiff(strips, base) }]),
  // its box is twice the page: 200 points are 400 mm
  view("Plan", [{ mime: "application/pdf", bytes: pdf(), x0: -200, y0: -100, x1: 200, y1: 100, width: 0, height: 0 }]),
  view("Broken", [{ ...box, mime: "image/tiff", bytes: rgb }, { ...box, mime: "application/pdf", bytes: rgb }, { ...box, mime: "image/webp", bytes: rgb }]),
  { name: "None", sheet: false, items: [] },
];
const s = openVwx(blankDrawing("mm"), "files.vwx");
let steps = 0;
const read = await readViewFiles(s, views, () => steps++);
check(steps === 1 && read.size === 4, "the files are read once, for the views that have them");
const layers = views.map((v) => s.createLayer(`${v.name} view`, "design", 10));
const none = s.doc.classes().find((c) => c.name === "None")!.index;
const put = s.batch(() => views.map((v, i) => addViewFiles(s, layers[i]!, 10, read.get(v) ?? [], none)));
const again = openVwx(s.doc.toBytes(), "again.vwx");
const on = (i: number) => again.doc.objects(again.doc.layers().find((l) => l.name === `${views[i]!.name} view`)!.id);
check(put.map((p) => `${p.made}/${p.failed}`).join() === "1/0,1/0,2/0,0/3,0/0", `a picture, a TIFF, a page's line and word; three that can't be read are counted (${put.map((p) => `${p.made}/${p.failed}`).join()})`);
const bird = on(0)[0]?.shape;
const drawn = bird?.bbox ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
check(bird?.kind === "image" && near(drawn.x1 - drawn.x0, 400) && near(drawn.y1 - drawn.y0, 300), "a picture stands in its box");
const line = on(2).find((o) => o.shape?.kind === "line")?.shape?.bbox ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
check(near(line.x0, -160, 1) && near(line.x1, 160, 1) && near(line.y0, 0, 3), `a PDF's line stands where its box puts it (${[line.x0, line.y0, line.x1, line.y1].map((v) => v.toFixed(1)).join()})`);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
