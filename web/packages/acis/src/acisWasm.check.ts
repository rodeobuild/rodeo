// Checks acis.wasm (the Rust in ../rust) against read.ts's parseAcisReport: the same report, or the same refusal, to the bit.
// Run from web/:
//   npx tsx packages/acis/src/acisWasm.check.ts </dev/null
// On the fixtures acis.fixture.ts writes (boxes and cylinders in SAT text at several versions, placed by a body transform),
// on the SAT samples (ACIS_SAT_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/sat), on the SAB solids of the DWG
// samples (ACIS_DWG_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/dwg, up to 40 files), on made-up mutations of
// those (cut short, lines dropped, doubled and swapped, pointers aimed at other records, characters and words changed, bytes
// of SAB flipped), each at several millimetre scales, and on the largest SAT sample, timed. ACIS_WASM_ROUNDS sets the mutation
// rounds (default 60, one mutation of each seed per round). `npx tsx scripts/rust.ts check` makes sure acis.wasm was built
// from the Rust as it is.

import { readdirSync, readFileSync, statSync, existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { dwgAcisObjects } from "@rodeo.build/dwg/read";
import { parseAcisReport as parseAcisReportTs, type AcisOptions } from "./read.ts";
import { parseAcis, parseAcisReport } from "./route.ts";
import { wasm } from "./wasm.ts";
import { boxText, cylinderText } from "./acis.fixture.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../acis.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `acis.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing ---------------------------------------------------------------------------------------------------

type Run = { model: unknown } | { error: string } | { trap: string } | { handed: string };

/** What a reader gives: its report, its error message, a trap, or a hand-off to the TypeScript (counted, not a failure). */
function run(f: () => unknown): Run {
  try {
    return { model: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    return { error: (e as Error).message };
  }
}

const SCALES: (number | undefined)[] = [undefined, 25.4, 1000, 0, -1, Number.NaN];
let compared = 0;
let handed = 0;
let traps = 0;
let nurbsReports = 0;
let firstTrap = "";
let firstDiff = "";
const shapes = new Map<string, number>();

/** "" when read.ts and acis.wasm agree on `data` at this scale (same report, or the same message), else what differs. */
function compare(data: Uint8Array, label: string, mm: number | undefined): string {
  const options: AcisOptions = mm === undefined ? {} : { mmPerUnit: mm };
  const ts = run(() => parseAcisReportTs(data, options)) as Record<string, unknown>;
  const rust = run(() => wasm.strict(0, [data, mm ?? null])) as Record<string, unknown>;
  compared++;
  let d = "";
  if ("trap" in rust) {
    // a trap unloads the module (wasm.ts), so the next reads are the TypeScript's: the first trap is the one to read
    traps++;
    d = `trap: ${String(rust.trap)}`;
    if (!firstTrap) {
      firstTrap = `${String(rust.trap)} in ${label} at mm ${mm}`;
      // ACIS_TRAP_DUMP names a file the first trapping input is written to, for running it outside the module
      if (process.env.ACIS_TRAP_DUMP) writeFileSync(process.env.ACIS_TRAP_DUMP, data);
    }
  } else if ("handed" in rust) {
    handed++;
    return "";
  } else if ("error" in rust || "error" in ts) {
    d = rust.error === ts.error && "error" in rust && "error" in ts ? "" : `rust ${JSON.stringify(rust)} vs ts ${JSON.stringify(ts)}`;
  } else d = differ(rust.model, ts.model);
  if (!d && "model" in ts) {
    if (JSON.stringify(ts.model).includes('"kind":"nurbs"')) nurbsReports++;
    const report = ts.model as { failed: { reason: string }[] };
    for (const f of report.failed) {
      const shape = f.reason.replace(/\d+/g, "#");
      shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
    }
  }
  if (d && !firstDiff) firstDiff = `${d}\n     in ${label} at mm ${mm}`;
  return d;
}

// ---- the corpus --------------------------------------------------------------------------------------------------

const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);

interface Seed {
  name: string;
  /** SAT text as a string (mutated as text), or SAB bytes (mutated as bytes) */
  text?: string;
  bytes?: Uint8Array;
}

const seeds: Seed[] = [];
for (const v of [400, 700, 2400]) {
  seeds.push({ name: `box ${v}`, text: boxText(v) });
  seeds.push({ name: `cylinder ${v}`, text: cylinderText(v) });
}

const satRoot = process.env.ACIS_SAT_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/sat");
const sats: string[] = [];
if (existsSync(satRoot)) {
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(sat|sab)$/i.test(n)) sats.push(p);
    }
  };
  walk(satRoot);
}
check(sats.length > 0, `${sats.length} SAT and SAB samples found`);
for (const p of sats.sort()) seeds.push({ name: p.slice(satRoot.length + 1), bytes: new Uint8Array(readFileSync(p)) });

