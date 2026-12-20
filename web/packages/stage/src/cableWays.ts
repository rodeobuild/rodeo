// The way each ConnectCAD circuit's cable takes, as plain data: from the equipment named at its ends, within one rack or
// racks side by side (the Cable Length Options' allowances), otherwise along the shortest way through the cable network
// (or the route kept for it: the second shortest, the third…), joined at a rack, at equipment standing on its own, or at the
// drop point it names; a spare cable between the two drop points it names; and what stands in the way when there's none.
// The editor reads the drawing (its equipment by name, its racks, drop points, cable network, and each circuit's ends and
// kept route) and passes it in; every answer is plain data too. stage.wasm, module 17, ops 1711 to 1714 (cableWays in
// rust/src/cable_ways.rs); the ...Ts bodies run without it.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { alongRacks, cableLength, cableLengths, endAllowance, type LengthOptions, type RackFoot } from "./cableLengthShapes.ts";
import { ATTACH, joinAtDrop, joinAtOutline, nodesNear, routeLetter, shortestRoute, shortestRoutes, type Network } from "./cableRouteShapes.ts";

export type CableSeverity = "Error" | "Warning" | "Notify";

export interface CableProblem {
  readonly severity: CableSeverity;
  readonly problem: string;
}

/** A circuit's way: its length with the allowances (null when it can't be found), whether it stays within racks, its way through the cable network (by edge) with where it joins at each end, and what stands in the way. */
export interface CableWay {
  readonly mm: number | null;
  readonly racked: boolean;
  readonly route: { readonly edges: readonly number[]; readonly joins: readonly [string, string]; readonly places: readonly [Pt, Pt]; readonly layers: readonly [string, string] } | null;
  readonly problems: readonly CableProblem[];
  /** an end is an external, outside the system */
  readonly external: boolean;
}

/** A way a cable could take through the network: its length with the allowances, its pieces (by edge) and where it joins at each end. */
export interface CableRouteChoice {
  readonly mm: number;
  readonly edges: readonly number[];
  readonly joins: readonly [string, string];
}

/** An equipment item (or frame) of a name: its rack (by object, "" for none) and its rack's name and layer, its middle's height, its outline in plan, the drop point it's cabled from ("" for none) and its own layer. */
export interface CableSpot {
  readonly rack: string;
  readonly rackName: string;
  readonly rackLayer: string;
  readonly height: number;
  readonly ring: readonly Pt[];
  readonly drop: string;
  readonly layer: string;
}

/** A circuit's end: the device's name, whether it's a patch panel, whether it's external, and the equipment items of its name (none, one, or several). */
export interface CableEndDevice {
  readonly name: string;
  readonly panel: boolean;
  readonly external: boolean;
  readonly found: readonly CableSpot[];
}

/** A circuit for the router: its id, its kept route's rank (0 the shortest), its spare drop points when it's a spare, and its two ends (null where disconnected). */
export interface CableCircuit {
  readonly id: string;
  readonly rank: number;
  readonly spare: readonly [string, string] | null;
  readonly source: CableEndDevice | null;
  readonly destination: CableEndDevice | null;
}

/** A drop point: its name, its place in plan, its slack (mm) and its layer. */
export interface CableDrop {
  readonly name: string;
  readonly at: Pt;
  readonly slack: number;
  readonly layer: string;
}

/** prime's answer: the options it was given and each collected circuit's length in racks (null where the racks aren't side by side). */
export interface CablePrimed {
  readonly o: LengthOptions;
  readonly lengths: ReadonlyMap<string, number | null>;
}

/** The drawing the router reads: the cable network, the racks' outlines, the drop points, and prime's answer when there is one. */
export interface CableWorld {
  readonly net: Network;
  readonly feet: readonly RackFoot[];
  readonly drops: readonly CableDrop[];
  readonly primed: CablePrimed | null;
}

/** The lengths prime collects, the ends it collects them from. */
interface Collect {
  readonly runs: { a: End; b: End }[];
  readonly ids: string[];
}

type End = { rack: string; height: number; panel: boolean; name: string; spot: CableSpot };
type Join = { at: Map<number, number>; slack: number; by: string; place: Pt; layer: string };
/** where a cable's ends join the network, with the length it takes besides; or the way it takes without the network; or (prime only) that its ends were collected */
type Ends = { from: Join; to: Join; extra: number; names: readonly [string, string]; external: boolean } | { way: CableWay } | "collected";

