// Checks Archicad line types as Rodeo's dashes (lineTypes.ts), under Node, from line types built in the check.
// Run from web/: npx tsx packages/archicad/src/lineTypes.check.ts
// A fixed dash-dot, a model-scaled dash (metres of the model, in millimetres), a symbol line type's runs (its
// symbols left out), a symbol type with no runs (solid), dots alone, a run across the period's end, a run with a
// negative length, a pattern over the five pairs a line type holds, and a solid type. The figures are the ones
// Archicad's own line types give (CH03_Result.pln's Dot & Dashed and Break, the Archicad 30 and 28 samples'
// YHIDDEN_1 and Insulation), checked against the file's own numbers in the comments.

import type { ArchicadLineType, ArchicadSymbolItem } from "./attributes.ts";
import { dashesOfLineType } from "./lineTypes.ts";
import { laySymbols, pathOf, symbolStyleOf, symbolUnit, type SymbolStyle } from "./symbolLines.ts";
import type { NewShape, Pt } from "@rodeo.build/vwx/types";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

/** A line type as the reader gives it, with the fields the conversion reads. */
function lineType(fields: Partial<ArchicadLineType> & { name: string; kind: ArchicadLineType["kind"] }): ArchicadLineType {
  return { guid: "lt", index: 1, scaled: false, defineScale: 1, period: 1, height: 0, segments: [], symbol: null, ...fields } as ArchicadLineType;
}

// Dot & Dashed (CH03_Result.pln, index 6): a dash of 3.175 mm, a dot, period 6.7028 mm: the gaps are the rest
{
  const t = dashesOfLineType(lineType({ name: "Dot & Dashed", kind: "dashed", index: 6, period: 6.70277762413025, segments: [{ start: 0, length: 3.175 }, { start: 4.9389, length: 0 }] }));
  const gap = 4.9389 - 3.175;
  check(t.line?.name === "Dot & Dashed" && t.line?.scaled === false && near(t.line.dashes, [3.175, -gap, 0, -(6.70277762413025 - 4.9389)]), "a fixed dash-dot: dash 3.175 mm, a gap, a dot, the gap to the period's end, in paper millimetres");
}

// Dashed (CH03 index 4): one dash of 2.1167 mm in a 4.2333 mm period
{
  const t = dashesOfLineType(lineType({ name: "Dashed", kind: "dashed", period: 4.2333333333324, segments: [{ start: 0, length: 2.1167 }] }));
  check(near(t.line?.dashes ?? [], [2.1167, -(4.2333333333324 - 2.1167)]), "a dashed line: its dash and the gap after it");
}

// Dotted Dense (DEMO.pln index 2): dots only, a fixed line type: each dot is the shared 0.01 inch dot (0.254 mm)
{
  const t = dashesOfLineType(lineType({ name: "Dotted Dense", kind: "dashed", period: 1.76388883590698, segments: [{ start: 0, length: 0 }] }));
  check(near(t.line?.dashes ?? [], [0.254, -(1.76388883590698 - 0.254)]), "a fixed dotted line: each dot is a 0.254 mm dash (0.01 inch on paper), the gap takes the rest of the period");
}

// Dotted Dense with a scaled period: dots only, no view scale to size them, so solid
{
  const t = dashesOfLineType(lineType({ name: "Dots scaled", kind: "dashed", scaled: true, period: 0.002, segments: [{ start: 0, length: 0 }] }));
  check(t.line === null && t.solidBecause === "no dash", "a model-scaled line of dots only is drawn solid");
}

// YCENTER_1 (ac28jp index 40, model-scaled, metres): dash 0.01 m, dash 0.001 m at 0.011 m, period 0.013 m = 10, 1 and 1 mm gaps 1 mm
{
  const t = dashesOfLineType(lineType({ name: "YCENTER_1", kind: "dashed", scaled: true, period: 0.013, segments: [{ start: 0, length: 0.01 }, { start: 0.011, length: 0.001 }] }));
  check(t.line?.scaled === true && near(t.line.dashes, [10, -1, 1, -1]), "a model-scaled dash: metres of the model become model millimetres (10, gap 1, dash 1, gap 1)");
}

