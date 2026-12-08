// Checks the XML reader (ghx.ts) against small Grasshopper archives written here by hand. Run from web/:
//   npx tsx packages/grasshopper/src/ghx.check.ts

import { GhFormatError, type GhItem } from "./archive.ts";
import { base64Bytes, parseGhx } from "./ghx.ts";

let passed = 0;
function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed++;
}

/** One archive with the given items and chunks, in the layout the files use. */
function archive(body: string, rootAttrs = ' name="Root"'): string {
  return `﻿<?xml version="1.0" encoding="utf-8" standalone="yes"?>\r\n<!--Grasshopper archive-->\r\n<Archive${rootAttrs}>\r\n${body}\r\n</Archive>\r\n`;
}
const item = (name: string, type: string, code: number, inner: string, index?: number): string =>
  `<item name="${name}"${index === undefined ? "" : ` index="${index}"`} type_name="${type}" type_code="${code}">${inner}</item>`;
const items = (...xs: string[]): string => `<items count="${xs.length}">${xs.join("")}</items>`;
const chunk = (name: string, inner: string, index?: number): string =>
  `<chunk name="${name}"${index === undefined ? "" : ` index="${index}"`}>${inner}</chunk>`;
const chunks = (...xs: string[]): string => `<chunks count="${xs.length}">${xs.join("")}</chunks>`;

/** The one item of a parsed root, for brevity. */
function only(text: string): GhItem {
  const root = parseGhx(archive(items(text)));
  return root.items[0];
}
const valueOfItem = (inner: string, type: string, code: number) => only(item("V", type, code, inner)).value;
const json = (v: unknown) => JSON.stringify(v, (_k, x) => (x instanceof Uint8Array ? Array.from(x) : x));

/** The message of the GhFormatError a call throws, or null when it did not throw one. */
function errorOf(fn: () => unknown): string | null {
  try {
    fn();
  } catch (e) {
    return e instanceof GhFormatError ? e.message : `NOT A GhFormatError: ${(e as Error).message}`;
  }
  return null;
}

// --- the root and the archive tree ---------------------------------------------------------

const empty = parseGhx(archive(items()));
ok(empty.name === "Root", "the root chunk is named after the Archive element");
ok(empty.index === null, "a root with no index has a null index");
ok(empty.items.length === 0 && empty.chunks.length === 0, "an empty archive has no items or chunks");

const withVersion = parseGhx(archive(items(item("ArchiveVersion", "gh_version", 80, "<Major>0</Major><Minor>2</Minor><Revision>2</Revision>"))));
ok(withVersion.items[0].name === "ArchiveVersion", "item name is read");
ok(withVersion.items[0].code === 80 && withVersion.items[0].index === null, "item type code is read, no index");
ok(json(withVersion.items[0].value) === '{"Major":0,"Minor":2,"Revision":2}', "a version item holds Major, Minor and Revision");

const nested = parseGhx(
  archive(
    items(item("Count", "gh_int32", 3, "2")) +
      chunks(
        chunk(
          "Definition",
          items(item("plugin_version", "gh_version", 80, "<Major>1</Major><Minor>0</Minor><Revision>7</Revision>")) +
            chunks(chunk("DocumentHeader", items(item("Preview", "gh_string", 10, "Shaded")))),
        ),
        chunk("Object", items(item("GUID", "gh_guid", 9, "11111111-2222-3333-4444-555555555555")) + chunks(), 0),
      ),
  ),
);
ok(nested.items.length === 1 && nested.chunks.length === 2, "root has one item and two child chunks");
ok(nested.chunks[0].name === "Definition" && nested.chunks[0].index === null, "a chunk without index has a null index");
ok(nested.chunks[0].chunks[0].name === "DocumentHeader", "chunks nest inside chunks");
ok(nested.chunks[0].chunks[0].items[0].value === "Shaded", "the item under a nested chunk is read");
ok(nested.chunks[1].index === 0, "a chunk index is read as a number");
ok(nested.chunks[1].chunks.length === 0, "a chunk with an empty chunks list has no children");
ok(nested.chunks[0].items[0].code === 80, "the plugin version item sits on its chunk");

