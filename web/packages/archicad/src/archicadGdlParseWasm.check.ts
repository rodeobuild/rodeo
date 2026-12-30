// Checks archicad.wasm's GDL lexer and parser (the Rust in ../rust/src/gdl: operation 300 lex, 301 parse) against the
// TypeScript (gdl/lexer.ts and gdl/parser.ts), to the bit (differ), and the errors by message. Run from web/:
//   npx tsx packages/archicad/src/archicadGdlParseWasm.check.ts </dev/null
// Made-up scripts (the hand-made ones of gdl/parser.check.ts, the fixes, the limits), every script of every library part
// in the public projects under ARCHICAD_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/pln, recursively; never
// committed) whole, cut short, with one token changed, removed or doubled, from a seeded generator. Times lex and parse
// on the public scripts, module against TypeScript.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { lex } from "./gdl/lexer.ts";
import { parse } from "./gdl/parser.ts";
import { objectsInFile } from "./objects.ts";
import { gsmScript, readLibraryFiles } from "./libparts.ts";
import { wasm } from "./wasm.ts";

// The module is loaded before any comparison: a check that never loads it waits on the TypeScript.
await wasm.use(readFileSync(new URL("../archicad.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("archicad.wasm did not start");

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The result, or the error message, so a TypeScript throw and the module's must match. */
function outcome(f: () => unknown): { value: unknown } | { error: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { error: `trap: ${e.message}` };
    return { error: (e as Error).message };
  }
}

const OPS = { lex: 300, parse: 301 } as const;
let compared = 0;
let errors = 0;
let valid = 0;
let handedOver = 0;
let firstDiff = "";

/** The TypeScript's outcome and the module's for one operation on `text`, to the bit. */
function same(label: string, which: keyof typeof OPS, text: string): void {
  compared++;
  const ts = which === "lex" ? () => lex(text) : () => parse(text);
  const want = outcome(ts);
  if ("error" in want) errors++;
  else valid++;
  let got: { value: unknown } | { error: string };
  try {
    got = { value: wasm.strict(OPS[which], text) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    got = { error: (e as Error).message };
  }
  const d = differ(got, want);
  if (d && !firstDiff) firstDiff = `${label} (${which}): ${d}`;
}

// ---- made-up scripts ---------------------------------------------------------------------------------

const HAND: string[] = [
  // expressions and precedence
  "x = 1 + 2 * 3", "x = 2 * 3 ^ 2", "x = 2 ** 3 ** 2", "x = -2 ^ 2", "x = 10 % 3 * 2", "x = 1 - 2 - 3", "x = a + 1 > b",
  "x = a = b", "x = a # b", "x = NOT a AND b", "x = a & b | c", "x = a OR b AND c", "x = a EXOR b OR c", "x = a @ b",
  "x = (1 + 2) * 3", "x = SIN(x) + cos (0)", 'x = IND(MATERIAL, "x")', "x = a[1][2]", "x = a[1, 2]", "x = d.list[2].x",
  "x = 12 + 1.5 + .5 + 1e-3 + 2.E+5", "x = 1 + +2 - -3", "x = 2^-1", "x = 2^-2^-3", "x = a<=b", "x = a>=b <> c",
  // names, labels, strings
  "my_var = 1\n\"Lbl\": x = \"MixedCase\"", "\"Lbl\": x = 1", "100: x = 1", "IF a THEN 100\n100: x = 1",
  'x = "a!b" ! a comment\ny = 2', "a = 'one'\nb = `two`\nc = “three”\nd = ‘four’",
  "PRISM_{2} 1, 2\nCUTPLANE{2} a\nREVOLVE{4}", "PRISM_{123456789012345} 1", "put a,\n  b,\n  0", "x = 1 +\n  2",
  "if a = 1 |\\\n  b = 2 then x = 3", "x = f(1,\n 2)", "a = 1 : b = 2", "LET x = 3", "a[i, j] = 1\nb[1][2] = 2\nd.key = 3\nd.list[2].x = 4",
  'SET FILL "x"\nset line_type 2\nDEFINE STYLE "s" "Arial", 2, 5, 0\nDEFINE MATERIAL "m" 2, 0.5\nDEL TOP\nDEL nn\nMODEL SOLID\nENDGROUP',
  // control structures
  "IF a THEN\n x = 1\nELSE\n x = 2\nENDIF\ny = 3", "if a then\n if b then\n x = 1\n endif\nendif\ny = 2",
  "IF a THEN PEN 5 ELSE PEN 6", "IF a THEN x = 1 : y = 2", 'IF a GOTO "done"\n"done": x = 1', "if a gosub 200\nend\n200: return",
  "gosub 200\nend\n200: x = 1\nreturn", "FOR i = 1 TO 10 STEP 2\n x = i\nNEXT i\ny = 1", "FOR i = 1 TO 3\nIF a THEN x = 1\nNEXT",
  "WHILE a < 3 DO\n a = a + 1\nENDWHILE\nb = 1", "repeat\n a = a + 1\nuntil a > 3", "do\n a = a + 1\nwhile a < 3",
  "if a then exit 1", "end\nreturn", "IF a THEN\n  x = 1\nELSE y = 2\nz = 3", "IF a THEN\nx = 1\nELSE ENDIF\ny = 2",
  "FOR i = 1 TO 2\nIF a THEN\nx = i\nELSE NEXT\n", "if a then\nelse if b then\nx=1\nelse\nx=2\nendif\n",
  "IF a THEN\nFOR i = 1 TO 2\nx = i\nNEXT\nELSE\nx = 0\nENDIF", "while a do\nwhile b do\nendwhile\nendwhile",
  "IF a THEN 100\n100: x = 1", "1\": x = 2\nGOTO 1\"", "1\" : x = 2\n", "if a Then x = 1 endif",
  // CALL, PARAMETERS, DIM, DICT, PARAGRAPH
  'CALL "m" PARAMETERS ALL a = 1 RETURNED_PARAMETERS r1, r2', 'CALL "m", PARAMETERS a = 1, b = "x"', 'CALL "m", x, y, z',
  'CALL "m" x, y RETURNED_PARAMETERS r\nIF a THEN CALL "m" ELSE CALL "n" 1\nIF a THEN CALL "m" ENDIF', 'CALL "m" RETURNED_PARAMETERS r', 'CALL "m" (1 + 2) * 3, "a"', 'CALL "m" 1 2', 'CALL "m" -1',
  "CALL mname PARAMETERS a = 1", 'CALL "m"', 'PARAMETERS a = 1, b = "x"', "DIM a[], b[3], c[2][4], d[][5]", "DICT d, e",
  "PARAGRAPH p 1, 2\nPEN 3\nSET STYLE \"s\"\n\"text\", x\nENDPARAGRAPH", "PARAGRAPH p\n\"a\" \"b\" ENDPARAGRAPH",
  "PARAGRAPH p\nSET MATERIAL 2\nx, y\n", "PARAGRAPH p\n", "PARAMETERS a = 1, t[n][1] = 2", 'VALUES "x" RANGE(0, ]\nVALUES "y" RANGE[0, )',
  "style nameStyle[k]\n  s[i]\nx = 1", "x = 1\n a[i]", "x = 1\n\"unfinished",
  // lengths
  "x = 1\" + 1 3/4\" + 4'", "x = 3/4\" + 1/6\"\ny = a/4\"", "x = 0'-7.3272\" + 1'-6 1/2\" + 2'-3/4\" + 1'6\"\ny = -367'-5.4488\"\nz = 4' - 1\"",
  "x = 1 3/0\"", "x = 1/0\"", "x = 1234567890123456789012345678901234567890123456789 + 1", "x = 1.5e400", "x = 5 1/2\"",
  // the lexer's errors and joins
  "x = $", "x = ?", "x = \u0001", "x = 😀", 'x = "abc\ny = 1', "x = `a\n", "x = “a”", "x = ‘a’", "x = 1 \\ 2", "x = 1 \\ ! c\n2",
  "x = 1 \\\n\n\n  + 2", "x = \"a\" \"b\"", "x = (1 + 2", "x = [1, 2", "x = ]", "x = 1 +", "x = 1)", "a = 1 ! only a comment",
  "", "\n\n", ": : :", "x = \t  1 　", "x = 1 ` 2",
  // errors the parser reports
  "x = 1\ny = (2 + ", "IF a THEN\nx = 1", "x = 1\nNEXT", 'x = "abc\ny = 1', "NEXT x", "ENDIF", "ELSE x = 1", "UNTIL a",
  "ENDWHILE", "DO x = 1", "PARAGRAPH p", "DIM", "DICT 1", "PARAMETERS 1", "CALL", "x = ", "LET y", "GOTO", "x = a[1", "x = a[1)]",
  "x = a.", "FOR i 1 TO 2\nNEXT", "FOR i = 1 TO 2", "FOR i = 1 TO 2\nNEXT j", "x = f(", "x = f(1 2)", "x = 1 2", "x = a b",
  "IF a THEN\nELSE\nELSE", "IF a x = 1", "x = (((1)", "x y z", "[1]", "(1)", "1 2 3", "a.b.c = 1", "= 1", "x == 1",
  "x = 1 ; 2", "x = 1\n\n\nz = (", "DIM a[1 2]", "PARAMETERS a 1",
];

/** The hand-made expressions, as parser.check.ts's exprOf gives them, and the deeper nests. */
const deep = (n: number): string => `x = ${"(".repeat(n)}1${")".repeat(n)}`;
const deepIf = (n: number): string => `${"IF a THEN ".repeat(n)}x = 1`;
const deepUnary = (n: number): string => `x = ${"-".repeat(n)}1`;
const deepPow = (n: number): string => `x = ${"2^-".repeat(n)}1`;
// the nesting limit (parser.rs NEST_LIMIT: two levels for each parenthesis, one for each statement or sign): deep
// scripts on both sides of it, and far past it, must give the TypeScript's values or be handed to the TypeScript
const extra = [
  deep(3), deep(90), deep(99), deep(100), deep(101), deep(190), deep(300), deep(5000),
  deepIf(3), deepIf(40), deepIf(190), deepIf(199), deepIf(200), deepIf(3000),
  deepUnary(90), deepUnary(199), deepUnary(200), deepUnary(5000), deepPow(90), deepPow(120),
];

for (const text of [...HAND, ...extra]) same(`hand ${JSON.stringify(text.slice(0, 60))}`, "lex", text);
for (const text of [...HAND, ...extra]) same(`hand ${JSON.stringify(text.slice(0, 60))}`, "parse", text);

// ---- the public projects -----------------------------------------------------------------------------

const roots = process.env.ARCHICAD_SAMPLES ? [process.env.ARCHICAD_SAMPLES] : [join(homedir(), "Desktop/openvwx-scratch/version-samples/pln")];

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln|tpl)$/i.test(name)) out.push(p);
  }
  return out.sort();
}

