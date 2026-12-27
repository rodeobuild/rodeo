// Checks that a LEADER gets its arrowhead (read.ts's LEADER case): filled, at its first point, pointing along the first
// segment, sized by its dimension style's DIMASZ times DIMSCALE (leadersNamed), and none when group 71 is 0. The arrow is
// the second shape a leader gives (after its line). Run from web/:
//   npx tsx packages/dxf/src/dxfLeaderArrow.check.ts </dev/null

import { parseDxf } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// a DXF with one DIMSTYLE (ISO-25: DIMSCALE 2, DIMASZ 2.5) and leaders that name it, or name none, or turn their arrow off
function dxf(leaders: string): string {
  const style = "0\nTABLE\n2\nDIMSTYLE\n0\nDIMSTYLE\n2\nISO-25\n40\n2\n41\n2.5\n0\nENDTAB\n";
  return `0\nSECTION\n2\nTABLES\n${style}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${leaders}0\nENDSEC\n0\nEOF\n`;
}
const leader = (style: string, arrow: number): string =>
  `0\nLEADER\n8\n0\n3\n${style}\n71\n${arrow}\n76\n2\n10\n0\n20\n0\n10\n10\n20\n0\n`;

const arrowOf = (text: string): { tip: { x: number; y: number }; points: { x: number; y: number }[] } | null => {
  const drawing = parseDxf(text);
  const fills = drawing.entities.filter((en) => en.type === "LEADER" && en.shape.kind === "fill");
  if (fills.length !== 1) return null;
  const ring = (fills[0].shape as unknown as { rings: { x: number; y: number }[][] }).rings[0];
  return { tip: ring[0], points: ring };
};

// a dimension style's arrow: DIMASZ times DIMSCALE, 5 long, its tip at the leader's first point (0, 0)
const named = arrowOf(dxf(leader("ISO-25", 1)));
check(named !== null && Math.abs(named.tip.x) < 1e-9 && Math.abs(named.tip.y) < 1e-9, "a LEADER's arrow is filled and its tip is the first point");
// the arrow is a triangle: its back is the middle of its two back corners, along the leader
const backOf = (a: { points: { x: number; y: number }[] }): number => Math.hypot((a.points[1].x + a.points[2].x) / 2, (a.points[1].y + a.points[2].y) / 2);
const back = named ? backOf(named) : 0;
check(Math.abs(back - 5) < 1e-9, `the arrow is DIMASZ times DIMSCALE long (${back.toFixed(3)}, want 5)`);

// a leader with no dimension style named is sized by the ISO default (2.5), and group 71 of 0 draws none
const unnamed = arrowOf(dxf(leader("NOPE", 1)));
const unnamedBack = unnamed ? backOf(unnamed) : 0;
check(unnamed !== null && Math.abs(unnamedBack - 2.5) < 1e-9, `a style not in the file gives 2.5 (${unnamedBack.toFixed(3)})`);
check(arrowOf(dxf(leader("ISO-25", 0))) === null, "group 71 of 0 gives the leader no arrow");

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
