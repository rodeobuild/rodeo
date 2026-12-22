// Checks rodeo-format, the Rust every ported package builds on (../rust), against JavaScript's own functions. Run
// from web/:
//   npx tsx packages/format/src/wasm.check.ts
// It builds the probe crate (../rust/probe: each helper as an operation) to WebAssembly with rustup's cargo, then on
// thousands of made-up and edge inputs compares, to the bit and character:
// - values passed in and back (wasm.ts's encodeValue and value.rs): numbers (-0, NaN, whole and not), strings in any
//   script, arrays, objects with their keys' order, typed arrays and Maps;
// - earcut (earcut 3.0.1's numbers, holes, more than 80 points, degenerate rings) and the polygons triangulate makes;
// - Number(), parseFloat, parseInt, String(number), toFixed, Math.hypot, Math.min, Math.max, x | 0;
// - TextDecoder (UTF-8, UTF-16 either way), trim, split(/\s+/), split(/\r\n|\r|\n/), baseKey, decodeText and decodeLatin1;
// - a slot's fallback: NO_WASM with no module, an error passed through, a trap giving NO_WASM (and throwing in
//   strict) and the module started again after it;
// - renewal: a module past 64 MB that holds something (rodeo_held) is not started again, is once it has been idle for
//   IDLE_RENEW_MS holding nothing, is at once past 1 GB (once let go, where its caller comes back for what it holds:
//   CallOptions.comesBack), and a trap renews it at once; a burst of big calls keeps one
//   instance, a call inside the idle wait starts it over, and a call that leaves it holding cancels the wait.
// Set WASM_CHECK_ROUNDS to try more random inputs (default 1).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import earcut from "earcut";
import { triangulate, type Point3 } from "./geometry.ts";
import { det3, placementOf, treeTop } from "./tree.ts";
import type { MeshPart, MeshTreeInstance } from "./mesh.ts";
import { baseKey, decodeLatin1, decodeText } from "./text.ts";
import { decodeValue, differ, encodeValue, HandedToTypeScript, IDLE_RENEW_MS, letGoOfIdleMemory, NO_WASM, wasmSlot } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- build and start the probe --------------------------------------------------------------------------------

const packages = fileURLToPath(new URL("../../", import.meta.url));
const env = { ...process.env, PATH: `${homedir()}/.cargo/bin:${process.env.PATH}` };
execFileSync("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "-p", "rodeo-format-probe", "--quiet"], { cwd: packages, env, stdio: "inherit" });
const bytes = readFileSync(`${packages}target/wasm32-unknown-unknown/release/rodeo_format_probe.wasm`);

const slot = wasmSlot();
check(slot.call(0, 1) === NO_WASM && !slot.inUse(), "with no module, call gives NO_WASM");
await slot.use(bytes);
check(slot.inUse(), `the probe starts (${bytes.length.toLocaleString("en")} bytes)`);
const run = (op: number, input: unknown): unknown => slot.strict(op, input);
/** each input on its own, a trap given as "throws" (and the module started again), so the check says which input */
async function each(op: number, inputs: readonly unknown[]): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const input of inputs) {
    try {
      out.push(slot.strict(op, input));
    } catch (e) {
      if (!(e instanceof WebAssembly.RuntimeError)) throw e;
      out.push("throws");
      await slot.use(bytes);
    }
  }
  return out;
}

// ---- random inputs ----------------------------------------------------------------------------------------------

let seed = 20261208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const rounds = Number(process.env.WASM_CHECK_ROUNDS ?? 1);

const bitsView = new DataView(new ArrayBuffer(8));
/** a double from random bits: any of them, subnormals, NaN and Infinity included */
function anyDouble(): number {
  bitsView.setUint32(0, (rand() * 2 ** 32) >>> 0);
  bitsView.setUint32(4, (rand() * 2 ** 32) >>> 0);
  return bitsView.getFloat64(0);
}
const SPECIAL = [0, -0, NaN, Infinity, -Infinity, 1, -1, 0.5, -0.5, 1.5, 2.5, -2.5, 0.1, 0.2, 0.3, 1 / 3, 2 / 3, 1e21, 1e21 - 65536, 999999999999999900000, 1e-7, 1e-6, 9.999999e-7, 123e-20, 5e-324, -5e-324, 2.2250738585072014e-308, 1.7976931348623157e308, 2 ** 53, 2 ** 53 + 2, 2 ** 31, -(2 ** 31), 2 ** 31 - 1, 2 ** 32, 2 ** 32 + 0.5, -(2 ** 32) - 1, 4294967295.5, 1.005, 1.45, 8.345, 10.235, 0.000001, 0.0000001, 123.456, 1e100, 1.2e-100];
/** a double a file might hold: a few digits, or SPECIAL, or random bits */
function double(): number {
  const r = rand();
  if (r < 0.15) return pick(SPECIAL);
  if (r < 0.3) return anyDouble();
  if (r < 0.5) return (int(2_000_001) - 1_000_000) / 10 ** int(8);
  if (r < 0.65) return (int(40) - 20) / 8;
  if (r < 0.8) return (rand() - 0.5) * 10 ** (int(60) - 30);
  return int(2 ** 31) * (rand() < 0.5 ? -1 : 1) * 2 ** (int(40) - 20);
}

