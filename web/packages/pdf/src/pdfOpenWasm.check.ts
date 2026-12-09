// Checks openPdf routed through pdf.wasm (operations 161 to 163, rust/src/document.rs) against openPdfTs (read.ts), to the
// bit. Run from web/:
//   PDF_SAMPLE_STRIDE=10 npx tsx packages/pdf/src/pdfOpenWasm.check.ts
// Public samples: every PDF_SAMPLE_STRIDE-th file under ~/Desktop/openvwx-scratch/version-samples/pdf (recursively), up to 40
// pages each, asked out of order and twice, with the predefined CMaps (web/public/cmaps) given only by the CMap source, so
// each CMap a page's fonts name goes through the module's needs round trip. Also: more than 4 files open at once (the one
// used longest ago is dropped, and its next page falls back), a page the module hands over (a page number that is not
// whole, a non-boolean gradients), the module dropped between calls (wasm.use(null), then a fresh instance that holds no
// file), and every made-up file of pdfPageWasm.check.ts (as built, cut short and with bytes changed). A trap, or a difference
// in a value or an error message, is a failure. Then the timings of openPdf + every page routed against openPdfTs + every
// page on the 5 largest samples (up to 200 pages each) and on a made-up 300-page file with text, a Japanese font, a picture
// and a shading. Both sides are run warm; the timings print and do not decide a failure.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { openPdf, openPdfTs, type PdfFile, type PdfPage } from "./read.ts";
import { setCMapSource } from "./pdfCMap.ts";
import { canonical, fileOut, pageOut } from "./pdfCheckValues.check.ts";
import { bytesOf, fileCase, pdfFile, rng, variants, type Def } from "./pdfMadeUp.check.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

const STRIDE = Number(process.env.PDF_SAMPLE_STRIDE ?? 10);
const CASES = Number(process.env.PDF_PAGE_CASES ?? 60);
const MAX_PAGES = 40;
const TIMED_PAGES = 200;
const SAMPLES = `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/pdf`;

const CMAP_DIR = new URL("../../../public/cmaps/", import.meta.url);
const CMAPS = new Map<string, string>();
for (const f of readdirSync(CMAP_DIR)) if (!f.endsWith(".md")) CMAPS.set(f, readFileSync(join(CMAP_DIR.pathname, f), "utf8"));
let cmapFetches = 0;
setCMapSource(async (n) => {
  cmapFetches++;
  return CMAPS.get(n) ?? null;
});

// Counts what the module answers and what it hands over, per operation, and a trap (the module in use before a call and not
// after it). The slot's own call is kept: the check wraps it, and the routed path calls the slot the same way.
const calls: Record<number, { calls: number; nowasm: number }> = {};
let traps = 0;
let needsRounds = 0;
const realCall = wasm.call;
wasm.call = (op: number, input: unknown): unknown => {
  const was = wasm.inUse();
  const r = realCall(op, input);
  const c = (calls[op] ??= { calls: 0, nowasm: 0 });
  c.calls++;
  if (op === 162) answeredByModule = typeof r === "object" && r !== null && !("needs" in r);
  if (typeof r === "object" && r !== null && "needs" in r) needsRounds++;
  if (r === NO_WASM) {
    c.nowasm++;
    if (was && !wasm.inUse()) traps++;
  }
  return r;
};

