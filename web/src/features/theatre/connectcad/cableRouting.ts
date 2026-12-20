// The way each circuit's cable takes, for Calculate Cable Lengths (cableLengths.ts), Analyze Cable Routes and the Edit
// Cabling tool (cableAnalysis.ts). The routing itself is the stage package's cableWays.ts (stage.wasm, module 17, ops 1711
// to 1714); this file reads the drawing into its plain data: the equipment items named as the devices at each end, the
// racks, the drop points, the cable network, and each circuit's kept route and ends.

import type { EditSession } from "@rodeo.build/vwx";
import type { LengthOptions } from "@rodeo.build/stage/cableLengthShapes";
import { cableBetween, cablePrime, cableRoutes, cableWay, type CableCircuit, type CableEndDevice, type CablePrimed, type CableSpot, type CableWay, type CableRouteChoice, type CableProblem, type CableWorld } from "@rodeo.build/stage/cableWays";
import type { Network } from "@rodeo.build/stage/cableRouteShapes";
import { startStageWasm } from "../../../app/stageWasm.ts";
import { cableNetwork, dropPointsIn } from "./cableRoute.ts";
import { equipmentSpots, type EquipmentSpot } from "./equipmentItem.ts";
import { rackFeet, rackPlace } from "./equipmentRack.ts";
import { cableEndsOf, routeChoiceOf, type CableDevice, type circuitsIn } from "./schematic.ts";

type Circuit = ReturnType<typeof circuitsIn>[number];

export type Problem = CableProblem;
export type CircuitWay = CableWay;
export type RouteChoice = CableRouteChoice;

/** Finds circuits' ways in the drawing as it is: the network, the racks and the equipment read once, for all of them. */
export function circuitRouter(s: EditSession): {
  net(): Network;
  way(c: Circuit, o: LengthOptions): CircuitWay;
  /** the ways a circuit's cable could take through the network, shortest first (none when it needs none or has none) */
  routes(c: Circuit, o: LengthOptions): RouteChoice[];
  /** the ways between two drop points, by name, shortest first: `k` at most */
  between(a: string, b: string, k?: number): RouteChoice[];
  /** finds every circuit's length in racks in one call, so the ways read them back (the same numbers as without it) */
  prime(circuits: readonly Circuit[], o: LengthOptions): void;
} {
  const spots = equipmentSpots(s.doc);
  const feet = rackFeet(s.doc);
  const rackNames = new Map<string, string>();
  const rackName = (id: string): string => {
    let name = rackNames.get(id);
    if (name === undefined) rackNames.set(id, (name = rackPlace(s.doc, id)?.rackId || "(no Rack ID)"));
    return name;
  };
  const layerOf = (id: string): string => s.doc.object(id)?.layerId ?? "";
  // the lengths in racks that prime found, for the options it was given
  let primed: CablePrimed | null = null;
  // the cable network and its drop points, found when a circuit first needs them
  let network: Network | null = null;
  const net = (): Network => (network ??= cableNetwork(s.doc));
  let dropList: CableWorld["drops"] | null = null;
  const drops = (): CableWorld["drops"] => (dropList ??= dropPointsIn(s.doc).map((d) => ({ name: d.name, at: d.at, slack: d.slack, layer: d.layerId })));
  const world = (p: CablePrimed | null): CableWorld => ({ net: net(), feet, drops: drops(), primed: p });

  const spotOf = (sp: EquipmentSpot): CableSpot => ({ rack: sp.rack, rackName: sp.rack ? rackName(sp.rack) : "", rackLayer: sp.rack ? layerOf(sp.rack) : "", height: sp.height, ring: sp.ring, drop: sp.drop, layer: layerOf(sp.id) });
  const endOf = (d: CableDevice | null): CableEndDevice | null => (d ? { name: d.name, panel: d.panel, external: d.external, found: (spots.get(d.name) ?? []).map(spotOf) } : null);
  /** a circuit as the routing reads it: its kept route and its ends, from the drawing */
  const circuitOf = (c: Circuit): CableCircuit => {
    const { rank, spare } = routeChoiceOf(s, c);
    const ends = cableEndsOf(s, c);
    return { id: c.id, rank, spare, source: endOf(ends.source), destination: endOf(ends.destination) };
  };

  return {
    net,
    way: (c, o) => cableWay(world(primed), circuitOf(c), o),
    routes: (c, o) => cableRoutes(world(primed), circuitOf(c), o),
    between: (a, b, k) => cableBetween(world(primed), a, b, k),
    prime(circuits, o) {
      startStageWasm();
      primed = cablePrime(world(null), circuits.map(circuitOf), o);
    },
  };
}
