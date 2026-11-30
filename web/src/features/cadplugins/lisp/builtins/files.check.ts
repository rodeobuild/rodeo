// Checks for the files family: open, read and write through host.files, findfile, the vl-filename functions and
// directories. Each case is a small AutoLISP program and the prin1 of what it returns. Writes are read back
// through the kit's file map, so a file really was handed over. Run from web/:
//   npx tsx src/features/cadplugins/lisp/builtins/files.check.ts

import { done, kit, ok, same, type Kit } from "../checkKit.ts";

/** A path as an AutoLISP string literal (backslashes doubled, as the reader expects). */
const S = (p: string): string => `"${p.replace(/\\/g, "\\\\")}"`;

/** What prin1 prints for the string v. */
const P = (v: string): string => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** What prin1 prints for a list of strings. */
const L = (items: readonly string[]): string => (items.length === 0 ? "nil" : `(${items.map(P).join(" ")})`);

async function expectAll(k: Kit, cases: readonly (readonly [string, string])[]): Promise<void> {
  for (const [src, want] of cases) same(await k.run(src), want, src);
}

async function expectErrors(k: Kit, srcs: readonly string[]): Promise<void> {
  for (const src of srcs) ok((await k.run(src)).startsWith("ERROR: "), `an error is raised: ${src}`);
}

const k = kit({
  files: {
    "data/Notes.TXT": "one\r\ntwo\r\n",
    "lines.txt": "x\ny",
    "empty.txt": "",
    "ab.txt": "ab",
    "u.txt": "é",
    "t.txt": "old\n",
    "C:/work/a.lsp": "(a)",
    "C:/work/b.dwg": "b",
    "C:/work/sub/c.lsp": "c",
    "C:/other/d.lsp": "d",
  },
});

// Write a file, then read it back line by line.
await expectAll(k, [
  [`(setq f (open ${S("out.txt")} "w"))`, '#<file "out.txt">'],
  ['(write-line "one" f)', '"one"'],
  ['(write-line "two" f)', '"two"'],
  ["(close f)", "nil"],
]);
same(k.files.get("out.txt"), "one\ntwo\n", "the written text is handed over on close");
await expectAll(k, [
  [`(setq r (open ${S("out.txt")} "r"))`, '#<file "out.txt">'],
  ["(read-line r)", '"one"'],
  ["(read-line r)", '"two"'],
  ["(read-line r)", "nil"],
  ["(read-line r)", "nil"],
  ["(close r)", "nil"],
]);

// Append starts from the text already there; the mode letter is not case-sensitive.
await expectAll(k, [
  [`(setq g (open ${S("out.txt")} "a"))`, '#<file "out.txt">'],
  ['(write-line "three" g)', '"three"'],
  ["(close g)", "nil"],
]);
same(k.files.get("out.txt"), "one\ntwo\nthree\n", "append keeps the old lines and adds the new one");
await expectAll(k, [
  [`(setq h (open ${S("out.txt")} "A"))`, '#<file "out.txt">'],
  ['(write-line "four" h)', '"four"'],
  ["(close h)", "nil"],
]);
same(k.files.get("out.txt"), "one\ntwo\nthree\nfour\n", "an upper-case A is append too");
await expectAll(k, [
  [`(setq r2 (open ${S("out.txt")} "R"))`, '#<file "out.txt">'],
  ["(read-line r2)", '"one"'],
  ["(read-line r2)", '"two"'],
  ["(read-line r2)", '"three"'],
  ["(read-line r2)", '"four"'],
  ["(read-line r2)", "nil"],
  ["(close r2)", "nil"],
]);

// Reading: carriage returns are dropped, a last line with no newline still comes, an empty file ends at once.
await expectAll(k, [
  [`(setq n (open ${S("data/Notes.TXT")} "r"))`, '#<file "data/Notes.TXT">'],
  ["(read-line n)", '"one"'],
  ["(read-line n)", '"two"'],
  ["(read-line n)", "nil"],
  ["(close n)", "nil"],
  [`(setq l (open ${S("lines.txt")} "r"))`, '#<file "lines.txt">'],
  ["(read-line l)", '"x"'],
  ["(read-line l)", '"y"'],
  ["(read-line l)", "nil"],
  ["(close l)", "nil"],
  [`(setq e (open ${S("empty.txt")} "r"))`, '#<file "empty.txt">'],
  ["(read-line e)", "nil"],
  ["(close e)", "nil"],
]);

// read-char gives character codes and nil at the end.
await expectAll(k, [
  [`(setq c (open ${S("ab.txt")} "r"))`, '#<file "ab.txt">'],
  ["(read-char c)", "97"],
  ["(read-char c)", "98"],
  ["(read-char c)", "nil"],
  ["(close c)", "nil"],
]);

