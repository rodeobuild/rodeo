// Checks yearExport.ts in Rust (rust/src/year_export.rs, operations 1140 to 1144) against the TypeScript to the bit, then
// times Save for an older Vectorworks both ways. Run from web/: npx tsx packages/vwx/src/vwxYearExportWasm.check.ts
//
// - fileYear, madeHeader and headerForYear on every public sample's header and on seeded changes of them (format
//   numbers, version stamps, short headers);
// - recordsForYear on seeded records shaped for each year rule (layers at each shift, the view settings, components,
//   viewport lists, styles with their closure names, symbols, plug-ins with and without flags, materials), each also
//   damaged now and then, taken down every pair of years: the records and the report the same;
// - exportForYear whole: a blank drawing, the public samples and made-up drawings, to every year written: the same bytes
//   and notes, or handed to the TypeScript where the TypeScript leaves the file alone or throws.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { best, madeUp } from "./vwxViewports.fixtures.ts";
import { wasm } from "./wasm.ts";
import { exportForYear, exportForYearTs, fileYear, headerForYear, madeHeader, recordsForYear, VWX_EXPORT_YEARS, type YearReport } from "./yearExport.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.vwx$/i.test(n) ? [join(d, n)] : []));

let failures = 0;
let compared = 0;
let handed = 0;
const check = (ok: boolean, what: string): void => {
  if (!ok) {
    failures++;
    console.log(`FAIL ${what}`);
  }
};

/** The module's answer, or "handed" when it hands the case to the TypeScript. */
function mod(op: number, args: unknown[]): unknown {
  try {
    return wasm.strict(op, args);
  } catch (e) {
    if (e instanceof HandedToTypeScript) return "handed";
    throw e;
  }
}

function same(what: string, got: unknown, want: unknown): void {
  if (got === "handed") {
    handed++;
    return;
  }
  compared++;
  const d = differ(got, want);
  check(d === "", `${what}: ${d}`);
}

/** A seeded generator (mulberry32). */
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
const r = rng(2026);
const int = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

// ---- timing, first, on a fresh module ------------------------------------------------------------------------

/** the time of one call, ms */
const once = (f: () => unknown): number => {
  const t = performance.now();
  f();
  return performance.now() - t;
};
const samples = walk(SAMPLES);
const BIG = Number(process.env.VWX_BIG ?? 200000);
const timed: [string, Uint8Array][] = samples
  .map((p) => [p.slice(SAMPLES.length + 1), new Uint8Array(readFileSync(p))] as [string, Uint8Array])
  .filter(([, b]) => (fileYear(b) ?? 0) > 2023)
  .sort((a, b) => b[1].length - a[1].length)
  .slice(0, 4);
timed.push(["blank mm", blankDrawing("mm")], ["made-up 2,000", madeUp(3, 2000, 2, 3).doc.toBytes()]);
timed.push([`made-up ${BIG}`, madeUp(7, BIG, 4, 6).doc.toBytes()]);
for (const [label, bytes] of timed) {
  for (const year of [2023, 2025]) {
    if ((fileYear(bytes) ?? 0) <= year) continue;
    const tsFirst = once(() => exportForYearTs(bytes, year));
    const modFirst = once(() => wasm.strict(1140, [bytes, year]));
    const tsWarm = best(3, () => exportForYearTs(bytes, year));
    const modWarm = best(3, () => wasm.strict(1140, [bytes, year]));
    console.log(`time ${label} (${(bytes.length / 1e6).toFixed(1)} MB, ${fileYear(bytes)} to ${year}): first ${tsFirst.toFixed(1)} ms TypeScript, ${modFirst.toFixed(1)} module; warm ${tsWarm.toFixed(1)} against ${modWarm.toFixed(1)}`);
  }
}

// ---- headers ----------------------------------------------------------------------------------------------

const headers: Uint8Array[] = [blankDrawing("mm").subarray(0, 2676), blankDrawing("ftin").subarray(0, 2676)];
for (const p of samples) headers.push(new Uint8Array(readFileSync(p).subarray(0, 2700)));
const STAMPS = ["VW31.2.0 VW31.2.0", "VW24.0.0 VW33.0.0", "VW1 VW12.", "VW.. VW0028.x", "VW31 VW31", "VW31.0 VW31", "vw31.0 VW31.0", "VW31.0  VW31.0", "VW9.9 VW99999999999999999999.1", "VW3.1 VW-1.0", "", "VW31.0 VW3é.0"];
const changed: Uint8Array[] = [];
for (const h of headers) {
  for (let k = 0; k < 12; k++) {
    const c = h.slice(0, pick([h.length, 0x37, 0x38, 0x90, 0xa58, 0xa59, 2676]));
    if (c.length > 0x37 && r() < 0.6) {
      c[0x36] = pick([0, 0, 0, 1]);
      c[0x37] = pick([0, 0, 175, 228, 232, 99, 217]);
    }
    if (c.length > 0x20 && r() < 0.7) {
      c.fill(0, 0x0e, 0x20);
      const s = new TextEncoder().encode(pick(STAMPS));
      c.set(s.subarray(0, 0x20 - 0x0e), 0x0e);
    }
    if (c.length > 0xa58 && r() < 0.5) c[0xa58] = pick([0, 7, 3]);
    changed.push(c);
  }
}
changed.push(new Uint8Array(0), new Uint8Array(0x37), new Uint8Array(0x38));
for (const h of [...headers, ...changed]) {
  same("fileYear", mod(1142, [h]), fileYear(h));
  same("madeHeader", mod(1143, [h]), madeHeader(h));
  for (const y of [2023, 2024, 2025, 2026, 2027, 2013]) same(`headerForYear ${y}`, mod(1144, [h, y]), headerForYear(h, y));
}
console.log(`ok   headers: ${headers.length + changed.length} (${headers.length} as written), fileYear, madeHeader and headerForYear`);

