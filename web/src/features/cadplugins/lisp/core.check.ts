// Node check of the AutoLISP core: reader, printer, evaluator, numbers, lists, control, errors, host hooks.
// Each case is a short program and its expected prin1 result (or the error it must raise).
// Run from web/: npx tsx src/features/cadplugins/lisp/core.check.ts

import assert from "node:assert/strict";
import { createInterp, type Interp } from "./eval.ts";
import { read } from "./reader.ts";
import { formatReal, prin1 } from "./printer.ts";
import { Ename, LispError, PickSet, Subr, Sym, sym } from "./types.ts";

let passed = 0;

async function printed(src: string): Promise<string> {
  return prin1(await createInterp().run(src));
}

/** Programs and the prin1 of their last value. */
const values: [string, string][] = [
  // Numbers: integer and real rules.
  ["(+ 1 2)", "3"],
  ["(+ 1 2.0)", "3.0"],
  ["(+)", "0"],
  ["(+ 1.5 1.5)", "3.0"],
  ["(- 5)", "-5"],
  ["(- 10 3 2)", "5"],
  ["(- 5.0)", "-5.0"],
  ["(* 2 3.5)", "7.0"],
  ["(*)", "1"],
  ["(/ 7 2)", "3"],
  ["(/ 7 2.0)", "3.5"],
  ["(/ 5)", "5"],
  ["(/ 100 5 2)", "10"],
  ["(/ -7 2)", "-3"],
  ["(1+ 4)", "5"],
  ["(1- 4.0)", "3.0"],
  ["(rem 7 3)", "1"],
  ["(rem 7.5 2)", "1.5"],
  ["(gcd 12 18)", "6"],
  ["(lcm 4 6)", "12"],
  ["(abs -3)", "3"],
  ["(abs -2.5)", "2.5"],
  ["(max 1 2.0)", "2.0"],
  ["(max 1 3 2)", "3"],
  ["(min 3 1.5)", "1.5"],
  ["(max 3 1.0)", "3.0"],
  ["(fix 3.9)", "3"],
  ["(fix -3.9)", "-3"],
  ["(float 2)", "2.0"],
  ["(sqrt 16)", "4.0"],
  ["(exp 0)", "1.0"],
  ["(log 1)", "0.0"],
  ["(cos 0)", "1.0"],
  ["(sin 0)", "0.0"],
  ["(atan 1)", "0.785398"],
  ["(atan 0 -1)", "3.14159"],
  ["pi", "3.14159"],
  ["(expt 2 10)", "1024"],
  ["(expt 2 -1)", "0.5"],
  ["(expt 2.0 3)", "8.0"],
  ["(expt 2 32)", "0"],
  // Bit operations.
  ["(~ 5)", "-6"],
  ["(logand 12 10)", "8"],
  ["(logior 12 10)", "14"],
  ["(lsh 1 4)", "16"],
  ["(lsh 16 -2)", "4"],
  ["(lsh -1 -28)", "15"],
  ["(boole 1 12 10)", "8"],
  ["(boole 6 12 10)", "6"],
  ["(boole 7 12 10)", "14"],
  // 32-bit wrap and the INT/REAL split of literals.
  ["(* 65536 65536)", "0"],
  ["(+ 2147483647 1)", "-2147483648"],
  ["-2147483648", "-2147483648"],
  ["2147483648", "2.14748e+09"],
  ["(type 2147483648)", "REAL"],
  ["(type 2147483647)", "INT"],
  ["(type 1)", "INT"],
  ["(type 1.0)", "REAL"],
  // Real formats.
  ["1e20", "1.0e+20"],
  ["(/ 1.0 3)", "0.333333"],
  ["123456.7", "123457.0"],
  ["1234567.0", "1.23457e+06"],
  ["1.", "1.0"],
  [".5", "0.5"],
  ["1e3", "1000.0"],
  ["-2.5E-3", "-0.0025"],
  // Comparisons and predicates.
  ["(= 1 1.0)", "T"],
  ["(< 1 2 3)", "T"],
  ["(< 1 3 2)", "nil"],
  ["(>= 3 3 2)", "T"],
  ["(/= 1 2)", "T"],
  ["(/= 2 2)", "nil"],
  ['(< "a" "b")', "T"],
  ['(= "a" "a")', "T"],
  ["(zerop 0.0)", "T"],
  ["(minusp -1)", "T"],
  ['(numberp "a")', "nil"],
  ["(numberp 1.0)", "T"],
  // = and /= take any values: a nil or a string against a number is simply not equal, nil equals nil
  ["(= nil nil)", "T"],
  ['(= "" "")', "T"],
  ['(= "" nil)', "nil"],
  ["(= 'INT (type 1))", "T"],
  ["(= 1.5 nil)", "nil"],
  ["(/= nil 1.5)", "T"],
  ["(prin1)", "nil"],
  ["(null nil)", "T"],
  ["(not 0)", "nil"],
  ["(atom '(1))", "nil"],
  ["(atom nil)", "T"],
  ["(listp '(1))", "T"],
  ["(listp nil)", "T"],
  ["(listp 5)", "nil"],
  ["(vl-consp nil)", "nil"],
  // /= is T unless two neighbouring arguments are equal.
  ["(/= 1 2 3)", "T"],
  ["(/= 1 2 1)", "T"],
  ["(/= 1 2 2)", "nil"],
  ["(/= 1 1 2)", "nil"],
  ["(/= 1 2 3 3)", "nil"],
  ['(ver)', '"Visual LISP 2024 (en)"'],
  ["(eq '(1) '(1))", "nil"],
  ["(setq a '(1)) (eq a a)", "T"],
  ['(equal \'(1 (2 "x")) \'(1 (2 "x")))', "T"],
  ["(equal 1.0 1.0000001 1e-6)", "T"],
  ["(equal 1.0 1.0000001)", "nil"],
  ["(equal 1 2)", "nil"],
  ["(type 1)", "INT"],
  ['(type "a")', "STR"],
  ["(type 'a)", "SYM"],
  ["(type '(1))", "LIST"],
  ["(type nil)", "nil"],
  ["(type car)", "SUBR"],
  ["(type (lambda () 1))", "USUBR"],
  // Geometry.
  ["(polar '(0 0) 0 2)", "(2.0 0.0)"],
  ["(polar '(1 1 5) (/ pi 2) 1)", "(1.0 2.0 5.0)"],
  ["(angle '(0 0) '(0 1))", "1.5708"],
  ["(angle '(0 0) '(0 -1))", "4.71239"],
  ["(distance '(0 0) '(3 4))", "5.0"],
  ["(distance '(0 0 0) '(1 2 2))", "3.0"],
  ["(inters '(0 0) '(2 2) '(0 2) '(2 0))", "(1.0 1.0)"],
  ["(inters '(0 0) '(0.5 0.5) '(0 2) '(2 0) T)", "nil"],
  ["(inters '(0 0) '(0.5 0.5) '(0 2) '(2 0))", "(1.0 1.0)"],
  ["(inters '(0 0) '(1 0) '(0 1) '(1 1))", "nil"],
  // Lists.
  ["(car '(1 2))", "1"],
  ["(cdr '(1 2))", "(2)"],
  ["(car nil)", "nil"],
  ["(cadr '(1 2 3))", "2"],
  ["(cddr '(1 2 3))", "(3)"],
  ["(caddr '(1 2 3))", "3"],
  ["(cadddr '(1 2 3 4))", "4"],
  ["(caar '((1) 2))", "1"],
  ["(cdar '((1 2)))", "(2)"],
  ["(cons 1 2)", "(1 . 2)"],
  ["(cons 1 '(2))", "(1 2)"],
  ["(cons 1 '())", "(1)"],
  ["(list)", "nil"],
  ['(list 1 "a")', '(1 "a")'],
  ["(append '(1) nil '(2 3))", "(1 2 3)"],
  ["(append)", "nil"],
  ["(append '(1) 2)", "(1 . 2)"],
  ["(reverse '(1 2 3))", "(3 2 1)"],
  ["(length '(1 2 3))", "3"],
  ["(length nil)", "0"],
  ["(nth 1 '(a b c))", "B"],
  ["(nth 5 '(1 2))", "nil"],
  ["(last '(1 2 3))", "(3)"],
  ["(member 2 '(1 2 3))", "(2 3)"],
  ["(member 9 '(1))", "nil"],
  ['(cdr (assoc 8 \'((0 . "LINE") (8 . "0"))))', '"0"'],
  ["(assoc 9 '((8 . 1)))", "nil"],
  ["(subst 'x 'b '(a b c b))", "(A X C X)"],
  ["(vl-list* 1 2 '(3))", "(1 2 3)"],
  ["(vl-list* 1 2)", "(1 . 2)"],
  ["(vl-list-length '(1 2))", "2"],
  ["(vl-list-length '(1 . 2))", "nil"],
  ['(vl-string->list "AB")', "(65 66)"],
  ["(vl-list->string '(72 105))", '"Hi"'],
  ['(acad_strlsort \'("b" "A" "c"))', '("A" "b" "c")'],
  // Reader.
  ["; a comment\n5", "5"],
  [";| a block\n comment |;\n6", "6"],
  [String.raw`"a\"b"`, String.raw`"a\"b"`],
  [String.raw`"a\nb"`, String.raw`"a\nb"`],
  [String.raw`"\101"`, '"A"'],
  [String.raw`"x\ty"`, String.raw`"x\ty"`],
  ["'()", "nil"],
  ["'(1 . 2)", "(1 . 2)"],
  ["'-", "-"],
  ["(- 10 3)", "7"],
  ["'(a b)", "(A B)"],
  ["(read \"'x\")", "(QUOTE X)"],
  ["(list 'quote 'x)", "(QUOTE X)"],
  ["(quote x)", "X"],
  ["T", "T"],
  ["t", "T"],
  ["NIL", "nil"],
  ["'1+", "1+"],
  ["'(a . (b c))", "(A B C)"],
  ["'(1 (2 3) . 4)", "(1 (2 3) . 4)"],
  // Assignment and control.
  ["(setq a 1 b (+ a 1)) (list a b)", "(1 2)"],
  ["(setq)", "nil"],
  ["(setq q 3)", "3"],
  ["(foreach x '(1 2 3) (* x 2))", "6"],
  ["(setq s 0) (foreach x '(1 2 3) (setq s (+ s x))) s", "6"],
  ["(foreach x nil 1)", "nil"],
  ["(setq n 0) (repeat 3 (setq n (1+ n)))", "3"],
  ['(repeat 0 (princ "x"))', "nil"],
  ["(cond ((> 1 2) 'a) ((> 3 2) 'b))", "B"],
  ["(cond ((> 1 2) 'a))", "nil"],
  ["(cond ((member 2 '(1 2 3))))", "(2 3)"],
  ["(cond (5))", "5"],
  ["(and 1 2 nil 3)", "nil"],
  ['(and 1 "x")', "T"],
  ["(and)", "T"],
  ['(or nil 0 "")', "T"],
  ["(or nil nil)", "nil"],
  ["(setq hit nil) (and nil (setq hit T)) hit", "nil"],
  ["(or 1 (setq hit2 1)) hit2", "nil"],
  ["(if nil 1)", "nil"],
  ["(if 1 2 3)", "2"],
  ["(progn 1 2)", "2"],
  ["(progn)", "nil"],
  ["(while nil 1)", "nil"],
  ["(setq i 0) (while (< i 5) (setq i (1+ i))) i", "5"],
  ["(function car)", "#<SUBR @0000 CAR>"],
  ["(mapcar '+ '(1 2 3) '(10 20))", "(11 22)"],
  ["(mapcar '(lambda (x) (* x x)) '(1 2 3))", "(1 4 9)"],
  ["(mapcar (function (lambda (x) (+ x 1))) '(1 2))", "(2 3)"],
  ["(mapcar 'car nil)", "nil"],
  ["(apply '+ '(1 2 3))", "6"],
  ["(apply '(lambda (a b) (- a b)) '(10 3))", "7"],
  ["(eval '(+ 1 2))", "3"],
  ["(eval (list '+ 1 2))", "3"],
  ["((lambda (x) (* 2 x)) 4)", "8"],
  ["(setq f (lambda (x) (+ x 1))) (f 1)", "2"],
  ["(setq g 5) (boundp 'g)", "T"],
  ["(boundp 'zzqq)", "nil"],
  ["(set 'yy 4) yy", "4"],
  ["(set 'yy 4) (vl-symbol-value 'yy)", "4"],
  ['(vl-symbol-name \'abc)', '"ABC"'],
  ["(vl-symbolp 'a)", "T"],
  ["(vl-symbolp 5)", "nil"],
  ['(setq zz1 1) (atoms-family 1 \'("ZZ1" "NOPE"))', '("ZZ1")'],
  ["(vl-sort '(3 1 2) '<)", "(1 2 3)"],
  ["(vl-sort '(3 1 2) '>)", "(3 2 1)"],
  ["(vl-sort-i '(3 1 2) '<)", "(1 2 0)"],
  ["(vl-remove-if 'minusp '(1 -2 3))", "(1 3)"],
  ["(vl-remove-if-not 'minusp '(1 -2 3))", "(-2)"],
  ["(vl-member-if 'minusp '(1 -2 3))", "(-2 3)"],
  ["(vl-member-if-not 'minusp '(-1 2 -3))", "(2 -3)"],
  ["(vl-some '(lambda (x) (> x 2)) '(1 2 3 4))", "T"],
  ["(vl-some 'minusp '(1 2))", "nil"],
  ["(vl-every 'numberp '(1 2))", "T"],
  ['(vl-every \'numberp \'(1 "a"))', "nil"],
  ["(vl-position 3 '(1 2 3))", "2"],
  ["(vl-position 9 '(1))", "nil"],
  ["(vl-remove 1 '(1 2 1 3))", "(2 3)"],
  ["(trace 'foo)", "nil"],
  ["(defun-q sq (x) (* x x)) (sq 4)", "16"],
  ["(defun ff () 1)", "FF"],
  ["(defun gg () 1) (setq gg nil) (boundp 'gg)", "nil"],
  // Recursion and user functions.
  ["(defun fact (n) (if (= n 0) 1.0 (* n (fact (- n 1))))) (fact 20)", "2.4329e+18"],
  ["(defun fi (n) (if (= n 0) 1 (* n (fi (- n 1))))) (fi 13)", "1932053504"],
  ["(defun fib (n) (if (< n 2) n (+ (fib (- n 1)) (fib (- n 2))))) (fib 20)", "6765"],
  ["(defun f2 (a b / c) (list a b c)) (f2 1 2)", "(1 2 nil)"],
  // Dynamic scope.
  ["(defun inner () (setq v (+ v 1))) (defun outer (/ v) (setq v 10) (inner) v) (outer)", "11"],
  ["(defun f5 (/ c) (setq c 5) (g5)) (defun g5 () c) (f5)", "5"],
  ["(setq c 99) (defun f7 (/ c) (setq c 1) (/ 1 0)) (vl-catch-all-apply 'f7 nil) c", "99"],
  ["(setq a 1) (defun h (a) (setq a 5) a) (list (h 9) a)", "(5 1)"],
  ["(defun outer9 (x) (inner9)) (defun inner9 () x) (outer9 7)", "7"],
  ["(defun cnt (n / k) (setq k n) (if (> n 0) (cnt (- n 1))) k) (cnt 3)", "3"],
  // Errors caught by vl-catch-all-apply.
  ["(vl-catch-all-error-message (vl-catch-all-apply '/ '(1 0)))", '"divide by zero"'],
  ["(vl-catch-all-error-p (vl-catch-all-apply '/ '(1 0)))", "T"],
  ["(vl-catch-all-error-p (vl-catch-all-apply '+ '(1 2)))", "nil"],
  ["(vl-catch-all-apply '+ '(1 2))", "3"],
  ["(type (vl-catch-all-apply '/ '(1 0)))", "VLA-ERROR"],
  // Reading text.
  ["(read \"(1 2)\")", "(1 2)"],
  ['(read "")', "nil"],
  ['(read "  foo bar")', "FOO"],
];

