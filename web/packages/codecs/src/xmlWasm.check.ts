// Checks codecs.wasm's XML (../rust/src/xml.rs) against xml.ts: parseXml's tree or error message, and decodeEntities,
// to the bit. Run from web/:
//   npx tsx packages/codecs/src/xmlWasm.check.ts </dev/null
// On hand-written documents (CDATA, comments, processing instructions, a doctype, the five entities, numeric
// references, unknown and inherited entity names, self-closing tags, repeated attributes, Unicode spaces around =,
// emoji, unclosed and stray tags), on made-up documents (random trees, and the same cut and scrambled), on the text
// XML samples under ~/Desktop/openvwx-scratch/version-samples (collada, kml, gbxml, landxml, citygml, amf; set
// XML_SAMPLES to use another folder), on a ~50 MB document, timed, and on strings with a lone surrogate, which the
// module must refuse (NO_WASM). `npx tsx scripts/rust.ts check` makes sure codecs.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { decodeEntities, parseXml } from "./xml.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../codecs.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `codecs.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const PARSE = 600;
const DECODE = 601;

/** xml.ts's result or message, and the module's: a trap fails, rather than falling back */
function run(f: () => unknown): unknown {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let refused = 0;
let firstDiff = "";

/** A string with an unpaired surrogate cannot be passed to WebAssembly: the module is refused, not compared. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function compareWith(op: number, text: string, ts: unknown, what: string): void {
  if (LONE_SURROGATE.test(text)) {
    refused++;
    if (wasm.call(op, [text]) !== NO_WASM && !firstDiff) firstDiff = `${what}: a lone surrogate was not refused`;
    return;
  }
  compared++;
  const rust = run(() => wasm.strict(op, [text]));
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${what}: ${d}\n     in ${JSON.stringify(text.slice(0, 300))}`;
}
function compareParse(text: string, what: string): void {
  compareWith(PARSE, text, run(() => parseXml(text)), what);
}
function compareDecode(text: string, what: string): void {
  compareWith(DECODE, text, run(() => decodeEntities(text)), what);
}
function report(what: string): void {
  check(!firstDiff, `${what}${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- hand-written documents -------------------------------------------------------------------------------------

const HAND = [
  "<a/>",
  "<a></a>",
  "<a>text</a>",
  "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!-- top -->\n<root><child id='1'>x</child></root>",
  "<!DOCTYPE root [ <!ENTITY x \"y>\"> ]>\n<root>&x;</root>",
  "<!DOCTYPE root SYSTEM 'x.dtd'><root/>",
  "<r><![CDATA[ a < b && c > d ]]> tail &amp; more</r>",
  "<r>&amp; &lt; &gt; &quot; &apos;</r>",
  "<r>&#65;&#x41;&#X41;&#x1F600;&#128512;&#0;&#x10FFFF;&#x110000;&#xD800;&#xDFFF;&#1114112;</r>",
  "<r>&#99999999999999999999999;&#x FFFF;&#;&#x;&#12a;&#xg;</r>",
  "<r>&foo; &constructor; &toString; &hasOwnProperty; &valueOf; &__proto__; &isPrototypeOf; &__defineGetter__;</r>",
  "<r>&unknown &amp</r>",
  "<r a=\"1\" a=\"2\" b='x&amp;y' c=\"&lt;&#65;\"/>",
  "<r a = \"1\" b　= '2'﻿ c = \"3\"/>",
  "<r 1=\"one\" 0=\"zero\" x=\"t\" 1=\"again\" a=\"\"/>",
  "<r a='it\"s' b=\"it's\"></r>",
  "<r a=\"x>y\" b='<z'>t</r>",
  "<r a=\"unclosed></r>",
  "<r a=b c></r>",
  "<r a=\"1\"b=\"2\"/>",
  "<r>😀 emoji 🎉 text &#x1F389;</r>",
  "<r><a>1</a><a>2</a><b><a>3</a></b></r>",
  "<r><a><b></a></b></r>",
  "<r><a></a>",
  "<r></a>",
  "</r>",
  "<r/><s/>",
  "<r/>trailing text",
  "text before <r/>",
  "",
  "   ",
  "<",
  "<r",
  "<r a=\"x",
  "<!-- never ends <r/>",
  "<![CDATA[ never ends",
  "<?pi never ends",
  "<r>a > b</r>",
  "< r/>",
  "<r/ >",
  "<r/x/>",
  "<>x</>",
  "<r>\n  <a>\n    <b x='1'/>\n  </a>\r\n</r>\r",
  "<r>a\rb\nc</r>",
  "<r><!-- c --><?p x?><![CDATA[]]></r>",
  "<r>&#65</r>",
  "<r>&#x41</r>",
  "<root xmlns:xs=\"http://www.w3.org/2001/XMLSchema\"><xs:float>1.5</xs:float></root>",
  "<r a=\"&#xD800;&#x110000;&constructor;\"/>",
  "<r>x&amp;</r >",
  "<r>x</r\n>",
  "<r>x</ r>",
  "<r>x</r a>",
  "<r> x </r>",
];
for (const [i, t] of HAND.entries()) {
  compareParse(t, `hand-written ${i}`);
  compareDecode(t, `hand-written decode ${i}`);
}
report(`${HAND.length} hand-written documents read the same (parseXml and decodeEntities)`);

const ENTITIES = [
  "", "a", "&", "&&", "&amp;", "&amp", "amp;", "&#;", "&#x;", "&#x0;", "&#0;", "&#00065;", "&#x0000000000000041;",
  "&#65536;", "&#55295;", "&#55296;", "&#57343;", "&#57344;", "&#1114111;", "&#1114112;", "&#4294967296;", "&#x7FFFFFFFFFFFFFFF;",
  "&#9999999999999999999999999999999999999999999999999999999;", "&#xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF;",
  "&#x1F600;", "&#128512;", "&#x0D800;", "&#X41;", "&Amp;", "&AMP;", "&x41;", "&#x41;&#x42;", "&lt;&gt;&amp;&quot;&apos;",
  "&constructor;", "&Constructor;", "&valueOf;", "&toLocaleString;", "&isPrototypeOf;", "&propertyIsEnumerable;",
  "&hasOwnProperty;", "&__proto__;", "&__defineGetter__;", "&nbsp;", "&ccedil;", "a&b;c", "&a&lt;", "&&lt;;",
  "😀&amp;🎉", " &#x00A0;", "&#x1f600;", "&#1F600;", "&#x-41;", "&#-41;", "&#+41;", "&#x 41;",
];
for (const [i, s] of ENTITIES.entries()) compareDecode(s, `entity ${i}`);
report(`${ENTITIES.length} entity strings decode the same`);

// ---- made-up documents --------------------------------------------------------------------------------------------

let seed = 6600;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

const NAMES = ["a", "b", "xs:float", "node-1", "1", "x.y", "Rodeo", "_", "ns:deep:name", "__proto__", "constructor", "é"];
const ANAMES = ["id", "name", "1", "0", "x:y", "a.b", "__proto__", "constructor", "值", "k", "k"];
const TEXTS = ["", "1 2 3", "  spaced  ", "a&amp;b", "&lt;tag&gt;", "&#x1F600;", "&bogus;", "😀", "\n\t", "x<y", "&#65;&#x42;", " nbsp ", "&constructor;", "a]]>b", "]]", "&", "&#xD800;"];
const AVALS = ["", "1", "x y", "&amp;", "&quot;q&quot;", "it's", "a\"b", "&#x1F600;", "&unknown;", "&#0;", "é", "&toString;", "<>", "a=b", "/"];
const MISC = [
  "<!-- note -->", "<!-- a -- b -->", "<?pi data?>", "<?xml version='1.0'?>", "<![CDATA[ <raw> & ]]>", "<![CDATA[]]>",
  "<!DOCTYPE r [ <!ELEMENT r ANY> ]>", "<!DOCTYPE r>", "\n", "  \r\n  ", " ", "<!---->",
];

function attrsText(): string {
  const n = int(4);
  let s = "";
  for (let i = 0; i < n; i++) {
    const name = pick(ANAMES);
    const q = rand() < 0.5 ? '"' : "'";
    const val = pick(AVALS);
    const eq = pick(["=", " = ", " =　", "\t=\n", " = "]);
    s += ` ${name}${eq}${q}${val.split(q).join("")}${q}`;
  }
  return s;
}

function element(depth: number): string {
  const name = pick(NAMES);
  const attrs = attrsText();
  if (depth <= 0 || rand() < 0.3) {
    return rand() < 0.5 ? `<${name}${attrs}/>` : `<${name}${attrs}>${pick(TEXTS)}</${name}>`;
  }
  let inner = "";
  const parts = 1 + int(4);
  for (let i = 0; i < parts; i++) {
    const r = rand();
    if (r < 0.5) inner += element(depth - 1);
    else if (r < 0.7) inner += pick(TEXTS);
    else inner += pick(MISC);
  }
  return `<${name}${attrs}>${inner}</${name}>`;
}

function madeUpDoc(): string {
  let doc = "";
  if (rand() < 0.4) doc += pick(["<?xml version=\"1.0\"?>", "<!DOCTYPE r [ <!ENTITY e 'v'> ]>", "<!-- head -->", "\n"]);
  doc += element(1 + int(4));
  if (rand() < 0.2) doc += pick(MISC);
  return doc;
}

const rounds = Number(process.env.XML_WASM_ROUNDS ?? 1);
for (let k = 0; k < 3000 * rounds; k++) {
  const doc = madeUpDoc();
  compareParse(doc, `made-up ${k}`);
  // cut and scrambled: a cut, a deleted character, a stray tag character, a swapped pair
  const r = rand();
  let mangled = doc;
  if (r < 0.25) mangled = doc.slice(0, int(doc.length + 1));
  else if (r < 0.5 && doc.length) {
    const at = int(doc.length);
    mangled = doc.slice(0, at) + doc.slice(at + 1);
  } else if (r < 0.75) {
    const at = int(doc.length + 1);
    mangled = doc.slice(0, at) + pick(["<", ">", "\"", "'", "/", "=", "&", "]]>", "-->", "<!", "</"]) + doc.slice(at);
  } else if (doc.length > 1) {
    const at = int(doc.length - 1);
    mangled = doc.slice(0, at) + doc[at + 1] + doc[at] + doc.slice(at + 2);
  }
  compareParse(mangled, `made-up cut or scrambled ${k}`);
}
for (let k = 0; k < 2000 * rounds; k++) {
  let s = "";
  const n = int(12);
  for (let i = 0; i < n; i++) s += pick(ENTITIES).length ? pick(ENTITIES) : pick(TEXTS);
  compareDecode(s, `made-up decode ${k}`);
}
report(`${(3000 * rounds).toLocaleString("en")} made-up documents, whole, cut and scrambled, and ${(2000 * rounds).toLocaleString("en")} made-up entity strings, read the same`);

// ---- samples ------------------------------------------------------------------------------------------------------

const SAMPLE_DIRS = ["collada", "kml", "gbxml", "landxml", "citygml", "amf"];
const root = process.env.XML_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples`;
let sampleCount = 0;
for (const dir of SAMPLE_DIRS) {
  const folder = join(root, dir);
  if (!existsSync(folder)) continue;
  for (const f of readdirSync(folder, { recursive: true }) as string[]) {
    if (!/\.(dae|kml|xml|gml|amf|gbxml)$/i.test(f)) continue;
    const path = join(folder, f);
    if (!readFileSync(path).length) continue;
    compareParse(readFileSync(path, "utf8"), `${dir}/${f}`);
    sampleCount++;
  }
}
if (sampleCount) report(`${sampleCount} XML samples read the same`);
else console.log("no XML samples found; samples not compared");

// ---- big, timed ---------------------------------------------------------------------------------------------------

{
  // a Collada-like document of about 50 MB: one float_array of ~45 MB, and a few thousand elements around it
  const parts: string[] = ['<?xml version="1.0"?>\n<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">\n'];
  for (let i = 0; i < 2000; i++) parts.push(`  <source id="s${i}"><float_array count="3" id="a${i}">0.1 0.2 ${i}</float_array><technique_common a="&amp;"/></source>\n`);
  const floats: string[] = [];
  let size = 0;
  for (let i = 0; size < 45_000_000; i++) {
    const v = `${(Math.sin(i / 7) * 1000).toFixed(6)} `;
    floats.push(v);
    size += v.length;
  }
  parts.push(`<geometry><mesh><source><float_array count="${floats.length}" id="big">${floats.join("")}</float_array></source></mesh></geometry>\n</COLLADA>\n`);
  const big = parts.join("");

  let t = performance.now();
  const ts = parseXml(big);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = wasm.strict(PARSE, [big]);
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB document reads the same: TypeScript ${tsMs.toFixed(0)} ms, codecs.wasm ${rustMs.toFixed(0)} ms`);
  compared++;
}

// ---- lone surrogates --------------------------------------------------------------------------------------------

{
  const lone = "<r>a\uD800b</r>";
  check(wasm.call(PARSE, [lone]) === NO_WASM, "a parseXml text with a lone surrogate gives NO_WASM");
  check(wasm.call(DECODE, ["&amp;\uDC00"]) === NO_WASM, "a decodeEntities string with a lone surrogate gives NO_WASM");
  check(differ(parseXml(lone), parseXml(lone)) === "", "the lone-surrogate document still reads in TypeScript");
}

// ---- routing ----------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(PARSE, [HAND[3]!]) === NO_WASM, "with no module, wasm.call gives NO_WASM");

console.log(`\n${compared.toLocaleString("en")} inputs compared, ${refused.toLocaleString("en")} with a lone surrogate refused (NO_WASM)`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
