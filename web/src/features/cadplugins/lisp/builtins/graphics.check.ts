// Checks for the graphics built-ins (grdraw, grvecs, grclear, redraw, grtext, grread).
// Run from web/:  npx tsx src/features/cadplugins/lisp/builtins/graphics.check.ts
// Lines drawn over the drawing are read back from kit.ui.drawn (millimetres); status text from kit.ui.statuses.

import { done, kit, same } from "../checkKit.ts";
import type { Scripted } from "../scriptedUi.ts";

const P = (x: number, y: number, z = 0): [number, number, number] => [x, y, z];

/** A kit whose user gives `answers`, in order, in millimetres (or feet and inches). */
function withAnswers(answers: readonly Scripted[], units: "mm" | "ftin" = "mm") {
  return kit({ answers, units });
}

// ---------------------------------------------------------------- grdraw
{
  const k = kit();
  same(await k.run("(grdraw '(0 0 0) '(10 0 0) 1)"), "nil", "grdraw returns nil");
  same(k.ui.drawn.length, 1, "grdraw draws one line");
  same(JSON.stringify(k.ui.drawn[0]?.a), "[0,0,0]", "grdraw: start point in millimetres");
  same(JSON.stringify(k.ui.drawn[0]?.b), "[10,0,0]", "grdraw: end point in millimetres");
  same(k.ui.drawn[0]?.color, 1, "grdraw: colour given");
}
{
  const k = kit({ units: "ftin" });
  await k.run("(grdraw '(0 0) '(10 0) 3)");
  same(JSON.stringify(k.ui.drawn[0]?.b), "[254,0,0]", "grdraw in feet and inches: 10 units is 254 mm");
}
{
  const k = kit();
  await k.run("(grdraw '(1 2 3) '(4 5 6) 2)");
  same(JSON.stringify([k.ui.drawn[0]?.a, k.ui.drawn[0]?.b]), "[[1,2,3],[4,5,6]]", "grdraw: 3D points keep their z");
}
{
  const k = kit();
  await k.run("(grdraw '(0 0) '(1 1) -1)");
  same(k.ui.drawn[0]?.color, -1, "grdraw: colour -1 is passed through (XOR ink)");
}
{
  const k = kit();
  await k.run("(grdraw '(0 0) '(1 1) 2 1)");
  same(k.ui.drawn[0]?.highlight, true, "grdraw: a non-zero highlight flag highlights");
}
{
  const k = kit();
  await k.run("(grdraw '(0 0) '(1 1) 2 nil)");
  same(k.ui.drawn[0]?.highlight, false, "grdraw: a nil highlight flag does not highlight");
}
{
  const k = kit();
  await k.run("(grdraw '(0 0) '(1 1) 2)");
  same(k.ui.drawn[0]?.highlight, false, "grdraw: no highlight flag is not highlighted");
}
{
  const k = kit();
  same(await k.run("(grdraw '(0 0) '(1 1))"), "ERROR: too few arguments", "grdraw: needs a colour");
  same(k.ui.drawn.length, 0, "grdraw with too few arguments draws nothing");
}
{
  const k = kit();
  same(await k.run("(grdraw '(0 0) '(1 1) 2.5)"), "ERROR: bad argument type: fixnump: 2.5", "grdraw: colour must be an integer");
}
{
  const k = kit();
  same(await k.run("(grdraw 5 '(1 1) 2)"), "ERROR: bad argument type: point: 5", "grdraw: a point must be a list");
}

