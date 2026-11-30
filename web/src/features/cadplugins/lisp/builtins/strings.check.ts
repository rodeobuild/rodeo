// Checks for the strings family: string functions, rtos, angtos, distof, angtof, cvunit and wcmatch.
// Each case is a small AutoLISP program and the prin1 of what it returns (or "ERROR" for a raised error).
// Run from web/: npx tsx src/features/cadplugins/lisp/builtins/strings.check.ts

import { done, kit, ok, same, type Kit } from "../checkKit.ts";

/** The variables the strings depend on, at the values the checks expect unless a kit overrides them. */
const VAR_DEFAULTS: Record<string, string> = {
  DIMZIN: "0",
  LUNITS: "2",
  LUPREC: "4",
  AUNITS: "0",
  AUPREC: "0",
  ANGBASE: "0",
  ANGDIR: "0",
};

/** A kit with the system variables set first (setvar), so no drawing default applies: the defaults above, plus `vars`. */
async function withVars(vars: Record<string, string>): Promise<Kit> {
  const k = kit();
  for (const [name, expr] of Object.entries({ ...VAR_DEFAULTS, ...vars })) {
    const got = await k.run(`(setvar "${name}" ${expr})`);
    ok(!got.startsWith("ERROR"), `setvar ${name} ${expr} (${got})`);
  }
  return k;
}

async function expectAll(k: Kit, cases: readonly (readonly [string, string])[]): Promise<void> {
  for (const [src, want] of cases) same(await k.run(src), want, src);
}

async function expectErrors(k: Kit, srcs: readonly string[]): Promise<void> {
  for (const src of srcs) ok((await k.run(src)).startsWith("ERROR: "), `an error is raised: ${src}`);
}

const k = await withVars({});

// Strings.
await expectAll(k, [
  ["(strcat)", '""'],
  ['(strcat "a" "bc" "")', '"abc"'],
  ['(strcat "x")', '"x"'],
  ["(strlen)", "0"],
  ['(strlen "ab" "cde")', "5"],
  ['(strlen "")', "0"],
  ['(substr "hello" 2 3)', '"ell"'],
  ['(substr "hello" 3)', '"llo"'],
  ['(substr "hello" 5)', '"o"'],
  ['(substr "hello" 6)', '""'],
  ['(substr "hello" 9 2)', '""'],
  ['(substr "hello" 1 0)', '""'],
  ['(substr "hello" 4 99)', '"lo"'],
  ['(substr "" 1)', '""'],
  ['(substr "hello" 1 5)', '"hello"'],
  ['(strcase "Hello World")', '"HELLO WORLD"'],
  ['(strcase "Hello World" T)', '"hello world"'],
  ['(strcase "abc" nil)', '"ABC"'],
  ['(xstrcase "abc")', '"ABC"'],
  ['(xstrcase "ABC" T)', '"abc"'],
  ['(ascii "A")', "65"],
  ['(ascii "")', "0"],
  ['(chr 66)', '"B"'],
  ["(itoa 42)", '"42"'],
  ["(itoa -7)", '"-7"'],
  ['(atoi "42")', "42"],
  ['(atoi "  -17abc")', "-17"],
  ['(atoi "3.9")', "3"],
  ['(atoi "abc")', "0"],
  ['(atoi "")', "0"],
  ['(atoi "+5")', "5"],
  ['(atof "3.5")', "3.5"],
  ['(atof "1e3")', "1000.0"],
  ['(atof "2.5kg")', "2.5"],
  ['(atof "abc")', "0.0"],
  ['(atof "-.5")', "-0.5"],
  ['(atof "1.")', "1.0"],
  ['(atof "1.2.3")', "1.2"],
  ['(atof "  7")', "7.0"],
  ['(vl-string-search "lo" "hello" 0)', "3"],
  ['(vl-string-search "l" "hello" 3)', "3"],
  ['(vl-string-search "l" "hello" 4)', "nil"],
  ['(vl-string-search "x" "hello")', "nil"],
  ['(vl-string-search "" "hello")', "0"],
  ['(vl-string-subst "x" "l" "hello")', '"hexlo"'],
  ['(vl-string-subst "x" "l" "hello" 3)', '"helxo"'],
  ['(vl-string-subst "x" "z" "hello")', '"hello"'],
  ['(vl-string-subst "XY" "ll" "hello")', '"heXYo"'],
  ['(vl-string-trim " " "  hi  ")', '"hi"'],
  ['(vl-string-left-trim " " "  hi  ")', '"hi  "'],
  ['(vl-string-right-trim " " "  hi  ")', '"  hi"'],
  ['(vl-string-trim "ab" "abcaba")', '"c"'],
  ['(vl-string-trim " " "   ")', '""'],
  ['(vl-string-trim "" "  x ")', '"  x "'],
  ["(vl-string-position 32 \"a b c\")", "1"],
  ["(vl-string-position 32 \"a b c\" 2)", "3"],
  ["(vl-string-position 32 \"a b c\" 0 T)", "3"],
  ['(vl-string-position 120 "abc")', "nil"],
  ['(vl-string-position 97 "banana" 1 T)', "5"],
  ['(vl-string-position 97 "banana" 6)', "nil"],
  ['(vl-string-translate "ab" "xy" "abcab")', '"xycxy"'],
  ['(vl-string-translate "ab" "xy" "")', '""'],
  ['(vl-string-elt "ABC" 1)', "66"],
  ['(vl-string-elt "abc" 0)', "97"],
  ['(vl-string-mismatch "abc" "abd")', "2"],
  ['(vl-string-mismatch "abc" "abc")', "3"],
  ['(vl-string-mismatch "ab" "abc")', "2"],
  ['(vl-string-mismatch "xabc" "yabc" 1 1)', "4"],
  ['(vl-string-mismatch "Abc" "abc")', "0"],
  ["(vl-princ-to-string 1.5)", '"1.5"'],
  ['(vl-princ-to-string "hi")', '"hi"'],
  ['(vl-prin1-to-string "hi")', '"\\"hi\\""'],
  ['(strlen (vl-princ-to-string \'(1 "a")))', "5"],
  ['(strlen (vl-prin1-to-string \'(1 "a")))', "7"],
]);
await expectErrors(k, [
  '(strlen 5)',
  '(strcat "a" 1)',
  '(substr "hello" 0 1)',
  '(substr "hello" 2 -1)',
  '(substr "hello")',
  '(chr 300)',
  '(itoa 2.5)',
  '(vl-string-search "l" "hello" -1)',
  '(vl-string-translate "abc" "x" "a")',
  '(vl-string-elt "ABC" 5)',
]);

