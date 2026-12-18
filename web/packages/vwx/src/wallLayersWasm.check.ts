// Checks wall_layers.rs (op 1385) against wallLayers.ts's palerTs: seeded #rrggbb colours (upper and lower case, black, white,
// the mid greys, colours with a sign or a stray character that parseInt reads partly), shares of 0, 1, 0.55, fractions, and
// shares outside 0..1 or NaN, which the module hands over, and a missing share, which takes the default. Then the time of
// both sides, warm. Run from web/: node --expose-gc --import tsx packages/vwx/src/wallLayersWasm.check.ts </dev/null (PALER_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { palerTs, plainWallTemplateTs } from "./wallLayers.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.PALER_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

const rnd = rng(1385);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const HEX = "0123456789abcdefABCDEF";

function randomColour(): string {
  const r = rnd();
  if (r < 0.7) {
    let s = "#";
    for (let i = 0; i < 6; i++) s += HEX[Math.floor(rnd() * HEX.length)];
    return s;
  }
  if (r < 0.8) return "#" + HEX[Math.floor(rnd() * HEX.length)].repeat(6);
  if (r < 0.85) return "#-" + HEX[Math.floor(rnd() * 16)] + "1f";
  if (r < 0.9) return "#12g456";
  if (r < 0.95) return "#zz0000";
  return "#abc";
}

const EDGE_COLOURS = ["#000000", "#ffffff", "#808080", "#7f7f7f", "#ABCDEF", "#abcdef", "#1a2b3c", "#fedcba", "#12g456", "#zz0000", "#", "", "#é12345", "#-12345"];
const EDGE_SHARES = [0, 1, 0.55, 0.5, 0.25, 1e-9, 0.999999, -0.1, 1.5, NaN];

function oneCase(colour: unknown, share: unknown | undefined, label: string, withShare: boolean): void {
  const args = withShare ? [colour, share] : [colour];
  let got: unknown;
  try {
    got = wasm.strict(1385, args);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    failures++;
    shown.push(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  counts.compared++;
  const want = withShare ? palerTs(colour as string, share as number) : palerTs(colour as string);
  if (want.length > 0) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) {
    failures++;
    shown.push(`${label}: ${d}`);
  }
}

for (const c of EDGE_COLOURS) for (const s of EDGE_SHARES) oneCase(c, s, `edge ${c} ${s}`, true);
oneCase("#123456", undefined, "default share", true);
oneCase("#123456", undefined, "no share argument", false);
oneCase(12345 as unknown as string, 0.5, "number colour", true);

for (let i = 0; i < ROUNDS; i++) {
  const c = rnd() < 0.2 ? pick(EDGE_COLOURS) : randomColour();
  const s = rnd() < 0.2 ? pick(EDGE_SHARES) : rnd();
  oneCase(c, s, `case ${i}`, true);
}

// plainWallTemplate (op 1386) against its TypeScript body: seeded layer lists (colours with quotes, slashes, controls,
// astral and lone-surrogate text, offsets missing, null or negative, thicknesses 0, negative, NaN and Infinity), heights of
// every kind, and inputs the module hands over (a thickness that is a string, a list that is not one, a missing list).
{
  const TEMPLATE_COLOURS = ["#3a7bc8", "", "a b&c=d/é", 'x"y\\z', "\n\t\u0001", "ß😀", "#\ud800", "k", "100%", "+ -", "\u2028"];
  const THICKNESSES = [0, 1, 12.5, 200, -3, NaN, Infinity, -0, 0.1 + 0.2, 1e21, 5e-7];
  const tmplCase = (height: unknown, layers: unknown, label: string): void => {
    let tsOut: unknown;
    let tsThrew = false;
    try {
      tsOut = plainWallTemplateTs(height as number, layers as never);
    } catch {
      tsThrew = true;
    }
    let got: unknown;
    try {
      got = wasm.strict(1386, [height, layers]);
    } catch (e) {
      if (e instanceof HandedToTypeScript || tsThrew || /unpaired surrogate/.test((e as Error).message)) counts.handedOver++;
      else {
        failures++;
        shown.push(`${label}: the module threw (${(e as Error).message})`);
      }
      return;
    }
    if (tsThrew) {
      failures++;
      shown.push(`${label}: the TypeScript threw but the module answered`);
      return;
    }
    counts.compared++;
    if ((tsOut as string).length > 0) counts.nonEmpty++;
    const d = differ(got, tsOut);
    if (d) {
      failures++;
      shown.push(`${label}: ${d}`);
    }
  };
  const HEIGHTS = [0, 2700, 2700.5, -1, NaN, Infinity, 1e-7, 123456789012];
  for (const h of HEIGHTS) tmplCase(h, [{ color: "#abcdef", thickness: 100 }], `height ${h}`);
  tmplCase(2700, [], "no layers");
  tmplCase(2700, undefined, "layers missing");
  tmplCase(2700, [{ color: "#abc", thickness: "5" }], "thickness as a string");
  tmplCase("2700", [{ color: "#abc", thickness: 5 }], "height as a string");
  for (let i = 0; i < ROUNDS / 4; i++) {
    const n = Math.floor(rnd() * 5);
    const layers: Record<string, unknown>[] = [];
    for (let k = 0; k < n; k++) {
      const l: Record<string, unknown> = { color: rnd() < 0.8 ? pick(TEMPLATE_COLOURS) : randomColour(), thickness: rnd() < 0.8 ? rnd() * 300 : pick(THICKNESSES) };
      if (rnd() < 0.6) l.topOffset = rnd() < 0.2 ? null : rnd() < 0.2 ? pick(THICKNESSES) : rnd() * 100 - 20;
      if (rnd() < 0.6) l.bottomOffset = rnd() < 0.2 ? undefined : rnd() * 100 - 20;
      layers.push(l);
    }
    tmplCase(rnd() < 0.8 ? rnd() * 3000 : pick(HEIGHTS), layers, `template case ${i}`);
  }
}

// the time of both sides, warm
const TIME_ROUNDS = 20000;
let t0 = performance.now();
for (let i = 0; i < TIME_ROUNDS; i++) palerTs("#3a7bc8", 0.55);
const tsMs = performance.now() - t0;
t0 = performance.now();
for (let i = 0; i < TIME_ROUNDS; i++) wasm.call(1385, ["#3a7bc8", 0.55]);
const wasmMs = performance.now() - t0;

console.log(`wallLayersWasm: ${counts.compared} compared, ${counts.handedOver} handed over, ${counts.nonEmpty} non-empty`);
console.log(`time ${TIME_ROUNDS} warm calls: TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);
for (const s of shown.slice(0, 10)) console.log("  FAIL " + s);
console.log(failures === 0 ? "all match" : `${failures} mismatches`);
if (failures) process.exit(1);
