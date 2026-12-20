// Checks codecs.wasm (the Rust in ../rust) against bytes.ts, flate.ts and gzip.ts: the same values, or the same error
// message, to the bit. Run from web/:
//   npx tsx packages/codecs/src/flateWasm.check.ts </dev/null
// Made-up inputs: crc32 and crc32Update, readUtf16, encodeUtf16 (with lone surrogates, which only the TypeScript
// takes) and readAscii; deflate of random, repetitive, text and skewed bytes from 0 to 300 KB, byte for byte; inflate,
// inflateRaw and gunzip of Node's zlib streams at levels 0-9 and every strategy, with and without a dictionary, then
// cut short and scrambled; gunzip's header flags; a 20 MB buffer, timed; and index.ts's routing with no module.
// `npx tsx scripts/rust.ts check` makes sure codecs.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { constants, deflateRawSync, deflateSync, gzipSync, inflateSync } from "node:zlib";
import { differ, NO_WASM } from "@rodeo.build/format";
import { crc32, crc32Update, encodeUtf16, readAscii, readUtf16 } from "./bytes.ts";
import { deflate, inflate, inflateRaw } from "./flate.ts";
import { gunzip } from "./gzip.ts";
import * as routed from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../codecs.wasm", import.meta.url)));
check(wasm.inUse(), `codecs.wasm starts (${readFileSync(new URL("../codecs.wasm", import.meta.url)).length.toLocaleString("en")} bytes)`);

// ---- helpers -----------------------------------------------------------------------------------------------------

