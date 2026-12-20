// Check-only: main's cableRouting.ts (main 8a81afc33), frozen so cableRouting.check.ts can compare the stage package's
// cableWays.ts with it to the bit. The app never imports this file. The body is main's, word for word, except where it read
// the drawing (`s.doc`, equipmentSpots, rackFeet, rackPlace, cableNetwork, dropPointsIn, object layers, routeChoiceOf and
// cableEndsOf): those reads become the shim the check passes in, holding the same values the drawing gives.

import type { Pt } from "@rodeo.build/vwx";
import { alongRacks, cableLength, cableLengths, endAllowance, type CableEnd, type CableRun, type LengthOptions, type RackFoot } from "@rodeo.build/stage/cableLengthShapes";
import { ATTACH, joinAtDrop, joinAtOutline, nodesNear, routeLetter, shortestRoute, shortestRoutes, type Network } from "@rodeo.build/stage/cableRouteShapes";

export type Severity = "Error" | "Warning" | "Notify";
export interface CableDevice {
  readonly name: string;
  readonly panel: boolean;
  readonly external: boolean;
}
export interface RefSpot {
  readonly id: string;
  readonly rack: string;
  readonly height: number;
  readonly ring: readonly Pt[];
  readonly drop: string;
}
export interface RefDrop {
  readonly id: string;
  readonly layerId: string;
  readonly name: string;
  readonly at: Pt;
  readonly slack: number;
}
/** The drawing as main's router read it. */
export interface RefShim {
  readonly spots: ReadonlyMap<string, RefSpot[]>;
  readonly feet: readonly RackFoot[];
  readonly rackName: (id: string) => string;
  readonly layerOf: (id: string) => string;
  readonly net: Network;
  readonly drops: readonly RefDrop[];
  readonly ends: (c: RefCircuit) => { source: CableDevice | null; destination: CableDevice | null };
  readonly route: (c: RefCircuit) => { rank: number; spare: readonly [string, string] | null };
}
export interface RefCircuit {
  readonly id: string;
}

type Circuit = RefCircuit;

export interface Problem {
  readonly severity: Severity;
  readonly problem: string;
}

export interface CircuitWay {
  readonly mm: number | null;
  readonly racked: boolean;
  readonly route: { readonly edges: readonly number[]; readonly joins: readonly [string, string]; readonly places: readonly [Pt, Pt]; readonly layers: readonly [string, string] } | null;
  readonly problems: readonly Problem[];
  readonly external: boolean;
}

export interface RouteChoice {
  readonly mm: number;
  readonly edges: readonly number[];
  readonly joins: readonly [string, string];
}

type End = CableEnd & { name: string; spot: RefSpot };
type Join = { at: Map<number, number>; slack: number; by: string; place: Pt; layer: string };
type Ends = { from: Join; to: Join; extra: number; names: readonly [string, string]; external: boolean } | { way: CircuitWay };

const COLLECTED = Symbol("cable lengths collected");

