// Checks wall_size.rs (op 1165 companionUnits, op 1166 plainWallSize) against settings.ts and wallLayers.ts, deep-equal to
// the bit and in key order: every unit name and near misses of them; plain-wall ids made by plainWallTemplate from seeded
// layers, hand-written ids at the edges of Number(), decodeURIComponent and JSON.parse (hex and binary numbers,
// Infinity, JavaScript's whitespace, broken and overlong percent escapes, rows of every JSON kind, lone surrogates), and
// seeded mixes of their pieces. Then the time of both sides, first call (fresh process) and warm: neither op is routed
// (see RUST-COVERAGE.md). Run from web/: node --expose-gc --import tsx packages/vwx/src/vwxWallSizeWasm.check.ts </dev/null
// (VWX_ROUNDS seeded ids, default 20,000.)

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ } from "@rodeo.build/format";
import { companionUnits, LENGTH_UNITS } from "./settings.ts";
import { plainWallSize, plainWallTemplate } from "./wallLayers.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.VWX_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { units: 0, ids: 0, sized: 0, layered: 0, unsent: 0 };

function compare(op: number, text: string, want: unknown): void {
  let got: unknown;
  try {
    got = wasm.strict(op, [text]);
  } catch (e) {
    // text with a lone surrogate does not cross (wasm.call gives NO_WASM: the TypeScript reads it)
    if (/unpaired surrogate/.test((e as Error).message) && /[\ud800-\udfff]/.test(text.replace(/[\ud800-\udbff][\udc00-\udfff]/g, ""))) counts.unsent++;
    else fail(`${op} ${JSON.stringify(text).slice(0, 120)}: the module threw (${(e as Error).message})`);
    return;
  }
  const d = differ(got, want);
  if (d) fail(`${op} ${JSON.stringify(text).slice(0, 120)}: ${d}`);
}

// ---- companionUnits ------------------------------------------------------------------------------------------------

for (const name of [...LENGTH_UNITS, ...LENGTH_UNITS.flatMap((n) => [n.toLowerCase(), `${n} `, n.slice(1), `${n}s`]), "", "Feet", "\ud800", "Millimeters\ud800", "Meter"]) {
  counts.units++;
  compare(1165, name, companionUnits(name));
}

// ---- plainWallSize -------------------------------------------------------------------------------------------------

const NUMBERS = [
  "1", "0", "-0", "-1", "12.5", "1e3", "1E-2", ".5", "5.", "+5", "0x10", "0X1f", "0b101", "0o17", "0x", "0b2", "08", "Infinity", "-Infinity",
  "+Infinity", "infinity", "NaN", "", " ", " 7 ", "\u00a07\u2028", "\ufeff3", "\t4\n", "1_000", "1e", "--1", "1.2.3", "１", "\ud8009", "300",
  "1e400", "5e-324", "0.1",
];
const CELLS = [
  "null", "true", "false", "0", "-0", "1.5", "-2", "1e400", "\"\"", "\"3\"", "\" 4 \"", "\"0x10\"", "\"abc\"", "[]", "[null]", "[[]]", "[7]",
  "[\"8\"]", "[1,2]", "[true]", "[[9]]", "[{}]", "{}", "{\"a\":1}", "\"\\ud800\"", "\"Infinity\"",
];
const COLOURS = ["\"#a1B2c3\"", "\"#ABCDEF\"", "\"#12345\"", "\"#1234567\"", "\"a1b2c3\"", "\"#ghijkl\"", "\"#ＡＢＣＤＥＦ\"", "null", "5", "[\"#aaaaaa\"]"];
const THICKS = ["1", "0", "-1", "0.25", "1e-300", "\"2\"", "null", "true", "[3]", "1e400"];
const pick = <T>(rnd: () => number, list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;

function row(rnd: () => number): string {
  const n = Math.floor(rnd() * 6);
  const cells = [pick(rnd, COLOURS), pick(rnd, THICKS), pick(rnd, CELLS), pick(rnd, CELLS), pick(rnd, CELLS)].slice(0, n);
  return rnd() < 0.1 ? pick(rnd, CELLS) : `[${cells.join(",")}]`;
}

function layersText(rnd: () => number): string {
  const json = rnd() < 0.15 ? pick(rnd, ["", "[", "{}", "5", "null", "[[\"#aaaaaa\",1]", "[]", " [ ] "]) : `[${Array.from({ length: Math.floor(rnd() * 5) }, () => row(rnd)).join(",")}]`;
  const x = rnd();
  if (x < 0.5) return encodeURIComponent(json);
  if (x < 0.7) return json;
  // broken escapes put into the encoded text
  const enc = encodeURIComponent(json);
  const at = Math.floor(rnd() * (enc.length + 1));
  return enc.slice(0, at) + pick(rnd, ["%", "%4", "%zz", "%C0%80", "%ED%A0%80", "%E2%82", "%F4%90%80%80", "%80", "%c3%a9", "%F0%9F%99%82", "%3A", "%25", "\ud800", ":"]) + enc.slice(at);
}

function madeId(rnd: () => number): string {
  const x = rnd();
  if (x < 0.25) {
    const layers = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => ({
      color: `#${Math.floor(rnd() * 0xffffff).toString(16).padStart(6, "0")}`,
      thickness: rnd() < 0.9 ? Math.round(rnd() * 400) / 4 : -1,
      ...(rnd() < 0.7 ? { topOffset: Math.round(rnd() * 100) - 50 } : {}),
      ...(rnd() < 0.7 ? { bottomOffset: rnd() * 30 } : {}),
    }));
    return plainWallTemplate(Math.round(rnd() * 5000), layers);
  }
  const head = rnd() < 0.9 ? "plain-wall:" : pick(rnd, ["plain-wall", "Plain-wall:", "", " plain-wall:", "wall:"]);
  const parts = [pick(rnd, NUMBERS), pick(rnd, NUMBERS)];
  if (rnd() < 0.7) parts.push(layersText(rnd));
  if (rnd() < 0.2) parts.push(rnd() < 0.5 ? "" : layersText(rnd));
  const n = rnd() < 0.1 ? Math.floor(rnd() * parts.length) : parts.length;
  return head + parts.slice(0, n).join(":");
}

