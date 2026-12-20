// Checks the panorama's unroll (panorama.ts: its rows go to geom's unrollRows, which runs geom.wasm once it is in use) against
// main's unroll frozen as panoramaMain.ref.ts, to the bit, over seeded cube sides (sizes 1 to 33 px, flat, noisy and full range)
// and panoramas (two to 96 px wide), headings anywhere, whole and sliced row ranges. The routed glue is repeated here (it is
// panorama.ts's unroll: the six sides as one run of bytes, then the rows set into the picture), because panorama.ts itself
// loads the app's CSS and dialogs, which Node cannot read. Run from web/:
//   npx tsx src/features/render/panoramaMain.check.ts </dev/null
// Not imported by the app.

import { wasm } from "@rodeo.build/geom";
import { withWasm } from "../../app/formatWasm.ts";
import { unrollRows } from "@rodeo.build/geom/panorama";
import * as main from "./panoramaMain.ref.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

await withWasm(import("@rodeo.build/geom"), "geom");
check(wasm.inUse(), "geom.wasm is in use for the panorama");

/** panorama.ts's unroll, as it now runs. */
function routed(faces: readonly ImageData[], size: number, out: ImageData, heading: number, from: number, to: number): void {
  const w = out.width;
  const bytes = new Uint8Array(faces.length * size * size * 4);
  faces.forEach((f, i) => bytes.set(f.data, i * size * size * 4));
  out.data.set(unrollRows(bytes, size, w, out.height, heading, from, to), from * w * 4);
}

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = prng(20261220 + 3);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rand();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];

function imageOf(w: number, h: number, fill: (i: number) => number): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i++) data[i] = fill(i);
  return { width: w, height: h, data, colorSpace: "srgb" } as unknown as ImageData;
}

for (let n = 0; n < 200; n++) {
  const size = pick([1, 2, 3, 5, 8, 17, 33]);
  const mode = n % 3;
  const faces = Array.from({ length: 6 }, () =>
    imageOf(size, size, (i) => (i % 4 === 3 ? 255 : mode === 0 ? 128 : mode === 1 ? Math.floor(rand() * 4) : Math.floor(rand() * 256))),
  );
  const width = pick([2, 4, 6, 10, 32, 96]);
  const height = width / 2;
  const heading = between(-2 * Math.PI, 2 * Math.PI);
  const from = rand() < 0.3 ? 0 : Math.floor(rand() * height);
  const to = rand() < 0.2 ? from : Math.min(height, from + 1 + Math.floor(rand() * height));
  const a = imageOf(width, height, () => 0);
  const b = imageOf(width, height, () => 0);
  // the picture is filled from the rows of a range only, so fill the whole range from the same start in both
  main.unroll(faces, size, a, heading, from, to);
  routed(faces, size, b, heading, from, to);
  let same = a.data.length === b.data.length;
  for (let i = 0; same && i < a.data.length; i++) if (!Object.is(a.data[i], b.data[i])) same = false;
  check(same, `unroll #${n} size ${size} width ${width} rows ${from}..${to} heading ${heading.toFixed(3)} mode ${mode}`);
}

console.log(`${cases} cases, ${failures} failures`);
if (failures) process.exit(1);
console.log("all passed");
