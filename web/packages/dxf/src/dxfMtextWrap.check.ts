// Checks that an MTEXT's text wraps at its width (group 41), as AutoCAD sets it: read.ts's wrapMtextLines. Lines break after a
// space or beside an ideograph when they pass the width, a word wider than the width breaks inside, spaces at a break are
// dropped, runs keep their format, and a width of 0 leaves the text whole. Run from web/:
//   npx tsx packages/dxf/src/dxfMtextWrap.check.ts </dev/null

import { mtextDrawnLines, mtextParagraphs, mtextRuns, wrapMtextLines } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const base = { height: 1, color: 0, index: undefined };
const size = (r: { height: number }): number => r.height;
const lineTexts = (raw: string, width: number): string[] =>
  wrapMtextLines(mtextRuns(raw, base), width, size).map((line) => line.map((r) => r.text).join(""));

// a width of 0 is no wrap at all
check(lineTexts("ONE TWO THREE", 0).length === 1, "width 0: the text stays one line");

// a sentence breaks after the words that fit, and no line is wider than the width (a word that fits)
const sentence = "THIS IS A LONG NOTE THAT WRAPS AT THE WIDTH";
const wrapped = lineTexts(sentence, 8);
check(wrapped.length > 3, `a long sentence breaks into lines (${wrapped.length})`);
check(wrapped.join(" ") === sentence, "joining the lines with spaces gives the sentence back");
check(wrapped.every((l) => l === l.trimEnd() && !l.startsWith(" ")), "no line starts or ends with a space");

// a word wider than the width breaks inside, and the text keeps every character
const longWord = lineTexts("abcdefghijklmnopqrstuvwxyz", 2);
check(longWord.length > 1 && longWord.join("") === "abcdefghijklmnopqrstuvwxyz", "a word wider than the width breaks inside it");

// ideographs break between one another, without spaces
const cjk = lineTexts("\u4e2d\u6587\u6587\u672c\u6362\u884c\u6d4b\u8bd5", 3);
check(cjk.length >= 3 && cjk.join("") === "\u4e2d\u6587\u6587\u672c\u6362\u884c\u6d4b\u8bd5", "ideographs wrap between one another");

// an existing paragraph break stays a break, and a paragraph that fits is not touched
const paras = lineTexts("first\\Pa second", 100);
check(paras.length === 2 && paras[0] === "first" && paras[1] === "a second", "\\P paragraphs are kept");

// a left indent starts a paragraph in spaces of its size (\pl3 at height 1 is 8 spaces, 3 over a space's 0.39)
const indented = mtextRuns("\\pl3;indented", base).map((line) => line.map((r) => r.text).join(""));
check(indented.length === 1 && /^ {8}indented$/.test(indented[0]), "\\pl3 indents the paragraph by 8 spaces at height 1");
// a tab runs on to the next tab stop: the default grid is four text heights, and \pxt sets stops in text heights
const grid = mtextRuns("A\tB", base).map((line) => line.map((r) => r.text).join(""));
check(/^A {8}B$/.test(grid[0]), "a tab runs to the default stop, four text heights on (A then 8 spaces, then B)");
const stop = mtextRuns("\\pxt2;A\tB", base).map((line) => line.map((r) => r.text).join(""));
check(/^A {3}B$/.test(stop[0]), "a tab stop in \\pxt is in text heights (A, 3 spaces, B)");

// the paragraph codes (ezdxf's notes): values are factors of the MTEXT's own height (group 40), whatever a \H in the text says
const line = (raw: string, h: number, width = 0): string[] => {
  const p = mtextParagraphs(raw, { height: h, color: 0 });
  const rows = width > 0 ? wrapMtextLines(p.lines, width, (r) => r.height, undefined, p.indents) : p.lines;
  return rows.map((l) => l.map((r) => r.text).join(""));
};
// \pi1; at height 2.5 is 2.5 drawing units: 3 spaces of 0.97 each
check(/^ {3}first$/.test(line("\\pi1;first", 2.5)[0]), "\\pi1; at height 2.5 indents the first line by 2.5 units (3 spaces)");
// the indent is 2.5 units whatever a \H says: at 9 high a space is 3.5 units, so one space (group 40 is the base)
check(/^ {1}first$/.test(line("\\H9;\\pi1;first", 2.5)[0]), "a \\H before the code leaves the indent in units of group 40 (one space at 9 high)");
// the numbered list: l4t4 with no comma between, the first line at l + i = 1, a tab to the stop at 4
const list = line("\\pxi-3,l4t4;1.\tfirst\\P2.\tsecond", 1);
check(list.length === 2 && /^ {3}1\. {5}first$/.test(list[0]) && /^ {3}2\. {5}second$/.test(list[1]), "a numbered list: the first line at 1, the tab to stop 4 (l4t4 with no comma)");
// a wrapped row of that list starts at the left indent, 4 units (10 spaces), and fills less of the width
const wrappedList = line("\\pxi-3,l4t4;1.\tfirst words here\\P2.\tsecond", 1, 12);
check(wrappedList.length >= 3 && wrappedList[1].startsWith(" ".repeat(10)), "a wrapped row starts at the left indent (10 spaces at 4 units)");
// \pxt1,2; is two stops; the second is the one a tab reaches past the first (stop 1 takes one space, then B)
check(/^A B$/.test(line("\\pxt1,2;A\tB", 1)[0]), "\\pxt1,2; reads two stops (the first takes one space after A)");
check(/^A {5}B$/.test(line("\\pxt3,6;A\tB", 1)[0]), "\\pxt3,6; stop 3 is five spaces after A");
// resets: \pl*, \pi*, t* empty the stops (the default grid is back: A then 8 spaces to 4 at height 1)
check(line("\\pl2;\\pl*;a", 1)[0] === "a", "\\pl* resets the left indent to 0");
check(/^A {8}B$/.test(line("\\pxt3;\\pxt*;A\tB", 1)[0]), "\\pxt*; empties the stops: the tab goes to the default grid of four");

