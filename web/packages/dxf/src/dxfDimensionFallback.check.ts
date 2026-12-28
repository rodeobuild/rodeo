// Checks that a linear DIMENSION whose anonymous block is missing is drawn from its own points (read.ts's
// dimensionFromPoints): the two extension lines from 13 and 14 to the dimension line through 10, the dimension line,
// and the text at 11 with the measured length, or group 1 when it is set. Before, such a DIMENSION was left out (ezdxf's
// duplicate_handles.dxf has seven, none with a block). A DIMENSION with no 13 and 14, or of another kind, is still left
// out and counted. Run from web/:
//   npx tsx packages/dxf/src/dxfDimensionFallback.check.ts </dev/null

import { NO_WASM } from "@rodeo.build/format";
import { parseDxf } from "./read.ts";
import { parseDxfWasm } from "./index.ts";
import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// one DIMENSION entity, with the given groups after its common ones
function dimension(groups: string): string {
  return `0\nDIMENSION\n8\nDIMS\n62\n3\n100\nAcDbDimension\n2\n*D9\n${groups}`;
}
const dxf = (...entities: string[]): string => `0\nSECTION\n2\nENTITIES\n${entities.join("")}0\nENDSEC\n0\nEOF\n`;

// an aligned dimension from (0,0) to (100,0), its line 20 above, its text at (50,22)
const aligned = dimension("70\n1\n10\n50\n20\n20\n11\n50\n21\n22\n13\n0\n23\n0\n14\n100\n24\n0\n");
{
  const d = parseDxf(dxf(aligned));
  const lines = d.entities.filter((e) => e.type === "DIMENSION" && e.shape.kind === "line");
  const texts = d.entities.filter((e) => e.type === "TEXT" && e.shape.kind === "text");
  check(lines.length === 3, "an aligned DIMENSION with no block gives its two extension lines and its dimension line");
  check(texts.length === 1, "and one text");
  const ext = (x: number) => lines.some((e) => e.shape.kind === "line" && Math.abs(e.shape.a.x - x) < 1e-9 && Math.abs(e.shape.a.y) < 1e-9 && Math.abs(e.shape.b.x - x) < 1e-9 && Math.abs(e.shape.b.y - 20) < 1e-9);
  check(ext(0) && ext(100), "an extension line runs from each measured point up to the dimension line");
  const dim = lines.find((e) => e.shape.kind === "line" && Math.abs(e.shape.a.y - 20) < 1e-9 && Math.abs(e.shape.b.y - 20) < 1e-9)?.shape;
  check(!!dim && dim.kind === "line" && Math.abs(dim.a.x - 0) < 1e-9 && Math.abs(dim.b.x - 100) < 1e-9, "the dimension line runs from 0 to 100 on the line through 10");
  const t = texts[0]?.shape;
  check(!!t && t.kind === "text" && t.text === "100", "the text is the measured length, 100");
  check(d.skipped.DIMENSION === undefined, "nothing is counted as skipped");
  check(lines.every((e) => e.layer === "DIMS") && texts.every((e) => e.layer === "DIMS"), "the pieces are on the dimension's layer");
}

// group 1 gives the text when it is set; "<>" means the measurement
{
  const d = parseDxf(dxf(dimension("1\nTWO 5 CM\n70\n1\n10\n50\n20\n20\n11\n50\n21\n22\n13\n0\n23\n0\n14\n100\n24\n0\n")));
  const t = d.entities.find((e) => e.type === "TEXT")?.shape;
  check(!!t && t.kind === "text" && t.text === "TWO 5 CM", "a set group 1 is the text");
}

// "<>" inside a longer text is the measured length, and a blank text draws none
const at100 = "70\n1\n10\n50\n20\n20\n11\n50\n21\n22\n13\n0\n23\n0\n14\n100\n24\n0\n";
{
  const textOf = (given: string) => parseDxf(dxf(dimension(`1\n${given}\n${at100}`))).entities.find((e) => e.type === "TEXT")?.shape;
  const t = textOf("<> TYP.");
  check(!!t && t.kind === "text" && t.text === "100 TYP.", '"<> TYP." gives 100 TYP.');
  check(textOf(" ") === undefined, "a blank text is left out");
}