const sameOptions = (x: LengthOptions, y: LengthOptions): boolean => x.swanNeck === y.swanNeck && x.tail === y.tail && x.floor === y.floor;

/** Where a circuit's ends are worked out: the Ends, or "collected" while prime collects. */
function endsOf(w: CableWorld, c: CableCircuit, o: LengthOptions, problems: CableProblem[], spare: readonly [string, string] | null, collect: Collect | null): Ends {
  if (spare) return dropEnds(w, spare, problems);
  const fail = (severity: CableSeverity, problem: string): null => {
    problems.push({ severity, problem });
    return null;
  };
  const where = (d: CableEndDevice | null, side: string): End | null => {
    if (!d) return fail("Error", `Circuit is disconnected at its ${side}`);
    if (!d.name) return fail("Error", `The ${side}'s device has no name`);
    const found = d.found;
    if (!found.length) return fail("Error", `No equipment item is named ${d.name}`);
    if (found.length > 1) return fail("Warning", `${found.length} equipment items are named ${d.name}`);
    return { rack: found[0]!.rack, height: found[0]!.height, panel: d.panel, name: d.name, spot: found[0]! };
  };
  /** where an end joins the cable network (and what joins it there, by name), with the slack it takes there; null (marked) when it doesn't */
  const joins = (e: End): Join | null => {
    const { spot } = e;
    const middle = { x: spot.ring.reduce((n, p) => n + p.x, 0) / (spot.ring.length || 1), y: spot.ring.reduce((n, p) => n + p.y, 0) / (spot.ring.length || 1) };
    if (spot.rack) {
      const foot = w.feet.find((f) => f.id === spot.rack);
      const at = joinAtOutline(w.net, foot?.ring ?? [], spot.height);
      return at.size ? { at, slack: 0, by: spot.rackName, place: foot?.middle ?? middle, layer: spot.rackLayer } : fail("Warning", `Rack ${spot.rackName} isn't on a cable path, and no rack beside it holds the other end`);
    }
    if (spot.drop) {
      const named = w.drops.filter((d) => d.name === spot.drop);
      if (!named.length) return fail("Error", `No drop point is named ${spot.drop}`);
      if (named.length > 1) return fail("Warning", `${named.length} drop points are named ${spot.drop}`);
      const at = joinAtDrop(w.net, named[0]!.at, middle, spot.height);
      return at.size ? { at, slack: named[0]!.slack, by: spot.drop, place: named[0]!.at, layer: named[0]!.layer } : fail("Warning", `Drop point ${spot.drop} isn't on a cable path`);
    }
    // equipment on its own is a drop point itself, joined where a path meets it
    const at = joinAtOutline(w.net, spot.ring, spot.height);
    return at.size ? { at, slack: 0, by: e.name, place: middle, layer: spot.layer } : fail("Warning", `${e.name} isn't in a rack, on a cable path or given a drop point`);
  };
  const external = !!c.source?.external || !!c.destination?.external;
  const none = (racked = false, mm: number | null = null): Ends => ({ way: { mm, racked, route: null, problems, external } });
  const a = where(c.source, "source");
  const b = where(c.destination, "destination");
  if (!a || !b) return none();
  // in one rack or racks side by side, as the allowances say; otherwise along the cable paths
  const inRacks = a.rack && b.rack ? lengthInRacks(w, c, a, b, o, collect) : null;
  if (inRacks === "collected") return "collected";
  if (inRacks !== null) return none(true, inRacks);
  if (!w.net.edges.length) {
    // with no cable paths, only racks side by side find the way
    if (a.rack && b.rack) fail("Warning", `Racks ${a.spot.rackName} and ${b.spot.rackName} aren't side by side`);
    else for (const e of [a, b]) if (!e.rack) fail("Warning", `${e.name} isn't in a rack, and the drawing has no cable paths`);
    return none();
  }
  const [ja, jb] = [joins(a), joins(b)];
  return ja && jb ? { from: ja, to: jb, extra: ja.slack + jb.slack + endAllowance(a.panel, o) + endAllowance(b.panel, o), names: [a.name, b.name], external } : none();
}

