// Checks the line spacing of an MTEXT (read.ts's mtextEntity): a text with the default spacing (group 44 of 1, at least) is
// one text object; a text that sets its factor (44) or exact spacing (73 of 2) is stacked line by line at the pitch the
// factor gives, 5/3 of the cap height times it, so the second line sits one pitch below the first. Run from web/:
//   npx tsx packages/dxf/src/dxfMtextSpacing.check.ts </dev/null

import { parseDxf } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// one MTEXT at (0, 0), height 1, top left (attachment 1), two paragraphs; extra groups go in `extra`
const dxf = (extra: string): string =>
  `0\nSECTION\n2\nENTITIES\n0\nMTEXT\n8\n0\n10\n0\n20\n0\n40\n1\n71\n1\n41\n50\n${extra}1\na\\Pb\n0\nENDSEC\n0\nEOF\n`;
const texts = (extra: string): { at: { x: number; y: number }; text: string }[] =>
  parseDxf(dxf(extra)).entities.filter((en) => en.type === "MTEXT" && en.shape.kind === "text").map((en) => en.shape as never);

// the default spacing: one object holding both lines
const plain = texts("");
check(plain.length === 1 && plain[0].text === "a\nb", "default spacing: both lines in one text object");

// a factor of 2 stacks the lines 2 times 5/3 apart
const spaced = texts("44\n2\n");
const gap = spaced.length === 2 ? Math.abs(spaced[0].at.y - spaced[1].at.y) : 0;
check(spaced.length === 2 && Math.abs(gap - 2 * (5 / 3)) < 1e-6, `a factor of 2 stacks two lines ${(2 * 5 / 3).toFixed(3)} apart (${gap.toFixed(3)})`);

// exact spacing (73 of 2) at factor 1 stacks them 5/3 apart
const exact = texts("73\n2\n");
const exactGap = exact.length === 2 ? Math.abs(exact[0].at.y - exact[1].at.y) : 0;
check(exact.length === 2 && Math.abs(exactGap - 5 / 3) < 1e-6, `exact spacing stacks two lines 5/3 apart (${exactGap.toFixed(3)})`);

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
