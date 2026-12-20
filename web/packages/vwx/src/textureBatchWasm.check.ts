// Checks the batched withF64 (rust/src/texture_edit.rs, op 1433, withF64s) against textureEdit.ts's withF64Ts record by record,
// to the bit: 1,200 seeded made-up lists of records (bytes of seeded lengths, offsets inside them, some offsets past the end,
// and values of every kind but NaN), each list written at its offsets with one value. A list where the TypeScript throws must
// be handed over by the module; every other list must match byte for byte. Then the whole-file check: a made-up colour texture
// with image holders has its size changed (setTextureSize, which writes the texture and its images in one call) with the
// module on and off (a child process with WASM_OFF=1), and the two files must have the same sha256. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/textureBatchWasm.check.ts </dev/null
// (BATCH_ROUNDS lists, default 1,200.)

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { concat, crc32, setU32be } from "./bytes.ts";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { withF64s, withF64Ts } from "./textureEdit.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const WASM_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
const SELF = fileURLToPath(import.meta.url);

if (process.env.TEXTURE_BATCH_FILE) {
  // GUIDs come from crypto.getRandomValues: seed it the way importPlace.check.ts does, so both children draw the same bytes
  let seed = 1;
  // Math.random picks fresh addresses (edit.ts), so it is seeded the same way
  Math.random = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  Object.defineProperty(globalThis.crypto, "getRandomValues", {
    configurable: true,
    writable: true,
    value: <T extends ArrayBufferView | null>(b: T): T => {
      const u = new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength);
      for (let i = 0; i < u.length; i++) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        u[i] = seed & 0xff;
      }
      return b;
    },
  });
  if (process.env.WASM_OFF !== "1") await wasm.use(readFileSync(WASM_PATH));
  console.log(`FILE ${createHash("sha256").update(sizedDrawing()).digest("hex")}`);
  process.exit(0);
}

await wasm.use(readFileSync(WASM_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.BATCH_ROUNDS ?? 1200);

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { lists: 0, records: 0, handedOver: 0 };

const rnd = rng(1433);
const values = [0, -0, 1, 0.5, 1e300, -2.5e-300, 600 / 25.4, Infinity, -Infinity];

for (let i = 0; i < ROUNDS; i++) {
  const n = 1 + Math.floor(rnd() * 6);
  const ds: Uint8Array[] = [];
  const ats: number[] = [];
  for (let k = 0; k < n; k++) {
    const d = new Uint8Array(Math.floor(rnd() * 64));
    for (let j = 0; j < d.length; j++) d[j] = Math.floor(rnd() * 256);
    ds.push(d);
    // mostly inside the record; sometimes past its end (the TypeScript throws there)
    ats.push(rnd() < 0.1 ? d.length + Math.floor(rnd() * 4) : d.length >= 8 ? Math.floor(rnd() * (d.length - 7)) : 0);
  }
  const v = values[Math.floor(rnd() * values.length)];
  counts.lists++;
  counts.records += n;

  let want: Uint8Array[] | null = null;
  try {
    want = ds.map((d, k) => withF64Ts(d, ats[k], v));
  } catch {
    want = null;
  }
  let got: unknown;
  try {
    got = wasm.strict(1433, [ds, Uint32Array.from(ats), v]);
  } catch (e) {
    if (want === null && e instanceof HandedToTypeScript) counts.handedOver++;
    else if (want === null) counts.handedOver++;
    else fail(`list ${i}: the module threw (${(e as Error).message}) where the TypeScript answers`);
    continue;
  }
  if (want === null) {
    fail(`list ${i}: the TypeScript threw but the module answered`);
    continue;
  }
  const d = differ(got, want);
  if (d) fail(`list ${i}: ${d}`);
}

// the routed writer (withF64s) gives the same as the TypeScript too
{
  const ds = [new Uint8Array(40), new Uint8Array(12)];
  const d = differ(withF64s(ds, [8, 4], 2.5), ds.map((x, k) => withF64Ts(x, [8, 4][k], 2.5)));
  if (d) fail(`withF64s routed: ${d}`);
}

// a made-up colour texture with two image holders: its size changed in one edit (setTextureSize)
function pngSample(): Uint8Array {
  return pngOf(2, 2, [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
}
function sizedDrawing(): Uint8Array {
  const s = openVwx(blankDrawing("mm"), "texture-batch.vwx");
  const red = s.createColorTexture("Red", "#c83232", 600, { large: pngSample(), small: pngSample() });
  s.setTextureSize(red, 1200);
  s.setTextureSize(red, 900);
  return s.doc.toBytes();
}

const here = sizedDrawing();
const withModule = createHash("sha256").update(here).digest("hex");
const run = (off: boolean): string | undefined =>
  execFileSync(process.execPath, ["--import", "tsx", SELF], {
    env: { ...process.env, TEXTURE_BATCH_FILE: "1", WASM_OFF: off ? "1" : "0" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).match(/FILE ([0-9a-f]{64})/)?.[1];
const onHash = run(false);
const offHash = run(true);
console.log(`whole file: module on ${onHash} (this process ${withModule.slice(0, 12)}), off ${offHash}`);
if (!offHash || offHash !== onHash) fail("whole file: the module-on and module-off drawings differ");

console.log(`textureBatchWasm: ${counts.lists} lists, ${counts.records} records compared with the module strict; ${counts.handedOver} handed over`);
for (const s of shown) console.log(`FAIL ${s}`);
console.log(failures ? `textureBatchWasm: ${failures} failures` : "textureBatchWasm: all match");
if (failures) process.exit(1);

// a PNG of w by h (RGB), made here (as textureEdit.check.ts makes one)
function pngOf(w: number, h: number, rgb: number[]): Uint8Array {
  const raw: number[] = [];
  for (let y = 0; y < h; y++) {
    raw.push(0);
    for (let x = 0; x < w; x++) raw.push(...rgb.slice(0, 3));
  }
  const ihdr = new Uint8Array(13);
  setU32be(ihdr, 0, w);
  setU32be(ihdr, 4, h);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const chunk = (type: string, body: Uint8Array): Uint8Array => {
    const t = new TextEncoder().encode(type);
    const out = new Uint8Array(12 + body.length);
    setU32be(out, 0, body.length);
    out.set(t, 4);
    out.set(body, 8);
    setU32be(out, 8 + body.length, crc32(concat([t, body])));
    return out;
  };
  return concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", ihdr),
    chunk("IDAT", new Uint8Array(deflateSync(Uint8Array.from(raw)))),
    chunk("IEND", new Uint8Array(0)),
  ]);
}
