// Checks c4d.wasm (the Rust in ../rust) against read.ts: the same scene, or the same error, to the bit. Run from web/:
//   npx tsx packages/c4d/src/c4dWasm.check.ts </dev/null
// On the scenes c4d.check.ts builds (a material and a texture tag on a cube, the header, the refusal, every array
// type), on random scenes made here (cubes, spheres, cylinders, cones, tori, planes, nulls, other object types,
// polygon objects with bad indices and disagreeing arrays, materials, tags, parameters of every kind with NaN and -0),
// on every .c4d under C4D_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/c4d), each sample and built file
// cut short and with bytes changed, and on a big scene, timed. Set C4D_WASM_ROUNDS for more random scenes and cuts
// (default 1). `npx tsx scripts/rust.ts check` makes sure c4d.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { c4dHeader as c4dHeaderTs, readC4d as readC4dTs } from "./read.ts";
import { c4dHeader, readC4d } from "./index.ts";
import { C4D_ELEMENT_SIZES } from "./c4dWalk.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../c4d.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `c4d.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const rounds = Number(process.env.C4D_WASM_ROUNDS ?? 1);
let compared = 0;
const outcomes = { model: 0, error: 0, trap: 0 };
let firstDiff = "";
/** what the random scenes come to: each refusal's message with its numbers and names taken out, and the parts read */
const tally = new Map<string, number>();
const tallyOn = { on: false };
const note = (key: string): void => {
  if (tallyOn.on) tally.set(key, (tally.get(key) ?? 0) + 1);
};

/** read.ts's scene or message, and c4d.wasm's: a trap is a failure, not a fallback */
function both(file: Uint8Array, name: string): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => readC4dTs(file, name)), rust: run(() => wasm.strict(0, [file, name])) };
}

