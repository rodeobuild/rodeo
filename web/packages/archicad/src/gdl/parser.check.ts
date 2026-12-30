// Checks for the GDL parser: hand-made scripts whose instructions are compared exactly, then every
// real script of the public sample projects (skipped when the folder is not there). Run with
// `npx tsx packages/archicad/src/gdl/parser.check.ts` from web/.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { GdlSyntaxError, type Expr, type Ins, type LValue, type Program } from "./ast";
import { parse } from "./parser";

let failures = 0;
let passes = 0;
function eq(name: string, got: unknown, want: unknown): void {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) {
    passes++;
    console.log(`ok ${name}`);
  } else {
    failures++;
    console.log(`FAIL ${name}\n     want ${w}\n     got  ${g}`);
  }
}

function ex(e: Expr): string {
  switch (e.k) {
    case "num":
      return String(e.v);
    case "str":
      return JSON.stringify(e.v);
    case "ref":
      return lv(e.ref);
    case "un":
      return `(${e.op} ${ex(e.e)})`;
    case "bin":
      return `(${ex(e.a)} ${e.op} ${ex(e.b)})`;
    case "fn":
      return `${e.name}(${e.args.map(ex).join(", ")})`;
  }
}
function lv(l: LValue): string {
  return l.name + l.path.map((a) => ("key" in a ? "." + a.key : "[" + a.idx.map(ex).join(", ") + "]")).join("");
}
/** One instruction as a short string, for comparing whole scripts. */
function dump(i: Ins): string {
  switch (i.op) {
    case "assign":
      return `${lv(i.target)} := ${ex(i.value)}`;
    case "jump":
      return `jump ${i.to}`;
    case "jumpIfNot":
      return `ifnot ${ex(i.cond)} -> ${i.to}`;
    case "goto":
      return `goto ${ex(i.label)}`;
    case "gosub":
      return `gosub ${ex(i.label)}`;
    case "return":
      return "return";
    case "for":
      return `for ${lv(i.v)} = ${ex(i.from)} to ${ex(i.to)}${i.step ? " step " + ex(i.step) : ""} exit ${i.exit}`;
    case "next":
      return `next loop ${i.loop}`;
    case "end":
      return `end ${i.values.map(ex).join(", ")}`.trimEnd();
    case "cmd":
      return `${i.name}(${i.args.map(ex).join(", ")})`;
    case "call":
      return `call ${ex(i.macro)} all=${i.all} named[${i.named.map((n) => n.name + "=" + ex(n.value)).join(", ")}] pos[${i.positional.map(ex).join(", ")}] returned[${i.returned.map(lv).join(", ")}]`;
    case "parameters":
      return `parameters ${i.items.map((n) => n.name + "=" + ex(n.value)).join(", ")}`;
    case "dim":
      return `dim ${i.items.map((d) => d.name + d.dims.map((x) => "[" + ex(x) + "]").join("")).join(", ")}`;
    case "dict":
      return `dict ${i.names.join(", ")}`;
  }
}
const dumpAll = (p: Program): string[] => p.ins.map((i, n) => `${n} ${dump(i)}`);

/** The expression of the first assignment in a one-statement script. */
function exprOf(src: string): string {
  const p = parse(`x = ${src}`);
  const i = p.ins[0];
  if (i.op !== "assign") throw new Error("not an assignment");
  return ex(i.value);
}

function throws(src: string): GdlSyntaxError | null {
  try {
    parse(src);
    return null;
  } catch (e) {
    return e instanceof GdlSyntaxError ? e : null;
  }
}

