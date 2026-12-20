// A ConnectCAD circuit's redraw, as plain data: the way a circuit runs between its two ends (or where its last run
// leaves it when an end is gone), its corners and breakout nodes, the hops it makes over the circuits it crosses, and the
// marks drawn for it: the run with its hops, the breakout dots, its number and cable writing, the warning triangles at
// a loose end, and an arrow circuit's two stubs. The editor reads the device and socket ends, the other circuits' runs and
// the device boxes off the drawing and passes them in (in world coordinates); the frame it draws in (the circuit's
// insertion point and angle) is passed too, and every answer comes back in that frame as well as the world run.
// stage.wasm, module 15, op 1508 (circuitRedraw in rust/src/circuit_redraw.rs); circuitRedrawTs runs without it.

import type { Pt, VertexKind } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { arrowEnd, along, crossings, hopped, NUMBER_DISPLAYS, numberPlaces, pathLength, route, warningTriangle, type Bounds, type NumberDisplay, type Writing } from "./ccadShapes.ts";

/** A circuit's end on the drawing: the tip on the socket and the way out. */
export interface RedrawEnd {
  readonly tip: Pt;
  readonly out: Pt;
}

/** A circuit it hops: the hop's radius, whether it bows down, and that circuit's run on the drawing (none when it isn't on this layer). */
export interface RedrawHop {
  readonly radius: number;
  readonly down: boolean;
  readonly run: readonly Pt[];
}

export interface CircuitRedrawInput {
  readonly arrow: boolean;
  readonly pitch: number;
  /** the insertion point the world runs were worked out from (the last run's and the corners' origin) */
  readonly origin: Pt;
  /** the frame the answer is drawn in: the circuit's insertion point and its angle, as now */
  readonly frame: { readonly at: Pt; readonly angle: number };
  readonly display: NumberDisplay;
  /** the number written (its text is trimmed and not empty) */
  readonly number: boolean;
  /** a cable label is written */
  readonly cable: boolean;
  readonly source: RedrawEnd | null;
  readonly destination: RedrawEnd | null;
  /** the source's and destination's device extents, both or none */
  readonly boxes: readonly Bounds[];
  /** the corners, the breakout nodes and the last run, in world coordinates */
  readonly corners: readonly Pt[];
  readonly nodes: readonly Pt[];
  readonly last: readonly Pt[];
  readonly hops: readonly RedrawHop[];
}

export interface RedrawWarning {
  readonly side: "source" | "destination";
  /** the triangle, in the frame */
  readonly triangle: readonly Pt[];
  /** where its "!" is written, in the frame */
  readonly mark: Pt;
}

export interface RedrawArrow {
  readonly side: "source" | "destination";
  readonly line: readonly [Pt, Pt];
  readonly head: readonly Pt[];
  readonly note: Writing;
}

export interface CircuitRedraw {
  /** the way the circuit runs, in world coordinates (its unhopped points) */
  readonly points: readonly Pt[];
  /** the same points in the frame (what the circuit's Path records) */
  readonly path: readonly Pt[];
  readonly corners: readonly Pt[];
  readonly nodes: readonly Pt[];
  /** the run with its hops in the frame, when it is drawn as a line (not an arrow, and two points or more) */
  readonly run: { readonly points: readonly Pt[]; readonly vertices: readonly VertexKind[] } | null;
  /** a breakout node's dot, twelve points each, in the frame (with the run) */
  readonly dots: readonly (readonly Pt[])[];
  /** where the number is written, in the frame (with the run, when the number is asked) */
  readonly numbers: readonly Writing[];
  /** the cable label's middle point, in the frame (with the run, when a cable is asked) */
  readonly cable: Pt | null;
  readonly warnings: readonly RedrawWarning[];
  /** an arrow circuit's stubs, in the frame */
  readonly arrows: readonly RedrawArrow[];
}

const turn = (p: Pt, deg: number): Pt => {
  const t = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(t) - p.y * Math.sin(t), y: p.x * Math.sin(t) + p.y * Math.cos(t) };
};

