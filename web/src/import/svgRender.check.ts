// Compares the SVG reader with a renderer: each file is drawn twice, once by rsvg-convert as it is written, and once
// as Rodeo reads it, written back through Rodeo's own SVG writer (the converter's read, then exportSvg) and drawn by
// rsvg-convert too. Both pictures are put in the reader's frame (millimetres, y up from the viewBox's bottom, the frame
// the reader's entities use), and their ink (the pixels with alpha of 128 or more) is compared: the four edges of the
// ink's bounding box in millimetres, and the overlap of the two inks (intersection over union) on a grid of 4 pixels
// a millimetre. Built-in shapes run with no environment variables; SVG_SAMPLES=<folder> walks a folder (e.g. the resvg
// suite) and prints one row per file and a line per family, and does not fail. Needs rsvg-convert (skipped if absent).
// Run from web/:
//   npx tsx src/import/svgRender.check.ts
//   SVG_SAMPLES=/path/to/resvg npx tsx src/import/svgRender.check.ts

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { inflateSync } from "node:zlib";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { placeDxf } from "../convert/place.ts";
import { exportSvg } from "@rodeo.build/svg/write";
import { parseSvgReport } from "@rodeo.build/svg/read";

const RSVG = ["/opt/homebrew/bin/rsvg-convert", "/usr/local/bin/rsvg-convert"].find((p) => existsSync(p)) ?? "rsvg-convert";
/** Pixels per millimetre of the grid the inks are compared on. */
const PER_MM = 4;

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

interface Mask {
  w: number;
  h: number;
  /** 1 where the coverage is half or more (the ink's outline) */
  ink: Uint8Array;
  /** the coverage of each pixel, 0 (none) to 1 (full) */
  cov: Float32Array;
}

/** A PNG of 8-bit RGB or RGBA (rsvg-convert writes either): its size and its unfiltered channels, per pixel. */
function decodePixels(file: Uint8Array): { w: number; h: number; bpp: number; px: Uint8Array } {
  const buf = Buffer.from(file);
  let w = 0;
  let h = 0;
  let colour = 6;
  const idat: Buffer[] = [];
  for (let p = 8; p + 8 <= buf.length; ) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString("latin1", p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      if (data[8] !== 8 || (data[9] !== 6 && data[9] !== 2)) throw new Error(`a PNG of depth ${data[8]} and colour ${data[9]}, not 8-bit RGB or RGBA`);
      colour = data[9];
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = colour === 6 ? 4 : 3;
  const stride = w * bpp;
  const out = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0;
      let pred = 0;
      if (f === 1) pred = a;
      else if (f === 2) pred = b;
      else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - b);
        const pc = Math.abs(pp - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = (v + pred) & 255;
    }
  }
  return { w, h, bpp, px: out };
}

/**
 * Draws an SVG file at w by h pixels with rsvg-convert, twice: over white and over black. A pixel's coverage is then
 * 1 minus the difference of the two (white minus black is the part not covered), whatever form rsvg writes, so the
 * ink is the covered pixels (coverage of one half or more).
 */
function render(dir: string, svgText: string, w: number, h: number): Mask {
  const svgPath = join(dir, "in.svg");
  writeFileSync(svgPath, svgText);
  const draw = (bg: string): { w: number; h: number; bpp: number; px: Uint8Array } => {
    const pngPath = join(dir, `out-${bg}.png`);
    execFileSync(RSVG, ["-w", String(w), "-h", String(h), "-b", bg, "-f", "png", "-o", pngPath, svgPath], { stdio: "pipe" });
    return decodePixels(readFileSync(pngPath));
  };
  const white = draw("white");
  const black = draw("black");
  const ink = new Uint8Array(white.w * white.h);
  const cov = new Float32Array(white.w * white.h);
  for (let i = 0; i < white.w * white.h; i++) {
    let diff = 0;
    for (let k = 0; k < 3; k++) diff += white.px[i * white.bpp + k] - black.px[i * black.bpp + k];
    const coverage = Math.min(1, Math.max(0, 1 - diff / (3 * 255)));
    cov[i] = coverage;
    ink[i] = coverage >= 0.5 ? 1 : 0;
  }
  return { w: white.w, h: white.h, ink, cov };
}