// ---------------------------------------------------------------- grvecs
{
  const k = kit();
  same(await k.run("(grvecs '(1 (0 0 0) (1 0 0) 3 (0 0 0) (0 1 0)))"), "nil", "grvecs returns nil");
  same(k.ui.drawn.length, 2, "grvecs: two pairs of points make two lines");
  same(k.ui.drawn[0]?.color, 1, "grvecs: first line takes the colour before it");
  same(k.ui.drawn[1]?.color, 3, "grvecs: second line takes its own colour");
  same(JSON.stringify(k.ui.drawn[1]?.b), "[0,1,0]", "grvecs: points are in millimetres");
}
{
  const k = kit();
  await k.run("(grvecs '((0 0 0) (2 0 0)))");
  same(k.ui.drawn[0]?.color, 7, "grvecs with no colour number uses 7");
}
{
  const k = kit();
  await k.run("(grvecs '(1 (0 0 0) (1 0 0) (0 0 0) (0 1 0)) '((1 0 0 5) (0 1 0 0) (0 0 1 0) (0 0 0 1)))");
  same(JSON.stringify([k.ui.drawn[0]?.a, k.ui.drawn[0]?.b]), "[[5,0,0],[6,0,0]]", "grvecs: a translating matrix moves the first line");
  same(JSON.stringify(k.ui.drawn[1]?.b), "[5,1,0]", "grvecs: the matrix moves every point");
}
{
  const k = kit();
  await k.run("(grvecs '(1 (1 1 0) (2 3 0)) '((2 0 0 0) (0 2 0 0) (0 0 2 0) (0 0 0 1)))");
  same(JSON.stringify([k.ui.drawn[0]?.a, k.ui.drawn[0]?.b]), "[[2,2,0],[4,6,0]]", "grvecs: a scaling matrix doubles the points");
}
{
  const k = kit();
  await k.run("(grvecs '((0 0 0) (1 0 0)) nil)");
  same(JSON.stringify(k.ui.drawn[0]?.b), "[1,0,0]", "grvecs: a nil matrix means no change");
}
{
  const k = kit({ units: "ftin" });
  await k.run("(grvecs '(2 (0 0) (10 0)))");
  same(JSON.stringify(k.ui.drawn[0]?.b), "[254,0,0]", "grvecs in feet and inches: 10 units is 254 mm");
}
{
  const k = kit();
  same(await k.run("(grvecs '(1 (0 0 0)))"), "ERROR: grvecs: the vector list ends with one point", "grvecs: a single point at the end is an error");
}
{
  const k = kit();
  same(await k.run("(grvecs '((0 0 0) (1 0 0)) '((1 0 0) (0 1 0) (0 0 1)))"), "ERROR: bad matrix: it needs four rows", "grvecs: a matrix with three rows is an error");
}
{
  const k = kit();
  same(await k.run("(grvecs '((0 0 0) (1 0 0)) '((1 0 0 0) (0 1 0 0) (0 0 1 0) (0 0)))"), "ERROR: bad matrix: each row needs four numbers", "grvecs: a short matrix row is an error");
}

// ---------------------------------------------------------------- grclear and redraw
{
  const k = kit();
  await k.run("(grdraw '(0 0) '(1 1) 1)");
  await k.run("(grdraw '(0 0) '(2 2) 1)");
  same(await k.run("(grclear)"), "nil", "grclear returns nil");
  same(k.ui.drawn.length, 0, "grclear removes the temporary lines");
}
{
  const k = kit();
  await k.run("(grdraw '(0 0) '(1 1) 1)");
  same(await k.run("(redraw)"), "nil", "redraw with no arguments returns nil");
  same(k.ui.drawn.length, 0, "redraw with no arguments clears the temporary lines");
}
{
  const k = withAnswers([{ id: "e1", at: P(0, 0) }, { id: "e1", at: P(0, 0) }]);
  await k.run("(grdraw '(0 0) '(1 1) 1)");
  same(await k.run("(redraw (car (entsel)) 1)"), "nil", "redraw with an entity and mode 1 returns nil");
  same(k.ui.drawn.length, 1, "redraw with an entity leaves the temporary lines alone");
  same(await k.run("(redraw (car (entsel)) 4)"), "nil", "redraw with an entity and mode 4 returns nil");
}
{
  const k = withAnswers([{ id: "e1", at: P(0, 0) }]);
  same(await k.run("(redraw (car (entsel)) 9)"), "ERROR: bad argument type: redraw mode 9", "redraw: a mode outside 1 to 4 is an error");
}
{
  const k = kit();
  same(await k.run('(redraw "x" 1)'), 'ERROR: bad argument type: enamep: "x"', "redraw: first argument must be an entity name");
}

