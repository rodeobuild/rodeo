// Checks the Painter's state methods in Rust (rust/src/painter.rs, probes 120 to 124 of painter_probes.rs) against
// read.ts's class Painter, to the bit. Run from web/:
//   npx tsx packages/pdf/src/pdfPainterWasm.check.ts
// Made-up input: files whose optional content groups and membership dictionaries (OCGs and OCMDs of every policy, a
// single group or a list, direct or by reference, nested, cyclic, missing, not dictionaries, with names in Latin-1 and
// UTF-16) are asked ocState of each object under made-up groups names and off lists; paths painted with fill and
// stroke flags under constant alphas of 1, below 1 and above 1, from every start index; pictures counted and given
// alphas; marked-content stacks of hidden and named entries; skip and skipType3 counts of every kind.
// A trap or a difference is a failure. Not yet covered (later slices): shadings, patterns, Type 3 glyphs, pictures
// and annotations, and the public samples.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { Painter, Ref, Reader } from "./read.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };
let cases = 0;
let compared = 0;
let failures = 0;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

async function tsOutcome(f: () => unknown): Promise<Outcome> {
  try {
    return { ok: true, value: await f() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

let handed = 0;

/** The module's outcome, or null when it handed the input to the TypeScript (counted). */
async function rustOutcome(op: number, input: unknown): Promise<Outcome | null> {
  try {
    return { ok: true, value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return null;
    }
    if (e instanceof WebAssembly.RuntimeError) {
      failures++;
      console.log(`FAIL trap in op ${op}: ${(e as Error).message}`);
      while (!wasm.inUse()) await sleep(2);
      return { ok: false, error: "trap" };
    }
    return { ok: false, error: (e as Error).message };
  }
}

async function check(what: string, ts: () => unknown, op: number, input: unknown): Promise<void> {
  cases++;
  const t = await tsOutcome(ts);
  const r = await rustOutcome(op, input);
  if (r === null) return;
  compared++;
  let diff: string | null = null;
  if (t.ok !== r.ok) diff = `${t.ok ? "value" : `error ${t.error}`} is not ${r.ok ? "value" : `error ${r.error}`}`;
  else if (t.ok && r.ok) diff = differ(t.value, r.value);
  else if (!t.ok && !r.ok && t.error !== r.error) diff = `error ${t.error} is not ${r.error}`;
  if (diff) {
    failures++;
    if (failures <= 40) console.log(`FAIL ${what}: ${diff}`);
  }
}

// ---- made-up files ------------------------------------------------------------------------------

const text = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);

/** A PDF file holding the given objects, each a dictionary or a raw object body. */
function pdfFile(defs: { num: number; body: string }[]): Uint8Array {
  const parts: Uint8Array[] = [text("%PDF-1.4\n")];
  for (const d of defs) parts.push(text(`${d.num} 0 obj\n${d.body}\nendobj\n`));
  parts.push(text(`trailer\n<< /Size ${defs.length + 1} >>\n%%EOF\n`));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

/** The object bodies of a made-up optional content file: groups, membership dictionaries of every shape, and oddities. */
function ocObjects(r: () => number): { num: number; body: string }[] {
  const groups: { num: number; body: string }[] = [
    { num: 10, body: "<< /Type /OCG /Name (Layer A) >>" },
    { num: 11, body: "<< /Type /OCG /Name <FEFF004200> >>" },
    { num: 12, body: "<< /Type /OCG >>" },
    { num: 13, body: "<< /Type /OCG /Name (Caf\xe9) >>" },
  ];
  const policies = ["AnyOn", "AnyOff", "AllOn", "AllOff", "Odd"];
  const members = ["10 0 R", "[10 0 R 11 0 R]", "[12 0 R 13 0 R]", "[]", "99 0 R", "30 0 R", "[10 0 R 20 0 R]", "40 0 R"];
  const ocmds = [20, 21, 22, 23, 40].map((num) => ({
    num,
    body: `<< /Type /OCMD${Math.floor(r() * 4) < 3 ? ` /OCGs ${pick(r, members)}` : ""}${r() < 0.8 ? ` /P /${pick(r, policies)}` : ""} >>`,
  }));
  const oddities = [
    { num: 30, body: "<< /Foo 1 >>" },
    { num: 31, body: "42" },
    { num: 32, body: "<< /Type /OCG /Name (Layer A) >>" },
  ];
  return [...groups, ...ocmds, ...oddities];
}

// ---- cases ----------------------------------------------------------------------------------------

const EDGE = [1, 0.5, 0, 0.25, 1.5, -0.5, 0.999, 2];
const NAMES = ["Layer A", "B", "Café", "Cafe"];

async function ocCases(seeds: number): Promise<void> {
  for (let seed = 1; seed <= seeds; seed++) {
    const r = rng(seed * 7919);
    const defs = ocObjects(r);
    const bytes = pdfFile(defs);
    // the names the file's groups carry and the groups the default configuration turns off
    const names: [number, string][] = [];
    for (const n of [10, 11, 12, 13, 20, 99]) if (r() < 0.6) names.push([n, pick(r, NAMES)]);
    const off: number[] = [];
    for (const n of [10, 11, 12, 13, 20]) if (r() < 0.4) off.push(n);
    const oc = { names, off };
    for (const n of [10, 11, 12, 13, 20, 21, 22, 23, 30, 31, 32, 40, 99]) {
      await check(`ocState seed ${seed} object ${n}`, async () => {
        const rd = new Reader(bytes);
        await rd.open();
        const p = new Painter(rd, { names: new Map(names), off: new Set(off) }, true);
        const s = (p as unknown as { ocState(o: Ref, depth: number): { on: boolean; name?: string } }).ocState(new Ref(n, 0), 0);
        return { on: s.on, name: s.name ?? null };
      }, 120, [bytes, n, oc]);
    }
  }
}

function fakePath(fill: boolean, stroke: boolean): Record<string, unknown> {
  return { subpaths: [], stroke: stroke ? { r: 0, g: 0, b: 0 } : null, fill: fill ? { r: 0, g: 0, b: 0 } : null, width: 0, dashes: [], cap: 0, join: 0, miter: 10 };
}

async function alphaCases(seeds: number): Promise<void> {
  for (let seed = 1; seed <= seeds; seed++) {
    const r = rng(seed * 104729);
    const paths = Array.from({ length: 1 + Math.floor(r() * 6) }, () => [r() < 0.6, r() < 0.6]);
    const fillAlpha = pick(r, EDGE);
    const strokeAlpha = pick(r, EDGE);
    const from = Math.floor(r() * (paths.length + 1));
    await check(`seeThrough ${seed}`, () => {
      const p = new Painter(new Reader(new Uint8Array()), { names: new Map(), off: new Set() }, true);
      (p as unknown as { paths: unknown[] }).paths.push(...paths.map(([f, s]) => fakePath(f, s)));
      (p as unknown as { seeThrough(from: number, st: unknown): void }).seeThrough(from, { fillAlpha, strokeAlpha });
      return p.paths.map((x) => ({ fill: x.fill !== null, stroke: x.stroke !== null, fillOpacity: x.fillOpacity ?? null, strokeOpacity: x.strokeOpacity ?? null }));
    }, 121, [paths, fillAlpha, strokeAlpha, from]);

    const count = Math.floor(r() * 5);
    const picAlpha = pick(r, EDGE);
    const picFrom = Math.floor(r() * (count + 1));
    await check(`seeThroughPictures ${seed}`, () => {
      const p = new Painter(new Reader(new Uint8Array()), { names: new Map(), off: new Set() }, true);
      for (let i = 0; i < count; i++) (p as unknown as { pictures: unknown[] }).pictures.push({});
      (p as unknown as { seeThroughPictures(from: number, st: unknown): void }).seeThroughPictures(picFrom, { fillAlpha: picAlpha, strokeAlpha: 1 });
      return p.pictures.map((x) => x.opacity ?? null);
    }, 122, [count, picAlpha, picFrom]);
  }
}

const LAYERS: (string | null)[] = [null, "A", "", "Café"];

async function markCases(seeds: number): Promise<void> {
  for (let seed = 1; seed <= seeds; seed++) {
    const r = rng(seed * 15485863);
    const marks = Array.from({ length: Math.floor(r() * 5) }, () => [r() < 0.3, pick(r, LAYERS)] as [boolean, string | null]);
    await check(`marks ${seed}`, () => {
      const p = new Painter(new Reader(new Uint8Array()), { names: new Map(), off: new Set() }, true);
      (p as unknown as { marks: unknown[] }).marks = marks.map(([hidden, name]) => (name === null ? { hidden } : { hidden, name }));
      return {
        shown: (p as unknown as { shown(): boolean }).shown(),
        layer: (p as unknown as { layerNow(): string | undefined }).layerNow() ?? null,
      };
    }, 123, [marks]);
  }
}

const KINDS = ["pictures read in part (JBIG2 parts not decoded)", "unreadable text", "unreadable streams", "pictures"];

async function skipCases(seeds: number): Promise<void> {
  for (let seed = 1; seed <= seeds; seed++) {
    const r = rng(seed * 2654435761);
    const kinds = Array.from({ length: Math.floor(r() * 6) }, () => [pick(r, KINDS), 1 + Math.floor(r() * 3)] as [string, number]);
    const t3 = Array.from({ length: Math.floor(r() * 4) }, () => pick(r, KINDS));
    await check(`skip ${seed}`, () => {
      const p = new Painter(new Reader(new Uint8Array()), { names: new Map(), off: new Set() }, true);
      const q = p as unknown as { skip(k: string, n: number): void; skipType3(k: string): void };
      for (const [k, n] of kinds) q.skip(k, n);
      for (const k of t3) q.skipType3(k);
      return {
        skipped: Object.entries(p.skipped),
        type3Skipped: Object.entries(p.type3Skipped),
        type3Glyphs: p.type3Glyphs,
      };
    }, 124, [kinds, t3]);
  }
}

await ocCases(120);
await alphaCases(300);
await markCases(300);
await skipCases(200);

console.log(`${cases} cases, ${compared} compared, ${handed} handed to the TypeScript, ${failures} failures`);
if (failures > 0) process.exit(1);