/** Every script section of every library part file in the projects: [label, text]. */
const scripts: [string, string][] = [];
for (const path of roots.flatMap(filesUnder)) {
  const objects = objectsInFile(readFileSync(path), null);
  for (const f of readLibraryFiles(objects).files) {
    if (!f.gsm) continue;
    for (const s of f.gsm.sections) {
      const text = gsmScript(f.bytes, f.gsm, s.name);
      if (text !== null) scripts.push([`${path.split("/").pop()} ${f.fileName} ${s.name}`, text]);
    }
  }
}
console.log(`${scripts.length} scripts in the public projects (${scripts.filter(([, t]) => t.length === 0).length} empty)`);

for (const [label, text] of scripts) {
  same(label, "lex", text);
  same(label, "parse", text);
}

// Seeded mutations: each script cut short twice, one token changed, removed and doubled. Every mutant is read both ways.
let seed = 9911;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const TOKEN = /\w+|\S/gu;
const SUBS = ["(", ")", "[", "]", ",", ":", ".", "=", "+", "-", '"', "'", "`", "“", "\u0001", "😀", "\\", "!", "{2}", '3/4"', "1'-6\"", "NOT", "AND", "ELSE", "ENDIF", "NEXT", "THEN", "DO", "WHILE", "UNTIL", "REPEAT", "PARAMETERS", "RETURNED_PARAMETERS", "PARAGRAPH", "ENDPARAGRAPH", "GOTO", "100:", "x", "2", "**", "<>", "$", "?"];

