// Checks openPdf and page(n) in Rust (rust/src/document.rs, operation 160 of pdf.wasm) against read.ts's openPdf and the
// page it returns, to the bit. Run from web/:
//   PDF_SAMPLE_STRIDE=10 npx tsx packages/pdf/src/pdfPageWasm.check.ts
// Public samples: every PDF_SAMPLE_STRIDE-th file under ~/Desktop/openvwx-scratch/version-samples/pdf (recursively), up to
// 40 pages each, with the predefined CMaps (web/public/cmaps) given to both sides. Made-up files: page trees that inherit
// (rotate, media and crop boxes, resources), contents that are arrays, user units, annotations, optional content,
// transparency groups, print boxes, document information in every encoding, XMP titles with references, embedded file
// names, outlines, page labels, forms with and without /NeedAppearances, a file with no catalogue (scanned pages), a file
// with no pages; each cut short and with bytes changed. A trap or a difference is a failure; an error must have the same
// message. Then the timing of operation 160 against openPdf and page(n) on the largest sample's pages.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { openPdfTs, type PdfFile } from "./read.ts";
import { setCMapSource } from "./pdfCMap.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

const STRIDE = Number(process.env.PDF_SAMPLE_STRIDE ?? 10);
const MAX_PAGES = 40;
const SAMPLES = `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/pdf`;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const CMAP_DIR = new URL("../../../public/cmaps/", import.meta.url);
const CMAPS = new Map<string, string>();
for (const f of readdirSync(CMAP_DIR)) if (!f.endsWith(".md")) CMAPS.set(f, readFileSync(join(CMAP_DIR.pathname, f), "utf8"));
setCMapSource(async (n) => CMAPS.get(n) ?? null);
const CMAP_TEXTS = new Map<string, string>(CMAPS);

let compared = 0;
let failures = 0;
let handed = 0;
let errors = 0;
let pagesCompared = 0;
const shown: Record<string, number> = {};
import { canonical, fileOut, pageOut } from "./pdfCheckValues.check.ts";
import { fileCase, rng, variants } from "./pdfMadeUp.check.ts";

const tally: Record<string, number> = {};

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };

/** TypeScript: openPdf once, then page(n) for each page asked. */
async function tsPages(bytes: Uint8Array, ns: number[], gradients: boolean): Promise<Outcome[]> {
  let f: PdfFile;
  try {
    f = await openPdfTs(bytes);
  } catch (e) {
    return ns.map(() => ({ ok: false, error: (e as Error).message }));
  }
  const out: Outcome[] = [];
  for (const n of ns) {
    try {
      const pg = await f.page(n, { gradients });
      out.push({ ok: true, value: { file: fileOut(f), page: pageOut(pg) } });
    } catch (e) {
      out.push({ ok: false, error: (e as Error).message });
    }
  }
  return out;
}

/** The module's outcome for one page, or null when it handed the input to the TypeScript (counted). */
async function rustPage(bytes: Uint8Array, n: number, gradients: boolean): Promise<Outcome | null> {
  try {
    return { ok: true, value: wasm.strict(160, [bytes, n, { gradients }, CMAP_TEXTS]) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return null;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      failures++;
      console.log(`FAIL trap in op 160: ${(e as Error).message}`);
      while (!wasm.inUse()) await sleep(2);
      return { ok: false, error: "trap" };
    }
    return { ok: false, error: (e as Error).message };
  }
}