// JavaScript's white space and line ends, and a few that are not (U+180E, U+200B, U+0085)
const SPACES = [" ", "\t", "\n", "\r", "\v", "\f", "\u00a0", "\ufeff", "\u1680", "\u2000", "\u2005", "\u200a", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\u180e", "\u200b", "\u0085"];
const NUMBER_BITS = ["0", "1", "9", "42", "007", "123456789", "98765432109876543210", "00000000000000000000001", ".", ".", "e", "E", "+", "-", "-", "x", "0x", "0X", "0b", "0B", "0o", "0O", "a", "f", "F", "g", "z", "Infinity", "+Infinity", "-Infinity", "infinity", "inf", "NaN", "_", "e400", "e-400", "1e308", "1.7976931348623159e308", "2.4703282292062328e-324", "4.9406564584124654e-324", "9007199254740993", "0.1", "ff", "1_000", "٣", "１", ","];
function numberText(): string {
  let s = "";
  const n = 1 + int(5);
  for (let i = 0; i < n; i++) s += pick(NUMBER_BITS);
  if (rand() < 0.3) s = pick(SPACES) + s;
  if (rand() < 0.3) s += pick(SPACES);
  if (rand() < 0.1) s = String(double());
  if (rand() < 0.05) s = `${int(10)}.${"0123456789".repeat(1 + int(4)).slice(int(10))}e${int(40) - 20}`;
  return s;
}
const WORD_BITS = ["a", "bc", "1.5", "-2", "Ünï", "日本", "🙂", "x".repeat(40), ...SPACES, ...SPACES];
function wordsText(bits = WORD_BITS): string {
  let s = "";
  const n = int(10);
  for (let i = 0; i < n; i++) s += pick(bits);
  return s;
}

/** bytes that are mostly UTF-8, with the sequences a decoder must replace */
function utf8ish(): Uint8Array {
  const out: number[] = [];
  if (rand() < 0.2) out.push(0xef, 0xbb, 0xbf);
  const n = int(40);
  for (let i = 0; i < n; i++) {
    const r = rand();
    if (r < 0.4) out.push(0x20 + int(95));
    else if (r < 0.6) out.push(...new TextEncoder().encode(pick(["é", "ß", "日", "本", "🙂", "\u2028", "\ufeff", "\uffff"])));
    else if (r < 0.75) out.push(int(256));
    else
      out.push(
        ...pick([
          [0xc0, 0x80],
          [0xc1, 0xbf],
          [0xe0, 0x80, 0x80],
          [0xed, 0xa0, 0x80],
          [0xed, 0xbf, 0xbf],
          [0xf4, 0x90, 0x80, 0x80],
          [0xf5],
          [0xff],
          [0xe2, 0x82],
          [0xf0, 0x9f, 0x99],
          [0x80],
          [0xc3],
          [0xef, 0xbb, 0xbf],
        ]),
      );
  }
  return Uint8Array.from(out);
}

function utf16ish(): Uint8Array {
  const n = int(30);
  const out: number[] = [];
  if (rand() < 0.3) out.push(...pick([[0xff, 0xfe], [0xfe, 0xff]]));
  for (let i = 0; i < n; i++) {
    const r = rand();
    if (r < 0.5) out.push(0x20 + int(95), 0);
    else if (r < 0.6) out.push(0, 0x20 + int(95));
    else if (r < 0.75) out.push(int(256), pick([0xd8, 0xdb, 0xdc, 0xdf, 0xd9]));
    else out.push(int(256), int(256));
  }
  if (rand() < 0.2) out.push(int(256));
  return Uint8Array.from(out);
}

/** compares a batch: on a difference, says which input */
function same(what: string, got: unknown, want: unknown, inputs?: readonly unknown[]): void {
  const d = differ(got, want);
  if (!d) return check(true, what);
  const i = /^\[(\d+)\]/.exec(d)?.[1];
  const input = i !== undefined && inputs ? inputs[Number(i)] : undefined;
  check(false, `${what}: ${d}${input !== undefined ? ` (input ${JSON.stringify(input instanceof Uint8Array ? [...input] : input)})` : ""}`);
}

// ---- values both ways --------------------------------------------------------------------------------------------

function anyValue(depth = 0): unknown {
  const r = rand();
  if (depth > 3 || r < 0.35) {
    return pick<() => unknown>([
      () => undefined,
      () => null,
      () => rand() < 0.5,
      double,
      () => int(1000),
      () => -int(2 ** 31),
      () => wordsText(),
      () => "",
      () => "\ufeffstarts with a BOM",
    ])();
  }
  if (r < 0.5) return Array.from({ length: int(6) }, () => anyValue(depth + 1));
  if (r < 0.6) return Array.from({ length: 1 + int(6) }, double);
  if (r < 0.75) {
    const o: Record<string, unknown> = {};
    for (let i = int(6); i > 0; i--) o[pick(["a", "b", "zeta", "name", "1", "10", "-1", "日本", "", "__proto__x", "faces"])] = anyValue(depth + 1);
    return o;
  }
  if (r < 0.85) {
    const T = pick([Uint8Array, Float32Array, Float64Array, Uint16Array, Uint32Array, Int32Array] as const);
    const a = new T(int(20));
    for (let i = 0; i < a.length; i++) a[i] = T === Float64Array || T === Float32Array ? double() : int(2 ** 32);
    return a;
  }
  const m = new Map<unknown, unknown>();
  for (let i = int(4); i > 0; i--) m.set(pick<unknown>(["k", 1, 2.5, "日"]), anyValue(depth + 1));
  return m;
}

{
  const values = Array.from({ length: 400 * rounds }, () => anyValue());
  values.push(...Array.from({ length: 10 }, () => ({})), { "": 1 }, { "": { "": 2 } }, { "a\u0000b": 3 }, { a: 4, b: 5 }, new Uint8Array(0), [], {}, new Map(), "a\u0000b", -0, [-0, NaN], [1, 2, 3], 2147483647, -2147483648, 2147483648, "x".repeat(100_000));
  same("values pass in and back unchanged", run(0, values), values, values);
  // the crate writes each object key once and numbers its later uses: many objects of one shape, keys that are
  // __proto__ (own keys, at any depth), the empty key and non-ASCII keys, each used again and again
  const shaped = Array.from({ length: 3000 }, (_, i) => ({ type: "LINE", layer: String(i % 7), shape: { kind: "polyline", points: [{ x: i, y: -i }], closed: i % 2 === 0 }, 日本: i, "": null }));
  const protoKeys = [JSON.parse('{"__proto__": 1, "a": 2}'), JSON.parse('{"a": 3, "__proto__": {"__proto__": [4], "a": 5}}'), JSON.parse('{"__proto__": null}')];
  const repeated = [shaped, protoKeys, shaped.slice(0, 3), { [Object.keys(shaped[0]!)[3]!]: "again" }];
  same("objects of one shape, __proto__ and non-ASCII keys pass in and back (each key crosses once)", run(0, repeated), repeated, repeated);
  // thousands of distinct keys (one object of 5,000, and many shapes of a few keys each), nested objects of one shape,
  // the same keys in another order (another shape), and objects of one shape holding objects of another
  const wide: Record<string, number> = {};
  for (let i = 0; i < 5000; i++) wide[`k${i}`] = i;
  const manyShapes = Array.from({ length: 2000 }, (_, i) => {
    const o: Record<string, unknown> = {};
    for (let j = 0; j <= i % 9; j++) o[`f${(i * 7 + j) % 300}`] = i % 3 === 0 ? [i, j] : { v: j };
    return o;
  });
  const nestedSame = Array.from({ length: 500 }, (_, i) => ({ a: { x: i, y: { z: [i] } }, b: { x: -i, y: { z: [] } }, c: i % 2 ? "s" : { x: 1 } }));
  const reordered = [{ a: 1, b: 2 }, { b: 3, a: 4 }, { a: 5, b: 6 }, { a: 7 }, { b: 8, a: 9, "": 10 }];
  const keyed = [wide, manyShapes, nestedSame, reordered, [wide, [wide]]];
  same("thousands of distinct keys, many shapes, nested objects of one shape and reordered keys pass in and back", run(0, keyed), keyed, keyed);
  same("encodeValue and decodeValue agree on those", decodeValue(encodeValue(keyed)), keyed, keyed);
  check(slot.call(0, [{ ["bad\ud800key"]: 1 }]) === NO_WASM, "an object key with an unpaired surrogate is left to the TypeScript");
  same("values still pass after the lone key", run(0, reordered), reordered, reordered);
  const lone = "a\ud800b\udc00c";
  check(slot.call(0, ["x", { name: lone }]) === NO_WASM, "a string with an unpaired surrogate is left to the TypeScript (UTF-8 cannot hold it)");
  same("a surrogate pair passes", run(0, "a\ud83d\ude42b"), "a🙂b");
  // long strings (4,096 units and more) are encoded once, natively: ASCII, two- and three-byte text, pairs, as keys, in
  // Maps and arrays among short ones, in order, and an unpaired surrogate in a long one still left to the TypeScript
  const longs: unknown[] = [];
  const unit = ["a", "é", "日", "\ud83d\ude42", "\u0000", "\u07ff", "\uffff"];
  for (let i = 0; i < 60; i++) {
    let s = "";
    const n = 4090 + int(20000);
    while (s.length < n) s += pick(unit);
    longs.push(i % 3 === 0 ? s : i % 3 === 1 ? { [s]: "v", k: s } : new Map<unknown, unknown>([[s, [s, "short", s]], ["x", s]]));
  }
  same("long strings pass in and back unchanged", run(0, longs), longs, longs);
  same("encodeValue and decodeValue agree on long strings", decodeValue(encodeValue(longs)), longs, longs);
  const longLone = "a".repeat(5000) + "\udc00" + "b".repeat(5000);
  check(slot.call(0, ["x".repeat(5000), { name: longLone }]) === NO_WASM, "a long string with an unpaired surrogate is left to the TypeScript");
  const encoded = encodeValue([longLone, "y".repeat(5000)]);
  check(differ(decodeValue(encoded), [longLone.replace("\udc00", "\ufffd"), "y".repeat(5000)]) === "", "encodeValue writes a long string's unpaired surrogate as U+FFFD, as TextEncoder does");
  same("values still pass after a long unpaired surrogate", run(0, longs.slice(0, 5)), longs.slice(0, 5), longs.slice(0, 5));
  same("encodeValue and decodeValue agree with the crate", decodeValue(encodeValue(values)), values, values);
  const big = new Float64Array(5_000_000).map((_, i) => i * 0.1);
  const t = performance.now();
  same("40 MB of doubles pass in and back", run(0, big), big);
  console.log(`     (${(performance.now() - t).toFixed(0)} ms)`);
}

// ---- earcut ------------------------------------------------------------------------------------------------------

function ring(n: number, cx: number, cy: number, r: number, wobble: number, snap: boolean): number[] {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = r * (1 - wobble * rand());
    let x = cx + Math.cos(a) * rr;
    let y = cy + Math.sin(a) * rr;
    if (snap) [x, y] = [Math.round(x), Math.round(y)];
    pts.push(x, y);
  }
  return pts;
}
{
  const cases: [number[], number[], number][] = [];
  for (let k = 0; k < 300 * rounds; k++) {
    const snap = rand() < 0.3;
    const n = pick([3, 4, 5, 8, 20, 79, 80, 81, 150, 400]);
    const scale = pick([1, 10, 1000, 1e-3, 1e6]);
    let data = ring(n, 0, 0, scale, pick([0, 0.3, 0.9]), snap);
    const holes: number[] = [];
    for (let h = rand() < 0.4 ? 1 + int(4) : 0; h > 0; h--) {
      holes.push(data.length / 2);
      const r = scale * 0.15;
      data = data.concat(ring(3 + int(12), (rand() - 0.5) * scale, (rand() - 0.5) * scale, r, 0.5, snap).reverse());
    }
    if (rand() < 0.1) {
      data = Array.from({ length: 2 * (3 + int(30)) }, () => Math.round(rand() * 10));
      holes.length = 0;
    }
    if (rand() < 0.05) data.push(data[0]!, data[1]!);
    if (rand() < 0.1) {
      // three numbers a point: z between
      const d3: number[] = [];
      for (let i = 0; i < data.length; i += 2) d3.push(data[i]!, data[i + 1]!, rand());
      cases.push([d3, holes, 3]);
    } else cases.push([data, holes, 2]);
  }
  cases.push([[], [], 2], [[0, 0, 1, 1], [], 2], [[0, 0, 1, 0, 2, 0], [], 2], [[0, 0, 0, 0, 0, 0, 0, 0], [], 2], [[0, 0, 1, 0, 1, 1, 0, 1, NaN, 0.5], [], 2], [[0, 0, 4, 0, 4, 4], [5], 2]);
  // non-finite and huge coordinates (meshPieces hands a face's flattened corners here): NaN, ±Infinity and ±1e308 in
  // rings of a few corners, of more than 80 corners (the z-order hash), with holes, and in three numbers a point
  const odd = [NaN, Infinity, -Infinity, 1e308, -1e308, 0, 1, -0];
  for (let k = 0; k < 400 * rounds; k++) {
    const n = pick([3, 4, 5, 6, 9, 20, 81, 120]);
    const dim = rand() < 0.15 ? 3 : 2;
    const poisoned = rand() < 0.5 ? 1 + int(3) : 0;
    let data: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      data.push(Math.cos(a) * 10, Math.sin(a) * 10);
      if (dim === 3) data.push(rand());
    }
    for (let p = 0; p < poisoned; p++) data[int(data.length)] = pick(odd);
    if (rand() < 0.2) data = data.map((c) => (rand() < 0.1 ? pick(odd) : c));
    // holes (2D only): up to three small triangles (40 now and then, so the queue of holes sorts past V8's short runs), their points poisoned now and then, so a hole's sort can meet NaN
    const holes: number[] = [];
    if (rand() < 0.4 && dim === 2) {
      for (let h = 1 + int(rand() < 0.1 ? 40 : 3); h > 0; h--) {
        holes.push(data.length / 2);
        const [cx, cy, r] = [(rand() - 0.5) * 6, (rand() - 0.5) * 6, 0.2 + rand()];
        const tri = [cx, cy, cx + r, cy, cx, cy + r].map((c) => (rand() < 0.15 ? pick(odd) : c));
        data = data.concat(tri);
      }
    }
    // three numbers a point read as pairs (meshPieces' flat list when the dropped axis is NaN): an odd count of numbers
    cases.push([data, holes, dim === 3 && rand() < 0.5 ? 2 : dim]);
  }
  cases.push([[NaN, 0, 1, 0, 0, 1], [], 2], [[0, 0, Infinity, 0, 0, 1], [], 2], [[0, 0, 1e308, 1e308, -1e308, 0], [], 2], [[NaN, NaN, NaN, NaN, NaN, NaN], [], 2]);
  const got = await each(1, cases);
  const want = cases.map(([d, h, dim]) => {
    try {
      return earcut(d, h.length ? h : undefined, dim);
    } catch {
      return "throws";
    }
  });
  console.log(`     earcut: ${want.filter((w) => w === "throws").length} of ${cases.length} throw in the TypeScript: ${JSON.stringify(cases[want.indexOf("throws")])}`);
  same(`earcut gives earcut 3.0.1's triangles, or throws where it does (${cases.length} polygons, holes, > 80 points, degenerate)`, got, want, cases);
}

