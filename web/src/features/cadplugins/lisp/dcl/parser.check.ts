// Checks for dcl/parser.ts and dcl/base.ts, in Node: every tile kind, nesting, references, inheritance,
// comments, includes, value types, error line numbers, and a dialog using each predefined tile.
// Run: cd web && npx tsx src/features/cadplugins/lisp/dcl/parser.check.ts

import { baseFile } from "./base.ts";
import { DclError, PRIMITIVE_KINDS, parseDcl, resolveAll, resolveTile, valueFlag, valueText, type DclFile, type Tile } from "./parser.ts";

let passed = 0;

function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed++;
}

function same(got: unknown, want: unknown, what: string): void {
  if (got !== want) throw new Error(`FAILED: ${what}\n  got:  ${String(got)}\n  want: ${String(want)}`);
  passed++;
}

/** `fn` must throw a DclError whose message contains `part`; returns the error. */
function throwsDcl(fn: () => unknown, part: string, what: string): DclError {
  try {
    fn();
  } catch (e) {
    if (e instanceof DclError && e.message.includes(part)) {
      passed++;
      return e;
    }
    throw new Error(`FAILED: ${what}: wrong error ${String(e)}`);
  }
  throw new Error(`FAILED: ${what}: no error was raised`);
}

function attr(t: Tile, name: string): string | undefined {
  const v = t.attrs.get(name);
  return v === undefined ? undefined : valueText(v);
}

const base = baseFile();

// 1. every tile kind the dialog code draws
for (const kind of PRIMITIVE_KINDS) {
  const f = parseDcl(`x : ${kind} { }`);
  same(resolveTile(f, "x").type, kind, `tile kind ${kind}`);
}

// 2. kinds the corpus uses that are not tile types are errors, named by line
throwsDcl(() => resolveTile(parseDcl(`x : mine_button { }`), "x"), 'line 1: "mine_button" is not a tile type', "unknown tile type");
{
  const f = parseDcl(`x : dialog {\n  : row {\n    : widget { }\n  }\n}`);
  const e = throwsDcl(() => resolveTile(f, "x"), "widget", "unknown anonymous tile type");
  same(e.line, 3, "unknown tile type is reported on its own line");
}

// 3. nesting
{
  const f = parseDcl(`main : dialog {\n  label = "Title";\n  : row {\n    : text { label = "Name"; }\n    : edit_box { key = "name"; }\n  }\n  : column { : button { key = "b"; } }\n}`);
  const t = resolveTile(f, "main");
  same(t.type, "dialog", "dialog type");
  same(attr(t, "label"), "Title", "dialog label");
  same(t.children.length, 2, "dialog has two children");
  same(t.children[0].type, "row", "first child is a row");
  same(t.children[0].children.length, 2, "row holds two tiles");
  same(t.children[0].children[0].type, "text", "row's first tile is text");
  same(attr(t.children[0].children[1], "key"), "name", "nested key");
  same(t.children[1].children[0].children.length, 0, "button has no children");
  same(attr(t.children[1].children[0], "key"), "b", "deeply nested key");
}

// 4. references to named prototypes and to predefined tiles
{
  const f = parseDcl(`box : edit_box { width = 12; }\nmain : dialog {\n  box;\n  ok_cancel;\n}`, { base });
  const t = resolveTile(f, "main");
  same(t.children.length, 2, "two references: a prototype and a predefined row");
  same(t.children[0].type, "edit_box", "referenced prototype keeps its type");
  same(attr(t.children[0], "width"), "12", "referenced prototype keeps its attributes");
  same(t.children[1].type, "row", "ok_cancel is a row");
  same(t.children[1].children.length, 2, "ok_cancel holds OK and Cancel");
}

// 5. named child tiles are prototypes too
{
  const f = parseDcl(`main : dialog {\n  name : edit_box { key = "nm"; }\n  : row { name; }\n}`);
  const t = resolveTile(f, "main");
  same(t.children[0].type, "edit_box", "named child is a child of the dialog");
  same(t.children[1].children[0].type, "edit_box", "named child used by a later reference");
  same(attr(t.children[1].children[0], "key"), "nm", "reference keeps the named child's attributes");
}

// 6. inheritance: a derived tile takes the base's attributes, then its own override
{
  const f = parseDcl(`a : edit_box { width = 20; edit_width = 8; }\nb : a { key = "x"; width = 30; }`);
  const t = resolveTile(f, "b");
  same(t.type, "edit_box", "derived tile keeps the base type");
  same(attr(t, "width"), "30", "own attribute overrides the base's");
  same(attr(t, "edit_width"), "8", "base attribute not overridden is kept");
  same(attr(t, "key"), "x", "own attribute added");
  same(t.name, "b", "derived tile is named");
}