/** a seeded generator (mulberry32), so every run checks the same inputs */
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
const rnd = prng(1208);
const int = (n: number): number => Math.floor(rnd() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

type Outcome = { value: unknown } | { error: string } | { trap: string };

/** what the call gives: its value, the error it throws, or the trap of WebAssembly (which fails a check) */
function run(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
const show = (o: Outcome): string => ("value" in o ? "gives a value" : "error" in o ? `throws "${o.error}"` : `traps: ${o.trap}`);

const stats = new Map<string, { n: number; bad: number; first: string }>();
/** Compares codecs.wasm (`rust`, strict, so NO_WASM is a failure) with the TypeScript (`ts`), by value or by error. */
function cmp(section: string, rust: () => unknown, ts: () => unknown, what: () => string): void {
  const s = stats.get(section) ?? { n: 0, bad: 0, first: "" };
  stats.set(section, s);
  s.n++;
  const r = run(rust);
  const t = run(ts);
  let d = "";
  if ("trap" in r) d = `codecs.wasm ${show(r)}`;
  else if ("value" in r && "value" in t) d = differ(r.value, t.value);
  else if ("error" in r && "error" in t && r.error === t.error) d = "";
  else d = `codecs.wasm ${show(r)} but the TypeScript ${show(t)}`;
  if (d) {
    s.bad++;
    if (!s.first) s.first = `${d}\n     in ${what()}`;
  }
}
function report(section: string, label: string): void {
  const s = stats.get(section) ?? { n: 0, bad: 0, first: "" };
  check(s.bad === 0, `${label}: ${s.n.toLocaleString("en")} compared${s.bad ? `, ${s.bad} differ: ${s.first}` : ", the same"}`);
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const WORDS = ["<vertex", ' x="', '" y="', '" z="', '"/>\n', "<triangle", ' v1="', '" v2="', '" v3="', "the ", "of ", "and ", "\t", "0.5", "-12.25e3"];
function randBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = int(256);
  return out;
}
function textBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  let at = 0;
  while (at < n) {
    const w = enc(rnd() < 0.5 ? pick(WORDS) : String(int(100000)));
    for (let i = 0; i < w.length && at < n; i++) out[at++] = w[i]!;
  }
  return out;
}
function repBytes(n: number): Uint8Array {
  const pat = randBytes(1 + int(40));
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = rnd() < 0.01 ? int(256) : pat[i % pat.length]!;
  return out;
}
/** heavily skewed symbols: a deep Huffman tree */
function skewedBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.floor(Math.pow(rnd(), 8) * 256);
  return out;
}
/** Symbols with Fibonacci counts, shuffled: the deepest Huffman tree for their number (deeper than 15 bits). */
function fibBytes(symbols: number): Uint8Array {
  const out: number[] = [];
  let a = 1;
  let b = 1;
  for (let s = 0; s < symbols; s++) {
    for (let i = 0; i < a; i++) out.push(s * 6 + 1);
    [a, b] = [b, a + b];
  }
  for (let i = out.length - 1; i > 0; i--) {
    const j = int(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return Uint8Array.from(out);
}
const KINDS: [string, (n: number) => Uint8Array][] = [
  ["random", randBytes],
  ["repetitive", repBytes],
  ["text", textBytes],
  ["skewed", skewedBytes],
];

// ---- bytes.ts: CRC-32, UTF-16 and Latin-1 ----------------------------------------------------------------------------

for (let k = 0; k < 3000; k++) {
  const b = randBytes(int(300));
  cmp("crc32", () => wasm.strict(0, [b]), () => crc32(b), () => `${b.length} bytes`);
}
for (let k = 0; k < 2000; k++) {
  const b = randBytes(int(300));
  const crc = k < 6 ? [0, 0xffffffff, 2 ** 32 + 7, -1, 1.5, NaN][k]! : Math.floor(rnd() * 2 ** 32);
  cmp("crc32Update", () => wasm.strict(1, [crc, b]), () => crc32Update(crc, b), () => `crc ${crc}, ${b.length} bytes`);
}
report("crc32", "crc32 on made-up bytes");
report("crc32Update", "crc32Update on made-up bytes, crc from 0 to 2^32 and odd numbers");

for (let k = 0; k < 3000; k++) {
  const b = k % 5 === 0 ? new Uint8Array([0xff, 0xfe, ...randBytes(int(120))]) : randBytes(int(200));
  const off = int(b.length + 3);
  const len = int(b.length + 5);
  cmp("readUtf16", () => wasm.strict(2, [b, off, len]), () => readUtf16(b, off, len), () => `${b.length} bytes at ${off}, ${len} long`);
}
report("readUtf16", "readUtf16 on made-up bytes, odd lengths, byte order marks and lone surrogates");

const EMOJI = [0x1f600, 0x1f4a9, 0x10ffff, 0x10000, 0x1d11e, 0x20ac, 0xe9];
function randString(): string {
  let s = "";
  const n = int(40);
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.3) s += String.fromCharCode(int(0x80));
    else if (r < 0.4) s += String.fromCharCode(0xd800 + int(0x800));
    else if (r < 0.6) {
      let c = int(0x10000);
      while (c >= 0xd800 && c <= 0xdfff) c = int(0x10000);
      s += String.fromCharCode(c);
    } else s += String.fromCodePoint(pick(EMOJI));
  }
  return s;
}
const hasLoneSurrogate = (s: string): boolean => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);
let lone = 0;
for (let k = 0; k < 2500; k++) {
  const s = randString();
  if (hasLoneSurrogate(s)) {
    // UTF-8 cannot hold a lone surrogate: call gives NO_WASM, strict throws, and the TypeScript encodes it
    lone++;
    const called = wasm.call(3, [s]);
    if (called !== NO_WASM) check(false, `encodeUtf16 of a lone surrogate gives NO_WASM (got ${show({ value: called })})`);
    const strictErr = run(() => wasm.strict(3, [s]));
    if (!("error" in strictErr)) check(false, `encodeUtf16 of a lone surrogate: strict ${show(strictErr)}`);
    continue;
  }
  cmp("encodeUtf16", () => wasm.strict(3, [s]), () => encodeUtf16(s), () => JSON.stringify(s));
}
report("encodeUtf16", "encodeUtf16 on made-up strings (emoji, BMP, ASCII)");
check(lone > 0 && lone < 2500, `encodeUtf16: ${lone} strings with lone surrogates went to the TypeScript (NO_WASM from call, a throw from strict)`);