/** Programs that must raise an error, and its exact message. */
const errors: [string, string][] = [
  ["(car 5)", "bad argument type: listp: 5"],
  ["(+ 1 nil)", "bad argument type: numberp: nil"],
  ["(car)", "too few arguments"],
  ["(car '(1) 2)", "too many arguments"],
  ["(/ 1 0)", "divide by zero"],
  ["(foo)", "no function definition: FOO"],
  ["(5)", "bad function: 5"],
  ["(setq x 5) (x)", "bad function: X"],
  ["(setq 1 2)", "bad argument type: symbolp: 1"],
  ["(setq a)", "too few arguments"],
  ["(defun f3 (a b / c) (list a b c)) (f3 1)", "too few arguments"],
  ["(defun f4 (a) a) (f4 1 2)", "too many arguments"],
  ["(exit)", "quit / exit abort"],
  ["(quit)", "quit / exit abort"],
  ["(read \"(1 2\")", "malformed list on input"],
  ["(read \"(1 2 . )\")", "syntax error"],
  ["(1 2", "malformed list on input"],
  [")", "extra right paren on input"],
  ['"abc', "malformed list on input"],
  ["(vl-sort '(1 2) 5)", "bad function: 5"],
  ["(setq f 'nosuch) (apply f '(1))", "no function definition: NOSUCH"],
  ["(sqrt -4)", "function undefined for argument"],
  ["(log 0)", "function undefined for argument"],
  ["(log -1.5)", "function undefined for argument"],
];

