// FROZEN REFERENCE, check-only: never imported by the app. It is the drawn batch that main (8a81afc33) built in
// schematic.ts's drawCircuit: the arrows' lines, heads and notes, the hopped run, breakout dots, numbers, cable mid and the
// warning triangles, each added with its look, in drawing order. Main's ink (the editor's colour matcher) is replaced by the
// hex itself and its drawing attributes are left out, so the looks compare with the package step's (circuitDrawn.ts) once
// its base flag is taken off. circuitDrawnWasm.check.ts's and circuitDrawn.check.ts compare the step with this copy.
// The app's schematic.ts now calls the package step; this copy stays as main had it.

import type { Pt, VertexKind } from "@rodeo.build/vwx";
import type { Writing } from "@rodeo.build/stage/ccadShapes";

/** The drawing of main's planOf and drawCircuit (circuitRedrawMain.ref.ts's answer). */
export interface MainDrawnGeometry {
  readonly path: readonly Pt[];
  readonly corners: readonly Pt[];
  readonly nodes: readonly Pt[];
  readonly run: { readonly points: readonly Pt[]; readonly vertices: readonly VertexKind[] } | null;
  readonly dots: readonly (readonly Pt[])[];
  readonly numbers: readonly Writing[];
  readonly cable: Pt | null;
  readonly warnings: readonly { readonly side: "source" | "destination"; readonly triangle: readonly Pt[]; readonly mark: Pt }[];
  readonly arrows: readonly { readonly side: "source" | "destination"; readonly line: readonly [Pt, Pt]; readonly head: readonly Pt[]; readonly note: Writing }[];
}

/** The texts and settings drawCircuit read off the circuit. */
export interface MainDrawnTexts {
  readonly arrow: boolean;
  readonly pitch: number;
  /** the trimmed number and cable texts */
  readonly number: string;
  readonly cable: string;
  /** main's shortName of the other end, for a source arrow (the destination's) and a destination arrow (the source's) */
  readonly sourceName: string;
  readonly destinationName: string;
  /** LABEL_MM times the layer's scale */
  readonly height: number;
  /** the signal's colour, as main's signalInk gives it */
  readonly signal: string;
}

/** main's drawCircuit drawn() batch: the shapes and their looks, in the order main added them. */
export function mainDrawn(g: MainDrawnGeometry, t: MainDrawnTexts): { shapes: unknown[]; looks: Record<string, unknown>[] } {
  const shapes: unknown[] = [];
  const looks: Record<string, unknown>[] = [];
  const add = (shape: unknown, look: Record<string, unknown>): void => {
    shapes.push(shape);
    looks.push(look);
  };
  const ink = (hex: string): string => hex;
  const pen = { penFore: ink(t.signal), fillPattern: 0, lineStyle: 2, lineWeight: 7 };
  const writing = { penFore: ink("#1f2328"), fillPattern: 0 };
  const filled = (hex: string) => ({ penFore: ink("#1f2328"), fillPattern: 1, fillFore: ink(hex), fillBack: ink(hex), fillOpacity: 100 });
  const text = (at: Pt, value: string, height: number, hAlign: number, vAlign: number) => ({ kind: "text", at, text: value, height, hAlign, vAlign, angle: 0 });
  const height = t.height;
  const number = t.number;
  const cable = t.cable;
  if (t.arrow) {
    for (const a of g.arrows) {
      const name = a.side === "source" ? t.sourceName : t.destinationName;
      add({ kind: "line", a: a.line[0], b: a.line[1] }, pen);
      add({ kind: "polygon", points: [...a.head], closed: true }, { ...pen, fillPattern: 1, fillFore: pen.penFore, fillBack: pen.penFore, fillOpacity: 100 });
      add(text(a.note.at, [number, name].filter(Boolean).join("\r"), height, a.note.hAlign, a.note.vAlign), writing);
    }
  } else if (g.run) {
    add({ kind: "polyline", points: [...g.run.points], closed: false, vertices: [...g.run.vertices], radii: g.run.vertices.map(() => 0) }, pen);
    for (const ring of g.dots) add({ kind: "polygon", points: [...ring], closed: true }, { ...pen, lineStyle: 2, fillPattern: 1, fillFore: pen.penFore, fillBack: pen.penFore, fillOpacity: 100 });
    for (const w of g.numbers) add(text(w.at, number, height, w.hAlign, w.vAlign), writing);
    if (g.cable) add(text({ x: g.cable.x, y: g.cable.y - 0.15 * t.pitch }, cable, height, 2, 1), writing);
  }
  for (const w of g.warnings) {
    add({ kind: "polygon", points: [...w.triangle], closed: true }, filled("#f2c94c"));
    add(text(w.mark, "!", height, 2, 3), writing);
  }
  return { shapes, looks };
}