// ---- expressions and precedence ----
eq("precedence * over +", exprOf("1 + 2 * 3"), "(1 + (2 * 3))");
eq("power over *", exprOf("2 * 3 ^ 2"), "(2 * (3 ^ 2))");
eq("** is power, right associative", exprOf("2 ** 3 ** 2"), "(2 ^ (3 ^ 2))");
eq("^ binds tighter than unary minus, as in arithmetic", exprOf("-2 ^ 2"), "(- (2 ^ 2))");
eq("% and MOD are the same level, left to right", exprOf("10 % 3 * 2"), "((10 MOD 3) * 2)");
eq("subtraction left associative", exprOf("1 - 2 - 3"), "((1 - 2) - 3)");
eq("comparison below +", exprOf("a + 1 > b"), "((A + 1) > B)");
eq("= inside an expression is a comparison", exprOf("a = b"), "(A = B)");
eq("# is <>", exprOf("a # b"), "(A <> B)");
eq("NOT tighter than AND", exprOf("NOT a AND b"), "((NOT A) AND B)");
eq("& is AND, | is OR", exprOf("a & b | c"), "((A AND B) OR C)");
eq("AND over OR", exprOf("a OR b AND c"), "(A OR (B AND C))");
eq("EXOR lowest", exprOf("a EXOR b OR c"), "(A EXOR (B OR C))");
eq("@ is EXOR", exprOf("a @ b"), "(A EXOR B)");
eq("parentheses", exprOf("(1 + 2) * 3"), "((1 + 2) * 3)");
eq("function call, a space before the bracket", exprOf("SIN(x) + cos (0)"), "(SIN(X) + COS(0))");
eq("bare word argument is a ref", exprOf('IND(MATERIAL, "x")'), 'IND(MATERIAL, "x")');
eq("a[i][j]", exprOf("a[1][2]"), "A[1][2]");
eq("a[i, j] is one access", exprOf("a[1, 2]"), "A[1, 2]");
eq("dictionary path", exprOf("d.list[2].x"), "D.LIST[2].X");
eq("numbers 12, 1.5, .5, 1e-3, 2.E+5", exprOf("12 + 1.5 + .5 + 1e-3 + 2.E+5"), "((((12 + 1.5) + 0.5) + 0.001) + 200000)");

// ---- statements and lexing ----
eq("names upper-cased", dumpAll(parse('my_var = 1\n"Lbl": x = "MixedCase"')), ["0 MY_VAR := 1", '1 X := "MixedCase"']);
eq("string labels keep their case", parse('"Lbl": x = 1').labels.get("Lbl"), 0);
eq("numeric labels by their number", parse("100: x = 1").labels.get("100"), 0);
eq("comment after code; ! inside a string is kept", dumpAll(parse('x = "a!b" ! a comment\ny = 2')), ['0 X := "a!b"', "1 Y := 2"]);
eq("single, backtick and typographic quotes", dumpAll(parse("a = 'one'\nb = `two`\nc = “three”\nd = ‘four’")), [
  '0 A := "one"',
  '1 B := "two"',
  '2 C := "three"',
  '3 D := "four"',
]);
eq("version suffix kept", dumpAll(parse("PRISM_{2} 1, 2\nCUTPLANE{2} a\nREVOLVE{4}")), ["0 PRISM_{2}(1, 2)", "1 CUTPLANE{2}(A)", "2 REVOLVE{4}()"]);
eq("comma continuation", dumpAll(parse("put a,\n  b,\n  0")), ["0 PUT(A, B, 0)"]);
eq("operator continuation", dumpAll(parse("x = 1 +\n  2")), ["0 X := (1 + 2)"]);
eq("backslash continuation", dumpAll(parse("if a = 1 |\\\n  b = 2 then x = 3")), ["0 ifnot ((A = 1) OR (B = 2)) -> 2", "1 X := 3"]);
eq("open bracket continuation", dumpAll(parse("x = f(1,\n 2)")), ["0 X := F(1, 2)"]);
eq("colon separates statements", dumpAll(parse("a = 1 : b = 2")), ["0 A := 1", "1 B := 2"]);
eq("LET", dumpAll(parse("LET x = 3")), ["0 X := 3"]);
eq("array and dictionary assignment", dumpAll(parse("a[i, j] = 1\nb[1][2] = 2\nd.key = 3\nd.list[2].x = 4")), [
  "0 A[I, J] := 1",
  "1 B[1][2] := 2",
  "2 D.KEY := 3",
  "3 D.LIST[2].X := 4",
]);
eq("two-word commands; DEL with an expression stays one word", dumpAll(parse('SET FILL "x"\nset line_type 2\nDEFINE STYLE "s" "Arial", 2, 5, 0\nDEFINE MATERIAL "m" 2, 0.5\nDEL TOP\nDEL nn\nMODEL SOLID\nENDGROUP')), [
  '0 SET FILL("x")',
  "1 SET LINE_TYPE(2)",
  '2 DEFINE STYLE("s", "Arial", 2, 5, 0)',
  '3 DEFINE MATERIAL("m", 2, 0.5)',
  "4 DEL TOP()",
  "5 DEL(NN)",
  "6 MODEL(SOLID)",
  "7 ENDGROUP()",
]);