for (let k = 0; k < 3000; k++) {
  const b = rnd() < 0.5 ? randBytes(int(120)) : textBytes(int(120));
  const start = int(b.length + 3);
  const end = k % 7 === 0 ? Infinity : int(b.length + 4);
  cmp("readAscii", () => wasm.strict(4, [b, start, end]), () => readAscii(b, start, end), () => `${b.length} bytes, ${start} to ${end}`);
}
report("readAscii", "readAscii on made-up bytes, with 0 bytes and ends past the end");

// ---- flate.ts: deflate, byte for byte --------------------------------------------------------------------------------

const deflateSizes = [0, 1, 2, 3, 4, 5, 8, 16, 100, 257, 1000, 4096, 32767, 32768, 32769, 65535, 65536, 65537, 100000, 131072, 200000, 262144, 300000];
for (const n of deflateSizes) {
  for (const [kind, make] of KINDS) {
    const data = make(n);
    const what = () => `${kind}, ${n} bytes`;
    cmp("deflate", () => wasm.strict(102, [data]), () => deflate(data), what);
    const z = wasm.strict(102, [data]) as Uint8Array;
    cmp("deflate roundtrip", () => wasm.strict(100, [z]), () => data, what);
    cmp("deflate read by zlib", () => new Uint8Array(inflateSync(Buffer.from(z))), () => data, what);
  }
}
for (let n = 0; n <= 64; n++) {
  const data = randBytes(n);
  cmp("deflate", () => wasm.strict(102, [data]), () => deflate(data), () => `random, ${n} bytes`);
}
for (const symbols of [12, 20, 26, 32]) {
  const data = fibBytes(symbols);
  cmp("deflate", () => wasm.strict(102, [data]), () => deflate(data), () => `Fibonacci counts, ${symbols} symbols (${data.length} bytes)`);
  const z = wasm.strict(102, [data]) as Uint8Array;
  cmp("deflate read by zlib", () => new Uint8Array(inflateSync(Buffer.from(z))), () => data, () => `Fibonacci counts, ${symbols} symbols`);
}
for (let k = 0; k < 120; k++) {
  const n = int(300_000);
  const [kind, make] = pick(KINDS);
  const data = make(n);
  cmp("deflate", () => wasm.strict(102, [data]), () => deflate(data), () => `${kind}, ${n} bytes`);
}
report("deflate", "deflate of random, repetitive, text, skewed and Fibonacci bytes, from 0 to 300 KB");
report("deflate roundtrip", "inflate of codecs.wasm's deflate gives the input back");
report("deflate read by zlib", "Node's zlib reads codecs.wasm's deflate back to the input");

// ---- flate.ts and gzip.ts: inflate of Node's streams, then broken ---------------------------------------------------

const TEXT = textBytes(50_000);
const SOURCES: [string, Uint8Array][] = [
  ["empty", new Uint8Array(0)],
  ["one byte", new Uint8Array([97])],
  ["text 1 KB", textBytes(1000)],
  ["text 50 KB", TEXT],
  ["random 20 KB", randBytes(20_000)],
  ["repetitive 100 KB", repBytes(100_000)],
  ["skewed 60 KB", skewedBytes(60_000)],
];
const STRATEGIES = [constants.Z_DEFAULT_STRATEGY, constants.Z_FILTERED, constants.Z_HUFFMAN_ONLY, constants.Z_RLE, constants.Z_FIXED];

for (const [name, src] of SOURCES) {
  for (let level = 0; level <= 9; level++) {
    for (const strategy of STRATEGIES) {
      const opts = { level, strategy };
      const zs = deflateSync(src, opts);
      const zr = deflateRawSync(src, opts);
      const gz = gzipSync(src, opts);
      const what = () => `${name} at level ${level}, strategy ${strategy}`;
      cmp("inflate of Node's streams", () => wasm.strict(100, [zs]), () => inflate(zs), what);
      cmp("inflate of Node's streams", () => wasm.strict(101, [zr, undefined]), () => inflateRaw(zr), what);
      cmp("inflate of Node's streams", () => wasm.strict(200, [gz]), () => gunzip(gz), what);
      cmp("inflate of Node's streams", () => wasm.strict(100, [zs]), () => src, what);
    }
  }
}
report("inflate of Node's streams", "inflate, inflateRaw and gunzip of Node's streams, levels 0-9, every strategy");

