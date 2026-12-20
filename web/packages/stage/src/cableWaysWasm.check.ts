// Checks stage.wasm (the Rust in ../rust/src/cable_ways.rs, module 17, ops 1711 to 1714) against the TypeScript bodies of
// cableWays.ts, to the bit, on seeded made-up drawings: racks side by side and apart, equipment by name (one item, several,
// none, racked, on drop points, on its own, unracked), drop points (named, doubled, off the paths), a network of cable paths
// that join and cross, circuits with both ends, one end or none, external and panel ends, kept routes of every rank, spare
// cables between drop points, and prime's collected lengths with the ways read back after it. A few drawings are handed to
// the TypeScript on purpose (a non-finite height, a duplicated rack id, a list cut short). Then times the TypeScript against
// the module on a large made-up network. Run from web/:
//   npx tsx packages/stage/src/cableWaysWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { cableBetween, cableRoutes, cableWay, encodePrime, encodeRoutes, encodeWay, cablePrime, type CableCircuit, type CableDrop, type CableEndDevice, type CablePrimed, type CableSpot, type CableWorld } from "./cableWays.ts";
import { networkTs, type Network, type NetPath } from "./cableRouteShapes.ts";
import type { RackFoot, LengthOptions } from "./cableLengthShapes.ts";

