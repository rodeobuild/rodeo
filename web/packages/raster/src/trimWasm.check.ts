// Checks raster.wasm (the Rust in ../rust, trim.rs, module 9 ops 908 and 909) against the TypeScript bodies trimRectTs
// (imageMath.ts) and maskBoundsTs (types.ts), on seeded made-up pictures and masks: a background frame of transparent
// pixels or of a colour, with objects inside it, pictures that are all background, 1×1, odd sizes, 513×257; every
// background kind (transparent, top-left colour, bottom-right colour) and all sixteen combinations of sides; masks that
// are empty, full, one pixel, a block, or noise. The check counts the module's calls and runs them with wasm.strict, so
// a trap or a hand-off fails rather than falling back. Run from web/:
//   npx tsx packages/raster/src/trimWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { maskBounds, maskBoundsTs, newMask, newRaster, type Mask, type PixelRect, type Raster } from "./types.ts";
import { trimRect, trimRectTs, type TrimBased, type TrimSides } from "./imageMath.ts";

let failures = 0;
let cases = 0;
let moduleCalls = 0;
let found = 0;
const counted = new Map<number, number>();
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const bytes = readFileSync(new URL("../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's calls for ops 908 and 909, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 908 || op === 909) {
    moduleCalls++;
    counted.set(op, (counted.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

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
const rnd = prng(908);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up picture: a frame of background (transparent or a colour), an object or two, and noise */
function picture(w: number, h: number, kind: number): Raster {
  const r = newRaster(w, h);
  const bg = [int(256), int(256), int(256)];
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    const x = p % w;
    const y = (p - x) / w;
    const inFrame = x < 2 || y < 1 || x >= w - 1 || y >= h - 2;
    if (kind % 3 === 0 && inFrame) {
      r.data[i + 3] = 0;
    } else if (inFrame) {
      r.data[i] = bg[0];
      r.data[i + 1] = bg[1];
      r.data[i + 2] = bg[2];
      r.data[i + 3] = 255;
    } else {
      r.data[i] = int(256);
      r.data[i + 1] = int(256);
      r.data[i + 2] = int(256);
      r.data[i + 3] = rnd() < 0.1 ? 0 : 255;
    }
  }
  // the corners of a colour-framed picture hold the frame's colour, so a top-left or bottom-right reference is clear
  if (kind % 3 !== 0) {
    for (let p = 0; p < w * h; p++) {
      const x = p % w;
      const y = (p - x) / w;
      if (x < 2 || y < 1 || x >= w - 1 || y >= h - 2) {
        const i = p * 4;
        r.data[i] = bg[0];
        r.data[i + 1] = bg[1];
        r.data[i + 2] = bg[2];
        r.data[i + 3] = 255;
      }
    }
  }
  if (kind === 5) r.data.fill(0); // all background, transparent
  return r;
}

/** a made-up mask of the given kind */
function maskOf(w: number, h: number, kind: number): Mask {
  const m = newMask(w, h);
  for (let p = 0; p < w * h; p++) {
    const x = p % w;
    const y = (p - x) / w;
    if (kind === 0) m.data[p] = 0;
    else if (kind === 1) m.data[p] = 255;
    else if (kind === 2) m.data[p] = x === int(w) && y === int(h) ? 9 : 0;
    else if (kind === 3) m.data[p] = x >= 1 && x < w - 1 && y >= 2 ? 255 : 0;
    else m.data[p] = rnd() < 0.05 ? int(256) : 0;
  }
  return m;
}

function sameRect(what: string, a: PixelRect | null, b: PixelRect | null): void {
  cases++;
  const same = a === null || b === null ? a === b : a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  check(same, `${what}: ${JSON.stringify(a)} against ${JSON.stringify(b)}`);
  if (a) found++;
}

const sizes: [number, number][] = [
  [1, 1],
  [2, 2],
  [3, 5],
  [9, 4],
  [17, 11],
  [33, 40],
  [127, 65],
  [513, 257],
];
const bases: TrimBased[] = ["transparent", "topLeft", "bottomRight"];

for (const [w, h] of sizes) {
  for (let kind = 0; kind < 6; kind++) {
    const src = picture(w, h, kind);
    for (const based of bases) {
      for (let s = 0; s < 16; s++) {
        const sides: TrimSides = { top: (s & 1) !== 0, bottom: (s & 2) !== 0, left: (s & 4) !== 0, right: (s & 8) !== 0 };
        sameRect(`trimRect ${w}×${h} picture ${kind} ${based} sides ${s}`, trimRect(src, based, sides), trimRectTs(src, based, sides));
      }
    }
  }
}

for (const [w, h] of sizes) {
  for (let kind = 0; kind < 5; kind++) {
    const m = maskOf(w, h, kind);
    sameRect(`maskBounds ${w}×${h} mask ${kind}`, maskBounds(m), maskBoundsTs(m));
  }
}

check(moduleCalls > 0, "the module ran ops 908 and 909");
check((counted.get(908) ?? 0) > 0 && (counted.get(909) ?? 0) > 0, "both ops ran");
console.log(`module calls: ${moduleCalls} (908 ${counted.get(908) ?? 0}, 909 ${counted.get(909) ?? 0})`);
console.log(`cases: ${cases} (${found} found a rectangle)`);
console.log(failures === 0 ? `ok, ${cases} cases agree with the TypeScript bodies` : `${failures} failures`);
if (failures > 0) process.exitCode = 1;