// Break (CH03 index 11, a symbol line type): the run is 14.111 mm then the gap where the break symbol goes
{
  const t = dashesOfLineType(
    lineType({
      name: "Break",
      kind: "symbol",
      period: 19.7555721402168,
      symbol: { items: [{ kind: "run", start: 0, length: 14.111 }, { kind: "run", start: 19.7555721402168, length: 0 }, { kind: "segment", from: { x: 0, y: 0 }, to: { x: 1, y: 1 } }], unread: 0 },
    }),
  );
  check(near(t.line?.dashes ?? [], [14.111, -(19.7555721402168 - 14.111)]) && t.symbols, "a symbol line type draws its runs as dashes, its symbol's place left out (a dot at the period's end is the start's)");
}

// a symbol line type with no runs (Zigzag, Wave, Bubble): solid, and its symbols counted as left out by the import
{
  const t = dashesOfLineType(lineType({ name: "Wave", kind: "symbol", period: 5.6, symbol: { items: [{ kind: "arc", centre: { x: 0, y: 0 }, radius: 1, from: 0, to: 3 }], unread: 0 } }));
  check(t.line === null && t.symbols && t.solidBecause === "symbols only", "a symbol line type with no runs is drawn solid, and says so");
}

// a run across the period's end: 4 mm from 18 mm of a 20 mm period is 2 mm at its start and 2 mm at its end
{
  const t = dashesOfLineType(lineType({ name: "Across", kind: "dashed", period: 20, segments: [{ start: 18, length: 4 }] }));
  check(near(t.line?.dashes ?? [], [2, -16, 2]), "a dash that runs over the period's end is cut in two at the period, both pieces kept");
}

// a run with a negative length is no run: the rest of the pattern stands
{
  const t = dashesOfLineType(lineType({ name: "Bad run", kind: "dashed", period: 10, segments: [{ start: 0, length: -3 }, { start: 5, length: 2 }] }));
  check(near(t.line?.dashes ?? [], [2, -8]), "a run with a negative length is dropped");
}

// more than five dash pairs: the shared writer keeps five, so the line is solid rather than cut short
{
  const segments = [0, 2, 4, 6, 8, 10].map((start) => ({ start, length: 1 }));
  const t = dashesOfLineType(lineType({ name: "Six dashes", kind: "dashed", period: 12, segments }));
  check(t.line === null && t.solidBecause === "too many dashes", "a pattern with more than five dashes is drawn solid, and says so");
}

// a solid line type: no dashes
{
  const t = dashesOfLineType(lineType({ name: "Solid", kind: "solid", period: 1999999991808 }));
  check(t.line === null && t.solidBecause === null && !t.symbols, "a solid line type has no dashes");
}

// ---- symbols laid along a line (symbolLines.ts) ----------------------------------------------------------------

/** A symbol line type with its items, as attributes.ts gives it (a fixed one unless `scaled`). */
function symbolType(name: string, items: ArchicadSymbolItem[], period: number, scaled = false): ArchicadLineType {
  return lineType({ name, kind: "symbol", scaled, period, symbol: { items, unread: 0 } });
}
const seg = (fx: number, fy: number, tx: number, ty: number): ArchicadSymbolItem => ({ kind: "segment", from: { x: fx, y: fy }, to: { x: tx, y: ty } });
const within = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) < tol;
const unitOf = (style: SymbolStyle): number => symbolUnit(style, 100);
/** A line in model millimetres, its path (the drawn shape's, from the line's ends). */
const lineFrom = (a: Pt, b: Pt): Pt[] => [a, b];
const budget = (left = 1e9): { left: number } => ({ left });
/** The pieces' points in model millimetres, for checks that look at where they lie. */
function pointsOf(shapes: NewShape[]): Pt[] {
  return shapes.flatMap((s) => pathOf(s) ?? []);
}

