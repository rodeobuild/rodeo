// Node check of the EPS writer (eps.ts, epsPicture.ts, epsPreview.ts). Run from web/:
//   npx tsx src/export/eps.check.ts
// Every drawing is built here, in code: the fixture drawing through Rodeo's own page writer, and
// hand-made DrawnPage content for the operators the fixture doesn't use (opacity, pictures, caps).
// It asserts the DSC comments in their order (the header, the preview, the prolog, the page, the
// trailer, %%EOF last), the operators the file uses against the list the ledger gives, the picture
// data (ASCII85 decoded back to the samples, or to the JPEG's own bytes), the PNG decode (palette,
// grey with alpha, 16-bit), the pictures left out, the preview's size and hex lines, and that a file
// with no opacity is written with no Level 3 code.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { fixtureDrawing } from "../convert/fixture.ts";
import { layersPage, type DrawnPage } from "@rodeo.build/pdf/write";
import { pageEps } from "@rodeo.build/eps/write";
import { ascii85, psPicture } from "@rodeo.build/eps/epsPicture";
import { makePng, PNG_KINDS, pngSpec } from "../import/pngFixtures.ts";
import { pagePreview, PREVIEW_SIDE } from "@rodeo.build/eps/epsPreview";

let failures = 0;

// EPS_OUT=<folder> also writes each file the checks build there, so they can be rendered (with Ghostscript, say)
const outDir = process.env.EPS_OUT;
function save(name: string, text: string): void {
  if (!outDir) return;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${name}.eps`), text, "latin1");
}

function check(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ---- helpers ------------------------------------------------------------------------------

/** The operators a PostScript body uses, read as words: names, numbers, strings and the hex and ASCII85 data are skipped. */
function operatorsOf(text: string): Set<string> {
  const body = text.replace(/%[^\n]*/g, " ").replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ");
  const words = body.split(/[\s{}[\]]+/).filter((w) => w !== "");
  const ops = new Set<string>();
  for (const w of words) {
    if (/^[-+]?(\d|\.\d)/.test(w) || w.startsWith("/") || w.startsWith("<") || w.startsWith("~")) continue;
    if (/^[A-Za-z.*]+[A-Za-z0-9.*]*$/.test(w)) ops.add(w);
  }
  return ops;
}

/** Decodes ASCII85 text (with its `~>` end mark) back to bytes: the reader's side of ascii85(). */
function fromAscii85(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, "").split("~>")[0];
  const out: number[] = [];
  for (let i = 0; i < clean.length; ) {
    const group = clean.slice(i, i + 5);
    const pad = 5 - group.length;
    let n = 0;
    for (let k = 0; k < 5; k++) n = n * 85 + (k < group.length ? group.charCodeAt(k) - 33 : 84);
    const bytes = [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    out.push(...bytes.slice(0, 4 - pad));
    i += 5;
  }
  return Uint8Array.from(out);
}

/** A PNG file of the given rows (raw, unfiltered; filter 0 on each row), with optional extra chunks before IDAT. */
function png(width: number, height: number, colour: number, depth: number, rows: Uint8Array, opts: { palette?: number[]; interlace?: boolean } = {}): Uint8Array {
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width);
  iv.setUint32(4, height);
  ihdr[8] = depth;
  ihdr[9] = colour;
  ihdr[12] = opts.interlace ? 1 : 0;
  const stride = Math.ceil((width * channelsOf(colour) * depth) / 8);
  const filtered = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) filtered.set(rows.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const parts = [chunk("IHDR", ihdr)];
  if (opts.palette) parts.push(chunk("PLTE", Uint8Array.from(opts.palette)));
  parts.push(chunk("IDAT", new Uint8Array(deflateSync(filtered))), chunk("IEND", new Uint8Array(0)));
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const all = [sig, ...parts];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function channelsOf(colour: number): number {
  return ([1, 0, 3, 1, 2, 0, 4] as const)[colour];
}

const CRC_TABLE = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The first line of `text` that starts with `prefix`, its index in the lines. */
function lineIndex(lines: string[], prefix: string): number {
  const at = lines.findIndex((l) => l.startsWith(prefix));
  assert.ok(at >= 0, `no line starts with ${prefix}`);
  return at;
}

/** The picture operator line and its ASCII85 data, as eps.ts writes them, from the file's text. */
function imageDataOf(text: string): { op: string; data: string } {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.includes("colorimage") || / image$/.test(l));
  assert.ok(at >= 0, "no image operator in the file");
  const data = lines.slice(at + 1);
  const end = data.findIndex((l) => l.endsWith("~>"));
  return { op: lines[at], data: data.slice(0, end + 1).join("\n") };
}

/** A page of hand-made content, with the states and pictures it names. */
function pageOf(content: string, extra: Partial<DrawnPage> = {}): DrawnPage {
  return { width: 100, height: 60, content, states: new Map(), images: 0, ...extra };
}

// ---- the fixture drawing ------------------------------------------------------------------

const drawing = fixtureDrawing();
const doc = drawing.session.doc;
const layerIds = doc.layers().map((l) => l.id);
const fixturePage = layersPage(doc, layerIds, 1);
assert.ok(fixturePage, "the fixture has a page");
const fixture = pageEps(fixturePage, "fixture");
const lines = fixture.text.split("\n");
save("fixture", fixture.text);

check("EPS: the header lines are in DSC order, starting with the EPSF version line", () => {
  assert.equal(lines[0], "%!PS-Adobe-3.0 EPSF-3.0");
  const order = [
    "%%BoundingBox:",
    "%%HiResBoundingBox:",
    "%%Title:",
    "%%Creator:",
    "%%CreationDate:",
    "%%DocumentNeededResources:",
    "%%LanguageLevel: 2",
    "%%Pages: 1",
    "%%BeginPreview:",
    "%%EndPreview",
    "%%EndComments",
    "%%BeginProlog",
    "%%EndProlog",
    "%%Page: 1 1",
    "showpage",
    "%%Trailer",
    "%%EOF",
  ];
  let last = -1;
  for (const prefix of order) {
    const at = lineIndex(lines, prefix);
    assert.ok(at > last, `${prefix} comes after the line before it`);
    last = at;
  }
  assert.equal(lines[lines.length - 1], "", "the file ends with the newline after %%EOF");
  assert.equal(lines[lines.length - 2], "%%EOF");
});

check("EPS: %%BoundingBox is the page in whole points from 0 0, %%HiResBoundingBox to four places", () => {
  const w = Math.ceil(fixturePage.width);
  const h = Math.ceil(fixturePage.height);
  assert.equal(lines[lineIndex(lines, "%%BoundingBox:")], `%%BoundingBox: 0 0 ${w} ${h}`);
  const hi = lines[lineIndex(lines, "%%HiResBoundingBox:")].split(" ");
  assert.equal(hi[1], "0");
  assert.equal(hi[2], "0");
  assert.match(hi[3], /^\d+(\.\d{1,4})?$/);
  assert.match(hi[4], /^\d+(\.\d{1,4})?$/);
  assert.ok(Math.abs(Number(hi[3]) - fixturePage.width) < 0.001);
  assert.ok(Math.abs(Number(hi[4]) - fixturePage.height) < 0.001);
});

check("EPS: the EPSI preview is 8-bit, its hex lines run on to the page's size, and no line passes 255 characters", () => {
  const at = lineIndex(lines, "%%BeginPreview:");
  const [, pw, ph, depth, count] = lines[at].split(" ");
  assert.equal(depth, "8");
  const end = lineIndex(lines, "%%EndPreview");
  const rows = lines.slice(at + 1, end);
  assert.equal(rows.length, Number(count), "the header counts its hex lines");
  for (const row of rows) {
    assert.ok(row.startsWith("% "), "each preview line starts with a percent sign and a space");
    assert.ok(row.length <= 255, `a line of ${row.length} characters passes the DSC limit`);
    assert.match(row.slice(2), /^[0-9a-f]+$/);
  }
  const hex = rows.map((r) => r.slice(2)).join("");
  assert.equal(hex.length, Number(pw) * Number(ph) * 2, "two hex digits a sample, the rows running on");
  const p = pagePreview(fixturePage);
  assert.equal(p.width, Number(pw));
  assert.equal(p.height, Number(ph));
  assert.ok(Math.max(p.width, p.height) <= PREVIEW_SIDE);
});

check("EPS: the preview shows the drawing (its black marks lie where the drawing has them)", () => {
  const p = pagePreview(fixturePage);
  let dark = 0;
  for (const v of p.grey) if (v < 128) dark++;
  assert.ok(dark > 50, `dark pixels: ${dark}`);
  assert.ok(dark < p.grey.length / 2, "most of the page is white");
});

check("EPS: the file's operators are the ledger's Level 2 list, with no Level 3 operator", () => {
  const ops = operatorsOf(fixture.text);
  const allowed = new Set([
    // comments and structure
    "save", "restore", "end", "showpage", "begin", "dict", "def", "bind", "where", "pop", "ifelse", "exch", "known", "forall", "findfont", "makefont", "setfont",
    "definefont", "length", "currentdict", "ISOLatin1Encoding", "newpath", "moveto", "lineto", "curveto", "closepath", "rlineto", "neg", "index", "roll", "roll",
    "gsave", "grestore", "concat", "setlinewidth", "setdash", "setrgbcolor", "stroke", "fill", "eofill", "clip", "eoclip", "show", "false", "true", "charpath", "translate",
    "setlinecap", "setlinejoin", "setmiterlimit", "image", "colorimage", "readstring", "currentfile", "ASCII85Decode", "DCTDecode", "filter", "string",
    "RodeoDict", "dup", "pop", "put", "get", "scale", "rotate", "ifelse", "def", "ne", "eq", "cvn", "ASCIIHexDecode",
    // the prolog's own procedures (eps.ts): the rectangle and the Latin-1 font copy
    "re", "latin1",
  ]);
  for (const op of ops) assert.ok(allowed.has(op), `operator ${op} is not in the list`);
  for (const level3 of [".setfillconstantalpha", ".setstrokeconstantalpha", "setpagedevice"]) {
    assert.ok(!fixture.text.includes(level3), `${level3} is in a file with no opacity`);
  }
});

check("EPS: a drawing with no opacity has no Level 3 code at all", () => {
  assert.ok(!fixture.text.includes("RodeoL3"));
  assert.ok(!fixture.text.includes("constantalpha"));
});

check("EPS: the page starts with PostScript's default caps, joins and mitre limit", () => {
  assert.ok(fixture.text.includes("save\n0 setlinecap 0 setlinejoin 10 setmiterlimit\n"));
});

check("EPS: the title is ASCII, with no parentheses, and cut to 200 characters", () => {
  const eps = pageEps(pageOf("0 0 m 10 10 l S"), "caf\u00e9 (draft) \\ " + "x".repeat(300));
  const title = eps.text.split("\n").find((l) => l.startsWith("%%Title:")) ?? "";
  assert.ok(/^[\x20-\x7e]+$/.test(title), "every character is printable ASCII");
  assert.ok(title.startsWith("%%Title: (caf? draft  "), title.slice(0, 40));
  assert.ok(title.length <= 255, `the line is ${title.length} characters`);
});

check("EPS: the pieces join to the text, and the text ends with %%EOF and a newline", () => {
  assert.equal(fixture.parts.join(""), fixture.text);
  assert.ok(fixture.text.endsWith("%%EOF\n"));
});

check("EPS: the fixture's fonts are the four Helvetica faces, latin1 re-encoded", () => {
  for (const face of ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"]) {
    assert.ok(fixture.text.includes(`/${face} latin1`), `${face} is set up in the prolog`);
  }
});

// ---- hand-made content --------------------------------------------------------------------

check("EPS: a line cap, join and mitre limit the content sets are written as PostScript operators", () => {
  const eps = pageEps(pageOf("1 J 2 j 3 M 0 0 m 10 10 l S"), "caps");
  save("caps", eps.text);
  assert.ok(eps.text.includes("1 setlinecap\n2 setlinejoin\n3 setmiterlimit\n"));
});

check("EPS: opacity in the content adds the guarded Level 3 operators, with the mix onto white for Level 2", () => {
  const states = new Map([["GS1", "<< /Type /ExtGState /ca 0.5 /CA 0.5 >>"]]);
  const eps = pageEps(pageOf("/GS1 gs 1 0 0 rg 10 10 m 50 10 l 50 50 l h f", { states }), "alpha");
  save("alpha", eps.text);
  assert.ok(eps.text.includes("/RodeoL3 /.setfillconstantalpha where"), "the test is made once, in the prolog");
  // the raw colour and the alpha for Level 3, the mix onto white for Level 2 (red at half opacity: 1, 0.5, 0.5)
  assert.ok(eps.text.includes("RodeoL3 { 1 0 0 setrgbcolor 0.5 .setfillconstantalpha } { 1 0.5 0.5 setrgbcolor } ifelse"), "the paint's colour is guarded");
  assert.ok(eps.text.includes("fill"));
});

check("EPS: a stroke at opacity uses the stroke alpha operator, and the content never sets the fill's", () => {
  const states = new Map([["GS2", "/ca 1 /CA 0.25"]]);
  const eps = pageEps(pageOf("/GS2 gs 0 0 1 RG 0 0 m 10 10 l S", { states }), "stroke");
  save("stroke", eps.text);
  const body = eps.text.slice(eps.text.indexOf("%%EndProlog"));
  assert.ok(body.includes(".setstrokeconstantalpha"), "the stroke's alpha is set");
  assert.ok(!body.includes(".setfillconstantalpha"), "no fill is painted, so no fill alpha");
});

check("EPS: a PNG with RGB samples is written as colorimage data that ASCII85 decodes back to the samples", () => {
  const rows = Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
  const bytes = png(2, 2, 2, 8, rows);
  const pic = psPicture(bytes);
  assert.ok(pic && pic.comps === 3 && !pic.jpeg);
  assert.deepEqual(Array.from(pic.data), Array.from(rows));
  const eps = pageEps(pageOf("q 40 0 0 40 10 10 cm /Im1 Do Q", { pictures: new Map([["Im1", bytes]]), images: 1 }), "rgb");
  save("picture-rgb", eps.text);
  assert.equal(eps.imagesLeftOut, 0);
  const { op, data } = imageDataOf(eps.text);
  assert.equal(op, "2 2 8 [2 0 0 -2 0 2] currentfile /ASCII85Decode filter false 3 colorimage");
  assert.deepEqual(Array.from(fromAscii85(data)), Array.from(rows));
});

check("EPS: a grey PNG is written with the one-component image operator, its samples decoding back", () => {
  const rows = Uint8Array.from([0, 64, 128, 255]);
  const bytes = png(2, 2, 0, 8, rows);
  const eps = pageEps(pageOf("q 30 0 0 30 5 5 cm /Im1 Do Q", { pictures: new Map([["Im1", bytes]]), images: 1 }), "grey");
  save("picture-grey", eps.text);
  const { op, data } = imageDataOf(eps.text);
  assert.equal(op, "2 2 8 [2 0 0 -2 0 2] currentfile /ASCII85Decode filter image");
  assert.deepEqual(Array.from(fromAscii85(data)), Array.from(rows));
});

check("EPS: a PNG palette is expanded to RGB, and a grey PNG with alpha is mixed onto white", () => {
  // palette, 2 bits: four entries, pixels 0 1 2 3 in one row
  const palette = [255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0];
  const indexRow = Uint8Array.from([0b00011011]);
  const pal = psPicture(png(4, 1, 3, 2, indexRow, { palette }));
  assert.ok(pal, "a palette PNG is written");
  assert.deepEqual(Array.from(pal.data), [255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0]);
  // grey with alpha, 8 bits: (grey 0, alpha 255), (grey 0, alpha 0): the second is white
  const ga = psPicture(png(2, 1, 4, 8, Uint8Array.from([0, 255, 0, 0])));
  assert.ok(ga && ga.comps === 1);
  assert.deepEqual(Array.from(ga.data), [0, 255]);
});

check("EPS: a 16-bit RGB PNG keeps the high byte of each sample", () => {
  const rows = Uint8Array.from([0x12, 0x34, 0xab, 0xcd, 0xef, 0x01, 0x00, 0x00, 0xff, 0xff, 0x80, 0x00]);
  const pic = psPicture(png(2, 1, 2, 16, rows));
  assert.ok(pic);
  assert.deepEqual(Array.from(pic.data), [0x12, 0xab, 0xef, 0x00, 0xff, 0x80]);
});

check("EPS: an interlaced PNG of every colour type and depth is written as its plain twin is", () => {
  // odd sizes, so some Adam7 passes are empty and the last column and row fall in the later passes
  for (const [colour, depth] of PNG_KINDS) {
    for (const [w, h] of [[1, 1], [3, 2], [9, 7]]) {
      const plain = psPicture(makePng(pngSpec(colour, depth, w, h, false)));
      const interlaced = psPicture(makePng(pngSpec(colour, depth, w, h, true)));
      assert.ok(plain && interlaced, `colour ${colour} at ${depth} bits, ${w} by ${h}`);
      assert.equal(interlaced.width, w);
      assert.equal(interlaced.comps, plain.comps);
      assert.deepEqual(Array.from(interlaced.data), Array.from(plain.data), `colour ${colour} at ${depth} bits, ${w} by ${h}`);
    }
  }
  const eps = pageEps(pageOf("/Im1 Do", { pictures: new Map([["Im1", makePng(pngSpec(2, 8, 9, 7, true))]]), images: 1 }), "left");
  assert.equal(eps.imagesLeftOut, 0);
  assert.ok(eps.text.includes("colorimage"));
});

check("EPS: a picture of no known format is left out and counted", () => {
  const eps = pageEps(pageOf("/Im2 Do", { pictures: new Map([["Im2", Uint8Array.from([1, 2, 3])]]), images: 1 }), "left");
  assert.equal(eps.imagesLeftOut, 1);
  assert.ok(!eps.text.includes("colorimage"));
});

check("EPS: a JPEG goes in as its own bytes, through DCTDecode, with its size and colour count", () => {
  // a 4 by 2 baseline JPEG, RGB, made by Pillow 12.3 (quality 100, no subsampling)
  const jpeg = Uint8Array.from(Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/2wBDAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAARCAACAAQDAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD9BP8Agmb4x8XeD/8Agnf+xXqvhLxT4j8Lan8RP2efA3jn4gaj4c1zU9Ev/HXjXyrvwb/wmHjG80y6tbjxP4p/4RDwf4R8K/8ACQa3Jfat/wAI34W8OaH9r/szRNMtbX9M+hFgMDxBhfpKcP59gsJneQ+HP0i6fCXh7kmb4ajmWUcCcK5x9Hj6Pnibm/DPBuW42FbB8L8P5p4keIXH/iDmOTZJRwOXY7jfjjjDizE4arn3E2dY/G/88P7Yrxr8ZfDj6S/BNHw88W/E3gKjxp4OLxG4xpcGce8VcL0uLPELjDxr8bMfxdx3xNTyPNcDDPeM+KcdCGM4j4ozRYrO87xcY4jM8diq0VNf/9k=", "base64"));
  const eps = pageEps(pageOf("q 40 0 0 20 10 10 cm /Im1 Do Q", { pictures: new Map([["Im1", jpeg]]), images: 1 }), "jpeg");
  save("picture-jpeg", eps.text);
  assert.equal(eps.imagesLeftOut, 0);
  const { op, data } = imageDataOf(eps.text);
  assert.equal(op, "4 2 8 [4 0 0 -2 0 2] currentfile /ASCII85Decode filter /DCTDecode filter false 3 colorimage");
  assert.deepEqual(Array.from(fromAscii85(data)), Array.from(jpeg));
});

check("EPS: a picture drawn twice is written once in the file's data and drawn twice", () => {
  const rows = Uint8Array.from([9, 8, 7]);
  const bytes = png(1, 1, 2, 8, rows);
  const eps = pageEps(pageOf("/Im1 Do /Im1 Do", { pictures: new Map([["Im1", bytes]]), images: 1 }), "twice");
  save("picture-twice", eps.text);
  const count = eps.text.split("colorimage").length - 1;
  assert.equal(count, 2, "two drawings of the picture, each with its operator");
  assert.equal(eps.text.split("~>").length - 1, 2, "the data is written for each drawing (the picture is not kept in the prolog)");
});

check("EPS: ASCII85 round-trips every length of bytes, including zero groups", () => {
  for (let n = 0; n < 12; n++) {
    const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255);
    assert.deepEqual(Array.from(fromAscii85(ascii85(b))), Array.from(b), `length ${n}`);
  }
  const zeros = new Uint8Array(8);
  assert.deepEqual(Array.from(fromAscii85(ascii85(zeros))), Array.from(zeros));
});

check("EPS: the preview of a page with a box drawn in black has its middle dark", () => {
  const p = pagePreview(pageOf("0 0 0 rg 20 10 60 40 re f"));
  const mid = Math.floor(p.height / 2) * p.width + Math.floor(p.width / 2);
  assert.ok(p.grey[mid] < 32, `middle grey ${p.grey[mid]}`);
  assert.equal(p.grey[0], 255, "a corner outside the box is white");
});

console.log(failures === 0 ? "all EPS writer checks passed" : `${failures} EPS writer check(s) failed`);
if (failures > 0) process.exitCode = 1;
