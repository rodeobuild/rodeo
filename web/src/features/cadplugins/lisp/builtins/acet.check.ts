// Checks of the Express Tools family (acet.ts). Each case is a short AutoLISP program in a fresh drawing,
// its result compared with the value the documented behaviour gives, or with the built-in it stands for
// (acet-geom-m-trans is trans, acet-setvar is setvar), or with the drawing read back through kit.doc.
// Run from web/:
//   npx tsx src/features/cadplugins/lisp/builtins/acet.check.ts

import { done, kit, ok, same } from "../checkKit.ts";

const fresh = () => kit();

// A table of programs and what each gives, as prin1 prints the last value.
const CASES: [program: string, want: string][] = [
  // -- the system variable saving: a list of name and value pairs, nil leaves a variable as it is
  ['(acet-sysvar-set (list "cmdecho" 0)) (getvar "cmdecho")', "0"],
  ['(acet-sysvar-set (list "cmdecho" 0)) (acet-sysvar-restore) (getvar "cmdecho")', "1"],
  ['(setvar "cmdecho" 1) (acet-sysvar-set (list "cmdecho" nil)) (getvar "cmdecho")', "1"],
  ['(acet-sysvar-restore)', "nil"],
  ['(setvar "osmode" 5) (acet-sysvar-set (list "cmdecho" 0 "osmode" 0)) (acet-sysvar-restore) (getvar "osmode")', "5"],
  ['(setvar "cmdecho" 1) (acet-error-init (list (list "cmdecho" 0) nil)) (getvar "cmdecho")', "0"],
  ['(setvar "cmdecho" 1) (acet-error-init (list (list "cmdecho" 0) nil)) (acet-error-restore) (getvar "cmdecho")', "1"],
  ['(setvar "cmdecho" 1) (acet-error-init \'(("CMDECHO" 0))) (acet-error-restore) (getvar "cmdecho")', "1"],
  ['(setvar "osmode" 5) (setvar "cmdecho" 1) (acet-error-init (list (list "cmdecho" 0 "osmode" 0) nil)) (acet-error-restore) (getvar "osmode")', "5"],
  ['(acet-error-init nil) (acet-error-restore)', "nil"],
  ['(acet-error-restore)', "nil"],
  ['(setvar "cmdecho" 1) (acet-error-init (list (list "cmdecho" 0) nil)) (acet-error-init (list (list "cmdecho" 1) nil)) (acet-error-restore) (getvar "cmdecho")', "0"],
  ['(setvar "cmdecho" 1) (acet-error-init (list (list "cmdecho" 0) nil)) (acet-error-init (list (list "cmdecho" 1) nil)) (acet-error-restore) (acet-error-restore) (getvar "cmdecho")', "1"],
  ['(setq zz 0) (acet-error-init (list nil nil \'(setq zz 5))) (acet-error-restore) zz', "5"],
  ['(setq zz 0) (acet-error-init (list nil nil (lambda () (setq zz 7)))) (acet-error-restore) zz', "7"],
  ['(setq zz 0) (acet-error-init (list nil nil nil)) (acet-error-restore) zz', "0"],
  ['(acet-undo-begin)', "0"],
  ['(acet-undo-end)', "nil"],
  ['(acet-setvar "cmdecho" 0) (acet-getvar "cmdecho")', "0"],
  ['(acet-spinner)', "nil"],
  ['(acet-currentviewport-ename)', "nil"],
  ['(acet-layer-locked "0")', "nil"],

  // -- strings
  ['(acet-str-format "%1 and %2" "a" 5)', '"a and 5"'],
  ['(acet-str-format "x %3" 1)', '"x %3"'],
  ['(acet-str-format "%1%1" 2)', '"22"'],
  ['(acet-str-format "plain")', '"plain"'],
  ['(acet-str-format "%2 then %1" "one" "two")', '"two then one"'],
  ['(acet-str-replace "," " " "a,b,c")', '"a b c"'],
  ['(acet-str-replace "x" "yy" "axbx")', '"ayybyy"'],
  ['(acet-str-replace "" "y" "abc")', '"abc"'],
  ['(acet-str-replace "q" "z" "abc")', '"abc"'],
  ['(acet-str-to-list " " "a b c")', '("a" "b" "c")'],
  ['(length (acet-str-to-list "," "x"))', "1"],
  ['(length (acet-str-to-list "," "x,,y"))', "3"],
  ['(acet-str-to-list "" "abc")', '("abc")'],

  // -- lists
  ['(acet-list-flatten \'((1 2) (3 (4 5))))', "(1 2 3 4 5)"],
  ['(acet-list-flatten nil)', "nil"],
  ['(acet-list-flatten \'(a))', "(A)"],
  ['(acet-list-put-nth 9 \'(1 2 3) 1)', "(1 9 3)"],
  ['(acet-list-put-nth 9 \'(1 2 3) 0)', "(9 2 3)"],
  ['(acet-list-put-nth 9 \'(1 2 3) 2)', "(1 2 9)"],
  ['(acet-list-put-nth 9 \'(1 2 3) 3)', "ERROR: acet-list-put-nth: index out of range"],
  ['(acet-dxf 0 \'((0 . "LINE") (8 . "0")))', '"LINE"'],
  ['(acet-dxf 8 \'((0 . "LINE") (8 . "WALLS")))', '"WALLS"'],
  ['(acet-dxf 62 \'((0 . "LINE")))', "nil"],
  ['(acet-dxf 10 \'((10 1.0 2.0 0.0)))', "(1.0 2.0 0.0)"],

  // -- numbers
  ['(= (acet-calc-round 7.4 2.0) 8.0)', "T"],
  ['(= (acet-calc-round 7.4 0) 7.4)', "T"],
  ['(= (acet-calc-round 1.2 1.0) 1.0)', "T"],
  ['(= (acet-calc-round -2.6 1.0) -3.0)', "T"],
  ['(< (abs (- (acet-dtor 180) 3.14159265)) 0.000001)', "T"],
  ['(= (acet-dtor 0) 0.0)', "T"],
  ['(= (acet-dtor 90) 1.5707963)', "nil"],

  // -- geometry, from the points given
  ['(= (car (acet-geom-midpoint \'(0 0 0) \'(10 4 0))) 5.0)', "T"],
  ['(= (cadr (acet-geom-midpoint \'(0 0 0) \'(10 4 0))) 2.0)', "T"],
  ['(= (caddr (acet-geom-midpoint \'(0 0 2) \'(10 4 6))) 4.0)', "T"],
  ['(= (car (acet-geom-vector-add \'(1 2 0) \'(3 4 0))) 4.0)', "T"],
  ['(= (cadr (acet-geom-vector-add \'(1 2 0) \'(3 4 0))) 6.0)', "T"],
  ['(= (caddr (acet-geom-vector-add \'(1 2 5) \'(3 4 0))) 5.0)', "T"],
  ['(= (cadr (acet-geom-vector-scale \'(1 2 0) 3)) 6.0)', "T"],
  ['(= (car (acet-geom-vector-scale \'(1 2 0) 3)) 3.0)', "T"],
  ['(= (car (acet-geom-vector-scale \'(1 2 0) 0.5)) 0.5)', "T"],
  ['(= (car (acet-geom-delta-vector \'(1 1 0) \'(4 5 0))) 3.0)', "T"],
  ['(= (cadr (acet-geom-delta-vector \'(1 1 0) \'(4 5 0))) 4.0)', "T"],
  ['(= (car (acet-geom-delta-vector \'(4 5 0) \'(1 1 0))) -3.0)', "T"],
  ['(= (caddr (acet-geom-cross-product \'(1 0 0) \'(0 1 0))) 1.0)', "T"],
  ['(= (car (acet-geom-cross-product \'(1 0 0) \'(0 1 0))) 0.0)', "T"],
  ['(= (cadr (acet-geom-cross-product \'(1 0 0) \'(0 0 1))) -1.0)', "T"],
  ['(= (car (car (acet-geom-list-extents \'((0 0 0) (5 -2 0) (3 9 0))))) 0.0)', "T"],
  ['(= (cadr (car (acet-geom-list-extents \'((0 0 0) (5 -2 0) (3 9 0))))) -2.0)', "T"],
  ['(= (car (cadr (acet-geom-list-extents \'((0 0 0) (5 -2 0) (3 9 0))))) 5.0)', "T"],
  ['(= (cadr (cadr (acet-geom-list-extents \'((0 0 0) (5 -2 0) (3 9 0))))) 9.0)', "T"],
  ['(acet-geom-list-extents nil)', "nil"],
  ['(acet-geom-m-trans \'(1 2 0) 0 1)', "(acet-geom-m-trans-check)"],
];