// ---- triangulate ---------------------------------------------------------------------------------------------------

{
  const polys: Point3[][] = [];
  for (let k = 0; k < 400 * rounds; k++) {
    const n = pick([0, 1, 2, 3, 3, 4, 5, 6, 9, 30, 100]);
    const flat = ring(n, 0, 0, 1, pick([0, 0.4, 0.95]), rand() < 0.2);
    const [a, b] = [rand() * 6, rand() * 6];
    const at = [rand() * 100, rand() * 100, rand() * 100];
    const pts: Point3[] = [];
    for (let i = 0; i < flat.length; i += 2) {
      const [x, y, z] = [flat[i]!, flat[i + 1]!, rand() < 0.05 ? rand() * 0.01 : 0];
      const [y1, z1] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
      const [x2, y2] = [x * Math.cos(b) - y1 * Math.sin(b), x * Math.sin(b) + y1 * Math.cos(b)];
      pts.push([x2 + at[0]!, y2 + at[1]!, z1 + at[2]!]);
    }
    if (rand() < 0.05) pts.push(pts[0] ?? [0, 0, 0]);
    if (rand() < 0.05) for (let i = 0; i < pts.length; i++) pts[i] = [pts[i]![0], pts[i]![1], 5];
    polys.push(pts);
  }
  polys.push([[0, 0, 0], [1, 1, 1], [2, 2, 2]], [[0, 0, 0], [1, 0, 0], [1, 0, 0], [0, 0, 0]]);
  const got = run(11, polys.map((p) => p.flat()));
  const want = polys.map((p) => triangulate(p).flat());
  same(`triangulate gives the TypeScript's triangles (${polys.length} polygons in 3D, convex and not, flat)`, got, want, polys);
}

