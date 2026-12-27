// Checks that an MTEXT's text wraps at its width (group 41), as AutoCAD sets it: read.ts's wrapMtextLines. Lines break after a
// space or beside an ideograph when they pass the width, a word wider than the width breaks inside, spaces at a break are
// dropped, runs keep their format, and a width of 0 leaves the text whole. Run from web/:
//   npx tsx packages/dxf/src/dxfMtextWrap.check.ts </dev/null

import { mtextDrawnLines, mtextRuns, wrapMtextLines } from "./read.ts";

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