let mutants = 0;
for (const [label, text] of scripts) {
  const toks = [...text.matchAll(TOKEN)].map((m) => ({ at: m.index ?? 0, tok: m[0] }));
  // cut on code points, so a surrogate pair is never split (a lone surrogate is not text the module can take)
  const cps = Array.from(text);
  const cut = (): string => cps.slice(0, int(cps.length + 1)).join("");
  const mutate: string[] = [cut(), cut()];
  if (toks.length > 0) {
    const pick = (): { at: number; tok: string } => toks[int(toks.length)];
    const replaced = (p: { at: number; tok: string }, with_: string): string => text.slice(0, p.at) + with_ + text.slice(p.at + p.tok.length);
    mutate.push(replaced(pick(), SUBS[int(SUBS.length)]), replaced(pick(), SUBS[int(SUBS.length)]));
    mutate.push(replaced(pick(), ""));
    const d = pick();
    mutate.push(text.slice(0, d.at) + d.tok + " " + d.tok + text.slice(d.at + d.tok.length));
  }
  for (const m of mutate) {
    mutants++;
    same(`${label} mutant`, "lex", m);
    same(`${label} mutant`, "parse", m);
  }
}
console.log(`${mutants} mutants of the public scripts`);

check(compared > 0, `compared ${compared} outcomes: ${valid} read, ${errors} refused with the syntax error as the message; ${HAND.length + extra.length} made-up scripts, ${scripts.length} public scripts, ${mutants} mutants`);
check(firstDiff === "", firstDiff || "the module and the TypeScript give the same tokens and programs, and the same errors, to the bit");
console.log(`  handed to the TypeScript: ${handedOver} (of ${compared} compared)`);