/** Finds circuits' ways in the drawing as it is (main's circuitRouter, reading the shim). */
export function mainRouter(shim: RefShim): {
  net(): Network;
  way(c: Circuit, o: LengthOptions): CircuitWay;
  routes(c: Circuit, o: LengthOptions): RouteChoice[];
  between(a: string, b: string, k?: number): RouteChoice[];
  prime(circuits: readonly Circuit[], o: LengthOptions): void;
} {
  const spots = shim.spots;
  const feet = shim.feet;
  const rackName = (id: string): string => shim.rackName(id);
  let primed: { o: LengthOptions; lengths: Map<string, number | null> } | null = null;
  let collecting: { runs: CableRun[]; ids: string[] } | null = null;
  const sameOptions = (x: LengthOptions, y: LengthOptions): boolean => x.swanNeck === y.swanNeck && x.tail === y.tail && x.floor === y.floor;
  function lengthInRacks(c: Circuit, a: CableEnd, b: CableEnd, o: LengthOptions): number | null {
    if (collecting) {
      collecting.runs.push({ a, b });
      collecting.ids.push(c.id);
      throw COLLECTED;
    }
    if (primed && sameOptions(primed.o, o) && primed.lengths.has(c.id)) return primed.lengths.get(c.id)!;
    return cableLength(a, b, a.rack === b.rack ? 0 : alongRacks(feet, a.rack, b.rack), o);
  }
  function prime(circuits: readonly Circuit[], o: LengthOptions): void {
    collecting = { runs: [], ids: [] };
    for (const c of circuits) {
      try {
        endsOf(c, o, []);
      } catch (err) {
        if (err !== COLLECTED) {
          collecting = null;
          throw err;
        }
      }
    }
    const { runs, ids } = collecting!;
    collecting = null;
    const lengths = cableLengths(feet, runs, o);
    primed = { o: { ...o }, lengths: new Map(ids.map((id, i) => [id, lengths[i]!])) };
  }
  let network: Network | null = null;
  const net = (): Network => (network ??= shim.net);
  let dropList: readonly RefDrop[] | null = null;
  const drops = (): readonly RefDrop[] => (dropList ??= shim.drops);

  function dropEnds(names: readonly [string, string], problems: Problem[]): Ends {
    const fail = (severity: Severity, problem: string): null => {
      problems.push({ severity, problem });
      return null;
    };
    const none: Ends = { way: { mm: null, racked: false, route: null, problems, external: false } };
    if (!net().edges.length) {
      fail("Warning", "The drawing has no cable paths");
      return none;
    }
    const at = (name: string): Join | null => {
      const named = drops().filter((d) => d.name === name);
      if (!named.length) return fail("Error", `No drop point is named ${name}`);
      if (named.length > 1) return fail("Warning", `${named.length} drop points are named ${name}`);
      const corners = new Map(nodesNear(net(), named[0].at, ATTACH).map((k) => [k, 0]));
      return corners.size ? { at: corners, slack: named[0].slack, by: name, place: named[0].at, layer: named[0].layerId } : fail("Warning", `Drop point ${name} isn't on a cable path`);
    };
    const [from, to] = [at(names[0]), at(names[1])];
    return from && to ? { from, to, extra: from.slack + to.slack, names, external: false } : none;
  }

  function endsOf(c: Circuit, o: LengthOptions, problems: Problem[], spare = shim.route(c).spare): Ends {
    if (spare) return dropEnds(spare, problems);
    const ends = shim.ends(c);
    const fail = (severity: Severity, problem: string): null => {
      problems.push({ severity, problem });
      return null;
    };
    const where = (d: CableDevice | null, side: string): End | null => {
      if (!d) return fail("Error", `Circuit is disconnected at its ${side}`);
      if (!d.name) return fail("Error", `The ${side}'s device has no name`);
      const found = spots.get(d.name) ?? [];
      if (!found.length) return fail("Error", `No equipment item is named ${d.name}`);
      if (found.length > 1) return fail("Warning", `${found.length} equipment items are named ${d.name}`);
      return { rack: found[0].rack, height: found[0].height, panel: d.panel, name: d.name, spot: found[0] };
    };
    const joins = (e: End): Join | null => {
      const { spot } = e;
      const middle = { x: spot.ring.reduce((n, p) => n + p.x, 0) / (spot.ring.length || 1), y: spot.ring.reduce((n, p) => n + p.y, 0) / (spot.ring.length || 1) };
      if (spot.rack) {
        const foot = feet.find((f) => f.id === spot.rack);
        const at = joinAtOutline(net(), foot?.ring ?? [], spot.height);
        return at.size ? { at, slack: 0, by: rackName(spot.rack), place: foot?.middle ?? middle, layer: shim.layerOf(spot.rack) } : fail("Warning", `Rack ${rackName(spot.rack)} isn't on a cable path, and no rack beside it holds the other end`);
      }
      if (spot.drop) {
        const named = drops().filter((d) => d.name === spot.drop);
        if (!named.length) return fail("Error", `No drop point is named ${spot.drop}`);
        if (named.length > 1) return fail("Warning", `${named.length} drop points are named ${spot.drop}`);
        const at = joinAtDrop(net(), named[0].at, middle, spot.height);
        return at.size ? { at, slack: named[0].slack, by: spot.drop, place: named[0].at, layer: named[0].layerId } : fail("Warning", `Drop point ${spot.drop} isn't on a cable path`);
      }
      const at = joinAtOutline(net(), spot.ring, spot.height);
      return at.size ? { at, slack: 0, by: e.name, place: middle, layer: shim.layerOf(spot.id) } : fail("Warning", `${e.name} isn't in a rack, on a cable path or given a drop point`);
    };
    const external = !!ends.source?.external || !!ends.destination?.external;
    const none = (racked = false, mm: number | null = null): Ends => ({ way: { mm, racked, route: null, problems, external } });
    const a = where(ends.source, "source");
    const b = where(ends.destination, "destination");
    if (!a || !b) return none();
    const inRacks = a.rack && b.rack ? lengthInRacks(c, a, b, o) : null;
    if (inRacks !== null) return none(true, inRacks);
    if (!net().edges.length) {
      if (a.rack && b.rack) fail("Warning", `Racks ${rackName(a.rack)} and ${rackName(b.rack)} aren't side by side`);
      else for (const e of [a, b]) if (!e.rack) fail("Warning", `${e.name} isn't in a rack, and the drawing has no cable paths`);
      return none();
    }
    const [ja, jb] = [joins(a), joins(b)];
    return ja && jb ? { from: ja, to: jb, extra: ja.slack + jb.slack + endAllowance(a.panel, o) + endAllowance(b.panel, o), names: [a.name, b.name], external } : none();
  }

  function way(c: Circuit, o: LengthOptions): CircuitWay {
    const problems: Problem[] = [];
    const { rank, spare } = shim.route(c);
    const e = endsOf(c, o, problems, spare);
    if ("way" in e) return e.way;
    const { from, to, extra, names, external } = e;
    let route = rank ? (shortestRoutes(net(), from.at, to.at, rank + 1)[rank] ?? null) : shortestRoute(net(), from.at, to.at);
    if (rank && !route) {
      route = shortestRoute(net(), from.at, to.at);
      if (route) problems.push({ severity: "Notify", problem: `Its route ${routeLetter(rank)} isn't there any more, so it takes the shortest` });
    }
    if (!route) {
      problems.push({ severity: "Warning", problem: `No cable route joins ${names[0]} and ${names[1]}` });
      return { mm: null, racked: false, route: null, problems, external };
    }
    return { mm: route.length + extra, racked: false, route: { edges: route.edges, joins: [from.by, to.by], places: [from.place, to.place], layers: [from.layer, to.layer] }, problems, external };
  }

  const choices = (e: Ends, k?: number): RouteChoice[] => ("way" in e ? [] : shortestRoutes(net(), e.from.at, e.to.at, k).map((r) => ({ mm: r.length + e.extra, edges: r.edges, joins: [e.from.by, e.to.by] as const })));

  return { net, way, prime, routes: (c, o) => choices(endsOf(c, o, [])), between: (a, b, k) => choices(dropEnds([a, b], []), k) };
}