const idx = parseGhx(archive(items(item("Flag", "gh_bool", 1, "true", -1), item("Label", "gh_string", 10, "x", 4)) + chunks(chunk("param_input", items(), 0), chunk("param_input", items(), 2))));
ok(idx.items[0].index === null, "an item index of -1 is null");
ok(idx.items[1].index === 4, "an item index is read as a number");
ok(idx.chunks.map((c) => c.index).join() === "0,2", "chunks with indexes keep their indexes in file order");

// --- every value type -----------------------------------------------------------------------

ok(valueOfItem("true", "gh_bool", 1) === true, "bool true");
ok(valueOfItem("False", "gh_bool", 1) === false, "bool False (capitalised)");
ok(valueOfItem("-17", "gh_int32", 3) === -17, "int32 negative");
ok(valueOfItem(" 42 ", "gh_int32", 3) === 42, "int32 with spaces is read");
ok(valueOfItem("9223372036854775807", "gh_int64", 4) === "9223372036854775807", "int64 kept as digits");
ok(valueOfItem("637374490990396611", "gh_date", 8) === "637374490990396611", "date kept as its tick count text");
ok(valueOfItem("50.00", "gh_decimal", 7) === "50.00", "decimal kept as its text with its scale");
ok(valueOfItem("1.5", "gh_single", 5) === Math.fround(1.5), "single is a float32 value");
ok(valueOfItem("98.71039", "gh_single", 5) === Math.fround(98.71039), "single rounds to float32");
ok(valueOfItem("0.1", "gh_double", 6) === 0.1, "double is read exactly");
ok(valueOfItem("1E+15", "gh_double", 6) === 1e15, "double in exponent form");
ok(valueOfItem("-2.5e-3", "gh_double", 6) === -0.0025, "double with a negative exponent");
ok(valueOfItem("7086A86B-EA83-451A-B2D6-6F5C1CFEA91F", "gh_guid", 9) === "7086a86b-ea83-451a-b2d6-6f5c1cfea91f", "guid is lower-cased");
ok(valueOfItem("", "gh_string", 10) === "", "an empty string item is the empty string");
ok(valueOfItem("  spaced  ", "gh_string", 10) === "  spaced  ", "string keeps its spaces");
ok(valueOfItem("a &amp; b &lt;c&gt; &quot;q&quot; &apos;x&apos;", "gh_string", 10) === `a & b <c> "q" 'x'`, "the five entities are decoded in strings");
ok(valueOfItem("&#65;&#x42;&#x1F600;", "gh_string", 10) === "AB\u{1F600}", "numeric character references are decoded");
ok(valueOfItem("line one\nline two", "gh_string", 10) === "line one\nline two", "a line break in a string is kept");
ok(valueOfItem("<![CDATA[if a < b && c]]>", "gh_string", 10) === "if a < b && c", "CDATA text is taken as it is");
ok(valueOfItem("<!-- note -->x", "gh_string", 10) === "x", "a comment inside an item is skipped");

const bytes = valueOfItem('<stream length="4">AQIDBA==</stream>', "gh_bytearray", 20) as Uint8Array;
ok(bytes instanceof Uint8Array && json(bytes) === "[1,2,3,4]", "bytearray is decoded from base64");
ok(json(base64Bytes("AQID\nBA==\n")) === "[1,2,3,4]", "base64 ignores line breaks");
ok(json(base64Bytes("")) === "[]", "empty base64 is empty bytes");
ok(json(base64Bytes("/w==")) === "[255]", "base64 with a high byte");
const bmp = valueOfItem('<bitmap length="3">iVBORw==</bitmap>', "gh_drawing_bitmap", 37) as Uint8Array;
ok(bmp.length === 4 && bmp[0] === 0x89 && bmp[1] === 0x50, "bitmap bytes come from the base64 in <bitmap>");