// ---- records ----------------------------------------------------------------------------------------------

const HEAD = 0x50;
const setU16 = (b: Uint8Array, at: number, v: number): void => {
  if (at + 1 < b.length) {
    b[at] = v & 0xff;
    b[at + 1] = (v >> 8) & 0xff;
  }
};
const setU32 = (b: Uint8Array, at: number, v: number): void => {
  setU16(b, at, v & 0xffff);
  setU16(b, at + 2, (v >>> 16) & 0xffff);
};
/** bytes, mostly not zero */
function filler(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = r() < 0.15 ? 0 : int(1, 255);
  return out;
}
/** a `u32 length + UTF-16` text at `at`, `chars` characters (a zero character now and then) */
function plantText(b: Uint8Array, at: number, chars: number): void {
  setU32(b, at, 2 * chars);
  for (let i = 0; i < chars; i++) setU16(b, at + 4 + 2 * i, r() < 0.03 ? 0 : int(0x20, 0x7e));
}
const zero = (b: Uint8Array, at: number, n: number): void => void b.fill(0, Math.min(at, b.length), Math.min(at + n, b.length));

function layerBody(): Uint8Array {
  const shift = pick([0, 16, 18, 2]);
  const b = filler(0x1ec + shift + 0x5a + int(1, 60));
  b[0x1ec + shift] = pick([1, 2, 3, 0, 4]);
  plantText(b, 0x1ec + shift + 0x56, int(0, 8));
  if (r() < 0.7) zero(b, 0x1ac, 18);
  return b;
}
function viewBody(): Uint8Array {
  const b = filler(0xe0 + int(20, 60));
  if (r() < 0.8) zero(b, 0xe0, 18);
  return b;
}
function componentsBody(): Uint8Array {
  const count = int(0, 3);
  const b = filler(2 + 296 * count + 2 + (r() < 0.1 ? int(-3, 3) : 0));
  setU16(b, 0, count);
  setU16(b, b.length - 2, r() < 0.9 ? count : count + 1);
  return b;
}
function viewportBody(): Uint8Array {
  const at = 0x2e8 + pick([4, 22, 28, 0, 6]);
  const layers = int(0, 3);
  const classes = int(0, 3);
  const b = filler(at + 6 + 8 * (layers + classes) + (r() < 0.1 ? 2 : 0));
  setU16(b, at, r() < 0.9 ? 0 : 5);
  setU16(b, at + 2, layers);
  setU16(b, at + 4, classes);
  if (r() < 0.7) zero(b, 0x27c, 18);
  if (r() < 0.7) zero(b, 0x2e8, 4);
  return b;
}
function styleBody(): Uint8Array {
  const tail = pick([64, 65, 66, 63]);
  const firstAt = pick([0x31, 0x32, 0x35]);
  const first = int(0, 6);
  const second = int(0, 6);
  const middle = int(0, 40);
  const start = firstAt + 4 + 2 * first + middle;
  const b = filler(Math.max(start + 4 + 2 * second + tail, 0x44 + tail + 4));
  if (r() < 0.6) zero(b, 0x28, 4);
  b[0x2e] = pick([0, 1, 2]);
  plantText(b, firstAt, first);
  plantText(b, b.length - tail - 4 - 2 * second, second);
  return b;
}
function symbolBody(): Uint8Array {
  const b = filler(pick([290, 292, 294, 293]));
  if (r() < 0.6) zero(b, 0x112 + 4, 4);
  return b;
}
function pluginBody(): Uint8Array {
  const b = filler(int(350, 400));
  if (r() < 0.5) zero(b, 0x118, 7);
  if (r() < 0.6) zero(b, 0x128 + 4, 4);
  return b;
}
function materialBody(): Uint8Array {
  const b = filler(pick([225, 223, 225, 226]));
  if (r() < 0.8) setU16(b, 0xd2, 2);
  return b;
}
const MAKERS: [number, () => Uint8Array][] = [
  [31, layerBody],
  [43, viewBody],
  [69, componentsBody],
  [122, viewportBody],
  [102, styleBody],
  [107, styleBody],
  [127, styleBody],
  [16, symbolBody],
  [86, pluginBody],
  [19, materialBody],
  [68, () => filler(int(0, 200))],
  [3, () => filler(int(0, 100))],
];
function record(): Uint8Array {
  const [type, make] = pick(MAKERS);
  const body = make();
  // damaged now and then: a byte changed, or cut short
  if (r() < 0.1 && body.length) body[int(0, body.length - 1)] ^= 0xff;
  const short = r() < 0.03;
  const out = new Uint8Array(short ? int(26, HEAD) : HEAD + body.length);
  out.set(filler(Math.min(out.length, HEAD)));
  setU32(out, 0, out.length);
  setU32(out, 4, int(0, 3));
  out[0x19] = type;
  if (!short) out.set(body, HEAD);
  return out;
}
let changedRecords = 0;
const fired = new Map<string, number>();
let records = 0;
const ROUNDS = Number(process.env.YEAR_ROUNDS ?? 300);
for (let k = 0; k < ROUNDS; k++) {
  const list = Array.from({ length: int(1, 30) }, record);
  for (const from of [2027, 2026, 2025, 2024]) {
    for (let to = from - 1; to >= 2022; to--) {
      const report: YearReport = { unfit: new Map(), undetermined: new Map(), flaggedPlugins: 0 };
      const want = recordsForYear(list, from, to, report);
      const got = mod(1141, [list, from, to]);
      same(`recordsForYear ${from} to ${to} (round ${k})`, got, { records: want, unfit: [...report.unfit], undetermined: [...report.undetermined], flaggedPlugins: report.flaggedPlugins });
      records += list.length;
      want.forEach((x, i) => {
        if (x === list[i]) return;
        changedRecords++;
        const key = `${from}>${to} ${list[i][0x19]}`;
        fired.set(key, (fired.get(key) ?? 0) + 1);
      });
    }
  }
}
console.log(`ok   recordsForYear: ${records} records taken down (${changedRecords} changed by a rule)`);
// every rule fires: each type with a rule is changed on a one-year step to each year it has a rule for
const RULES: Record<number, number[]> = { 2026: [16, 86, 102, 107, 127], 2025: [16, 19, 31, 43, 69, 86, 122, 102, 107, 127], 2024: [31, 43, 122], 2023: [16, 86, 122, 102, 107, 127] };
for (const [year, types] of Object.entries(RULES)) for (const t of types) check((fired.get(`${Number(year) + 1}>${year} ${t}`) ?? 0) > 0, `the ${year} rule for type ${t} never changed a record`);

