// Checks resources_image.rs (op 1260) against resources.ts's imagePixelsTs, to the bit: PNG headers (long, short, exact
// 24 bytes), JPEG streams with padding segments, start-of-frame markers in every form (C0 to CF, C4, C8, CC), segments
// that run past the end, bytes that are not 0xff where a marker should be, and mimes that are PNG, JPEG, GIF and empty.
// Then the time of both sides, warm. Run from web/: node --expose-gc --import tsx packages/vwx/src/resourcesWasm.check.ts </dev/null
// (RESOURCES_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { imagePixelsTs } from "./resources.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.RESOURCES_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

function compare(b: Uint8Array, mime: string, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(1260, [b, mime]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    else {
      failures++;
      shown.push(`${label}: the module threw (${(e as Error).message})`);
    }
    return;
  }
  counts.compared++;
  const want = imagePixelsTs(b, mime);
  if (want) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) {
    failures++;
    if (shown.length < 40) shown.push(`${label}: ${d}`);
  }
}

const rnd = rng(0x1a9e);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const MIMES = ["image/png", "image/jpeg", "image/gif", ""];
const MARKERS = [0xc0, 0xc1, 0xc2, 0xcf, 0xc4, 0xc8, 0xcc, 0xd0, 0xd8, 0xe0, 0xfe, 0x00];

function png(n: number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = Math.floor(rnd() * 256);
  return b;
}

function jpeg(): Uint8Array {
  const segs: number[] = [0xff, 0xd8];
  const count = Math.floor(rnd() * 5);
  for (let s = 0; s < count; s++) {
    const m = pick(MARKERS);
    const len = 2 + Math.floor(rnd() * 12);
    segs.push(rnd() < 0.05 ? 0x00 : 0xff, m, (len >> 8) & 255, len & 255);
    for (let k = 0; k < len - 2; k++) segs.push(Math.floor(rnd() * 256));
  }
  // a start-of-frame at the end, with its size in place
  if (rnd() < 0.7) {
    segs.push(0xff, pick([0xc0, 0xc2, 0xc1]), 0, 8, 8, Math.floor(rnd() * 65536) >> 8, Math.floor(rnd() * 256), Math.floor(rnd() * 65536) >> 8, Math.floor(rnd() * 256), 3);
  }
  const cut = rnd() < 0.2 ? Math.floor(rnd() * segs.length) : segs.length;
  return new Uint8Array(segs.slice(0, cut));
}

for (let round = 0; round < ROUNDS; round++) {
  const x = rnd();
  const b = x < 0.3 ? png(Math.floor(rnd() * 40)) : x < 0.5 ? png(24) : jpeg();
  compare(b, pick(MIMES), "imagePixels");
}
for (const mime of MIMES) {
  compare(png(24), mime, `png24 ${mime}`);
  compare(new Uint8Array(0), mime, `empty ${mime}`);
}

if (shown.length) console.log(shown.join("\n"));
console.log(`resourcesWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with a non-empty result`);
if (failures) {
  console.log(`resourcesWasm: ${failures} mismatches`);
  process.exitCode = 1;
} else {
  console.log("resourcesWasm: all match");
}

const hdr = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x01, 0xe0, 0x02, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 0]);
const time = (label: string, f: () => unknown): void => {
  for (let i = 0; i < 2000; i++) f();
  const n = 100000;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) f();
  console.log(`  ${label}: ${(((performance.now() - t0) * 1000) / n).toFixed(3)} us per call`);
};
time("imagePixels TS jpeg", () => imagePixelsTs(hdr, "image/jpeg"));
time("imagePixels module jpeg", () => wasm.call(1260, [hdr, "image/jpeg"]));