const dwgRoot = process.env.ACIS_DWG_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/dwg");
const dwgs: string[] = [];
if (existsSync(dwgRoot)) {
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.dwg$/i.test(n)) dwgs.push(p);
    }
  };
  walk(dwgRoot);
}
let sabs = 0;
for (const p of dwgs.sort().slice(0, 40)) {
  try {
    for (const o of dwgAcisObjects(new Uint8Array(readFileSync(p)))) {
      if (o.data) {
        seeds.push({ name: `${p.split("/").pop()} ${o.type} ${o.handle}`, bytes: o.data });
        sabs++;
      }
    }
  } catch {
    // a DWG the reader refuses has no solids to compare
  }
}
console.log(`     ${seeds.length} seeds: ${seeds.filter((s) => s.text !== undefined).length} SAT text, ${sabs} SAB solids from DWG samples`);

// ---- every seed at every scale -----------------------------------------------------------------------------------

for (const seed of seeds) {
  const data = seed.text !== undefined ? latin1(seed.text) : seed.bytes as Uint8Array;
  for (const mm of SCALES) {
    const d = compare(data, seed.name, mm);
    check(d === "", `${seed.name} at mm ${mm}: acis.wasm reads what read.ts reads${d ? ` (${d.slice(0, 200)})` : ""}`);
  }
}

// ---- made-up mutations -------------------------------------------------------------------------------------------