// 7. inheritance of children, base children first
{
  const f = parseDcl(`p : column { : text_part { label = "t"; } }\nq : p { : button { key = "k"; } }`);
  const t = resolveTile(f, "q");
  same(t.children.length, 2, "derived tile takes base children and adds its own");
  same(t.children[0].type, "text_part", "base child first");
  same(t.children[1].type, "button", "own child after");
}

// 8. a predefined tile derived from again
{
  const f = parseDcl(`mine : ok_button { label = "Go"; }`, { base });
  const t = resolveTile(f, "mine");
  same(t.type, "button", "derived from a predefined button");
  same(attr(t, "label"), "Go", "label overridden");
  ok(valueFlag(t.attrs.get("is_default")), "is_default carried over from ok_button");
}

// 9. comments
{
  const f = parseDcl(`// line comment\n/* block\n comment */ d : text { // trailing\n  label = "a // not a comment"; /* inline */ width = 3;\n}`);
  const t = resolveTile(f, "d");
  same(attr(t, "label"), "a // not a comment", "// inside a string is text");
  same(attr(t, "width"), "3", "attribute after comments");
  same(t.line, 3, "line counted past a block comment");
}
throwsDcl(() => parseDcl(`/* never closed\nx : row { }`), "comment is never closed", "unterminated block comment");

// 10. string escapes
{
  const f = parseDcl(String.raw`d : text { label = "say \"hi\" \\ back\nnext"; }`);
  same(attr(resolveTile(f, "d"), "label"), 'say "hi" \\ back\nnext', "escapes in strings");
}

// 11. number and word values
{
  const f = parseDcl(`d : slider { min_value = -2.5; max_value = 10; alignment = centered; is_enabled = false; }`);
  const t = resolveTile(f, "d");
  const mn = t.attrs.get("min_value");
  ok(mn?.kind === "number" && mn.value === -2.5, "negative decimal number value");
  same(attr(t, "min_value"), "-2.5", "number text kept as written");
  same(attr(t, "max_value"), "10", "integer text");
  ok(t.attrs.get("alignment")?.kind === "word", "reserved word is a word");
  same(attr(t, "alignment"), "centered", "word text");
  ok(!valueFlag(t.attrs.get("is_enabled")), "false is not a true flag");
  ok(valueFlag({ kind: "word", word: "true" }), "true is a true flag");
  ok(valueFlag({ kind: "number", value: 1, text: "1" }), "1 is a true flag");
}

// 12. unknown attributes are kept, not errors
{
  const t = resolveTile(parseDcl(`d : edit_box { heith = 3; width = 2; allow_acept = true; }`), "d");
  same(attr(t, "heith"), "3", "misspelt attribute kept as written");
  same(attr(t, "width"), "2", "known attribute beside it");
}

// 13. top-level order and every name in it
{
  const f = parseDcl(`first : dialog { }\nsecond : dialog { }\nthird : row { }`);
  same(f.order.join(","), "first,second,third", "top-level names in order");
  const all = resolveAll(f);
  same(all.size, 3, "every top-level definition resolves");
}

// 14. includes
{
  const files: Record<string, string> = {
    "inc.dcl": `shared : edit_box { width = 9; }\n@include "deeper.dcl"`,
    "deeper.dcl": `deep : text { label = "deep"; }`,
  };
  const f = parseDcl(`@include "inc.dcl"\nmain : dialog { shared; deep; }`, { include: (n) => files[n] ?? null });
  const t = resolveTile(f, "main");
  same(t.children[0].type, "edit_box", "included prototype used");
  same(attr(t.children[0], "width"), "9", "included prototype's attribute");
  same(t.children[1].type, "text", "nested include used");
  throwsDcl(() => parseDcl(`@include "nope.dcl"`, { include: () => null }), 'cannot find the included file "nope.dcl"', "missing include");
  throwsDcl(() => parseDcl(`@include "x.dcl"`), "not available", "include without a resolver");
  const loop: Record<string, string> = { "a.dcl": `@include "a.dcl"` };
  throwsDcl(() => parseDcl(`@include "a.dcl"`, { include: (n) => loop[n] ?? null }), "nest too deeply", "include loop");
}