// Finding a file by its bare name, in another case, or by a full name.
await expectAll(k, [
  [`(open ${S("missing.txt")} "r")`, "nil"],
  [`(open ${S("DATA/notes.txt")} "r")`, '#<file "DATA/notes.txt">'],
  ['(findfile "NOTES.TXT")', P("data/Notes.TXT")],
  ['(findfile "notes.txt")', P("data/Notes.TXT")],
  ['(findfile "data/Notes.TXT")', P("data/Notes.TXT")],
  ['(findfile "missing.txt")', "nil"],
  [`(findfile ${S("C:/work/a.lsp")})`, P("C:/work/a.lsp")],
  ['(findfile "A.LSP")', P("C:/work/a.lsp")],
]);

// Printing to a file: princ, prin1, print and write-char, in order.
await expectAll(k, [
  [`(setq p (open ${S("p.txt")} "w"))`, '#<file "p.txt">'],
  ['(princ "abc" p)', '"abc"'],
  ['(prin1 "q" p)', '"q"'],
  ["(print 5 p)", "5"],
  ["(write-char 65 p)", "65"],
  ["(close p)", "nil"],
]);
same(k.files.get("p.txt"), 'abc"q"\n5 A', "princ, prin1, print and write-char wrote to the file");

// Writing a file that is opened for reading, reading one that is open for writing, and using a closed file.
await expectAll(k, [
  [`(setq rr (open ${S("ab.txt")} "r"))`, '#<file "ab.txt">'],
  [`(setq ww (open ${S("new2.txt")} "w"))`, '#<file "new2.txt">'],
  ['(write-line "x" rr)', "ERROR: write: the file is open for reading, not writing"],
  ["(read-line ww)", "ERROR: read-line: the file is not open for reading"],
  ["(close rr)", "nil"],
  ["(read-line rr)", "ERROR: read-line: the file is closed"],
  ["(close ww)", "nil"],
]);
await expectErrors(k, [
  `(open ${S("x.txt")} "rw")`,
  `(open ${S("x.txt")} "x")`,
  "(close nil)",
  "(read-line 5)",
  "(write-line 5)",
  "(open)",
]);

// Writing mode truncates; append mode creates a missing file.
const trunc = kit({ files: { "t.txt": "old\n" } });
await expectAll(trunc, [
  [`(setq w (open ${S("t.txt")} "w"))`, '#<file "t.txt">'],
  ['(write-line "new" w)', '"new"'],
  ["(close w)", "nil"],
]);
same(trunc.files.get("t.txt"), "new\n", "write mode replaces the old text");
await expectAll(trunc, [
  [`(setq a2 (open ${S("fresh.txt")} "a"))`, '#<file "fresh.txt">'],
  ['(write-line "x" a2)', '"x"'],
  ["(close a2)", "nil"],
]);
same(trunc.files.get("fresh.txt"), "x\n", "append mode creates a missing file");

// Output with no file goes to the console (through host.print); a nil file is the console too.
const con = kit();
await con.run('(write-line "hi")');
same(con.printed(), "hi\n", "write-line with no file prints to the console");
await con.run('(princ "z" nil)');
same(con.printed(), "z", "princ with a nil file prints to the console");
await con.run('(print 7)');
same(con.printed(), "\n7 ", "print with no file prints to the console");

// With no files host, open and findfile give nil.
const bare = kit();
bare.it.host.files = undefined;
await expectAll(bare, [
  ['(open "x.txt" "r")', "nil"],
  ['(open "x.txt" "w")', "nil"],
  ['(findfile "x.txt")', "nil"],
  ['(vl-directory-files "C:/")', "nil"],
]);

// vl-filename-base, -directory and -extension: backslash and forward-slash paths.
await expectAll(k, [
  [`(vl-filename-base ${S("C:\\work\\file.lsp")})`, P("file")],
  [`(vl-filename-base ${S("c:/work/file.lsp")})`, P("file")],
  [`(vl-filename-base ${S("file")})`, P("file")],
  [`(vl-filename-base ${S("file.tar.gz")})`, P("file.tar")],
  [`(vl-filename-base ${S(".bashrc")})`, P(".bashrc")],
  [`(vl-filename-base ${S("C:\\work\\")})`, P("")],
  [`(vl-filename-directory ${S("C:\\work\\file.lsp")})`, P("C:\\work")],
  [`(vl-filename-directory ${S("c:/work/sub/x.lsp")})`, P("c:/work/sub")],
  [`(vl-filename-directory ${S("file.lsp")})`, P("")],
  [`(vl-filename-directory ${S("C:\\file.lsp")})`, P("C:\\")],
  [`(vl-filename-directory ${S("/x.lsp")})`, P("/")],
  [`(vl-filename-directory ${S("C:/a\\b.lsp")})`, P("C:/a")],
  [`(vl-filename-extension ${S("C:\\work\\file.lsp")})`, P(".lsp")],
  [`(vl-filename-extension ${S("a/b.c/file")})`, P("")],
  [`(vl-filename-extension ${S("file.tar.gz")})`, P(".gz")],
  [`(vl-filename-extension ${S(".bashrc")})`, P("")],
  [`(vl-filename-extension ${S("noext")})`, P("")],
]);