// ---- whole files ------------------------------------------------------------------------------------------

/** exportForYear in the module against the TypeScript's, on `bytes` to every year written. */
function wholeFile(label: string, bytes: Uint8Array): void {
  for (const year of VWX_EXPORT_YEARS) {
    let want: { bytes: Uint8Array; notes: string[] } | string;
    try {
      want = exportForYearTs(bytes, year);
    } catch (e) {
      want = `throws ${(e as Error).message}`;
    }
    const got = mod(1140, [bytes, year]);
    if (got === "handed") {
      handed++;
      continue;
    }
    compared++;
    if (typeof want === "string") {
      check(false, `${label} ${year}: the module answers where the TypeScript ${want}`);
      continue;
    }
    const g = got as { bytes: Uint8Array; notes: string[] };
    check(Buffer.compare(g.bytes, want.bytes) === 0 && JSON.stringify(g.notes) === JSON.stringify(want.notes), `${label} ${year}: the file or notes differ`);
    // exportForYear (routed) gives the same too
    const routed = exportForYear(bytes, year);
    check(Buffer.compare(routed.bytes, want.bytes) === 0 && JSON.stringify(routed.notes) === JSON.stringify(want.notes), `${label} ${year}: exportForYear routed differs`);
  }
}
wholeFile("blank mm", blankDrawing("mm"));
wholeFile("blank ft-in", blankDrawing("ftin"));
for (const p of samples) wholeFile(p.slice(SAMPLES.length + 1), new Uint8Array(readFileSync(p)));
for (const seed of [1, 2, 3]) wholeFile(`made-up ${seed}`, madeUp(seed, 2000, 2, 3).doc.toBytes());
console.log(`ok   whole files: the blank drawings, ${samples.length} public samples and 3 made-up drawings to ${VWX_EXPORT_YEARS.join(", ")}`);

console.log(failures ? `${failures} failures (${compared} compared, ${handed} handed to the TypeScript)` : `all vwxYearExportWasm checks pass (${compared} compared, ${handed} handed to the TypeScript)`);
if (failures) process.exit(1);