// Zigzag (CH03 index 9): its period 2.8222 mm on paper, two pieces up and down across the line, its height 2.8222.
// At 1:100 a metre of line holds 1000/282.22 periods: four, the last one cut at the line's end.
{
  const zig = symbolType("Zigzag", [seg(0, 0, 1.4111, -1.4111), seg(1.4111, -1.4111, 2.8222, 0)], 2.8222);
  const style = symbolStyleOf(zig);
  const shapes = style ? laySymbols(lineFrom({ x: 0, y: 0 }, { x: 1000, y: 0 }), style, unitOf(style), budget()) : null;
  check(!!style && style.alone && shapes?.periods === 4 && shapes.shapes.length === 8, `a zigzag along a metre at 1:100 gives 4 periods of 2 pieces (${shapes?.periods} periods, ${shapes?.shapes.length} pieces)`);
  // the period's first piece starts on the line at its start, and goes to the line's right (negative y) first, as the frame has it
  const first = shapes?.shapes[0];
  check(first?.kind === "line" && within(first.a.x, 0) && within(first.a.y, 0) && within(first.b.x, 141.11) && within(first.b.y, -141.11, 0.01), "the zigzag's first piece runs from the line's start to a symbol unit across it");
  // the next period begins where the first ends its period: x 282.22 mm along, the line's own point
  const next = shapes?.shapes[2];
  check(next?.kind === "line" && within(next.a.x, 282.22, 0.01) && within(next.a.y, 0, 0.01), "the second period starts one period (282.22 mm at 1:100) along the line");
  // the last period is cut at the line's end: no piece reaches past x = 1000
  check(!!shapes && shapes.shapes.every((s) => s.kind !== "line" || (s.a.x <= 1000.01 && s.b.x <= 1000.01)), "nothing is drawn past the line's end");
}

// the same zigzag along a line running up (+y): the frame turns with it, so the piece goes to -x (the line's right)
{
  const zig = symbolType("Zigzag", [seg(0, 0, 1.4111, -1.4111), seg(1.4111, -1.4111, 2.8222, 0)], 2.8222);
  const style = symbolStyleOf(zig);
  const shapes = style ? laySymbols(lineFrom({ x: 0, y: 0 }, { x: 0, y: 500 }), style, unitOf(style), budget()) : null;
  const first = shapes?.shapes[0];
  check(first?.kind === "line" && within(first.b.x, 141.11, 0.01) && within(first.b.y, 141.11, 0.01), "along a line running up, the zigzag turns with it (its right is +x)");
}

// Slash (CH03 index 12): its pieces rise to the right with the line running to the right, the "/" its name says
{
  const slash = symbolType("Slash", [seg(15.1694, -1.4111, 16.5806, 0), seg(16.5806, 0, 17.9917, 1.4111)], 19.7556);
  const style = symbolStyleOf(slash);
  // its pieces sit 1517 mm along a line of 2000 mm
  const shapes = style ? laySymbols(lineFrom({ x: 0, y: 0 }, { x: 2000, y: 0 }), style, unitOf(style), budget()) : null;
  const first = shapes?.shapes[0];
  check(first?.kind === "line" && within(first.a.x, 1517.0, 0.5) && first.b.y > first.a.y && first.b.x > first.a.x, "a slash along a line running right rises to the right: the \"/\" of its name");
}

// Break (CH03 index 11): its run is the dash, its symbol the zigzag in the gap, so the type is not alone
{
  const brk = symbolType("Break", [{ kind: "run", start: 0, length: 14.111 }, seg(14.111, 0, 15.5222, -1.4111), seg(15.5222, -1.4111, 16.9333, 0), seg(16.9333, 0, 18.3444, 1.4111), seg(18.3444, 1.4111, 19.7556, 0)], 19.7556);
  const style = symbolStyleOf(brk);
  // a 2 m line: the first period's zigzag lies in its gap, and the second period (1976 mm in) takes none of it
  const shapes = style ? laySymbols(lineFrom({ x: 0, y: 0 }, { x: 2000, y: 0 }), style, unitOf(style), budget()) : null;
  check(!!style && !style.alone && shapes?.shapes.length === 4 && shapes.periods === 2, `a break with runs is not alone; its zigzag lies in the gap of the first period (${shapes?.shapes.length} pieces, ${shapes?.periods} periods)`);
  // a 100 mm line is shorter than the gap where the zigzag goes: no piece
  const short = style ? laySymbols(lineFrom({ x: 0, y: 0 }, { x: 100, y: 0 }), style, unitOf(style), budget()) : null;
  check(short?.shapes.length === 0, "a line shorter than the break's gap gets no zigzag");
}

