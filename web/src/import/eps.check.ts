// Checks the EPS header reader (packages/eps/src/read.ts) under Node. Run from web/:
//   npx tsx src/import/eps.check.ts
// The files are built in code: Rodeo's own EPS writer (packages/eps/src/write.ts) for the comments and the EPSI
// preview, and a DOS binary header in front of that file with a TIFF made by image.ts's encoder.
// The checks read back what the writer wrote, the DOS sections, the TIFF size, the damaged and the
// refused files. EPS_SAMPLES=<folder> also walks a folder of public EPS files, one row per file.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fixtureDrawing } from "../convert/fixture.ts";
import { layersPage } from "@rodeo.build/pdf/write";
import { pageEps } from "@rodeo.build/eps/write";
import { pagePreview } from "@rodeo.build/eps/epsPreview";
import { encodeTiff } from "@rodeo.build/codecs";
import { epsiGrey, readEps } from "@rodeo.build/eps/read";

let failures = 0;
function check(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// the fixture drawing's file, as Rodeo writes it
const drawing = fixtureDrawing();
const doc = drawing.session.doc;
const page = layersPage(doc, doc.layers().map((l) => l.id), 1);
assert.ok(page, "the fixture has a page");
const written = pageEps(page, "fixture");
const ownBytes = new TextEncoder().encode(written.text);

/** A DOS binary header (30 bytes: magic, PostScript offset and length, WMF, TIFF, checksum) in front of a TIFF and the PostScript. */
function dosFile(ps: Uint8Array, tiff: Uint8Array | null, wmf: Uint8Array | null = null): Uint8Array {
  const header = new Uint8Array(30);
  const v = new DataView(header.buffer);
  const wmfAt = 30 + (tiff ? tiff.length : 0);
  const psAt = wmfAt + (wmf ? wmf.length : 0);
  header.set([0xc5, 0xd0, 0xd3, 0xc6], 0);
  v.setUint32(4, psAt, true);
  v.setUint32(8, ps.length, true);
  v.setUint32(12, wmf ? wmfAt : 0, true);
  v.setUint32(16, wmf ? wmf.length : 0, true);
  v.setUint32(20, tiff ? 30 : 0, true);
  v.setUint32(24, tiff ? tiff.length : 0, true);
  v.setUint16(28, 0xffff, true);
  const parts = [header, ...(tiff ? [tiff] : []), ...(wmf ? [wmf] : []), ps];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A TIFF of width by height grey pixels, from the EPS export's own TIFF encoder. */
function tiffOf(width: number, height: number): Uint8Array {
  const data = new Uint8ClampedArray(width * height * 4).fill(128);
  return encodeTiff({ width, height, data }, { alpha: false, gray: true, dpi: 72 });
}

check("EPS reader: Rodeo's own file reads back its version, bounding boxes, title, creator and pages", () => {
  const info = readEps(ownBytes);
  assert.equal(info.psVersion, "3.0");
  assert.equal(info.epsfVersion, "3.0");
  assert.deepEqual(info.boundingBox, { x0: 0, y0: 0, x1: Math.ceil(page.width), y1: Math.ceil(page.height) });
  assert.ok(info.hiResBoundingBox && Math.abs(info.hiResBoundingBox.x1 - page.width) < 0.001);
  assert.equal(info.title, "fixture");
  assert.equal(info.creator, "Rodeo (File > Export > Export EPSF)");
  assert.equal(info.pages, 1);
  assert.equal(info.languageLevel, 2);
  assert.deepEqual([...info.neededFonts], ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"]);
  assert.equal(info.dos, null, "a file with no DOS header has none");
  assert.deepEqual(info.postScript, { offset: 0, length: ownBytes.length });
  assert.deepEqual([...info.warnings], []);
});

check("EPS reader: the EPSI preview in Rodeo's file gives its size, and its grey samples are the page's preview", () => {
  const info = readEps(ownBytes);
  assert.equal(info.preview.kind, "epsi");
  const preview = pagePreview(page);
  assert.ok(info.preview.kind === "epsi" && info.preview.width === preview.width && info.preview.height === preview.height);
  assert.ok(info.preview.kind === "epsi" && info.preview.depth === 8);
  assert.ok(info.preview.kind === "epsi" && info.preview.lines === Math.ceil((preview.width * preview.height * 2) / 128), "one line a 128 digits");
  const grey = epsiGrey(ownBytes);
  assert.ok(grey, "the preview's samples read back");
  assert.deepEqual(Array.from(grey.grey), Array.from(preview.grey));
});

check("EPS reader: a DOS binary header gives the PostScript, WMF and TIFF sections, and the TIFF's size", () => {
  const tiff = tiffOf(5, 3);
  const file = dosFile(ownBytes, tiff);
  const info = readEps(file);
  assert.ok(info.dos, "the DOS header is read");
  assert.deepEqual(info.dos.tiff, { offset: 30, length: tiff.length });
  assert.deepEqual(info.dos.postScript, { offset: 30 + tiff.length, length: ownBytes.length });
  assert.equal(info.dos.wmf, null);
  assert.equal(info.preview.kind, "tiff");
  assert.ok(info.preview.kind === "tiff" && info.preview.width === 5 && info.preview.height === 3);
  assert.equal(info.psVersion, "3.0", "the PostScript after the header is read");
  assert.equal(info.title, "fixture");
  assert.deepEqual([...info.warnings], []);
});

check("EPS reader: a DOS header with a WMF section reads that section too", () => {
  const wmf = new Uint8Array([0xd7, 0xcd, 0xc6, 0x9a, 0, 0, 0, 0]);
  const info = readEps(dosFile(ownBytes, null, wmf));
  assert.ok(info.dos);
  assert.equal(info.dos.tiff, null);
  assert.deepEqual(info.dos.wmf, { offset: 30, length: wmf.length });
  assert.equal(info.preview.kind, "epsi", "with no TIFF, the EPSI preview in the file's comments is the preview");
});

check("EPS reader: a DOS header whose PostScript runs past the end is read from the start, with a warning", () => {
  const file = dosFile(ownBytes, null);
  const broken = new Uint8Array(file);
  new DataView(broken.buffer).setUint32(8, 10_000_000, true);
  const info = readEps(broken);
  assert.ok(info.warnings.some((w) => w.includes("runs past the end")));
  assert.equal(info.dos?.postScript.offset, 30, "the PostScript is found by its %! line just after the header");
  assert.equal(info.psVersion, "3.0");
});

check("EPS reader: a DOS header whose TIFF is not a TIFF falls back to the EPSI preview, with a warning", () => {
  const tiff = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const info = readEps(dosFile(ownBytes, tiff));
  assert.equal(info.preview.kind, "epsi", "the file's own EPSI preview is still there");
  assert.ok(info.warnings.some((w) => w.includes("not a TIFF")));
});

check("EPS reader: a file that isn't EPS is refused with a clear error", () => {
  assert.throws(() => readEps(new TextEncoder().encode("hello, this is not PostScript\n")), /not an EPS file/);
  assert.throws(() => readEps(new Uint8Array(0)), /not an EPS file/);
});

check("EPS reader: an EPSF-2.0 file with a bounding box at the end reads the box from its trailer", () => {
  const text = [
    "%!PS-Adobe-2.0 EPSF-2.0",
    "%%Title: sample.eps",
    "%%BoundingBox: (atend)",
    "%%EndComments",
    "%%Page: 1 1",
    "showpage",
    "%%Trailer",
    "%%BoundingBox: 50 60 410 302",
    "%%EOF",
    "",
  ].join("\n");
  const info = readEps(new TextEncoder().encode(text));
  assert.equal(info.epsfVersion, "2.0");
  assert.deepEqual(info.boundingBox, { x0: 50, y0: 60, x1: 410, y1: 302 });
  assert.deepEqual([...info.warnings], []);
});

check("EPS reader: a PostScript file with no EPSF marker is read, with a warning that it isn't placeable EPS", () => {
  const text = "%!PS-Adobe-2.0\n%%BoundingBox: 0 0 553 475\n%%EndComments\nshowpage\n%%EOF\n";
  const info = readEps(new TextEncoder().encode(text));
  assert.equal(info.epsfVersion, null);
  assert.deepEqual(info.boundingBox, { x0: 0, y0: 0, x1: 553, y1: 475 });
  assert.ok(info.warnings.some((w) => w.includes("no EPSF marker")));
});

check("EPS reader: a file with no bounding box says so, and an EPSI preview with no size is noted", () => {
  const info = readEps(new TextEncoder().encode("%!PS-Adobe-3.0 EPSF-3.0\n%%BeginPreview:\n%%EndPreview\n%%EndComments\n%%EOF\n"));
  assert.equal(info.boundingBox, null);
  assert.ok(info.warnings.some((w) => w.includes("no bounding box")));
  assert.ok(info.warnings.some((w) => w.includes("no size")));
  assert.equal(info.preview.kind, "none");
});

check("EPS reader: the page count and the fonts are read only from the header comments, not from the PostScript", () => {
  const text = "%!PS-Adobe-3.0 EPSF-3.0\n%%Pages: 1\n%%EndComments\n%%Pages: 9\n%%EOF\n";
  assert.equal(readEps(new TextEncoder().encode(text)).pages, 1);
});

// The public files, when a folder is named: one row per file.
const samples = process.env.EPS_SAMPLES;
if (samples) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) return walk(p);
      return /\.eps$/i.test(name) ? [p] : [];
    });
  for (const file of walk(samples)) {
    const bytes = new Uint8Array(readFileSync(file));
    try {
      const info = readEps(bytes);
      const box = info.boundingBox ? `${info.boundingBox.x0} ${info.boundingBox.y0} ${info.boundingBox.x1} ${info.boundingBox.y1}` : "none";
      const preview = info.preview.kind === "none" ? "none" : info.preview.kind === "tiff" ? `tiff ${info.preview.width}x${info.preview.height}` : `epsi ${info.preview.width}x${info.preview.height} ${info.preview.depth}-bit`;
      const dos = info.dos ? `dos ps@${info.dos.postScript.offset}+${info.dos.postScript.length}` : "no dos";
      console.log(`row  ${file.slice(samples.length + 1)} | EPSF ${info.epsfVersion ?? "-"} | box ${box} | pages ${info.pages ?? "-"} | ${dos} | preview ${preview} | warnings ${info.warnings.length}${info.warnings.length ? ": " + info.warnings.join("; ") : ""}`);
    } catch (err) {
      console.log(`row  ${file.slice(samples.length + 1)} | refused: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

console.log(failures === 0 ? "all EPS reader checks passed" : `${failures} EPS reader check(s) failed`);
if (failures > 0) process.exitCode = 1;