// wcmatch: every special character, alternatives, escapes and sets. Case-sensitive.
await expectAll(k, [
  ['(wcmatch "abc" "abc")', "T"],
  ['(wcmatch "abd" "abc")', "nil"],
  ['(wcmatch "abc" "a*")', "T"],
  ['(wcmatch "" "*")', "T"],
  ['(wcmatch "" "")', "T"],
  ['(wcmatch "ab" "a")', "nil"],
  ['(wcmatch "abc" "a?c")', "T"],
  ['(wcmatch "ac" "a?c")', "nil"],
  ['(wcmatch "a1" "a#")', "T"],
  ['(wcmatch "ax" "a#")', "nil"],
  ['(wcmatch "aX" "a@")', "T"],
  ['(wcmatch "a1" "a@")', "nil"],
  ['(wcmatch "a-b" "a.b")', "T"],
  ['(wcmatch "a_b" "a.b")', "T"],
  ['(wcmatch "ab" "a.b")', "nil"],
  ['(wcmatch "b" "[abc]")', "T"],
  ['(wcmatch "d" "[abc]")', "nil"],
  ['(wcmatch "d" "[~abc]")', "T"],
  ['(wcmatch "a" "[~abc]")', "nil"],
  ['(wcmatch "m" "[a-z]")', "T"],
  ['(wcmatch "M" "[a-z]")', "nil"],
  ['(wcmatch "5" "[a-z0-9]")', "T"],
  ['(wcmatch "_" "[a-z0-9]")', "nil"],
  ['(wcmatch "-" "[a-]")', "T"],
  ['(wcmatch "x" "[a-]")', "nil"],
  ['(wcmatch "a" "[a-]")', "T"],
  ['(wcmatch "." "[.]")', "T"],
  ['(wcmatch "a" "[.]")', "nil"],
  ['(wcmatch "x" "[,x]")', "T"],
  ['(wcmatch "a,b" "a`,b")', "T"],
  ['(wcmatch "a" "a,b")', "T"],
  ['(wcmatch "b" "a,b")', "T"],
  ['(wcmatch "c" "a,b")', "nil"],
  ['(wcmatch "a*" "a`*")', "T"],
  ['(wcmatch "ab" "a`*")', "nil"],
  ['(wcmatch "a?" "a`?")', "T"],
  ['(wcmatch "ab" "a`?")', "nil"],
  ['(wcmatch "a#" "a`#")', "T"],
  ['(wcmatch "a1" "a`#")', "nil"],
  ['(wcmatch "a." "a`.")', "T"],
  ['(wcmatch "ab" "a`.")', "nil"],
  ['(wcmatch "a[" "a`[")', "T"],
  ['(wcmatch "a`" "a``")', "T"],
  ['(wcmatch "abc" "~a*")', "nil"],
  ['(wcmatch "xyz" "~a*")', "T"],
  ['(wcmatch "[a" "[a")', "T"],
  ['(wcmatch "a" "[a")', "nil"],
  ['(wcmatch "file.dwg" "*.dwg")', "T"],
  ['(wcmatch "FILE.DWG" "*.dwg")', "nil"],
  ['(wcmatch "file.dwg" "*.dwg,*.dxf")', "T"],
  ['(wcmatch "file.txt" "*.dwg,*.dxf")', "nil"],
  ['(wcmatch "sub.dwg" "[~a]*.dwg")', "T"],
  ['(wcmatch "aXb" "a?b")', "T"],
  ['(wcmatch "ab" "a?b")', "nil"],
  ['(wcmatch "a1b2" "a#b#")', "T"],
  ['(wcmatch "a1b" "a#b#")', "nil"],
]);
await expectErrors(k, ['(wcmatch "a" "[z-a]")']);

