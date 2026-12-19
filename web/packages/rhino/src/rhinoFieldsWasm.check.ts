// Checks the page-field batch in rhino.wasm (op 69, rust/src/fields.rs's fill_batch) against fillFields, job by job, to
// the bit. Seeded made-up jobs: texts built from Rhino's fields (DocumentText, Date in each format, PageNumber, NumPages,
// PageWidth, PageHeight, FileName with and without its extension, PageName, an unknown field) and plain text, with
// document texts present and missing, file names present and absent, and dates across the year. Then the timing of
// the same jobs, and the batch with no jobs. Run from web/:
//   npx tsx packages/rhino/src/rhinoFieldsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { fieldJobArgs, fillFields, fillFieldsAll, type FieldContext } from "./rhinoFields.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));

// a seeded generator (mulberry32), so every run makes the same jobs
let seed = 7261219;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

const FRAGMENTS = [
  '%<DocumentText("Project")>%',
  '%<DocumentText("Client Name")>%',
  '%<Date("MMMM d, yyyy")>%',
  '%<Date("d")>%',
  '%<Date("D")>%',
  '%<Date("dddd, MMM dd yyyy HH:mm:ss tt")>%',
  '%<Date("\'Week\' ddd")>%',
  "%<PageNumber()>%",
  "%<NumPages()>%",
  "%<PageWidth()>%",
  "%<PageHeight()>%",
  '%<FileName("false")>%',
  "%<FileName()>%",
  "%<PageName()>%",
  "%<Unknown(1)>%",
  "%< PageNumber() >%",
  "Sheet",
  " of ",
  "",
];
const DOC_KEYS = ["Project", "Client Name", "Drawn by"];

function context(): FieldContext {
  const documentText = new Map<string, string>();
  for (const k of DOC_KEYS) if (rnd() < 0.6) documentText.set(k, pick(["Tower", "A-101", "", "Ünïcode café", "x".repeat(40)]));
  return {
    documentText,
    pageName: pick(["Plan", "Sheet 2", "", "Layout 3"]),
    pageNumber: 1 + Math.floor(rnd() * 12),
    pages: 1 + Math.floor(rnd() * 12),
    pageWidth: pick([841, 594.0001, 297.555, 0, 1189.99]),
    pageHeight: pick([594, 420.125, 210, 0]),
    fileName: pick([null, "building.3dm", "a.b.c.3dm", "plain"]),
    now: new Date(2000 + Math.floor(rnd() * 60), Math.floor(rnd() * 12), 1 + Math.floor(rnd() * 28), Math.floor(rnd() * 24), Math.floor(rnd() * 60), Math.floor(rnd() * 60)),
  };
}

function text(): string {
  const n = Math.floor(rnd() * 5);
  return Array.from({ length: n }, () => pick(FRAGMENTS)).join(pick(["", " ", "\n", " - "]));
}

const N = 1200;
const jobs = Array.from({ length: N }, () => ({ text: text(), ctx: context() }));
const expect = jobs.map((j) => fillFields(j.text, j.ctx));
// the module's own answer (strict: a module that hands the input back would fail here, not fall back)
const got = wasm.strict(69, [fieldJobArgs(jobs)]) as string[];
const d = differ(got, expect);
check(got.length === N && d === "", `page fields: ${N} seeded texts with their contexts, module against fillFields: ${d || "none differ"}`);
check(differ(fillFieldsAll(jobs), expect) === "", "page fields: fillFieldsAll (the routed call) gives the same texts");
const filledSome = expect.filter((s, k) => s !== jobs[k].text).length;
check(filledSome > N / 2, `most of the texts have fields that change (${filledSome} of ${N})`);

check(fillFieldsAll([]).length === 0, "page fields: no texts gives an empty list");
check(differ(fillFieldsAll([jobs[0]]), [expect[0]]) === "", "page fields: one text alone");

// timing: the same jobs, the TypeScript against the module (flatten, call and read back)
const best = (f: () => unknown): number => {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
};
const tsMs = best(() => jobs.map((j) => fillFields(j.text, j.ctx)));
const modMs = best(() => fillFieldsAll(jobs));
console.log(`  ${N} page texts: TypeScript ${tsMs.toFixed(2)} ms, module (flatten, call, read back) ${modMs.toFixed(2)} ms`);

console.log(failures === 0 ? "all page field checks passed" : `${failures} page field check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