/** Compares one file: the file summary and each of its first pages (up to MAX_PAGES) with openPdf and page(n). */
async function compareFile(bytes: Uint8Array, label: string, gradients = true): Promise<void> {
  // the page count the TypeScript finds decides which pages to compare; a file it can't open is compared at page 0
  let count = 1;
  try {
    const f = await openPdfTs(bytes);
    count = Math.min(f.pages, MAX_PAGES);
  } catch {
    count = 1;
  }
  const ns = Array.from({ length: Math.max(count, 1) }, (_, i) => i);
  const ts = await tsPages(bytes, ns, gradients);
  for (const n of ns) {
    const rust = await rustPage(bytes, n, gradients);
    if (rust === null) continue;
    const t = ts[n]!;
    compared++;
    pagesCompared++;
    const key = t.ok ? "page" : `error ${t.error}`;
    tally[key] = (tally[key] ?? 0) + 1;
    if (!t.ok) errors++;
    if (rust.ok && t.ok) {
      const rv = rust.value as { file: unknown; page: unknown };
      const tv = t.value as { file: unknown; page: unknown };
      const d = differ(canonical(rv), canonical(tv));
      if (d === "") {
        const pg = tv.page as { paths: unknown[]; texts: unknown[]; pictures: unknown[] };
        for (const [k, v] of Object.entries({ paths: pg.paths.length, texts: pg.texts.length, pictures: pg.pictures.length })) if (v > 0) shown[k] = (shown[k] ?? 0) + 1;
        continue;
      }
      failures++;
      if (failures <= 6) console.log(`FAIL ${label} page ${n}: ${d}`);
      continue;
    }
    if (!rust.ok && !t.ok && rust.error === t.error) continue;
    failures++;
    if (failures <= 6) console.log(`FAIL ${label} page ${n}: rust ${rust.ok ? "ok" : rust.error} ts ${t.ok ? "ok" : t.error}`);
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
// the made-up files: each built, then cut and changed
for (let seed = 1; seed <= Number(process.env.PDF_PAGE_CASES ?? 60); seed++) {
  const file = fileCase(seed);
  const r = rng(seed * 7 + 3);
  for (const v of variants(r, file)) {
    await compareFile(v, `made-up ${seed}`, r() < 0.8);
  }
}
// the public samples, every STRIDE-th
const samples = samplesIn(SAMPLES, []).filter((_, i) => i % STRIDE === 0);
let largest = { path: "", size: 0 };
for (const path of samples) {
  const bytes = new Uint8Array(readFileSync(path));
  if (bytes.length > largest.size) largest = { path, size: bytes.length };
  await compareFile(bytes, `sample ${path.slice(SAMPLES.length + 1)}`);
}
const seconds = ((performance.now() - t0) / 1000).toFixed(1);
console.log(`${samples.length} samples and the made-up files: ${compared} pages compared (${pagesCompared} page calls), ${handed} handed to the TypeScript, ${errors} with a TypeScript error (${JSON.stringify(tally)})`);
console.log(`pages with something drawn: ${JSON.stringify(shown)}`);

// timing: operation 160 against openPdf and page(n) on the largest sample's pages, warm
if (largest.size > 0) {
  const bytes = new Uint8Array(readFileSync(largest.path));
  const f0 = await openPdfTs(bytes);
  const pages = Math.min(f0.pages, MAX_PAGES);
  const timeIt = async (f: () => Promise<unknown>) => {
    await f();
    const t = performance.now();
    await f();
    return performance.now() - t;
  };
  // each page's call is timed whole on both sides: openPdf and page(n), or operation 160 (which opens the file itself)
  const tsMs = await timeIt(async () => {
    for (let n = 0; n < pages; n++) {
      const f = await openPdfTs(bytes);
      await f.page(n, { gradients: true });
    }
  });
  const rustMs = await timeIt(async () => {
    for (let n = 0; n < pages; n++) wasm.strict(160, [bytes, n, { gradients: true }, CMAP_TEXTS]);
  });
  console.log(`timing on ${largest.path.slice(SAMPLES.length + 1)} (${(largest.size / 1024).toFixed(0)} KB, ${pages} pages): openPdf + page(n) ${tsMs.toFixed(0)} ms, operation 160 ${rustMs.toFixed(0)} ms`);
}
console.log(`${failures === 0 ? "ok" : "FAIL"}: ${failures} differences in ${seconds} s`);
if (failures > 0) process.exitCode = 1;