// a line shorter than a period is cut at its end (Zigzag at 1:100, a 100 mm line: 1 symbol unit, the first piece cut)
{
  const zig = symbolType("Zigzag", [seg(0, 0, 1.4111, -1.4111), seg(1.4111, -1.4111, 2.8222, 0)], 2.8222);
  const style = symbolStyleOf(zig);
  const shapes = style ? laySymbols(lineFrom({ x: 0, y: 0 }, { x: 100, y: 0 }), style, unitOf(style), budget()) : null;
  // only the first piece reaches the end, cut there at 100 mm
  check(shapes?.periods === 1 && shapes.shapes.length === 1 && shapes.shapes.every((s) => s.kind === "line" && within(s.b.x, 100, 1e-6) && within(s.b.y, -100, 1e-6)), "a line shorter than a period is one period, its piece cut at the line's end");
}

// Wave (CH03 index 14): arcs along an arc of radius 1000 mm, counter-clockwise: each piece is an arc placed on the path
{
  const wave = symbolType("Wave", [{ kind: "arc", centre: { x: 1.4111, y: 0 }, radius: 1.4111, from: Math.PI, to: 2 * Math.PI }, { kind: "arc", centre: { x: 4.2333, y: 0 }, radius: 1.4111, from: 2 * Math.PI, to: 3 * Math.PI }], 5.6444);
  const style = symbolStyleOf(wave);
  const arcPath: Pt[] = Array.from({ length: 181 }, (_, k) => ({ x: 1000 * Math.cos((k * Math.PI) / 180), y: 1000 * Math.sin((k * Math.PI) / 180) }));
  const shapes = style ? laySymbols(arcPath, style, unitOf(style), budget()) : null;
  const a0 = shapes?.shapes[0];
  // the first arc's centre is 141.11 mm along the path from its start: on the circle at that arc length, 0 across
  const expectedCentre = { x: 1000 * Math.cos(0.14111), y: 1000 * Math.sin(0.14111) };
  check(a0?.kind === "arc" && Math.abs(a0.center.x - expectedCentre.x) < 0.5 && Math.abs(a0.center.y - expectedCentre.y) < 0.5 && Math.abs(a0.radius - 141.11) < 0.01, "a wave along a counter-clockwise arc: its first arc sits on the arc at its own distance along it");
  check(!!shapes && shapes.periods === Math.ceil((Math.PI * 1000) / (5.6444 * 100)), `a wave along a half circle of radius 1 m gives one period per 564.44 mm of arc (${shapes?.periods})`);
}

// a closed circle (Wolke-like bumps on the right of a counter-clockwise loop): the bumps stand outside the loop
{
  const bump = symbolType("Cloud", [{ kind: "arc", centre: { x: 4.1531, y: 0.1791 }, radius: 4.1569, from: -3.0985, to: -0.0431 }], 30, false);
  const style = symbolStyleOf(bump);
  const loop: Pt[] = Array.from({ length: 361 }, (_, k) => ({ x: 1000 * Math.cos((k * Math.PI) / 180), y: 1000 * Math.sin((k * Math.PI) / 180) }));
  const shapes = style ? laySymbols(loop, style, unitOf(style), budget()) : null;
  const outside = shapes ? pointsOf(shapes.shapes).some((p) => Math.hypot(p.x, p.y) > 1000 + 1) : false;
  check(outside, "a cloud's bumps on a counter-clockwise loop stand outside it");
}