// rtos with DIMZIN bit 8 clear (trailing zeros kept, the default), in each mode.
await expectAll(k, [
  ["(rtos 1.5 2 4)", '"1.5000"'],
  ["(rtos 1.5 2 0)", '"2"'],
  ["(rtos 2.5 2 0)", '"3"'],
  ["(rtos -1.25 2 1)", '"-1.3"'],
  ["(rtos 0.5 2 2)", '"0.50"'],
  ["(rtos -0.001 2 2)", '"0.00"'],
  ["(rtos 1234.5678 2 2)", '"1234.57"'],
  ["(rtos 0 2 3)", '"0.000"'],
  ["(rtos 12 2 0)", '"12"'],
  ["(rtos 1.5)", '"1.5000"'],
  ["(rtos 1.5 2)", '"1.5000"'],
  ["(rtos 1.5 2 12)", '"1.50000000"'],
  ["(rtos 1.5 1 2)", '"1.50E+00"'],
  ["(rtos 1234.5 1 2)", '"1.23E+03"'],
  ["(rtos 0.0002 1 2)", '"2.00E-04"'],
  ["(rtos 0 1 2)", '"0.00E+00"'],
  ["(rtos -150 1 1)", '"-1.5E+02"'],
  ["(rtos 1000000 1 0)", '"1E+06"'],
  ["(rtos 12.5 3 2)", '"1\'-0.50\\""'],
  ["(rtos 18 3 2)", '"1\'-6.00\\""'],
  ["(rtos 6 3 1)", '"0\'-6.0\\""'],
  ["(rtos 0 3 2)", '"0\'-0.00\\""'],
  ["(rtos -18.5 3 1)", '"-1\'-6.5\\""'],
  ["(rtos 11.999 3 2)", '"1\'-0.00\\""'],
  ["(rtos 12.5 4 2)", '"1\'-0 1/2\\""'],
  ["(rtos 18 4 0)", '"1\'-6\\""'],
  ["(rtos 18.75 4 4)", '"1\'-6 3/4\\""'],
  ["(rtos 0.5 4 2)", '"0\'-0 1/2\\""'],
  ["(rtos 0 4 4)", '"0\'-0\\""'],
  ["(rtos 1.5 5 1)", '"1 1/2"'],
  ["(rtos 0.5 5 2)", '"1/2"'],
  ["(rtos 2 5 4)", '"2"'],
  ["(rtos 1.3 5 0)", '"1"'],
  ["(rtos 2.75 5 2)", '"2 3/4"'],
  ["(rtos -1.25 5 2)", '"-1 1/4"'],
  ["(rtos 0 5 4)", '"0"'],
]);
await expectErrors(k, ["(rtos 1.5 6 2)", '(rtos "x")', "(rtos 1.5 2 3 4)"]);

