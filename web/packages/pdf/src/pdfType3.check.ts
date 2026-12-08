// Checks the glyph procedures of Type 3 fonts under Node. Run from web/:
//   npx tsx packages/pdf/src/pdfType3.check.ts
// PDFs are built here in code and read back with openPdf: a vector glyph under two FontMatrix scales, placed turned
// and scaled, comes back where the spec puts it (to 1e-6); a d0 glyph paints in its own colour and a d1 glyph in
// the text's, its colour operators left out; an image-mask glyph is a picture in the text's colour; a glyph with
// its own /Resources; a glyph that shows its own font is stopped and counted; a page's glyph count is capped; the
// text stays, invisible (opacity 0), where its glyphs paint it (an empty glyph too, and a space with no procedure,
// which is not counted as left out), and visible where a glyph's drawing is left out. `PDF_TYPE3_LIST=<file>` reads each PDF named in
// the file (one path a line) and prints one row per file: what it reads, the glyph procedures it runs, and skips.

import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { MAX_TYPE3_GLYPHS, openPdf, type PdfColor, type PdfPage } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A PDF of numbered objects, object 1 the catalogue; each body is text or bytes. */
function pdfOf(bodies: readonly (string | Uint8Array)[]): Uint8Array {
  const parts: Uint8Array[] = [enc("%PDF-1.7\n")];
  bodies.forEach((body, i) => parts.push(enc(`${i + 1} 0 obj\n`), typeof body === "string" ? enc(body) : body, enc("\nendobj\n")));
  parts.push(enc(`trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\n%%EOF\n`));
  return Buffer.concat(parts);
}

/** A stream object: its dictionary entries and its data (text or bytes). */
function stream(entries: string, data: string | Uint8Array): Uint8Array {
  const body = typeof data === "string" ? enc(data) : data;
  return Buffer.concat([enc(`<< ${entries} /Length ${body.length} >>\nstream\n`), body, enc("\nendstream")]);
}

/**
 * A one-page PDF whose page uses one Type 3 font, object 3. Object 4 is the page, 5 its content, and the glyph
 * procedures are objects 6 on, in order. `font` gets their object numbers; `extra` objects follow the glyphs.
 */
