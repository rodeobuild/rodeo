// Checks stage.wasm (the Rust in ../rust/src/circuit_joins.rs, module 15, ops 1514 to 1516) against the TypeScript bodies of
// circuitJoins.ts, to the bit, on seeded made-up devices and circuits: socket ends on every side, slot and pitch, devices
// turned any angle (and the bad ones: zero and negative boxes, non-finite numbers), endText names with and without host
// sockets (empty names, unicode, dashes), and circuit fingerprints (ends, adapters' hosts, corners, points, nodes, hops
// with runs, pitch, the five writings, long lists, bad numbers). Each made-up input must reach the module (checked strictly)
// except the handed ones, which are counted. Run from web/:
//   npx tsx packages/stage/src/circuitJoinsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  circuitDrawnFingerprint,
  circuitDrawnFingerprintTs,
  encodeDrawn,
  encodeSocketEnd,
  endText,
  endTextTs,
  socketEnd,
  socketEndTs,
  type DrawnEnd,
  type DrawnFacts,
  type SocketSpot,
} from "./circuitJoins.ts";

let failures = 0;
const seen = { cases: 0, module: 0, handed: 0, ends: 0, texts: 0, fingerprints: 0 };
const handedAt: Record<string, number> = {};
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

await wasm.use(readFileSync(new URL("../stage.wasm", import.meta.url)));
check(wasm.inUse(), "stage.wasm is in use");

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** One op on the module, strictly: its answer, or null when the module hands the input to the TypeScript. */
function strict(op: number, input: unknown, label: string): unknown | null {
  try {
    const out = wasm.strict(op, input);
    seen.module++;
    return out;
  } catch (err) {
    // a text with an unpaired surrogate is never passed to the module (the wrapper runs the TypeScript)
    if (err instanceof HandedToTypeScript || (err instanceof Error && err.message.includes("unpaired surrogate"))) {
      seen.handed++;
      handedAt[label] = (handedAt[label] ?? 0) + 1;
      return null;
    }
    throw err;
  }
}

const NUMS = [0, -0, 1, -1, 0.5, 0.0005, -0.0005, 1e21, 1e-7, 1 / 3, 999.9995, NaN, Infinity, -Infinity];
function num(r: () => number, span = 400): number {
  const k = r();
  if (k < 0.05) return NUMS[Math.floor(r() * NUMS.length)]!;
  return Math.round((r() * 2 - 1) * span * 1e4) / 1e4;
}
const pt = (r: () => number): Pt => ({ x: num(r), y: num(r) });
const SIDES = ["L", "R", "T", "B"] as const;
const WORDS = ["", "IN1", "OUT 2", "R", "é", "ß-x", "a:b", "🙂", "Sock et", "-"];
const word = (r: () => number): string => WORDS[Math.floor(r() * WORDS.length)]!;

// socket ends: every side, a made-up box, slot, pitch and place, turned by an angle
for (let seed = 1; seed <= 2500; seed++) {
  const r = prng(seed * 6121);
  const spot: SocketSpot = {
    box: { width: r() < 0.03 ? 0 : Math.abs(num(r, 300)), height: r() < 0.03 ? -4 : Math.abs(num(r, 300)) },
    side: SIDES[Math.floor(r() * 4)]!,
    slot: r() < 0.05 ? NUMS[Math.floor(r() * NUMS.length)]! : Math.floor(r() * 40),
    pitch: r() < 0.5 ? 5 : 2.5 + r() * 8,
    at: pt(r),
    angle: r() < 0.3 ? [0, 90, 180, 270, -90, 45][Math.floor(r() * 6)]! : (r() * 2 - 1) * 720,
  };
  seen.cases++;
  seen.ends++;
  const want = socketEndTs(spot);
  const got = strict(1514, encodeSocketEnd(spot), "socketEnd");
  if (got !== null) {
    const f = got as number[];
    check(same({ tip: { x: f[0], y: f[1] }, out: { x: f[2], y: f[3] } }, want), `socketEnd seed ${seed}`);
  }
  check(same(socketEnd(spot), want), `socketEnd wrapper seed ${seed}`);
}

// endText: the names, with and without a host socket
for (let seed = 1; seed <= 1500; seed++) {
  const r = prng(seed * 977);
  const e = { device: word(r), socket: word(r), hostSocket: r() < 0.5 ? null : word(r) };
  seen.cases++;
  seen.texts++;
  const want = endTextTs(e);
  const got = strict(1515, e, "endText");
  if (got !== null) check(got === want, `endText ${JSON.stringify(e)}: module ${JSON.stringify(got)} TS ${JSON.stringify(want)}`);
  check(endText(e) === want, `endText wrapper ${JSON.stringify(e)}`);
}

// circuit fingerprints: made-up drawn facts
function endOf(r: () => number, withHost: boolean): DrawnEnd {
  return {
    tip: pt(r),
    out: pt(r),
    tag: word(r),
    name: word(r),
    socketName: word(r),
    socketTag: word(r),
    host: withHost ? { tag: word(r), name: word(r), socketName: word(r), socketTag: word(r) } : null,
  };
}
const run = (r: () => number, n: number): Pt[] => Array.from({ length: n }, () => pt(r));
function facts(r: () => number, big: boolean): DrawnFacts {
  const n = big ? 400 : Math.floor(r() * 6);
  return {
    source: r() < 0.1 ? null : endOf(r, r() < 0.3),
    destination: r() < 0.1 ? null : endOf(r, r() < 0.3),
    corners: run(r, big ? 300 : Math.floor(r() * 5)),
    points: run(r, n),
    nodes: run(r, r() < 0.5 ? 0 : Math.floor(r() * 3)),
    hops: Array.from({ length: r() < 0.5 ? 0 : Math.floor(r() * 3) }, () => ({ id: word(r) + "c", radius: r() < 0.9 ? 0.5 + r() * 5 : num(r), down: r() < 0.5, run: run(r, Math.floor(r() * 5)) })),
    pitch: r() < 0.5 ? 5 : 2.5 + r() * 8,
    texts: [word(r), word(r), word(r), word(r), word(r)],
  };
}
for (let seed = 1; seed <= 1500; seed++) {
  const r = prng(seed * 8191 + 5);
  const f = facts(r, seed % 150 === 0);
  seen.cases++;
  seen.fingerprints++;
  const want = circuitDrawnFingerprintTs(f);
  const got = strict(1516, encodeDrawn(f), "circuitDrawnFingerprint");
  if (got !== null) check(got === want, `fingerprint seed ${seed}: module ${got} TS ${want}`);
}
// the empty drawn facts, and the bad numbers, both handed or agreed
const blank: DrawnFacts = { source: null, destination: null, corners: [], points: [], nodes: [], hops: [], pitch: 5, texts: ["", "", "", "", ""] };
check(strict(1516, encodeDrawn(blank), "circuitDrawnFingerprint") === circuitDrawnFingerprintTs(blank), "blank fingerprint");
check(circuitDrawnFingerprint(blank) === circuitDrawnFingerprintTs(blank), "blank fingerprint wrapper");

console.log(`${seen.cases} inputs: ${seen.module} answered by the module, ${seen.handed} handed to the TypeScript`);
console.log(`socket ends ${seen.ends}, end names ${seen.texts}, fingerprints ${seen.fingerprints}`);
console.log(`handed by op: ${JSON.stringify(handedAt)}`);
console.log(failures ? `${failures} FAILED` : "all match to the bit");
process.exit(failures ? 1 : 0);
