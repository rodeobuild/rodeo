// Checks the pictures Export PDF writes (pdfImage.ts). Each picture is built by pngFixtures.ts: PNG files of every colour
// type and bit depth, plain and Adam7 interlaced, with mixed row filters, and grey and RGB pictures with a colour key
// (built by pngFixtures.ts). Each one's pixels are read back from its PDF
// image (inflated, its row filters undone, its colours and soft mask put together here, not with Rodeo's reader) and
// compared with the pixels the picture was built from, and an interlaced PNG with its non-interlaced twin, pixel for
// pixel. The drawings are then written with exportPdf and read back with Rodeo's PDF import, which gives the picture
// back at its pixel size with the same pixels. With PDF_PICTURE_SAMPLES=<folder> the PNG files in that folder are
// decoded too and one row each is printed (no ground truth there).
// Run from web/:
//   npx tsx src/export/pdfImage.check.ts

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { decodePng } from "@rodeo.build/codecs";
import { chunk, concat, keyedSpec, makePng, paeth, PNG_KINDS, pngSpec, same, truth, u32 } from "../import/pngFixtures.ts";
import { openPdf } from "@rodeo.build/pdf/read";
import { inflate } from "@rodeo.build/codecs";
import { exportPdf } from "@rodeo.build/pdf/write";
import { type PdfImage, pdfImage, pictureKindOf } from "@rodeo.build/pdf/pdfImage";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- reading a PDF image back, without Rodeo's PNG code -----------------------------------------

/** PDF predictor 15 undone: each row's filter byte, then its bytes. */
function undoPredictor(raw: Uint8Array, rows: number, stride: number, bpp: number): Uint8Array {
  const out = new Uint8Array(stride * rows);
  for (let y = 0; y < rows; y++) {
    const type = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const left = x >= bpp ? out[y * stride + x - bpp] : 0;
      const up = y > 0 ? out[(y - 1) * stride + x] : 0;
      const corner = y > 0 && x >= bpp ? out[(y - 1) * stride + x - bpp] : 0;
      const pred = type === 0 ? 0 : type === 1 ? left : type === 2 ? up : type === 3 ? (left + up) >> 1 : paeth(left, up, corner);
      out[y * stride + x] = (v + pred) & 255;
    }
  }
  return out;
}

/** A PDF image's pixels as RGBA, 8 bits a channel: its colour space, its bits and its soft mask read here. */
function rgbaOf(img: PdfImage): Uint8Array {
  const { width, height, dict } = img;
  const bpc = Number(/\/BitsPerComponent (\d+)/.exec(dict)?.[1] ?? 8);
  const predictor = /\/Predictor 15 \/Colors (\d+) \/BitsPerComponent (\d+) \/Columns (\d+)/.exec(dict);
  const indexed = /\/Indexed \/DeviceRGB (\d+) <([0-9a-f]*)>/.exec(dict);
  const colours = indexed ? 1 : /\/DeviceGray/.test(dict) ? 1 : 3;
  if (!/\/FlateDecode/.test(dict)) throw new Error("the check reads Flate images only");
  const data = inflate(img.data);
  const stride = Math.ceil((width * colours * bpc) / 8);
  const samples = predictor
    ? undoPredictor(data, height, stride, Math.max(1, Math.ceil((colours * bpc) / 8)))
    : data;
  const out = new Uint8Array(width * height * 4);
  const sampleAt = (row: number, i: number): number => {
    if (bpc === 8) return samples[row * stride + i];
    if (bpc === 16) return samples[row * stride + 2 * i];
    const per = 8 / bpc;
    return (samples[row * stride + Math.floor(i / per)] >> (8 - bpc * ((i % per) + 1))) & ((1 << bpc) - 1);
  };
  // a 16-bit sample is read through its high byte (sampleAt's first byte); below 8 bits a grey is scaled up
  const eight = (v: number): number => (bpc < 8 ? Math.round((v * 255) / ((1 << bpc) - 1)) : v);
  const palette = indexed ? Uint8Array.from(indexed[2].match(/../g)!.map((h) => parseInt(h, 16))) : null;
  const alpha = img.smask ? undoPredictor(inflate(img.smask.data), height, width, 1) : null;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      let rgb: number[];
      if (palette) {
        const idx = sampleAt(y, x);
        rgb = [palette[3 * idx], palette[3 * idx + 1], palette[3 * idx + 2]];
      } else if (colours === 1) rgb = [eight(sampleAt(y, x)), eight(sampleAt(y, x)), eight(sampleAt(y, x))];
      else rgb = [eight(sampleAt(y, 3 * x)), eight(sampleAt(y, 3 * x + 1)), eight(sampleAt(y, 3 * x + 2))];
      out.set(rgb, 4 * p);
      out[4 * p + 3] = alpha ? alpha[p] : 255;
    }
  return out;
}