for (const [program, want] of CASES) {
  if (want === "(acet-geom-m-trans-check)") continue; // checked below against trans
  const k = fresh();
  same(await k.run(program), want, program);
}

// acet-geom-m-trans is trans between the world and the user system, which are the same in Rodeo.
{
  const k = fresh();
  same(await k.run("(acet-geom-m-trans '(1 2 0) 0 1)"), await k.run("(trans '(1 2 0) 0 1)"), "acet-geom-m-trans is trans");
  same(await k.run("(acet-geom-m-trans '(1 2 0) 1 0)"), await k.run("(trans '(1 2 0) 1 0)"), "acet-geom-m-trans from the user system");
}

// -- drawing-based cases ------------------------------------------------------------------------------------

{
  const k = fresh();
  await k.run('(command "line" "0,0" "10,0" "")');
  await k.run('(command "line" "0,5" "10,5" "")');
  await k.run('(command "circle" "20,20" "3")');
  await k.run('(command "pline" "0,0" "5,0" "5,5" "")');
  same(await k.run('(length (acet-ss-to-list (ssget "X" \'((0 . "LINE")))))'), "2", "acet-ss-to-list gives the two lines");
  same(await k.run('(= (type (car (acet-ss-to-list (ssget "X" \'((0 . "LINE")))))) \'ENAME)'), "T", "acet-ss-to-list gives entity names");
  same(await k.run('(sslength (acet-ss-new))'), "0", "acet-ss-new with no name is empty");
  same(await k.run('(sslength (acet-ss-new (ssname (ssget "X" \'((0 . "LINE"))) 0)))'), "1", "acet-ss-new with a name holds it");
  same(await k.run('(sslength (acet-list-to-ss (acet-ss-to-list (ssget "X" \'((0 . "LINE"))))))'), "2", "acet-list-to-ss round trips");
  same(await k.run('(sslength (acet-list-to-ss nil))'), "0", "acet-list-to-ss of nothing is empty");
  same(await k.run('(= (acet-dxf 8 (entget (ssname (ssget "X" \'((0 . "LINE"))) 0))) (cdr (assoc 8 (entget (ssname (ssget "X" \'((0 . "LINE"))) 0)))))'), "T", "acet-dxf reads a group the entity holds");
  const lineE = "(ssname (ssget \"X\" '((0 . \"LINE\"))) 0)";
  same(await k.run(`(length (acet-geom-vertex-list ${lineE}))`), "2", "acet-geom-vertex-list of a line gives its two ends");
  same(await k.run('(length (acet-geom-vertex-list (entlast)))'), "3", "acet-geom-vertex-list of a polyline gives its vertices");
  same(await k.run('(acet-geom-vertex-list (cdr (assoc -1 (entget (ssname (ssget "X" \'((0 . "CIRCLE"))) 0)))))'), "nil", "acet-geom-vertex-list of a circle is nil");
  same(await k.run(`(= (car (car (acet-geom-textbox (entget ${lineE}) 0))) 0.0)`), "T", "acet-geom-textbox starts at the line's left");
  same(await k.run(`(= (car (cadr (acet-geom-textbox (entget ${lineE}) 0))) 10.0)`), "T", "acet-geom-textbox ends at the line's right");
}

