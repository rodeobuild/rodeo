// Checks the stage package's cable routing (cableWays.ts, with stage.wasm's module 17 ops 1711 to 1714) against main's own
// cableRouting.ts, frozen as cableRoutingMain.ref.ts from main 8a81afc33, to the bit: over seeded made-up drawings of racks
// side by side and apart, equipment by name (one item, several, none, racked, on drop points, on its own), drop points named
// and doubled, cable paths that join and cross, circuits with both ends, one end or none, external and panel ends, kept routes
// of every rank, spare cables between drop points, and prime's lengths with the ways read back after it. Each way, each route
// list and each between is compared, with stage.wasm on and off. Run from web/:
//   npx tsx src/features/theatre/connectcad/cableRouting.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "@rodeo.build/stage/wasm";
import { cableBetween, cablePrime, cableRoutes, cableWay, type CableCircuit, type CableEndDevice, type CablePrimed, type CableSpot, type CableWorld } from "@rodeo.build/stage/cableWays";
import { networkTs, type Network, type NetPath } from "@rodeo.build/stage/cableRouteShapes";
import type { LengthOptions, RackFoot } from "@rodeo.build/stage/cableLengthShapes";
import { mainRouter, type CableDevice, type RefCircuit, type RefShim, type RefSpot } from "./cableRoutingMain.ref.ts";

let failures = 0;
const seen = { drawings: 0, circuits: 0, ways: 0, routes: 0, betweens: 0, primed: 0, mm: 0, racked: 0, routed: 0, problems: 0 };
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

/** Equal to the bit, key by key in order (Object.is for numbers; Maps by their entries). */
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

const OPTIONS: LengthOptions[] = [
  { swanNeck: 0, tail: 0, floor: 0 },
  { swanNeck: 300, tail: 150, floor: 400 },
  { swanNeck: 120.5, tail: 33, floor: 0 },
];
const NAMES = ["DEV1", "DEV2", "DEV3", "DEV4", "DEV5", "DEV6"];
const DROPS = ["A", "B", "C", "D", "E"];

interface Drawing {
  readonly net: Network;
  readonly feet: RackFoot[];
  readonly spots: Map<string, RefSpot[]>;
  readonly layers: Map<string, string>;
  readonly rackNames: Map<string, string>;
  readonly drops: { id: string; layerId: string; name: string; at: Pt; slack: number }[];
  readonly circuits: { id: string; source: CableDevice | null; destination: CableDevice | null; rank: number; spare: [string, string] | null }[];
}