function t3Doc(o: { font: (procs: number[]) => string; content: string | Uint8Array; procs: (string | Uint8Array)[]; extra?: Uint8Array[]; pageRes?: string }): Uint8Array {
  const procNumbers = o.procs.map((_, i) => 6 + i);
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
    o.font(procNumbers),
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F 3 0 R >> ${o.pageRes ?? ""} >> >>`,
    stream("", o.content),
    ...o.procs.map((p) => stream("", p)),
    ...(o.extra ?? []),
  ]);
}

/** A Type 3 font dictionary with the given glyph names (in order) for its CharProcs and its code range from `first`. */
function type3Font(o: { matrix: number; first: number; widths: number[]; names: string[]; procs: number[]; resources?: string }): string {
  const diffs = o.names.map((n, i) => `${o.first + i} /${n}`).join(" ");
  const cp = o.names.map((n, i) => `/${n} ${o.procs[i]} 0 R`).join(" ");
  return `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [${o.matrix} 0 0 ${o.matrix} 0 0] /FirstChar ${o.first} /LastChar ${o.first + o.widths.length - 1} /Widths [${o.widths.join(" ")}] /Encoding << /Type /Encoding /Differences [${diffs}] >> /CharProcs << ${cp} >> ${o.resources ?? ""} >>`;
}

async function pageOf(bytes: Uint8Array): Promise<PdfPage> {
  return (await openPdf(bytes)).page(0);
}

/** The points of a path, in order. */
const pointsOf = (p: { subpaths: { points: { x: number; y: number }[] }[] }): { x: number; y: number }[] => p.subpaths.flatMap((s) => s.points);

/**
 * Where a glyph point lands on the page: the glyph space through the FontMatrix (scale `fm`), then the font size,
 * with the text's advance `adv` along the line before the text matrix `tm` (the Tm operator's six numbers, the
 * page's own matrix the identity), in the spec's row order.
 */
function placed(gx: number, gy: number, fm: number, size: number, tm: number[], adv = 0): { x: number; y: number } {
  const X = gx * fm * size + adv;
  const Y = gy * fm * size;
  return { x: X * tm[0] + Y * tm[2] + tm[4], y: X * tm[1] + Y * tm[3] + tm[5] };
}

const sameShape = (got: { x: number; y: number }[], want: { x: number; y: number }[]): boolean =>
  got.length === want.length && got.every((p, i) => near(p.x, want[i].x) && near(p.y, want[i].y));
const shapeText = (pts: { x: number; y: number }[]): string => pts.map((p) => `(${p.x.toFixed(4)}, ${p.y.toFixed(4)})`).join(" ");
const sameColour = (c: PdfColor | null, r: number, g: number, b: number): boolean => !!c && near(c.r, r) && near(c.g, g) && near(c.b, b);

/** The RGBA pixels of a PNG Rodeo wrote (8 bits, RGB or RGBA, all five row filters). */
function pngPixels(png: Uint8Array): { width: number; height: number; px: Uint8Array } {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let p = 8;
  let width = 0;
  let height = 0;
  let colour = 0;
  const idat: Uint8Array[] = [];
  while (p + 8 <= png.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...png.subarray(p + 4, p + 8));
    const body = png.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      const hv = new DataView(body.buffer, body.byteOffset, body.byteLength);
      width = hv.getUint32(0);
      height = hv.getUint32(4);
      colour = body[9];
    } else if (type === "IDAT") idat.push(body);
    p += 12 + len;
  }
  const bpp = colour === 6 ? 4 : colour === 2 ? 3 : 1;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let pr = 0;
      if (filter === 1) pr = a;
      else if (filter === 2) pr = b;
      else if (filter === 3) pr = (a + b) >> 1;
      else if (filter === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - b);
        const pc = Math.abs(pp - c);
        pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = (line[i] + pr) & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const s = x * bpp;
      out[o] = line[s];
      out[o + 1] = bpp >= 3 ? line[s + 1] : line[s];
      out[o + 2] = bpp >= 3 ? line[s + 2] : line[s];
      out[o + 3] = bpp === 4 ? line[s + 3] : 255;
    }
    prev = line;
  }
  return { width, height, px: out };
}

// ---- a vector Type 3 font, its two glyphs under the FontMatrix 0.001 ----------------------------
{
  // a square and a triangle in glyph units of 1000, named A and B so that their text is AB
  const page = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.001, first: 65, widths: [1000, 1000], names: ["A", "B"], procs }),
      content: "BT /F 10 Tf 0 1.5 -1.5 0 50 30 Tm (AB) Tj ET",
      procs: ["1000 0 d1 0 0 1000 1000 re f", "1000 0 d1 0 0 m 1000 0 l 500 1000 l h f"],
    }),
  );
  // the Tm turns the text a quarter turn and scales it by 1.5; the size is 10, so one em is 10 points
  const tm = [0, 1.5, -1.5, 0, 50, 30];
  const squareWant = [placed(0, 0, 0.001, 10, tm), placed(1000, 0, 0.001, 10, tm), placed(1000, 1000, 0.001, 10, tm), placed(0, 1000, 0.001, 10, tm)];
  const triWant = [placed(0, 0, 0.001, 10, tm, 10), placed(1000, 0, 0.001, 10, tm, 10), placed(500, 1000, 0.001, 10, tm, 10)];
  check(page.paths.length === 2, `a vector Type 3 font's two glyphs paint two paths (got ${page.paths.length})`);
  if (page.paths.length === 2) {
    const got = pointsOf(page.paths[0]);
    check(sameShape(got, squareWant), `the square lands where the spec puts it, turned and scaled, to 1e-6 (${shapeText(got)} vs ${shapeText(squareWant)})`);
    const gotT = pointsOf(page.paths[1]);
    check(sameShape(gotT, triWant), `the triangle sits one advance along, from its Widths, to 1e-6 (${shapeText(gotT)} vs ${shapeText(triWant)})`);
  }
  check(page.type3Glyphs === 2, `two glyph procedures are run (got ${page.type3Glyphs})`);
  check(page.texts.length === 1 && page.texts[0].text === "AB" && page.texts[0].opacity === 0, `the text AB is kept, invisible, where the glyphs paint it (got ${JSON.stringify(page.texts.map((t) => [t.text, t.opacity]))})`);
}

