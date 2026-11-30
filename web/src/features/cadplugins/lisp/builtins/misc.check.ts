// Checks of the odds-and-ends family (misc.ts): each case is a short AutoLISP program run in a fresh
// drawing, with its result compared to what AutoCAD gives (or to the value of the function it stands in
// for), or the drawing read back through kit.doc. Run from web/:
//   npx tsx src/features/cadplugins/lisp/builtins/misc.check.ts

import { done, kit, ok, same } from "../checkKit.ts";

const k = kit();
// a fresh drawing for each case that changes the drawing
const fresh = (files?: Record<string, string>) => kit(files ? { files } : {});

// ---- no-ops and T-answers ---------------------------------------------------------------------------------

for (const f of [
  "vmon",
  "gc",
  "mem",
  "expand",
  "alloc",
  "vl-load-all",
  "vl-list-loaded-vlx",
  "vl-unload-vlx",
  "vl-vlx-loaded-p",
  "vl-arx-import",
  "vlisp-compile",
  "acdimenableupdate",
  "tablet",
  "setview",
  "ads",
  "initdia",
  "initcommandversion",
  "startapp",
  "vl-get-resource",
  "arx",
  "xunload",
  "arxunload",
]) {
  same(await k.run(`(${f})`), "nil", `${f} answers nil`);
}

for (const f of ["vl-acad-defun", "vl-acad-undefun", "acad-push-dbmod", "acad-pop-dbmod", "setfunhelp"]) {
  same(await k.run(`(${f} 'x)`), "T", `${f} answers T`);
}

// ---- loading ARX and VBA ----------------------------------------------------------------------------------

same(await k.run('(arxload "x")'), "ERROR: ARXLOAD failed", "arxload raises AutoCAD's text with no fallback");
same(await k.run('(arxload "x" "fallback")'), '"fallback"', "arxload gives its second argument on failure");
same(await k.run('(xload "x")'), "ERROR: XLOAD failed", "xload raises its own text with no fallback");
same(await k.run('(xload "x" 5)'), "5", "xload gives its second argument on failure");
ok((await k.run('(vl-vbarun "m")')).includes("VBA"), "vl-vbarun says VBA can't run in Rodeo");
ok((await k.run('(vl-vbaload "f.dvb")')).includes("VBA"), "vl-vbaload says VBA can't run in Rodeo");
same(await k.run('(ai_abort nil "boom")'), "ERROR: boom", "ai_abort ends with its message");
same(await k.run("(ai_abort nil)"), "ERROR: Function cancelled", "ai_abort with no message says the function was cancelled");

// ---- names and file helpers --------------------------------------------------------------------------------

same(await k.run('(getcname "line")'), '"LINE"', "getcname gives the name in capitals");
same(await k.run('(getcname "_line")'), '"_LINE"', "getcname keeps the underscore");
same(await k.run('(fnsplitl "C:\\\\dir\\\\a.dwg")'), '("C:" "\\\\dir\\\\" "a" ".dwg")', "fnsplitl splits a Windows path");
same(await k.run('(fnsplitl "/home/x/file")'), '("" "/home/x/" "file" "")', "fnsplitl with no extension and no drive");
same(await k.run('(menugroup "ACAD")'), '"ACAD"', "menugroup names the one menu group");
same(await k.run('(menugroup "OTHER")'), "nil", "menugroup is nil for a group that is not loaded");
same(await k.run('(xdroom nil)'), "16383", "xdroom is AutoCAD's limit per entity");
ok(Number(await k.run('(xdsize (list (cons 1000 "hello")))')) > 0, "xdsize gives a positive byte count");
same(await k.run('(vl-file-systime "missing.dwg")'), "nil", "vl-file-systime is nil for a missing file");
{
  const f = fresh({ "a.lsp": "(princ)" });
  same(await f.run('(length (vl-file-systime "a.lsp"))'), "8", "vl-file-systime on a kit file");
}

// ---- layout list, variant aliases ----------------------------------------------------------------------------