const DICT = textBytes(4000);
for (const [name, src] of SOURCES.slice(2)) {
  const zr = deflateRawSync(src, { dictionary: DICT });
  const zs = deflateSync(src, { dictionary: DICT });
  cmp("inflate with a dictionary", () => wasm.strict(101, [zr, DICT]), () => inflateRaw(zr, DICT), () => name);
  cmp("inflate with a dictionary", () => wasm.strict(101, [zr, DICT]), () => src, () => name);
  cmp("inflate with a dictionary", () => wasm.strict(101, [zr, undefined]), () => inflateRaw(zr), () => `${name}, no dictionary`);
  cmp("inflate with a dictionary", () => wasm.strict(100, [zs]), () => inflate(zs), () => `${name}, zlib stream with a dictionary`);
}
report("inflate with a dictionary", "inflateRaw after a dictionary, and zlib streams that need one");

/** streams cut short and with bytes flipped: each must give the same value or the same error */
function broken(section: string, name: string, z: Uint8Array, fns: [string, (x: Uint8Array) => unknown, (x: Uint8Array) => unknown][]): void {
  const L = z.length;
  const cuts = [0, 1, 2, 3, 5, 7, 9, 10, 11, Math.floor(L / 4), Math.floor(L / 2), L - 9, L - 5, L - 1].filter((c) => c >= 0 && c < L);
  for (const c of cuts) for (const [fname, rust, ts] of fns) cmp(section, () => rust(z.slice(0, c)), () => ts(z.slice(0, c)), () => `${name} ${fname} cut to ${c} of ${L}`);
  for (let k = 0; k < 40; k++) {
    const flipped = z.slice();
    const at = int(L);
    flipped[at] ^= 1 + int(255);
    if (k % 4 === 0) flipped[int(L)] ^= 1 + int(255);
    for (const [fname, rust, ts] of fns) cmp(section, () => rust(flipped), () => ts(flipped), () => `${name} ${fname} with byte ${at} flipped`);
  }
}
const BROKEN_SOURCES: [string, Uint8Array][] = [SOURCES[2]!, SOURCES[3]!, SOURCES[4]!, ["a x 5000", new Uint8Array(5000).fill(97)]];
for (const [name, src] of BROKEN_SOURCES) {
  for (const [level, strategy] of [
    [0, constants.Z_DEFAULT_STRATEGY],
    [6, constants.Z_DEFAULT_STRATEGY],
    [9, constants.Z_FIXED],
    [9, constants.Z_HUFFMAN_ONLY],
  ] as const) {
    const opts = { level, strategy };
    const fns: [string, (x: Uint8Array) => unknown, (x: Uint8Array) => unknown][] = [
      ["inflate", (x) => wasm.strict(100, [x]), (x) => inflate(x)],
      ["inflateRaw", (x) => wasm.strict(101, [x, undefined]), (x) => inflateRaw(x)],
      ["gunzip", (x) => wasm.strict(200, [x]), (x) => gunzip(x)],
    ];
    broken("broken streams", `${name} level ${level} strategy ${strategy}`, deflateSync(src, opts), fns.slice(0, 1));
    broken("broken streams", `${name} level ${level} strategy ${strategy}`, deflateRawSync(src, opts), fns.slice(1, 2));
    broken("broken streams", `${name} level ${level} strategy ${strategy}`, gzipSync(src, opts), fns.slice(2, 3));
  }
}
report("broken streams", "inflate, inflateRaw and gunzip of Node's streams cut short and with bytes flipped");