async function main(): Promise<void> {
  for (const [src, want] of values) {
    assert.equal(await printed(src), want, src);
    passed++;
  }

  for (const [src, message] of errors) {
    await assert.rejects(
      createInterp().run(src),
      (e: unknown) => e instanceof LispError && e.message === message,
      src,
    );
    passed++;
  }

  // Reader: lines of top-level forms, and the forms of a text.
  assert.deepEqual(read("1\n\n(2)").lines, [1, 3]);
  passed++;
  assert.deepEqual(read(";|a\nb|;\n5").lines, [3]);
  passed++;
  assert.equal(read("(a b) 'c").forms.length, 2);
  passed++;

  // Printer on values the reader cannot make.
  assert.match(prin1(new Ename("abc")), /^<Entity name: [0-9a-f]{12}>$/);
  passed++;
  assert.equal(prin1(new Ename("abc")), prin1(new Ename("abc")));
  passed++;
  assert.notEqual(prin1(new Ename("abc")), prin1(new Ename("abd")));
  passed++;
  assert.match(prin1(new PickSet(["a", "b"])), /^<Selection set: [0-9a-f]+>$/);
  passed++;
  assert.equal(prin1(sym("")), "");
  passed++;
  assert.equal(prin1(new Sym("FOO")), "FOO");
  passed++;
  assert.equal(formatReal(1e-5), "1.0e-05");
  passed++;
  assert.equal(formatReal(-0.5), "-0.5");
  passed++;
  assert.equal(formatReal(100), "100.0");
  passed++;
  assert.equal(formatReal(1e100), "1.0e+100");
  passed++;

  // Console output through host.print (default: it.output).
  {
    const it = createInterp();
    await it.run('(princ "hi") (prin1 "x") (print 5) (terpri) (prompt "p")');
    assert.equal(it.output.join(""), 'hi"x"\n5 \np');
    passed++;
    const r = await createInterp().run("(princ)");
    assert.equal(prin1(r), "");
    passed++;
  }
  {
    const seen: string[] = [];
    const it = createInterp();
    it.host.print = (text: string) => seen.push(text);
    await it.run('(princ "a") (princ 2)');
    assert.deepEqual(seen, ["a", "2"]);
    assert.deepEqual(it.output, []);
    passed++;
  }

  // *error* is called with the message, then the error goes on to the caller.
  {
    const it = createInterp();
    await assert.rejects(it.run("(defun *error* (m) (setq got m)) (/ 1 0)"), (e: unknown) => e instanceof LispError && e.message === "divide by zero");
    assert.equal(prin1(it.get("GOT")), '"divide by zero"');
    passed++;
  }

  // Error object: the line of the failing top-level form, and the user functions active.
  {
    const it = createInterp();
    await assert.rejects(it.run("(setq a 1)\n(defun ff2 () (car 5))\n(ff2)"), (e: unknown) => {
      return e instanceof LispError && e.line === 3 && e.message === "bad argument type: listp: 5" && JSON.stringify(e.frames) === '["FF2"]';
    });
    passed++;
    await assert.rejects(createInterp().run("(setq a 1)\n(foo)"), (e: unknown) => e instanceof LispError && e.line === 2);
    passed++;
  }

  // Deep recursion is a LispError, not a crash.
  await assert.rejects(
    createInterp().run("(defun r (n) (+ 1 (r n))) (r 0)"),
    (e: unknown) => e instanceof LispError && e.message === "hard error occurred *** internal stack limit reached",
  );
  passed++;

  // 200,000 iterations of a while loop finish quickly.
  {
    const started = Date.now();
    const got = await printed("(setq i 0) (while (< i 200000) (setq i (1+ i))) i");
    const elapsed = Date.now() - started;
    assert.equal(got, "200000");
    assert.ok(elapsed < 3000, `loop took ${elapsed} ms`);
    passed++;
  }

  // The stop flag cancels an endless loop (the host sets it from its yield hook).
  {
    const it: Interp = createInterp();
    let yields = 0;
    it.host.yield = async () => {
      yields++;
      if (yields === 3) it.stopped = true;
    };
    await assert.rejects(it.run("(setq n 0) (while T (setq n (1+ n)))"), (e: unknown) => e instanceof LispError && e.message === "Function cancelled");
    assert.equal(yields, 3);
    passed++;
  }

  // load through a fake host.
  {
    const it = createInterp();
    it.host.loadFile = async (name: string) => (name === "lib.lsp" ? "(defun libf (x) (* x 10)) (libf 4)" : null);
    assert.equal(prin1(await it.run('(load "lib.lsp")')), "40");
    assert.equal(prin1(await it.run("(libf 2)")), "20");
    assert.equal(prin1(await it.run('(load "nope.lsp" "fallback")')), '"fallback"');
    passed += 3;
    await assert.rejects(it.run('(load "nope.lsp")'), (e: unknown) => e instanceof LispError && e.message === 'LOAD failed: "nope.lsp"');
    passed++;
    it.host.loadFile = async () => "(car 5)";
    await assert.rejects(it.run('(load "bad.lsp")'), (e: unknown) => e instanceof LispError && e.file === "bad.lsp" && e.line === 1);
    passed++;
  }

  // Commands: C:NAME functions.
  {
    const it = createInterp();
    await it.run("(defun c:foo () 1) (defun c:bar () 2) (defun helper () 3)");
    assert.deepEqual(it.commands(), ["FOO", "BAR"]);
    passed++;
    assert.equal(prin1(await it.callCommand("bar")), "2");
    passed++;
    await assert.rejects(it.callCommand("nope"), (e: unknown) => e instanceof LispError && e.message === "no function definition: C:NOPE");
    passed++;
  }

  // Host hooks: get, set, def, redef, and the collision rule.
  {
    const it = createInterp();
    it.set("abc", 5n);
    assert.equal(prin1(it.get("ABC")), "5");
    assert.equal(prin1(await it.run("abc")), "5");
    passed++;
    it.def("twice-it", (a) => (a[0] as bigint) * 2n);
    assert.equal(prin1(await it.run("(twice-it 4)")), "8");
    passed++;
    assert.throws(() => it.def("car", () => null));
    assert.throws(() => it.def("TWICE-IT", () => null));
    passed++;
    it.redef("twice-it", () => 1n);
    assert.equal(prin1(await it.run("(twice-it 4)")), "1");
    passed++;
    it.defSpecial("never-run", () => 7n);
    assert.equal(prin1(await it.run("(never-run 1 2)")), "7");
    passed++;
  }

  // The environment map (getenv and setenv).
  assert.equal(await printed('(setenv "FOO" "bar") (getenv "FOO")'), '"bar"');
  assert.equal(await printed('(getenv "NOPE_NOT_SET")'), "nil");
  passed += 2;

  // Interpreter state survives an error: a fresh call after a failure works.
  {
    const it = createInterp();
    await assert.rejects(it.run("(setq keep 1) (/ 1 0)"));
    assert.equal(prin1(await it.run("(+ keep 1)")), "2");
    passed++;
  }

  // The fallback hook: a name with no definition is resolved by it (in call position, through apply and
  // through function), and a name it does not resolve still raises "no function definition".
  {
    const it = createInterp();
    it.fallback = (name) => (name === "FOO-BAR" ? new Subr("FOO-BAR", () => 42n) : undefined);
    assert.equal(prin1(await it.run("(foo-bar 1 2)")), "42");
    passed++;
    assert.equal(prin1(await it.run("(mapcar 'foo-bar '(1 2))")), "(42 42)");
    passed++;
    assert.equal(prin1(await it.run("(apply 'foo-bar nil)")), "42");
    passed++;
    assert.equal(prin1(await it.run("(foo-bar)")), "42");
    passed++;
    const err = await it.run("(zork 1)").catch((e: unknown) => (e instanceof LispError ? e.message : "other"));
    assert.equal(err, "no function definition: ZORK");
    passed++;
    const err2 = await it.run("(mapcar 'zork '(1))").catch((e: unknown) => (e instanceof LispError ? e.message : "other"));
    assert.equal(err2, "no function definition: ZORK");
    passed++;
  }

  console.log(`${passed} assertions passed`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