// scaled (metres of the model): Insulation's period 0.05 m is 50 mm, so a 200 mm line has 4 periods
{
  const ins = symbolType("Insulation", [seg(0.0271, -0.024, 0.0479, 0.024), seg(0.0021, 0.024, 0.0229, -0.024)], 0.05, true);
  const style = symbolStyleOf(ins);
  const shapes = style ? laySymbols(lineFrom({ x: 0, y: 0 }, { x: 200, y: 0 }), style, symbolUnit(style, 100), budget()) : null;
  check(shapes?.periods === 4 && shapes.shapes.length === 8, `a scaled symbol takes metres of the model: 4 periods of 50 mm in 200 mm (${shapes?.periods})`);
}

// a polyline's periods run on across its corner (an L of 300 + 300 mm, a period of 282.22 mm: 3 periods, not 2 + 2)
{
  const zig = symbolType("Zigzag", [seg(0, 0, 1.4111, -1.4111), seg(1.4111, -1.4111, 2.8222, 0)], 2.8222);
  const style = symbolStyleOf(zig);
  const shapes = style ? laySymbols([{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 300 }], style, unitOf(style), budget()) : null;
  check(shapes?.periods === 3, `a polyline's periods run on across its corner (${shapes?.periods} periods in 600 mm)`);
}

// a period longer than a rectangle's sides (an X 14 mm into a 19.756 mm period, on a 12 by 5 mm closed rectangle at 1:1):
// each X lies on the outline past the corner it follows (at 14 and 33.756 mm round it), not off the end of the side its
// period started on
{
  const x = symbolType("X", [seg(13, -1, 15, 1), seg(13, 1, 15, -1)], 19.756);
  const style = symbolStyleOf(x);
  const rect: Pt[] = [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 5 }, { x: 0, y: 5 }, { x: 0, y: 0 }];
  const shapes = style ? laySymbols(rect, style, 1, budget()) : null;
  const lines = (shapes?.shapes ?? []).flatMap((sh) => (sh.kind === "line" ? [sh] : []));
  // the first X is whole, centred on the right side 2 mm up; the second is cut at the outline's end, 0.244 mm before it
  const first = lines.slice(0, 2).map((l) => ({ x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 }));
  // the distance from a point to the rectangle's outline: every piece's ends within an X's half diagonal of it
  const offOutline = (p: Pt): number => {
    const dx = Math.max(-p.x, 0, p.x - 12);
    const dy = Math.max(-p.y, 0, p.y - 5);
    return dx > 0 || dy > 0 ? Math.hypot(dx, dy) : Math.min(p.x, 12 - p.x, p.y, 5 - p.y);
  };
  const far = Math.max(...lines.flatMap((l) => [offOutline(l.a), offOutline(l.b)]));
  check(
    lines.length === 4 && first.every((p) => Math.abs(p.x - 12) < 1e-6 && Math.abs(p.y - 2) < 1e-6) && far <= Math.SQRT2 + 1e-6,
    `a period longer than a rectangle's sides: each X sits on the outline past its corner (first at ${first.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ")}; farthest end ${far.toFixed(3)} mm off)`,
  );
}

// the budget: a period that would pass it is not made, and the result says so
{
  const zig = symbolType("Zigzag", [seg(0, 0, 1.4111, -1.4111), seg(1.4111, -1.4111, 2.8222, 0)], 2.8222);
  const style = symbolStyleOf(zig);
  const left = { left: 3 };
  const shapes = style ? laySymbols(lineFrom({ x: 0, y: 0 }, { x: 1000, y: 0 }), style, unitOf(style), left) : null;
  check(shapes?.overBudget === true && shapes.periods === 1 && left.left === 1, "the piece budget stops the symbols and says so");
}

// a symbol type that does not read (no symbol) lays nothing
check(symbolStyleOf(lineType({ name: "Solid", kind: "solid" })) === null, "a solid type has no symbols");

console.log(failures ? `${failures} failed` : "all line type checks pass");
process.exit(failures ? 1 : 0);
