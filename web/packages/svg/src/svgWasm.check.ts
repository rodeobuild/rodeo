// Checks svg.wasm (the Rust in ../rust) against read.ts, part by part: the transform lists, the lengths and fractions, the
// viewBox matrix, the path data (every command, arcs in centre form), the flattened subpaths and the circle arcs. Run
// from web/:
//   npx tsx packages/svg/src/svgWasm.check.ts </dev/null
// On made-up strings (every command letter, separators and their absence, flags run together, numbers in every form,
// units, percentages, transform calls with bad arguments), the same strings cut short and with bytes changed, on the
// d, transform and length attributes of SVG_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/svg), and on a
// path of 300,000 commands, timed. Set SVG_WASM_ROUNDS for more made-up strings (default 1). `npx tsx
// scripts/rust.ts check` makes sure svg.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { NAMED, circleArc, flatten, fraction, lengthPx, parseColor, parsePath, parseTransform, viewBoxMatrix, withEm, type Sub } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../svg.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `svg.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The TypeScript's value, or a marker when it throws; the module's by wasm.strict (a trap or a hand-off fails). */
function both(f: () => unknown, op: number, input: unknown): { ts: unknown; rust: unknown } {
  const run = (g: () => unknown): unknown => {
    try {
      return { value: g() };
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  return { ts: run(f), rust: run(() => wasm.strict(op, input)) };
}

/** A string for a label, with its non-ASCII characters written as escapes. */
const show = (s: string): string => JSON.stringify(s).replace(/[^\x00-\x7f]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

let compared = 0;
let firstDiff = "";
function compare(label: string, ts: () => unknown, op: number, input: unknown): void {
  const r = both(ts, op, input);
  compared++;
  const d = differ(r.rust, r.ts);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

// ---- made-up inputs -----------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const ROUNDS = Number(process.env.SVG_WASM_ROUNDS ?? 1);

const NUMBERS = ["0", "-0", "1", "-1.5", ".5", "-.25", "5.", "1e3", "2.5E-2", "1e+2", "1e", "+3", "--1", "0x10", "1_0", "NaN", "Infinity", "-Infinity", "", "1.2.3", "12345678901234567890", "1e400", "-0.0", "3"];
const SEPS = [" ", ",", " , ", "", "\n", "\t", ", ", " ", " ", "﻿"];
const LETTERS = "MmLlHhVvCcSsQqTtAaZz";

/** A path-data string built from commands, numbers, flags and separators, with the odd garbage thrown in. */
function pathText(): string {
  const parts: string[] = [];
  const cmds = 1 + int(14);
  for (let c = 0; c < cmds; c++) {
    if (rand() < 0.05) parts.push(pick(["#", "x", "é", "!", "é", "(", "a"]));
    const letter = rand() < 0.9 ? pick(LETTERS.split("")) : pick(["M", "m", "Z", "z", "q", "E"]);
    parts.push(letter);
    const k = pick([0, 1, 2, 4, 6, 7, 2, 2]);
    for (let j = 0; j < (rand() < 0.2 ? k + int(3) : k); j++) {
      if (letter.toUpperCase() === "A" && (j === 3 || j === 4) && rand() < 0.8) {
        parts.push(pick(["0", "1"]), pick(SEPS));
        continue;
      }
      parts.push(rand() < 0.85 ? String(Math.round((rand() * 200 - 100) * 100) / 100) : pick(NUMBERS));
      parts.push(pick(SEPS));
    }
  }
  return parts.join("");
}

function transformText(): string {
  const names = ["matrix", "translate", "scale", "rotate", "skewX", "skewY", "bogus", "Rotate", "translate ", "scale\n", "rotate(", "x"];
  const calls: string[] = [];
  const n = 1 + int(4);
  for (let i = 0; i < n; i++) {
    const count = pick([0, 1, 2, 3, 4, 6, 6, 7]);
    const args = Array.from({ length: count }, () => (rand() < 0.85 ? String(Math.round((rand() * 40 - 20) * 10) / 10) : pick(NUMBERS))).join(pick([" ", ",", ", ", "  ", "\n"]));
    calls.push(`${pick(names)}${pick(["", " ", "\t"])}(${args}${rand() < 0.05 ? "" : ")"}${pick(["", " ", ","])}`);
  }
  if (rand() < 0.1) calls.push("junk");
  return calls.join(pick([" ", ",", ""]));
}

function lengthText(): string {
  const unit = pick(["", "px", "mm", "cm", "in", "pt", "pc", "em", "ex", "cap", "ch", "ic", "%", "pxx", "e", " px", " %", "PX", "\t", "em "]);
  const num = pick(NUMBERS.concat(["10", "2.5", "100", "0.001", "-3e2"]));
  return `${pick(["", " ", "\n"])}${num}${unit}${pick(["", " ", "\n", "  "])}`;
}

function mangle(s: string): string {
  if (s.length === 0 || rand() < 0.5) return s;
  const i = int(s.length);
  if (rand() < 0.5) return s.slice(0, i);
  return s.slice(0, i) + pick(["-", "e", "(", ")", " ", "9", ".", "M", "z", ",", "1"]) + s.slice(i + 1);
}

const EMS = [16, 12, 0, 1, 2.5];
const REFS = [0, 100, 960, -50, 12.5];

for (let round = 0; round < ROUNDS; round++) {
  for (let k = 0; k < 2000; k++) {
    const t = transformText();
    for (const s of [t, mangle(t)]) {
      compare(`transform ${JSON.stringify(s)}`, () => parseTransform(s), 2, s);
    }
    const l = lengthText();
    const em = pick(EMS);
    const ref = pick(REFS);
    for (const s of [l, mangle(l)]) {
      compare(`length ${JSON.stringify(s)} em ${em} ref ${ref}`, () => withEm(em, () => lengthPx(s, ref)), 3, [s, ref, em]);
    }
    const fr = pick([lengthText(), "50%", "0.5", " 1 ", "150%", "-0.2", "", "abc", "1e-1", "1 "]);
    compare(`fraction ${JSON.stringify(fr)}`, () => fraction(fr), 5, fr);
    const vb = [int(20) - 5, int(20) - 5, pick([0, 1, 10, 2.5, -4, 100]), pick([1, 10, 0, 3])];
    const vw = pick([50, 0, 100.5, 7]);
    const vh = pick([60, 0, 20]);
    const par = pick(["", "none", "xMidYMid", "xMinYMin slice", "defer xMaxYMax meet", "xMinYMax", "slice", "defer", "  xMinYMid   meet  ", "bogus"]);
    compare(`viewBox ${JSON.stringify([vb, vw, vh, par])}`, () => viewBoxMatrix({ x: vb[0]!, y: vb[1]!, w: vb[2]!, h: vb[3]! }, vw, vh, par), 4, [vb, vw, vh, par]);
  }
  for (let k = 0; k < 3000; k++) {
    const d = pathText();
    for (const s of [d, mangle(d), mangle(mangle(d))]) {
      compare(`path ${JSON.stringify(s.slice(0, 300))}`, () => parsePath(s), 6, s);
      compare(`flatten ${JSON.stringify(s.slice(0, 300))}`, () => parsePath(s).map(flatten), 7, s);
      const m = [1, 0, 0, 1, 0, 0].map((v) => (rand() < 0.3 ? pick([2, -1, 0, 0.5, 1e-12, -0]) : v)) as [number, number, number, number, number, number];
      compare(`circleArc ${JSON.stringify(s.slice(0, 300))}`, () => parsePath(s).map((sub: Sub) => circleArc(sub, m)), 8, [s, m]);
    }
  }
}
check(!firstDiff, `made-up transforms, lengths, fractions, viewBoxes and paths read the same (${compared} compared)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- colours ----------------------------------------------------------------------------------------------------------

function colourText(): string {
  const names = [...NAMED.keys()];
  const nums = ["0", "255", "128", "300", "-20", "50%", "100%", "12.5", "1e2", "0.5", "abc", "", "NaN", "-0", "33.3%", "#f00", "+7", "1.5e1"];
  const sep = () => pick([" ", ", ", ",", " / ", "/", "  ", "\t", ",,"]);
  switch (int(9)) {
    case 0:
      return pick([...names, "currentColor", "CURRENTCOLOR", "transparent", "Transparent", "nonesuch", "", "  red  ", "RED"]);
    case 1: {
      const n = pick([3, 4, 6, 8, 2, 5, 1, 7]);
      const digits = "0123456789abcdefABCDEF";
      return "#" + Array.from({ length: n }, () => digits[int(digits.length)]).join("") + pick(["", "", "g", " "]);
    }
    case 2:
      return `${pick(["rgb", "rgba", "RGB", "hsl", "hsla", "rgba ", "rgb "])}(${pick(nums)}${sep()}${pick(nums)}${sep()}${pick(nums)}${rand() < 0.5 ? sep() + pick(nums) : ""})`;
    case 3:
      return `rgb(${[int(256), int(256), int(256)].join(", ")})`;
    case 4:
      return `hsl(${int(720) - 180}${pick(["", "deg", ""])}, ${int(120)}%, ${int(120)}%)`;
    case 5:
      return `hsla(${pick(nums)}, ${pick(nums)}, ${pick(nums)}, ${pick(nums)})`;
    case 6:
      return pick(["rgb()", "rgb(1)", "rgb(1,2,3,4,5)", "rgb(1,2,3)x", "rgb(1,\n2,3)", "rgb(1,2,3", "rgba(1,2,3,0.5)", "hsl(10 20% 30%)", "hsl(,,)", "rgb( 1 2 3 )", "rgb(1 2 3 / 50%)", "hsl(120deg 100% 50% / .5)", "rgb(1,2,3) ", "rgb( 1,2,3)"]);
    case 7:
      return `rgb(${int(300) - 20}.${int(100)}, ${int(300)}, 1e2)`;
    default:
      return `#${pick(["ff8800", "00FF0080", "abc", "abcd", "12345", "0a0b0c0d"])}`;
  }
}

for (let k = 0; k < 4000 * ROUNDS; k++) {
  const c = colourText();
  for (const s of [c, mangle(c)]) compare(`colour ${JSON.stringify(s)}`, () => parseColor(s), 10, s);
}
for (const name of NAMED.keys()) compare(`named ${name}`, () => parseColor(name), 10, name);
check(!firstDiff, `made-up colours read the same (${compared} compared so far)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- style sheets, selectors and entities ------------------------------------------------------------------------------

import { matchesComplex, Out, parseComplex, parseSheet, parseSvg, parseSvgReport, expandEntities, shapesTable, styleTable, type SvgReport } from "./read.ts";
import { parseSvg as routedParse, parseSvgFile, parseSvgReport as routedReport } from "./index.ts";
import { gzipSync } from "node:zlib";
import { gunzip } from "@rodeo.build/codecs";
import { parseXml, type XmlNode } from "@rodeo.build/codecs";

const TAGS = ["rect", "g", "svg:rect", "*", "path", "a", "x:y", "text", "tspan", "G", "circle"];
const CLASSES = [".a", ".b", ".c-d", ".e_f", ".1x", "._", ".q"];
const IDS = ["#i", "#j", "#k-l", "#m1", "#"];
const ATTRS = [
  "[fill]", "[fill=red]", "[fill='red']", '[fill="a b"]', "[data-x=bar]", "[class~=a]", "[x=1 ]", "[constructor]", "[__proto__]", "[toString]",
  '["quoted]bracket"]', "[a:b]", "[ bad ]", "[x=]", "[ x = y ]", "[x='a]b']", "[hasOwnProperty=q]", "[valueOf]", "[=x]", "[x y]",
];
const COMBI = [" ", " > ", ">", " ", "  ", "+", "~", ">>", "> ", ":hover", "::before", "", ".a.b", "#i#j"];

function selectorText(): string {
  const n = 1 + int(4);
  let out = "";
  for (let i = 0; i < n; i++) {
    const compound = [pick(TAGS), pick(CLASSES), pick(IDS), pick(ATTRS), pick(["", "", "", "*"])];
    const k = 1 + int(3);
    let c = "";
    for (let j = 0; j < k; j++) c += pick(compound);
    out += (i ? pick(COMBI) : "") + c;
  }
  if (rand() < 0.1) out = pick(["", " ", ">a", "a>", "a + b", "a ~ b", "[x", "a,b", "'x'"]);
  return out;
}

function sheetText(): string {
  const rules: string[] = [];
  const n = 1 + int(5);
  for (let i = 0; i < n; i++) {
    const sels = Array.from({ length: 1 + int(3) }, () => selectorText()).join(pick([",", ", ", " ,\n"]));
    const decls = Array.from({ length: int(4) }, () => pick(["fill: red", "STROKE : blue !important", "fill-opacity:0.5 ! important", "stroke-width:2;", "opacity:  50%", "bogus", ":x", "fill:", "color: rgb(1,2,3)", "font-size: 12px;;", "a: 'x;y'", "clip-path: url(#c)"])).join(pick(["; ", ";", " ;\n"]));
    rules.push(`${sels} { ${decls} }`);
  }
  if (rand() < 0.2) rules.push("/* comment { } */");
  if (rand() < 0.1) rules.push("@media screen { rect { fill: red } }");
  if (rand() < 0.1) rules.push("/* unclosed");
  if (rand() < 0.05) rules.push("rect {");
  return rules.join(pick(["\n", " ", ""]));
}

function entityDoc(): string {
  const decl = () => pick([
    '<!ENTITY a "<rect/>">', "<!ENTITY b 'x'>", '<!ENTITY c SYSTEM "file.xml">', '<!ENTITY d PUBLIC "p" "q">', '<!ENTITY % pe "x">',
    '<!ENTITY e "&a;&a;">', '<!ENTITY f "&e;&e;&e;&e;">', '<!ENTITY g "&g;">', '<!ENTITY h "&missing;">', '<!ENTITY i "red">', '<!ENTITY  j  "y.z-w">',
    "<!ENTITY k 'a&b'>", '<!ENTITY l "">', '<!ENTITY m "&amp;">', '<!ENTITY n "</g>">', '<!ENTITY o SYSTEMX "1">', "<!ENTITY p SYSTEM 'x'>",
  ]);
  const subset = Array.from({ length: int(5) }, decl).join(pick(["\n", " ", ""]));
  const body = pick([
    "<svg><rect fill='&i;'/>&a;<g>&b;&e;</g></svg>", "<svg>&c; &f; &h; &k; &m; &j;</svg>", "<svg>&g;</svg>", "<svg>&o;&p;&d;&n;</svg>",
    "<svg>&#65;&a&b;&;&1;</svg>", "<svg>&l;&unknown;</svg>",
  ]);
  const doctype = pick([`<!DOCTYPE svg [${subset}]>`, `<!DOCTYPE svg [${subset}] >`, `<!DOCTYPE svg>`, `<!DOCTYPE svg [${subset}`, `<!DOCTYPE svg [${subset}]>x`]);
  return `<?xml version="1.0"?>\n${doctype}\n${body}`;
}

function randomDoc(depth = 0): string {
  const tag = pick(["svg", "g", "rect", "a", "svg:g", "path"]);
  const attrs = [pick(["", ' class="a"', ' class="a b"', ' id="i"', ' id="j"', ' fill="red"', ' x="1"', ' class="c-d"', ' constructor="x"', ' __proto__="y"'])].join("");
  const kids = depth < 3 ? Array.from({ length: int(3) }, () => randomDoc(depth + 1)).join("") : "";
  return `<${tag}${attrs}>${kids}</${tag}>`;
}

/** The elements of the parsed document in document order, each with whether the TypeScript's selector matches it. */
function tsMatches(sel: string, text: string): boolean[] | null {
  const c = parseComplex(sel);
  if (!c) return null;
  const root = parseXml(text) as XmlNode;
  const parents = new Map<XmlNode, XmlNode>();
  const out: boolean[] = [];
  const walk = (n: XmlNode): void => {
    out.push(matchesComplex(c, n, (x) => parents.get(x)));
    for (const ch of n.children) {
      parents.set(ch, n);
      walk(ch);
    }
  };
  walk(root);
  return out;
}

for (let k = 0; k < 4000 * ROUNDS; k++) {
  const s = selectorText();
  for (const t of [s, mangle(s)]) compare(`selector ${show(t)}`, () => {
    const c = parseComplex(t);
    return c ? { links: c.links, spec: c.spec } : null;
  }, 11, t);
}
for (let k = 0; k < 1500 * ROUNDS; k++) {
  const css = sheetText();
  for (const c of [css, mangle(css)]) {
    compare(`sheet ${JSON.stringify(c.slice(0, 200))}`, () => {
      const notes = new Out();
      const rules = parseSheet(c, notes);
      return { rules, notes: notes.notes };
    }, 12, c);
  }
}
for (let k = 0; k < 1500 * ROUNDS; k++) {
  const doc = entityDoc();
  for (const d of [doc, mangle(doc)]) {
    compare(`entities ${JSON.stringify(d.slice(0, 200))}`, () => {
      const out = new Out();
      return { text: expandEntities(d, out), notes: out.notes };
    }, 13, d);
  }
}
for (let k = 0; k < 800 * ROUNDS; k++) {
  const doc = randomDoc();
  const s = selectorText();
  compare(`matches ${JSON.stringify(s)} in ${doc.slice(0, 200)}`, () => tsMatches(s, doc), 14, [s, doc]);
}
check(!firstDiff, `selectors, style sheets, entities and matching read the same (${compared} compared so far)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the public samples ---------------------------------------------------------------------------------------------

const SAMPLES = process.env.SVG_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/svg");
function svgFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...svgFiles(p));
    else if (/\.svg$/i.test(name)) out.push(p);
  }
  return out;
}
const files = svgFiles(SAMPLES);
let sampleCount = 0;
for (const f of files) {
  const text = readFileSync(f, "utf8");
  const ds = [...text.matchAll(/\sd\s*=\s*"([^"]*)"/g)].map((m) => m[1]!).slice(0, 200);
  const trs = [...text.matchAll(/\stransform\s*=\s*"([^"]*)"/g)].map((m) => m[1]!).slice(0, 200);
  const lens = [...text.matchAll(/\s(?:width|height|x|y|r|rx|stroke-width|font-size)\s*=\s*"([^"]*)"/g)].map((m) => m[1]!).slice(0, 200);
  for (const d of ds) {
    compare(`sample path ${f}`, () => parsePath(d), 6, d);
    compare(`sample flatten ${f}`, () => parsePath(d).map(flatten), 7, d);
    sampleCount++;
  }
  for (const t of trs) compare(`sample transform ${f}`, () => parseTransform(t), 2, t);
  for (const l of lens) compare(`sample length ${f}`, () => withEm(16, () => lengthPx(l, 960)), 3, [l, 960, 16]);
}
// ---- the reader's style table: declarations, computed styles, paints, gradients and dashes ------------------------

const PAINTS = [
  "none", "red", "url(#g1)", "url('#g2') blue", "URL(#g3)", "url(#missing) red", "url(#p1)", "currentColor", "#abc", "rgb(1,2,3)",
  "transparent", "bogus", "inherit", 'url("#g4")', "url(#g1 )", "url(#g2)\n", "url(#g1) url(#g2)", "url(#s1)", "hsl(120 50% 50% / 0.5)", "url( #g3 )",
];
const DASHES = ["none", "", "5 3", "4,2,1", "0 0", "-1 2", "1em 2ex", "10%", "3 bogus", "2mm,1cm", "5", "1e400 1", "  "];
const GRADIENT_ATTRS = [
  "x1='10%' y1='0%' x2='100%' y2='50%'", "x1='5' x2='40'", "cx='50%' cy='40%' r='30%'", "cx='20' cy='20' r='10'", "r='-3'", "r='0'",
  "fx='10%' fy='3'", "gradientUnits='userSpaceOnUse' cx='5' r='9'", "spreadMethod='reflect' x2='1'", "gradientTransform='rotate(30)' x2='0.5'",
  "gradientTransform='scale(2 1) skewX(10)'", "", "x2='0%'",
];

function styleDoc(): string {
  const grads: string[] = [];
  const ids = ["g1", "g2", "g3", "g4", "s1"];
  for (const id of ids.slice(0, 4)) {
    const kind = pick(["linearGradient", "radialGradient", "linearGradient", "radialGradient", "pattern"]);
    if (kind === "pattern") {
      grads.push(`<pattern id='${id}'/>`);
      continue;
    }
    const href = rand() < 0.3 ? ` href='#${pick(ids)}'` : rand() < 0.1 ? ` xlink:href='#${pick(ids)}'` : "";
    const stops = Array.from(
      { length: int(4) },
      () => `<stop offset='${pick(["0", "0.5", "1", "30%", "0.2", "2", "-1", "abc", ""])}' ${pick(["", "stop-color='red'", "style='stop-color: #0f0; stop-opacity: 0.5'", "stop-color='currentColor'", "stop-color='bogus'", "stop-opacity='50%'"])}/>`,
    ).join("");
    grads.push(`<${kind} id='${id}' ${pick(GRADIENT_ATTRS)}${href}>${stops}</${kind}>`);
  }
  grads.push(`<linearGradient id='s1' x2='1'><stop offset='0.5' stop-color='green'/></linearGradient>`);
  const sheet = rand() < 0.4 ? `<style>${sheetText()} g { fill: ${pick(PAINTS)} } rect.a { stroke: ${pick(PAINTS)} !important; stroke-dasharray: ${pick(DASHES)} }</style>` : "";
  const kids = Array.from({ length: 1 + int(6) }, () => {
    const tag = pick(["g", "rect", "path", "text"]);
    const attrs = [
      rand() < 0.6 ? ` fill='${pick(PAINTS)}'` : "",
      rand() < 0.6 ? ` stroke='${pick(PAINTS)}'` : "",
      rand() < 0.4 ? ` stroke-dasharray='${pick(DASHES)}'` : "",
      rand() < 0.3 ? ` color='${pick(["red", "blue", "bogus", "inherit", "#f00"])}'` : "",
      rand() < 0.3 ? ` opacity='${pick(["0.5", "50%", "2", "-1", "x"])}'` : "",
      rand() < 0.3 ? ` visibility='${pick(["hidden", "visible", "collapse", "bogus", "inherit"])}'` : "",
      rand() < 0.3 ? ` class='a b'` : "",
      rand() < 0.2 ? ` id='${pick(ids)}'` : "",
      rand() < 0.3 ? ` style='fill:${pick(PAINTS)}; stroke-width: ${pick(["2", "1mm", "5%", "x"])}; fill-opacity: 0.3 !IMPORTANT; stroke-opacity: ${pick(["50%", "1", "2"])}'` : "",
      rand() < 0.2 ? ` font-size='${pick(["12", "2em", "bogus"])}' text-anchor='${pick(["middle", "end", "bogus", "start"])}' paint-order='${pick(["stroke fill", "normal", "fill fill", "markers", "bogus"])}'` : "",
      rand() < 0.2 ? ` fill-rule='${pick(["evenodd", "nonzero", "x"])}' stroke-width='${pick(["3", "2mm", "x"])}'` : "",
    ].join("");
    const inner = tag === "g" && rand() < 0.4 ? `<rect class='a' fill='${pick(PAINTS)}' stroke='${pick(PAINTS)}'/>` : "";
    return `<${tag}${attrs}>${inner}</${tag}>`;
  });
  return `<svg xmlns='http://www.w3.org/2000/svg' width='100' height='50' viewBox='0 0 100 50'>${sheet}<defs>${grads.join("")}</defs>${kids.join("")}</svg>`;
}

for (let k = 0; k < 500 * ROUNDS; k++) {
  const doc = styleDoc();
  compare(`style table ${show(doc.slice(0, 200))}`, () => styleTable(doc), 20, doc);
}
check(!firstDiff, `the reader's style table (declarations, computed styles, paints, gradients, dashes) reads the same (${compared} compared so far)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

let styleCount = 0;
let selectorCount = 0;
for (const f of files) {
  const text = readFileSync(f, "utf8");
  const styles = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]!);
  for (const st of styles) {
    compare(`sample sheet ${f}`, () => {
      const notes = new Out();
      return { rules: parseSheet(st, notes), notes: notes.notes };
    }, 12, st);
    styleCount++;
  }
  compare(`sample entities ${f}`, () => {
    const out = new Out();
    return { text: expandEntities(text, out), notes: out.notes };
  }, 13, text);
  // every selector the sheets name, matched against the document's elements (the attribute and Object.prototype names too)
  const sels = styles.flatMap((st) => [...st.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1]!.split(",")).map((s) => s.trim())).filter(Boolean).slice(0, 40);
  for (const sel of sels) {
    compare(`sample selector ${show(sel)} in ${f}`, () => tsMatches(sel, text), 14, [sel, text]);
    selectorCount++;
  }
}
check(!firstDiff, `the sample sheets (${styleCount}), entities and selectors (${selectorCount}) read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
check(!firstDiff, `the public samples read the same (${files.length} files, ${sampleCount} paths${files.length ? "" : ", none found"})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the shapes: every element's shapes and text, in document order -------------------------------------------------

const SHAPE_TAGS = ["rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "text", "g", "rect", "path", "text", "svg", "a"];
const q = (v: string): string => `"${v.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`;
function lenAttr(): string {
  return pick(["0", "10", "2.5", "-4", "50%", "1em", "2mm", "bogus", "", "1e3", "100%", " 7 ", "12px", "-0", "3e400"]);
}
function pointsText(): string {
  const items = Array.from({ length: int(9) }, () => pick(["1", "2.5", "-3", "4e1", ".5", "x", "1.", "1 2", "5.e2", "-.5", "+7"]));
  return items.join(pick([" ", ",", " , ", ""]));
}
function shapeDoc(): string {
  const at = (name: string, p: number, gen: () => string): string => (rand() < p ? ` ${name}=${q(gen())}` : "");
  const kids = Array.from({ length: 1 + int(6) }, () => {
    const tag = pick(SHAPE_TAGS);
    const attrs = [
      at("x", 0.6, lenAttr), at("y", 0.6, lenAttr), at("width", 0.6, lenAttr), at("height", 0.6, lenAttr),
      at("rx", 0.35, lenAttr), at("ry", 0.35, lenAttr), at("r", 0.4, lenAttr), at("cx", 0.4, lenAttr), at("cy", 0.4, lenAttr),
      at("x1", 0.3, lenAttr), at("y1", 0.3, lenAttr), at("x2", 0.3, lenAttr), at("y2", 0.3, lenAttr),
      at("points", 0.4, pointsText), at("d", 0.5, pathText), at("transform", 0.4, transformText),
      at("dx", 0.15, lenAttr), at("dy", 0.15, lenAttr), at("rotate", 0.15, () => pick(["0", "45", "-90", "10 20", "x", "90deg", ""])),
      at("fill", 0.6, () => pick(PAINTS)), at("stroke", 0.6, () => pick(PAINTS)),
      at("stroke-width", 0.4, () => pick(["2", "1mm", "5%", "x", "0", "-1", "3em"])),
      at("stroke-dasharray", 0.3, () => pick(DASHES)), at("fill-rule", 0.3, () => pick(["evenodd", "nonzero", "x"])),
      at("paint-order", 0.2, () => pick(["stroke fill", "normal", "fill fill", "markers", "bogus", "stroke"])),
      at("font-size", 0.2, () => pick(["12", "2em", "bogus", "8mm"])), at("text-anchor", 0.2, () => pick(["middle", "end", "bogus", "start"])),
      at("color", 0.2, () => pick(["red", "blue", "bogus", "currentColor"])), at("opacity", 0.2, () => pick(["0.5", "50%", "2"])),
      at("visibility", 0.1, () => pick(["hidden", "visible", "collapse"])), at("fill-opacity", 0.2, () => pick(["0.5", "50%"])),
      at("style", 0.2, () => `fill:${pick(PAINTS)}; stroke-width: 2`),
    ].join("");
    const body = tag === "text" ? pick(["hello", "  a   b ", "", "x&amp;y", "\n t \t", "2"]) : "";
    const inner = tag === "text" || tag === "a"
      ? Array.from({ length: int(3) }, () => `<tspan${at("x", 0.5, lenAttr)}${at("y", 0.5, lenAttr)}${at("dx", 0.3, lenAttr)}${at("rotate", 0.2, () => pick(["0", "30", "x"]))}${at("fill", 0.3, () => pick(PAINTS))}${at("opacity", 0.2, () => pick(["0.5", "2"]))}>${pick(["t1", " spaced  out ", "", "2", "x&amp;y"])}</tspan>`).join("")
      : tag === "g" ? `<rect${at("width", 1, lenAttr)}${at("height", 1, lenAttr)}${at("fill", 0.5, () => pick(PAINTS))}/>` : "";
    return `<${tag}${attrs}>${body}${inner}</${tag}>`;
  });
  return `<svg xmlns='http://www.w3.org/2000/svg' width='100' height='50' viewBox='0 0 100 50'>${kids.join("")}</svg>`;
}

for (let k = 0; k < 400 * ROUNDS; k++) {
  const doc = shapeDoc();
  compare(`shapes ${show(doc.slice(0, 200))}`, () => shapesTable(doc), 21, doc);
}
check(!firstDiff, `the shapes of made-up documents read the same (${400 * ROUNDS} documents)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// the cases the random documents rarely make: self-crossing even-odd fills, paint-order, rounded rects, dashes, arcs, text
const FIXED_SHAPES = [
  "<svg><path d='M0 0 L10 10 L0 10 L10 0 Z' fill-rule='evenodd' fill='red'/></svg>",
  "<svg><polygon points='0,0 10,0 0,10 10,10 10,0 0,10' fill-rule='evenodd' fill='red'/></svg>",
  "<svg><polygon points='50,0 61,35 98,35 68,57 79,91 50,70 21,91 32,57 2,35 39,35' fill-rule='evenodd' fill='blue' stroke='green' paint-order='stroke fill'/></svg>",
  "<svg><polygon points='50,0 61,35 98,35 68,57 79,91 50,70 21,91 32,57 2,35 39,35' fill='blue' stroke='green' paint-order='stroke'/></svg>",
  "<svg><path d='M0 0 L10 10 L0 10 L10 0 Z M20 0 L30 0 L30 10 L20 10 Z' fill-rule='evenodd' fill='red' stroke='black'/></svg>",
  "<svg><rect x='0' y='0' width='10' height='10' rx='20' fill='red' stroke='blue' stroke-dasharray='2 1'/></svg>",
  "<svg><circle cx='5' cy='5' r='5' stroke='red' stroke-width='2' transform='scale(2 1)'/></svg>",
  "<svg><ellipse rx='4' ry='2' fill='red' fill-opacity='0.5' transform='rotate(30)'/></svg>",
  "<svg><line x1='0' y1='0' x2='9' y2='9' stroke='red' stroke-dasharray='5 3 1'/></svg>",
  "<svg><text x='5' y='5' font-size='12px' text-anchor='middle' rotate='30'>a<tspan x='1' dy='2'>b</tspan></text></svg>",
  "<svg><g fill='red' opacity='0.5'><rect width='4' height='4'/></g><text fill='blue' transform='rotate(90)'> x </text></svg>",
];
for (const doc of FIXED_SHAPES) compare(`fixed shapes ${show(doc.slice(0, 120))}`, () => shapesTable(doc), 21, doc);
check(!firstDiff, `the fixed shape cases read the same (${FIXED_SHAPES.length} documents)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

let shapeSamples = 0;
for (const f of files) {
  const text = readFileSync(f, "utf8");
  compare(`sample shapes ${f}`, () => shapesTable(text), 21, text);
  shapeSamples++;
}
check(!firstDiff, `the shapes of the public samples read the same (${shapeSamples} files)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- whole files: parseSvgReport and parseSvg, the samples with the pictures beside them, and made-up documents -------

/** The drawing as the module gives it: the TypeScript's hidden-layer Set as an array (the module leaves that to index.ts). */
function plainReport(r: SvgReport): unknown {
  return { ...r, drawing: { ...r.drawing, hiddenLayers: [...(r.drawing.hiddenLayers as Set<string>)] } };
}
/** The [name, bytes] pairs of a Map of pictures, for the module. */
const pairsOf = (m: ReadonlyMap<string, Uint8Array>): [string, Uint8Array][] => [...m.entries()];

const TINY_PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
const pictureMap = new Map<string, Uint8Array>([["PIC.PNG", TINY_PNG], ["SUB.PNG", TINY_PNG.slice(0, 20)]]);

const imageCache = new Map<string, Map<string, Uint8Array>>();
function picturesBeside(f: string): Map<string, Uint8Array> {
  const dir = dirname(f);
  let m = imageCache.get(dir);
  if (!m) {
    m = new Map();
    for (const n of readdirSync(dir)) {
      if (/\.(png|jpe?g|gif|webp)$/i.test(n)) m.set(n.toUpperCase(), new Uint8Array(readFileSync(join(dir, n))));
    }
    imageCache.set(dir, m);
  }
  return m;
}

for (const f of files) {
  if (f.endsWith(".svgz")) continue;
  const text = readFileSync(f, "utf8");
  const pics = picturesBeside(f);
  compare(`sample report ${f}`, () => plainReport(parseSvgReport(text, pics)), 1, [text, pairsOf(pics)]);
  compare(`sample drawing ${f}`, () => ({ ...parseSvg(text, pics), hiddenLayers: [] }), 0, [text, pairsOf(pics)]);
}
check(!firstDiff, `the public samples read the same, whole files (${files.length} files, drawings and reports)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

const DATA_PNG = `data:image/png;base64,${Buffer.from(TINY_PNG).toString("base64")}`;
const HREFS = ["pic.png", "../d/pic.png", "PIC.PNG", "sub.png", "missing.png", "a%20b.png", DATA_PNG, "data:image/svg+xml;utf8,<svg/>", "data:;base64,@@@", "data:image/jpeg,abc", "http://x/y.png", "", "#a"];
const CLIP_DEFS = [
  "<clipPath id='cp1'><rect x='0' y='0' width='30' height='40'/></clipPath>",
  "<clipPath id='cp1' clipPathUnits='objectBoundingBox'><path d='M0 0 L1 0 L1 1 Z'/></clipPath>",
  "<clipPath id='cp2'><circle cx='20' cy='20' r='10'/><rect x='0' y='0' width='10' height='10'/></clipPath>",
  "<clipPath id='cp2' clip-path='url(#cp1)'><rect width='50' height='50'/></clipPath>",
  "<clipPath id='cp1'><text x='1' y='2'>x</text></clipPath>",
  "<clipPath id='cp2' transform='rotate(10)'><rect width='9' height='9'/></clipPath>",
  "<clipPath id='cp1' clip-rule='evenodd'><path d='M0 0 L10 10 L0 10 L10 0 Z'/></clipPath>",
  "<clipPath id='cp2' clip-path='url(#cp2)'><rect width='40' height='40' rx='3'/></clipPath>",
];
function renderDoc(): string {
  const el = (depth: number): string => {
    const tag = pick(["g", "g", "a", "svg", "switch", "use", "use", "image", "image", "rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "text", "defs", "symbol", "foreignObject", "animate", "mask", "unknown"]);
    const at = (name: string, p: number, gen: () => string): string => (rand() < p ? ` ${name}=${q(gen())}` : "");
    const attrs = [
      at("transform", 0.3, transformText), at("transform-origin", 0.1, () => pick(["center", "10 5", "left top", "x y"])),
      at("clip-path", 0.3, () => pick(["url(#cp1)", "url(#cp2)", "url('#cp1')", "none", "url(#missing)", "url(#a)"])),
      at("id", 0.3, () => pick(["a", "b", "c", "cp1", "sym", "t"])), at("inkscape:groupmode", 0.1, () => "layer"),
      at("inkscape:label", 0.1, () => pick(["L1", "", "x"])), at("clip", 0.05, () => pick(["auto", "rect(1,2,3,4)"])),
      at("x", 0.4, lenAttr), at("y", 0.4, lenAttr), at("width", 0.4, lenAttr), at("height", 0.4, lenAttr),
      at("r", 0.3, lenAttr), at("rx", 0.2, lenAttr), at("ry", 0.2, lenAttr), at("cx", 0.2, lenAttr), at("cy", 0.2, lenAttr),
      at("x1", 0.2, lenAttr), at("y1", 0.2, lenAttr), at("x2", 0.2, lenAttr), at("y2", 0.2, lenAttr),
      at("points", 0.3, pointsText), at("d", 0.4, pathText), at("dx", 0.1, lenAttr), at("dy", 0.1, lenAttr),
      at("href", 0.5, () => pick(HREFS)), at("xlink:href", 0.2, () => pick(["#a", "#sym", "#cp1", "pic.png", "#missing"])),
      at("preserveAspectRatio", 0.3, () => pick(["xMidYMid slice", "none", "xMinYMax meet", "slice", "xMid slice", "bogus"])),
      at("viewBox", 0.3, () => pick(["0 0 10 10", "0 0 0 5", "1,2,30,20", "bogus", "0 0 10 10 10"])),
      at("overflow", 0.3, () => pick(["visible", "hidden", "auto", "scroll"])),
      at("display", 0.1, () => pick(["none", "inline"])), at("visibility", 0.1, () => pick(["hidden", "visible"])),
      at("fill", 0.4, () => pick(PAINTS)), at("stroke", 0.4, () => pick(PAINTS)), at("stroke-width", 0.2, () => pick(["2", "1mm"])),
      at("requiredExtensions", 0.03, () => "x"), at("systemLanguage", 0.05, () => pick(["en", "fr", "en-GB", "de,en"])),
      at("opacity", 0.2, () => pick(["0.5", "2"])), at("font-size", 0.2, () => pick(["12", "2em", "3mm"])),
      at("mask", 0.05, () => "url(#a)"), at("marker-end", 0.05, () => "url(#a)"), at("filter", 0.05, () => "blur(2)"),
      at("style", 0.1, () => `clip-path: url(#cp2); fill: ${pick(PAINTS)}`),
    ].join("");
    const body = tag === "text" ? pick(["hello", " a  b ", "", "x&amp;y"]) : "";
    const inner = tag === "text" ? Array.from({ length: int(3) }, () => `<tspan${at("x", 0.5, lenAttr)}${at("y", 0.5, lenAttr)}${at("dx", 0.3, lenAttr)}${at("rotate", 0.2, () => pick(["0", "30", "x"]))}>${pick(["t1", " s  p ", "2"])}</tspan>`).join("") : "";
    const kids = tag !== "text" && depth < 3 ? Array.from({ length: int(4) }, () => el(depth + 1)).join("") : "";
    return `<${tag}${attrs}>${body}${inner}${kids}</${tag}>`;
  };
  const defs = Array.from({ length: int(4) }, () => pick(CLIP_DEFS)).join("");
  const body = Array.from({ length: 1 + int(5) }, () => el(0)).join("");
  const sym = rand() < 0.6 ? `<symbol id='sym' viewBox='0 0 ${pick(["10 10", "20 5", "0 0 10 10"])}'>${el(2)}</symbol>` : "";
  const root = `<svg xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' xmlns:inkscape='http://x' width='${pick(["100", "50%", "200mm", "bogus"])}' height='${pick(["50", "30", "10em"])}' viewBox='${pick(["0 0 100 50", "0 0 10 40", "5 5 90 40", ""])}'`;
  const par = rand() < 0.3 ? ` preserveAspectRatio='${pick(["none", "xMinYMin slice", "xMaxYMax meet"])}'` : "";
  return `${root}${par}><defs>${defs}${sym}</defs>${body}</svg>`;
}
let renderCount = 0;
let renderDrawn = 0;
for (let k = 0; k < 300 * ROUNDS; k++) {
  const doc = renderDoc();
  const pics = rand() < 0.5 ? pictureMap : new Map<string, Uint8Array>();
  compare(`report ${show(doc.slice(0, 200))}`, () => plainReport(parseSvgReport(doc, pics)), 1, [doc, pairsOf(pics)]);
  renderCount++;
  if (parseSvgReport(doc, pics).drawing.entities.length > 0) renderDrawn++;
}
check(!firstDiff, `the made-up documents read the same, whole (${renderCount} documents, ${renderDrawn} with entities)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- one big path, timed, each alone -------------------------------------------------------------------------------

const big: string[] = [];
for (let i = 0; i < 300000; i++) {
  const c = i % 4;
  big.push(c === 0 ? `L${(i * 0.37) % 999} ${(i * 0.11) % 777} ` : c === 1 ? `c1.5,2 3 4-5 6 ` : c === 2 ? `a10 5 30 0 1 ${i % 50} 7 ` : `h-3.25v1.5 `);
}
const bigD = `M0 0 ${big.join("")}`;
let t0 = performance.now();
const tsSubs = parsePath(bigD);
const tsParseMs = performance.now() - t0;
console.log(`     parsePath, typescript: ${(bigD.length / 1e6).toFixed(1)} MB in ${tsParseMs.toFixed(0)} ms`);
t0 = performance.now();
const rustSubs = wasm.strict(6, bigD) as unknown[];
const rustParseMs = performance.now() - t0;
console.log(`     parsePath, svg.wasm:   ${(bigD.length / 1e6).toFixed(1)} MB in ${rustParseMs.toFixed(0)} ms`);
check(differ(rustSubs, tsSubs) === "", `the big path parses the same (${tsSubs.length} subpaths)`);
t0 = performance.now();
const flatNums = wasm.strict(9, bigD) as number[];
console.log(`     the compute alone (parse, end points as numbers), svg.wasm: ${(performance.now() - t0).toFixed(0)} ms for ${flatNums.length} numbers`);
t0 = performance.now();
const tsFlat = tsSubs.map(flatten);
const tsFlatMs = performance.now() - t0;
console.log(`     flatten, typescript: ${tsFlatMs.toFixed(0)} ms`);
t0 = performance.now();
const rustFlat = wasm.strict(7, bigD);
const rustFlatMs = performance.now() - t0;
console.log(`     parse and flatten, svg.wasm: ${rustFlatMs.toFixed(0)} ms (typescript parse and flatten: ${(tsParseMs + tsFlatMs).toFixed(0)} ms)`);
check(differ(rustFlat, tsFlat) === "", `the big path flattens the same (${tsFlat.length} subpaths)`);

const plainDrawing = (d: { readonly hiddenLayers: ReadonlySet<string> }): unknown => ({ ...d, hiddenLayers: [...d.hiddenLayers] });

// ---- the whole file, timed both ways: the largest public sample, read by read.ts and by svg.wasm --------------------------

{
  let big = "";
  let bigSize = -1;
  for (const f of files) {
    if (f.endsWith(".svgz")) continue;
    const size = statSync(f).size;
    if (size > bigSize) {
      big = f;
      bigSize = size;
    }
  }
  if (big) {
    const text = readFileSync(big, "utf8");
    const pics = picturesBeside(big);
    const pairs = pairsOf(pics);
    let t0 = performance.now();
    const tsReport = parseSvgReport(text, pics);
    const tsMs = performance.now() - t0;
    t0 = performance.now();
    const rustReport = wasm.strict(1, [text, pairs]);
    const rustMs = performance.now() - t0;
    t0 = performance.now();
    const rustDrawing = wasm.strict(0, [text, pairs]);
    const rustDrawingMs = performance.now() - t0;
    console.log(`     the largest sample (${(bigSize / 1024).toFixed(0)} KB, ${tsReport.drawing.entities.length} entities): typescript ${tsMs.toFixed(0)} ms, svg.wasm ${rustMs.toFixed(0)} ms (drawing alone ${rustDrawingMs.toFixed(0)} ms)`);
    check(differ(rustReport, plainReport(tsReport)) === "", `the largest sample reads the same, whole (${big})`);
    check(differ(rustDrawing, { ...tsReport.drawing, hiddenLayers: [] }) === "", "parseSvg as the module gives it reads the same as parseSvgReport's drawing");
  }
}

// ---- a big generated file (about 2 MB: groups, transforms, rects, even-odd paths, text), timed both ways -----------------

{
  const parts: string[] = [];
  for (let k = 0; k < 16000; k++) {
    const hex = ((k * 4099) & 0xffffff).toString(16).padStart(6, "0");
    if (k % 3 === 0) parts.push(`<g transform='translate(${k % 90} ${k % 40}) rotate(${k % 360})'><rect x='${k % 100}' y='${k % 50}' width='5' height='4' fill='#${hex}' stroke='black' stroke-width='0.5'/></g>`);
    else if (k % 3 === 1) parts.push(`<path d='M${k % 80} ${k % 30} C 10 20 30 40 ${k % 70} 5 L 2 ${k % 9} Z' fill='red' fill-rule='evenodd' stroke-dasharray='2 1'/>`);
    else parts.push(`<text x='${k % 90}' y='${k % 40}' font-size='6' fill='blue'>label ${k}</text>`);
  }
  const bigText = `<svg xmlns='http://www.w3.org/2000/svg' width='100' height='50' viewBox='0 0 100 50'>${parts.join("")}</svg>`;
  let t0 = performance.now();
  const tsBig = parseSvgReport(bigText);
  const tsBigMs = performance.now() - t0;
  t0 = performance.now();
  const rustBig = wasm.strict(1, [bigText, []]);
  const rustBigMs = performance.now() - t0;
  console.log(`     the generated file (${(bigText.length / 1048576).toFixed(1)} MB, ${tsBig.drawing.entities.length} entities): typescript ${tsBigMs.toFixed(0)} ms, svg.wasm ${rustBigMs.toFixed(0)} ms`);
  check(differ(rustBig, plainReport(tsBig)) === "", "the generated big file reads the same, whole");
}

// ---- the routing in index.ts: parseSvg, parseSvgReport and parseSvgFile (svgz through the module's gzip) -------------------

{
  const sample = files.find((f) => !f.endsWith(".svgz") && statSync(f).size < 200_000);
  if (sample) {
    const text = readFileSync(sample, "utf8");
    const pics = picturesBeside(sample);
    const tsDrawing = parseSvg(text, pics);
    const tsReport = parseSvgReport(text, pics);
    const routedDrawing = routedParse(text, pics);
    const routedReport2 = routedReport(text, pics);
    check(differ(plainDrawing(routedDrawing), plainDrawing(tsDrawing)) === "" && differ(plainDrawing(routedReport2.drawing), plainDrawing(tsReport.drawing)) === "", "index.ts's parseSvg and parseSvgReport read a sample the same, with svg.wasm loaded");
    const gz = gzipSync(Buffer.from(text, "utf8"));
    const fromGz = parseSvgFile(new Uint8Array(gz), pics);
    check(differ(plainDrawing(fromGz), plainDrawing(tsDrawing)) === "", "a gzipped (.svgz) file reads the same as its text, unpacked by the module");
  }
}

// ---- the bytes a file gives: decoded as TextDecoder decodes them, and what the module hands to the TypeScript --------------

{
  const enc = (t: string): number[] => [...new TextEncoder().encode(t)];
  const head = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="2" height="3"/><text x="1" y="5">';
  const tail = "</text></svg>";
  /** The TypeScript's reading of a file's bytes (index.ts before the module), or the message it throws. */
  const tsFile = (b: Uint8Array): unknown => {
    try {
      return plainDrawing(parseSvg(new TextDecoder().decode(b[0] === 0x1f && b[1] === 0x8b ? gunzip(b) : b), new Map()));
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  const routedFile = (b: Uint8Array): unknown => {
    try {
      return plainDrawing(parseSvgFile(b, new Map()));
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  const cases: [string, number[]][] = [
    ["a byte-order mark before the text", [0xef, 0xbb, 0xbf, ...enc(head + "ab" + tail)]],
    ["a byte-order mark in the text", enc(head + "a\ufeffb" + tail)],
    ["bytes that are not UTF-8 in a text", [...enc(head + "a"), 0xff, 0xc3, 0x62, 0xe2, 0x82, 0xf0, 0x9f, 0x98, 0x41, 0xed, 0xa0, 0x80, 0xc0, 0xaf, ...enc(tail)]],
    ["a sequence cut at the end of the file", [...enc(head + "a" + tail), 0xe2, 0x82]],
    ["a gzip stream that is cut", [...gzipSync(Buffer.from(head + "ab" + tail)).subarray(0, 20)]],
    ["gzip's magic and nothing else", [0x1f, 0x8b]],
  ];
  for (const [what, b] of cases) {
    const u = new Uint8Array(b);
    const d = differ(routedFile(u), tsFile(u));
    check(d === "", `parseSvgFile reads ${what} as the TypeScript does${d ? `: ${d}` : ""}`);
  }
  const lone = head + "a\ud800b" + tail;
  check(wasm.call(0, [lone, []]) === NO_WASM, "a text with a lone surrogate is handed to read.ts");
  check(differ(plainDrawing(routedParse(lone)), plainDrawing(parseSvg(lone))) === "" && wasm.inUse(), "and read there, the module still in use");
}

// ---- routing: index.ts's functions read as the TypeScript does without the module ----------------------------------------

await wasm.use(null);
check(!wasm.inUse(), "wasm.use(null) puts the TypeScript back");
const noWasm = wasm.call(6, "M0 0 L1 1");
check(noWasm === NO_WASM, "with no module, the call gives NO_WASM and read.ts reads the path");

console.log(failures ? `${failures} FAILED` : "all checks passed");
process.exit(failures ? 1 : 0);
