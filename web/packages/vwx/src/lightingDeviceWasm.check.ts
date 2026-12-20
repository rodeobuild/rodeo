// Checks lighting_device.rs (ops 1310 to 1313) against lightingDevice.ts's *Ts bodies, to the bit: colour texts of every
// kind ("R,G,B" with decimals, signs, exponents, hex, spaces, non-ASCII spaces, Infinity, NaN, wrong counts), #rrggbb of
// either case and every wrong shape, device angles from edges to seeded values, and directions from the zero vector to
// seeded ones (a zero direction must throw the same message). Then the time of both sides, warm.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/lightingDeviceWasm.check.ts </dev/null (LIGHT_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { colorOfRgbTs, deviceAxisTs, panTiltForTs, rgbOfColorTs } from "./lightingDevice.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.LIGHT_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

/** The value, or the message of the error it throws. */
type Out = { ok: unknown } | { err: string };
function run(f: () => unknown): Out {
  try {
    return { ok: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) throw e;
    return { err: (e as Error).message };
  }
}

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
  if ("ok" in want && want.ok !== null) counts.nonEmpty++;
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

const rnd = rng(1310);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const numText = (): string =>
  pick([
    () => String(Math.floor(rnd() * 70000)),
    () => String(Math.floor(rnd() * 300) - 20),
    () => (rnd() * 70000).toFixed(3),
    () => (rnd() * 1000 - 500).toString(),
    () => (rnd() * 2).toExponential(3),
    () => pick(["0", "-0", "1e3", "0x1f", " 12 ", "  5", "", "Infinity", "-Infinity", "NaN", "1_000", "65535", "65536", "255.5", "0.5", "1e400", "abc", "+7"]),
  ])();

for (let round = 0; round < ROUNDS; round++) {
  const k = pick([3, 3, 3, 2, 4, 0]);
  const parts: string[] = [];
  for (let i = 0; i < k; i++) parts.push(numText());
  let text = parts.join(pick([",", ",", ", ", " ,", ";"]));
  if (rnd() < 0.05) text = pick(["", ",", ",,", "1,2,3,", "é,1,2"]);
  compare(1310, [text], () => colorOfRgbTs(text), `colorOfRgb ${JSON.stringify(text)}`);
}
for (const t of ["0,0,0", "65535,65535,65535", "1,2", "1,2,3,4", "128,256,512", "é,1,2", "-1,0,0", "NaN,0,0", "0.5,0.5,0.5"])
  compare(1310, [t], () => colorOfRgbTs(t), `colorOfRgb fixed ${t}`);

const hex = "0123456789abcdefABCDEF";
for (let round = 0; round < ROUNDS; round++) {
  let c = "#";
  const len = pick([6, 6, 6, 6, 5, 7, 3, 0]);
  for (let i = 0; i < len; i++) c += rnd() < 0.97 ? hex[Math.floor(rnd() * hex.length)] : pick(["g", "#", " ", "é"]);
  if (rnd() < 0.05) c = pick(["#fff", "fff000", "#ffffff\n", "#12345g", "ébcdef", ""]);
  compare(1311, [c], () => rgbOfColorTs(c), `rgbOfColor ${JSON.stringify(c)}`);
}
for (const c of ["#ff8000", "#FF8000", "#000000", "#ffffff", "orange", "#fff", "#12345678"])
  compare(1311, [c], () => rgbOfColorTs(c), `rgbOfColor fixed ${c}`);

const angles = [0, -0, 90, -90, 180, -180, 360, 45, 1e-12, 1e9, NaN, Infinity, -Infinity, 0.1, 270];
for (const pan of angles)
  for (const tilt of angles) compare(1312, [pan, tilt], () => deviceAxisTs(pan, tilt), `deviceAxis ${pan} ${tilt}`);
for (let round = 0; round < ROUNDS; round++) {
  const pan = pick([rnd() * 360 - 180, rnd() * 720 - 360, Math.floor(rnd() * 360) - 180]);
  const tilt = pick([rnd() * 180, rnd() * 400 - 200, Math.floor(rnd() * 180)]);
  compare(1312, [pan, tilt], () => deviceAxisTs(pan, tilt), `deviceAxis round ${round}`);
}

const dirs: number[][] = [
  [0, 0, 0], [0, 0, -1], [0, 0, 1], [1e-300, 0, 0], [0, 1e-12, -1], [NaN, 0, 1], [Infinity, 0, 0], [-0, -0, -0],
  [1, 1, 1], [-1, 0, 0], [0, -1, 0],
];
for (const d of dirs) compare(1313, [d], () => panTiltForTs(d as [number, number, number]), `panTiltFor ${d.join(",")}`);
for (let round = 0; round < ROUNDS; round++) {
  const d = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1];
  if (rnd() < 0.1) d[pick([0, 1, 2])] = 0;
  if (rnd() < 0.02) d.fill(0);
  if (rnd() < 0.02) d[0] *= 1e200;
  compare(1313, [d], () => panTiltForTs(d as [number, number, number]), `panTiltFor round ${round}`);
}

if (shown.length) console.log(shown.join("\n"));
console.log(
  `lightingDeviceWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with a non-empty result`,
);
if (failures) {
  console.log(`lightingDeviceWasm: ${failures} mismatches`);
  process.exit(1);
}
console.log("lightingDeviceWasm: all match");

{
  const n = 20000;
  const time = (f: () => unknown): number => {
    for (let i = 0; i < 200; i++) f();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    return ((performance.now() - t0) * 1000) / n;
  };
  const ts1 = time(() => deviceAxisTs(33.3, 70.1));
  const mod1 = time(() => wasm.call(1312, [33.3, 70.1]));
  const ts2 = time(() => colorOfRgbTs("65535,32896,0"));
  const mod2 = time(() => wasm.call(1310, ["65535,32896,0"]));
  console.log(`  deviceAxis: ${ts1.toFixed(2)} us TS / ${mod1.toFixed(2)} us module, per call`);
  console.log(`  colorOfRgb: ${ts2.toFixed(2)} us TS / ${mod2.toFixed(2)} us module, per call`);
}