// ---- numbers -------------------------------------------------------------------------------------------------------

{
  const texts = Array.from({ length: 3000 * rounds }, numberText);
  texts.push("", " ", "\u00a0", "0x", "0x1g", "-0", "+0", "-0x10", "1.", ".5", "5.", ".", "+.5", "-.5e-3", "1e", "1e+", "Infinityx", "0b102", "0o78", "  12  ", "\ufeff7\ufeff", "\u180e1", "1\u200b");
  same(`Number(text) (${texts.length} texts)`, run(2, texts), texts.map((s) => Number(s)), texts);
  same("parseFloat(text)", run(9, texts), texts.map((s) => parseFloat(s)), texts);
  for (const radix of [0, 2, 3, 4, 7, 8, 10, 12, 16, 20, 32, 36, 1, 37]) same(`parseInt(text, ${radix})`, run(10, [texts, radix]), texts.map((s) => parseInt(s, radix)), texts);

  const xs = Array.from({ length: 5000 * rounds }, double);
  xs.push(...SPECIAL);
  same(`String(number) (${xs.length} numbers)`, run(3, xs), xs.map(String), xs);
  for (const digits of [0, 1, 2, 3, 4, 6, 10, 15, 17, 20, 25, 100]) {
    same(`toFixed(${digits})`, run(4, [xs, digits]), xs.map((x) => x.toFixed(digits)), xs);
  }
  const halves = Array.from({ length: 2000 }, (_, i) => (i - 1000) / 8 + (i % 3 === 0 ? 1e-9 : 0));
  for (const digits of [0, 1, 2]) same(`toFixed(${digits}) on ties`, run(4, [halves, digits]), halves.map((x) => x.toFixed(digits)), halves);

  // the push variants (push_num, push_fixed) append the same text into one String, numbers joined by "|"
  {
    const view = new DataView(new ArrayBuffer(8));
    /** v and the next doubles up and down */
    const neighbours = (v: number): number[] => {
      view.setFloat64(0, v);
      const b = view.getBigUint64(0);
      view.setBigUint64(0, b + 1n);
      const up = view.getFloat64(0);
      view.setBigUint64(0, b - 1n);
      return [v, up, view.getFloat64(0)];
    };
    const many: number[] = [];
    for (let i = 0; i < 400_000 * rounds; i++) many.push(anyDouble());
    for (let e = -323; e <= 308; e++) for (const v of neighbours(Number(`1e${e}`))) many.push(v, -v);
    for (const base of [2 ** 53, 1e21, 1e15, 2 ** 31, 2 ** 32, 2 ** 63, 2 ** 64]) for (let k = -5; k <= 5; k++) many.push(base + k);
    for (let i = 0; i < 100_000; i++) many.push((int(2_000_001) - 1_000_000) / 10 ** int(12), (rand() * 2 ** 52) * 2 ** -int(60));
    many.push(...SPECIAL, Number.MAX_VALUE, -Number.MAX_VALUE, Number.MIN_VALUE, 2 ** -1074 * 3, 2 ** 1023 * 1.5);
    same(`push_num into one String (${many.length} numbers)`, run(41, many), many.map(String).join("|"), many);
    // toFixed: the halves (odd m over 2^(digits+1), exact in binary) and the decimals k + 0.5 × 10^-digits, for every
    // digit count from 0 to 25, then 30 and 100 on a slice
    for (const digits of [...Array.from({ length: 26 }, (_, d) => d), 30, 100]) {
      const xsD: number[] = [];
      const n = digits <= 25 ? 4000 : 500;
      for (let i = 0; i < n; i++) {
        const odd = Math.floor(rand() * 2 ** 52) * 2 + 1;
        xsD.push(odd * 2 ** -(Math.min(digits, 1074) + 1), -(odd * 2 ** -(Math.min(digits, 1074) + 1)));
        xsD.push((int(4001) - 2000 + 0.5) * 10 ** -Math.min(digits, 25));
        xsD.push(neighbours(odd * 2 ** -(Math.min(digits, 1074) + 1))[1]!);
      }
      xsD.push(...many.slice(0, 20_000), ...SPECIAL);
      same(`push_fixed(${digits}) into one String (${xsD.length} numbers)`, run(42, [xsD, digits]), xsD.map((x) => x.toFixed(digits)).join("|"), xsD);
    }
  }

  same("x | 0", run(13, xs), xs.map((x) => x | 0), xs);

  // timing: a million mixed numbers (whole, two or three decimals, and random digits), the old functions and the push
  // variants in the module (a loop inside it, only the total length crosses back) against String and toFixed in JavaScript
  {
    const mixed: number[] = [];
    for (let i = 0; i < 1_000_000; i++) {
      const r = i % 4;
      mixed.push(r === 0 ? (int(2_000_001) - 1_000_000) / 1000 : r === 1 ? int(100_000) : r === 2 ? rand() * 1000 : int(4_000_001) / 8 - 250_000);
    }
    const lengthTs = mixed.reduce((n, x) => n + String(x).length, 0);
    let t = performance.now();
    const tsString = mixed.reduce((n, x) => n + String(x).length, 0);
    const msTsString = performance.now() - t;
    const best = (fn: () => unknown): { ms: number; value: unknown } => {
      let ms = Infinity;
      let value: unknown;
      for (let k = 0; k < 3; k++) {
        const s = performance.now();
        value = fn();
        ms = Math.min(ms, performance.now() - s);
      }
      return { ms, value };
    };
    const oldNum = best(() => run(43, mixed));
    const newNum = best(() => run(44, mixed));
    check(oldNum.value === lengthTs && newNum.value === lengthTs && tsString === lengthTs, `String(number) of a million mixed numbers: the same lengths in all three (${lengthTs.toLocaleString("en")} characters)`);
    console.log(`     a million mixed numbers, String: TypeScript ${msTsString.toFixed(0)} ms, module num_to_string (old) ${oldNum.ms.toFixed(0)} ms, push_num ${newNum.ms.toFixed(0)} ms`);
    const lengthFixed = mixed.reduce((n, x) => n + x.toFixed(3).length, 0);
    t = performance.now();
    mixed.reduce((n, x) => n + x.toFixed(3).length, 0);
    const msTsFixed = performance.now() - t;
    const oldFixed = best(() => run(45, [mixed, 3]));
    const newFixed = best(() => run(46, [mixed, 3]));
    check(oldFixed.value === lengthFixed && newFixed.value === lengthFixed, `toFixed(3) of a million mixed numbers: the same lengths (${lengthFixed.toLocaleString("en")} characters)`);
    console.log(`     a million mixed numbers, toFixed(3): TypeScript ${msTsFixed.toFixed(0)} ms, module to_fixed (old) ${oldFixed.ms.toFixed(0)} ms, push_fixed ${newFixed.ms.toFixed(0)} ms`);
    // six digits, as the DXF writer writes its numbers
    const lengthFixed6 = mixed.reduce((n, x) => n + x.toFixed(6).length, 0);
    t = performance.now();
    mixed.reduce((n, x) => n + x.toFixed(6).length, 0);
    const msTsFixed6 = performance.now() - t;
    const newFixed6 = best(() => run(46, [mixed, 6]));
    check(newFixed6.value === lengthFixed6, `toFixed(6) of a million mixed numbers: the same lengths (${lengthFixed6.toLocaleString("en")} characters)`);
    console.log(`     a million mixed numbers, toFixed(6): TypeScript ${msTsFixed6.toFixed(0)} ms, push_fixed ${newFixed6.ms.toFixed(0)} ms`);
  }
  const lists = Array.from({ length: 2000 * rounds }, () => Array.from({ length: int(6) }, () => (rand() < 0.1 ? pick([NaN, Infinity, -Infinity, -0, 0]) : double())));
  same("Math.hypot", run(12, lists), lists.map((l) => Math.hypot(...l)), lists);
  const pairs = Array.from({ length: 2000 }, () => [rand() < 0.3 ? pick([NaN, -0, 0, Infinity]) : double(), rand() < 0.3 ? pick([NaN, -0, 0, -Infinity]) : double()] as const);
  same("Math.min and Math.max", run(17, pairs), pairs.flatMap(([a, b]) => [Math.min(a, b), Math.max(a, b)]), pairs);
}