// 15. error line numbers and wording
{
  const e1 = throwsDcl(() => parseDcl(`a : row {\n\n  label = ;\n}`), "expected a value", "missing value");
  same(e1.line, 3, "missing value on line 3");
  const e2 = throwsDcl(() => parseDcl(`a : row {\n  width = 3\n}`), 'expected ";"', "missing semicolon");
  same(e2.line, 3, "missing semicolon reported where the next token is");
  const e3 = throwsDcl(() => parseDcl(`a : row {\n width = 1;\n`), "is never closed", "tile never closed");
  same(e3.line, 1, "unclosed tile reported at its opening line");
  const e4 = throwsDcl(() => parseDcl(`a : row {\n  label = "abc\n}`), "string is never closed", "unterminated string");
  same(e4.line, 2, "unterminated string reported at its opening line");
  const e5 = throwsDcl(() => parseDcl(`a : row {\n  x # y;\n}`), 'unexpected character "#"', "bad character");
  same(e5.line, 2, "bad character on its line");
  throwsDcl(() => parseDcl(`42`), "expected a tile definition", "a number at the top level");
  throwsDcl(() => resolveTile(parseDcl(`a : row { nosuch; }`), "a"), 'no tile named "nosuch"', "undefined reference");
  throwsDcl(() => resolveTile(parseDcl(`a : b { }\nb : a { }`), "a"), "defined in terms of itself", "inheritance cycle");
  throwsDcl(() => resolveTile(parseDcl(`a : row {\n  a;\n}`), "a"), "contains itself", "reference cycle");
  ok(new DclError(7, "x").message === "line 7: x", "DclError message starts with the line");
}

// 16. the predefined tiles
{
  same(base.order.length, 14, "base has the fourteen predefined tiles");
  const ok_button = resolveTile(base, "ok_button");
  same(attr(ok_button, "key"), "accept", "ok_button key accept");
  ok(valueFlag(ok_button.attrs.get("is_default")), "ok_button is the default");
  const cancel = resolveTile(base, "cancel_button");
  same(attr(cancel, "key"), "cancel", "cancel_button key cancel");
  ok(valueFlag(cancel.attrs.get("is_cancel")), "cancel_button is the cancel button");
  same(attr(resolveTile(base, "help_button"), "key"), "help", "help_button key");
  same(attr(resolveTile(base, "info_button"), "key"), "info", "info_button key");
  const err = resolveTile(base, "errtile");
  same(err.type, "text", "errtile is text");
  same(attr(err, "key"), "error", "errtile key error");
  same(resolveTile(base, "spacer_0").type, "spacer", "spacer_0 is a spacer");
  same(resolveTile(base, "spacer_1").type, "spacer", "spacer_1 is a spacer");
  same(resolveTile(base, "ok_cancel_help").children.length, 3, "ok_cancel_help holds three buttons");
  same(resolveTile(base, "ok_cancel_help_errtile").children[0].type, "text", "errtile sits above the buttons");
  same(resolveTile(base, "ok_only").children.length, 1, "ok_only holds one button");
  same(resolveTile(base, "ok_cancel_help_info").children.length, 4, "ok_cancel_help_info holds four buttons");
  same(resolveTile(base, "default_button").type, "button", "default_button is a button");
  same(resolveTile(base, "retirement_button").type, "button", "retirement_button is a button");
  same(resolveTile(base, "ok_cancel").type, "row", "ok_cancel is a row");
  same(resolveTile(base, "ok_only").type, "row", "ok_only is a row");
  same(resolveTile(base, "ok_cancel_help_errtile").type, "column", "errtile block is a column");
}

// 17. a dialog that uses each predefined tile
{
  const src = `main : dialog {
    label = "All";
    ok_only;
    ok_cancel;
    ok_cancel_help;
    ok_cancel_help_errtile;
    ok_cancel_help_info;
    spacer_0;
    spacer_1;
    errtile;
    default_button;
    retirement_button;
    : row { ok_button; cancel_button; help_button; info_button; }
  }`;
  const f = parseDcl(src, { base });
  const t = resolveTile(f, "main");
  same(t.type, "dialog", "dialog using predefined tiles");
  same(t.children.length, 11, "every reference and anonymous child kept");
  same(t.children[0].children.length, 1, "ok_only brings its OK button");
  same(t.children[4].type, "row", "ok_cancel_help_info is a row");
  same(t.children[10].children.length, 4, "anonymous row with four predefined buttons");
}

// 18. the base file alone resolves, and a file without it cannot use its names
{
  const all = resolveAll(base);
  ok(all.size === base.order.length, "every predefined tile resolves");
  throwsDcl(() => resolveTile(parseDcl(`a : dialog { ok_button; }`), "a"), 'no tile named "ok_button"', "predefined names need the base file");
}

// 19. the parsed file keeps definitions that are not top level too
{
  const f: DclFile = parseDcl(`main : dialog { inner : text { label = "i"; } }`);
  ok(f.defs.has("inner"), "named child registered as a prototype");
  same(f.order.join(","), "main", "only the top level is in order");
}

console.log(`dcl parser: ${passed} checks passed`);