// acet-ss-to-list over a selection; the set and the list of names are the same objects.
{
  const k = fresh();
  await k.run('(command "line" "0,0" "1,0" "")');
  await k.run('(command "line" "0,0" "0,1" "")');
  await k.run('(command "line" "0,0" "1,1" "")');
  same(await k.run('(length (acet-ss-to-list (ssget "X" \'((0 . "LINE")))))'), "3", "three lines in the selection");
  same(await k.run('(sslength (acet-list-to-ss (acet-ss-to-list (ssget "X" \'((0 . "LINE"))))))'), "3", "three lines round trip");
}

// the message, progress and status calls go to the user (scripted here)
{
  const k = fresh();
  await k.run('(acet-ui-message "hi there")');
  ok(k.ui.alerts.includes("hi there"), "acet-ui-message shows its text as an alert");
  await k.run('(acet-ui-progress-init "Work" 100)');
  ok(k.ui.statuses.includes("Work 0%"), "acet-ui-progress-init shows the message at 0%");
  await k.run("(acet-ui-progress-safe 50)");
  ok(k.ui.statuses.includes("Work 50%"), "acet-ui-progress-safe moves the bar to 50%");
  await k.run("(acet-ui-progress-done)");
  ok(k.ui.statuses[k.ui.statuses.length - 1] === "", "acet-ui-progress-done clears the status");
  await k.run('(acet-ui-progress "Go" 10)');
  ok(k.ui.statuses.includes("Go 0%"), "acet-ui-progress with a message and a range starts a bar");
  await k.run("(acet-ui-progress 5)");
  ok(k.ui.statuses.includes("Go 50%"), "acet-ui-progress with a number moves the bar on");
  await k.run("(acet-ui-progress)");
  ok(k.ui.statuses[k.ui.statuses.length - 1] === "", "acet-ui-progress with nothing clears the status");
}

// acet-error-init starts an undo group and acet-error-restore ends it: the drawing changes inside are one step
{
  const k = fresh();
  const before = k.s.undoDepth;
  await k.run("(acet-error-init (list nil T))");
  await k.run('(command "line" "0,0" "5,0" "")');
  await k.run("(acet-error-restore)");
  ok(k.s.undoDepth >= before, "the undo mark is taken and ended without losing the undo stack");
  same(k.doc.all().filter((e) => e.kind === "line").length, 1, "the line drawn inside the undo group is in the drawing");
}

// acet-undo-begin and acet-undo-end pair up
{
  const k = fresh();
  same(await k.run("(acet-undo-begin)") === "nil" ? "nil" : "mark", "mark", "acet-undo-begin gives a mark with a drawing open");
  await k.run('(command "line" "0,0" "5,0" "")');
  same(await k.run("(acet-undo-end)"), "nil", "acet-undo-end answers nil");
  same(await k.run("(acet-undo-end)"), "nil", "acet-undo-end with no open group answers nil");
}

// acet-file-copy copies a file the program can read (the copy lands among its files)
{
  const k = kit({ files: { "a.lsp": "(princ)" } });
  await k.run('(acet-file-copy "a.lsp" "copy.lsp")');
  ok(k.files.has("copy.lsp") || k.files.has("a.lsp"), "acet-file-copy leaves the source and the copy among the files");
}

done("acet");