ok(json(valueOfItem("<X>10</X><Y>-4</Y>", "gh_drawing_point", 30)) === '{"X":10,"Y":-4}', "drawing point");
ok(json(valueOfItem("<X>98.71039</X><Y>191.433</Y>", "gh_drawing_pointf", 31)) === json({ X: Math.fround(98.71039), Y: Math.fround(191.433) }), "drawing pointf rounds to float32");
ok(json(valueOfItem("<W>741</W><H>719</H>", "gh_drawing_size", 32)) === '{"W":741,"H":719}', "drawing size");
ok(json(valueOfItem("<W>2</W><H>3</H>", "gh_drawing_sizef", 33)) === '{"W":2,"H":3}', "drawing sizef");
ok(json(valueOfItem("<X>98</X><Y>191</Y><W>202</W><H>20</H>", "gh_drawing_rectanglef", 35)) === '{"X":98,"Y":191,"W":202,"H":20}', "drawing rectanglef");
ok(json(valueOfItem("<X>4</X><Y>4</Y><W>190</W><H>50</H>", "gh_drawing_rectangle", 34)) === '{"X":4,"Y":4,"W":190,"H":50}', "drawing rectangle");
ok(json(valueOfItem("<ARGB>100;150;0;0</ARGB>", "gh_drawing_color", 36)) === '{"A":100,"R":150,"G":0,"B":0}', "colour is A;R;G;B");
ok(json(valueOfItem("<X>1.5</X><Y>-2</Y>", "gh_point2d", 50)) === '{"X":1.5,"Y":-2}', "point2d");
ok(json(valueOfItem("<X>0</X><Y>0</Y><Z>3.25</Z>", "gh_point3d", 51)) === '{"X":0,"Y":0,"Z":3.25}', "point3d");
ok(json(valueOfItem("<X>1</X><Y>2</Y><Z>3</Z><W>4</W>", "gh_point4d", 52)) === '{"X":1,"Y":2,"Z":3,"W":4}', "point4d");
ok(json(valueOfItem("<A>0</A><B>1</B>", "gh_interval1d", 60)) === '{"A":0,"B":1}', "interval1d");
ok(json(valueOfItem("<Au>0</Au><Bu>20</Bu><Av>0</Av><Bv>10</Bv>", "gh_interval2d", 61)) === '{"Au":0,"Bu":20,"Av":0,"Bv":10}', "interval2d");
ok(json(valueOfItem("<Ax>0</Ax><Ay>0</Ay><Az>0</Az><Bx>10</Bx><By>0</By><Bz>-1</Bz>", "gh_line", 70)) === '{"Ax":0,"Ay":0,"Az":0,"Bx":10,"By":0,"Bz":-1}', "line");
const plane = valueOfItem("<Ox>1</Ox><Oy>2</Oy><Oz>3</Oz><Xx>1</Xx><Xy>0</Xy><Xz>0</Xz><Yx>0</Yx><Yy>1</Yy><Yz>0</Yz>", "gh_plane", 72) as Record<string, number>;
ok(Object.keys(plane).length === 9 && plane.Oz === 3 && plane.Yy === 1, "plane has nine fields");
ok(json(valueOfItem("<Major>0</Major><Minor>2</Minor><Revision>2</Revision>", "gh_version", 80)) === '{"Major":0,"Minor":2,"Revision":2}', "version");

// --- the line the errors point at ------------------------------------------------------------