// ---- the same shapes at FontMatrix 0.01, with glyph units of 100 --------------------------------
{
  const page = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.01, first: 65, widths: [100, 100], names: ["A", "B"], procs }),
      content: "BT /F 10 Tf 0 1.5 -1.5 0 50 30 Tm (AB) Tj ET",
      procs: ["100 0 d1 0 0 100 100 re f", "100 0 d1 0 0 m 100 0 l 50 100 l h f"],
    }),
  );
  const tm = [0, 1.5, -1.5, 0, 50, 30];
  check(page.paths.length === 2, `at FontMatrix 0.01 the two glyphs paint two paths (got ${page.paths.length})`);
  if (page.paths.length === 2) {
    const squareWant = [placed(0, 0, 0.01, 10, tm), placed(100, 0, 0.01, 10, tm), placed(100, 100, 0.01, 10, tm), placed(0, 100, 0.01, 10, tm)];
    check(sameShape(pointsOf(page.paths[0]), squareWant), `at FontMatrix 0.01 the square is the same shape to 1e-6 (${shapeText(pointsOf(page.paths[0]))})`);
    const triWant = [placed(0, 0, 0.01, 10, tm, 10), placed(100, 0, 0.01, 10, tm, 10), placed(50, 100, 0.01, 10, tm, 10)];
    check(sameShape(pointsOf(page.paths[1]), triWant), `at FontMatrix 0.01 the triangle sits one advance along (${shapeText(pointsOf(page.paths[1]))})`);
  }
}

// ---- d0 glyphs in their own colour; d1 glyphs in the text's, their colour operators left out ------
{
  const page = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.001, first: 99, widths: [1000, 1000], names: ["c", "d"], procs }),
      content: "0 0 1 rg BT /F 10 Tf 10 10 Td (cd) Tj ET",
      // c is d1 and sets red, which is left out; r is d0 and paints red itself
      procs: ["1000 0 0 0 1000 1000 d1 1 0 0 rg 0 0 1000 1000 re f", "1000 0 d0 1 0 0 rg 0 0 1000 1000 re f"],
    }),
  );
  check(page.paths.length === 2, `a d1 and a d0 glyph paint one path each (got ${page.paths.length})`);
  if (page.paths.length === 2) {
    check(sameColour(page.paths[0].fill, 0, 0, 1), `the d1 glyph is painted in the text's blue, its red operator left out (got ${JSON.stringify(page.paths[0].fill)})`);
    check(sameColour(page.paths[1].fill, 1, 0, 0), `the d0 glyph paints in its own red (got ${JSON.stringify(page.paths[1].fill)})`);
  }
}

// ---- a bitmap glyph (an image mask), in the text's colour --------------------------------------
{
  // a 2 by 2 mask: row 0 is 1 0 and row 1 is 0 1, one bit a pixel; /D [1 0] paints the 1s
  const glyph = new Uint8Array([...enc("1000 0 0 0 1000 1000 d1 q 1000 0 0 1000 0 0 cm BI /IM true /W 2 /H 2 /BPC 1 /D [1 0] ID "), 0x90, 0x40, ...enc(" EI Q")]);
  const page = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.001, first: 66, widths: [1000], names: ["B"], procs }),
      content: "0 0 1 rg BT /F 10 Tf 10 10 Td (B) Tj ET",
      procs: [glyph],
    }),
  );
  check(page.pictures.length === 1, `an image-mask glyph is a picture (got ${page.pictures.length})`);
  if (page.pictures.length === 1) {
    const p = page.pictures[0];
    check(near(p.x0, 10) && near(p.y0, 10) && near(p.x1, 20) && near(p.y1, 20), `the mask fills the glyph's box, 10 points a side at the text (got ${[p.x0, p.y0, p.x1, p.y1].join(" ")})`);
    const img = pngPixels(p.bytes);
    const at = (x: number, y: number): number[] => Array.from(img.px.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
    const ink = at(0, 0);
    const clear = at(1, 0);
    check(ink[0] === 0 && ink[1] === 0 && ink[2] === 255 && ink[3] === 255 && clear[3] === 0, `the mask is the text's blue where it is ink and clear where it is not (got ${JSON.stringify([ink, clear])})`);
  }
  check(page.texts.length === 1 && page.texts[0].opacity === 0, `the glyph's text B is kept, invisible (got ${JSON.stringify(page.texts.map((t) => [t.text, t.opacity]))})`);
}

// ---- a glyph with its own /Resources --------------------------------------------------------------
{
  // the glyph draws an image mask named in the font's own resources (object 7); the page has no XObjects
  const image = stream("/Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 1 /ImageMask true", Uint8Array.of(0x40, 0x80));
  const page = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.001, first: 80, widths: [1000], names: ["P"], procs, resources: "/Resources << /XObject << /Im 7 0 R >> >>" }),
      content: "BT /F 10 Tf 10 10 Td (P) Tj ET",
      procs: ["1000 0 d1 1000 0 0 1000 0 0 cm /Im Do"],
      extra: [image],
    }),
  );
  check(page.pictures.length === 1 && page.pictures.length === 1 && near(page.pictures[0].x0, 10) && near(page.pictures[0].x1, 20), `a glyph draws with the font's own /Resources (pictures ${page.pictures.length})`);
}