// rtos with DIMZIN bit 8 set: trailing zeros are dropped.
const dz8 = await withVars({ DIMZIN: "8" });
await expectAll(dz8, [
  ["(rtos 1.5 2 4)", '"1.5"'],
  ["(rtos 2 2 3)", '"2"'],
  ["(rtos 1.25 2 3)", '"1.25"'],
  ["(rtos 0 2 2)", '"0"'],
  ["(rtos 1.5 1 2)", '"1.5E+00"'],
  ["(rtos 18 3 2)", '"1\'-6\\""'],
  ["(rtos 18.5 3 2)", '"1\'-6.5\\""'],
  ["(rtos 12.5 3 2)", '"1\'-0.5\\""'],
  ["(rtos 12.5 4 2)", '"1\'-0 1/2\\""'],
  ["(rtos 1.5 5 1)", '"1 1/2"'],
]);
// DIMZIN with bit 8 clear in other bits: still keeps zeros; bits 8 and 16 together drop them.
await expectAll(await withVars({ DIMZIN: "16" }), [["(rtos 1.5 2 4)", '"1.5000"']]);
await expectAll(await withVars({ DIMZIN: "24" }), [["(rtos 1.5 2 4)", '"1.5"']]);
await expectAll(await withVars({ DIMZIN: "0" }), [["(rtos 1.5 2 4)", '"1.5000"']]);
// LUNITS and LUPREC supply the defaults.
await expectAll(await withVars({ LUNITS: "5", LUPREC: "2" }), [["(rtos 1.5)", '"1 1/2"']]);
await expectAll(await withVars({ LUNITS: "4", LUPREC: "3" }), [["(rtos 18.5)", '"1\'-6 1/2\\""']]);
await expectAll(await withVars({ LUNITS: "1", LUPREC: "2" }), [["(rtos 1.5)", '"1.50E+00"']]);

// angtos in each mode (the angle is in radians).
await expectAll(k, [
  ["(angtos (/ pi 2))", '"90"'],
  ["(angtos (/ pi 2) 0 2)", '"90.00"'],
  ["(angtos pi 1 0)", '"180d0\'0\\""'],
  ["(angtos (* 1.5 pi) 1 2)", '"270d0\'0.00\\""'],
  ["(angtos (/ pi 4) 1 0)", '"45d0\'0\\""'],
  ["(angtos (/ pi 6) 1 2)", '"30d0\'0.00\\""'],
  ["(angtos 0.5 0 4)", '"28.6479"'],
  ["(angtos pi 2 2)", '"200.00g"'],
  ["(angtos (/ pi 2) 2 0)", '"100g"'],
  ["(angtos pi 3 2)", '"3.14r"'],
  ["(angtos 1 3 4)", '"1.0000r"'],
  ["(angtos (/ pi 2) 4 0)", '"N 0d0\'0\\" E"'],
  ["(angtos 0 4 0)", '"N 90d0\'0\\" E"'],
  ["(angtos pi 4 0)", '"N 90d0\'0\\" W"'],
  ["(angtos (* 0.75 pi) 4 0)", '"N 45d0\'0\\" W"'],
  ["(angtos (/ pi 4) 4 0)", '"N 45d0\'0\\" E"'],
  ["(angtos (* 1.25 pi) 4 0)", '"S 45d0\'0\\" W"'],
  ["(angtos (* 1.75 pi) 4 0)", '"S 45d0\'0\\" E"'],
  ["(angtos (- (/ pi 2)) 0 0)", '"270"'],
  ["(angtos (* 2 pi))", '"0"'],
  ["(angtos (/ pi 2) 0 2)", '"90.00"'],
  ["(angtos 1 0 0)", '"57"'],
]);
await expectErrors(k, ["(angtos 1 9)"]);
// ANGBASE and ANGDIR move the zero and the direction.
await expectAll(await withVars({ ANGBASE: "(/ pi 2)" }), [
  ["(angtos (/ pi 2) 0 0)", '"0"'],
  ["(angtos pi 0 0)", '"90"'],
]);
await expectAll(await withVars({ ANGDIR: "1" }), [
  ["(angtos (/ pi 2) 0 0)", '"270"'],
  ["(angtos (- (/ pi 2)) 0 0)", '"90"'],
]);