/** A circuit's length in racks: while collecting, its ends are kept instead; else from prime's answer for these options, else worked out here. */
function lengthInRacks(w: CableWorld, c: CableCircuit, a: End, b: End, o: LengthOptions, collect: Collect | null): number | null | "collected" {
  if (collect) {
    collect.runs.push({ a, b });
    collect.ids.push(c.id);
    return "collected";
  }
  if (w.primed && sameOptions(w.primed.o, o) && w.primed.lengths.has(c.id)) return w.primed.lengths.get(c.id)!;
  return cableLength(a, b, a.rack === b.rack ? 0 : alongRacks(w.feet, a.rack, b.rack), o);
}

/** The ends for a spare cable: the drop points it names. */
function dropEnds(w: CableWorld, names: readonly [string, string], problems: CableProblem[]): Ends {
  const fail = (severity: CableSeverity, problem: string): null => {
    problems.push({ severity, problem });
    return null;
  };
  const none: Ends = { way: { mm: null, racked: false, route: null, problems, external: false } };
  if (!w.net.edges.length) {
    fail("Warning", "The drawing has no cable paths");
    return none;
  }
  const at = (name: string): Join | null => {
    const named = w.drops.filter((d) => d.name === name);
    if (!named.length) return fail("Error", `No drop point is named ${name}`);
    if (named.length > 1) return fail("Warning", `${named.length} drop points are named ${name}`);
    const corners = new Map(nodesNear(w.net, named[0]!.at, ATTACH).map((k) => [k, 0]));
    return corners.size ? { at: corners, slack: named[0]!.slack, by: name, place: named[0]!.at, layer: named[0]!.layer } : fail("Warning", `Drop point ${name} isn't on a cable path`);
  };
  const [from, to] = [at(names[0]), at(names[1])];
  return from && to ? { from, to, extra: from.slack + to.slack, names, external: false } : none;
}

/** The way a circuit's cable takes (stage.wasm, module 17, op 1711; cableWayTs runs without it). */
export function cableWay(w: CableWorld, c: CableCircuit, o: LengthOptions): CableWay {
  const out = wasm.call(1711, encodeWay(w, c, o));
  if (out === NO_WASM) return cableWayTs(w, c, o);
  return out as CableWay;
}

/** cableWay's TypeScript body (the one that runs without stage.wasm). */
export function cableWayTs(w: CableWorld, c: CableCircuit, o: LengthOptions): CableWay {
  const problems: CableProblem[] = [];
  const e = endsOf(w, c, o, problems, c.spare, null);
  if (e === "collected") throw new Error("cableWay: ends collected outside prime");
  if ("way" in e) return e.way;
  const { from, to, extra, names, external } = e;
  const rank = c.rank;
  let route = rank ? (shortestRoutes(w.net, from.at, to.at, rank + 1)[rank] ?? null) : shortestRoute(w.net, from.at, to.at);
  if (rank && !route) {
    route = shortestRoute(w.net, from.at, to.at);
    if (route) problems.push({ severity: "Notify", problem: `Its route ${routeLetter(rank)} isn't there any more, so it takes the shortest` });
  }
  if (!route) {
    problems.push({ severity: "Warning", problem: `No cable route joins ${names[0]} and ${names[1]}` });
    return { mm: null, racked: false, route: null, problems, external };
  }
  return { mm: route.length + extra, racked: false, route: { edges: route.edges, joins: [from.by, to.by], places: [from.place, to.place], layers: [from.layer, to.layer] }, problems, external };
}

/** The ways a circuit's cable could take through the network, shortest first (none when it needs none or has none) (module 17, op 1712). */
export function cableRoutes(w: CableWorld, c: CableCircuit, o: LengthOptions): CableRouteChoice[] {
  const out = wasm.call(1712, encodeRoutes(w, c, o, null, null));
  if (out === NO_WASM) return cableRoutesTs(w, c, o);
  return out as CableRouteChoice[];
}

/** cableRoutes' TypeScript body. */
export function cableRoutesTs(w: CableWorld, c: CableCircuit, o: LengthOptions): CableRouteChoice[] {
  return choicesOf(w, endsOf(w, c, o, [], c.spare, null), undefined);
}

