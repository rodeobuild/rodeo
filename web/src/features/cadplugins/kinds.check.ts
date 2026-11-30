// Checks how plug-in files are told apart and sorted into packages (kinds.ts). Run from web/:
//   npx tsx src/features/cadplugins/kinds.check.ts

import { cleanPath, fileKind, isPluginFile, keptBytes, keptText, pythonHost, sortFiles } from "./kinds.ts";

let passed = 0;
function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed++;
}
const text = (s: string): Uint8Array => new TextEncoder().encode(s);

ok(fileKind("a/B.LSP").host === "autolisp" && fileKind("a/B.LSP").role === "program", ".lsp is an AutoLISP program whatever its case");
ok(fileKind("x.dcl").role === "companion", ".dcl comes with a program");
ok(fileKind("x.fas").role === "refused" && /compiled/.test(fileKind("x.fas").why ?? ""), ".fas is refused as compiled");
ok(fileKind("x.rbe").role === "refused" && /encrypted/.test(fileKind("x.rbe").why ?? ""), ".rbe is refused as encrypted");
ok(fileKind("x.rbz").role === "archive" && fileKind("x.rbz").host === "sketchup", ".rbz is a SketchUp archive");
ok(fileKind("x.gh").role === "program" && fileKind("x.ghx").host === "rhino", "Grasshopper definitions are Rhino programs");
ok(fileKind("x.cuix").role === "planned", "an AutoCAD menu file is planned");
ok(fileKind("x.rvb").role === "program" && fileKind("x.rvb").host === "rhino", ".rvb is a Rhino program");
ok(pythonHost("import rhinoscriptsyntax as rs\n") === "rhino", "rs import is Rhino");
ok(pythonHost("# hi\nfrom Rhino.Geometry import Point3d\n") === "rhino", "from Rhino is Rhino");
ok(pythonHost("import vs\n") === "vectorworks", "vs import is Vectorworks");
ok(pythonHost("import os\n") === null, "plain Python is no program's");
ok(fileKind("a.py", "import scriptcontext as sc").host === "rhino", ".py by its imports");
ok(isPluginFile("tool.lsp") && isPluginFile("ext.rbz") && isPluginFile("x.vso") && isPluginFile("x.fas"), "plug-in endings go to the installer (refused ones too, to be told why)");
ok(!isPluginFile("plan.dwg") && !isPluginFile("a.zip") && !isPluginFile("a.py"), "drawings, zips and bare .py files don't");
ok(cleanPath("..\\x\\y.lsp") === null && cleanPath("./a//b.lsp") === "a/b.lsp" && cleanPath("/") === null, "paths are cleaned");
ok(keptText(text("héllo")) === "héllo", "UTF-8 text is kept as text");
ok(keptText(Uint8Array.of(0x63, 0x61, 0x66, 0xe9)) === "café", "Windows text is read as CP1252");
const bin = Uint8Array.of(0, 1, 2, 255);
ok(keptText(bin).startsWith("base64:") && keptBytes(keptText(bin)).join() === bin.join(), "binary survives the round trip");

const sorted = sortFiles(
  [
    { path: "tools/draw.lsp", bytes: text("(defun c:x () 1)") },
    { path: "tools/draw.dcl", bytes: text("x : dialog {}") },
    { path: "tools/icon.png", bytes: Uint8Array.of(0x89, 0x50, 0, 1) },
    { path: "tools/fast.fas", bytes: Uint8Array.of(1, 2, 3) },
    { path: "__MACOSX/tools/._draw.lsp", bytes: text("x") },
    { path: "su/main.rb", bytes: text("puts 1") },
  ],
  "kit.zip",
);
ok(sorted.packages.length === 2, `two packages, got ${sorted.packages.length}`);
const lisp = sorted.packages.find((p) => p.host === "autolisp");
ok(lisp?.name === "kit" && Object.keys(lisp.files).sort().join() === "tools/draw.dcl,tools/draw.lsp,tools/icon.png", `the LISP package has its program, dialog and picture: ${Object.keys(lisp?.files ?? {}).join()}`);
ok(sorted.packages.find((p) => p.host === "sketchup")?.files["su/main.rb"] === "puts 1", "the Ruby package has its script");
ok(sorted.refused.length === 1 && sorted.refused[0]!.path === "tools/fast.fas", "the compiled file is refused with its reason");
ok(sortFiles([{ path: "only.dcl", bytes: text("x") }]).packages.length === 0, "a dialog definition alone makes no package");

const ext = sortFiles([{ path: "tool.rb", bytes: text("puts 1") }, { path: "tool/dialog.html", bytes: text("<html></html>") }, { path: "tool/dialog.js", bytes: text("var a = 1;") }], "tool.rbz");
ok(ext.packages.length === 1 && ext.packages[0]!.host === "sketchup" && "tool/dialog.js" in ext.packages[0]!.files, "an extension's dialog script stays with the extension, not a plug-in of its own");
ok(sortFiles([{ path: "mine.js", bytes: text("// @name Mine") }]).packages[0]?.host === "rodeo", "a .js file alone is a Rodeo plug-in");

console.log(`kinds: ${passed} checks passed`);
