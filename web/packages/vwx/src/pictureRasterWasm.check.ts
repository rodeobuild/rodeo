// Checks vwx.wasm's picture pixel core (op 1424 rasterPicture, 1425 cutPicture, 1426 drawPicture; rust/src/picture_draw.rs)
// against the TypeScript (pictureRaster.ts: rasterPictureTs, cutPictureTs, drawPictureTs), to the bit. The module answers
// RGBA; the TypeScript answers a PNG, which is decoded here, so the comparison is of pixels. Run from web/:
//   npx tsx packages/vwx/src/pictureRasterWasm.check.ts </dev/null
//
// Inputs are seeded and made up: small pictures with random RGBA (some transparent), turned and mirrored corners, clips
// that are none, empty, a triangle or a quad, inside or across the picture, and inverted or not; cut parts that are
// whole, partial, mirrored and empty. Output says counts only. A hand-off to the TypeScript (HandedToTypeScript) is
// counted, not failed. A trap or any difference fails. Ends with timings on one large picture, warm.

import { readFileSync } from "node:fs";
import { decodePng } from "@rodeo.build/codecs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import type { PictureFit } from "./pictureFit.ts";
import { cutPictureTs, drawPictureTs, rasterPictureTs, type DecodedPicture, type RasterCanvas } from "./pictureRaster.ts";
import { wasm } from "./wasm.ts";

type Pt = { x: number; y: number };

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

const ROUNDS = Number(process.env.VWX_ROUNDS ?? 1);

let compared = 0;
let failures = 0;
let handed = 0;
let nulls = 0;
const shown: string[] = [];

function fail(what: string): void {
  failures++;
  if (shown.length < 15) shown.push(what);
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The TypeScript's answer as pixels: its PNG decoded, so the module's RGBA can be compared with it. */
function pixelsOf(p: { bytes: Uint8Array; width: number; height: number } | null): unknown {
  if (p === null) return null;
  const png = decodePng(p.bytes);
  return { width: p.width, height: p.height, rgba: png.rgba };
}

/** A module answer as pixels: an RGBA array for rasterPicture, or an object with rgba for cut and draw. */
function compareWith(op: number, input: unknown[], ts: () => unknown, label: string, wrap: (raw: unknown) => unknown): void {
  compared++;
  let want: { value?: unknown; error?: string };
  try {
    want = { value: ts() };
  } catch (e) {
    want = { error: (e as Error).message };
  }
  let got: { value?: unknown; error?: string };
  try {
    got = { value: wrap(wasm.strict(op, input)) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    got = { error: (e as Error).message };
  }
  if (want.error !== undefined || got.error !== undefined) {
    fail(`${label}: the module ${got.error === undefined ? "returned" : `threw ${got.error}`}, the TypeScript ${want.error === undefined ? "returned" : `threw ${want.error}`}`);
    return;
  }
  if (want.value === null) nulls++;
  const d = differ(got.value, want.value);
  if (d) fail(`${label}: ${d}`);
}

function randomPicture(r: () => number): DecodedPicture {
  const width = 1 + Math.floor(r() * 9);
  const height = 1 + Math.floor(r() * 9);
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    for (let k = 0; k < 3; k++) rgba[i + k] = Math.floor(r() * 256);
    rgba[i + 3] = r() < 0.2 ? 0 : r() < 0.3 ? Math.floor(r() * 256) : 255;
  }
  return { width, height, rgba };
}

function randomPolygon(r: () => number, span: number): Pt[] {
  const n = 3 + Math.floor(r() * 3);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) out.push({ x: (r() - 0.2) * span, y: (r() - 0.2) * span });
  return out;
}

// rasterPicture: a made-up affine (some singular) and clip over a made-up canvas
for (let k = 0; k < 900 * ROUNDS; k++) {
  const r = rng(1000 + k);
  const pic = randomPicture(r);
  const width = 1 + Math.floor(r() * 12);
  const height = 1 + Math.floor(r() * 12);
  const affine = Array.from({ length: 6 }, (_, i) => (i === 1 || i === 2) && r() < 0.5 ? 0 : (r() - 0.3) * 12);
  if (r() < 0.05) affine[0] = affine[3] = 0;
  const clip = r() < 0.5 ? null : randomPolygon(r, width + 2).map((p) => ({ x: p.x, y: p.y }));
  const canvas: RasterCanvas = { width, height, affine, clip, inverted: r() < 0.3 };
  compareWith(
    1424,
    [pic.rgba, pic.width, pic.height, width, height, affine, clip, canvas.inverted === true],
    () => pixelsOf(rasterPictureTs(pic, canvas)),
    `raster ${k}`,
    (raw) => (raw === null ? null : { width, height, rgba: raw }),
  );
}