// ---------------------------------------------------------------- grtext
{
  const k = kit();
  same(await k.run('(grtext -1 "Hello")'), "nil", "grtext returns nil");
  same(k.ui.statuses[0], "Hello", "grtext box -1 writes to the status line");
}
{
  const k = kit();
  await k.run('(grtext -2 "Again")');
  same(k.ui.statuses[0], "Again", "grtext box -2 also writes to the status line");
}
{
  const k = kit();
  await k.run('(grtext 0 "Menu box")');
  same(k.ui.statuses.length, 0, "grtext: other box numbers do not change the status line");
}
{
  const k = kit();
  await k.run("(grtext)");
  same(k.ui.statuses[0], "", "grtext with no arguments clears the status line");
}
{
  const k = kit();
  same(await k.run('(grtext -1)'), "ERROR: too few arguments", "grtext: box alone is too few arguments");
}
{
  const k = kit();
  await k.run('(grtext -1 "Status text" 1)');
  same(k.ui.statuses[0], "Status text", "grtext: a highlight flag is accepted");
}

// ---------------------------------------------------------------- grread
{
  const k = withAnswers([{ kind: "move", at: P(1, 2) }]);
  same(await k.run("(grread T)"), "(5 (1.0 2.0 0.0))", "grread: a move gives (5 (x y z))");
  same(k.ui.asked[0]?.method, "event", "grread asks for an event");
}
{
  const k = withAnswers([{ kind: "pick", at: P(10, 20) }]);
  same(await k.run("(grread)"), "(3 (10.0 20.0 0.0))", "grread: a pick gives (3 (x y z))");
}
{
  const k = withAnswers([{ kind: "key", code: 13 }]);
  same(await k.run("(grread)"), "(2 13)", "grread: a key gives (2 code)");
}
{
  const k = withAnswers([{ kind: "rightclick" }]);
  same(await k.run("(grread)"), "(25 0)", "grread: a right-click gives (25 0)");
}
{
  const k = withAnswers([{ kind: "cancel" }]);
  same(await k.run("(grread)"), "ERROR: Function cancelled", "grread: Esc raises Function cancelled");
}
{
  const k = withAnswers([{ kind: "cancel" }]);
  same(await k.run("(grread nil 8)"), "(2 27)", "grread: with allkeys bit 8, Esc gives (2 27)");
}
{
  const k = withAnswers([{ kind: "cancel" }]);
  same(await k.run("(grread nil 0)"), "ERROR: Function cancelled", "grread: allkeys without bit 8 still raises on Esc");
}
{
  const k = withAnswers([{ kind: "pick", at: P(254, 0) }], "ftin");
  same(await k.run("(grread)"), "(3 (10.0 0.0 0.0))", "grread in feet and inches: 254 mm is 10 units");
}
{
  const k = kit();
  same(await k.run("(grread)"), "ERROR: Function cancelled", "grread with no answer left is treated as Esc");
}
{
  const k = withAnswers([{ kind: "move", at: P(0, 0) }, { kind: "key", code: 27 }]);
  await k.run("(grread T)");
  same(await k.run("(grread T)"), "(2 27)", "grread: a key after a move");
}
{
  const k = withAnswers([{ kind: "key", code: 65 }]);
  same(await k.run("(car (grread))"), "2", "grread: the first item of a key event is 2");
}
{
  const k = withAnswers([{ kind: "pick", at: P(3, 4) }]);
  same(await k.run("(type (cadr (grread)))"), "LIST", "grread: a point is a list");
}

done("lisp graphics");