// the text is as tall as its dimension style says (DIMTXT 140 times DIMSCALE 40), else 2.5
const styled = (style: string): string =>
  `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nDIMSTYLE\n0\nDIMSTYLE\n2\nMETRES\n140\n0.18\n40\n50\n0\nENDTAB\n0\nENDSEC\n${dxf(dimension(`3\n${style}\n${at100}`))}`;
{
  const heightOf = (style: string): number => {
    const t = parseDxf(styled(style)).entities.find((e) => e.type === "TEXT")?.shape;
    return t?.kind === "text" ? t.height : 0;
  };
  check(heightOf("Metres") === 9, `a style of 0.18 at a scale of 50 gives text 9 tall (${heightOf("Metres")})`);
  check(heightOf("Other") === 2.5, "a style that is not in the file gives 2.5");
}

// a rotated dimension (type 0) runs at its angle (50): 90 degrees, so its line is vertical through 10
{
  const d = parseDxf(dxf(dimension("70\n0\n50\n90\n10\n20\n20\n50\n11\n22\n21\n50\n13\n0\n23\n0\n14\n0\n24\n100\n")));
  const dim = d.entities.find((e) => e.type === "DIMENSION" && e.shape.kind === "line" && Math.abs(e.shape.a.x - 20) < 1e-9 && Math.abs(e.shape.b.x - 20) < 1e-9)?.shape;
  check(!!dim && dim.kind === "line" && Math.abs(dim.a.y) < 1e-9 && Math.abs(dim.b.y - 100) < 1e-9, "a rotated one at 90 degrees runs up the points, on the line through 10");
}

// a radius dimension (type 4) with no block is still left out and counted
{
  const d = parseDxf(dxf(dimension("70\n4\n10\n0\n20\n0\n15\n5\n25\n0\n")));
  check(d.entities.every((e) => e.type !== "DIMENSION"), "a radius DIMENSION with no block is not drawn");
  check(d.skipped.DIMENSION === 1, "and is counted as skipped");
}

// a linear one without its 13 and 14 has nothing to measure, so it is left out too
{
  const d = parseDxf(dxf(dimension("70\n1\n10\n0\n20\n0\n11\n0\n21\n0\n")));
  check(d.entities.length === 0 && d.skipped.DIMENSION === 1, "a linear DIMENSION without 13 and 14 is left out and counted");
}

// DIMLFAC (group 144 of the DIMENSION's style, or its own override in the DSTYLE XDATA: 1070 144 then 1040): the measured
// length the text shows is multiplied by it, a negative or zero factor counts as 1 (AutoCAD applies a negative one in paper
// space only), and the style's DIMPOST (group 3) wraps the measured text when the dimension's text is not set
const tables = (...rows: string[]): string => `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nDIMSTYLE\n${rows.join("")}0\nENDTAB\n0\nENDSEC\n`;
const styleRow = (name: string, lfac: number, post?: string): string =>
  `0\nDIMSTYLE\n2\n${name}\n144\n${lfac}\n${post === undefined ? "" : `3\n${post}\n`}`;
const lfacStyles = tables(styleRow("HALF", 0.5, "PAIR <>"), styleRow("PAPER", -2), styleRow("PLAIN", 1));
const dsOverride = "1001\nACAD\n1000\nDSTYLE\n1002\n{\n1070\n144\n1040\n0.1\n1002\n}\n";
const textOfStyled = (groups: string): string | undefined => {
  const t = parseDxf(lfacStyles + dxf(dimension(groups))).entities.find((e) => e.type === "TEXT")?.shape;
  return t?.kind === "text" ? t.text : undefined;
};
check(textOfStyled(`3\nHALF\n${at100}`) === "PAIR 50", `a style with DIMLFAC 0.5 and DIMPOST "PAIR <>" shows PAIR 50 (${textOfStyled(`3\nHALF\n${at100}`)})`);
check(textOfStyled(`3\nPAPER\n${at100}`) === "100", "a negative DIMLFAC (paper space only) is 1 in model space");
check(textOfStyled(`3\nPLAIN\n${at100}`) === "100", "a DIMLFAC of 1 shows the measured length");
check(textOfStyled(`3\nPLAIN\n${at100}${dsOverride}`) === "10", "the dimension's own DIMLFAC override (0.1) wins over its style");
check(textOfStyled(`3\nHALF\n1\nTWO 5 CM\n${at100}`) === "TWO 5 CM", "a set text is kept as it is, DIMLFAC not applied");
check(textOfStyled(`3\nHALF\n1\n<>\n${at100}`) === "50", 'a set text of "<>" is the measurement times DIMLFAC');

