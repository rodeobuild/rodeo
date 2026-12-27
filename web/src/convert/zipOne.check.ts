// Checks that a plain .zip holding exactly one file Rodeo opens reads as that file (under its own name, with its folders,
// __MACOSX and dot files left out), that two such files are refused with their count, and that a .zip with none still is.
// Run from web/:
//   node_modules/.bin/tsx --expose-gc src/convert/zipOne.check.ts

import "./node.ts";
import { zipFiles } from "@rodeo.build/codecs";
import { readAny } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const enc = (s: string) => new TextEncoder().encode(s);
const dxf = enc(
  ["0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1015", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES", "0", "LINE", "8", "0", "10", "0", "20", "0", "11", "1000", "21", "0", "0", "ENDSEC", "0", "EOF"].join("\n"),
);

const one = await readAny(zipFiles([["plans/level.dxf", dxf]]), "plan.zip");
check(one.from === "dxf", `a .zip holding one .dxf opens as DXF (from ${one.from})`);

const junk = await readAny(zipFiles([["__MACOSX/._level.dxf", enc("junk")], [".hidden.dxf", enc("junk")], ["level.dxf", dxf], ["notes.txt", enc("hello")]]), "plan.zip");
check(junk.from === "dxf", `__MACOSX, dot files and other files are left out (from ${junk.from})`);

// a drawing zipped with its pictures and a PDF is that drawing; two drawings are still refused
const picture = enc("picture");
const withPics = await readAny(zipFiles([["plan.dxf", dxf], ["logo.png", picture], ["photo.jpg", picture], ["sheet.pdf", picture]]), "pack.zip");
check(withPics.from === "dxf", `a drawing with its pictures and a PDF opens as the drawing (from ${withPics.from})`);

let twoRefused = "";
try {
  await readAny(zipFiles([["a.dxf", dxf], ["b.dxf", dxf]]), "two.zip");
} catch (err) {
  twoRefused = String(err);
}
check(/holds 2 files Rodeo opens/.test(twoRefused), `two files are refused with their count (${twoRefused.replace("Error: ", "")})`);

let noneRefused = "";
try {
  await readAny(zipFiles([["notes.txt", enc("hello")]]), "none.zip");
} catch (err) {
  noneRefused = String(err);
}
check(/doesn't read \.zip files/.test(noneRefused), `a .zip with nothing Rodeo opens is still refused by name (${noneRefused.replace("Error: ", "")})`);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("zipOne.check.ts: all checks passed");