// ---- checks -------------------------------------------------------------------------------------



// 1. Interlaced PNGs: every colour type and depth, against the samples and against the non-interlaced twin
{
  for (const [colour, depth] of PNG_KINDS) {
    const label = `colour ${colour} at ${depth} bits`;
    const inter = pngSpec(colour, depth, 13, 11, true);
    const plain = pngSpec(colour, depth, 13, 11, false);
    const img = pdfImage(makePng(inter));
    const twin = pdfImage(makePng(plain));
    if (!img || !twin) {
      check(false, `interlaced ${label}: a picture is written (${img ? "twin missing" : "interlaced one left out"})`);
      continue;
    }
    const want = truth(inter);
    const got = rgbaOf(img);
    check(same(got, want), `interlaced ${label}: its pixels are the samples (${got.length / 4} pixels)`);
    check(same(got, rgbaOf(twin)), `interlaced ${label}: the same pixels as its non-interlaced twin`);
  }
}

// 1b. Colour keys (tRNS on grey and RGB): the key pixels are see-through in the PDF (alpha 0 in the read-back, through a
// soft mask), both plain and interlaced, at 1 to 16 bits; the twin pictures agree; and a key no pixel has leaves the
// picture opaque, with no soft mask.
{
  let ok = true;
  let keyed = 0;
  for (const colour of [0, 2]) {
    for (const depth of [1, 2, 4, 8, 16]) {
      if (colour === 2 && depth < 8) continue;
      for (const interlaced of [false, true]) {
        const spec = keyedSpec(colour, depth, 13, 11, interlaced);
        const img = pdfImage(makePng(spec));
        const want = truth(spec);
        const got = img ? rgbaOf(img) : null;
        const clear = want.filter((_, i) => i % 4 === 3 && want[i] === 0).length;
        const seen = got ? got.filter((_, i) => i % 4 === 3 && got[i] === 0).length : -1;
        if (!img || !got || !same(got, want) || seen !== clear || clear === 0 || img.smask === undefined) {
          ok = false;
          console.log(`     colour ${colour} at ${depth} bits, ${interlaced ? "interlaced" : "plain"}: key pixels ${clear}, read back ${seen}`);
        }
        keyed += clear;
      }
    }
  }
  check(ok, `colour keys on grey and RGB at 1 to 16 bits, plain and interlaced: the key pixels read back see-through, ${keyed} in all, with the pixels they should have`);
  const unmatched = pngSpec(2, 8, 5, 4, false);
  const never = { ...unmatched, samples: new Uint16Array(unmatched.samples.length).fill(5), key: [7, 7, 7] };
  const flat = pdfImage(makePng(never));
  check(flat !== null && flat.smask === undefined && same(rgbaOf(flat), truth(never)), "a colour key no pixel has leaves the picture opaque, with no soft mask");
}

// 2. Adam7 at sizes where some passes have no pixels, and every filter type on every row
{
  const sizes: [number, number][] = [
    [1, 1],
    [2, 1],
    [1, 2],
    [3, 2],
    [5, 5],
    [9, 5],
    [17, 3],
  ];
  let ok = true;
  for (const [w, h] of sizes) {
    const spec = pngSpec(6, 8, w, h, true);
    const img = pdfImage(makePng(spec));
    if (!img || !same(rgbaOf(img), truth(spec))) ok = false;
  }
  check(ok, `interlaced RGBA at ${sizes.length} sizes from 1 by 1 to 17 by 3: passes with no pixels, every row filter (${sizes.map((s) => s.join("x")).join(", ")})`);
}

// 3. Plain PNGs and JPEGs go in as they were (their own bytes, no decoding)
{
  const plain = pngSpec(2, 8, 13, 11, false);
  const bytes = makePng(plain);
  const img = pdfImage(bytes);
  check(img !== null && img.smask === undefined && /\/FlateDecode/.test(img.dict) && /\/Predictor 15/.test(img.dict) && same(rgbaOf(img!), truth(plain)), "a plain RGB PNG is written as its own compressed rows (predictor 15) with the same pixels");
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
  const j = pdfImage(jpeg);
  check(j === null, "a JPEG with no frame header is left out (not a picture Rodeo writes)");
}

// 6. Kinds Rodeo does not write are left out, and named for the note
{
  const webp = Uint8Array.from([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBPVP8 ")]);
  const tiff = Uint8Array.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]);
  check(pdfImage(webp) === null && pictureKindOf(webp) === "WebP", "a WebP picture is left out and named WebP");
  check(pdfImage(tiff) === null && pictureKindOf(tiff) === "TIFF", "a TIFF picture is left out and named TIFF");
  const cut = pdfImage(makePng(pngSpec(3, 8, 9, 7, true)).subarray(0, 120));
  check(cut === null, "an interlaced PNG cut short is left out without throwing");
  check(pdfImage(new Uint8Array(0)) === null, "an empty picture is left out");
}