// cutPicture: parts whole, partial, mirrored, or empty
for (let k = 0; k < 500 * ROUNDS; k++) {
  const r = rng(5000 + k);
  const pic = randomPicture(r);
  const a = r();
  const b = r();
  const left = Math.min(a, b);
  const right = r() < 0.05 ? left : Math.max(a, b);
  const top = r() * 0.5;
  const bottom = r() < 0.5 ? 1 : top + r() * 0.5;
  const fit = { part: { left, top, right, bottom }, flipX: r() < 0.3, flipY: r() < 0.3 } as unknown as PictureFit;
  compareWith(
    1425,
    [pic.rgba, pic.width, pic.height, left, top, right, bottom, fit.flipX, fit.flipY],
    () => pixelsOf(cutPictureTs(pic, fit)),
    `cut ${k}`,
    (raw) => (raw === null ? null : { width: (raw as { width: number }).width, height: (raw as { height: number }).height, rgba: (raw as { rgba: Uint8Array }).rgba }),
  );
}

// drawPicture: turned corners over a made-up clip, inverted or not
for (let k = 0; k < 900 * ROUNDS; k++) {
  const r = rng(9000 + k);
  const pic = randomPicture(r);
  const c0 = { x: (r() - 0.5) * 10, y: (r() - 0.5) * 10 };
  const ang = r() * Math.PI * 2;
  const len = 1 + r() * 12;
  const U = { x: Math.cos(ang) * len, y: Math.sin(ang) * len };
  // the second axis, turned a quarter (or mirrored, when its sign flips): both signs are drawn
  const side = r() < 0.5 ? 1 : -1;
  const V = { x: -U.y * side * (0.5 + r()), y: U.x * side * (0.5 + r()) };
  const corners: Pt[] = [c0, { x: c0.x + U.x, y: c0.y + U.y }, { x: c0.x + U.x + V.x, y: c0.y + U.y + V.y }, { x: c0.x + V.x, y: c0.y + V.y }];
  const clip = r() < 0.5 ? null : randomPolygon(r, 12).map((p) => ({ x: p.x - 3, y: p.y - 3 }));
  const inverted = r() < 0.25;
  compareWith(
    1426,
    [pic.rgba, pic.width, pic.height, corners, clip, inverted],
    () => pixelsOf(drawPictureTs(pic, corners, clip, inverted)),
    `draw ${k}`,
    (raw) => (raw === null ? null : { width: (raw as { width: number }).width, height: (raw as { height: number }).height, rgba: (raw as { rgba: Uint8Array }).rgba }),
  );
}

console.log(`${compared} comparisons: ${failures} failures, ${handed} handed to the TypeScript, ${nulls} null answers`);
for (const s of shown) console.log(`  ${s}`);

// timing: one large picture, drawn turned onto a larger canvas, warm, on each side
{
  const r = rng(42);
  const W = 512;
  const H = 384;
  const pic: DecodedPicture = { width: W, height: H, rgba: new Uint8Array(W * H * 4) };
  for (let i = 0; i < pic.rgba.length; i++) pic.rgba[i] = Math.floor(r() * 256);
  const corners: Pt[] = [
    { x: 0, y: 0 },
    { x: 300, y: 40 },
    { x: 260, y: 240 },
    { x: -40, y: 200 },
  ];
  const time = (f: () => unknown, n: number): number => {
    f();
    const s = performance.now();
    for (let i = 0; i < n; i++) f();
    return (performance.now() - s) / n;
  };
  const tsMs = time(() => drawPictureTs(pic, corners, null, false), 3);
  const modMs = time(() => wasm.strict(1426, [pic.rgba, pic.width, pic.height, corners, null, false]), 3);
  console.log(`timing, warm, ${W}x${H} turned: TypeScript ${tsMs.toFixed(2)} ms (with PNG), module ${modMs.toFixed(2)} ms (RGBA only)`);
}

console.log(`${(performance.now() - t0) / 1000} s`);
if (failures > 0) process.exit(1);