let failures = 0;
const fail = (msg: string): void => {
  failures++;
  if (failures <= 8) console.log(`FAIL ${msg}`);
};

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };
async function outcome(run: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { ok: true, value: await run() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Whether the last page call's answer came from the module (the spy below sets it on each operation 162 answer). */
let answeredByModule = false;

let pagesCompared = 0;
let pagesDropped = 0;
let filesCompared = 0;
const rng0 = rng(99);

/** One page of a routed file against the TypeScript's page, to the bit (or the same error). */
async function checkPage(label: string, f: PdfFile, t: PdfFile, n: number, options: { gradients?: unknown }, drop = false): Promise<void> {
  // the TypeScript's page in operation 160's shape (pageOut); a page the module gives is compared as the module gives it
  // (its shape is pageOut's), and a page the TypeScript gives is put in that shape too
  const want = await outcome(() => t.page(n, options as never).then((pg) => pageOut(pg)));
  if (drop) {
    // the module is dropped for this call: the page is read by the TypeScript, and the module is started again after it
    await wasm.use(null);
  }
  answeredByModule = false;
  const raw = await outcome(() => f.page(n, options as never));
  const fromModule = answeredByModule;
  if (drop) {
    await wasm.use(MODULE);
    pagesDropped++;
  }
  const got: Outcome = raw.ok && !fromModule ? { ok: true, value: pageOut(raw.value as PdfPage) } : raw;
  if (!wasm.inUse()) await wasm.use(MODULE);
  pagesCompared++;
  if (got.ok && want.ok) {
    const d = differ(canonical(got.value), canonical(want.value));
    if (d !== "") fail(`${label} page ${n}: ${d}`);
    return;
  }
  if (!got.ok && !want.ok && got.error === want.error) return;
  fail(`${label} page ${n}: routed ${got.ok ? "ok" : got.error} ts ${want.ok ? "ok" : want.error}`);
}

/** The order a file's pages are asked in: each page once, shuffled, and the first page again at the end. */
function askOrder(count: number, r: () => number): number[] {
  const ns = Array.from({ length: count }, (_, i) => i);
  for (let i = ns.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [ns[i], ns[j]] = [ns[j]!, ns[i]!];
  }
  return count > 0 ? [...ns, ns[0]!] : ns;
}

/** Compares one file: its summary, and the pages asked for in the order given. */
async function compareFile(bytes: Uint8Array, label: string, r: () => number, gradients = true, dropEvery = 0): Promise<void> {
  filesCompared++;
  let t: PdfFile | null = null;
  let tsErr: string | null = null;
  try {
    t = await openPdfTs(bytes);
  } catch (e) {
    tsErr = (e as Error).message;
  }
  let f: PdfFile | null = null;
  let routedErr: string | null = null;
  try {
    f = await openPdf(bytes);
  } catch (e) {
    routedErr = (e as Error).message;
  }
  if (t === null || f === null) {
    if (tsErr !== routedErr) fail(`${label} open: routed ${routedErr ?? "ok"} ts ${tsErr ?? "ok"}`);
    return;
  }
  const d = differ(canonical(fileOut(f)), canonical(fileOut(t)));
  if (d !== "") fail(`${label} summary: ${d}`);
  const count = Math.min(t.pages, MAX_PAGES);
  let k = 0;
  for (const n of askOrder(count, r)) {
    k++;
    await checkPage(label, f, t, n, { gradients }, dropEvery > 0 && k % dropEvery === 0);
  }
}

function samplesIn(dir: string, out: string[]): string[] {
  for (const e of readdirSync(dir).sort()) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) samplesIn(p, out);
    else if (e.toLowerCase().endsWith(".pdf")) out.push(p);
  }
  return out;
}

const t0 = performance.now();

// 1. the made-up files, as built, cut short and with bytes changed
for (let seed = 1; seed <= CASES; seed++) {
  const file = fileCase(seed);
  const r = rng(seed * 7 + 3);
  for (const v of variants(r, file)) await compareFile(v, `made-up ${seed}`, rng0, r() < 0.8);
}

// 2. the public samples: every STRIDE-th, with a page dropped from the module every few pages
const samples = samplesIn(SAMPLES, []).filter((_, i) => i % STRIDE === 0);
for (const [i, path] of samples.entries()) {
  const bytes = new Uint8Array(readFileSync(path));
  await compareFile(bytes, `sample ${path.slice(SAMPLES.length + 1)}`, rng(i + 1), true, i % 3 === 0 ? 4 : 0);
}

// 3. more than 4 files open at once: the first is dropped by the fifth and sixth, and its pages fall back
const many: { bytes: Uint8Array; f: PdfFile }[] = [];
for (let s = 1; s <= 6; s++) {
  const bytes = fileCase(s);
  const f = await openPdf(bytes);
  many.push({ bytes, f });
}
for (const idx of [0, 5, 0, 1]) {
  const { bytes, f } = many[idx]!;
  let t: PdfFile | null = null;
  try {
    t = await openPdfTs(bytes);
  } catch {
    t = null;
  }
  if (t === null) continue;
  for (let n = 0; n < Math.min(t.pages, 3); n++) await checkPage(`open file ${idx}`, f, t, n, { gradients: true });
}

// 4. pages the module hands over: a page number that is not whole, and a gradients that is not a boolean
{
  const bytes = fileCase(3);
  const t = await openPdfTs(bytes);
  const f = await openPdf(bytes);
  await checkPage("handed page", f, t, 0.5, { gradients: true });
  await checkPage("handed options", f, t, 0, { gradients: 1 });
  await checkPage("handed options", f, t, 0, { gradients: true });
}

// 5. the module dropped before the first call of a file, and a file opened after it was started again
{
  const bytes = fileCase(4);
  const t = await openPdfTs(bytes);
  await wasm.use(null);
  const f = await openPdf(bytes);
  await wasm.use(MODULE);
  for (let n = 0; n < Math.min(t.pages, 2); n++) await checkPage("dropped module", f, t, n, { gradients: true });
  const g = await openPdf(bytes);
  for (let n = 0; n < Math.min(t.pages, 2); n++) await checkPage("restarted module", g, t, n, { gradients: true });
}