// ---- maths functions: the engine's own, through the module's imports -------------------------------------------

{
  const xs = Array.from({ length: 20000 * rounds }, () => (rand() < 0.2 ? double() : (rand() - 0.5) * pick([1, 2, 7, 100, 1e4, 1e8])));
  xs.push(...SPECIAL, Math.PI, Math.PI / 2, Math.PI / 4, -Math.PI, 1e-300, 709.78, -745.1, 0.7, 1 - 1e-16, 1 + 1e-15);
  const UNARY = ["sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh", "exp", "expm1", "log", "log1p", "log2", "log10", "cbrt", "sqrt", "fround", "round"] as const;
  const math = Math as unknown as Record<string, (...a: number[]) => number>;
  const differs: string[] = [];
  for (const name of UNARY) {
    const got = run(19, [name, xs]) as number[];
    const bad = xs.filter((x, i) => !Object.is(got[i], math[name]!(x)));
    if (bad.length) differs.push(`${name} (${bad.length} of ${xs.length}, as at ${bad[0]})`);
  }
  const pairs = Array.from({ length: 20000 * rounds }, () => [rand() < 0.2 ? double() : (rand() - 0.5) * 20, rand() < 0.3 ? pick([0.5, 2, 3, -1, -0.5, 1 / 3, 0, -0, NaN, Infinity]) : (rand() - 0.5) * 20]).flat();
  for (const name of ["atan2", "pow", "hypot"] as const) {
    const got = run(20, [name, pairs]) as number[];
    let bad = 0;
    let at = "";
    for (let i = 0; i < got.length; i++) if (!Object.is(got[i], math[name]!(pairs[2 * i]!, pairs[2 * i + 1]!)) && bad++ === 0) at = `${pairs[2 * i]}, ${pairs[2 * i + 1]}`;
    if (bad) differs.push(`${name} (${bad} of ${got.length}, as at ${at})`);
  }
  const triples = Array.from({ length: 6000 }, () => (rand() < 0.1 ? pick([NaN, Infinity, -0, 0]) : double()));
  const h3 = run(21, triples) as number[];
  for (let i = 0; i < h3.length; i++) if (!Object.is(h3[i], Math.hypot(triples[3 * i]!, triples[3 * i + 1]!, triples[3 * i + 2]!))) {
    differs.push(`hypot of three (as at ${triples.slice(3 * i, 3 * i + 3).join(", ")})`);
    break;
  }
  check(!differs.length, `Math's functions give the engine's own numbers (${UNARY.length + 4} functions, ${xs.length.toLocaleString("en")} numbers each)${differs.length ? `: ${differs.join("; ")} differ` : ""}`);
  run(22, 1000);
  run(23, 1000);
  let t = performance.now();
  run(22, 2_000_000);
  const viaEngine = performance.now() - t;
  t = performance.now();
  run(23, 2_000_000);
  console.log(`     2,000,000 sines: ${viaEngine.toFixed(0)} ms through the engine's Math.sin, ${(performance.now() - t).toFixed(0)} ms in Rust's own`);
}

// ---- text ----------------------------------------------------------------------------------------------------------

