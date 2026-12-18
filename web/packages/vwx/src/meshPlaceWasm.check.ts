// Checks mesh_place_parts.rs (ops 1280 and 1281) against meshPlace.ts's ...Ts bodies, to the bit: flattenParts on seeded
// calls (no parts, one, several; heads shorter than the head length, equal, and longer (handed over); faces with no
// corners, one face, and a part with no starts at all, which counts -1 as 4294967295), and plainFacesOk on plain number
// arrays, strings, undefined and nested arrays, typed arrays. A sparse array is left out: the wire reads its holes as numbers,
// so the module answers true for one (the editor passes dense faces only). Then the time of both sides, warm.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/meshPlaceWasm.check.ts </dev/null (MESH_PLACE_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { flattenPartsTs, plainFacesOkTs, type PlainPart } from "./meshPlace.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.MESH_PLACE_ROUNDS ?? 20000);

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

const rnd = rng(0x3e5b);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;

function bytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = Math.floor(rnd() * 256);
  return b;
}

function part(head: number): PlainPart {
  const nFaces = pick([0, 0, 1, 2, 3, 5]);
  const starts: number[] = [];
  const xyz: number[] = [];
  let at = 0;
  for (let f = 0; f < nFaces; f++) {
    starts.push(at);
    const corners = pick([3, 3, 4, 0, 5]);
    for (let c = 0; c < corners * 3; c++) xyz.push(rnd() < 0.1 ? pick([-0, Number.NaN, 1e9]) : Math.floor(rnd() * 200) - 50 + (rnd() < 0.3 ? 0.25 : 0));
    at += corners;
  }
  if (nFaces) starts.push(at);
  const likeLen = rnd() < 0.85 ? head : Math.max(0, head - 1 - Math.floor(rnd() * 3));
  return {
    cls: pick([0, 1, 7, -3, 2.5, 91]),
    like: bytes(likeLen),
    xyz: new Float64Array(xyz),
    starts: new Uint32Array(starts),
  };
}

for (let round = 0; round < ROUNDS; round++) {
  const head = pick([0, 1, 8, 16, 56, 0x822]);
  const n = pick([0, 1, 1, 2, 3, 5]);
  const parts: PlainPart[] = Array.from({ length: n }, () => part(head));
  if (rnd() < 0.02 && parts.length) parts[0] = { ...parts[0]!, like: bytes(head + 2) };
  compare(1280, [parts, head], () => flattenPartsTs(parts, head), "flattenParts");
}
// a part with no starts at all: counts[k] = 0 - 1 stored in a Uint32Array
const empty: PlainPart = { cls: 4, like: bytes(8), xyz: new Float64Array(0), starts: new Uint32Array(0) };
compare(1280, [[empty], 8], () => flattenPartsTs([empty], 8), "flattenParts empty starts");
compare(1280, [[], 8], () => flattenPartsTs([], 8), "flattenParts no parts");

const faceSets: unknown[] = [
  [],
  [[1, 2, 3]],
  [[1, 2, 3], [4, 5, 6, 7]],
  [[1, 2, Number.NaN]],
  [[1, "2", 3]],
  [[1, undefined, 3]],
  [[1, [2], 3]],
  [new Float64Array([1, 2, 3])],
  [new Uint8Array([1, 2])],
  [[], []],
  [[-0, Infinity]],
];
for (const f of faceSets) compare(1281, [f], () => plainFacesOkTs(f as never), "plainFacesOk fixed");
for (let round = 0; round < ROUNDS; round++) {
  const nf = pick([0, 1, 2, 3]);
  const faces: number[][] = [];
  for (let i = 0; i < nf; i++) {
    const len = pick([0, 3, 4, 5]);
    const f: number[] = [];
    for (let k = 0; k < len; k++) f.push(rnd() < 0.02 ? (pick([NaN, Infinity, "x"]) as number) : Math.floor(rnd() * 100));
    faces.push(f);
  }
  compare(1281, [faces], () => plainFacesOkTs(faces), "plainFacesOk");
}

if (shown.length) console.log(shown.join("\n"));
console.log(
  `meshPlaceWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with a non-empty result`,
);
if (failures) {
  console.log(`meshPlaceWasm: ${failures} mismatches`);
  process.exitCode = 1;
} else {
  console.log("meshPlaceWasm: all match");
}

const sample: PlainPart[] = [0, 1, 2].map(() => ({ cls: 3, like: bytes(0x822), xyz: new Float64Array(120), starts: new Uint32Array([0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40]) }));
const time = (label: string, f: () => unknown): void => {
  for (let i = 0; i < 2000; i++) f();
  const n = 20000;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) f();
  console.log(`  ${label}: ${(((performance.now() - t0) * 1000) / n).toFixed(3)} us per call`);
};
time("flattenParts TS", () => flattenPartsTs(sample, 0x822));
time("flattenParts module", () => wasm.call(1280, [sample, 0x822]));