// ---- gunzip's header: every optional part, then broken ----------------------------------------------------------------

function gzipWithFlags(src: Uint8Array, flags: number): Uint8Array {
  const parts: number[] = [0x1f, 0x8b, 8, flags, 0, 0, 0, 0, 0, 3];
  if (flags & 4) parts.push(5, 0, ...enc("xxxxx"));
  if (flags & 8) parts.push(...enc("name.txt"), 0);
  if (flags & 16) parts.push(...enc("a comment"), 0);
  if (flags & 2) parts.push(0x12, 0x34);
  const body = deflateRawSync(src);
  return Uint8Array.from([...parts, ...body, 0, 0, 0, 0, 0, 0, 0, 0]);
}
for (const [name, src] of [SOURCES[1]!, SOURCES[2]!, SOURCES[3]!]) {
  for (const flags of [0, 2, 4, 8, 16, 30]) {
    const gz = gzipWithFlags(src, flags);
    cmp("gunzip header", () => wasm.strict(200, [gz]), () => gunzip(gz), () => `${name}, flags ${flags}`);
    cmp("gunzip header", () => wasm.strict(200, [gz]), () => src, () => `${name}, flags ${flags}`);
    broken("gunzip header", `${name}, flags ${flags}`, gz, [["gunzip", (x) => wasm.strict(200, [x]), (x) => gunzip(x)]]);
  }
}
// a gzip file whose header says more than the file holds
for (const bad of [[0x1f, 0x8b, 8, 4], [0x1f, 0x8b, 8, 8], [0x1f, 0x8b, 8, 31], [0x1f, 0x8b]]) {
  const f = Uint8Array.from([...bad, 0, 0, 0, 0, 0, 3, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9]);
  cmp("gunzip header", () => wasm.strict(200, [f]), () => gunzip(f), () => `truncated header ${bad.join(" ")}`);
}
report("gunzip header", "gunzip's header flags (FEXTRA, FNAME, FCOMMENT, FHCRC), and headers cut short");

// ---- 20 MB, timed ------------------------------------------------------------------------------------------------------

{
  const big = new Uint8Array(20_000_000);
  for (let i = 0; i < big.length; i++) big[i] = i > 97 && rnd() < 0.6 ? big[i - 97]! : 32 + int(90);
  const ms = (f: () => unknown): number => {
    const t = performance.now();
    f();
    return performance.now() - t;
  };

  let zTs: Uint8Array = new Uint8Array(0);
  const deflateTs = ms(() => (zTs = deflate(big)));
  let zRust: Uint8Array = new Uint8Array(0);
  const deflateRust = ms(() => (zRust = wasm.strict(102, [big]) as Uint8Array));
  check(differ(zRust, zTs) === "", `20 MB deflate gives the same ${zTs.length.toLocaleString("en")} bytes: TypeScript ${deflateTs.toFixed(0)} ms, codecs.wasm ${deflateRust.toFixed(0)} ms`);

  const z = deflateSync(big, { level: 6 });
  let outTs: Uint8Array = new Uint8Array(0);
  const inflateTs = ms(() => (outTs = inflate(z)));
  let outRust: Uint8Array = new Uint8Array(0);
  const inflateRust = ms(() => (outRust = wasm.strict(100, [z]) as Uint8Array));
  check(differ(outRust, big) === "" && differ(outTs, big) === "", `20 MB inflate gives the input back: TypeScript ${inflateTs.toFixed(0)} ms, codecs.wasm ${inflateRust.toFixed(0)} ms`);
  console.log(`     20 MB: deflate ${deflateTs.toFixed(0)} ms in TypeScript, ${deflateRust.toFixed(0)} ms in codecs.wasm; inflate ${inflateTs.toFixed(0)} ms, ${inflateRust.toFixed(0)} ms`);
}

// ---- small inputs: what the module costs per call (index.ts routes the sizes measured here) -----------------------