{
  const blobs = Array.from({ length: 2000 * rounds }, utf8ish);
  same("TextDecoder's UTF-8 (BOM dropped, bad bytes as U+FFFD)", blobs.map((b) => run(5, b)), blobs.map((b) => new TextDecoder().decode(b)), blobs);
  const wide = Array.from({ length: 2000 * rounds }, utf16ish);
  for (const be of [false, true]) same(`TextDecoder's UTF-16 ${be ? "BE" : "LE"}`, wide.map((b) => run(6, [b, be])), wide.map((b) => new TextDecoder(be ? "utf-16be" : "utf-16le").decode(b)), wide);
  for (const be of [false, true]) same(`TextDecoder's UTF-16 ${be ? "BE" : "LE"} with ignoreBOM`, wide.map((b) => run(6, [b, be, true])), wide.map((b) => new TextDecoder(be ? "utf-16be" : "utf-16le", { ignoreBOM: true }).decode(b)), wide);
  const texts = [...blobs, ...wide];
  same("decodeText", texts.map((b) => run(16, b)), texts.map(decodeText), texts);
  const latin = [...blobs, Uint8Array.from({ length: 256 }, (_, i) => i), Uint8Array.from({ length: 10000 }, () => int(256))];
  same("decodeLatin1", run(25, latin), latin.map(decodeLatin1), latin);
  // the table against the runtime's own windows-1252 where it has one (browsers do; Node gives C1 controls for 0x80 to 0x9f)
  const cp1252 = new TextDecoder("windows-1252").decode(Uint8Array.of(0x80)) === "\u20ac";
  same(`decodeLatin1 against TextDecoder("windows-1252")${cp1252 ? "" : " outside 0x80 to 0x9f"}`, latin.map(decodeLatin1).map((s) => (cp1252 ? s : s.replace(/[^\0-\x7f\xa0-\xff]/g, ""))), latin.map((b) => (cp1252 ? new TextDecoder("windows-1252").decode(b) : new TextDecoder("windows-1252").decode(b.filter((x) => x < 0x80 || x >= 0xa0)))), latin);

  const lines = Array.from({ length: 3000 * rounds }, () => wordsText());
  lines.push("", " ", "  a  ", "\u3000x\u3000", "a\u180eb", "a\u200bb", "a\u0085b");
  same("split(/\\s+/)", run(7, lines), lines.map((s) => s.split(/\s+/)), lines);
  same("trim()", run(8, lines), lines.map((s) => s.trim()), lines);
  const breaks = Array.from({ length: 2000 * rounds }, () => wordsText(["a", "bc", "\r", "\n", "\r\n", "\n\r", " ", "日"]));
  same("split(/\\r\\n|\\r|\\n/)", breaks.map((s) => run(14, [s])), breaks.map((s) => s.split(/\r\n|\r|\n/)), breaks);
  const cuts = Array.from({ length: 3000 * rounds }, () => {
    const b = Uint8Array.from({ length: int(12) }, () => int(256));
    const at = (): number => pick([0, 1, -1, -2, 5, 11, 12, 13, 100, -100, int(15) - 7, 2.7, -1.5, -0.5, NaN, Infinity, -Infinity]);
    return [b, at(), at()] as [Uint8Array, number, number];
  });
  same("subarray", run(24, cuts), cuts.map(([b, s, e]) => b.subarray(s, e)), cuts);
  const picks = cuts.map(([b, s, e]) => [[...b].map((x) => x - 128 + (x & 1 ? 0.5 : 0)), pick([0, 1, 3, -0, -1, 0.5, 11, 12, 13, NaN, Infinity, int(14)]), s, e] as [number[], number, number, number]);
  same("arr[i] and arr.slice", run(26, picks), picks.map(([a, i, s, e]) => [a[i], a.slice(s, e)]), picks);
  const strCuts = cuts.map(([b, s, e]) => [wordsText(["a", "bc", "é", "日本", " ", "x"]).slice(0, 1 + (b[0] ?? 0) % 12), s, e] as [string, number, number]);
  same("s.slice", run(27, strCuts), strCuts.map(([t, s, e]) => t.slice(s, e)), strCuts);
  const paths = ["a/b/C.OFF", "C:\\Models\\Part.STL", "no-folder.Txt", "", "/", "a/", "dir\\", "ΑΣ/ΟΔΟΣ.obj", "İstanbul.dxf", "ǅ/ẞ.ifc", "a/b\\c/D"];
  same("baseKey", run(15, paths), paths.map(baseKey), paths);
  // treeTop: parts, instances and shapes naming groups (or none, or "", or all the same one), each list in order
  const groupNames = [undefined, undefined, "", "A", "B", "A", "Wall", "日本", "constructor", "__proto__"];
  const item = (kind: string, k: number): Record<string, unknown> => {
    const g = pick(groupNames);
    return { name: `${kind}${k}`, ...(g === undefined ? {} : { group: g }), n: k };
  };
  const trees = Array.from({ length: 2000 * rounds }, () => {
    const one = rand() < 0.2 ? pick(groupNames) : null;
    const make = (kind: string, max: number): Record<string, unknown>[] =>
      Array.from({ length: int(max) }, (_, k) => (one === null ? item(kind, k) : { name: `${kind}${k}`, ...(one === undefined ? {} : { group: one }) }));
    return [make("p", 7), make("i", 4), make("s", rand() < 0.5 ? 0 : 4)] as [Record<string, unknown>[], Record<string, unknown>[], Record<string, unknown>[]];
  });
  same("treeTop", run(29, trees), trees.map(([p, i, sh]) => treeTop(p as unknown as MeshPart[], i as unknown as MeshTreeInstance[], sh as { group?: string }[])), trees);
  const mats = Array.from({ length: 2000 * rounds }, () => Array.from({ length: 16 }, () => pick([0, 1, -1, -0, 0.5, 1e-300, 1e300, NaN, rand() * 200 - 100])));
  same("placementOf", run(30, mats), mats.map(placementOf), mats);
  same("det3", run(31, mats), mats.map((m) => det3(m.slice(0, 12))), mats);
}

// ---- the slot's fallback -------------------------------------------------------------------------------------------

{
  let message = "";
  try {
    slot.call(99, null);
  } catch (e) {
    message = (e as Error).message;
  }
  check(message === "no operation 99", `a crate's error is thrown as an Error ("${message}")`);
  check(slot.call(18, null) === NO_WASM && !slot.inUse(), "a trap gives NO_WASM, and the module is out of use");
  await new Promise((r) => setTimeout(r, 50));
  check(slot.inUse() && differ(slot.call(0, [1, "two"]), [1, "two"]) === "", "the module is started again after a trap");
  let trapped = false;
  try {
    slot.strict(18, null);
  } catch (e) {
    trapped = e instanceof WebAssembly.RuntimeError;
  }
  check(trapped, "strict throws the trap, so a check cannot pass on the TypeScript");
  await new Promise((r) => setTimeout(r, 50));
  check(slot.inUse() && slot.call(28, 1000) === 1000, "a recursion 1,000 deep runs in the module");
  check(slot.call(28, 1e8) === NO_WASM && !slot.inUse(), "a recursion that runs out of stack gives NO_WASM, and the module is out of use");
  await new Promise((r) => setTimeout(r, 50));
  check(slot.inUse() && slot.call(28, 1000) === 1000 && differ(slot.call(0, [1, "two"]), [1, "two"]) === "", "the module is started again after running out of stack");
  let overflowed = false;
  try {
    slot.strict(28, 1e8);
  } catch (e) {
    overflowed = e instanceof RangeError;
  }
  check(overflowed, "strict throws the overflow's RangeError");
  await new Promise((r) => setTimeout(r, 50));
  check(slot.inUse() && slot.call(40, "a reason") === NO_WASM && slot.inUse(), "a module handing its input to the TypeScript gives NO_WASM, and stays in use (no trap)");
  let handed: unknown = null;
  try {
    slot.strict(40, "a reason");
  } catch (e) {
    handed = e;
  }
  check(handed instanceof HandedToTypeScript && (handed as Error).message === "a reason", "strict throws a HandedToTypeScript with the module's reason");
  check(differ(slot.call(0, [1, "two"]), [1, "two"]) === "", "the module answers the next call");
  let refused = "";
  try {
    slot.call(0, new Int8Array(2));
  } catch (e) {
    refused = (e as Error).message;
  }
  check(refused.startsWith("only Uint8"), "a value that cannot be passed is refused before any room is taken");
  // a value nested too deep for the encoder's recursion: NO_WASM (not a thrown RangeError), then the next call still works
  let deep: unknown = 1;
  for (let i = 0; i < 5000; i++) deep = [deep];
  check(slot.call(0, deep) === NO_WASM && slot.inUse(), "a value nested 5,000 deep is left to the TypeScript (the encoder's stack runs out), and the module stays in use");
  let deepThrew: unknown = null;
  try {
    slot.strict(0, deep);
  } catch (e) {
    deepThrew = e;
  }
  check(deepThrew instanceof RangeError, "strict throws the encoder's RangeError for a value nested 5,000 deep");
  check(differ(slot.call(0, [1, "two"]), [1, "two"]) === "", "the next ordinary call after a too-deep value works");
  await slot.use(null);
  check(slot.call(0, 1) === NO_WASM, "use(null) goes back to the TypeScript");
}

