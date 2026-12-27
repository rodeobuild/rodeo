// What the drawn rigging is to the Load Check: the trusses and pipes that hold things up (members), the hoists and
// rigging points that hold them, and the loads hung on them. rigging.ts reads these from the drawing's rigging objects;
// loads/rigCheck.ts works out what each hoist carries. Pure types: points are world plan coordinates in mm, weights in kg.

import type { Pt } from "@rodeo.build/vwx";

/** A truss or pipe. A straight one is solved as a beam; a bent one (a curved truss, a pipe with corners) is only weighed. */
export interface RigMember {
  /** the drawing object's id */
  readonly id: string;
  readonly kind: "truss" | "pipe";
  /** its Name, or "" when it has none */
  readonly name: string;
  /** the middle of it in plan, from one end to the other: two points when it is straight */
  readonly path: readonly Pt[];
  readonly straight: boolean;
  /** along the path */
  readonly lengthMm: number;
  /** across it in plan: a truss's Width, a pipe's Diameter */
  readonly widthMm: number;
  /** its underside above the ground, as an instrument's height is */
  readonly heightMm: number;
  /** its own weight */
  readonly kgPerM: number;
  /** the most one point load may weigh, from the maker's table; 0 when not given */
  readonly maxPointKg: number;
  /** the most it may carry spread evenly along its span, not counting itself; 0 when not given */
  readonly maxSpreadKgPerM: number;
}

/** A hoist, or a house rigging point with something hung straight from it: it holds up the member it is over. */
export interface RigHoist {
  readonly id: string;
  readonly hoistId: string;
  readonly at: Pt;
  /** what it may lift; 0 when not given */
  readonly capacityKg: number;
  /** its own weight with its chain, which the roof point carries besides what it lifts */
  readonly ownKg: number;
}

/** A Rigging Load: at a point (one-point path) or spread evenly along a path. */
export interface RigLoad {
  readonly id: string;
  readonly name: string;
  readonly loadId: string;
  readonly category: string;
  readonly path: readonly Pt[];
  /** all of it */
  readonly kg: number;
}

export interface Rigging {
  readonly members: readonly RigMember[];
  readonly hoists: readonly RigHoist[];
  readonly loads: readonly RigLoad[];
}