ok(errorOf(() => parseGhx("<Archive name=\"Root\">")) !== null, "a file cut off in the middle is an error");
ok(/is never closed/.test(errorOf(() => parseGhx("<Archive name=\"Root\">")) ?? ""), "an open element at the end is named");
ok(/line 3/.test(errorOf(() => parseGhx("<Archive name=\"Root\">\n<items>\n</chunks>")) ?? ""), "a mismatched end tag reports its line");
ok(/closes <items>/.test(errorOf(() => parseGhx("<Archive name=\"Root\">\n<items>\n</chunks>")) ?? ""), "a mismatched end tag names what it closes");
ok(/line 6/.test(errorOf(() => parseGhx(archive("<items>\n<item name=\"a\" type_name=\"gh_int32\" type_code=\"3\">1</item>\n<item name=\"b\" type_name=\"gh_int32\" type_code=\"3\">x</item>\n</items>"))) ?? ""), "a bad number reports the line of its item");
ok(/bad int "x"|bad int/.test(errorOf(() => parseGhx(archive(items(item("b", "gh_int32", 3, "x"))))) ?? ""), "a bad integer is named");
ok(/unknown entity &nbsp;/.test(errorOf(() => valueOfItem("a&nbsp;b", "gh_string", 10)) ?? ""), "an unknown entity is named");
ok(/bad character reference/.test(errorOf(() => valueOfItem("&#x110000;", "gh_string", 10)) ?? ""), "a character reference past Unicode is refused");
ok(/not well-formed XML at line/.test(errorOf(() => parseGhx("junk")) ?? ""), "text before the root is an XML error with a line");
ok(/root element is <Foo>/.test(errorOf(() => parseGhx("<Foo/>")) ?? ""), "a root that is not Archive is refused");
ok(/unknown type code 999/.test(errorOf(() => parseGhx(archive(items(item("z", "gh_mystery", 999, "1"))))) ?? ""), "an unknown type code is refused");
ok(/has no <Y>/.test(errorOf(() => parseGhx(archive(items(item("p", "gh_point2d", 50, "<X>1</X>"))))) ?? ""), "a composite item missing a field is refused");
ok(/has no name or type_code/.test(errorOf(() => parseGhx(archive("<items><item type_name=\"gh_bool\" type_code=\"1\">true</item></items>"))) ?? ""), "an item with no name is refused");
ok(/colour "1;2;3" is not A;R;G;B/.test(errorOf(() => valueOfItem("<ARGB>1;2;3</ARGB>", "gh_drawing_color", 36)) ?? ""), "a colour with three parts is refused");
ok(/not base64/.test(errorOf(() => base64Bytes("AB!C")) ?? ""), "bytes that are not base64 are refused");
ok(/a second root element|never closed|not well-formed/.test(errorOf(() => parseGhx("<Archive name=\"Root\"/><Archive/>")) ?? "x"), "a second root element is refused");
ok(errorOf(() => parseGhx(archive(items()))) === null, "a good archive does not throw");

// --- layout quirks: BOM, CRLF, attribute quotes, whitespace, empty sections -----------------

const quotes = parseGhx("<Archive name='Root'><items count='1'><item name='Q' type_name='gh_string' type_code='10'>single</item></items></Archive>");
ok(quotes.name === "Root" && quotes.items[0].value === "single", "single-quoted attributes are read");
const spaced = parseGhx("<Archive   name = \"Root\"  >\n  <items count=\"1\" >\n    <item  name=\"S\"  type_name=\"gh_string\"  type_code=\"10\"  >  padded  </item>\n  </items>\n</Archive>");
ok(spaced.items[0].value === "  padded  ", "spaces around attribute equals and in text are kept for strings");
ok(parseGhx("<Archive name=\"Root\"><items count=\"0\"/><chunks count=\"0\"/></Archive>").items.length === 0, "self-closing sections are empty");
ok(parseGhx("<?xml version=\"1.0\"?><!DOCTYPE Archive><Archive name=\"Root\"/>").name === "Root", "a prolog and a DOCTYPE are skipped");
ok(parseGhx("﻿<Archive name=\"Root\"/>").name === "Root", "a byte order mark is skipped");
ok(parseGhx("<Archive name=\"Root\"/>\n\n  \n").name === "Root", "trailing white space after the root is fine");

const crlf = parseGhx(archive(items(item("Text", "gh_string", 10, "one\r\ntwo"))));
ok(crlf.items[0].value === "one\r\ntwo", "CR LF inside a string is kept as written");
const tags = parseGhx(archive(items(item("Name", "gh_string", 10, "a<!--x-->b"))));
ok(tags.items[0].value === "ab", "a comment cut out of the middle of text is joined");

// --- the shape of a real Panel and Number Slider -------------------------------------------

const definition = parseGhx(archive(chunks(chunk("Definition", items(), 0))));
ok(definition.chunks[0].name === "Definition" && definition.chunks[0].index === 0, "a chunk named Definition with index 0 sits under Root");
const slider = parseGhx(
  archive(
    chunks(
      chunk(
        "Object",
        items(item("Name", "gh_string", 10, "Number Slider")) + chunks(chunk("Slider", items(item("Min", "gh_double", 6, "0"), item("Max", "gh_double", 6, "100"), item("Digits", "gh_int32", 3, "3")))),
        0,
      ),
    ),
  ),
);
const sl = slider.chunks[0].chunks[0];
ok(sl.name === "Slider" && sl.items.length === 3, "a slider's Slider chunk has its three items");
ok(sl.items[1].value === 100, "the slider Max is a number");

// the total count of checks above is the number of ok() calls
console.log(`ghx.check.ts: ${passed} assertions passed`);
