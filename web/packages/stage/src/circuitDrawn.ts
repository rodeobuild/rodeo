// A ConnectCAD circuit's drawn shapes, as plain data: the batch drawCircuit adds to the drawing, in drawing order, with
// each shape's look. It takes the circuit's redraw (circuitRedraw.ts's input, with the other circuits' runs already read
// off the drawing) and its settings: the number and cable texts, the short names written beside an arrow's two stubs, the
// writing's height and the signal's ink. Each shape is a line, a polygon, a polyline or a text; each look says whether the
// editor's drawing attributes come first (base) and gives its colours as hex (the editor turns them into ink). The editor
// only adds the shapes and writes the records. stage.wasm, module 15, op 1517 (circuitDrawn in rust/src/circuit_redraw.rs);
// circuitDrawnTs runs without it.

import type { Pt, VertexKind } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { circuitRedrawTs, encodeCircuitRedraw, type CircuitRedraw, type CircuitRedrawInput, type RedrawArrow } from "./circuitRedraw.ts";

/** the circuit's writing colour (the numbers, cable and "!" text) and the loose end's warning fill */
export const CIRCUIT_WRITING_INK = "#1f2328";
export const CIRCUIT_WARNING_INK = "#f2c94c";
/** the line weight of a circuit's run and its dots, in mils */
export const CIRCUIT_MILS = 7;

export interface CircuitDrawInput {
  /** the redraw's input, the other circuits' runs read in */
  readonly redraw: CircuitRedrawInput;
  /** the number written on the run, trimmed (the redraw asks for it when it is not empty) */
  readonly number: string;
  /** the cable label written at the run's middle, trimmed */
  readonly cable: string;
  /** the short name written with each arrow's note: source is the destination's name, destination is the source's */
  readonly arrowNames: { readonly source: string; readonly destination: string };
  /** the writing's height on the paper, mm times the layer's scale */
  readonly height: number;
  /** the signal's ink, a hex colour */
  readonly ink: string;
}

export interface DrawnText {
  readonly kind: "text";
  readonly at: Pt;
  readonly text: string;
  readonly height: number;
  readonly hAlign: number;
  readonly vAlign: number;
  readonly angle: number;
}
export type DrawnShape =
  | { readonly kind: "line"; readonly a: Pt; readonly b: Pt }
  | { readonly kind: "polygon"; readonly points: readonly Pt[]; readonly closed: true }
  | { readonly kind: "polyline"; readonly points: readonly Pt[]; readonly closed: false; readonly vertices: readonly VertexKind[]; readonly radii: readonly number[] }
  | DrawnText;

/** A shape's look: base puts the editor's drawing attributes first; the colours are hex. */
export interface DrawnLook {
  readonly base: boolean;
  readonly penFore?: string;
  readonly fillPattern?: number;
  readonly lineStyle?: number;
  readonly lineWeight?: number;
  readonly fillFore?: string;
  readonly fillBack?: string;
  readonly fillOpacity?: number;
}

export interface CircuitDrawn {
  /** the shapes in drawing order, each with its look at the same index */
  readonly shapes: readonly DrawnShape[];
  readonly looks: readonly DrawnLook[];
  /** the redraw kept for the texts: the run (unhopped) as the Path, and the corners and breakout nodes, all in the frame */
  readonly path: readonly Pt[];
  readonly corners: readonly Pt[];
  readonly nodes: readonly Pt[];
}

/** The wire for circuitDrawn (op 1517): the redraw's numbers, then the texts, the height and the ink. */
export const encodeCircuitDrawn = (input: CircuitDrawInput) => ({
  redraw: encodeCircuitRedraw(input.redraw),
  number: input.number,
  cable: input.cable,
  arrowNames: { source: input.arrowNames.source, destination: input.arrowNames.destination },
  height: input.height,
  ink: input.ink,
});

/** The drawn shapes of one circuit (stage.wasm, module 15, op 1517; circuitDrawnTs runs without it). */
export function circuitDrawn(input: CircuitDrawInput): CircuitDrawn {
  const out = wasm.call(1517, encodeCircuitDrawn(input));
  if (out === NO_WASM) return circuitDrawnTs(input);
  return out as CircuitDrawn;
}

/** circuitDrawn's TypeScript body (the one that runs without stage.wasm). */
export function circuitDrawnTs(input: CircuitDrawInput): CircuitDrawn {
  return assembleDrawn(circuitRedrawTs(input.redraw), input);
}

/** The shapes and looks of a redraw answer, in the order drawCircuit adds them. */
export function assembleDrawn(r: CircuitRedraw, input: CircuitDrawInput): CircuitDrawn {
  const shapes: DrawnShape[] = [];
  const looks: DrawnLook[] = [];
  const add = (shape: DrawnShape, look: DrawnLook): void => {
    shapes.push(shape);
    looks.push(look);
  };
  const pen: DrawnLook = { base: true, penFore: input.ink, fillPattern: 0, lineStyle: 2, lineWeight: CIRCUIT_MILS };
  const filledPen: DrawnLook = { base: true, penFore: input.ink, fillPattern: 1, lineStyle: 2, lineWeight: CIRCUIT_MILS, fillFore: input.ink, fillBack: input.ink, fillOpacity: 100 };
  const writing: DrawnLook = { base: false, penFore: CIRCUIT_WRITING_INK, fillPattern: 0 };
  const filled: DrawnLook = { base: false, penFore: CIRCUIT_WRITING_INK, fillPattern: 1, fillFore: CIRCUIT_WARNING_INK, fillBack: CIRCUIT_WARNING_INK, fillOpacity: 100 };
  const text = (at: Pt, value: string, hAlign: number, vAlign: number): DrawnText => ({ kind: "text", at, text: value, height: input.height, hAlign, vAlign, angle: 0 });
  const pitch = input.redraw.pitch;
  const arrowNote = (a: RedrawArrow): string => [input.number, a.side === "source" ? input.arrowNames.source : input.arrowNames.destination].filter(Boolean).join("\r");
  if (input.redraw.arrow) {
    for (const a of r.arrows) {
      add({ kind: "line", a: a.line[0], b: a.line[1] }, pen);
      add({ kind: "polygon", points: [...a.head], closed: true }, filledPen);
      add(text(a.note.at, arrowNote(a), a.note.hAlign, a.note.vAlign), writing);
    }
  } else if (r.run) {
    add({ kind: "polyline", points: [...r.run.points], closed: false, vertices: [...r.run.vertices], radii: r.run.vertices.map(() => 0) }, pen);
    for (const ring of r.dots) add({ kind: "polygon", points: [...ring], closed: true }, filledPen);
    for (const w of r.numbers) add(text(w.at, input.number, w.hAlign, w.vAlign), writing);
    if (r.cable) add(text({ x: r.cable.x, y: r.cable.y - 0.15 * pitch }, input.cable, 2, 1), writing);
  }
  for (const w of r.warnings) {
    add({ kind: "polygon", points: [...w.triangle], closed: true }, filled);
    add(text(w.mark, "!", 2, 3), writing);
  }
  return { shapes, looks, path: r.path, corners: r.corners, nodes: r.nodes };
}