// ---- control structures ----
eq("IF block with ELSE", dumpAll(parse("IF a THEN\n x = 1\nELSE\n x = 2\nENDIF\ny = 3")), [
  "0 ifnot A -> 3",
  "1 X := 1",
  "2 jump 4",
  "3 X := 2",
  "4 Y := 3",
]);
eq("nested IF blocks without ELSE", dumpAll(parse("if a then\n if b then\n x = 1\n endif\nendif\ny = 2")), [
  "0 ifnot A -> 3",
  "1 ifnot B -> 3",
  "2 X := 1",
  "3 Y := 2",
]);
eq("one-line IF with ELSE", dumpAll(parse("IF a THEN PEN 5 ELSE PEN 6")), ["0 ifnot A -> 3", "1 PEN(5)", "2 jump 4", "3 PEN(6)"]);
eq("one-line IF: a colon after the body is outside the IF", dumpAll(parse("IF a THEN x = 1 : y = 2")), ["0 ifnot A -> 2", "1 X := 1", "2 Y := 2"]);
eq("IF THEN label is a GOTO", dumpAll(parse("IF a THEN 100\n100: x = 1")), ["0 ifnot A -> 2", "1 goto 100", "2 X := 1"]);
eq("labels map to their instruction", [...parse("IF a THEN 100\n100: x = 1").labels.entries()], [["100", 2]]);
eq("IF GOTO a string label", dumpAll(parse('IF a GOTO "done"\n"done": x = 1')), ['0 ifnot A -> 2', '1 goto "done"', "2 X := 1"]);
eq("IF GOSUB", dumpAll(parse("if a gosub 200\nend\n200: return")), ["0 ifnot A -> 2", "1 gosub 200", "2 end", "3 return"]);
eq("GOSUB into a subroutine after END", (() => {
  const p = parse("gosub 200\nend\n200: x = 1\nreturn");
  return { label: p.labels.get("200"), ins: dumpAll(p) };
})(), { label: 2, ins: ["0 gosub 200", "1 end", "2 X := 1", "3 return"] });
eq("FOR and NEXT", dumpAll(parse("FOR i = 1 TO 10 STEP 2\n x = i\nNEXT i\ny = 1")), [
  "0 for I = 1 to 10 step 2 exit 3",
  "1 X := I",
  "2 next loop 0",
  "3 Y := 1",
]);
eq("FOR with an IF inside: exit is after the NEXT", (() => {
  const p = parse("FOR i = 1 TO 3\nIF a THEN x = 1\nNEXT");
  return { exit: p.ins[0].op === "for" ? p.ins[0].exit : -1, ins: dumpAll(p) };
})(), { exit: 4, ins: ["0 for I = 1 to 3 exit 4", "1 ifnot A -> 3", "2 X := 1", "3 next loop 0"] });
eq("WHILE ... DO ... ENDWHILE", dumpAll(parse("WHILE a < 3 DO\n a = a + 1\nENDWHILE\nb = 1")), [
  "0 ifnot (A < 3) -> 3",
  "1 A := (A + 1)",
  "2 jump 0",
  "3 B := 1",
]);
eq("REPEAT ... UNTIL", dumpAll(parse("repeat\n a = a + 1\nuntil a > 3")), ["0 A := (A + 1)", "1 ifnot (A > 3) -> 0"]);
eq("DO ... WHILE", dumpAll(parse("do\n a = a + 1\nwhile a < 3")), ["0 A := (A + 1)", "1 ifnot (A < 3) -> 3", "2 jump 0"]);
eq("EXIT with a value", dumpAll(parse("if a then exit 1")), ["0 ifnot A -> 2", "1 end 1"]);
eq("END and RETURN", dumpAll(parse("end\nreturn")), ["0 end", "1 return"]);