function compare(file: Uint8Array, name: string): void {
  const { ts, rust } = both(file, name);
  compared++;
  const kind = (r: unknown) => (r as { model?: unknown }).model !== undefined ? "model" : (r as { trap?: unknown }).trap !== undefined ? "trap" : "error";
  outcomes[kind(ts) as keyof typeof outcomes]++;
  const reply = ts as { model?: { parts: { color?: unknown; faces: unknown[] }[]; skipped: object } };
  if (reply.model) {
    note(`read: ${reply.model.parts.length > 0 ? "parts" : "no parts"}${reply.model.parts.some((p) => p.color) ? ", a colour" : ""}`);
    for (const k of Object.keys(reply.model.skipped)) note(`skipped: ${k}`);
    if ((reply.model as { warnings?: unknown }).warnings) note("warning: a cube without its fillet");
  } else if ((ts as { error?: string }).error !== undefined) {
    note(`refused: ${(ts as { error: string }).error.replace(/\d+/g, "N").replace(/^.*? is a Cinema 4D/, "… is a Cinema 4D").slice(0, 70)}`);
  }
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${name} (${file.length} bytes)`;
  const hd = differ(wasm.strict(1, [file]), c4dHeaderTs(file));
  if (hd && !firstDiff) firstDiff = `header ${hd}\n     in ${name}`;
}

// ---- the builders c4d.check.ts uses -----------------------------------------------------------------------------

const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const start = (id: number) => [0x01, ...u32(id), ...u32(0)];
const chunk = (id: number, ...parts: number[][]) => [...start(id), ...parts.flat(), 0x02];
const i32 = (v: number) => [0x0f, ...u32(v)];
const f64 = (x: number) => {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, x, false);
  return [...new Uint8Array(dv.buffer)];
};
const vec = (x: number, y: number, z: number) => [0x17, ...f64(x), ...f64(y), ...f64(z)];
const str = (s: string) => {
  const units: number[] = [];
  for (let i = 0; i < s.length; i++) units.push(s.charCodeAt(i) >> 8, s.charCodeAt(i) & 255);
  return [0x82, ...u32(units.length), ...units];
};
const blob = (bytes: number[]) => [0x80, ...u32(bytes.length), ...bytes];
/** The 13-byte header the walk starts after (the magic, the release, a zero) */
const header = (release = 20059) => [...Array.from("QC4DC4D6", (c) => c.charCodeAt(0)), ...u32(release), 0];
const bytesOf = (parts: number[][], release?: number) => new Uint8Array([...header(release), ...parts.flat()]);
const alias2 = (identity: number[]) => [...Array.from("alias2", (c) => c.charCodeAt(0)), ...identity];
const IDENTITY_RED = [0x40, 0xd5, 0x63, 0x33, 0xa7, 0x02, 0x00, 0x00];
const IDENTITY_BLUE = [0x40, 0xa7, 0x64, 0x33, 0xa7, 0x02, 0x00, 0x00];
const cubeWrapper = (tagIdentity: number[]) =>
  chunk(
    5154,
    chunk(110064, i32(5159), str("Box")),
    chunk(110052, vec(0, 0, 0), vec(1, 1, 1), vec(0, 0, 0)),
    chunk(132, i32(-1), i32(1100), i32(23), vec(100, 100, 100)),
    chunk(110108, chunk(5616, chunk(110050, chunk(132, i32(-1), i32(1010), i32(133), blob(alias2(tagIdentity)))))),
  );
const material = (name: string, colour: [number, number, number], identity: number[]) =>
  chunk(5703, chunk(110012, str(name)), chunk(110050, chunk(132, i32(-1), i32(2100), i32(23), vec(...colour), blob(identity))));

// 1. the check's own scenes
const FIXED: Uint8Array[] = [];
FIXED.push(bytesOf([cubeWrapper(IDENTITY_RED), material("Red", [1, 0, 0], IDENTITY_RED), material("Blue", [0, 0, 1], IDENTITY_BLUE)]));
FIXED.push(bytesOf([cubeWrapper([9, 9, 9, 9, 9, 9, 9, 9]), material("Red", [1, 0, 0], IDENTITY_RED)]));
FIXED.push(bytesOf([chunk(5154, chunk(110064, i32(5159), str("Box")), chunk(110052, vec(0, 0, 0), vec(1, 1, 1), vec(0, 0, 0)), chunk(132, i32(-1), i32(1100), i32(23), vec(100, 100, 100))), material("Red", [1, 0, 0], IDENTITY_RED)]));
FIXED.push(bytesOf([]));
FIXED.push(bytesOf([chunk(9, i32(1))]));
FIXED.push(new Uint8Array(40));
FIXED.push(new Uint8Array([...header(), 0x01, 0, 0, 0, 7, 0, 0, 0, 0, 0x0f, 0, 0, 0x13, 0xec, 0x02]));
FIXED.push(bytesOf([chunk(7, i32(1), [0x8c, 0, 0, 0x77, 1, 3], [0, 0, 0, 0])]));
for (const [typeS, size] of Object.entries(C4D_ELEMENT_SIZES)) {
  const type = Number(typeS);
  FIXED.push(bytesOf([chunk(9, i32(3), [0x8c, 0, 0, type, 1, 3, ...Array(3 * size).fill(0)]), chunk(10, i32(1))]));
}
for (const [i, f] of FIXED.entries()) compare(f, `built ${i}`);
check(!firstDiff, `the check's own scenes read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- random scenes ----------------------------------------------------------------------------------------------

let seed = 1209;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const NAMES = ["Box", "", "Obj", "日本 part", "aé", "Null", "Poly", "x\ud800y"];
const TYPES = [5159, 5160, 5162, 5163, 5168, 5170, 5140, 5140, 5153, 5100, 5101, 5102, 1001002, 1010865, 99999, 5166];
const PARAM_KEYS = [1100, 1102, 1103, 1104, 1110, 1111, 1107, 5000, 5001, 5005, 5006, 5008, 1130, 1131, 1132, 1133, 1135, 1144, 1150, 1151, 1152, 1153, 1230, 1231, 1232, 1233];
const SUBDIVISIONS = new Set([1102, 1103, 1104, 1111, 1133, 1135, 1152, 1153, 5006, 5008, 1232, 1233]);
const VALUES = [0, -0, 1, 2, 3, 4, 7, 16, 1.5, 100, -3.2, 1e308, NaN, Infinity, -Infinity, 0.5];
const realValue = (): number => (rand() < 0.7 ? pick(VALUES) : rand() * 400 - 200);
const identityOf = (): number[] => (rand() < 0.4 ? pick([IDENTITY_RED, IDENTITY_BLUE]) : Array.from({ length: 8 }, () => int(256)));

/** an array with its count in an INT32 just before it (or none, when it shares the count before it) */
const arr = (type: number, data: number[], countBefore: number | null): number[] => [
  ...(countBefore === null ? [] : i32(countBefore)),
  0x8c, 0, 0, type, 0, 0,
  ...data,
];

/** a polygon object: its name chunk, and the sibling holding its point and polygon chunks */
function polygonObject(): number[][] {
  const n = 1 + int(9);
  const pts = Array.from({ length: n }, () => [realValue(), realValue(), realValue()]);
  const m = int(7);
  const polys = Array.from({ length: m }, () => {
    const idx = () => (rand() < 0.004 ? pick([-1, n, n + 3, 2 ** 31 - 1]) : int(n));
    const a = idx(), b = idx(), c = idx();
    return [a, b, c, rand() < 0.3 ? c : idx()];
  });
  const bad = rand() < 0.07;
  const xs = pts.flatMap((p) => f64(p[0]!)), ys = pts.flatMap((p) => f64(p[1]!)), zs = pts.flatMap((p) => f64(p[2]!));
  const ints = (k: number) => polys.flatMap((p) => u32(p[k]!));
  const pointType = bad && rand() < 0.5 ? 0x06 : 0x0c;
  const polyType = bad && rand() < 0.5 ? 0x0c : 0x06;
  const pointData = pointType === 0x0c ? [xs, ys, zs] : [xs.slice(0, 4 * n), ys, zs];
  const pointCount = bad && rand() < 0.3 ? n + 1 : n;
  const pointChunk = chunk(5600, i32(pointCount), arr(pointType, pointData[0]!, null), arr(pointType, pointData[1]!, null), arr(pointType, pointData[2]!, null));
  const polyChunk = chunk(5604, i32(m), arr(polyType, ints(0), null), arr(polyType, ints(1), null), arr(polyType, ints(2), null), arr(polyType, ints(3), null));
  const name = chunk(1005, i32(5100), str(pick(NAMES)));
  return [name, chunk(1006, pointChunk, polyChunk)];
}

/** a wrapper (5154) with its record, transform, parameters, tag, polygon object, or nested wrappers */
function wrapper(depth: number): number[] {
  const kids: number[][] = [];
  const type = pick(TYPES);
  if (rand() < 0.92) kids.push(chunk(110064, i32(type), ...(rand() < 0.8 ? [str(pick(NAMES))] : [])));
  if (rand() < 0.9) {
    const vecs = rand() < 0.85 ? [vec(realValue(), realValue(), realValue()), vec(1, 1, 1), vec(0, 0, 0)] : [vec(0, 0, 0)].slice(0, int(2));
    kids.push(chunk(110052, ...vecs));
  } else kids.push(chunk(110052, i32(4)));
  const params: number[][] = [];
  for (let k = int(9); k > 0; k--) {
    const key = pick(PARAM_KEYS);
    const r = rand();
    // a subdivision count is kept small: a huge one makes both readers build a huge mesh (the TypeScript does too)
    const count = SUBDIVISIONS.has(key) ? pick([0, 1, 2, 3, 4, 5, 8, 16, -1, 2.5, NaN]) : undefined;
    if (count !== undefined) params.push(i32(key), i32(19), [0x13, ...f64(count)]);
    else if (r < 0.4) params.push(i32(key), i32(15), i32(int(6) - 1));
    else if (r < 0.8) params.push(i32(key), i32(19), [0x13, ...f64(realValue())]);
    else params.push(i32(key), i32(23), vec(realValue(), realValue(), realValue()));
  }
  kids.push(chunk(132, i32(-1), ...params));
  if (rand() < 0.5) {
    const blobBytes = rand() < 0.9 ? alias2(identityOf()) : alias2(identityOf()).slice(0, int(14));
    kids.push(chunk(110108, chunk(5616, chunk(110050, chunk(132, i32(-1), i32(1010), i32(133), blob(blobBytes))))));
  }
  if (rand() < 0.5) kids.push(...polygonObject());
  if (depth < 3 && rand() < 0.35) kids.push(wrapper(depth + 1));
  return chunk(5154, ...kids);
}

function randomScene(): Uint8Array {
  const parts: number[][] = [];
  for (let m = int(3); m > 0; m--) {
    const colour = [rand(), rand(), rand()] as [number, number, number];
    const named = rand() < 0.8 ? [chunk(110012, str(pick(NAMES)))] : [];
    parts.push(chunk(5703, ...named, chunk(110050, chunk(132, i32(-1), i32(2100), i32(23), vec(...colour), blob(identityOf())))));
  }
  for (let w = 1 + int(4); w > 0; w--) parts.push(wrapper(0));
  if (rand() < 0.2) parts.push(...polygonObject());
  return bytesOf(parts, pick([20059, 12036, 2026201, 13000, 100000, 99999, 4000000000]));
}

tallyOn.on = true;
for (let k = 0; k < 1500 * rounds; k++) {
  const file = randomScene();
  compare(file, pick(["scene", "", "日本 scene", "a b"]));
}
tallyOn.on = false;
check(!firstDiff, `${(1500 * rounds).toLocaleString("en")} random scenes read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
for (const [key, n] of [...tally].sort((a, b) => b[1] - a[1])) console.log(`     ${String(n).padStart(5)}  ${key}`);
tally.clear();

// ---- samples and cuts -------------------------------------------------------------------------------------------

function walkDir(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walkDir(path, out);
    else if (/\.c4d$/i.test(entry)) out.push(path);
  }
  return out;
}

const folder = process.env.C4D_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/c4d`;
const samples = existsSync(folder) ? walkDir(folder, []).sort() : [];
if (samples.length) {
  for (const path of samples) compare(new Uint8Array(readFileSync(path)), path.split("/").slice(-2).join("/"));
  check(!firstDiff, `${samples.length} sample scenes read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} else console.log("no C4D sample folder; samples not compared");

// the cut and changed copies: the samples, and the built scenes
let mutations = 0;
const mutate = (file: Uint8Array): Uint8Array => {
  if (rand() < 0.4) return file.slice(0, int(file.length + 1));
  const out = file.slice();
  for (let k = 1 + int(4); k > 0; k--) out[int(out.length)] = int(256);
  return out;
};
const sources: [string, Uint8Array][] = [
  ...samples.map((p) => [p.split("/").slice(-1)[0]!, new Uint8Array(readFileSync(p))] as [string, Uint8Array]),
  ...FIXED.map((f, i) => [`built ${i}`, f] as [string, Uint8Array]),
];
for (const [name, file] of sources) {
  const each = file.length > 1_000_000 ? 4 : 40;
  for (let k = 0; k < each * rounds; k++) {
    compare(mutate(file), `${name} changed ${k}`);
    mutations++;
  }
}
check(!firstDiff, `${mutations.toLocaleString("en")} cut and changed copies read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const n = 600;
  const pts: number[] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) pts.push(x / n, y / n, Math.sin(x / 9) * Math.cos(y / 7));
  const pointCount = (n + 1) * (n + 1);
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  for (let k = 0; k < pointCount; k++) {
    xs.push(...f64(pts[3 * k]!));
    ys.push(...f64(pts[3 * k + 1]!));
    zs.push(...f64(pts[3 * k + 2]!));
  }
  // one quad per cell: its four corners as the four INT32 arrays a, b, c and d
  const a: number[] = [], b: number[] = [], c: number[] = [], d: number[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const p = y * (n + 1) + x;
      a.push(...u32(p));
      b.push(...u32(p + 1));
      c.push(...u32(p + n + 2));
      d.push(...u32(p + n + 1));
    }
  const polyCount = n * n;
  const big = bytesOf([
    chunk(1005, i32(5100), str("Grid")),
    chunk(
      1006,
      chunk(5600, i32(pointCount), arr(0x0c, xs, null), arr(0x0c, ys, null), arr(0x0c, zs, null)),
      chunk(5604, i32(polyCount), arr(0x06, a, null), arr(0x06, b, null), arr(0x06, c, null), arr(0x06, d, null)),
    ),
  ]);
  let t = performance.now();
  const ts = readC4dTs(big, "grid");
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = readC4d(big, "grid");
  const rustMs = performance.now() - t;
  const tris = Math.max(0, ((ts as { parts: { starts: Uint32Array }[] }).parts[0]?.starts.length ?? 1) - 1);
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB grid of ${tris.toLocaleString("en")} triangles reads the same: TypeScript ${tsMs.toFixed(0)} ms, c4d.wasm ${rustMs.toFixed(0)} ms`);
}

// the biggest sample that reads
const big = samples.map((p) => ({ p, b: new Uint8Array(readFileSync(p)) })).sort((x, y) => y.b.length - x.b.length);
for (const { p, b } of big) {
  let ts: unknown;
  try {
    ts = readC4dTs(b, p);
  } catch {
    continue;
  }
  let t = performance.now();
  readC4dTs(b, p);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = readC4d(b, p);
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `the biggest sample that reads, ${p.split("/").slice(-1)[0]} (${(b.length / 1e6).toFixed(1)} MB): TypeScript ${tsMs.toFixed(0)} ms, c4d.wasm ${rustMs.toFixed(0)} ms`);
  break;
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
const probe = FIXED[0]!;
check(wasm.call(0, [probe, "x"]) === NO_WASM && wasm.call(1, [probe]) === NO_WASM, "with no module, the slot gives NO_WASM");
check(differ(readC4d(probe, "cube"), readC4dTs(probe, "cube")) === "" && differ(c4dHeader(probe), c4dHeaderTs(probe)) === "", "with no module, readC4d and c4dHeader are read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared (${outcomes.model} read, ${outcomes.error} refused, ${outcomes.trap} trapped)`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