// "\X" stacks the text: what comes before it sits above the dimension line, what comes after it below (the text is
// 2.5 tall with no style, the line through 10 is y 20, and the text's up is +y for a horizontal dimension)
const stacked = dxf(dimension(`1\nABOVE\\XBELOW\n70\n1\n10\n50\n20\n20\n11\n50\n21\n20\n13\n0\n23\n0\n14\n100\n24\n0\n`));
{
  const ts = parseDxf(stacked).entities.filter((e) => e.type === "TEXT" && e.shape.kind === "text");
  const above = ts.find((e) => e.shape.kind === "text" && e.shape.text === "ABOVE")?.shape;
  const below = ts.find((e) => e.shape.kind === "text" && e.shape.text === "BELOW")?.shape;
  check(ts.length === 2 && !!above && !!below, "a stacked \\X text gives two texts, ABOVE and BELOW");
  check(!!above && above.kind === "text" && above.at.y > 20, "ABOVE sits above the dimension line");
  check(!!below && below.kind === "text" && below.at.y < 20, "BELOW sits below the dimension line");
}

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));

// the module draws the same pieces (it is what a larger or warmed file reads with)
for (const [name, text] of [["aligned", dxf(aligned)], ["styled", styled("Metres")], ["unstyled", styled("Other")], ["typ", dxf(dimension(`1\n<> TYP.\n${at100}`))], ["blank", dxf(dimension(`1\n \n${at100}`))], ["rotated", dxf(dimension("70\n0\n50\n90\n10\n20\n20\n50\n11\n22\n21\n50\n13\n0\n23\n0\n14\n0\n24\n100\n"))]] as const) {
  const ts = parseDxf(text);
  const mod = parseDxfWasm(text);
  check(mod !== NO_WASM, `${name}: the module loads`);
  if (mod !== NO_WASM) {
    check(JSON.stringify(mod.entities) === JSON.stringify(ts.entities), `${name}: the module draws the same entities as read.ts, to the bit`);
    check(JSON.stringify(mod.skipped) === JSON.stringify(ts.skipped), `${name}: and skips the same`);
  }
}

// the module draws the same for the DIMLFAC and DIMPOST cases (the styles are in the TABLES of each file)
for (const [name, text] of [["stacked", stacked], ["lfac half", lfacStyles + dxf(dimension(`3\nHALF\n${at100}`))], ["lfac override", lfacStyles + dxf(dimension(`3\nPLAIN\n${at100}${dsOverride}`))], ["lfac set", lfacStyles + dxf(dimension(`3\nHALF\n1\n<>\n${at100}`))], ["lfac paper", lfacStyles + dxf(dimension(`3\nPAPER\n${at100}`))]]) {
  const ts = parseDxf(text);
  const mod = parseDxfWasm(text);
  check(mod !== NO_WASM, `${name}: the module loads`);
  if (mod !== NO_WASM) {
    check(JSON.stringify(mod.entities) === JSON.stringify(ts.entities), `${name}: the module draws the same entities as read.ts, to the bit`);
    check(JSON.stringify(mod.skipped) === JSON.stringify(ts.skipped), `${name}: and skips the same`);
  }
}

console.log(failures ? `${failures} failure(s)` : "all dimension fallback checks pass");
process.exit(failures ? 1 : 0);