// ---- an answer kept across calls: the module's answer room is reused (answers up to 1 MB), so no answer may view it ----
// Op 0 echoes its input, so each answer is the input again, through the one room the module writes answers into. The
// answer A is kept, then calls B (same sizes, other bytes, so each overwrites the room where A sat) run; A must be the
// same as when it was kept. Both decode modes are tried (oneBuffer shares a buffer among a call's typed arrays).
{
  await slot.use(bytes);
  const snap = (v: unknown): string => JSON.stringify(v instanceof Uint8Array || ArrayBuffer.isView(v) ? [v.constructor.name, Array.from(v as unknown as ArrayLike<number>)] : v);
  for (const oneBuffer of [false, true]) {
    const f64 = Float64Array.from({ length: 10_000 }, (_, i) => Math.sin(i) * 1e6);
    const u8 = Uint8Array.from({ length: 300_000 }, (_, i) => (i * 31) & 255);
    const mk = (k: number) => ({ f: Float64Array.from({ length: 10_000 }, (_, i) => k + i), u: Uint8Array.from({ length: 300_000 }, (_, i) => (i + k) & 255), s: `call ${k}` });
    const a1 = slot.strict(0, [f64, u8, "a"], { oneBuffer });
    const aSnap = snap(a1);
    const a2 = slot.strict(0, mk(7), { oneBuffer });
    const a3 = slot.strict(0, [new Int32Array(3000).fill(-5), new Uint16Array(4000).fill(9)], { oneBuffer });
    const a4 = slot.strict(0, "x".repeat(400_000), { oneBuffer });
    check(snap(a1) === aSnap, `oneBuffer ${oneBuffer}: an answer kept is unchanged by later calls (the room is reused)`);
    check(differ(a1, [f64, u8, "a"]) === "", `oneBuffer ${oneBuffer}: the kept answer is the input it echoed`);
    check(differ(a2, mk(7)) === "" && differ(a3, [new Int32Array(3000).fill(-5), new Uint16Array(4000).fill(9)]) === "" && a4 === "x".repeat(400_000), `oneBuffer ${oneBuffer}: the later answers are their inputs`);
  }
}

// ---- renewal: a module that holds something keeps its instance past 64 MB ----------------------------------------

{
  // the probe's ops: 50 hold(n), 51 release(n), 52 held(), 53 grow(MB) (memory is kept), 54 pages, 55 trap
  const held = wasmSlot();
  await held.use(bytes);
  const settle = () => new Promise((r) => setTimeout(r, 100));
  // past the idle delay (a module that holds nothing is started again once idle for IDLE_RENEW_MS)
  const idle = () => new Promise((r) => setTimeout(r, IDLE_RENEW_MS + 700));
  const heldNow = (): number => held.strict(52, null) as number;
  const pages = (): number => held.strict(54, null) as number;
  const KEEP_PAGES = (64 * 1024 * 1024) / 65536;
  const CAP_PAGES = (1024 * 1024 * 1024) / 65536;

  held.strict(50, 1);
  const grew = held.strict(53, 40) as number;
  await settle();
  check(grew > KEEP_PAGES && pages() > KEEP_PAGES, `memory past 64 MB (${grew} pages) is kept while the module holds something`);
  check(held.inUse() && heldNow() === 1 && pages() > KEEP_PAGES, "a module holding something past 64 MB is not started again");

  held.strict(51, 1);
  await idle();
  check(heldNow() === 0 && pages() < KEEP_PAGES, "released, the module is started again once idle (its memory is small)");

  held.strict(50, 1);
  // 1,100 MB: past 256 MB the allocator grows by 1/32 of the memory, not by doubling (format/rust/src/wasm.rs), so
  // 600 MB no longer carries the memory past 1 GB
  const grown = held.strict(53, 1100) as number;
  await settle();
  check(grown > CAP_PAGES, `memory past 1 GB (${grown} pages) with something held is started again at once`);
  check(heldNow() === 0 && pages() < KEEP_PAGES, "past the hard cap the module is started again, so what it held is gone");

  // a caller coming back for what it left held (CallOptions.comesBack): kept past the cap, other calls between, until let go
  held.strict(50, 1);
  held.strict(53, 1100, { comesBack: true });
  await settle();
  check(heldNow() === 1 && pages() > CAP_PAGES, "memory past 1 GB is kept while the caller comes back for what is held");
  await settle();
  check(heldNow() === 1 && pages() > CAP_PAGES, "and still is after other calls");
  held.strict(51, 1);
  await settle();
  check(heldNow() === 0 && pages() < KEEP_PAGES, "let go, the module past the cap is started again at once");
  held.strict(50, 1);
  held.strict(53, 1100);
  await settle();
  check(heldNow() === 0 && pages() < KEEP_PAGES, "the next hold, with no caller coming back, is lost past the cap as before");

  held.strict(50, 2);
  check(held.call(55, null) === NO_WASM && !held.inUse(), "a trap gives NO_WASM while the module holds something");
  await settle();
  check(held.inUse() && heldNow() === 0, "a trap renews the module at once, even while it held something");
}

// ---- letGoOfIdleMemory: a flow that says its readers are done has their memory back at once ------------------------------
{
  const [done, busy] = [wasmSlot(), wasmSlot()];
  await done.use(bytes);
  await busy.use(bytes);
  const pages = (s: typeof done): number => s.strict(54, null) as number;
  done.strict(53, 80);
  busy.strict(50, 1);
  busy.strict(53, 80);
  check(pages(done) > 1024 && pages(busy) > 1024, "both modules are past 64 MB");
  await letGoOfIdleMemory();
  check(done.renewals() === 1 && pages(done) < 1024, "the one that holds nothing is started again, and waited for");
  check(busy.renewals() === 0 && pages(busy) > 1024 && busy.held() === 1, "the one that holds something is kept, and what it holds");
  await letGoOfIdleMemory();
  check(done.renewals() === 1, "a small module is left alone");
}

