// Checks the schematic's circuit ends and fingerprint (now the stage package's circuitJoins.ts: socketEnd for endOf, endText
// for describe, circuitDrawnFingerprint for circuitDrawn; module 15 ops 1514 to 1516 with their TypeScript bodies) against
// main's own code, frozen as circuitJoinsMain.ref.ts from main 8a81afc33, to the bit: over seeded made-up devices with
// sockets on their sides turned any angle, joined ends (adapters with hosts, sockets gone), and circuits with corners,
// points, nodes, hops and runs, and writings. Run from web/:
//   npx tsx src/features/theatre/connectcad/circuitJoins.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "@rodeo.build/stage/wasm";
import { circuitDrawnFingerprint, circuitDrawnFingerprintTs, endText, socketEnd, socketEndTs, type DrawnEnd, type DrawnFacts, type DrawnHost } from "@rodeo.build/stage/circuitJoins";
import type { Side } from "@rodeo.build/stage/ccadShapes";
import type { Pt } from "@rodeo.build/vwx";
import { mainCircuitDrawn, mainDescribe, mainEndOf, type MainDevice, type MainDrawn, type MainJoined, type MainSocket } from "./circuitJoinsMain.ref.ts";

let failures = 0;
const seen = { ends: 0, names: 0, fingerprints: 0, hosts: 0, sides: 0 };
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

await wasm.use(readFileSync(new URL("../../../../packages/stage/stage.wasm", import.meta.url)));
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

/** Equal to the bit, key by key in order (Object.is for numbers). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const SIDES: Side[] = ["L", "R", "T", "B"];
const WORDS = ["", "IN1", "OUT 2", "R", "é", "a:b", "🙂", "-", "Dimmer 4"];
const word = (r: () => number): string => WORDS[Math.floor(r() * WORDS.length)]!;
const coord = (r: () => number): number => Math.round((r() * 2 - 1) * 300 * 1e4) / 1e4;
const pt = (r: () => number): Pt => ({ x: coord(r), y: coord(r) });
const run = (r: () => number, n: number): Pt[] => Array.from({ length: n }, () => pt(r));

function device(r: () => number): MainDevice {
  return {
    tag: word(r),
    name: word(r),
    at: pt(r),
    angle: r() < 0.4 ? [0, 90, 180, 270][Math.floor(r() * 4)]! : (r() * 2 - 1) * 400,
    pitch: r() < 0.5 ? 5 : 2.5 + r() * 8,
    box: { width: 10 + r() * 200, height: 10 + r() * 200 },
  };
}
function socket(r: () => number): MainSocket {
  return { name: word(r), tag: word(r), side: SIDES[Math.floor(r() * 4)]!, slot: Math.floor(r() * 30) };
}
function joined(r: () => number, d: MainDevice, k: MainSocket): MainJoined {
  const host = r() < 0.3 ? { device: device(r), socket: socket(r) } : null;
  return { device: d, socket: k, end: mainEndOf(d, k), host };
}

for (let seed = 1; seed <= 2000; seed++) {
  const r = prng(seed * 4099);
  const d = device(r);
  const k = socket(r);
  const j = joined(r, d, k);
  seen.ends++;
  // endOf: the socket's end on the drawing, through the stage package
  const got = socketEnd({ box: d.box, side: k.side, slot: k.slot, pitch: d.pitch, at: d.at, angle: d.angle });
  check(same(got, mainEndOf(d, k)), `endOf seed ${seed}`);
  // describe: the name written for the end, with and without a host
  seen.names++;
  const name = endText({ device: j.host ? j.host.device.name : j.device.name, socket: j.socket.name, hostSocket: j.host ? j.host.socket.name : null });
  check(name === mainDescribe(j), `describe seed ${seed}: ${JSON.stringify(name)} vs ${JSON.stringify(mainDescribe(j))}`);
  if (j.host) seen.hosts++;
  check(endText({ device: "", socket: "", hostSocket: null }) === mainDescribe({ ...j, device: { ...d, name: "" }, socket: { ...k, name: "" }, host: null }), "describe of empty names");
}
check(mainDescribe(null) === "(not connected)", "describe of no join");

// circuitDrawn: the fingerprint of a circuit's drawn facts, from the joined ends the schematic keeps
function drawnEnd(j: MainJoined | null): DrawnEnd | null {
  if (!j) return null;
  const host: DrawnHost | null = j.host ? { tag: j.host.device.tag, name: j.host.device.name, socketName: j.host.socket.name, socketTag: j.host.socket.tag } : null;
  return { tip: j.end.tip, out: j.end.out, tag: j.device.tag, name: j.device.name, socketName: j.socket.name, socketTag: j.socket.tag, host };
}
/** the main-shaped joined end a drawn end stands for (for the timing only) */
function mainJoinOf(e: DrawnEnd | null): MainJoined | null {
  if (!e) return null;
  const dev: MainDevice = { tag: e.tag, name: e.name, at: { x: 0, y: 0 }, angle: 0, pitch: 5, box: { width: 1, height: 1 } };
  return { device: dev, socket: { name: e.socketName, tag: e.socketTag, side: "L", slot: 0 }, end: { tip: e.tip, out: e.out }, host: e.host ? { device: { ...dev, tag: e.host.tag, name: e.host.name }, socket: { name: e.host.socketName, tag: e.host.socketTag, side: "L", slot: 0 } } : null };
}
for (let seed = 1; seed <= 1500; seed++) {
  const r = prng(seed * 6553 + 7);
  const big = seed % 100 === 0;
  const sourceJoin = r() < 0.1 ? null : joined(r, device(r), socket(r));
  const destinationJoin = r() < 0.1 ? null : joined(r, device(r), socket(r));
  const hops = Array.from({ length: r() < 0.5 ? 0 : Math.floor(r() * 3) }, () => ({ id: word(r) + "h", radius: 0.5 + r() * 5, down: r() < 0.5, run: run(r, Math.floor(r() * 5)) }));
  const texts = [word(r), word(r), word(r), word(r), word(r)];
  const main: MainDrawn = {
    source: sourceJoin,
    destination: destinationJoin,
    corners: run(r, big ? 200 : Math.floor(r() * 5)),
    points: run(r, Math.floor(r() * 6)),
    nodes: run(r, r() < 0.5 ? 0 : Math.floor(r() * 3)),
    hops,
    pitch: r() < 0.5 ? 5 : 2.5 + r() * 8,
    texts,
  };
  const facts: DrawnFacts = { source: drawnEnd(sourceJoin), destination: drawnEnd(destinationJoin), corners: main.corners, points: main.points, nodes: main.nodes, hops: main.hops, pitch: main.pitch, texts };
  seen.fingerprints++;
  check(circuitDrawnFingerprint(facts) === mainCircuitDrawn(main), `circuitDrawn seed ${seed}`);
}
// the empty circuit: no ends, no corners, no hops
const blank: MainDrawn = { source: null, destination: null, corners: [], points: [], nodes: [], hops: [], pitch: 5, texts: ["", "", "", "", ""] };
check(circuitDrawnFingerprint({ source: null, destination: null, corners: [], points: [], nodes: [], hops: [], pitch: 5, texts: ["", "", "", "", ""] }) === mainCircuitDrawn(blank), "blank circuit");