let failures = 0;
const seen = { taken: 0, drawings: 0, circuits: 0, ways: 0, routes: 0, betweens: 0, primes: 0, mm: 0, problems: 0, racked: 0, routed: 0, handed: 0 };
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ; Maps by their entries). */
function same(a: unknown, b: unknown): boolean {
  if (a instanceof Map && b instanceof Map) return same([...a], [...b]);
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether the module hands the input to the TypeScript (strict, so a hand-off shows). */
function handedBy(run: () => unknown): boolean {
  try {
    run();
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

const OPTIONS: LengthOptions[] = [
  { swanNeck: 0, tail: 0, floor: 0 },
  { swanNeck: 300, tail: 150, floor: 400 },
  { swanNeck: 120.5, tail: 33, floor: 0 },
];
const NAMES = ["DEV1", "DEV2", "DEV3", "DEV4", "DEV5", "DEV6"];
const DROPS = ["A", "B", "C", "D", "E"];

interface Drawing {
  readonly net: Network;
  readonly racks: RackFoot[];
  readonly spots: Map<string, CableSpot[]>;
  readonly drops: CableDrop[];
  readonly circuits: CableCircuit[];
  readonly handed: boolean;
}

/** A made-up drawing, from its seed: deterministic, so the TypeScript and module passes read the same one. */
function drawing(seed: number): Drawing {
  const rnd = prng(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
  const int = (n: number): number => Math.floor(rnd() * n);
  const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
  const handed = rnd() < 0.02;
  const dupRack = rnd() < 0.02;

  const racks: RackFoot[] = [];
  const nRacks = int(4);
  for (let i = 0; i < nRacks; i++) {
    const gap = rnd() < 0.5 ? 0 : pick([50, 100, 150, 400]);
    const x0 = i * (500 + gap) + between(-20, 20);
    const w = 480 + between(0, 40);
    const h = pick([900, 1000, 1400]);
    const y0 = rnd() < 0.2 ? between(-200, 200) : 0;
    const ring: Pt[] = [
      { x: x0, y: y0 },
      { x: x0 + w, y: y0 },
      { x: x0 + w, y: y0 + h },
      { x: x0, y: y0 + h },
    ];
    racks.push({ id: `R${i}`, ring, middle: { x: x0 + w / 2, y: y0 + h / 2 } });
  }
  if (dupRack && racks.length) racks.push({ ...racks[0]! });
  const rackNames = new Map<string, string>();
  for (const r of racks) rackNames.set(r.id, rnd() < 0.2 ? "" : `RACK-${r.id}`);

  // cable paths: some corners shared, so the paths join where they meet
  const paths: NetPath[] = [];
  const corners: { x: number; y: number; z: number }[] = [];
  for (let p = 0; p < int(5); p++) {
    const n = 2 + int(4);
    const pts: { x: number; y: number; z: number }[] = [];
    for (let k = 0; k < n; k++) {
      if (corners.length && rnd() < 0.3) {
        const c = pick(corners);
        pts.push(rnd() < 0.5 ? { ...c } : { x: c.x + between(-4, 4), y: c.y + between(-4, 4), z: c.z });
      } else {
        pts.push({ x: between(-300, 2600), y: between(-300, 1400), z: pick([0, 1500, 2600, between(0, 3000)]) });
      }
    }
    corners.push(...pts);
    paths.push({ id: `P${p}`, points: pts });
  }
  const net = networkTs(paths);

  const drops: CableDrop[] = [];
  for (let d = 0; d < int(5); d++) {
    const base = corners.length ? pick(corners) : { x: 0, y: 0, z: 0 };
    drops.push({ name: rnd() < 0.1 ? pick(DROPS) : DROPS[d % DROPS.length]!, at: { x: base.x + between(-30, 30), y: base.y + between(-30, 30) }, slack: rnd() < 0.3 ? 0 : between(0, 3000), layer: `L${int(2)}` });
  }

  // equipment: most names one item, some several, some on racks, drop points, or alone
  const spots = new Map<string, CableSpot[]>();
  let k = 0;
  for (const name of NAMES) {
    if (rnd() < 0.15) continue;
    for (let copies = rnd() < 0.1 ? 2 : 1; copies > 0; copies--) {
      const rack = nRacks && rnd() < 0.6 ? pick(racks).id : rnd() < 0.05 ? "RX" : "";
      const at = { x: between(-200, 2400), y: between(-200, 1300) };
      const size = between(50, 500);
      const height = handed && k === 0 ? NaN : rnd() < 0.2 ? 0 : between(0, 2200);
      const ring: Pt[] = [
        { x: at.x - size / 2, y: at.y },
        { x: at.x + size / 2, y: at.y },
        { x: at.x + size / 2, y: at.y + size / 3 },
        { x: at.x - size / 2, y: at.y + size / 3 },
      ];
      const spot: CableSpot = {
        rack,
        rackName: rackNames.get(rack) ?? (rack === "RX" ? "RX-NAME" : ""),
        rackLayer: `LR${int(2)}`,
        height,
        ring,
        drop: rack || rnd() < 0.6 ? "" : pick(DROPS),
        layer: `L${int(2)}`,
      };
      spots.set(name, [...(spots.get(name) ?? []), spot]);
      k++;
    }
  }

  const endOf = (): CableEndDevice | null => {
    const r = rnd();
    if (r < 0.1) return null;
    const name = r < 0.15 ? "" : r < 0.2 ? "NOPE" : pick(NAMES);
    return { name, panel: rnd() < 0.3, external: rnd() < 0.08, found: spots.get(name) ?? [] };
  };
  const circuits: CableCircuit[] = [];
  for (let c = 0; c < 1 + int(7); c++) {
    const spare = rnd() < 0.15 ? ([pick([...DROPS, "Z"]), pick([...DROPS, "Z"])] as const) : null;
    circuits.push({ id: `C${c}`, rank: int(6), spare: spare ? [spare[0], spare[1]] : null, source: endOf(), destination: endOf() });
  }
  return { net, racks, spots, drops, circuits, handed: handed || dupRack };
}

function worldOf(d: Drawing, primed: CablePrimed | null): CableWorld {
  return { net: d.net, feet: d.racks, drops: d.drops, primed };
}

const OPTION_SETS = [0, 1, 2];
const PAIRS: [string, string][] = [];
for (const a of [...DROPS, "Z"]) for (const b of [...DROPS, "Z"]) if (a !== b) PAIRS.push([a, b]);

/** One drawing's answers: the ways, routes, betweens and prime (module or TypeScript, by whether stage.wasm is in use). */
function answers(d: Drawing) {
  const out: { prime: CablePrimed; ways: unknown[]; routes: unknown[]; betweens: unknown[]; primedWays: unknown[] } = { prime: null as never, ways: [], routes: [], betweens: [], primedWays: [] };
  for (const oi of OPTION_SETS) {
    const o = OPTIONS[oi]!;
    for (const c of d.circuits) {
      out.ways.push(cableWay(worldOf(d, null), c, o));
      out.routes.push(cableRoutes(worldOf(d, null), c, o));
    }
  }
  out.prime = cablePrime(worldOf(d, null), d.circuits, OPTIONS[1]!);
  for (const c of d.circuits) out.primedWays.push(cableWay(worldOf(d, out.prime), c, OPTIONS[1]!));
  for (const [a, b] of PAIRS) {
    out.betweens.push(cableBetween(worldOf(d, null), a, b));
    out.betweens.push(cableBetween(worldOf(d, null), a, b, 1));
  }
  return out;
}

// phase one: the TypeScript answers, with stage.wasm off
const DRAWINGS = 900;
await wasm.use(null);
const tsAnswers: ReturnType<typeof answers>[] = [];
const drawings: Drawing[] = [];
for (let seed = 1; seed <= DRAWINGS; seed++) {
  const d = drawing(seed);
  drawings.push(d);
  tsAnswers.push(answers(d));
}

// phase two: the module answers, which must be the same to the bit (and the handed drawings handed)
await wasm.use(bytes);
check(wasm.inUse(), "stage.wasm is in use again");
for (let seed = 1; seed <= DRAWINGS; seed++) {
  const d = drawings[seed - 1]!;
  const ts = tsAnswers[seed - 1]!;
  seen.drawings++;
  seen.circuits += d.circuits.length;
  const mod = answers(d);
  const tag = `drawing ${seed}`;
  check(same(mod.prime, ts.prime), `${tag} prime lengths`);
  for (let i = 0; i < ts.ways.length; i++) {
    check(same(mod.ways[i], ts.ways[i]), `${tag} way ${i}`);
    check(same(mod.routes[i], ts.routes[i]), `${tag} routes ${i}`);
    seen.ways++;
    seen.routes++;
    const w = ts.ways[i] as { mm: number | null; racked: boolean; route: unknown; problems: unknown[] };
    if (w.mm !== null) seen.mm++;
    if (w.racked) seen.racked++;
    if (w.route) seen.routed++;
    seen.problems += w.problems.length;
  }
  for (let i = 0; i < ts.primedWays.length; i++) check(same(mod.primedWays[i], ts.primedWays[i]), `${tag} primed way ${i}`);
  for (let i = 0; i < ts.betweens.length; i++) {
    check(same(mod.betweens[i], ts.betweens[i]), `${tag} between ${i}`);
    seen.betweens++;
  }
  seen.primes++;

  // the module takes every ordinary drawing (strictly: no hand-off), each op on each circuit, prime included
  if (!d.handed) {
    for (const c of d.circuits) {
      for (const o of OPTIONS) {
        check(!handedBy(() => wasm.strict(1711, encodeWay(worldOf(d, null), c, o))), `${tag} way is taken by the module`);
        check(!handedBy(() => wasm.strict(1712, encodeRoutes(worldOf(d, null), c, o, null, null))), ` routes are taken by the module`);
        seen.taken++;
      }
    }
    check(!handedBy(() => wasm.strict(1714, encodePrime(worldOf(d, null), d.circuits, OPTIONS[1]!))), `${tag} prime is taken by the module`);
    for (const [a, b] of PAIRS.slice(0, 4)) check(!handedBy(() => wasm.strict(1713, encodeRoutes(worldOf(d, null), null, null, [a, b], null))), `${tag} between is taken by the module`);
  } else seen.handed++;
}

// a few handed inputs written out: a list cut short, a rank that isn't a number, a spare with one name
const base = drawing(7);
const w0 = worldOf(base, null);
check(handedBy(() => wasm.strict(1711, { ...encodeWay(w0, base.circuits[0]!, OPTIONS[0]!), c: { id: "x" } })), "a circuit cut short is handed");
check(handedBy(() => wasm.strict(1712, encodeRoutes(w0, { ...base.circuits[0]!, rank: Number.NaN }, OPTIONS[0]!, null, null))), "a non-finite rank is handed");
check(handedBy(() => wasm.strict(1713, encodeRoutes(w0, null, null, ["A"] as unknown as [string, string], null))), "a single drop point name is handed");
check(handedBy(() => wasm.strict(1714, encodePrime({ ...w0, feet: [...w0.feet, { ...w0.feet[0]! }] }, base.circuits, OPTIONS[0]!))), "duplicated racks are handed");

// the handed drawings' answers, as the TypeScript gives them, module on (the dispatcher hands them over)
for (const d of drawings.filter((x) => x.handed).slice(0, 40)) {
  await wasm.use(null);
  const ts = answers(d);
  await wasm.use(bytes);
  const mod = answers(d);
  check(same(mod.ways, ts.ways) && same(mod.routes, ts.routes) && same(mod.betweens, ts.betweens), "handed drawing answers match the TypeScript");
}

console.log(`checked ${seen.drawings} drawings (${seen.taken} circuit-option ways taken by the module),  ${seen.circuits} circuits: ${seen.ways} ways, ${seen.routes} route lists, ${seen.betweens} betweens, ${seen.primes} primes; ${seen.mm} with a length, ${seen.racked} racked, ${seen.routed} routed, ${seen.problems} problems, ${seen.handed} drawings handed on purpose`);

// timing: a large made-up network, TypeScript against the module
function bigDrawing(): Drawing {
  const rnd = prng(99);
  const paths: NetPath[] = [];
  for (let p = 0; p < 250; p++) {
    const pts = Array.from({ length: 4 }, () => ({ x: rnd() * 12000, y: rnd() * 8000, z: rnd() < 0.5 ? 2600 : rnd() * 3000 }));
    paths.push({ id: `B${p}`, points: pts });
  }
  const net = networkTs(paths);
  const racks: RackFoot[] = Array.from({ length: 60 }, (_, i) => ({ id: `G${i}`, ring: [{ x: i * 500, y: 0 }, { x: i * 500 + 480, y: 0 }, { x: i * 500 + 480, y: 900 }, { x: i * 500, y: 900 }], middle: { x: i * 500 + 240, y: 450 } }));
  const spots = new Map<string, CableSpot[]>();
  const names = Array.from({ length: 400 }, (_, i) => `N${i}`);
  names.forEach((n, i) => spots.set(n, [{ rack: `G${i % 60}`, rackName: `G${i % 60}`, rackLayer: "LR", height: rnd() * 2000, ring: [{ x: i * 25, y: 0 }, { x: i * 25 + 20, y: 0 }, { x: i * 25 + 20, y: 30 }, { x: i * 25, y: 30 }], drop: "", layer: "L" }]));
  const drops: CableDrop[] = Array.from({ length: 80 }, (_, i) => ({ name: `D${i}`, at: { x: rnd() * 12000, y: rnd() * 8000 }, slack: 500, layer: "L" }));
  const circuits: CableCircuit[] = names.map((n, i) => ({
    id: `K${i}`,
    rank: 0,
    spare: null,
    source: { name: n, panel: false, external: false, found: spots.get(n)! },
    destination: { name: names[(i * 7 + 3) % names.length]!, panel: i % 3 === 0, external: false, found: spots.get(names[(i * 7 + 3) % names.length]!)! },
  }));
  return { net, racks, spots, drops, circuits, handed: false };
}

const big = bigDrawing();
const bigWorld = worldOf(big, null);
const timeOf = (f: () => unknown, reps: number): number => {
  f();
  const t0 = performance.now();
  for (let r = 0; r < reps; r++) f();
  return (performance.now() - t0) / reps;
};
await wasm.use(null);
const tsPrime = cablePrime(bigWorld, big.circuits, OPTIONS[0]!);
const tsWays = big.circuits.map((c) => cableWay(worldOf(big, tsPrime), c, OPTIONS[0]!));
const tsMs = timeOf(() => big.circuits.map((c) => cableWay(worldOf(big, tsPrime), c, OPTIONS[0]!)), 3);
const tsPrimeMs = timeOf(() => cablePrime(bigWorld, big.circuits, OPTIONS[0]!), 3);
await wasm.use(bytes);
const modPrime = cablePrime(bigWorld, big.circuits, OPTIONS[0]!);
const modWays = big.circuits.map((c) => cableWay(worldOf(big, modPrime), c, OPTIONS[0]!));
check(same(modPrime, tsPrime) && same(modWays, tsWays), "large network: module answers match the TypeScript");
const modMs = timeOf(() => big.circuits.map((c) => cableWay(worldOf(big, modPrime), c, OPTIONS[0]!)), 3);
const modPrimeMs = timeOf(() => cablePrime(bigWorld, big.circuits, OPTIONS[0]!), 3);
console.log(`large network (250 cable paths, 400 circuits, 60 racks): ways after prime TypeScript ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms; prime TypeScript ${tsPrimeMs.toFixed(1)} ms, module ${modPrimeMs.toFixed(1)} ms`);

console.log(failures === 0 ? "cableWaysWasm: all checks pass" : `cableWaysWasm: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