{
  const names = k.doc.spaces().filter((s) => s.kind === "sheet").map((s) => s.name);
  const want = names.length ? `(${names.map((n) => `"${n}"`).join(" ")})` : "nil";
  same(await k.run("(layoutlist)"), want, "layoutlist names the sheets (or nil when there are none)");
}
{
  const a = await k.run("(variant-value (vlax-make-variant 7))");
  const b = await k.run("(vlax-variant-value (vlax-make-variant 7))");
  same(a, b, "variant-value is vlax-variant-value");
}
{
  const a = await k.run("(safearray-value (vlax-make-safearray 5 '(0 . 1)))");
  const b = await k.run("(vlax-safearray->list (vlax-make-safearray 5 '(0 . 1)))");
  same(a, b, "safearray-value is vlax-safearray->list");
}

// ---- autoload: a stub that loads the file and runs the command ----------------------------------------------

{
  const f = fresh({ "stub.lsp": '(defun C:STUBCMD () (princ "ran") (princ))' });
  same(await f.run('(autoload "stub.lsp" \'("STUBCMD"))'), "nil", "autoload answers nil");
  same(await f.run('(command "stubcmd")'), "nil", "a command the stub defines runs through command");
  ok(f.printed().includes("ran"), "the command's own text printed");
  await f.run("(C:STUBCMD)");
  ok(f.printed().includes("ran"), "the real function printed");
}
{
  const f = fresh({ "empty.lsp": "(princ)" });
  await f.run('(autoload "empty.lsp" \'("NOTHERE"))');
  const r = await f.run("(C:NOTHERE)");
  ok(r.includes("does not define C:NOTHERE"), "a stub whose file does not define its command says so, and does not loop");
}

// ---- property access by name ----------------------------------------------------------------------------------

{
  const f = fresh();
  await f.run('(command "line" "0,0" "10,0" "")');
  await f.run("(setq e (entlast))");
  const ent = f.doc.all()[0];
  ok(ent !== undefined, "a line exists for the property checks");
  same(await f.run('(getpropertyvalue e "Layer")'), `"${ent?.layer ?? ""}"`, "getpropertyvalue Layer");
  same(await f.run('(= (car (getpropertyvalue e "EndPoint")) 10.0)'), "T", "getpropertyvalue EndPoint x");
  same(await f.run('(= (getpropertyvalue e "Length") 10.0)'), "T", "getpropertyvalue Length");
  same(await f.run('(ispropertyreadonly e "Length")'), "T", "Length is read-only");
  same(await f.run('(ispropertyreadonly e "Layer")'), "nil", "Layer can be set");
  same(await f.run('(setpropertyvalue e "Layer" "WALLS")'), '"WALLS"', "setpropertyvalue answers the value");
  same(f.doc.all()[0]?.layer, "WALLS", "setpropertyvalue moved the line to WALLS in the drawing");
  await f.run("(dumpallproperties e)");
  ok(f.printed().includes("Layer:"), "dumpallproperties prints the properties");
}

// ---- layer states ------------------------------------------------------------------------------------------------

{
  const f = fresh();
  f.doc.setLayer("A", { visible: true });
  f.doc.setCurrentLayer("A");
  same(await f.run('(layerstate-save "S1")'), "T", "layerstate-save answers T");
  same(await f.run('(layerstate-has "S1")'), "T", "layerstate-has finds a saved state");
  same(await f.run('(layerstate-has "NOPE")'), "nil", "layerstate-has is nil for a missing one");
  f.doc.setLayer("A", { visible: false });
  same(f.doc.layer("A")?.visible, false, "layer A hidden before the restore");
  same(await f.run('(layerstate-restore "S1")'), "T", "layerstate-restore answers T");
  same(f.doc.layer("A")?.visible, true, "layerstate-restore shows layer A again");
  same(await f.run('(layerstate-rename "S1" "S3")'), "T", "layerstate-rename answers T");
  same(await f.run('(layerstate-has "S3")'), "T", "the renamed state is there");
  same(await f.run('(layerstate-has "S1")'), "nil", "the old name is gone");
  ok((await f.run('(layerstate-getlayers "S3")')).includes('"A"'), "layerstate-getlayers lists layer A");
  same(await f.run('(layerstate-getnames)'), '("S3")', "layerstate-getnames lists the names");
  same(await f.run('(layerstate-delete "S3")'), "T", "layerstate-delete answers T");
  same(await f.run('(layerstate-getnames)'), "nil", "no names after the delete");
}

// ---- the stubs that answer nil for things Rodeo does not have ------------------------------------------------------

{
  const f = fresh();
  same(await f.run("(layerstate-save)"), "ERROR: too few arguments", "layerstate-save needs its name");
}

done("misc");