const FIXED = [
  "", "plain-wall:", "plain-wall:1", "plain-wall:1:", "plain-wall:1:2", "plain-wall:1:2:", "plain-wall:1:2::", "plain-wall:1:2:%5B%5D",
  "plain-wall:0:2:%5B%5B%22%23aabbcc%22%2C3%5D%5D", "plain-wall:1:2:[[\"#AABBCC\",3,\"5\",[2]]]", "plain-wall:1:2:[[\"#aabbcc\",3],[\"#ddeeff\",0.5]]:x",
  "plain-wall:-1:2:[[\"#aabbcc\",-3]]", "plain-wall:1:0:[[\"#aabbcc\",3]]", "plain-wall:\ud800:2", "plain-wall:1:2:%", "x".repeat(10000),
  `plain-wall:1:2:${encodeURIComponent(JSON.stringify(Array.from({ length: 500 }, (_, k) => ["#0a0b0c", k + 1, k, -k])))}`,
];
for (const id of FIXED) {
  counts.ids++;
  compare(1166, id, plainWallSize(id));
}
const rnd = rng(0x3a11);
for (let k = 0; k < ROUNDS; k++) {
  const id = madeId(rnd);
  const want = plainWallSize(id);
  counts.ids++;
  if (want) counts.sized++;
  if (want?.layers) counts.layered++;
  compare(1166, id, want);
}
console.log(`${counts.units} unit names, ${counts.ids} wall ids (${counts.sized} sized, ${counts.layered} with layers); not sent, holding a lone surrogate: ${counts.unsent}`);

// ---- time: why neither is routed -----------------------------------------------------------------------------------

const SAMPLE_ID = plainWallTemplate(2700, [
  { color: "#aa3311", thickness: 12.5, topOffset: 0, bottomOffset: 0 },
  { color: "#ffffff", thickness: 100, topOffset: -20, bottomOffset: 0 },
  { color: "#cccccc", thickness: 15 },
]);
const SCRATCH = mkdtempSync(join(tmpdir(), "vwx-wallsize-"));
const here = fileURLToPath(new URL(".", import.meta.url));
const child = join(SCRATCH, "child.ts");
writeFileSync(
  child,
  `
import { readFileSync } from "node:fs";
import { wasm } from ${JSON.stringify(join(here, "wasm.ts"))};
import { companionUnits } from ${JSON.stringify(join(here, "settings.ts"))};
import { plainWallSize } from ${JSON.stringify(join(here, "wallLayers.ts"))};
const [side, what, text, modulePath] = process.argv.slice(2);
if (side === "module") await wasm.use(await WebAssembly.compile(readFileSync(modulePath)));
globalThis.gc();
const s = performance.now();
if (side === "module") wasm.call(what === "units" ? 1165 : 1166, [text]);
else if (what === "units") companionUnits(text);
else plainWallSize(text);
console.log(JSON.stringify({ ms: performance.now() - s }));
`,
);
let args: string[];
try {
  const ESBUILD = "esbuild";
  const esbuild = (await import(ESBUILD)) as { buildSync(o: object): unknown };
  esbuild.buildSync({ entryPoints: [child], bundle: true, platform: "node", format: "esm", outfile: join(SCRATCH, "child.mjs"), tsconfig: fileURLToPath(new URL("../../../tsconfig.json", import.meta.url)), logLevel: "warning" });
  args = [join(SCRATCH, "child.mjs")];
} catch {
  args = ["--import", "tsx", child];
}
const first = (side: string, what: string, text: string): number => {
  const t: number[] = [];
  for (let k = 0; k < 3; k++) t.push((JSON.parse(execFileSync(process.execPath, ["--expose-gc", ...args, side, what, text, MODULE_PATH], { encoding: "utf8" }).trim().split("\n").pop()!) as { ms: number }).ms);
  return t.sort((a, b) => a - b)[1]!;
};
const warm = (f: () => unknown): number => {
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    let calls = 0;
    const s = performance.now();
    do {
      f();
      calls++;
    } while (performance.now() - s < 20);
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
};
for (const [what, text, ts, op] of [
  ["units", "Millimeters", () => companionUnits("Millimeters"), 1165],
  ["wall", SAMPLE_ID, () => plainWallSize(SAMPLE_ID), 1166],
] as const) {
  const tsFirst = first("ts", what, text);
  const modFirst = first("module", what, text);
  const tsWarm = warm(ts);
  const modWarm = warm(() => wasm.strict(op, [text]));
  console.log(`${what === "units" ? "companionUnits" : "plainWallSize (three layers)"}: TypeScript first ${tsFirst.toFixed(3)} ms, warm ${(tsWarm * 1000).toFixed(2)} µs; module first ${modFirst.toFixed(3)} ms, warm ${(modWarm * 1000).toFixed(2)} µs`);
}
rmSync(SCRATCH, { recursive: true, force: true });

for (const s of shown) console.log(`FAIL ${s}`);
console.log(failures ? `vwxWallSizeWasm: ${failures} failures` : "vwxWallSizeWasm: all match");
if (failures) process.exit(1);