/** The ink's bounding box in pixels, end exclusive; null when nothing is drawn. */
function inkBox(m: Mask): { c0: number; r0: number; c1: number; r1: number } | null {
  let c0 = m.w, r0 = m.h, c1 = -1, r1 = -1;
  for (let r = 0; r < m.h; r++)
    for (let c = 0; c < m.w; c++)
      if (m.ink[r * m.w + c]) {
        if (c < c0) c0 = c;
        if (c > c1) c1 = c;
        if (r < r0) r0 = r;
        if (r > r1) r1 = r;
      }
  return c1 < 0 ? null : { c0, r0, c1: c1 + 1, r1: r1 + 1 };
}

interface Compared {
  /** the ink box's edges in millimetres, reader frame: left, bottom, right, top */
  orig: [number, number, number, number] | null;
  copy: [number, number, number, number] | null;
  /** the largest difference of an edge, in millimetres */
  edgeErr: number;
  /** intersection over union of the two inks on the grid */
  iou: number;
  /** the mean difference of the two pictures' coverage over the viewBox, 0 (the same) to 1 */
  pixelDiff: number;
  note: string;
}

/** The viewBox and width or height of an SVG root, read from its text (null when it has no viewBox). */
function rootGeometry(text: string): { vb: [number, number, number, number]; w: number; h: number } | null {
  const root = /<svg\b[^>]*>/.exec(text)?.[0] ?? "";
  const vb = /viewBox\s*=\s*"([^"]*)"/.exec(root)?.[1];
  if (!vb) return null;
  const n = vb.split(/[\s,]+/).filter(Boolean).map(Number);
  if (n.length !== 4 || n[2] <= 0 || n[3] <= 0) return null;
  return { vb: [n[0], n[1], n[2], n[3]], w: n[2], h: n[3] };
}