// ---- CALL, PARAMETERS, DIM, DICT ----
eq("CALL with ALL and returned parameters", dumpAll(parse('CALL "m" PARAMETERS ALL a = 1 RETURNED_PARAMETERS r1, r2')), [
  '0 call "m" all=true named[A=1] pos[] returned[R1, R2]',
]);
eq("CALL with a comma before PARAMETERS", dumpAll(parse('CALL "m", PARAMETERS a = 1, b = "x"')), [
  '0 call "m" all=false named[A=1, B="x"] pos[] returned[]',
]);
eq("CALL positional form without a comma", dumpAll(parse('CALL "m" x, y RETURNED_PARAMETERS r\nIF a THEN CALL "m" ELSE CALL "n" 1\n')), [
  '0 call "m" all=false named[] pos[X, Y] returned[R]',
  "1 ifnot A -> 4",
  '2 call "m" all=false named[] pos[] returned[]',
  "3 jump 5",
  '4 call "n" all=false named[] pos[1] returned[]',
]);
eq("CALL old positional form", dumpAll(parse('CALL "m", x, y, z')), ['0 call "m" all=false named[] pos[X, Y, Z] returned[]']);
eq("CALL with the macro named by a variable", dumpAll(parse("CALL mname PARAMETERS a = 1")), ["0 call MNAME all=false named[A=1] pos[] returned[]"]);
eq("CALL with no arguments", dumpAll(parse('CALL "m"')), ['0 call "m" all=false named[] pos[] returned[]']);
eq("PARAMETERS", dumpAll(parse('PARAMETERS a = 1, b = "x"')), ['0 parameters A=1, B="x"']);
eq("DIM with empty and sized brackets", dumpAll(parse("DIM a[], b[3], c[2][4], d[][5]")), ["0 dim A[0], B[3], C[2][4], D[0][5]"]);
eq("DICT", dumpAll(parse("DICT d, e")), ["0 dict D, E"]);

// ---- errors ----
eq("error names the line of the broken statement", throws("x = 1\ny = (2 + ")?.line, 2);
eq("an IF block never closed is an error", throws("IF a THEN\nx = 1")?.line, 1);
eq("NEXT without FOR is an error", throws("x = 1\nNEXT")?.line, 2);
eq("unclosed string is an error", throws('x = "abc\ny = 1')?.line, 1);

// ---- forms the real scripts use ----
function nums(e: Expr): number[] {
  switch (e.k) {
    case "num":
      return [e.v];
    case "un":
      return nums(e.e);
    case "bin":
      return [...nums(e.a), ...nums(e.b)];
    case "fn":
      return e.args.flatMap(nums);
    default:
      return [];
  }
}
{
  // 1" is 0.0254 m, 1 3/4" is 1.75 inches, 4' is 4 feet: the scripts' lengths in metres
  const p = parse("x = 1\" + 1 3/4\" + 4'");
  const i = p.ins[0];
  eq("inch, mixed-inch and foot marks become metres", i.op === "assign" ? nums(i.value).map((v) => +v.toFixed(9)) : [], [0.0254, 0.04445, 1.2192]);
}
{
  // 3/4" is three quarters of an inch (Graphisoft's cooktop sizes its knobs so), not 3 over 4 inches;
  // a name over an inch length stays a division
  const p = parse("x = 3/4\" + 1/6\"\ny = a/4\"");
  const x = p.ins[0];
  eq("a fraction with an inch mark is a fraction of an inch", x.op === "assign" ? nums(x.value).map((v) => +v.toFixed(9)) : [], [0.01905, 0.004233333]);
  eq("a name over an inch length is a division", dumpAll(p).slice(1), ["1 Y := (A / 0.1016)"]);
}
{
  // feet and inches in one length, the dash a joiner not a minus (Apple's iMac 23 stand: 0'-7.3272" is +7.3272 in);
  // a minus in front takes the whole length, and 4' - 1" with spaces stays a subtraction
  const p = parse("x = 0'-7.3272\" + 1'-6 1/2\" + 2'-3/4\" + 1'6\"\ny = -367'-5.4488\"\nz = 4' - 1\"");
  const x = p.ins[0];
  eq("feet-and-inches lengths are one number", x.op === "assign" ? nums(x.value).map((v) => +v.toFixed(9)) : [], [0.18611088, 0.4699, 0.62865, 0.4572]);
  eq("a minus before a feet-and-inches length takes all of it", dumpAll(p).slice(1, 2), ["1 Y := (- 111.99999952)"]);
  eq("a spaced minus between feet and inches is a subtraction", dumpAll(p).slice(2), ["2 Z := (1.2192 - 0.0254)"]);
}
eq("a backslash joins the line past a blank line", dumpAll(parse("if a = 1 |\\\n\n  b = 2 then x = 3")), ["0 ifnot ((A = 1) OR (B = 2)) -> 2", "1 X := 3"]);
eq("PARAMETERS with an indexed target: plain names set parameters, elements are assigned", dumpAll(parse("PARAMETERS a = 1, t[n][1] = 2")), [
  "0 parameters A=1",
  "1 T[N][1] := 2",
]);
eq("interval brackets close with either bracket", dumpAll(parse('VALUES "x" RANGE(0, ]\nVALUES "y" RANGE[0, )')), [
  '0 VALUES("x", RANGE(0, ""))',
  '1 VALUES("y", RANGE[0, ""])',
]);
eq("ELSE with a statement after it on the line completes its IF", dumpAll(parse("if a then\n  x = 1\nelse y = 2\nz = 3")), [
  "0 ifnot A -> 3",
  "1 X := 1",
  "2 jump 4",
  "3 Y := 2",
  "4 Z := 3",
]);
eq("a value alone on the line after a command is its last argument", dumpAll(parse("style nameStyle[k]\n  s[i]\nx = 1")), ["0 STYLE(NAMESTYLE[K], S[I])", "1 X := 1"]);
eq("a value alone with no command before it is a statement with an empty name", dumpAll(parse("x = 1\n a[i]")), ["0 X := 1", "1 (A[I])"]);