// control characters, as a DXF file writes them: a caret and a letter
check(/^A {5}B$/.test(line("\\pxt3,6;A^IB", 1)[0]), "^I is a tab");
check(JSON.stringify(line("one^Jtwo", 1)) === '["one","two"]', "^J starts a new line");
check(JSON.stringify(line("one^M^Jtwo", 1)) === '["one","two"]', "^M is nothing");
check(line("x^ 2", 1)[0] === "x^2" && line("x^2", 1)[0] === "x^2", "a caret and a space is a caret, and a caret before anything else stays");
check(line("\\S+0.1^ -0.2;", 1)[0] === "+0.1/-0.2" && line("\\S1#4;", 1)[0] === "1/4" && line("\\S1/ 4;", 1)[0] === "1/ 4", "a caret divider's space is not the lower text's");

// the format of each run is kept on the lines it lands on
const runs = wrapMtextLines(mtextRuns("{\\C1;red words here} plain", base), 6, size);
check(runs.length > 1 && runs[0][0].index === 1, "a line keeps the colour of its first run");

// AutoCAD's drawn lines (group 43, with 42 the widest line): real files from the corpus. POINTS is 0.8 high in a 1.5 column
// and AutoCAD drew it on one line (43 is 1.03 times the height); Rodeo wrapped it to four before.
const tall = { height: 0.8, color: 0, index: undefined };
const drawn1 = { lines: mtextDrawnLines(0.8, 0.824, 1), widest: 4.0 };
check(drawn1.lines === 1 && wrapMtextLines(mtextRuns("POINTS", tall), 1.5, size, drawn1).length === 1, "POINTS drawn on one line stays one line");
// LAYER and BLUE, two paragraphs AutoCAD drew as two lines (43 is 2.68 times the height at 2 lines): no wrap
const drawn2 = { lines: mtextDrawnLines(2, 5.36, 1), widest: 8.9 };
check(drawn2.lines === 2 && wrapMtextLines(mtextRuns("LAYER\\PBLUE", { ...base, height: 2 }), 8.2, size, drawn2).length === 2, "two paragraphs drawn as two lines stay two lines");
// a sentence AutoCAD drew on three lines (43 is 4.33 times the height): wrapped to three, not two
const sentence3 = "a word wrap example a b c d e";
const drawn3 = { lines: mtextDrawnLines(100, 433, 1), widest: 1123.8 };
const three = wrapMtextLines(mtextRuns(sentence3, { ...base, height: 100 }), 1217.8, (r) => r.height, drawn3);
check(drawn3.lines === 3 && three.length === 3, `a sentence drawn on three lines wraps to three (${three.length})`);
// without group 43 the file's width is the only guide; a line that passes it by under 5 per cent stays whole (hi is the width that holds it, less the 5 per cent)
let lo = 0.001;
let hi = 1000;
for (let i = 0; i < 60; i++) {
  const mid = (lo + hi) / 2;
  if (lineTexts("ABCDEFGH IJKL", mid).length === 1) hi = mid;
  else lo = mid;
}
check(lineTexts("ABCDEFGH IJKL", (hi * 1.05) / 1.03).length === 1, "no drawn lines: a line 3 per cent past the width stays whole");
check(lineTexts("ABCDEFGH IJKL", (hi * 1.05) / 1.1).length === 2, "no drawn lines: a line 10 per cent past the width still wraps");

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
