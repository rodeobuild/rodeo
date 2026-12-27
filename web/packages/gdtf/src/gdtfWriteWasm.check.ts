// Checks gdtf.wasm's writer (rust/src/write.rs) against write.ts's TypeScript: the same description.xml, the same .gdtf bytes,
// the same GDTF dates and plain names, to the bit, or the same error. Run from web/:
//   npx tsx packages/gdtf/src/gdtfWriteWasm.check.ts </dev/null
// Made-up instrument types (seeded: every glyph and an unknown one, footprints of 0, fractions, negatives, NaN and
// infinity, names with LED as a word and not, degree signs, dashes, markup, a key or none) go out through every
// exported writer with the module and without; the zip's clock is pinned so both write the same bytes. The timing of
// a type with 512 channels is printed both ways.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { GDTF_XML_MIN_CHANNELS, gdtfDate, gdtfFile, gdtfXml, plainNameTs, type GdtfType } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const mod = await WebAssembly.compile(readFileSync(new URL("../gdtf.wasm", import.meta.url)));
await wasm.use(mod);
// warm here, as the editor does ahead of an export: gdtfFile routes every type to the module then (its warm-up)
wasm.warmHere();
check(wasm.inUse(), "gdtf.wasm starts");

/** the same call with the module in use, then with the TypeScript alone; an error is its message */
async function both<T>(f: () => T): Promise<[unknown, unknown]> {
  const run = (): unknown => {
    try {
      return { value: f() };
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  await wasm.use(mod);
  const a = run();
  await wasm.use(null);
  const b = run();
  await wasm.use(mod);
  return [a, b];
}

// the zip's clock: pinned, so the module and the TypeScript write the same header dates
const FIXED = Date.UTC(2026, 11, 6, 12, 30, 45);
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(FIXED);
    else super(...(args as ConstructorParameters<typeof RealDate>));
  }
}
globalThis.Date = FixedDate as DateConstructor;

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
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

const NAMES = [
  "Spot Mover", "LED Par", "led wash", "Ledger", "LEDs", "Profile 19°", "Zoom Profile 25–50°", "Strobe — fast", "A&B <x> \"q\"",
  "", "   ", "Par 64 (CP62) +1.5_x", "Café Ñ 🙂", "tab\tname", "x".repeat(200), "spotmover", "Fresnel 2k",
];
const KEYS = ["", "spotmover", "par", "wash-1", "a&b", "Ünï"];
const GLYPHS = ["ellipsoidal", "fresnel", "par", "wash", "moving", "conventional", "constructor", "__proto__", ""];
const NUMBERS = [0, 1, 3.7, 12.5, 1e21, 1e-7, 0.0000004, -0, -2, 150, 1000.123456789, Number.NaN, Number.POSITIVE_INFINITY, 0.1 + 0.2, 3.0000005];

const MODES = ["Standard [Lamp Dmx] & Co", "Default", "Mode \"Two\" <3>", "Gap"];

function typeOf(seed: number): GdtfType {
  const r = rng(seed);
  const n = () => (r() < 0.8 ? pick(r, NUMBERS) : (r() - 0.5) * 2000);
  return {
    name: pick(r, NAMES),
    key: pick(r, KEYS),
    glyph: pick(r, GLYPHS),
    footprint: r() < 0.15 ? pick(r, [0, -3, 0.5, 2.9, Number.NaN, Number.POSITIVE_INFINITY]) : Math.floor(r() * 40) + r(),
    watts: n(),
    weightKg: n(),
    beamDeg: n(),
    fieldDeg: n(),
    lumens: n(),
    // a mode the drawing knows keeps its name (an MVR's GDTFMode); some types have one, some Default
    ...(r() < 0.5 ? { mode: pick(r, MODES) } : {}),
  };
}

const DATES = ["2026-12-06T12:00:00", "1970-01-01T00:00:00", "2026-02-29T23:59:59", "0001-01-01T00:00:00", '2026-12-06 "q" <x>'];

