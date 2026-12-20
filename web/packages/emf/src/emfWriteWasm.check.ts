// Checks emf.wasm's writer (pageEmf, operation 3 in ../rust/src/write.rs) against the TypeScript (pageEmfTs in write.ts): the same
// bytes and the same count of images left out, to the bit, on made-up pages (seeded content covering every operator the writer
// reads, pictures PNG and JPEG, the same cut short and with operands changed), on pages drawn from real Vectorworks samples
// (layersPage, every fifth .vwx under ~/Desktop/openvwx-scratch/version-samples/vwx), and on drawings made with the vwx API. The
// file is read back with readEmf and the module's read equals the TypeScript's read. The exported pageEmf is checked with the
// module and without it. Run from web/:
//   npx tsx packages/emf/src/emfWriteWasm.check.ts </dev/null
// EMF_WRITE_ROUNDS sets how many seeded pages to make (default 400); EMF_WRITE_SAMPLES points at another samples folder.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { layersPage, type DrawnPage } from "@rodeo.build/pdf/write";
import { pageEmf, pageEmfTs } from "./write.ts";
import { readEmf } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../emf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `emf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// the same 2 by 2 PNG and 16 by 8 JPEG the writer's own check draws, read from that file as it is there
const OWN_CHECK = readFileSync(new URL("./emfWrite.check.ts", import.meta.url), "utf8");
const PNG = Uint8Array.from(Buffer.from(/"(iVBORw0KGgo[A-Za-z0-9+/=]+)"/.exec(OWN_CHECK)?.[1] ?? "", "base64"));
const JPEG = Uint8Array.from(Buffer.from(/"(\/9j\/[A-Za-z0-9+/=]+)"/.exec(OWN_CHECK)?.[1] ?? "", "base64"));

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

const NUMBERS = ["0", "-0", "1", "-1", "0.5", "12.3456789", "-0.00000004", "0.0000005", "1e+21", "123456789.5", "-7.25", "2.5e-7", "100", "33.33333", "3.14159265"];

/** A made-up page: the content operators the writer reads, mixed as a drawing would be, with the pictures named. */
function madePage(r: () => number): DrawnPage {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const num = (): string => (r() < 0.7 ? (Math.round(r() * 2000) / 10 - 100).toString() : pick(NUMBERS));
  const nums = (n: number): string => Array.from({ length: n }, num).join(" ");
  const str = (): string => pick(["(Hello)", "(a \\(b\\) \\\\ c)", "(\\101\\102\\303 \\n x)", "(\\r\\t\\b\\f)", "(\\377\\200\\237)", "(Mixed \\226 dash)", "()", "(x\\)", "(Wide text here)"]);
  const lines: string[] = [];
  const n = 5 + Math.floor(r() * 60);
  for (let i = 0; i < n; i++) {
    const k = r();
    if (k < 0.1) lines.push(`${nums(2)} m ${nums(2)} l ${nums(2)} ${nums(2)} ${nums(2)} c h`);
    else if (k < 0.16) lines.push(`${nums(4)} re`);
    else if (k < 0.2) lines.push(pick(["f", "F", "f*", "S", "B", "B*", "n"]));
    else if (k < 0.23) lines.push(`${nums(3)} ${pick(["rg", "RG"])}`);
    else if (k < 0.25) lines.push(pick(["W", "W*"]));
    else if (k < 0.27) lines.push(`${num()} w`);
    else if (k < 0.28) lines.push(`${pick(["0", "1", "2", "0.5"])} J ${pick(["0", "1", "2", "7"])} j`);
    else if (k < 0.29) lines.push(pick(["[3 2] 0 d", "[] 0 d", "[0 0] 1 d", "[2 1 4] 0.5 d", "[1 2] d", "[-1 2] 0 d"]));
    else if (k < 0.3) lines.push(`${nums(6)} cm`);
    else if (k < 0.31) lines.push("q");
    else if (k < 0.32) lines.push("Q");
    else if (k < 0.33) lines.push(`/${pick(["GS1", "GS2", "GS3", "Gone"])} gs`);
    else if (k < 0.34) lines.push(`${pick(["/F1", "/F2", "/F3", "/F4", "/X1", "/Zed", "/constructor"])} ${num()} Tf`);
    else if (k < 0.35) lines.push(`${pick(["90", "100", "50", "150"])} Tz`);
    else if (k < 0.37) lines.push("BT");
    else if (k < 0.39) lines.push(`${nums(6)} Tm`);
    else if (k < 0.45) lines.push(`${str()} Tj`);
    else if (k < 0.46) lines.push("ET");
    else if (k < 0.48) lines.push(`/${pick(["Im1", "Im2", "Im9"])} Do`);
    else if (k < 0.49) lines.push(`% a comment ${i}`);
    else lines.push(`${nums(2)} ${pick(["l", "m"])}`);
  }
  return {
    width: 1 + Math.floor(r() * 600),
    height: 1 + Math.floor(r() * 400),
    content: lines.join("\n"),
    states: new Map([
      ["GS1", "<< /Type /ExtGState /ca 0.5 /CA 0.25 >>"],
      ["GS2", "<< /ca 1 >>"],
      ["GS3", "<< /CA 0.0 /ca 1.7 >>"],
    ]),
    images: 0,
    pictures: new Map([
      ["Im1", PNG],
      ["Im2", JPEG],
    ]),
  };
}

const withImages = (p: DrawnPage): DrawnPage => ({ ...p, images: (p.content.match(/\/Im\d+ Do/g) ?? []).length });
const TITLES = ["drawing", "Plan (A) \\ 2", "Ünïcode ✓ 图", "", "x".repeat(300), "tab\there"];

/** The first byte the two files differ at, or "" when they are the same. */
function firstByte(a: Uint8Array, b: Uint8Array): string {
  if (a.length !== b.length) return `length ${a.length} is not ${b.length}`;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return `byte ${i} is ${a[i]} not ${b[i]} (record at ${i - (i % 4)})`;
  return "";
}

let handedCount = 0;
let handedWithFile = 0;
let handedExample = "";
let pagesChecked = 0;
let failedFirst = "";
let readBacks = 0;
/** Compares the module with the TypeScript on one page. */
function compareOne(page: DrawnPage, title: string, label: string, readBack = false): void {
  let want: ReturnType<typeof pageEmfTs> | null = null;
  let wantError = "";
  try {
    want = pageEmfTs(page, title);
  } catch (e) {
    wantError = (e as Error).message;
  }
  let got: { bytes: Uint8Array; imagesLeftOut: number };
  try {
    got = wasm.strict(3, [page, title]) as { bytes: Uint8Array; imagesLeftOut: number };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedCount++;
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
  if (want === null) {
    if (!failedFirst) failedFirst = `${label}: the TypeScript throws ${wantError} and the module gave a file`;
    failures++;
    return;
  }
  const d = firstByte(want.bytes, got.bytes) || (want.imagesLeftOut !== got.imagesLeftOut ? `images left out ${want.imagesLeftOut} is not ${got.imagesLeftOut}` : "");
  if (d !== "") {
    if (!failedFirst) failedFirst = `${label}: ${d}`;
    failures++;
    return;
  }
  if (readBack) {
    readBacks++;
    const d2 = differ(readEmf(want.bytes), readEmf(got.bytes), "readEmf");
    if (d2 !== "") {
      if (!failedFirst) failedFirst = `${label} read back: ${d2.slice(0, 300)}`;
      failures++;
    }
  }
}

// ---- made-up pages, and the same cut short and changed --------------------------------------------------------------
const ROUNDS = Number(process.env.EMF_WRITE_ROUNDS ?? 400);
let madeBytes = 0;
const pickChange = (r: () => number): string => ["9", "-", "(", "[", "/", "%", " 1e21 ", "Q", "0.5 "][Math.floor(r() * 9)];
for (let s = 1; s <= ROUNDS; s++) {
  const r = rng(s * 104729);
  const page = withImages(madePage(r));
  madeBytes += page.content.length;
  compareOne(page, TITLES[s % TITLES.length], `made-up page ${s}`, s <= 40);
  compareOne({ ...page, content: page.content.slice(0, Math.floor(page.content.length * r())) }, TITLES[(s + 1) % TITLES.length], `made-up page ${s} cut short`);
  const at = Math.floor(r() * page.content.length);
  compareOne({ ...page, content: page.content.slice(0, at) + pickChange(r) + page.content.slice(at + 1) }, "changed", `made-up page ${s} changed`);
}
check(failedFirst === "" && failures === 0, `made-up pages agree with the TypeScript (${ROUNDS} seeded pages, ${(madeBytes / 1024).toFixed(0)} KB of content, ${pagesChecked} pages compared, ${readBacks} read back, ${handedCount} handed to the TypeScript, ${handedWithFile} of them read by the TypeScript without error${handedExample ? `, e.g. ${handedExample}` : ""})`);
if (failedFirst) console.log(`  first difference: ${failedFirst}`);

// ---- empty and degenerate pages ------------------------------------------------------------------------------------
const empty: DrawnPage = { width: 0, height: 0, content: "", states: new Map(), images: 0 };
compareOne(empty, "", "empty page");
compareOne({ ...empty, content: "m l re c", width: 5, height: 5 }, "short operands", "operands missing");
compareOne({ ...empty, content: "1 2 3 4 5 6 cm 1 0 0 1 0 0 cm q Q Q n S f", width: 9, height: 9 }, "stack", "unbalanced q");
compareOne({ ...empty, content: "BT /Zz 9 Tf (a)Tj ET /F4 9 Tf 90 Tz (b)Tj", width: 9, height: 9 }, "fonts", "font names");
compareOne({ ...empty, content: "q 0 50 -100 0 110 20 cm /Im1 Do Q", width: 200, height: 100, images: 1, pictures: new Map([["Im1", PNG]]) }, "turned", "turned picture");
compareOne({ ...empty, content: "q 100 0 20 50 10 20 cm /Im2 Do Q", width: 200, height: 100, images: 1, pictures: new Map([["Im2", JPEG]]) }, "sheared", "sheared JPEG");
compareOne({ ...empty, content: "q 100 0 0 50 10 20 cm /Im1 Do Q", width: 200, height: 100, images: 1, pictures: new Map([["Im1", new Uint8Array([1, 2, 3])]]) }, "bad", "unreadable picture");

// ---- drawings from real samples ---------------------------------------------------------------------------------------
const SAMPLES = process.env.EMF_WRITE_SAMPLES ?? join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/vwx");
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
for (const path of files(SAMPLES).filter((_, i) => i % 5 === 0)) {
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
  compareOne(page, "sample", `sample ${path}`, true);
}
check(sampleCount > 0 || !existsSync(SAMPLES), `drawings from ${sampleCount} real samples (every fifth .vwx under ${SAMPLES}), each read back`);

// ---- drawings made with the vwx API ------------------------------------------------------------------------------------
{
  const flat = { fillPattern: 1, fillFore: 257, fillBack: 256, fillOpacity: 100, penFore: 257, lineStyle: 0, lineWeight: 1 };
  const dashed = { ...flat, lineStyle: 3, lineWeight: 4, fillOpacity: 40 };
  const s = openVwx(blankDrawing("mm"), "emf-writer.vwx");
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
    [flat, dashed, flat, dashed],
  );
  const drawn = layersPage(s.doc, [layer], 1);
  if (drawn) {
    compareOne(drawn, "vwx drawing", "vwx drawing", true);
    compareOne({ ...drawn, width: drawn.width / 2 }, "changed", "vwx drawing, changed");
    check(true, `a drawing made with the vwx API is written the same (${drawn.content.length} bytes of content)`);
  } else {
    check(false, "a drawing made with the vwx API gives a page");
  }
}

// ---- the exported pageEmf, with the module and without it ----------------------------------------------------------------
{
  const page = withImages(madePage(rng(77)));
  const withModule = pageEmf(page, "exported");
  await wasm.use(null);
  const withoutModule = pageEmf(page, "exported");
  await wasm.use(bytes);
  check(firstByte(withModule.bytes, withoutModule.bytes) === "" && withModule.imagesLeftOut === withoutModule.imagesLeftOut, "pageEmf gives the same file with the module and without it");
  check(wasm.call(3, [page, "exported"]) !== NO_WASM, "the module answers pageEmf's call");
}

// ---- time the writer on the biggest real page and a big made-up one -----------------------------------------------------
function big(): DrawnPage {
  const r = rng(5);
  const parts: string[] = [];
  for (let i = 0; i < 60000; i++) parts.push(`${(r() * 500).toFixed(3)} ${(r() * 400).toFixed(3)} ${(r() * 90).toFixed(3)} ${(r() * 90).toFixed(3)} re ${(r() * 500).toFixed(2)} ${(r() * 300).toFixed(2)} l f`);
  return { width: 600, height: 500, content: parts.join("\n"), states: new Map(), images: 0 };
}
function time(label: string, page: DrawnPage): void {
  pageEmfTs(page, "warm");
  wasm.strict(3, [page, "warm"]);
  let ts = Infinity;
  let mod = Infinity;
  for (let i = 0; i < 3; i++) {
    let t0 = performance.now();
    pageEmfTs(page, "time");
    ts = Math.min(ts, performance.now() - t0);
    t0 = performance.now();
    wasm.strict(3, [page, "time"]);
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
console.log("all emf writer checks passed");
