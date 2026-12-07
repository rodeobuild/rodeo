// Checks Archicad line types as Rodeo's dashes (lineTypes.ts), under Node, from line types built in the check.
// Run from web/: npx tsx src/import/archicad/lineTypes.check.ts
// A fixed dash-dot, a model-scaled dash (metres of the model, in millimetres), a symbol line type's runs (its
// symbols left out), a symbol type with no runs (solid), dots alone, a run across the period's end, a run with a
// negative length, a pattern over the five pairs a line type holds, and a solid type. The figures are the ones
// Archicad's own line types give (CH03_Result.pln's Dot & Dashed and Break, the Archicad 30 and 28 samples'
// YHIDDEN_1 and Insulation), checked against the file's own numbers in the comments.

import type { ArchicadLineType } from "./attributes.ts";
import { dashesOfLineType } from "./lineTypes.ts";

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

console.log(failures ? `${failures} failed` : "all line type checks pass");
process.exit(failures ? 1 : 0);