// ---- a glyph that shows its own font is stopped and counted ---------------------------------------
{
  const page = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.001, first: 83, widths: [1000], names: ["S"], procs }),
      content: "BT /F 10 Tf 10 10 Td (S) Tj ET",
      // the glyph draws a square, then shows SS in its own font: the two inner characters are stopped
      procs: ["1000 0 d1 0 0 1000 1000 re f BT /F 1 Tf (SS) Tj ET"],
    }),
  );
  check(page.type3Glyphs === 1, `the outer glyph runs once (got ${page.type3Glyphs})`);
  check(page.skipped["Type 3 glyphs stopped (a glyph shows its own font)"] === 2, `the two inner characters are stopped and counted (skipped ${JSON.stringify(page.skipped)})`);
  check(page.paths.length === 1, `only the outer glyph's square is drawn (got ${page.paths.length})`);
}

// ---- a glyph under a soft mask is left out (its mask is not read), and its text stays visible ------
{
  const soft = (name: string, mask: string): string => `/Font << /F 3 0 R >> /ExtGState << /${name} << /SMask ${mask} >> >>`;
  const withMask = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.001, first: 65, widths: [1000], names: ["A"], procs }),
      content: "BT /F 10 Tf 10 10 Td (A) Tj ET",
      procs: ["/G1 gs 1000 0 d1 0 0 1000 1000 re f"],
      pageRes: soft("G1", "<< /S /Luminosity /G 5 0 R >>").replace("/Font << /F 3 0 R >> ", ""),
    }),
  );
  check(withMask.paths.length === 0, `a glyph painted under a soft mask is left out (paths ${withMask.paths.length})`);
  check(withMask.skipped["Type 3 glyphs under a soft mask (the mask is not read)"] === 1, `and counted (skipped ${JSON.stringify(withMask.skipped)})`);
  check(withMask.texts.length === 1 && withMask.texts[0].text === "A" && withMask.texts[0].opacity === undefined, `its text A stays visible (got ${JSON.stringify(withMask.texts.map((t) => [t.text, t.opacity]))})`);
  const noMask = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.001, first: 65, widths: [1000], names: ["A"], procs }),
      content: "BT /F 10 Tf 10 10 Td (A) Tj ET",
      procs: ["/G1 gs 1000 0 d1 0 0 1000 1000 re f"],
      pageRes: soft("G1", "/None").replace("/Font << /F 3 0 R >> ", ""),
    }),
  );
  check(noMask.paths.length === 1 && noMask.texts[0]?.opacity === 0, `a glyph under an ExtGState with /SMask /None is painted (paths ${noMask.paths.length})`);
}

// ---- invisible text draws no glyphs; a character with no procedure keeps its visible text ----------
{
  const page = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.001, first: 65, widths: [1000, 1000], names: ["A"], procs }),
      content: "BT /F 10 Tf 10 10 Td 3 Tr (A) Tj 0 Tr (B) Tj ET",
      procs: ["1000 0 d1 0 0 1000 1000 re f"],
    }),
  );
  check(page.paths.length === 0 && page.type3Glyphs === 0, `invisible text (render mode 3) draws no glyph (paths ${page.paths.length}, glyphs ${page.type3Glyphs})`);
  check(page.skipped["Type 3 characters with no glyph procedure"] === 1, `B has no procedure: counted (skipped ${JSON.stringify(page.skipped)})`);
  check(page.texts.length === 1 && page.texts[0].text === "B" && page.texts[0].opacity === undefined, `B's text stays visible when nothing paints it (got ${JSON.stringify(page.texts.map((t) => [t.text, t.opacity]))})`);
}