// distof: text to a real for a mode, nil when it does not parse.
await expectAll(k, [
  ['(distof "1.5" 2)', "1.5"],
  ['(distof "2" 2)', "2.0"],
  ['(distof "1.5E+00" 1)', "1.5"],
  ['(distof "-2.5" 2)', "-2.5"],
  ['(distof " 1.5 " 2)', "1.5"],
  ['(distof "abc" 2)', "nil"],
  ['(distof "1 1/2" 2)', "nil"],
  ['(distof "" 2)', "nil"],
  ['(distof "1\'-6\\"" 3)', "18.0"],
  ['(distof "1\'-6 1/2\\"" 4)', "18.5"],
  ['(distof "6\\"" 4)', "6.0"],
  ["(distof \"1'\" 3)", "12.0"],
  ['(distof "x" 4)', "nil"],
  ['(distof "1 1/2" 5)', "1.5"],
  ['(distof "3/4" 5)', "0.75"],
  ['(distof "-1/2" 5)', "-0.5"],
  ['(distof "1/0" 5)', "nil"],
  ['(distof "2.25" 5)', "2.25"],
  ['(distof "1\'-6\\"" 2)', "nil"],
  ['(distof "1.5")', "1.5"],
]);
await expectErrors(k, ['(distof "1" 9)']);

// angtof: text to radians for a mode.
await expectAll(k, [
  ['(equal (angtof "180" 0) pi 1e-9)', "T"],
  ['(equal (angtof "45d30\'0\\"" 1) (* (/ pi 180) 45.5) 1e-9)', "T"],
  ['(equal (angtof "50" 2) (/ pi 4) 1e-9)', "T"],
  ['(equal (angtof "1.25" 3) 1.25 1e-9)', "T"],
  ['(equal (angtof "N 45d0\'0\\" E" 4) (/ pi 4) 1e-9)', "T"],
  ['(equal (angtof "S 45d0\'0\\" W" 4) (* 1.25 pi) 1e-9)', "T"],
  ['(equal (angtof "N 90d0\'0\\" W" 4) pi 1e-9)', "T"],
  ['(equal (angtof "45" 0) (/ pi 4) 1e-9)', "T"],
  ['(equal (angtof "45") (/ pi 4) 1e-9)', "T"],
  ['(angtof "junk" 0)', "nil"],
  ['(equal (angtof (angtos 1.2 1 6) 1) 1.2 1e-9)', "T"],
  ['(equal (angtof (angtos 2.5 4 6) 4) 2.5 1e-9)', "T"],
]);
await expectAll(await withVars({ ANGBASE: "(/ pi 2)" }), [['(equal (angtof "0" 0) (/ pi 2) 1e-9)', "T"]]);
await expectAll(await withVars({ ANGDIR: "1" }), [['(equal (angtof "90" 0) (- (/ pi 2)) 1e-9)', "T"]]);

// cvunit: common units; nil for an unknown unit or two of different kinds.
await expectAll(k, [
  ['(cvunit 1 "inch" "mm")', "25.4"],
  ['(cvunit 2 "m" "cm")', "200.0"],
  ['(cvunit 1 "INCHES" "mm")', "25.4"],
  ['(cvunit 1 "cm" "meters")', "0.01"],
  ['(equal (cvunit 1 "foot" "inch") 12 1e-9)', "T"],
  ['(equal (cvunit 1 "feet" "mm") 304.8 1e-9)', "T"],
  ['(equal (cvunit 180 "degrees" "radians") pi 1e-9)', "T"],
  ['(cvunit 1 "inch" "degree")', "nil"],
  ['(cvunit 1 "furlong" "mm")', "nil"],
]);

done("strings");
