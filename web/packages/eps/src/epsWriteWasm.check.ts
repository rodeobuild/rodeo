// Checks eps.wasm's writer (pageEps, operation 4 in ../rust/src/write.rs) against the TypeScript (pageEpsTs in write.ts): the same
// pieces, the same counts, to the bit, on made-up pages (seeded content covering every operator the writer reads, fonts of every
// kind, pictures PNG and JPEG, the same cut short and with operands changed), on pages drawn from real Vectorworks samples
// (layersPage, every fifth .vwx under ~/Desktop/openvwx-scratch/version-samples/vwx), and on drawings made with the vwx API
// (blankDrawing with objects of several kinds). The EPS file that comes back is read by readEps, too. The exported pageEps is
// checked with the module and without it. Run from web/:
//   npx tsx packages/eps/src/epsWriteWasm.check.ts </dev/null
// EPS_WRITE_ROUNDS sets how many seeded pages to make (default 400); EPS_WRITE_SAMPLES points at another samples folder.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { layersPage, type DrawnPage } from "@rodeo.build/pdf/write";
import { pageEps, pageEpsTs } from "./write.ts";
import { readEps as readEpsTs } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../eps.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `eps.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const DATE = "2026-12-09";
// the same 2 by 2 PNG and 16 by 8 JPEG the EMF writer's check draws: their base64 is read from that file, as it is there
const EMF_CHECK = readFileSync(new URL("../../emf/src/emfWrite.check.ts", import.meta.url), "utf8");
const PNG = Uint8Array.from(Buffer.from(/"(iVBORw0KGgo[A-Za-z0-9+/=]+)"/.exec(EMF_CHECK)?.[1] ?? "", "base64"));
const JPEG = Uint8Array.from(Buffer.from(/"(\/9j\/[A-Za-z0-9+/=]+)"/.exec(EMF_CHECK)?.[1] ?? "", "base64"));

/** mulberry32: a seeded generator in [0, 1) */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NUMBERS = ["0", "-0", "1", "-1", "0.5", "12.3456789", "-0.00000004", "0.0000005", "1e+21", "123456789.5", "-7.25", "2.5e-7", "100", "33.33333"];

/** A made-up page: the content operators the writer reads, mixed as a drawing would be, with the fonts and pictures named. */
function madePage(r: () => number): DrawnPage {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const num = (): string => (r() < 0.7 ? (Math.round(r() * 2000) / 10 - 100).toString() : pick(NUMBERS));
  const nums = (n: number): string => Array.from({ length: n }, num).join(" ");
  const str = (): string => pick(["(Hello)", "(a \\(b\\) \\\\ c)", "(\\101\\102\\303 \\n x)", "(\\r\\t\\b\\f)", "(\\377\\200\\237)", "(Mixed \\226 dash)", "()", "(x\\)"]);
  const lines: string[] = [];
  const n = 5 + Math.floor(r() * 60);
  for (let i = 0; i < n; i++) {
    const k = r();
    if (k < 0.1) lines.push(`${nums(2)} m ${nums(2)} l ${nums(2)} ${nums(2)} ${nums(2)} c h`);
    else if (k < 0.16) lines.push(`${nums(4)} re`);
    else if (k < 0.2) lines.push(pick(["f", "F", "f*", "S", "B", "B*", "n"]));
    else if (k < 0.23) lines.push(`${nums(3)} ${pick(["rg", "RG"])}`);
    else if (k < 0.25) lines.push(`${pick(["W", "W*"])}`);
    else if (k < 0.27) lines.push(`${num()} w`);
    else if (k < 0.28) lines.push(`${pick(["0", "1", "2", "0.5"])} J ${pick(["0", "1", "2"])} j ${num()} M`);
    else if (k < 0.29) lines.push(pick(["[3 2] 0 d", "[] 0 d", "[0 0] 1 d", "[2 1 4] 0.5 d", "[1 2] d"]));
    else if (k < 0.3) lines.push(`${nums(6)} cm`);
    else if (k < 0.31) lines.push("q");
    else if (k < 0.32) lines.push("Q");
    else if (k < 0.33) lines.push(`/${pick(["GS1", "GS2", "GS3", "Gone"])} gs`);
    else if (k < 0.34) lines.push(`${pick(["/F1", "/F2", "/F3", "/F4", "/X1", "/X2", "/X3", "/Zed", "/constructor"])} ${num()} Tf`);
    else if (k < 0.35) lines.push(`${pick(["90", "100", "50", "150"])} Tz ${pick(["0", "1", "2", "3"])} Tr`);
    else if (k < 0.37) lines.push("BT");
    else if (k < 0.39) lines.push(`${nums(6)} Tm`);
    else if (k < 0.45) lines.push(`${str()} Tj`);
    else if (k < 0.46) lines.push("ET");
    else if (k < 0.48) lines.push(`/${pick(["Im1", "Im2", "Im9"])} Do`);
    else if (k < 0.49) lines.push(`% a comment ${i}`);
    else if (k < 0.5) lines.push(`${nums(3)} ${pick(["sc", "x", "0.5 0.5"])}`);
    else lines.push(`${nums(2)} ${pick(["l", "m"])}`);
  }
  const states = new Map([
    ["GS1", "<< /Type /ExtGState /ca 0.5 /CA 0.25 >>"],
    ["GS2", "<< /ca 1 >>"],
    ["GS3", "<< /CA 0.0 /ca 1.7 >>"],
  ]);
  const fonts = new Map<string, { kind: "simple"; face: "F1" | "F2" | "F3" | "F4"; names: (string | null)[] } | { kind: "cid"; collection: "Adobe-Japan1" } | { kind: "symbol" }>();
  fonts.set("X1", { kind: "simple", face: "F2", names: Array.from({ length: 256 }, (_, c) => (c % 5 === 0 ? null : c % 3 === 0 ? "" : `g${c}`)) });
  fonts.set("X2", { kind: "symbol" });
  fonts.set("X3", { kind: "cid", collection: "Adobe-Japan1" });
  return {
    width: 1 + Math.floor(r() * 600),
    height: 1 + Math.floor(r() * 400),
    content: lines.join("\n"),
    states,
    images: 0,
    fonts: fonts as NonNullable<DrawnPage["fonts"]>,
    unwritten: Math.floor(r() * 3),
    pictures: new Map([
      ["Im1", PNG],
      ["Im2", JPEG],
    ]),
  };
}

/** The page's Do count, as a writer's caller counts its images. */
function withImages(p: DrawnPage): DrawnPage {
  const n = (p.content.match(/\/Im\d+ Do/g) ?? []).length;
  return { ...p, images: n };
}

const TITLES = ["drawing", "Plan (A) \\ 2", "Ünïcode ✓ 图", "", "x".repeat(300), "a\nb\rc", "tab\there"];

/** Compares the module with the TypeScript on one page; counts the pages the TypeScript keeps (the module hands them over). */
let handedCount = 0;
let handedWithFile = 0;
let handedExample = "";
let pagesChecked = 0;
let failedFirst = "";
function compareOne(page: DrawnPage, title: string, label: string): void {
  let want: ReturnType<typeof pageEpsTs> | null = null;
  let wantError = "";
  try {
    want = pageEpsTs(page, title, DATE);
  } catch (e) {
    wantError = (e as Error).message;
  }
  let got: unknown;
  try {
    got = wasm.strict(4, [page, title, DATE]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedCount++;
      // a page the TypeScript reads without error but the module hands over is a gap in the port, counted apart
      if (wantError === "") {
        handedWithFile++;
        if (!handedExample) handedExample = label;
      }
      return;
    }
    if (wantError !== "") return;
    if (!failedFirst) failedFirst = `${label}: module threw ${(e as Error).message}`;
    failures++;
    return;
  }
  pagesChecked++;
  if (wantError !== "" || want === null) {
    if (!failedFirst) failedFirst = `${label}: the TypeScript throws ${wantError} and the module gave a file`;
    failures++;
    return;
  }
  const g = got as { parts: string[]; imagesLeftOut: number; charactersLeftOut: number };
  // the file's text, then the counts: the first character that differs, with what is around it
  const wantText = want.parts.join("");
  const gotText = g.parts.join("");
  let d = "";
  if (wantText !== gotText) {
    let i = 0;
    while (i < wantText.length && wantText[i] === gotText[i]) i++;
    d = `text differs at ${i} of ${wantText.length}: ${JSON.stringify(wantText.slice(Math.max(0, i - 60), i + 40))} is not ${JSON.stringify(gotText.slice(Math.max(0, i - 60), i + 40))}`;
  } else if (want.imagesLeftOut !== g.imagesLeftOut || want.charactersLeftOut !== g.charactersLeftOut) {
    d = `counts ${want.imagesLeftOut} ${want.charactersLeftOut} are not ${g.imagesLeftOut} ${g.charactersLeftOut}`;
  }
  if (d !== "") {
    if (!failedFirst) failedFirst = `${label}: ${d.slice(0, 300)}`;
    failures++;
  }
}

// ---- made-up pages, and the same cut short and changed --------------------------------------------------------------
const ROUNDS = Number(process.env.EPS_WRITE_ROUNDS ?? 400);
let madeBytes = 0;
for (let s = 1; s <= ROUNDS; s++) {
  const r = rng(s * 7919);
  const page = withImages(madePage(r));
  madeBytes += page.content.length;
  compareOne(page, TITLES[s % TITLES.length], `made-up page ${s}`);
  // the same page cut short, and with a value changed
  const cut = page.content.slice(0, Math.floor(page.content.length * r()));
  compareOne({ ...page, content: cut }, TITLES[(s + 1) % TITLES.length], `made-up page ${s} cut short`);
  const at = Math.floor(r() * page.content.length);
  compareOne({ ...page, content: page.content.slice(0, at) + pickChange(r) + page.content.slice(at + 1) }, "changed", `made-up page ${s} changed`);
}
function pickChange(r: () => number): string {
  return ["9", "-", "(", "[", "/", "%", " 1e21 ", "Q", "0.5 "][Math.floor(r() * 9)];
}
check(failedFirst === "" && failures === 0, `made-up pages agree with the TypeScript (${ROUNDS} seeded pages, ${(madeBytes / 1024).toFixed(0)} KB of content, ${pagesChecked} pages compared, ${handedCount} handed to the TypeScript, ${handedWithFile} of them read by the TypeScript without error${handedExample ? `, e.g. ${handedExample}` : ""})`);
if (failedFirst) console.log(`  first difference: ${failedFirst}`);

// ---- empty and degenerate pages ------------------------------------------------------------------------------------
const empty: DrawnPage = { width: 0, height: 0, content: "", states: new Map(), images: 0 };
compareOne(empty, "", "empty page");
compareOne({ ...empty, width: NaN }, "nan", "NaN page (the module hands it over)");
compareOne({ ...empty, content: "m l re c", width: 5, height: 5 }, "short operands", "operands missing");
compareOne({ ...empty, content: "1 2 3 4 5 6 cm 1 0 0 1 0 0 cm q Q Q n S f", width: 9, height: 9 }, "stack", "unbalanced q");
compareOne({ ...empty, content: "(\\300)Tj /F1 12 Tf (x)Tj", width: 9, height: 9 }, "text", "text with no BT");
compareOne({ ...empty, content: "BT /Zz 9 Tf (a)Tj ET /constructor 9 Tf (b)Tj", width: 9, height: 9 }, "fonts", "font names no font has");

// ---- drawings from real samples ---------------------------------------------------------------------------------------
const SAMPLES = process.env.EPS_WRITE_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/vwx");
function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.vwx$/i.test(name)) out.push(p);
  }
  return out;
}
let sampleCount = 0;
let biggest: DrawnPage | null = null;
const vwxFiles = files(SAMPLES).filter((_, i) => i % 5 === 0);
for (const path of vwxFiles) {
  let page: DrawnPage | null = null;
  try {
    const doc = openVwx(readFileSync(path), path.split("/").pop() ?? "sample.vwx").doc;
    page = layersPage(doc, doc.layers().map((l) => l.id), 1);
  } catch {
    page = null;
  }
  if (!page) continue;
  sampleCount++;
  if (!biggest || page.content.length > biggest.content.length) biggest = page;
  compareOne(page, "sample", `sample ${path}`);
}
check(sampleCount > 0 || !existsSync(SAMPLES), `drawings from ${sampleCount} real samples (every fifth .vwx under ${SAMPLES})`);

// ---- drawings made with the vwx API ------------------------------------------------------------------------------------
{
  const flat = { fillPattern: 1, fillFore: 257, fillBack: 256, fillOpacity: 100, penFore: 257, lineStyle: 0, lineWeight: 1 };
  const dashed = { ...flat, lineStyle: 3, lineWeight: 4, fillOpacity: 40 };
  const s = openVwx(blankDrawing("mm"), "eps-writer.vwx");
  const layer = s.doc.layers()[0].id;
  s.addObjects(
    layer,
    [
      { kind: "rect", x0: 0, y0: 0, x1: 100, y1: 50 },
      { kind: "text", at: { x: 5, y: 80 }, text: "Hello (World) \\ éü", height: 10 },
      { kind: "image", x0: 0, y0: 100, x1: 40, y1: 120, bytes: PNG, mime: "image/png", width: 2, height: 2 },
      { kind: "image", x0: 50, y0: 100, x1: 90, y1: 130, bytes: JPEG, mime: "image/jpeg", width: 16, height: 8 },
    ],
    undefined,
    [flat, dashed, undefined, flat, dashed],
  );
  const drawn = layersPage(s.doc, [layer], 1);
  if (drawn) {
    compareOne(drawn, "vwx drawing", "vwx drawing");
    compareOne({ ...drawn, width: drawn.width / 2 }, "changed", "vwx drawing, changed");
    check(true, `a drawing made with the vwx API is written the same (${drawn.content.length} bytes of content)`);
  } else {
    check(false, "a drawing made with the vwx API gives a page");
  }
}

// ---- the file reads back the same -------------------------------------------------------------------------------------
{
  const page = withImages(madePage(rng(31)));
  const want = pageEpsTs(page, "readback", DATE);
  const got = wasm.strict(4, [page, "readback", DATE]) as { parts: string[] };
  const text = got.parts.join("");
  check(text === want.text, `the module's file joins to the TypeScript's text (${text.length} characters)`);
  const d = differ(readEpsTs(new TextEncoder().encode(text)), readEpsTs(new TextEncoder().encode(want.text)), "readEps");
  check(d === "", `readEps reads both files the same ${d ? d.slice(0, 200) : ""}`);
}

// ---- the exported pageEps, with the module and without it ----------------------------------------------------------------
{
  const page = withImages(madePage(rng(77)));
  const withModule = pageEps(page, "exported");
  await wasm.use(null);
  const withoutModule = pageEps(page, "exported");
  await wasm.use(bytes);
  check(withModule.text === withoutModule.text && withModule.imagesLeftOut === withoutModule.imagesLeftOut && withModule.charactersLeftOut === withoutModule.charactersLeftOut, "pageEps gives the same file with the module and without it");
  check(wasm.call(4, [page, "exported", DATE]) !== NO_WASM, "the module answers pageEps's call");
}

// ---- time the writer on the biggest real page and a big made-up one -----------------------------------------------------
function big(): DrawnPage {
  const r = rng(5);
  const parts: string[] = [];
  for (let i = 0; i < 60000; i++) parts.push(`${(r() * 500).toFixed(3)} ${(r() * 400).toFixed(3)} ${(r() * 90).toFixed(3)} ${(r() * 90).toFixed(3)} re ${(r() * 500).toFixed(2)} ${(r() * 300).toFixed(2)} l f`);
  return { width: 600, height: 500, content: parts.join("\n"), states: new Map(), images: 0 };
}
function time(label: string, page: DrawnPage): void {
  const reps = 3;
  pageEpsTs(page, "warm", DATE);
  wasm.strict(4, [page, "warm", DATE]);
  let ts = Infinity;
  let mod = Infinity;
  for (let i = 0; i < reps; i++) {
    let t0 = performance.now();
    pageEpsTs(page, "time", DATE);
    ts = Math.min(ts, performance.now() - t0);
    t0 = performance.now();
    wasm.strict(4, [page, "time", DATE]);
    mod = Math.min(mod, performance.now() - t0);
  }
  console.log(`time ${label} (${(page.content.length / 1024).toFixed(0)} KB of content): module ${mod.toFixed(1)} ms, TypeScript ${ts.toFixed(1)} ms`);
}
if (biggest) time("biggest real sample page", biggest);
time("big made-up page", big());

if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all eps writer checks passed");