const avgUs = (reps: number, f: () => unknown): number => {
  const t = performance.now();
  for (let i = 0; i < reps; i++) f();
  return ((performance.now() - t) * 1000) / reps;
};
for (const n of [16, 256, 4096, 65536]) {
  const data = textBytes(n);
  const reps = Math.max(200, Math.floor(2_000_000 / n));
  const dTs = avgUs(reps, () => deflate(data));
  const dRust = avgUs(reps, () => wasm.strict(102, [data]));
  console.log(`     deflate of ${n} bytes: ${dTs.toFixed(1)} us TypeScript, ${dRust.toFixed(1)} us codecs.wasm`);
}
for (const n of [8, 16, 32, 64, 128, 256, 1024, 8192]) {
  const z = deflateSync(textBytes(n));
  const reps = 4000;
  const iTs = avgUs(reps, () => inflate(z));
  const iRust = avgUs(reps, () => wasm.strict(100, [z]));
  console.log(`     inflate of a ${z.length}-byte stream: ${iTs.toFixed(2)} us TypeScript, ${iRust.toFixed(2)} us codecs.wasm`);
}
for (const n of [8, 16, 32, 64, 128, 256, 1024, 8192]) {
  const gz = gzipSync(textBytes(n));
  const gTs = avgUs(4000, () => gunzip(gz));
  const gRust = avgUs(4000, () => wasm.strict(200, [gz]));
  console.log(`     gunzip of a ${gz.length}-byte file: ${gTs.toFixed(2)} us TypeScript, ${gRust.toFixed(2)} us codecs.wasm`);
}

// ---- routing: index.ts through the module (below and above its threshold), then with no module -----------------------

{
  const small = textBytes(40);
  const big = textBytes(30_000);
  const zSmall = deflateSync(small);
  const zBig = deflateSync(big);
  const rawBig = deflateRawSync(big, { dictionary: DICT });
  const gzSmall = gzipSync(small);
  const gzBig = gzipSync(big);
  const same = (a: unknown, b: unknown): boolean => differ(a, b) === "";
  check(
    same(routed.deflate(small), deflate(small)) &&
      same(routed.deflate(big), deflate(big)) &&
      same(routed.inflate(zSmall), small) &&
      same(routed.inflate(zBig), big) &&
      same(routed.inflateRaw(rawBig, DICT), big) &&
      same(routed.gunzip(gzSmall), small) &&
      same(routed.gunzip(gzBig), big),
    "index.ts with the module: deflate, inflate, inflateRaw and gunzip give the input back, below and above the threshold",
  );
}

// ---- routing: index.ts with no module gives the TypeScript's answers --------------------------------------------------

await wasm.use(null);
check(!wasm.inUse(), "with wasm.use(null), no module is in use");
{
  const data = textBytes(30_000);
  const z = deflateSync(data);
  const raw = deflateRawSync(data, { dictionary: DICT });
  const gz = gzipSync(data);
  let ok = differ(routed.deflate(data), deflate(data)) === "";
  ok = ok && differ(routed.inflate(z), inflate(z)) === "" && differ(routed.inflate(z), data) === "";
  ok = ok && differ(routed.inflateRaw(raw, DICT), inflateRaw(raw, DICT)) === "" && differ(routed.inflateRaw(raw, DICT), data) === "";
  ok = ok && differ(routed.gunzip(gz), gunzip(gz)) === "" && differ(routed.gunzip(gz), data) === "";
  ok = ok && differ(routed.inflateRaw(deflateRawSync(data)), data) === "";
  check(ok, "with no module, index.ts's inflate, inflateRaw, deflate and gunzip give the TypeScript's values");
  const broke = run(() => routed.inflate(new Uint8Array([1, 2, 3])));
  const want = run(() => inflate(new Uint8Array([1, 2, 3])));
  check("error" in broke && "error" in want && broke.error === want.error, `with no module, a damaged stream throws the same error: "${"error" in broke ? broke.error : ""}"`);
}

console.log(`\n${failures ? `${failures} FAILED` : "all passed"}`);
process.exit(failures ? 1 : 0);