// ---- the real scripts ----
const CORPUS = process.env.GDL_CORPUS ?? "";
const SECTIONS = ["1DSC", "2DSC", "3DSC", "PRSC"];

function findScripts(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) findScripts(p, out);
    else if (name.endsWith(".gdl")) out.push(p);
  }
}

if (!existsSync(CORPUS)) {
  console.log("skip corpus: set GDL_CORPUS to a folder of extracted sample-project scripts (see README.md)");
} else {
  const files: string[] = [];
  for (const project of readdirSync(CORPUS)) {
    const lib = join(CORPUS, project, "lib");
    if (existsSync(lib)) findScripts(lib, files);
  }
  const totals = new Map<string, { total: number; binary: number; parsed: number; failed: number }>();
  const causes = new Map<string, { count: number; examples: string[] }>();
  let badJumps = 0;
  for (const s of SECTIONS) totals.set(s, { total: 0, binary: 0, parsed: 0, failed: 0 });
  for (const file of files) {
    const m = /\.(1DSC|2DSC|3DSC|PRSC)\.gdl$/.exec(file);
    if (!m) continue;
    const row = totals.get(m[1])!;
    row.total++;
    const text = readFileSync(file, "utf8");
    // a few sample scripts are encrypted or damaged: their bytes are not text, so they are not GDL to read
    if (text.includes("\0") || text.includes("�")) {
      row.binary++;
      continue;
    }
    try {
      const p = parse(text);
      row.parsed++;
      const n = p.ins.length;
      p.ins.forEach((ins, idx) => {
        if ((ins.op === "jump" || ins.op === "jumpIfNot") && (ins.to < 0 || ins.to > n)) badJumps++;
        if (ins.op === "for" && (ins.exit <= idx || ins.exit > n || p.ins[ins.exit - 1]?.op !== "next" || (p.ins[ins.exit - 1] as { loop: number }).loop !== idx)) badJumps++;
        if (ins.op === "next" && (ins.loop < 0 || ins.loop >= idx || p.ins[ins.loop]?.op !== "for")) badJumps++;
      });
    } catch (e) {
      row.failed++;
      const msg = e instanceof GdlSyntaxError ? e.message.replace(/^line \d+: /, "") : String(e);
      const key = msg.replace(/'[^']*'/g, "'…'").replace(/"[^"]*"/g, '"…"').replace(/\d+/g, "N");
      const line = e instanceof GdlSyntaxError ? e.line : 0;
      const c = causes.get(key) ?? { count: 0, examples: [] };
      c.count++;
      if (c.examples.length < 3) c.examples.push(`${file.split("/").slice(-1)[0]}:${line}: ${text.split("\n")[line - 1]?.trim().slice(0, 120) ?? ""}`);
      causes.set(key, c);
    }
  }
  console.log("\ncorpus (" + files.length + " .gdl files; the binary ones are not text and are counted apart):");
  for (const [s, r] of totals) console.log(`  ${s}: parsed ${r.parsed} / ${r.total - r.binary} text (${r.binary} binary, not GDL text, skipped)${r.failed ? `, ${r.failed} failed` : ""}`);
  if (causes.size) {
    console.log("  failures by cause:");
    for (const [k, v] of [...causes].sort((a, b) => b[1].count - a[1].count)) {
      console.log(`    ${v.count}x ${k}`);
      for (const ex of v.examples) console.log(`        ${ex}`);
    }
  }
  const failedTotal = [...totals.values()].reduce((a, r) => a + r.failed, 0);
  eq("corpus: every jump in range, every FOR has its NEXT, every NEXT its FOR", badJumps, 0);
  eq("corpus: 1DSC, 2DSC, 3DSC, PRSC all parse", failedTotal, 0);
}

console.log(failures === 0 ? `all passed (${passes})` : `${failures} failed, ${passes} passed`);
if (failures) process.exitCode = 1;
