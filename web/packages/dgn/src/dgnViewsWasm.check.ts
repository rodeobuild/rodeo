// Checks dgn.wasm's operations 60 (namedViewsOf), 61 (attachmentsOf) and 62 (sampleSurface) against their TypeScript
// bodies (namedViewsOfTs, attachmentsOfTs, sampleSurfaceTs), value for value, on made-up inputs: V7 element streams of
// the kinds the readers look for (named views: type 5 on level 3; attachments: type 5 on level 9, type 66 on level 5, deleted and complex ones, short bodies and
// bodies past the fixed parts) with random bytes, and random B-spline surfaces (rational or not). A hand-off to the
// TypeScript counts as a failure (wasm.strict).
//
//   node --expose-gc --import tsx packages/dgn/src/dgnViewsWasm.check.ts

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { attachmentsOfTs, namedViewsOfTs, scan, type Element, type ViewFrame } from "./dgnViews.ts";
import { sampleSurfaceTs, type BsplineSurface } from "./dgnSurfaces.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    if (failures < 20) console.log(`FAIL ${what}`);
  }
}

await wasm.use(readFileSync(new URL("../dgn.wasm", import.meta.url)));
check(wasm.inUse(), "dgn.wasm starts");

let seed = 0x5eed;
const rand = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 2 ** 32;
};
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

/** The elements as the wrappers send them (dgnViews.ts's flatElements). */
const flat = (els: readonly Element[]): number[] => els.flatMap((e) => [e.at, e.end, e.type, e.level, e.complex ? 1 : 0, e.deleted ? 1 : 0]);

/** A made-up V7 element stream: each element's header (level and complex bit, type and deleted bit, words to follow), then its body. */
function stream(): Uint8Array {
  const parts: number[] = [];
  const n = 1 + Math.floor(rand() * 12);
  for (let i = 0; i < n; i++) {
    const kind = rand();
    const [type, level] = kind < 0.3 ? [5, 3] : kind < 0.5 ? [5, 9] : kind < 0.7 ? [66, 5] : [Math.floor(rand() * 128), Math.floor(rand() * 64)];
    const words = pick([0, 1, 8, 40, 85, 86, 120, 229, 240, 300, 420, Math.floor(rand() * 500)]);
    parts.push((rand() < 0.15 ? 0x80 : 0) | level, (rand() < 0.1 ? 0x80 : 0) | type, words & 0xff, words >> 8);
    for (let k = 0; k < 2 * words; k++) parts.push(rand() < 0.3 ? pick([0, 0x20, 0x41, 0x7a, 0x80, 0xff]) : Math.floor(rand() * 256));
  }
  if (rand() < 0.5) parts.push(0xff, 0xff);
  return new Uint8Array(parts);
}

let views = 0;
let attachments = 0;
for (let i = 0; i < 3000; i++) {
  const b = stream();
  const els = scan(b);
  const frame: ViewFrame = { dimension: rand() < 0.5 ? 2 : 3, uorPerMaster: pick([1, 1000, 25.4, 0.001, rand() * 1e6]), origin: [rand() * 1e5 - 5e4, rand() * 1e5 - 5e4, rand() < 0.5 ? 0 : rand() * 100] };
  const a = namedViewsOfTs(b, els, frame);
  const m = wasm.strict(60, [b, flat(els), [frame.dimension, frame.uorPerMaster, frame.origin[0], frame.origin[1], frame.origin[2]]]);
  const d = differ(m, a);
  check(d === "", `op 60 stream ${i}: ${d}`);
  views += a.views.length;
  const at = attachmentsOfTs(b, els);
  const mt = wasm.strict(61, [b, flat(els)]);
  const dt = differ(mt, at);
  check(dt === "", `op 61 stream ${i}: ${dt}`);
  attachments += at.attachments.length;
}

/** A made-up surface: clamped or random non-decreasing knots, a pole grid to match, weights or none. */
function surface(): BsplineSurface {
  const degreeU = 1 + Math.floor(rand() * 3);
  const degreeV = 1 + Math.floor(rand() * 3);
  const nu = degreeU + 1 + Math.floor(rand() * 4);
  const nv = degreeV + 1 + Math.floor(rand() * 4);
  const knots = (n: number, p: number): number[] => {
    const k: number[] = [];
    let x = 0;
    for (let i = 0; i < n + p + 1; i++) {
      if (rand() < 0.6 || i === 0) x += rand();
      k.push(x);
    }
    return k;
  };
  const poles = Array.from({ length: nv }, () => Array.from({ length: nu }, () => [rand() * 2000 - 1000, rand() * 2000 - 1000, rand() < 0.3 ? 0 : rand() * 500]));
  const weights = rand() < 0.5 ? null : Array.from({ length: nv }, () => Array.from({ length: nu }, () => 0.2 + rand() * 2));
  return { poles, weights, knotsU: knots(nu, degreeU), knotsV: knots(nv, degreeV), degreeU, degreeV, trim: null };
}

let points = 0;
for (let i = 0; i < 2000; i++) {
  const s = surface();
  const steps = pick([1, 2, 4, 8, 16, 33]);
  const a = sampleSurfaceTs(s, steps);
  const m = wasm.strict(62, { poles: s.poles, weights: s.weights, knotsU: s.knotsU, knotsV: s.knotsV, degreeU: s.degreeU, degreeV: s.degreeV, steps });
  const d = differ(m, a);
  check(d === "", `op 62 surface ${i}: ${d}`);
  points += a.length * (a[0]?.length ?? 0);
}

console.log(failures ? `${failures} failures` : `ok   dgnViewsWasm: 3,000 streams (${views} named views, ${attachments} attachments), 2,000 surfaces (${points} points), ops 60 to 62 as the TypeScript`);
process.exit(failures ? 1 : 0);
