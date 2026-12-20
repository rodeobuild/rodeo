// Checks texture_edit.rs (ops 1320 to 1323) against textureEdit.ts's *Ts bodies, to the bit: #rrggbb of either case and of
// every wrong shape (parseRgb throws the same message), channel lists of every size with values from 0 to 65535 and the
// edges 255, 256 and NaN, shader value checks for every kind against values of each type (the message each gives, or none),
// and withF64 at seeded offsets, past the end, fractional, and with NaN, -0 and infinities. Then the time of both sides, warm.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/textureEditWasm.check.ts </dev/null (TEXTURE_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { channelScaleTs, checkShaderValueTs, parseRgbTs, withF64Ts } from "./textureEdit.ts";
import type { FormatDef } from "./params.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.TEXTURE_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

/** The value, or the message of the error the function throws. */
type Out = { ok: unknown } | { err: string };
function run(f: () => unknown): Out {
  try {
    return { ok: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) throw e;
    return { err: (e as Error).message };
  }
}

/** Compares the module (strict) with the TypeScript: the value, or the message of the error either throws. */
function compare(op: number, input: unknown[], ts: () => unknown, label: string): void {
  let got: Out;
  try {
    got = run(() => wasm.strict(op, input));
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    else {
      failures++;
      shown.push(`${label}: the module threw (${(e as Error).message})`);
    }
    return;
  }
  counts.compared++;
  const want = run(ts);
  if ("ok" in want && want.ok !== undefined && want.ok !== null) counts.nonEmpty++;
  if ("ok" in got && "ok" in want) {
    const d = differ(got.ok, want.ok);
    if (d) {
      failures++;
      if (shown.length < 10) shown.push(`${label}: ${d}`);
    }
  } else if (!("err" in got && "err" in want && got.err === want.err)) {
    failures++;
    if (shown.length < 10) shown.push(`${label}: ${JSON.stringify(got)} against ${JSON.stringify(want)}`);
  }
}

const rnd = rng(1320);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

// parseRgb
const hex = "0123456789abcdefABCDEF";
for (let round = 0; round < ROUNDS; round++) {
  let c = "#";
  const len = pick([6, 6, 6, 6, 5, 7, 3, 0]);
  for (let i = 0; i < len; i++) c += rnd() < 0.97 ? hex[Math.floor(rnd() * hex.length)] : pick(["g", "#", " ", "é", "\n"]);
  if (rnd() < 0.05) c = pick(["#fff", "fff000", "#ffffff\n", "ébcdef", "", "#FFFFFF"]);
  compare(1320, [c], () => parseRgbTs(c), `parseRgb ${JSON.stringify(c)}`);
}
for (const c of ["#ff8000", "#FF8000", "#000000", "#ffffff", "orange", "#fff", "#12345678"])
  compare(1320, [c], () => parseRgbTs(c), `parseRgb fixed ${c}`);

// channelScale
const scaleCases: number[][] = [[], [0], [255, 255, 255], [255, 256, 0], [65535, 0, 1], [NaN, 0, 0], [0, 0, Infinity], [-1, 2, 3], [255.5, 1, 1]];
for (const cur of scaleCases) compare(1321, [cur], () => channelScaleTs(cur), `channelScale ${cur.join(",")}`);
for (let round = 0; round < ROUNDS; round++) {
  const n = Math.floor(rnd() * 5);
  const cur: number[] = [];
  for (let i = 0; i < n; i++) cur.push(pick([Math.floor(rnd() * 300), Math.floor(rnd() * 70000), rnd() * 256, 255, 256]));
  compare(1321, [cur], () => channelScaleTs(cur), `channelScale round ${round}`);
}

// checkShaderValue
const kinds = ["boolean", "integer", "number", "dimension", "text", "", "colour"];
const values: (number | boolean)[] = [true, false, 0, 1, -1, 2.5, 1e21, -0, NaN, Infinity, -Infinity, 1.0000001];
const whats = ["Visible", "a field", ""];
for (const kind of kinds)
  for (const value of values)
    for (const what of whats) {
      const fmt = { fields: [{ kind }] } as unknown as FormatDef;
      const ts = (): string | null => {
        try {
          checkShaderValueTs(fmt, 0, value, what);
          return null;
        } catch (e) {
          return (e as Error).message;
        }
      };
      compare(1322, [kind, value, what], ts, `checkShaderValue ${kind} ${value} ${what}`);
    }
for (let round = 0; round < ROUNDS; round++) {
  const kind = pick(kinds);
  const value: number | boolean = rnd() < 0.2 ? rnd() < 0.5 : pick([rnd() * 100 - 50, Math.floor(rnd() * 100), NaN, rnd() * 1e-3]);
  const what = pick(whats);
  const fmt = { fields: [{ kind }] } as unknown as FormatDef;
  const ts = (): string | null => {
    try {
      checkShaderValueTs(fmt, 0, value, what);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  };
  compare(1322, [kind, value, what], ts, `checkShaderValue round ${round}`);
}

// withF64
const base = new Uint8Array(64);
for (let i = 0; i < base.length; i++) base[i] = Math.floor(rnd() * 256);
const vals = [0, -0, 1.5, -2.25, NaN, Infinity, -Infinity, 1e-310, 123456789.125, Math.PI];
for (const at of [-1, 0, 1, 8, 55, 56, 57, 64, 1.5, NaN])
  for (const v of vals) compare(1323, [base, at, v], () => withF64Ts(base, at, v), `withF64 ${at} ${v}`);
for (let round = 0; round < ROUNDS; round++) {
  const d = base.slice(0, Math.floor(rnd() * 70));
  const at = pick([Math.floor(rnd() * 80), Math.floor(rnd() * 60), Math.floor(rnd() * 80) + 0.5]);
  const v = pick([rnd() * 2e6 - 1e6, rnd() * 1e-300, Math.floor(rnd() * 100), NaN]);
  compare(1323, [d, at, v], () => withF64Ts(d, at, v), `withF64 round ${round}`);
}

if (shown.length) console.log(shown.join("\n"));
console.log(
  `textureEditWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with a non-empty result`,
);
if (failures) {
  console.log(`textureEditWasm: ${failures} mismatches`);
  process.exit(1);
}
console.log("textureEditWasm: all match");

{
  const n = 20000;
  const time = (f: () => unknown): number => {
    for (let i = 0; i < 200; i++) f();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    return ((performance.now() - t0) * 1000) / n;
  };
  const ts1 = time(() => parseRgbTs("#ff8000"));
  const mod1 = time(() => wasm.call(1320, ["#ff8000"]));
  const ts2 = time(() => withF64Ts(base, 8, 2.5));
  const mod2 = time(() => wasm.call(1323, [base, 8, 2.5]));
  console.log(`  parseRgb: ${ts1.toFixed(2)} us TS / ${mod1.toFixed(2)} us module, per call`);
  console.log(`  withF64 (64 bytes): ${ts2.toFixed(2)} us TS / ${mod2.toFixed(2)} us module, per call`);
}
