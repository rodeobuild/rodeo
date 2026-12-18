// Checks picture_fit.rs (ops 1270 to 1272) against pictureFit.ts's ...Ts bodies, to the bit: pictureFit, needsCanvas and
// pictureOpacity on seeded corners and clips: axis-aligned pictures flipped and not, pictures a hair off the axes (within
// and past the tolerance), turned pictures, degenerate and collapsed corners, clips of four points, three and five, clips
// that overlap, sit inside, or miss, inverted and not, and fades from -50 to 150 with NaN. Then the time of both sides,
// warm. Run from web/: node --expose-gc --import tsx packages/vwx/src/pictureWasm.check.ts </dev/null (PICTURE_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { needsCanvasTs, pictureFitTs, pictureOpacityTs } from "./pictureFit.ts";
import type { Pt } from "./types.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.PICTURE_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

function compare(op: number, input: unknown[], want: () => unknown, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    else {
      failures++;
      shown.push(`${label}: the module threw (${(e as Error).message})`);
    }
    return;
  }
  counts.compared++;
  const w = want();
  if (w !== null && w !== undefined && w !== false) counts.nonEmpty++;
  const d = differ(got, w);
  if (d) {
    failures++;
    if (shown.length < 40) shown.push(`${label}: ${d}`);
  }
}

const rnd = rng(0x91c7);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const coord = (): number => (rnd() < 0.7 ? Math.floor(rnd() * 41) * 50 - 800 : (rnd() - 0.5) * 3000);
const JITTER = [0, 0, 1e-9, 1e-7, 1e-3, 0.5, -1e-7];

function rect(): Pt[] {
  const x0 = coord();
  const y0 = coord();
  const w = pick([100, 250, 1000, -300, 0, 1e-8, 4000]) + (rnd() < 0.5 ? 0 : (rnd() - 0.5) * 5);
  const h = pick([80, 300, 1200, -250, 0, 1e-8]) + (rnd() < 0.5 ? 0 : (rnd() - 0.5) * 5);
  const j = () => pick(JITTER);
  return [
    { x: x0 + j(), y: y0 + j() },
    { x: x0 + w, y: y0 + j() },
    { x: x0 + w + j(), y: y0 + h },
    { x: x0 + j(), y: y0 + h },
  ];
}

function turned(): Pt[] {
  const a = rnd() * Math.PI;
  const r = rect();
  return r.map((p) => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) }));
}

function corners(): Pt[] {
  const x = rnd();
  if (x < 0.6) return rect();
  if (x < 0.75) return turned();
  if (x < 0.85) return rect().slice(0, 3).concat([{ x: coord(), y: coord() }]);
  if (x < 0.92) return [...rect(), { x: coord(), y: coord() }];
  return [{ x: coord(), y: coord() }, { x: coord(), y: coord() }, { x: coord(), y: coord() }, { x: coord(), y: coord() }];
}

function clip(): Pt[] | null {
  const x = rnd();
  if (x < 0.25) return null;
  if (x < 0.3) return undefined as unknown as null;
  if (x < 0.85) return rect();
  if (x < 0.92) return [...rect(), { x: coord(), y: coord() }];
  return rect().slice(0, 3);
}

const FADES = [0, 100, 50, -50, 150, Number.NaN, 0.5, -0];

for (let round = 0; round < ROUNDS; round++) {
  const c = corners();
  const k = clip();
  const inv = rnd() < 0.2;
  compare(1270, [c, k, inv], () => pictureFitTs(c, k ?? null, inv), "pictureFit");
  compare(1271, [c, k, inv], () => needsCanvasTs(c, k ?? null, inv), "needsCanvas");
  const f = rnd() < 0.8 ? Math.floor(rnd() * 201) - 50 : pick(FADES);
  compare(1272, [f], () => pictureOpacityTs(f), "pictureOpacity");
}
for (const f of FADES) compare(1272, [f], () => pictureOpacityTs(f), `fade ${f}`);

if (shown.length) console.log(shown.join("\n"));
console.log(
  `pictureWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with a non-empty result`,
);
if (failures) {
  console.log(`pictureWasm: ${failures} mismatches`);
  process.exitCode = 1;
} else {
  console.log("pictureWasm: all match");
}

const box: Pt[] = [
  { x: 0, y: 0 },
  { x: 4000, y: 0 },
  { x: 4000, y: 3000 },
  { x: 0, y: 3000 },
];
const clipBox: Pt[] = [
  { x: 1000, y: 500 },
  { x: 3000, y: 500 },
  { x: 3000, y: 2500 },
  { x: 1000, y: 2500 },
];
const time = (label: string, f: () => unknown): void => {
  for (let i = 0; i < 2000; i++) f();
  const n = 100000;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) f();
  console.log(`  ${label}: ${(((performance.now() - t0) * 1000) / n).toFixed(3)} us per call`);
};
time("pictureFit TS", () => pictureFitTs(box, clipBox, false));
time("pictureFit module", () => wasm.call(1270, [box, clipBox, false]));
