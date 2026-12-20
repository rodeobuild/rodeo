// FROZEN REFERENCE, check-only: never imported by the app. It is the Corners and Path text and the automatic hopover that
// main (8a81afc33) kept in schematic.ts: pointsOf, nodesOf, hopsOf, pointsText and cornersText copied as main had them, and
// autoHop's decision of which circuits' Corners texts change, with the circuit set as plain data (main wrote each change
// with setRecordField, in the order of this list). circuitText.check.ts compares the stage package (circuitText.ts) with
// it. The app's schematic.ts now calls the package; this copy stays as main had it.

import { crossings } from "@rodeo.build/stage/ccadShapes";
import type { Pt } from "@rodeo.build/vwx";

export const pointsOf = (text: string): Pt[] => {
  try {
    const raw: unknown = JSON.parse(text || "[]");
    return Array.isArray(raw) ? raw.flatMap((p): Pt[] => (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [{ x: Number(p[0]), y: Number(p[1]) }] : [])) : [];
  } catch {
    return [];
  }
};
const rounded = (p: Pt): [number, number] => [Math.round(p.x * 1e4) / 1e4, Math.round(p.y * 1e4) / 1e4];
export const pointsText = (points: readonly Pt[]): string => JSON.stringify(points.map(rounded));
/** A circuit it hops: that circuit, the hop's radius, and whether it bows down. */
export interface HopOf {
  readonly id: string;
  readonly radius: number;
  readonly down: boolean;
}
/** A circuit's Corners: its corners, then its breakout nodes, each ["node", x, y], and the circuits it hops, each ["hop", id, radius, 0 or 1] (pointsOf passes them by). */
export const cornersText = (corners: readonly Pt[], nodes: readonly Pt[] = [], hops: readonly HopOf[] = []): string =>
  JSON.stringify([...corners.map(rounded), ...nodes.map((p) => ["node", ...rounded(p)]), ...hops.map((h) => ["hop", h.id, Math.round(h.radius * 1e4) / 1e4, h.down ? 1 : 0])]);
export const hopsOf = (text: string): HopOf[] => {
  try {
    const raw: unknown = JSON.parse(text || "[]");
    return Array.isArray(raw) ? raw.flatMap((p): HopOf[] => (Array.isArray(p) && p[0] === "hop" && typeof p[1] === "string" && Number(p[2]) > 0 ? [{ id: p[1], radius: Number(p[2]), down: p[3] === 1 }] : [])) : [];
  } catch {
    return [];
  }
};
export const nodesOf = (text: string): Pt[] => {
  try {
    const raw: unknown = JSON.parse(text || "[]");
    return Array.isArray(raw) ? raw.flatMap((p): Pt[] => (Array.isArray(p) && p[0] === "node" && Number.isFinite(p[1]) && Number.isFinite(p[2]) ? [{ x: Number(p[1]), y: Number(p[2]) }] : [])) : [];
  } catch {
    return [];
  }
};

/** A circuit on the layer, as autoHop reads it: its id, its Corners text and its run in world coordinates. */
export interface MainCircuit {
  readonly id: string;
  readonly corners: string;
  readonly run: readonly Pt[];
}

/**
 * main's autoHop (schematic.ts), as plain data: the circuit at `at` in the layer's list hops the circuits before it that its
 * run crosses, and the ones after it that cross it hop it, and hops the other way round are taken off. Returns the Corners
 * texts it writes, in the order main writes them (main then draws each of those circuits again).
 */
export function mainAutoHopWrites(all: readonly MainCircuit[], at: number, radius: number): { id: string; corners: string }[] {
  const me = all[at]!;
  const run = me.run;
  const writes: { id: string; corners: string }[] = [];
  const setHops = (c: MainCircuit, hops: readonly HopOf[]): void => {
    const was = c.corners;
    const now = cornersText(pointsOf(was), nodesOf(was), hops);
    if (now === was) return;
    writes.push({ id: c.id, corners: now });
  };
  const own = hopsOf(me.corners);
  const mine: HopOf[] = [];
  all.forEach((o, i) => {
    if (i === at) return;
    const cross = crossings(run, o.run).length > 0;
    const theirs = hopsOf(o.corners);
    const hopsMe = theirs.some((h) => h.id === me.id);
    if (i < at) {
      if (cross) mine.push(own.find((h) => h.id === o.id) ?? { id: o.id, radius, down: false });
      if (hopsMe) setHops(o, theirs.filter((h) => h.id !== me.id));
    } else if (cross && !hopsMe) setHops(o, [...theirs, { id: me.id, radius, down: false }]);
    else if (!cross && hopsMe) setHops(o, theirs.filter((h) => h.id !== me.id));
  });
  setHops(me, [...mine, ...own.filter((h) => !all.some((o) => o.id === h.id))]);
  return writes;
}