// ---- idle renewal: a burst of big calls keeps one instance; past the idle delay it is started again -------------------

{
  // the probe's ops: 53 grows the memory past 80 MB and gives it back (it stays), 54 pages, 50/51 hold and release, 55 traps
  const slot2 = wasmSlot();
  await slot2.use(bytes);
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const pagesOf = (): number => slot2.strict(54, null) as number;
  const KEEP_PAGES = (64 * 1024 * 1024) / 65536;
  const heldOf = (): number => slot2.strict(52, null) as number;

  // a burst, each call awaited as an import's pipeline awaits between them: the memory never drops (no fresh instance)
  const seen: number[] = [];
  for (let i = 0; i < 8; i++) {
    slot2.strict(53, 80);
    seen.push(pagesOf());
    await tick();
  }
  check(seen.every((p) => p > KEEP_PAGES) && seen.every((p, i) => i === 0 || p >= seen[i - 1]!), `a burst of 8 big calls reuses one instance: its memory (${seen[0]} to ${seen.at(-1)} pages) never drops between them`);

  // idle: started again after IDLE_RENEW_MS without a call
  await wait(IDLE_RENEW_MS + 700);
  check(slot2.inUse() && pagesOf() < KEEP_PAGES, "after the idle delay the module is started again, its memory small");

  // a call inside the wait starts it over: 0.6 of the delay, a small call, 0.6 more, still not started again
  slot2.strict(53, 80);
  await wait(IDLE_RENEW_MS * 0.6);
  slot2.strict(54, null);
  await wait(IDLE_RENEW_MS * 0.6);
  check(pagesOf() > KEEP_PAGES, "a call before the delay ends starts the wait over: not started again yet");
  await wait(IDLE_RENEW_MS * 0.6 + 700);
  check(pagesOf() < KEEP_PAGES, "started again once a whole delay has passed since the last call");

  // holding something during the wait cancels it: a module that holds is not started again however long it is idle
  slot2.strict(53, 80);
  slot2.strict(50, 1);
  await wait(IDLE_RENEW_MS + 700);
  check(heldOf() === 1 && pagesOf() > KEEP_PAGES, "a call that leaves the module holding something cancels the pending renewal");
  slot2.strict(51, 1);
  await wait(IDLE_RENEW_MS + 700);
  check(heldOf() === 0 && pagesOf() < KEEP_PAGES, "released, the idle module is started again");

  // a trap still renews at once, big and idle, holding nothing
  slot2.strict(53, 80);
  check(slot2.call(55, null) === NO_WASM && !slot2.inUse(), "a trap after a big call gives NO_WASM at once");
  await wait(100);
  check(slot2.inUse() && pagesOf() < KEEP_PAGES, "a trap renews the module at once, without waiting for the idle delay");
}

// ---- an answer the module encoded itself, decoded from its memory; then the memory grows --------------------------------

{
  // op 56 gives its input back through wasm.rs's `encoded` (vwx's op 941 answers so): JavaScript decodes it straight from
  // the module's memory. Nothing decoded may be a view into that memory: a later call that grows it detaches its buffer.
  const enc = wasmSlot();
  await enc.use(bytes);
  const rand = (n: number): number[] => Array.from({ length: n }, (_, i) => Math.sin(i * 12.9898) * 43758.5453);
  const value = {
    meshes: Array.from({ length: 40 }, (_, i) => ({ name: `m${i}`, positions: new Float32Array(rand(300 + i)), indices: new Uint32Array(rand(90).map((x) => Math.abs(Math.floor(x)) % 1000)), at: new Float64Array(rand(16)) })),
    flags: new Uint8Array(rand(500).map((x) => Math.abs(Math.floor(x)) % 256)),
    words: new Uint16Array(rand(70).map((x) => Math.abs(Math.floor(x)) % 65536)),
    signed: new Int32Array(rand(33).map((x) => Math.floor(x))),
    list: rand(20),
    text: "an answer",
  };
  const typedOf = (v: unknown, out: ArrayBufferView[] = []): ArrayBufferView[] => {
    if (ArrayBuffer.isView(v)) out.push(v);
    else if (Array.isArray(v)) for (const x of v) typedOf(x, out);
    else if (v && typeof v === "object") for (const x of Object.values(v)) typedOf(x, out);
    return out;
  };
  for (const oneBuffer of [false, true]) {
    const got = enc.strict(56, value, { oneBuffer });
    check(differ(got, value) === "" && differ(got, enc.strict(0, value, { oneBuffer })) === "", `oneBuffer ${oneBuffer}: an answer the module encoded itself decodes to the value, as the same value sent back by to_bytes`);
    const lengths = typedOf(got).map((a) => a.byteLength);
    enc.strict(50, 1);
    const grew = enc.strict(53, 200) as number;
    enc.strict(51, 1);
    const after = typedOf(got);
    check(grew > 200 * 16 && after.every((a, i) => a.byteLength === lengths[i] && a.buffer.byteLength > 0) && differ(got, value) === "", `oneBuffer ${oneBuffer}: the module's memory grown to ${grew} pages after the decode, every one of the ${after.length} decoded arrays is intact (none was a view into it)`);
  }
}

// ---- a big byte view in a call's input is copied once into the module, the same bytes (wasm.ts's holes) ------------------

{
  // a view of 64 KB or more is not copied into the scratch first: its bytes go from the view into the module's memory once.
  // Its neighbours (a view in the middle of a message, one at an offset into a bigger buffer, a Float64Array, one in a
  // list) must still come back as the values sent, in order, with the scalars between them.
  const holes = wasmSlot();
  await holes.use(bytes);
  const big = new Uint8Array(300_000).map((_, i) => (i * 31 + (i >> 8)) & 255);
  const backing = new Uint8Array(900_000).map((_, i) => (i * 7) & 255);
  const offset = new Uint8Array(backing.buffer, 1000, 200_000);
  const value = {
    a: 1,
    bytes: big,
    list: [1, 2, 3],
    offset,
    s: "between",
    floats: new Float64Array(20_000).map((_, i) => Math.sin(i)),
    nested: [offset.subarray(5, 70_000), "tail", { deep: big.subarray(0, 100_000) }],
  };
  for (const v of [value, [big, 5, big.subarray(7, 90_000)], big]) {
    const got = holes.strict(0, v);
    check(differ(got, v) === "", `a call's input with big byte views comes back as the same values (${differ(got, v) || "same"})`);
  }
  check(holes.call(0, { bytes: big, s: "\ud800" }) === NO_WASM && holes.inUse(), "a big view with a lone surrogate is still refused (NO_WASM) and the module stays in use");
  check(differ(holes.strict(0, { bytes: big, s: "after" }), { bytes: big, s: "after" }) === "", "the call after a refused one is encoded clean (no holes left over)");
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