// timing: one socket end, one circuit's fingerprint (a typical circuit: 4 points, 2 corners, 2 hops of 4 points)
function time(f: () => unknown, reps: number): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return ((performance.now() - t0) / reps) * 1000;
}
const tr = prng(5);
const d = device(tr);
const k = socket(tr);
const spot = { box: d.box, side: k.side, slot: k.slot, pitch: d.pitch, at: d.at, angle: d.angle };
const tEndMain = time(() => mainEndOf(d, k), 20000);
const tEndPkg = time(() => socketEnd(spot), 20000);
const tEndTs = time(() => socketEndTs(spot), 20000);
const typical: DrawnFacts = {
  source: drawnEnd(joined(tr, d, k)),
  destination: drawnEnd(joined(tr, device(tr), socket(tr))),
  corners: run(tr, 2),
  points: run(tr, 4),
  nodes: [],
  hops: [{ id: "c2", radius: 1.5, down: false, run: run(tr, 4) }, { id: "c3", radius: 1.5, down: true, run: run(tr, 4) }],
  pitch: 5,
  texts: ["1", "", "", "Polyline", "Auto"],
};
const mainTypical: MainDrawn = { source: null, destination: null, corners: typical.corners, points: typical.points, nodes: [], hops: typical.hops, pitch: 5, texts: typical.texts };
const tFpMain = time(() => mainCircuitDrawn({ ...mainTypical, source: mainJoinOf(typical.source), destination: mainJoinOf(typical.destination) }), 5000);
const tFpPkg = time(() => circuitDrawnFingerprint(typical), 5000);
const tFpTs = time(() => circuitDrawnFingerprintTs(typical), 5000);
console.log(`socketEnd, one end: main ${tEndMain.toFixed(2)} us, package (module) ${tEndPkg.toFixed(2)} us, package TypeScript ${tEndTs.toFixed(2)} us`);
console.log(`circuitDrawn fingerprint, one circuit (4 points, 2 hops): main ${tFpMain.toFixed(2)} us, package (module) ${tFpPkg.toFixed(2)} us, package TypeScript ${tFpTs.toFixed(2)} us`);

console.log(`ends ${seen.ends} (${seen.hosts} with an adapter's host), names ${seen.names}, circuits ${seen.fingerprints}`);
console.log(failures ? `${failures} FAILED` : "all match main to the bit");
process.exit(failures ? 1 : 0);