/** The redraw's TypeScript body (the one that runs without stage.wasm). */
export function circuitRedrawTs(input: CircuitRedrawInput): CircuitRedraw {
  const { arrow, pitch, frame, source, destination } = input;
  const local = (q: Pt): Pt => turn({ x: q.x - frame.at.x, y: q.y - frame.at.y }, -frame.angle);
  let points: Pt[];
  if (source && destination) points = arrow ? [source.tip, destination.tip] : route(source, destination, input.corners, pitch, input.boxes);
  else {
    points = input.last.length >= 2 ? [...input.last] : [input.origin, input.origin];
    if (source) points[0] = source.tip;
    if (destination) points[points.length - 1] = destination.tip;
  }
  const path = points.map(local);
  const corners = input.corners.map(local);
  const nodes = input.nodes.map(local);
  let run: CircuitRedraw["run"] = null;
  const dots: Pt[][] = [];
  let numbers: Writing[] = [];
  let cable: Pt | null = null;
  const arrows: RedrawArrow[] = [];
  if (arrow) {
    for (const [side, end, sourceEnd] of [
      ["source", source, true],
      ["destination", destination, false],
    ] as const) {
      if (!end) continue;
      const a = arrowEnd({ tip: local(end.tip), out: turn(end.out, -frame.angle) }, pitch, sourceEnd);
      arrows.push({ side, line: [a.line[0], a.line[1]], head: a.head, note: a.note });
    }
  } else if (path.length >= 2) {
    const crossed = input.hops.flatMap((h) => crossings(points, h.run).map((x) => ({ ...x, radius: h.radius, down: h.down })));
    const hop = hopped(points, crossed);
    run = { points: hop.points.map(local), vertices: hop.vertices };
    for (const n of nodes) dots.push(Array.from({ length: 12 }, (_, i) => ({ x: n.x + 0.15 * pitch * Math.cos((i * Math.PI) / 6), y: n.y + 0.15 * pitch * Math.sin((i * Math.PI) / 6) })));
    if (input.number) numbers = numberPlaces(path, input.display, pitch);
    if (input.cable) cable = along(path, pathLength(path) / 2).at;
  }
  const warnings: RedrawWarning[] = [];
  for (const [side, end, at] of [
    ["source", source, path[0]],
    ["destination", destination, path[path.length - 1]],
  ] as const) {
    if (end || !at) continue;
    warnings.push({ side, triangle: warningTriangle(at, pitch), mark: { x: at.x, y: at.y - 0.05 * pitch } });
  }
  return { points, path, corners, nodes, run, dots, numbers, cable, warnings, arrows };
}

/** The numbers the module reads: the inputs in order, then the answer's layout is in circuit_redraw.rs. */
export function encodeCircuitRedraw(i: CircuitRedrawInput): number[] {
  const out: number[] = [i.arrow ? 1 : 0, i.pitch, i.origin.x, i.origin.y, i.frame.at.x, i.frame.at.y, i.frame.angle, NUMBER_DISPLAYS.indexOf(i.display), i.number ? 1 : 0, i.cable ? 1 : 0];
  for (const e of [i.source, i.destination]) out.push(e ? 1 : 0, ...(e ? [e.tip.x, e.tip.y, e.out.x, e.out.y] : [0, 0, 0, 0]));
  out.push(i.boxes.length);
  for (let k = 0; k < 2; k++) {
    const b = i.boxes[k];
    out.push(...(b ? [b.lo.x, b.lo.y, b.hi.x, b.hi.y] : [0, 0, 0, 0]));
  }
  for (const list of [i.corners, i.nodes, i.last]) out.push(list.length, ...list.flatMap((p) => [p.x, p.y]));
  out.push(i.hops.length);
  for (const h of i.hops) out.push(h.radius, h.down ? 1 : 0, h.run.length, ...h.run.flatMap((p) => [p.x, p.y]));
  return out;
}

/** The answer's layout (circuit_redraw.rs): counts before each list, the points as x, y pairs, kinds 0 corner or 3 through. */
function decode(f: Float64Array): CircuitRedraw {
  let k = 0;
  const num = (): number => f[k++]!;
  const pt = (): Pt => ({ x: num(), y: num() });
  const pts = (n: number): Pt[] => Array.from({ length: n }, pt);
  const counted = (): Pt[] => pts(num());
  const points = counted();
  const path = counted();
  const corners = counted();
  const nodes = counted();
  let run: CircuitRedraw["run"] = null;
  if (num() === 1) {
    const rp = counted();
    const vertices: VertexKind[] = rp.map(() => (num() === 3 ? "through" : "corner"));
    run = { points: rp, vertices };
  }
  const dots: Pt[][] = [];
  for (let d = num(); d > 0; d--) dots.push(pts(12));
  const numbers: Writing[] = [];
  for (let w = num(); w > 0; w--) numbers.push({ at: pt(), hAlign: num(), vAlign: num() });
  const cable = num() === 1 ? pt() : null;
  const side = (): "source" | "destination" => (num() === 0 ? "source" : "destination");
  const warnings: RedrawWarning[] = [];
  for (let w = num(); w > 0; w--) {
    const sd = side();
    const triangle = pts(3);
    warnings.push({ side: sd, triangle, mark: pt() });
  }
  const arrows: RedrawArrow[] = [];
  for (let a = num(); a > 0; a--) {
    const sd = side();
    const line: [Pt, Pt] = [pt(), pt()];
    const head = pts(3);
    arrows.push({ side: sd, line, head, note: { at: pt(), hAlign: num(), vAlign: num() } });
  }
  return { points, path, corners, nodes, run, dots, numbers, cable, warnings, arrows };
}

/** The redraw of one circuit (stage.wasm, module 15, op 1508; circuitRedrawTs runs without it). */
export function circuitRedraw(input: CircuitRedrawInput): CircuitRedraw {
  const out = wasm.call(1508, encodeCircuitRedraw(input));
  if (out === NO_WASM) return circuitRedrawTs(input);
  return decode(out as Float64Array);
}