/** A made-up drawing from its seed: the same data as the shim (main's reads) and as the stage package's plain input. */
function drawing(seed: number): Drawing {
  const rnd = prng(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
  const int = (n: number): number => Math.floor(rnd() * n);
  const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
  const feet: RackFoot[] = [];
  const layers = new Map<string, string>();
  const rackNames = new Map<string, string>();
  const nRacks = int(4);
  for (let i = 0; i < nRacks; i++) {
    const gap = rnd() < 0.5 ? 0 : pick([50, 100, 150, 400]);
    const x0 = i * (500 + gap) + between(-20, 20);
    const w = 480 + between(0, 40);
    const h = pick([900, 1000, 1400]);
    const y0 = rnd() < 0.2 ? between(-200, 200) : 0;
    feet.push({
      id: `R${i}`,
      ring: [
        { x: x0, y: y0 },
        { x: x0 + w, y: y0 },
        { x: x0 + w, y: y0 + h },
        { x: x0, y: y0 + h },
      ],
      middle: { x: x0 + w / 2, y: y0 + h / 2 },
    });
    layers.set(`R${i}`, `LR${int(2)}`);
    rackNames.set(`R${i}`, rnd() < 0.2 ? "" : `RACK-R${i}`);
  }
  const paths: NetPath[] = [];
  const corners: { x: number; y: number; z: number }[] = [];
  for (let p = 0; p < int(5); p++) {
    const pts: { x: number; y: number; z: number }[] = [];
    for (let k = 0; k < 2 + int(4); k++) {
      if (corners.length && rnd() < 0.3) {
        const c = pick(corners);
        pts.push(rnd() < 0.5 ? { ...c } : { x: c.x + between(-4, 4), y: c.y + between(-4, 4), z: c.z });
      } else pts.push({ x: between(-300, 2600), y: between(-300, 1400), z: pick([0, 1500, 2600, between(0, 3000)]) });
    }
    corners.push(...pts);
    paths.push({ id: `P${p}`, points: pts });
  }
  const net = networkTs(paths);
  const drops = [] as Drawing["drops"];
  for (let d = 0; d < int(5); d++) {
    const base = corners.length ? pick(corners) : { x: 0, y: 0, z: 0 };
    drops.push({ id: `D${d}`, layerId: `L${int(2)}`, name: rnd() < 0.1 ? pick(DROPS) : DROPS[d % DROPS.length]!, at: { x: base.x + between(-30, 30), y: base.y + between(-30, 30) }, slack: rnd() < 0.3 ? 0 : between(0, 3000) });
  }
  const spots = new Map<string, RefSpot[]>();
  let n = 0;
  for (const name of NAMES) {
    if (rnd() < 0.15) continue;
    for (let copies = rnd() < 0.1 ? 2 : 1; copies > 0; copies--) {
      const rack = nRacks && rnd() < 0.6 ? pick(feet).id : rnd() < 0.05 ? "RX" : "";
      const id = `I${n++}`;
      const at = { x: between(-200, 2400), y: between(-200, 1300) };
      const size = between(50, 500);
      const ring: Pt[] = [
        { x: at.x - size / 2, y: at.y },
        { x: at.x + size / 2, y: at.y },
        { x: at.x + size / 2, y: at.y + size / 3 },
        { x: at.x - size / 2, y: at.y + size / 3 },
      ];
      layers.set(id, `L${int(2)}`);
      if (rack === "RX") rackNames.set("RX", "RX-NAME");
      spots.set(name, [...(spots.get(name) ?? []), { id, rack, height: rnd() < 0.2 ? 0 : between(0, 2200), ring, drop: rack || rnd() < 0.6 ? "" : pick(DROPS) }]);
    }
  }
  const endOf = (): CableDevice | null => {
    const r = rnd();
    if (r < 0.1) return null;
    return { name: r < 0.15 ? "" : r < 0.2 ? "NOPE" : pick(NAMES), panel: rnd() < 0.3, external: rnd() < 0.08 };
  };
  const circuits: Drawing["circuits"] = [];
  for (let c = 0; c < 1 + int(7); c++) {
    circuits.push({ id: `C${c}`, source: endOf(), destination: endOf(), rank: int(6), spare: rnd() < 0.15 ? [pick([...DROPS, "Z"]), pick([...DROPS, "Z"])] : null });
  }
  return { net, feet, spots, layers, rackNames, drops, circuits };
}

/** main's reads of the drawing, as the shim the frozen router takes. */
function shimOf(d: Drawing): RefShim {
  const byId = new Map<string, RefCircuit & { source: CableDevice | null; destination: CableDevice | null; rank: number; spare: [string, string] | null }>(
    d.circuits.map((c) => [c.id, c]),
  );
  return {
    spots: d.spots,
    feet: d.feet,
    rackName: (id) => d.rackNames.get(id) || "(no Rack ID)",
    layerOf: (id) => d.layers.get(id) ?? "",
    net: d.net,
    drops: d.drops,
    ends: (c) => ({ source: byId.get(c.id)!.source, destination: byId.get(c.id)!.destination }),
    route: (c) => ({ rank: byId.get(c.id)!.rank, spare: byId.get(c.id)!.spare }),
  };
}

/** The stage package's plain input for the same drawing. */
function stageWorld(d: Drawing, primed: CablePrimed | null): CableWorld {
  return { net: d.net, feet: d.feet, drops: d.drops.map((x) => ({ name: x.name, at: x.at, slack: x.slack, layer: x.layerId })), primed };
}
function stageEnd(d: Drawing, dev: CableDevice | null): CableEndDevice | null {
  if (!dev) return null;
  const found: CableSpot[] = (d.spots.get(dev.name) ?? []).map((s) => ({
    rack: s.rack,
    rackName: s.rack ? d.rackNames.get(s.rack) || "(no Rack ID)" : "",
    rackLayer: s.rack ? d.layers.get(s.rack) ?? "" : "",
    height: s.height,
    ring: s.ring,
    drop: s.drop,
    layer: d.layers.get(s.id) ?? "",
  }));
  return { name: dev.name, panel: dev.panel, external: dev.external, found };
}
function stageCircuit(d: Drawing, c: Drawing["circuits"][number]): CableCircuit {
  return { id: c.id, rank: c.rank, spare: c.spare, source: stageEnd(d, c.source), destination: stageEnd(d, c.destination) };
}

const PAIRS: [string, string][] = [];
for (const a of [...DROPS, "Z"]) for (const b of [...DROPS, "Z"]) if (a !== b) PAIRS.push([a, b]);

const DRAWINGS = 700;
for (let seed = 1; seed <= DRAWINGS; seed++) {
  const d = drawing(seed);
  const shim = shimOf(d);
  seen.drawings++;
  const refCircuits = d.circuits.map((c) => ({ id: c.id }));
  const stageCircuits = d.circuits.map((c) => stageCircuit(d, c));
  seen.circuits += d.circuits.length;
  for (const oi of [0, 1, 2]) {
    const o = OPTIONS[oi]!;
    // main, router without prime
    const router = mainRouter(shim);
    for (let i = 0; i < d.circuits.length; i++) {
      const tag = `drawing ${seed} options ${oi} circuit ${d.circuits[i]!.id}`;
      const want = router.way(refCircuits[i]!, o);
      const got = cableWay(stageWorld(d, null), stageCircuits[i]!, o);
      check(same(got, want), `${tag}: way`);
      seen.ways++;
      if (want.mm !== null) seen.mm++;
      if (want.racked) seen.racked++;
      if (want.route) seen.routed++;
      seen.problems += want.problems.length;
      const wantRoutes = router.routes(refCircuits[i]!, o);
      check(same(cableRoutes(stageWorld(d, null), stageCircuits[i]!, o), wantRoutes), `${tag}: routes`);
      seen.routes++;
    }
    for (const [a, b] of PAIRS) {
      for (const k of [undefined, 1, 3]) {
        check(same(cableBetween(stageWorld(d, null), a, b, k), router.between(a, b, k)), `drawing ${seed} between ${a} ${b} ${k}: betweens`);
        seen.betweens++;
      }
    }
    // main, primed first, then the ways read back; the stage package does the same through cablePrime
    const primedRouter = mainRouter(shim);
    primedRouter.prime(refCircuits, o);
    const primed = cablePrime(stageWorld(d, null), stageCircuits, o);
    seen.primed++;
    for (let i = 0; i < d.circuits.length; i++) {
      const tag = `drawing ${seed} options ${oi} primed circuit ${d.circuits[i]!.id}`;
      check(same(cableWay(stageWorld(d, primed), stageCircuits[i]!, o), primedRouter.way(refCircuits[i]!, o)), `${tag}: primed way`);
    }
  }
}

console.log(`checked ${seen.drawings} drawings, ${seen.circuits} circuits: ${seen.ways} ways, ${seen.routes} route lists, ${seen.betweens} betweens, ${seen.primed} primes; ${seen.mm} with a length, ${seen.racked} racked, ${seen.routed} routed, ${seen.problems} problems`);
console.log(failures === 0 ? "cableRouting: all checks pass" : `cableRouting: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