let compared = 0;
let firstDiff = "";
function compare(where: string, a: unknown, b: unknown): void {
  compared++;
  const d = differ(a, b);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${where}`;
}

const rounds = Number(process.env.GDTF_WRITE_ROUNDS ?? 400);
let calls = 0;
const handed = { count: 0 };
const callCounter = wasm.call;
wasm.call = (op: number, input: unknown) => {
  calls++;
  const r = callCounter(op, input);
  // counted only while the module is in use: with none, every call gives NO_WASM (the TypeScript runs), not a refusal
  if (r === NO_WASM && wasm.inUse()) handed.count++;
  return r;
};

// the module refuses what it cannot count: a footprint that is not finite (XML and file each hand back), and a moment
// that is not a date (gdtfDate hands back). Every other call must stay in the module.
let expectedHanded = 0;
for (let seed = 1; seed <= rounds; seed++) {
  const t = typeOf(seed);
  const date = DATES[seed % DATES.length];
  // the file (op 3, routed whenever the module is in use) hands a footprint that is not finite back; gdtfXml (op 2, routed
  // warm from GDTF_XML_MIN_CHANNELS) is called only for one whose floor is that many or more, so of those only +Infinity
  if (!Number.isFinite(t.footprint)) expectedHanded += 1;
  if (t.footprint === Number.POSITIVE_INFINITY) expectedHanded += 1;
  const [xa, xb] = await both(() => gdtfXml(t, date));
  compare(`gdtfXml ${seed}`, xa, xb);
  const [fa, fb] = await both(() => Array.from(gdtfFile(t, date)));
  compare(`gdtfFile ${seed}`, fa, fb);
  const name = t.name + (seed % 3 === 0 ? ` ${seed}°–` : "");
  compare(`plainName ${seed}`, plainNameTs(name), (wasm.strict(5, [name]) as string));
}
// types of GDTF_XML_MIN_CHANNELS channels and more, which gdtfXml sends to the module (warm, as here)
const callsBefore = calls;
for (let seed = 1; seed <= 40; seed++) {
  const t = { ...typeOf(seed + 1000), footprint: GDTF_XML_MIN_CHANNELS + (seed - 1) * 13 + (seed % 3) * 0.5 };
  const date = DATES[seed % DATES.length];
  const [xa, xb] = await both(() => gdtfXml(t, date));
  compare(`gdtfXml of ${t.footprint} channels`, xa, xb);
}
check(calls - callsBefore >= 40, `gdtfXml of ${GDTF_XML_MIN_CHANNELS} channels and more went to the module (${calls - callsBefore} calls)`);
check(compared > 0 && firstDiff === "", `${rounds} made-up types written as XML and as .gdtf, names too: the module's bytes and text are the TypeScript's`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);

// GDTF dates from moments: ordinary, before the epoch, the extended years, the limits, and the refused
{
  const moments = [0, -1, 86_399_999, -86_400_001, 1_796_000_000_000, -62_167_219_200_000, 253_402_300_799_999, 8.64e15, -8.64e15, 8.64e15 + 1, Number.NaN, 1.5e12];
  for (const ms of moments) {
    // gdtfDate is routed to op 4 (the same text); op 4 hands a moment that is not a date back, and gdtfDate answers in TypeScript
    // two calls each: gdtfDate's own (the module in use) and the direct op 4 call below
    if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) expectedHanded += 2;
    const [a, b] = await both(() => gdtfDate(new Date(ms)));
    compare(`gdtfDate ${ms}`, a, b);
    const m = wasm.call(4, [ms]);
    if (m !== NO_WASM) compare(`gdtf.wasm op 4 ${ms}`, m, new Date(ms).toISOString().slice(0, 19));
  }
  check(firstDiff === "", `${moments.length} moments give the TypeScript's dates, or its error`);
}

// the module's own calls, strictly: a type it takes writes its text; a type it cannot take hands back to the TypeScript
{
  const t = typeOf(3);
  const xml = wasm.strict(2, [{ name: t.name, key: t.key, glyph: t.glyph, footprint: 6, watts: t.watts, weightKg: t.weightKg, beamDeg: t.beamDeg, fieldDeg: t.fieldDeg, lumens: t.lumens, uuidKey: `gdtf:${JSON.stringify(t)}` }, "2026-12-06T12:00:00"]);
  check(typeof xml === "string" && xml.startsWith("<?xml"), "the module writes a type's description.xml on its own");
}

// timing: a type with 512 channels, a thousand times, both ways
{
  const big: GdtfType = { name: "Big Mover LED", key: "bigmover", glyph: "moving", footprint: 512, watts: 800, weightKg: 22.5, beamDeg: 6, fieldDeg: 12, lumens: 35000 };
  const time = (f: () => unknown): number => {
    for (let i = 0; i < 20; i++) f();
    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) f();
    return performance.now() - t0;
  };
  await wasm.use(mod);
  const wasmMs = time(() => gdtfFile(big, "2026-12-06T12:00:00"));
  await wasm.use(null);
  const tsMs = time(() => gdtfFile(big, "2026-12-06T12:00:00"));
  await wasm.use(mod);
  console.log(`     a 512-channel type, 1000 files: the module ${wasmMs.toFixed(0)} ms, TypeScript ${tsMs.toFixed(0)} ms`);
}

check(calls > 1000, `the module ran for ${calls} calls`);
check(handed.count === expectedHanded, `the module handed back only the ${expectedHanded} calls it refuses (${handed.count} did)`);
globalThis.Date = RealDate;
console.log(failures === 0 ? "gdtf write check passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
