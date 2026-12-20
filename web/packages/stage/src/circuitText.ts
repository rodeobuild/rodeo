// A ConnectCAD circuit's Corners and Path text, as plain data: the text the editor keeps on each circuit's record. The
// Corners text lists the circuit's corners, then its breakout nodes (each ["node", x, y]) and the circuits it hops (each
// ["hop", id, radius, 0 or 1]); the Path text lists the points of its last run. pointsText and cornersText write them
// (numbers rounded to a ten-thousandth, as JSON.stringify writes them); pointsOf, nodesOf, hopsOf and cornersOf read them
// back, passing by whatever is not a finite point or a hop of a positive radius. autoHopChanges works out which circuits
// on a layer change their hops when one circuit is drawn with automatic hopover (the editor writes them and draws them
// again). stage.wasm, module 15, ops 1509 to 1513 (circuitText in rust/src/circuit_text.rs); the ...Ts bodies run without it.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { crossingsTs } from "./ccadShapes.ts";

/** A circuit it hops: that circuit's id, the hop's radius, and whether it bows down. */
export interface TextHop {
  readonly id: string;
  readonly radius: number;
  readonly down: boolean;
}

/** A circuit's Corners read back: its corners, its breakout nodes, and the circuits it hops. */
export interface CornersOf {
  readonly corners: readonly Pt[];
  readonly nodes: readonly Pt[];
  readonly hops: readonly TextHop[];
}

/** A circuit on the layer for autoHopChanges: its id, its Corners text, and its run in world coordinates. */
export interface AutoHopCircuit {
  readonly id: string;
  readonly corners: string;
  readonly run: readonly Pt[];
}

/** A circuit whose Corners text autoHop changes: the new text, in the order the changes are made. */
export interface AutoHopChange {
  readonly id: string;
  readonly corners: string;
}

const rounded = (p: Pt): [number, number] => [Math.round(p.x * 1e4) / 1e4, Math.round(p.y * 1e4) / 1e4];
const flatPts = (ps: readonly Pt[]): number[] => ps.flatMap((p) => [p.x, p.y]);
/** The wire for pointsText (module 15, op 1509): the points flat. */
export const encodePoints = (points: readonly Pt[]) => ({ pts: flatPts(points) });
/** The wire for cornersText (op 1510): the corners and the nodes flat, each hop as its id, radius and down (1 or 0). */
export const encodeCorners = (corners: readonly Pt[], nodes: readonly Pt[], hops: readonly TextHop[]) => ({
  corners: flatPts(corners),
  nodes: flatPts(nodes),
  hops: hops.map((h) => [h.id, h.radius, h.down ? 1 : 0]),
});
/** The wire for autoHopChanges (op 1513). */
export const encodeAutoHop = (input: { readonly radius: number; readonly index: number; readonly circuits: readonly AutoHopCircuit[] }) => ({
  radius: input.radius,
  index: input.index,
  circuits: input.circuits.map((c) => ({ id: c.id, corners: c.corners, run: flatPts(c.run) })),
});
const pairsOf = (n: readonly number[]): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < n.length; i += 2) out.push({ x: n[i]!, y: n[i + 1]! });
  return out;
};

/** The Path text of a run: its points, each rounded, as JSON.stringify writes them. */
export function pointsText(points: readonly Pt[]): string {
  const out = wasm.call(1509, encodePoints(points));
  if (out === NO_WASM) return pointsTextTs(points);
  return out as string;
}

/** pointsText's TypeScript body (the one that runs without stage.wasm). */
export function pointsTextTs(points: readonly Pt[]): string {
  return JSON.stringify(points.map(rounded));
}

/** The Corners text of a circuit: its corners, its breakout nodes and the circuits it hops (module 15, op 1510). */
export function cornersText(corners: readonly Pt[], nodes: readonly Pt[] = [], hops: readonly TextHop[] = []): string {
  const out = wasm.call(1510, encodeCorners(corners, nodes, hops));
  if (out === NO_WASM) return cornersTextTs(corners, nodes, hops);
  return out as string;
}

/** cornersText's TypeScript body. */
export function cornersTextTs(corners: readonly Pt[], nodes: readonly Pt[] = [], hops: readonly TextHop[] = []): string {
  return JSON.stringify([...corners.map(rounded), ...nodes.map((p) => ["node", ...rounded(p)]), ...hops.map((h) => ["hop", h.id, Math.round(h.radius * 1e4) / 1e4, h.down ? 1 : 0])]);
}

/** The points of a Path or Corners text (module 15, op 1511): the finite [x, y] entries, in order. */
export function pointsOf(text: string): Pt[] {
  const out = wasm.call(1511, { text });
  if (out === NO_WASM) return pointsOfTs(text);
  return pairsOf(out as number[]);
}

