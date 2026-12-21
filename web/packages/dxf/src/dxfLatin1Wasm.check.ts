// Checks dxf.wasm's decodeLatin1 (operation 70, format's text.rs) against format's decodeLatin1: the same text to the bit
// for every byte value, for made-up buffers of many sizes (empty, one byte, the gate either side, 64 KB, 1 MB), and
// through decodeLatin1Routed (which read.ts's code page scan, its windows-1252 decoder and dwgProxy's texts call). Times
// both, warm, and prints them. Run from web/:
//   npx tsx packages/dxf/src/dxfLatin1Wasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { decodeLatin1 } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { decodeLatin1Routed, LATIN1_ROUTE_MIN } from "./decodeLatin1Route.ts";

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));

let seed = 70;
const rand = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
};
const buffer = (n: number, mode: number): Uint8Array => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = mode === 0 ? Math.floor(rand() * 256) : mode === 1 ? 0x80 + Math.floor(rand() * 0x20) : 0x20 + Math.floor(rand() * 0x5f);
  }
  return out;
};

let compared = 0;
let differences = 0;
let handed = 0;
function compare(name: string, bytes: Uint8Array): void {
  compared++;
  const ts = decodeLatin1(bytes);
  const r = wasm.strict(70, [bytes]);
  const mod = typeof r === "string" ? r : null;
  if (mod === null) {
    handed++;
    return;
  }
  if (mod !== ts) {
    differences++;
    console.log(`DIFFERENT ${name} (${bytes.length} bytes)`);
  }
  if (decodeLatin1Routed(bytes) !== ts) {
    differences++;
    console.log(`DIFFERENT (routed) ${name} (${bytes.length} bytes)`);
  }
}

// every byte value on its own, and all of them in a row
for (let b = 0; b < 256; b++) compare(`byte ${b}`, Uint8Array.of(b));
compare("all 256 bytes", Uint8Array.from({ length: 256 }, (_, i) => i));
// sizes either side of the gate, and bigger
for (const n of [0, 1, 2, 31, 32, 4095, LATIN1_ROUTE_MIN - 1, LATIN1_ROUTE_MIN, LATIN1_ROUTE_MIN + 1, 65536, 65537, 1 << 20]) {
  for (const mode of [0, 1, 2]) compare(`size ${n} mode ${mode}`, buffer(n, mode));
}
// a made-up DXF header with a code page, and windows-1252 text in it
const header = new TextEncoder().encode("  0\nSECTION\n  2\nHEADER\n  9\n$DWGCODEPAGE\n  3\nANSI_1252\n  0\nENDSEC\n");
compare("dxf header", header);
const high = Uint8Array.from("café € “quoted” ÿ œ Ž".split("").map((c) => c.charCodeAt(0) & 0xff));
compare("high bytes", high);
// buffers that are views into a larger one (the readers pass subarrays)
const big = buffer(200000, 0);
for (const [a, b] of [[0, 65536], [1000, 70000], [131072, 131072 + 3]] as const) compare(`view ${a}..${b}`, big.subarray(a, b));

// timings, warm: the TypeScript against the module, at the sizes the readers use
const time = (f: () => unknown, reps: number): number => {
  for (let i = 0; i < 3; i++) f();
  const t: number[] = [];
  for (let r = 0; r < 5; r++) {
    const s = performance.now();
    for (let i = 0; i < reps; i++) f();
    t.push((performance.now() - s) / reps);
  }
  t.sort((a, b) => a - b);
  return t[2]!;
};
const timings: string[] = [];
for (const n of [256, 4096, 65536, 1 << 20]) {
  const bytes = buffer(n, 2);
  const reps = Math.max(3, Math.floor(2_000_000 / n));
  const ts = time(() => decodeLatin1(bytes), reps);
  const mod = time(() => wasm.call(70, [bytes]), reps);
  timings.push(`${n} bytes: TypeScript ${(ts * 1000).toFixed(1)} us, module ${(mod * 1000).toFixed(1)} us`);
}

console.log(`compared ${compared} inputs, ${differences} differences, ${handed} handed back to the TypeScript`);
console.log(timings.join("\n"));
if (differences) process.exit(1);
