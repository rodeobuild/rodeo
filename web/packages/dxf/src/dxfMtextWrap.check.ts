// Checks that an MTEXT's text wraps at its width (group 41), as AutoCAD sets it: read.ts's wrapMtextLines. Lines break after a
// space or beside an ideograph when they pass the width, a word wider than the width breaks inside, spaces at a break are
// dropped, runs keep their format, and a width of 0 leaves the text whole. Run from web/:
//   npx tsx packages/dxf/src/dxfMtextWrap.check.ts </dev/null

import { mtextRuns, wrapMtextLines } from "./read.ts";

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

// the format of each run is kept on the lines it lands on
const runs = wrapMtextLines(mtextRuns("{\\C1;red words here} plain", base), 6, size);
check(runs.length > 1 && runs[0][0].index === 1, "a line keeps the colour of its first run");

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