/** pointsOf's TypeScript body. */
export function pointsOfTs(text: string): Pt[] {
  try {
    const raw: unknown = JSON.parse(text || "[]");
    return Array.isArray(raw) ? raw.flatMap((p): Pt[] => (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [{ x: Number(p[0]), y: Number(p[1]) }] : [])) : [];
  } catch {
    return [];
  }
}

/** The breakout nodes of a Corners text: its ["node", x, y] entries (module 15, op 1512, with cornersOf). */
export function nodesOf(text: string): Pt[] {
  return cornersOf(text).nodes as Pt[];
}

/** The circuits a Corners text hops: its ["hop", id, radius, down] entries with a radius above zero (module 15, op 1512, with cornersOf). */
export function hopsOf(text: string): TextHop[] {
  return cornersOf(text).hops as TextHop[];
}

/** A Corners text read back at once: its corners, nodes and hops (module 15, op 1512). */
export function cornersOf(text: string): CornersOf {
  const out = wasm.call(1512, { text });
  if (out === NO_WASM) return cornersOfTs(text);
  const f = out as { corners: number[]; nodes: number[]; hops: [string, number, number][] };
  return { corners: pairsOf(f.corners), nodes: pairsOf(f.nodes), hops: f.hops.map(([id, radius, down]) => ({ id, radius, down: down === 1 })) };
}

/** cornersOf's TypeScript body. */
export function cornersOfTs(text: string): CornersOf {
  let raw: unknown;
  try {
    raw = JSON.parse(text || "[]");
  } catch {
    raw = [];
  }
  const items: unknown[] = Array.isArray(raw) ? raw : [];
  const corners = pointsOfTs(text);
  const nodes: Pt[] = items.flatMap((p): Pt[] => (Array.isArray(p) && p[0] === "node" && Number.isFinite(p[1]) && Number.isFinite(p[2]) ? [{ x: Number(p[1]), y: Number(p[2]) }] : []));
  const hops: TextHop[] = items.flatMap((p): TextHop[] => (Array.isArray(p) && p[0] === "hop" && typeof p[1] === "string" && Number(p[2]) > 0 ? [{ id: p[1], radius: Number(p[2]), down: p[3] === 1 }] : []));
  return { corners, nodes, hops };
}

/**
 * Automatic hopover, worked out for the circuit at `index` in the layer's list (the polyline circuits, in drawing order):
 * it hops the circuits before it that its run crosses, and the circuits after it that cross it hop it; hops the other way
 * round are taken off, and hops of circuits off the layer stay. The changed Corners texts come back in the order they
 * are made (module 15, op 1513). Nothing comes back for an index off the list.
 */
export function autoHopChanges(input: { readonly radius: number; readonly index: number; readonly circuits: readonly AutoHopCircuit[] }): AutoHopChange[] {
  const out = wasm.call(1513, encodeAutoHop(input));
  if (out === NO_WASM) return autoHopChangesTs(input);
  return out as AutoHopChange[];
}

/** autoHopChanges' TypeScript body. */
export function autoHopChangesTs(input: { readonly radius: number; readonly index: number; readonly circuits: readonly AutoHopCircuit[] }): AutoHopChange[] {
  const { radius, index, circuits } = input;
  if (!(index >= 0 && index < circuits.length)) return [];
  const me = circuits[index]!;
  const run = me.run;
  const changed: AutoHopChange[] = [];
  const setHops = (c: AutoHopCircuit, hops: readonly TextHop[]): void => {
    const was = c.corners;
    const now = cornersTextTs(pointsOfTs(was), nodesOfTs(was), hops);
    if (now === was) return;
    changed.push({ id: c.id, corners: now });
  };
  const own = hopsOfTs(me.corners);
  const mine: TextHop[] = [];
  circuits.forEach((o, i) => {
    if (i === index) return;
    const cross = crossingsTs(run, o.run).length > 0;
    const theirs = hopsOfTs(o.corners);
    const hopsMe = theirs.some((h) => h.id === me.id);
    if (i < index) {
      if (cross) mine.push(own.find((h) => h.id === o.id) ?? { id: o.id, radius, down: false });
      if (hopsMe) setHops(o, theirs.filter((h) => h.id !== me.id));
    } else if (cross && !hopsMe) setHops(o, [...theirs, { id: me.id, radius, down: false }]);
    else if (!cross && hopsMe) setHops(o, theirs.filter((h) => h.id !== me.id));
  });
  setHops(me, [...mine, ...own.filter((h) => !circuits.some((o) => o.id === h.id))]);
  return changed;
}

function nodesOfTs(text: string): Pt[] {
  return cornersOfTs(text).nodes as Pt[];
}
function hopsOfTs(text: string): TextHop[] {
  return cornersOfTs(text).hops as TextHop[];
}