/** The ways between two drop points, by name, shortest first: `k` at most (module 17, op 1713). */
export function cableBetween(w: CableWorld, a: string, b: string, k?: number): CableRouteChoice[] {
  const out = wasm.call(1713, encodeRoutes(w, null, null, [a, b], k ?? null));
  if (out === NO_WASM) return cableBetweenTs(w, a, b, k);
  return out as CableRouteChoice[];
}

/** cableBetween's TypeScript body. */
export function cableBetweenTs(w: CableWorld, a: string, b: string, k?: number): CableRouteChoice[] {
  return choicesOf(w, dropEnds(w, [a, b], []), k);
}

function choicesOf(w: CableWorld, e: Ends, k: number | undefined): CableRouteChoice[] {
  if (e === "collected" || "way" in e) return [];
  return shortestRoutes(w.net, e.from.at, e.to.at, k).map((r) => ({ mm: r.length + e.extra, edges: r.edges, joins: [e.from.by, e.to.by] as const }));
}

/** Every circuit's length in racks, found in one pass before the ways are worked out (module 17, op 1714): the ways then read them back. */
export function cablePrime(w: CableWorld, circuits: readonly CableCircuit[], o: LengthOptions): CablePrimed {
  const out = wasm.call(1714, encodePrime(w, circuits, o));
  if (out === NO_WASM) return cablePrimeTs(w, circuits, o);
  const f = out as { ids: string[]; lengths: (number | null)[] };
  return { o: { ...o }, lengths: new Map(f.ids.map((id, i) => [id, f.lengths[i]!])) };
}

/** cablePrime's TypeScript body. */
export function cablePrimeTs(w: CableWorld, circuits: readonly CableCircuit[], o: LengthOptions): CablePrimed {
  const collect: Collect = { runs: [], ids: [] };
  for (const c of circuits) endsOf(w, c, o, [], c.spare, collect);
  const lengths = cableLengths(w.feet, collect.runs, o);
  return { o: { ...o }, lengths: new Map(collect.ids.map((id, i) => [id, lengths[i]!])) };
}

// The wire: plain data the module reads (strings and numbers as they are; points as flat numbers). The module answers the
// same plain objects, so these encoders are the only place that knows the layout.
const flatPts = (ps: readonly Pt[]): number[] => ps.flatMap((p) => [p.x, p.y]);
const worldWire = (w: CableWorld) => ({
  net: { nodes: w.net.nodes.flatMap((p) => [p.x, p.y, p.z]), edges: w.net.edges.flatMap((e) => [e.a, e.b, e.length]) },
  feet: w.feet.map((f) => ({ id: f.id, ring: flatPts(f.ring), middle: [f.middle.x, f.middle.y] })),
  drops: w.drops.map((d) => ({ name: d.name, at: [d.at.x, d.at.y], slack: d.slack, layer: d.layer })),
  primed: w.primed ? { o: [w.primed.o.swanNeck, w.primed.o.tail, w.primed.o.floor], ids: [...w.primed.lengths.keys()], lengths: [...w.primed.lengths.values()] } : null,
});
const spotWire = (s: CableSpot) => ({ rack: s.rack, rackName: s.rackName, rackLayer: s.rackLayer, height: s.height, ring: flatPts(s.ring), drop: s.drop, layer: s.layer });
const endWire = (d: CableEndDevice | null) => (d ? { name: d.name, panel: d.panel, external: d.external, found: d.found.map(spotWire) } : null);
const circuitWire = (c: CableCircuit) => ({ id: c.id, rank: c.rank, spare: c.spare ? [c.spare[0], c.spare[1]] : null, source: endWire(c.source), destination: endWire(c.destination) });
const optsWire = (o: LengthOptions) => [o.swanNeck, o.tail, o.floor];

export function encodeWay(w: CableWorld, c: CableCircuit, o: LengthOptions) {
  return { world: worldWire(w), c: circuitWire(c), o: optsWire(o) };
}
export function encodeRoutes(w: CableWorld, c: CableCircuit | null, o: LengthOptions | null, names: readonly [string, string] | null, k: number | null) {
  return { world: worldWire(w), c: c ? circuitWire(c) : null, o: o ? optsWire(o) : null, names, k };
}
export function encodePrime(w: CableWorld, circuits: readonly CableCircuit[], o: LengthOptions) {
  return { world: worldWire(w), circuits: circuits.map(circuitWire), o: optsWire(o) };
}
