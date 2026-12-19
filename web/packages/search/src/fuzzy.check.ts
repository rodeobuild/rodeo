// Checks the fuzzy matcher and its ranking, in node, with no browser:
//
//   cd web && npx tsx packages/search/src/fuzzy.check.ts
//
// Prints each group and exits non-zero when a check that should hold does not.

import { fuzzyMatch, fuzzyScore } from "./fuzzy.ts";

let failures = 0;

function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    console.log(`  FAIL: ${what}`);
  }
}

/** Ends the run: prints the result and sets the exit status (no process.exit, so output is never cut short). */
function finish(): void {
  if (failures > 0) {
    console.log(`${failures} check(s) failed`);
    process.exitCode = 1;
    return;
  }
  console.log("all checks passed");
}

// ---- fuzzy scorer ----------------------------------------------------------------

console.log("fuzzy");
const fuzzyCases: [string, string, boolean][] = [
  ["edc", "Edit › Copy", true],
  ["edit copy", "Edit › Copy", true],
  ["zzq", "Edit › Copy", false],
  ["walls", "A-Wall", false],
  ["wal", "A-Wall", true],
  ["", "anything", true],
  ["fc", "fillColour", true],
];
for (const [q, text, want] of fuzzyCases) {
  const got = fuzzyMatch(q, text) !== null;
  check(got === want, `fuzzy ${JSON.stringify(q)} in ${JSON.stringify(text)} expected ${want}`);
}

// ---- ranking ----------------------------------------------------------------------

console.log("ranking");
/** The texts that match the query, best first (ties keep the input order). */
function rankOf(query: string, texts: string[]): string[] {
  return texts
    .map((text) => ({ text, m: fuzzyMatch(query, text) }))
    .filter((x) => x.m !== null)
    .sort((a, b) => (b.m?.score ?? 0) - (a.m?.score ?? 0))
    .map((x) => x.text);
}
function expectOrder(query: string, texts: string[], want: string[]): void {
  const got = rankOf(query, texts);
  const same = JSON.stringify(got) === JSON.stringify(want);
  check(same, `order for ${JSON.stringify(query)}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wallList = [
  "Window › Unroll All Palettes",
  "Window › Roll Up All Palettes",
  "Window › Reset Palette Layout",
  "Window › Palettes › Looks",
  "AEC › Space Planning › Create Spaces from Walls…",
  "Round Wall",
  "Wall Join",
  "Wall",
];
expectOrder("wall", wallList, ["Wall", "Wall Join", "Round Wall", "AEC › Space Planning › Create Spaces from Walls…"]);
check(fuzzyMatch("wall", "Window › Unroll All Palettes") === null, "wall does not match Window › Unroll All Palettes");
check(fuzzyMatch("wall", "Window › Palettes › Looks") === null, "wall does not match Window › Palettes › Looks");
expectOrder("rect", ["Remove Edge Cut", "Modify › Convert › Convert to Rectangle", "Rounded Rectangle", "Rectangle"], ["Rectangle", "Rounded Rectangle", "Modify › Convert › Convert to Rectangle", "Remove Edge Cut"]);
expectOrder("edit copy", ["Edit › Copy Attributes", "Edit › Copy"], ["Edit › Copy", "Edit › Copy Attributes"]);
check(JSON.stringify(fuzzyMatch("edit copy", "Edit › Copy")?.ranges) === "[[0,4],[7,11]]", "edit copy highlights Edit and Copy");
check(JSON.stringify(fuzzyMatch("wall", "Round Wall")?.ranges) === "[[6,10]]", "wall highlights the word in Round Wall");
check(JSON.stringify(fuzzyMatch("ro wa", "Round Wall")?.ranges) === "[[0,2],[6,8]]", "ro wa highlights Ro and Wa");
expectOrder("rotate", ["Modify › Rotate Left", "Rotate Left", "Modify › Rotate › Rotate…", "Modify › Rotate", "Rotate"], ["Rotate", "Modify › Rotate", "Modify › Rotate › Rotate…", "Rotate Left", "Modify › Rotate Left"]);
check(fuzzyMatch("dl", "Design Layers") !== null, "dl finds Design Layers");
check(fuzzyMatch("ssm", "Select Similar") !== null, "ssm finds Select Similar");
check(fuzzyMatch("pdf", "File › Export › PDF…") !== null, "pdf finds File › Export › PDF…");
const unrollScore = fuzzyScore("roll", "Unroll");
check(unrollScore !== null && unrollScore >= 3000 && unrollScore < 4000, "roll is a run inside Unroll (tier 3)");
check(fuzzyScore("", "Wall") === 0, "an empty query scores 0");
check((fuzzyScore("wall", "Wall") ?? 0) > (fuzzyScore("wall", "Modify › Wall") ?? 0), "an exact text beats a last part");
check((fuzzyScore("wall", "Modify › Wall") ?? 0) > (fuzzyScore("wall", "Wall Join") ?? 0), "a last part beats a word run");
check((fuzzyScore("wall", "Wall Join") ?? 0) > (fuzzyScore("wall", "Round Wall") ?? 0), "a run at the start beats one inside");
check((fuzzyScore("wall", "Round Wall") ?? 0) > (fuzzyScore("wall", "Unwalled") ?? 0), "a word run beats a run inside a word");
check((fuzzyScore("wall", "Unwalled") ?? 0) > (fuzzyScore("wall", "Walk Along Layers") ?? 0), "a run inside a word beats a scattered match");

// a dotted capital I lower-cases to two units ("i" and a combining dot); the search still lines up with the text, and
// no text throws (it used to read past the end of the text)
check(JSON.stringify(fuzzyMatch("ist", "İstanbul")?.ranges) === "[[0,3]]", "ist finds İstanbul, highlighting İst");
check(JSON.stringify(fuzzyMatch("bul", "Layer İstanbul")?.ranges) === "[[11,14]]", "bul lines up after a dotted capital I");
check(fuzzyMatch("İstanbul", "İstanbul")?.score === fuzzyMatch("wall", "Wall")?.score, "a dotted capital I query matches its own text exactly");
for (const q of ["i", "is", "ist", "l", "ul", "x", "İ", "lay ist", "li"]) {
  for (const t of ["İ", "İİİ", "İstanbul", "Layer İstanbul", "aİb", "İ İ İ", "Wall İ", "İ-İ_İ"]) {
    let threw = false;
    try {
      fuzzyMatch(q, t);
    } catch {
      threw = true;
    }
    check(!threw, `${JSON.stringify(q)} in ${JSON.stringify(t)} does not throw`);
  }
}

finish();
