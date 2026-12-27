// Hatch pattern files (.pat) and line type files (.lin): their patterns become Rodeo hatches and line types of the
// same sizes, and go into a drawing that has none yet. Run: npx tsx src/app/patternFile.check.ts
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { dashesOfLineType, hatchOfPattern, isPatternFile, lineTypeProblem, readPatternFile } from "./patternFile.ts";

let failures = 0;
function check(ok: boolean, what: string, got?: unknown): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures++;
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b));
const read = (text: string) => readPatternFile(new TextEncoder().encode(text));

const PAT = `;; a made-up inch file
*SOLID, Solid fill
45, 0,0, 0,.125
*DIAG, Diagonal lines
45, 0,0, 0,.125
*BOND,Running bond  ; a comment
0, 0,0, 0,.25
90, 0,0, .25,.25, .25,-.25
*DOTTED
30, .1,.2, 0,.1, .3,-.1,0,-.1 ;dash dot
*AR-WALL, a real wall
0, 0,0, 0,8

*ACAD_ISO02W100, dashed
0, 0,0, 0,5, 12,-3
*FLAT, no step
0, 0,0, 0,0
`;
const pat = read(PAT);
check(pat.unit === "in", "a file of small steps is in inches", pat.unit);
check(pat.hatches.map((p) => p.name).join() === "DIAG,BOND,DOTTED,AR-WALL,ACAD_ISO02W100,FLAT", "its hatches, SOLID aside", pat.hatches.map((p) => p.name));
const of = (name: string, unit: "mm" | "in" = "in") => hatchOfPattern(pat.hatches.find((p) => p.name === name)!, unit, 257, 256, 4);
const diag = of("DIAG")!;
check(near(Math.hypot(diag.lines[0].offset.x, diag.lines[0].offset.y), 3.175), "an eighth of an inch is 3.175 mm", diag.lines[0].offset);
check(near(diag.lines[0].offset.x, -diag.lines[0].offset.y) && diag.lines[0].dash === 1, "its step is square to its lines, which are solid", diag.lines[0]);
check(near(Math.hypot(of("DIAG", "mm")!.lines[0].offset.x, of("DIAG", "mm")!.lines[0].offset.y), 0.125), "in millimetres it is 25.4 times smaller");
const bond = of("BOND")!;
// 90°: along the line is up, across it is to the left
check(near(bond.lines[1].offset.x, -6.35) && near(bond.lines[1].offset.y, 6.35), "a step along and across an upright line", bond.lines[1].offset);
check(near(bond.lines[1].period.y, 12.7) && near(bond.lines[1].dash, 0.5), "half of each repeat drawn", bond.lines[1]);
const dotted = of("DOTTED")!;
check(dotted.lines.length === 2, "a dash and a dot are two lines", dotted.lines.length);
check(near(dotted.lines[1].base.x, (0.1 + 0.4 * Math.cos(Math.PI / 6)) * 25.4) && near(dotted.lines[1].base.y, (0.2 + 0.4 * Math.sin(Math.PI / 6)) * 25.4), "the dot starts after the dash and its gap", dotted.lines[1].base);
check(near(dotted.lines[0].dash, 0.6) && near(dotted.lines[1].dash, 0.02), "the dash is 0.3 of 0.5, the dot a short dash", dotted.lines.map((l) => l.dash));
check(of("AR-WALL")!.page === false && diag.page === true, "a building material is sized in the world, a drafting pattern on the page");
check(near(of("ACAD_ISO02W100")!.lines[0].offset.y, 5), "an ISO pattern stays in millimetres", of("ACAD_ISO02W100")!.lines[0].offset);
check(of("FLAT") === null, "a pattern with no step between its lines isn't a hatch");

const revit = read(";%UNITS=MM\r\n*Tile, 300\r\n;%TYPE=MODEL\r\n0,0,0,0,300\r\n90,0,0,0,300\r\n*Fine\r\n;%TYPE=DRAFTING\r\n0,0,0,0,0.5\r\n");
check(revit.unit === "mm" && revit.hatches[0].model && !revit.hatches[1].model, "Revit's units and pattern types", revit);

const LIN = `;; made up
*HID,Hidden __ __ __
A,.25,-.125
*CEN,Center ____ _ ____
A,1.25,-.25,.25,-.25
*DOTS,. . . .
A,0,-.25
*GASLINE,Gas ----GAS----
A,.5,-.2,["GAS",STANDARD,S=.1,R=0.0,X=-0.1,Y=-.05],-.25
*PLAIN,Solid
A,1
*LONG,Many
A,1,-1,1,-1,1,-1,1,-1,1,-1,1,-1
`;
const lin = read(LIN);
check(lin.unit === "in" && lin.hatches.length === 0 && lin.lineTypes.length === 6, "a line type file", [lin.unit, lin.lineTypes.length]);
const lt = (name: string) => lin.lineTypes.find((t) => t.name === name)!;
check(dashesOfLineType(lt("CEN"), "in")!.join() === "1.25,0.25,0.25,0.25", "its dashes in inches", dashesOfLineType(lt("CEN"), "in"));
check(near(dashesOfLineType(lt("HID"), "mm")![0], +(0.25 / 25.4).toPrecision(9)), "or in millimetres");
check(["HID", "CEN", "DOTS"].every((n) => lineTypeProblem(lt(n)) === ""), "plain dashes and dots can come in");
check(["GASLINE", "PLAIN", "LONG"].every((n) => lineTypeProblem(lt(n)) !== ""), "text, a solid line and more dashes than fit can't", ["GASLINE", "PLAIN", "LONG"].map((n) => lineTypeProblem(lt(n))));

check(isPatternFile("My Hatches.PAT") && isPatternFile("a.lin") && !isPatternFile("a.pat.vwx"), "told by its extension");
const none = readPatternFile(new Uint8Array([0x38, 0x42, 0x50, 0x54, 0, 1, 0, 0]));
check(none.hatches.length + none.lineTypes.length === 0, "Photoshop's .pat has none");
const latin = readPatternFile(new Uint8Array([...new TextEncoder().encode("*Gr"), 0xfc, ...new TextEncoder().encode("n\n0,0,0,0,1\n")]));
check(latin.hatches[0]?.name === "Grün", "an old file's accents", latin.hatches[0]?.name);

// a blank drawing has no hatch or line type of its own to copy
const s = openVwx(blankDrawing("mm"), "blank.vwx");
const before = s.doc.resources().filter((r) => r.kind === "hatch" || r.kind === "line-type").length;
const at = s.batch(() => {
  s.createLineType("CEN", dashesOfLineType(lt("CEN"), "in")!, new Map());
  return s.createHatch("BOND", bond, new Map());
});
const again = openVwx(s.doc.toBytes(), "again.vwx");
const made = again.doc.resources().find((r) => r.kind === "hatch" && r.name === "BOND");
check(!!made?.hatch && made.hatch.lines.length === 2 && near(made.hatch.lines[1].offset.x, -6.35), `a drawing with ${before} takes them, and keeps them when saved`, [at, made?.hatch]);
check(again.doc.lineTypes().some((t) => t.name === "CEN" && t.dashes.length === 4), "and the line type");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