const seconds = ((performance.now() - t0) / 1000).toFixed(1);
const pageCalls = calls[162] ?? { calls: 0, nowasm: 0 };
console.log(
  `${samples.length} samples and ${CASES} made-up cases: ${filesCompared} files, ${pagesCompared} pages to the bit ` +
    `(${pagesDropped} with the module dropped), ${pageCalls.calls - pageCalls.nowasm} page calls answered by the module, ` +
    `${pageCalls.nowasm} read by the TypeScript, ${cmapFetches} CMap fetches, ${needsRounds} needs rounds, ${traps} traps`,
);
console.log(`calls by operation: ${JSON.stringify(calls)}`);
if (traps > 0) fail(`${traps} traps`);

// timing: openPdf and every page, routed against openPdfTs and every page, warm. Routed: the module opens the file and answers
// each page; the page calls pass the CMap texts the module asks for. Both sides read the same bytes.
async function timeBoth(name: string, bytes: Uint8Array, pages: number): Promise<{ ts: number; rust: number }> {
  const run = async (routed: boolean): Promise<void> => {
    const f = routed ? await openPdf(bytes) : await openPdfTs(bytes);
    for (let n = 0; n < pages; n++) await f.page(n, { gradients: true });
  };
  await run(false);
  await run(true);
  let t = performance.now();
  await run(false);
  const ts = performance.now() - t;
  t = performance.now();
  await run(true);
  const rust = performance.now() - t;
  console.log(`timing ${name} (${pages} pages, ${(bytes.length / 1024).toFixed(0)} KB): openPdfTs + pages ${ts.toFixed(0)} ms, routed ${rust.toFixed(0)} ms`);
  return { ts, rust };
}

// the 5 largest of every public sample (by size on disk), read once each
const sized = samplesIn(SAMPLES, [])
  .map((path) => ({ path, size: statSync(path).size }))
  .sort((a, b) => b.size - a.size)
  .slice(0, 5)
  .map((s) => ({ path: s.path, bytes: new Uint8Array(readFileSync(s.path)) }));
const sumTs = { ts: 0, rust: 0 };
let largest = { ts: 0, rust: 0 };
for (const [i, s] of sized.entries()) {
  const pages = Math.min((await openPdfTs(s.bytes)).pages, TIMED_PAGES);
  const r = await timeBoth(s.path.slice(SAMPLES.length + 1), s.bytes, pages);
  sumTs.ts += r.ts;
  sumTs.rust += r.rust;
  if (i === 0) largest = r;
}
console.log(`timing sum of the 5 largest samples: openPdfTs ${sumTs.ts.toFixed(0)} ms, routed ${sumTs.rust.toFixed(0)} ms (largest: ${largest.ts.toFixed(0)} against ${largest.rust.toFixed(0)} ms)`);

// the made-up 300-page file: a page tree of 300 pages, each with text, a Japanese (90ms-RKSJ-H) font, a picture and a shading
const bigDefs: Def[] = [
  { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
  { num: 2, body: `<< /Type /Pages /Kids [${Array.from({ length: 300 }, (_, i) => `${3 + i} 0 R`).join(" ")}] /Count 300 /MediaBox [0 0 612 792] >>` },
  { num: 401, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>" },
  { num: 402, body: "<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiMin-W3 /Encoding /90ms-RKSJ-H /DescendantFonts [405 0 R] >>" },
  { num: 405, body: "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiMin-W3 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /DW 1000 >>" },
  { num: 403, dict: "<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceRGB >>", data: bytesOf("ÿ\u0000\u0000\u0000ÿ\u0000\u0000\u0000ÿÿÿ\u0000") },
  { num: 404, body: "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 612 0] /Function 406 0 R >>" },
  { num: 406, body: "<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>" },
  { num: 400, body: "<< /Font << /F1 401 0 R /F2 402 0 R >> /XObject << /Im 403 0 R >> /Shading << /Sh1 404 0 R >> >>" },
];
for (let i = 0; i < 300; i++) {
  bigDefs.push({ num: 3 + i, body: `<< /Type /Page /Parent 2 0 R /Contents ${1000 + i} 0 R /Resources 400 0 R >>` });
  bigDefs.push({
    num: 1000 + i,
    dict: "<< >>",
    data: bytesOf(`BT /F1 12 Tf 72 720 Td (Page ${i + 1} of the made-up file) Tj ET 0 0 1 rg 72 600 200 80 re f q 120 0 0 90 300 400 cm /Im Do Q 0 0 612 792 re W n /Sh1 sh BT /F2 12 Tf 72 500 Td <8140> Tj ET`),
  });
}
const big = pdfFile(bigDefs, "/Root 1 0 R");
const bigPages = (await openPdfTs(big)).pages;
const bigT = await timeBoth("made-up 300-page file", big, Math.min(bigPages, TIMED_PAGES));
console.log(`timing made-up 300-page file: openPdfTs ${bigT.ts.toFixed(0)} ms, routed ${bigT.rust.toFixed(0)} ms`);

console.log(`${failures === 0 ? "ok" : "FAIL"}: ${failures} differences in ${seconds} s`);
if (failures > 0) process.exitCode = 1;