/** Compares one SVG text: the original's drawing against Rodeo's read and written copy of it. */
async function compareText(text: string, pictures: ReadonlyMap<string, Uint8Array>, name: string): Promise<Compared | string> {
  const geo = rootGeometry(text);
  if (!geo) return "no viewBox";
  const dir = mkdtempSync(join(tmpdir(), "svgrender-"));
  try {
    const mm = parseSvgReport(text, pictures).drawing.mmPerUnit;
    // the original, drawn with its viewBox over a canvas of PER_MM pixels a millimetre (the reader's frame: user units
    // scaled by mm per unit, origin at the viewBox's left, y up from its bottom)
    const ow = geo.w * mm;
    const oh = geo.h * mm;
    const oW = Math.max(1, Math.round(ow * PER_MM));
    const oH = Math.max(1, Math.round(oh * PER_MM));
    if (oW * oH > 4_000_000) return "too large to draw";
    const orig = render(dir, text, oW, oH);
    // Rodeo's copy: the file read by the converter (its drawing placed on a millimetre drawing) and written by the writer
    // the file is placed as the converter places it (its drawing on the design layer of a blank millimetre drawing),
    // but on a layer of scale 1: a pen is then its width in the drawing and a dash its length, and the writer, which
    // makes pens and dashes paper size times the layer's scale, gives back the drawing's own sizes
    const s = openVwx(blankDrawing("mm"), `${name}.vwx`);
    const design = s.doc.layers().find((l) => l.kind === "design");
    if (!design) return "the drawing has no design layer";
    s.setLayerScale(design.id, 1);
    placeDxf(s, design.id, parseSvgReport(text, pictures).drawing);
    const copyText = exportSvg(s.doc, s.doc.layers().map((l) => l.id));
    const cw = /<svg\b[^>]*\swidth="([\d.]+)mm"/.exec(copyText);
    const ch = /<svg\b[^>]*\sheight="([\d.]+)mm"/.exec(copyText);
    const cvb = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(copyText);
    if (!cw || !ch || !cvb) return "the writer's root has no size";
    const copyWmm = Number(cw[1]);
    const copyHmm = Number(ch[1]);
    const cW = Math.max(1, Math.round(copyWmm * PER_MM));
    const cH = Math.max(1, Math.round(copyHmm * PER_MM));
    const copy = render(dir, copyText, cW, cH);
    // both inks in the reader's frame (mm, y up from the viewBox's bottom left). Only the viewBox is compared: a viewer
    // shows nothing outside it, and the writer's page is larger than the viewBox by its margin.
    const kO = oW / ow;
    const kC = cW / copyWmm;
    const vbx = Number(cvb[1]);
    const vby = Number(cvb[2]);
    const region: [number, number, number, number] = [0, 0, ow, oh];
    const bo = inkBox(orig);
    const bc = inkBox(copy);
    // the writer's viewBox is in world millimetres with y negated: svg x is world x, svg y is minus world y
    const copyBoxAll = bc
      ? ([vbx + bc.c0 / kC, -(vby + bc.r1 / kC), vbx + bc.c1 / kC, -(vby + bc.r0 / kC)] as [number, number, number, number])
      : null;
    const origBox = bo ? ([bo.c0 / kO, oh - bo.r1 / kO, bo.c1 / kO, oh - bo.r0 / kO] as [number, number, number, number]) : null;
    const clip = (b: [number, number, number, number]): [number, number, number, number] => [
      Math.max(b[0], region[0]),
      Math.max(b[1], region[1]),
      Math.min(b[2], region[2]),
      Math.min(b[3], region[3]),
    ];
    const copyBox = copyBoxAll ? clip(copyBoxAll) : null;
    const origClipped = origBox ? clip(origBox) : null;
    if (!origClipped || !copyBox || copyBox[2] <= copyBox[0] || copyBox[3] <= copyBox[1]) {
      return `ink in the viewBox: original ${origClipped ? "yes" : "no"}, copy ${copyBox && copyBox[2] > copyBox[0] ? "yes" : "no"}`;
    }
    const edgeErr = Math.max(...origClipped.map((v, i) => Math.abs(v - copyBox[i])));
    // the overlap on the original's grid (PER_MM pixels a millimetre): each cell with ink in one picture, and whether
    // the other picture has ink in the same cell or a neighbour (one cell away: a pixel's worth of anti-aliasing and
    // rounding). The overlap is the smaller of the two shares, so a missing or a stray line both count.
    const A = new Uint8Array(oW * oH);
    const B = new Uint8Array(oW * oH);
    let diffSum = 0;
    for (let r = 0; r < oH; r++)
      for (let c = 0; c < oW; c++) {
        const X = (c + 0.5) / kO;
        const Y = oh - (r + 0.5) / kO;
        const i = r * oW + c;
        const ca = sampleOrig(orig, kO, oh, X, Y);
        const cb = sampleCopy(copy, kC, vbx, vby, X, Y);
        A[i] = ca >= 0.5 ? 1 : 0;
        B[i] = cb >= 0.5 ? 1 : 0;
        diffSum += Math.abs(ca - cb);
      }
    // the pixel difference: the mean of the coverage differences over the viewBox, so a translucent fill counts too
    const pixelDiff = diffSum / (oW * oH);
    const near = (grid: Uint8Array, c: number, r: number): boolean => {
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c + dc;
          const rr = r + dr;
          if (cc >= 0 && rr >= 0 && cc < oW && rr < oH && grid[rr * oW + cc]) return true;
        }
      return false;
    };
    let aCount = 0;
    let bCount = 0;
    let aNear = 0;
    let bNear = 0;
    for (let r = 0; r < oH; r++)
      for (let c = 0; c < oW; c++) {
        const i = r * oW + c;
        if (A[i]) {
          aCount++;
          if (near(B, c, r)) aNear++;
        }
        if (B[i]) {
          bCount++;
          if (near(A, c, r)) bNear++;
        }
      }
    const iou = aCount === 0 && bCount === 0 ? 1 : aCount === 0 || bCount === 0 ? 0 : Math.min(aNear / aCount, bNear / bCount);
    return { orig: origClipped, copy: copyBox, edgeErr, iou, pixelDiff, note: `${cW}x${cH} px of the copy` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The original's ink at a point of the reader's frame (mm, y up from the viewBox bottom). */
function sampleOrig(m: Mask, k: number, hMm: number, X: number, Y: number): number {
  const c = Math.floor(X * k);
  const r = Math.floor((hMm - Y) * k);
  return c >= 0 && r >= 0 && c < m.w && r < m.h ? m.cov[r * m.w + c] : 0;
}

/** The copy's ink at a point of the reader's frame: the writer's viewBox origin is (vbx, -vby) in world mm. */
function sampleCopy(m: Mask, k: number, vbx: number, vby: number, X: number, Y: number): number {
  const c = Math.floor((X - vbx) * k);
  const r = Math.floor((-Y - vby) * k);
  return c >= 0 && r >= 0 && c < m.w && r < m.h ? m.cov[r * m.w + c] : 0;
}

// ---- built-in cases (no files) -------------------------------------------------------------------

const haveRsvg = (() => {
  try {
    execFileSync(RSVG, ["--version"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
})();

async function main(): Promise<void> {
  if (!haveRsvg) {
  console.log("skip  rsvg-convert is not installed, so the render comparison did not run");
} else {
  const CASES: Array<[string, string]> = [
    [
      "shapes: a filled rect, a stroked circle and a line",
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">' +
        '<rect x="10" y="5" width="30" height="20" fill="red" stroke="black" stroke-width="2"/>' +
        '<circle cx="70" cy="25" r="15" fill="none" stroke="blue" stroke-width="3"/>' +
        '<line x1="0" y1="0" x2="100" y2="50" stroke="green" stroke-width="1"/></svg>',
    ],
    [
      "structure: a group with translate and scale over a rect",
      '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50">' +
        '<g transform="translate(10 10) scale(2)"><rect x="0" y="0" width="10" height="5" fill="black"/></g></svg>',
    ],
    [
      "paths: a closed cubic outline and an arc",
      '<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="40mm" viewBox="0 0 80 40">' +
        '<path d="M5 35 C 5 5, 35 5, 35 35 Z" fill="#808080" stroke="black"/>' +
        '<path d="M45 35 A 15 15 0 0 1 75 35" fill="none" stroke="black" stroke-width="2"/></svg>',
    ],
  ];
  for (const [what, text] of CASES) {
    const r = await compareText(text, new Map(), "built-in");
    if (typeof r === "string") {
      check(false, `${what}: ${r}`);
      continue;
    }
    const tol = 1 / PER_MM;
    console.log(`     orig ${JSON.stringify(r.orig?.map((v) => +v.toFixed(3)))} copy ${JSON.stringify(r.copy?.map((v) => +v.toFixed(3)))}`);
    check(r.edgeErr <= tol && r.iou >= 0.95, `${what}: edges within ${r.edgeErr.toFixed(3)} mm, overlap ${(r.iou * 100).toFixed(1)} %`);
  }
  }
}

// ---- the public walk (prints a row per file and a line per family; does not fail) ----------------

/** Walks a folder of SVG files (and its resources folders' pictures) and prints the rows and the families. */
async function walkSamples(folder: string): Promise<void> {
  const files: string[] = [];
  const pictures = new Map<string, Uint8Array>();
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (name === "resources") for (const r of readdirSync(p)) pictures.set(r.toUpperCase(), new Uint8Array(readFileSync(join(p, r))));
        walk(p);
      } else if (/\.svg$/i.test(name)) files.push(p);
    }
  };
  walk(folder);
  const families = new Map<string, Array<{ name: string; r: Compared }>>();
  for (const f of files.sort()) {
    const family = basename(dirname(f)).split("_")[0];
    const shown = f.slice(folder.length + 1);
    let r: Compared | string;
    try {
      r = await compareText(readFileSync(f, "utf8"), pictures, basename(f, ".svg"));
    } catch (err) {
      r = `refused: ${err instanceof Error ? err.message : err}`;
    }
    if (typeof r === "string") {
      console.log(`row ${shown} | ${r}`);
      continue;
    }
    console.log(`row ${shown} | edge error ${r.edgeErr.toFixed(3)} mm | overlap ${(r.iou * 100).toFixed(1)} % | pixel diff ${(r.pixelDiff * 100).toFixed(2)} % | orig ${JSON.stringify(r.orig?.map((v) => +v.toFixed(2)))} copy ${JSON.stringify(r.copy?.map((v) => +v.toFixed(2)))}`);
    const list = families.get(family) ?? [];
    list.push({ name: shown, r });
    families.set(family, list);
  }
  for (const [family, list] of families) {
    const ious = list.map((x) => x.r.iou).sort((a, b) => a - b);
    const diffs = list.map((x) => x.r.pixelDiff).sort((a, b) => a - b);
    const worst = [...list].sort((a, b) => a.r.iou - b.r.iou)[0];
    const median = ious[Math.floor(ious.length / 2)];
    console.log(
      `family ${family}: ${list.length} compared, overlap median ${(median * 100).toFixed(1)} %, worst ${(worst.r.iou * 100).toFixed(1)} % (${worst.name}), pixel diff median ${(diffs[Math.floor(diffs.length / 2)] * 100).toFixed(2)} %, largest edge error ${Math.max(...list.map((x) => x.r.edgeErr)).toFixed(2)} mm`,
    );
  }
}

await main();
const folder = process.env.SVG_SAMPLES;
if (folder && haveRsvg) await walkSamples(folder);

console.log(failures === 0 ? "all svg render checks pass" : `${failures} svg render check(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