// ---- time: lex and parse on the public scripts, module against TypeScript, warm ----------------------

/** The best of three runs of `run` over every public script, in milliseconds. A script the parser refuses still costs its work. */
function best(run: (text: string) => void): number {
  let b = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    for (const [, text] of scripts) {
      try {
        run(text);
      } catch {
        /* a refused script: its work is counted */
      }
    }
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
const total = scripts.reduce((a, [, t]) => a + t.length, 0);
const lexTs = best((t) => lex(t));
const parseTs = best((t) => parse(t));
const lexRust = best((t) => wasm.strict(OPS.lex, t));
const parseRust = best((t) => wasm.strict(OPS.parse, t));
console.log(`time on the ${scripts.length} public scripts (${total.toLocaleString("en")} characters), best of 3, warm: lex TypeScript ${lexTs.toFixed(1)} ms, module ${lexRust.toFixed(1)} ms; lex + parse TypeScript ${parseTs.toFixed(1)} ms, module ${parseRust.toFixed(1)} ms`);

// the largest public script that reads, and a made-up file of valid scripts: the same timings, best of 3
/** The best of three runs of lex and parse over `texts`, module against TypeScript. */
function timeLexParse(texts: string[]): { lexTs: number; lexRust: number; parseTs: number; parseRust: number } {
  const time = (run: (t: string) => unknown): number => {
    let b = Infinity;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      for (const t of texts) run(t);
      b = Math.min(b, performance.now() - t0);
    }
    return b;
  };
  return { lexTs: time((t) => lex(t)), lexRust: time((t) => wasm.strict(OPS.lex, t)), parseTs: time((t) => parse(t)), parseRust: time((t) => wasm.strict(OPS.parse, t)) };
}
const readable = scripts.map(([, t]) => t).filter((t) => outcome(() => parse(t)).hasOwnProperty("value"));
const largest = readable.reduce((a, b) => (b.length > a.length ? b : a), "");
const made = Array.from({ length: 4000 }, (_, i) => `IF a${i % 7} THEN\n x${i % 50} = (a${i} + ${i}.5) * SIN(b) - 3/4"\nELSE\n y = 2\nENDIF\nDO\n z = z + 1\nWHILE z < ${i}`).join("\n");
for (const [what, texts] of [
  [`the largest public script that reads (${largest.length.toLocaleString("en")} characters)`, [largest]],
  [`a made-up file of ${made.length.toLocaleString("en")} characters`, [made]],
] as [string, string[]][]) {
  const r = timeLexParse(texts);
  console.log(`time on ${what}, best of 3, warm: lex TypeScript ${r.lexTs.toFixed(1)} ms, module ${r.lexRust.toFixed(1)} ms; lex + parse TypeScript ${r.parseTs.toFixed(1)} ms, module ${r.parseRust.toFixed(1)} ms`);
}
check(outcome(() => parse(made)).hasOwnProperty("value"), "the made-up file reads");
check(wasm.inUse(), "archicad.wasm is in use after the run");

console.log(failures === 0 ? "archicadGdlParseWasm: all checks pass" : `archicadGdlParseWasm: ${failures} failed`);
if (failures) process.exitCode = 1;