// 7. The drawing: each interlaced PNG through exportPdf, read back with Rodeo's PDF import, same size and same pixels.
// (A drawing keeps picture bytes that are PNG or JPEG only: packages/vwx/src/geometry.ts reads any other kind as no picture.)
{
  const cases: { name: string; bytes: Uint8Array; w: number; h: number; want: Uint8Array }[] = [];
  const png = pngSpec(2, 8, 13, 11, true);
  cases.push({ name: "interlaced RGB", bytes: makePng(png), w: 13, h: 11, want: truth(png) });
  const rgba16 = pngSpec(6, 16, 10, 6, true);
  cases.push({ name: "interlaced 16-bit RGBA", bytes: makePng(rgba16), w: 10, h: 6, want: truth(rgba16) });
  const palette = pngSpec(3, 4, 9, 7, true);
  cases.push({ name: "interlaced palette with tRNS", bytes: makePng(palette), w: 9, h: 7, want: truth(palette) });

  for (const c of cases) {
    const n = openVwx(blankDrawing("mm"), `pdfimage-${c.name.replace(/\W+/g, "-")}.vwx`);
    const layer = n.doc.layers()[0].id;
    n.addObjects(layer, [{ kind: "image", x0: 0, y0: 0, x1: 60, y1: 40, bytes: c.bytes, mime: "image/png", width: c.w, height: c.h }]);
    const notes: string[] = [];
    const pdf = exportPdf(n.doc, { version: "1.6", notes });
    const file = await openPdf(pdf);
    const page = await file.page(0);
    const pics = page.pictures;
    const pic = pics[0];
    if (!pic) {
      check(false, `${c.name}: the picture reads back from the PDF (none)`);
      continue;
    }
    const back = pic.mime === "image/png" ? decodePng(pic.bytes) : null;
    const sizeOk = pic.width === c.w && pic.height === c.h;
    const pixelsOk = back !== null && back.width === c.w && back.height === c.h && same(back.rgba.subarray(0, c.w * c.h * 4), c.want.subarray(0, c.w * c.h * 4));
    check(sizeOk && (pic.mime === "image/jpeg" || pixelsOk), `${c.name}: reads back from the PDF at ${c.w} by ${c.h} with the same pixels`);
    check(notes.length === 0, `${c.name}: nothing left out, so no note`);
  }

}

// 7b. A picture left out gets a note that names it: a PNG header 20,001 pixels wide (past the 20,000-pixel side), through
// exportPdf. A drawing holds PNG or JPEG bytes, so this is the one kind of picture a drawing can leave out today.
{
  const ihdr = Uint8Array.from([...u32(20001), ...u32(1), 8, 2, 0, 0, 0]);
  const header = concat([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(0)), chunk("IEND", new Uint8Array(0))]);
  const n = openVwx(blankDrawing("mm"), "pdfimage-too-wide.vwx");
  const layer = n.doc.layers()[0].id;
  n.addObjects(layer, [{ kind: "image", x0: 0, y0: 0, x1: 10, y1: 10, bytes: header, mime: "image/png", width: 20001, height: 1 }]);
  const notes: string[] = [];
  const page = await (await openPdf(exportPdf(n.doc, { version: "1.6", notes }))).page(0);
  check(page.pictures.length === 0 && notes.some((t) => t.includes("1 picture is left out") && t.includes("over 20,000 pixels a side")), `a picture past the side limit is left out and the export says so (${notes.join(" | ")})`);
}

// 8. Public files, if a folder is given: each PNG is decoded and one row printed
const folder = process.env.PDF_PICTURE_SAMPLES;
if (folder) {
  for (const name of readdirSync(folder).sort()) {
    if (!/\.png$/i.test(name)) continue;
    const bytes = new Uint8Array(readFileSync(join(folder, name)));
    const kind = pictureKindOf(bytes);
    const img = pdfImage(bytes);
    const rgba = img ? rgbaOf(img) : null;
    const opaque = rgba ? rgba.every((_, i) => i % 4 !== 3 || rgba[i] === 255) : false;
    console.log(`     ${name}\t${kind}\t${img ? `${img.width} x ${img.height}` : "left out"}\t${img ? (img.smask ? "soft mask" : opaque ? "opaque" : "") : ""}`);
  }
}

console.log(failures === 0 ? "all picture checks passed" : `${failures} picture check(s) failed`);
if (failures > 0) process.exit(1);