let rng = 0x5eed1234;
/** A deterministic 0..1 (mulberry32), so a failure can be run again. */
function rand(): number {
  rng = (rng + 0x6d2b79f5) | 0;
  let t = Math.imul(rng ^ (rng >>> 15), 1 | rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function pick<T>(xs: readonly T[]): T {
  return xs[Math.floor(rand() * xs.length)];
}

const WORDS = ["full", "nubs", "nurbs", "open", "closed", "none", "I", "-I", "F", "T", "forward", "reversed", "both", "exactsur", "0", "1", "1.5e400", "-7", "99999999", "@"];
const CHARS = "{}#@$ \n-+.0123456789abcxyzIFT";

function mutateSat(text: string): string {
  let s = text;
  const ops = 1 + Math.floor(rand() * 3);
  for (let k = 0; k < ops; k++) {
    const lines = s.split("\n");
    switch (Math.floor(rand() * 10)) {
      case 0:
        s = s.slice(0, Math.floor(rand() * s.length));
        break;
      case 1: {
        // a pointer aimed at some record, the first, the last, or none
        const hits = [...s.matchAll(/\$-?\d+/g)];
        if (hits.length === 0) break;
        const hit = pick(hits);
        const at = hit.index ?? 0;
        const target = Math.floor(rand() * (lines.length + 3)) - 1;
        s = `${s.slice(0, at)}$${target}${s.slice(at + hit[0].length)}`;
        break;
      }
      case 2:
        lines.splice(Math.floor(rand() * lines.length), 1);
        s = lines.join("\n");
        break;
      case 3: {
        const i = Math.floor(rand() * lines.length);
        lines.splice(i, 0, lines[i]);
        s = lines.join("\n");
        break;
      }
      case 4: {
        const i = Math.floor(rand() * lines.length);
        const j = Math.floor(rand() * lines.length);
        [lines[i], lines[j]] = [lines[j], lines[i]];
        s = lines.join("\n");
        break;
      }
      case 5: {
        const i = Math.floor(rand() * s.length);
        s = s.slice(0, i) + pick([...CHARS]) + s.slice(i + 1);
        break;
      }
      case 6: {
        const i = Math.floor(rand() * s.length);
        s = `${s.slice(0, i)}@${pick(["99999", "0", "3"])} ${s.slice(i)}`;
        break;
      }
      case 8: {
        // a chain record (shell, face, lump, loop, coedge) with one of its pointers aimed at its own record: the chain comes back to it
        const recs: { line: number; index: number }[] = [];
        let counter = 0;
        lines.forEach((l, i) => {
          const m = /^(?:-(\d+)\s+)?([A-Za-z][\w-]*)\s/.exec(l);
          if (!m) return;
          const index = m[1] !== undefined ? Number(m[1]) : counter;
          counter++;
          if (/^(shell|face|lump|loop|coedge)$/.test(m[2])) recs.push({ line: i, index });
        });
        if (recs.length === 0) break;
        const rec = pick(recs);
        const pointers = [...lines[rec.line].matchAll(/\$-?\d+/g)];
        if (pointers.length === 0) break;
        const p = pick(pointers);
        lines[rec.line] = `${lines[rec.line].slice(0, p.index ?? 0)}$${rec.index}${lines[rec.line].slice((p.index ?? 0) + p[0].length)}`;
        s = lines.join("\n");
        break;
      }
      case 9: {
        // a spline's knot multiplicity or count: a whole number after its nubs or nurbs keyword made huge, zero or negative
        const hits = [...s.matchAll(/\b(nubs|nurbs)\b/g)];
        if (hits.length === 0) break;
        const hit = pick(hits);
        const from = (hit.index ?? 0) + hit[0].length;
        const ints = [...s.slice(from, from + 120).matchAll(/(?<=\s)-?\d+(?=\s)/g)];
        if (ints.length === 0) break;
        const m = pick(ints);
        const at = from + (m.index ?? 0);
        s = `${s.slice(0, at)}${pick(["99999999", "4000000000", "3000000", "-2", "0"])}${s.slice(at + m[0].length)}`;
        break;
      }
      default: {
        const toks = [...s.matchAll(/\S+/g)];
        if (toks.length === 0) break;
        const tok = pick(toks);
        s = `${s.slice(0, tok.index ?? 0)}${pick(WORDS)}${s.slice((tok.index ?? 0) + tok[0].length)}`;
      }
    }
  }
  return s;
}

function mutateSab(data: Uint8Array): Uint8Array {
  const out = data.slice(0, Math.max(1, Math.floor(rand() * data.length)));
  const flips = 1 + Math.floor(rand() * 4);
  for (let k = 0; k < flips && out.length > 0; k++) {
    const i = Math.floor(rand() * out.length);
    out[i] = pick([0x0c, 0x0d, 0x0e, 0x11, 0x13, 0x12, 0x04, 0x06, 0x07, 0x0a, 0x0b, 0x0f, 0x10, 0x00, 0xff, Math.floor(rand() * 256)]);
  }
  return out;
}

const rounds = Number(process.env.ACIS_WASM_ROUNDS ?? 60);
let mutated = 0;
let mutationFailures = 0;
let mutationFirst = "";
for (let r = 0; r < rounds; r++) {
  for (const seed of seeds) {
    const mm = pick(SCALES);
    const data = seed.text !== undefined ? latin1(mutateSat(seed.text)) : mutateSab(seed.bytes as Uint8Array);
    mutated++;
    const d = compare(data, `mutation of ${seed.name}`, mm);
    if (d) {
      mutationFailures++;
      if (!mutationFirst) mutationFirst = `${d.slice(0, 300)} (${seed.name}, mm ${mm})`;
    }
  }
}
check(mutationFailures === 0, `${mutated} made-up mutations read the same${mutationFailures ? `: ${mutationFailures} differ, first ${mutationFirst}` : ""}`);

// ---- a big file, timed -------------------------------------------------------------------------------------------

const bigPath = sats.reduce((a, b) => (statSync(a).size >= statSync(b).size ? a : b), sats[0]);
const big = new Uint8Array(readFileSync(bigPath));
{
  const ts = run(() => parseAcisReportTs(big)) as Record<string, unknown>;
  const rust = run(() => wasm.strict(0, [big, null])) as Record<string, unknown>;
  check("model" in ts && "model" in rust && differ(rust.model, ts.model) === "", `the largest sample (${(big.length / 1024).toFixed(0)} KB) reads the same`);
  const time = (f: () => unknown): number => {
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const tsMs = time(() => parseAcisReportTs(big));
  if (wasm.inUse()) {
    const wasmMs = time(() => wasm.strict(0, [big, null]));
    console.log(`     largest sample: TypeScript ${tsMs.toFixed(1)} ms, acis.wasm ${wasmMs.toFixed(1)} ms (best of 3 each)`);
  } else {
    check(false, "acis.wasm is still in use for the timed run (a trap unloads it)");
  }
}

// ---- routing -----------------------------------------------------------------------------------------------------

{
  const box = latin1(boxText(700));
  const tsReport = parseAcisReportTs(box);
  check(differ(parseAcisReport(box), tsReport) === "", "routed parseAcisReport gives the report read.ts gives (module in use)");
  check(differ(parseAcis(box), tsReport.bodies) === "", "routed parseAcis gives the bodies read.ts gives");
  await wasm.use(null);
  check(!wasm.inUse(), "wasm.use(null) hands the reading back to read.ts");
  check(differ(parseAcisReport(box), tsReport) === "", "routed parseAcisReport gives the same report with the module handed back");
  await wasm.use(bytes);
  check(wasm.inUse(), "the module is handed back in again");
}

// ---- what the refusals were -------------------------------------------------------------------------------------

console.log(`\n${compared} reports compared, ${handed} handed to the TypeScript`);
console.log("refusals seen on the corpus (read.ts's own messages):");
for (const [shape, count] of [...shapes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${String(count).padStart(6)}  ${shape}`);
// the refusals this port added to read.ts, and how often the corpus reached each. A knot vector that does not fit is
// refused inside a spline's block, which tryRead leaves unknown (no message), so the spline reads are counted instead.
const FIXES = ["loops back", "runs past the end of the text"];
for (const fix of FIXES) {
  let n = 0;
  for (const [shape, count] of shapes) if (shape.includes(fix)) n += count;
  console.log(`  reached ${String(n).padStart(5)}  ${fix}`);
}
console.log(`  read ${nurbsReports} reports with a spline surface (its knots and points read; a refused block is unknown)`);
if (traps) console.log(`${traps} traps; first: ${firstTrap}`);
if (firstDiff) console.log(`first difference: ${firstDiff}`);

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