// File sizes (bytes of UTF-8), copies, and directory listings with a pattern.
await expectAll(k, [
  [`(vl-file-size ${S("lines.txt")})`, "3"],
  [`(vl-file-size ${S("u.txt")})`, "2"],
  [`(vl-file-size ${S("missing.txt")})`, "nil"],
  [`(vl-file-copy ${S("ab.txt")} ${S("ab2.txt")})`, "T"],
  [`(vl-file-copy ${S("ab.txt")} ${S("ab2.txt")})`, "nil"],
  [`(vl-file-copy ${S("ab.txt")} ${S("ab2.txt")} T)`, "T"],
  [`(vl-file-copy ${S("missing.txt")} ${S("x.txt")})`, "nil"],
]);
same(k.files.get("ab2.txt"), "ab", "the copy has the same text");
await expectAll(k, [
  [`(vl-directory-files ${S("C:\\work")} "*.lsp" 1)`, L(["a.lsp"])],
  [`(vl-directory-files ${S("C:/work")} "*.lsp" 1)`, L(["a.lsp"])],
  [`(vl-directory-files ${S("C:/work")} "*" 1)`, L(["a.lsp", "b.dwg"])],
  [`(vl-directory-files ${S("C:/work")} "*" -1)`, L(["a.lsp", "b.dwg", "sub"])],
  [`(vl-directory-files ${S("C:/work")} "*" 0)`, L(["sub"])],
  [`(vl-directory-files ${S("C:/work")} "*.LSP" 1)`, L(["a.lsp"])],
  [`(vl-directory-files ${S("C:/work")} "?.lsp" 1)`, L(["a.lsp"])],
  [`(vl-directory-files ${S("C:/work")} "*.dwg")`, L(["b.dwg"])],
  [`(vl-directory-files ${S("C:/work")} "*.*" 1)`, L(["a.lsp", "b.dwg"])],
  [`(vl-directory-files ${S("C:/work")} "*.xyz")`, "nil"],
  [`(vl-directory-files ${S("C:/work/sub")} "*" 1)`, L(["c.lsp"])],
  [`(vl-directory-files ${S("C:/nowhere")})`, "nil"],
  [`(length (vl-directory-files ${S("C:/work")} "*" 1))`, "2"],
]);

// Directories: vl-mkdir makes one; a directory also exists while a file is under it.
await expectAll(k, [
  [`(vl-mkdir ${S("C:/new")})`, "T"],
  [`(vl-file-directory-p ${S("C:/new")})`, "T"],
  [`(vl-mkdir ${S("C:/new")})`, "nil"],
  [`(vl-file-directory-p ${S("C:\\work")})`, "T"],
  [`(vl-file-directory-p ${S("C:/work/a.lsp")})`, "nil"],
  [`(vl-file-directory-p ${S("C:/nowhere")})`, "nil"],
  [`(vl-directory-files ${S("C:/")} "*" 0)`, L(["new", "other", "work"])],
]);

// Delete and rename: when the host can do it, the file really changes; when it cannot, nil.
const hasRemove = typeof k.it.host.files?.remove === "function";
const hasRename = typeof k.it.host.files?.rename === "function";
await expectAll(k, [
  [`(vl-file-delete ${S("ab2.txt")})`, hasRemove ? "T" : "nil"],
  [`(vl-file-rename ${S("ab.txt")} ${S("ab3.txt")})`, hasRename ? "T" : "nil"],
]);
if (hasRemove) same(k.files.has("ab2.txt"), false, "the deleted file is gone");
if (hasRename) {
  same(k.files.get("ab3.txt"), "ab", "the renamed file keeps its text under the new name");
  same(k.files.has("ab.txt"), false, "the old name is gone after a rename");
}

// Temporary names: a directory and an extension are put around a unique name.
await expectAll(k, [
  [`(wcmatch (vl-filename-mktemp ${S("tmp")} ${S("C:\\temp")} ".txt") ${S("C:\\temp\\tmp*.txt")})`, "T"],
  [`(wcmatch (vl-filename-mktemp "x" ${S("C:/d")} ".log") "C:/d/x*.log")`, "T"],
  [`(vl-filename-directory (vl-filename-mktemp))`, P("")],
  [`(= (vl-filename-mktemp "a") (vl-filename-mktemp "a"))`, "nil"],
]);

done("files");