// ---- an empty glyph, a glyph whose drawing is left out, and a space with no procedure ------------
{
  // E draws nothing (a d0 and no path): the text is hidden, as a viewer shows nothing there
  const empty = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.001, first: 69, widths: [1000], names: ["E"], procs }),
      content: "BT /F 10 Tf 50 50 Td (E) Tj ET",
      procs: ["1000 0 d0"],
    }),
  );
  check(empty.paths.length === 0 && empty.texts.length === 1 && empty.texts[0].opacity === 0, `an empty glyph's text is hidden (got ${JSON.stringify(empty.texts.map((t) => [t.text, t.opacity]))})`);
  // I's only drawing is an inline picture with no height, which can't be decoded and is left out: its text stays visible
  const leftOut = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.001, first: 73, widths: [1000], names: ["I"], procs }),
      content: "BT /F 10 Tf 50 50 Td (I) Tj ET",
      procs: ["1000 0 0 0 1000 1000 d1 1000 0 0 1000 0 0 cm BI /IM true /W 2 /BPC 1 ID zz EI"],
    }),
  );
  check(leftOut.paths.length === 0 && leftOut.pictures.length === 0 && Object.values(leftOut.skipped).reduce((a, b) => a + b, 0) === 1, `the glyph's inline picture (no height, so its data doesn't decode) is counted as left out (skipped ${JSON.stringify(leftOut.skipped)})`);
  check(leftOut.texts.length === 1 && leftOut.texts[0].opacity === undefined, `a glyph whose drawing is left out keeps its text visible (got ${JSON.stringify(leftOut.texts.map((t) => [t.text, t.opacity]))})`);
  // A has a procedure, the space (code 32) has none: the space draws nothing and is not counted as left out
  const spaced = await pageOf(
    t3Doc({
      font: (procs) =>
        `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1000 1000] /FontMatrix [0.001 0 0 0.001 0 0] /FirstChar 32 /LastChar 65 /Widths [500 ${"0 ".repeat(32)}1000] /Encoding << /Type /Encoding /Differences [32 /space 65 /A] >> /CharProcs << /A ${procs[0]} 0 R >> >>`,
      content: "BT /F 10 Tf 50 50 Td (A A) Tj ET",
      procs: ["1000 0 d1 0 0 1000 1000 re f"],
    }),
  );
  check(spaced.paths.length === 2, `the two As paint two squares (got ${spaced.paths.length})`);
  check(spaced.skipped["Type 3 characters with no glyph procedure"] === undefined, `a space with no procedure is not counted as left out (skipped ${JSON.stringify(spaced.skipped)})`);
  check(spaced.texts.length === 1 && spaced.texts[0].opacity === 0, `the text "A A" is hidden behind its glyphs (got ${JSON.stringify(spaced.texts.map((t) => [t.text, t.opacity]))})`);
}

// ---- the cap on a page's glyphs --------------------------------------------------------------------
{
  const shown = MAX_TYPE3_GLYPHS + 5;
  // a zero width, so every glyph is drawn at the same place on the page
  const page = await pageOf(
    t3Doc({
      font: (procs) => type3Font({ matrix: 0.001, first: 88, widths: [0], names: ["X"], procs }),
      content: `BT /F 1 Tf 0 0 Td (${"X".repeat(shown)}) Tj ET`,
      procs: ["1000 0 d1 0 0 10 10 re f"],
    }),
  );
  check(page.type3Glyphs === MAX_TYPE3_GLYPHS, `a page runs at most ${MAX_TYPE3_GLYPHS} glyph procedures (got ${page.type3Glyphs})`);
  check(page.skipped["Type 3 glyphs past the page's cap"] === 5, `the 5 characters past the cap are counted (skipped ${JSON.stringify(page.skipped)})`);
  check(page.paths.length === MAX_TYPE3_GLYPHS, `each glyph run draws its square (got ${page.paths.length})`);
}

// ---- real public files: one row per file named in PDF_TYPE3_LIST --------------------------------
const list = process.env.PDF_TYPE3_LIST;
if (list) {
  const files = readFileSync(list, "utf8").split("\n").filter((l) => l.trim() !== "");
  for (const path of files) {
    const name = path.split("/version-samples/pdf/")[1] ?? path;
    try {
      const bytes = new Uint8Array(readFileSync(path));
      const version = /%PDF-(\d\.\d)/.exec(new TextDecoder().decode(bytes.subarray(0, 16)))?.[1] ?? "?";
      const page = await pageOf(bytes);
      const visible = page.texts.filter((t) => t.opacity !== 0).length;
      console.log(`row ${name} v${version} paths ${page.paths.length} texts ${page.texts.length} (visible ${visible}) pictures ${page.pictures.length} glyphs ${page.type3Glyphs} skipped ${JSON.stringify(page.skipped)}`);
    } catch (err) {
      console.log(`row ${name} refused: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
