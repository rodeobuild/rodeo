// Checks clipboard.rs (ops 1167 and 1168: expandClipboard's held parts found and records put back) and edit_solids.rs's
// clipboardHolds (op 904) against edit.ts, to the bit: on copies of every top-level object of every public sample opened
// as the app opens a big drawing (parts held in the file, down to 128 bytes so that small drawings have many, and at the
// app's 64 KB), the copies put back compared text for text; and on seeded mutations of those copies (base64 damaged, cut,
// spaced or unpadded; tokens naming no entry or the wrong length; section directories moved; records cut). Where the
// TypeScript throws, the module must hand the read back and the TypeScript's error is the one seen. expandClipboard is
// compared with its put-back strict (1168 must answer every record) and as routed. Then the time of both sides in fresh
// processes, which fails when the routed expandClipboard is slower on a copy holding parts (see RUST-COVERAGE.md). Run
// from web/:
// node --expose-gc --import tsx packages/vwx/src/vwxClipboardWasm.check.ts </dev/null
// (VWX_SAMPLES as vwxMarionetteWasm.check.ts; VWX_ROUNDS mutations a copy, default 40.)

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { bytesSource, readContainerStream } from "./container.ts";
import { clipboardFlat, clipboardHolds, expandClipboard, fromBase64, Session, toBase64 } from "./edit.ts";
import { anyHeld, heldPart } from "./held.ts";
import type { ClipboardData } from "./types.ts";
import { Model } from "./model.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const SAMPLES = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const ROUNDS = Number(process.env.VWX_ROUNDS ?? 40);
const { expandHere, expandStrict } = clipboardFlat;

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { copies: 0, records: 0, heldRecords: 0, mutations: 0, tsThrew: 0, holds: 0 };

type Side = { value: unknown } | { error: string };
async function settle(f: () => unknown): Promise<Side> {
  try {
    return { value: await f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

async function compare(label: string, data: ClipboardData): Promise<void> {
  // clipboardHolds
  const texts = data.records.map((r) => r.data);
  const holds = await settle(() => clipboardHolds(data));
  let holds904: Side;
  try {
    holds904 = { value: wasm.strict(904, [texts]) };
  } catch (e) {
    holds904 = e instanceof HandedToTypeScript ? { error: "handed" } : { error: `module: ${(e as Error).message}` };
  }
  if ("value" in holds && holds.value) counts.holds++;
  if ("value" in holds !== "value" in holds904 || ("value" in holds && holds.value !== (holds904 as { value: unknown }).value)) {
    // op 904 reports base64 damage as its own error, which wasm.call turns into the TypeScript's: both throw
    if (!("error" in holds && "error" in holds904)) fail(`${label}: clipboardHolds ${JSON.stringify(holds)}, op 904 ${JSON.stringify(holds904)}`);
  }
  // op 1167: the held parts, record by record (null when none holds one)
  const parts = await settle(() => {
    const records = texts.map(fromBase64);
    if (!anyHeld(records)) return null;
    return records.map((d) => {
      const p = heldPart(d);
      return p ? [p.at, p.ref.table, p.ref.index, p.ref.length, p.ref.mime] : null;
    });
  });
  let parts1167: Side;
  try {
    parts1167 = { value: wasm.strict(1167, [texts]) };
  } catch (e) {
    parts1167 = e instanceof HandedToTypeScript ? { error: "handed" } : { error: `module: ${(e as Error).message}` };
  }
  if ("error" in parts) {
    if (!("error" in parts1167 && parts1167.error === "handed")) fail(`${label}: op 1167 answers ${JSON.stringify(parts1167).slice(0, 200)} where the TypeScript throws ${parts.error}`);
  } else if (!("value" in parts1167)) fail(`${label}: op 1167 ${parts1167.error} where the TypeScript answers`);
  else {
    const d = differ(parts1167.value, parts.value);
    if (d) fail(`${label}: op 1167 ${d.slice(0, 300)}`);
  }
  // expandClipboard: the TypeScript's, the module's put-back strict (a hand-off throws), and as routed
  const want = await settle(() => expandHere(data));
  for (const [how, f] of [["strict", expandStrict], ["routed", expandClipboard]] as const) {
    const got = await settle(() => f(data));
    if ("error" in want || "error" in got) {
      if (!("error" in want && "error" in got && want.error === got.error)) fail(`${label}: expandClipboard ${JSON.stringify(want).slice(0, 200)}, ${how} ${JSON.stringify(got).slice(0, 200)}`);
      else if (how === "strict") counts.tsThrew++;
      continue;
    }
    const a = want.value as ClipboardData;
    const b = got.value as ClipboardData;
    if ((a === data) !== (b === data)) fail(`${label}: one side gave the copy itself back (${how})`);
    const d = differ(b, a);
    if (d) fail(`${label} (${how}): ${d.slice(0, 300)}`);
  }
}

const walk = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : /\.vwx$/i.test(n) ? [join(dir, n)] : []));
  } catch {
    console.log(`(no public samples in ${dir})`);
    return [];
  }
};

/** Copies of every top-level object that copies, from the drawing opened with parts held. */
async function copiesOf(bytes: Uint8Array, holdMin: number): Promise<ClipboardData | null> {
  const opened = await readContainerStream(bytesSource(bytes), { hold: true, holdMin, slice: 64 << 10, ahead: 3 });
  const session = new Session(new Model(opened, "copy.vwx"));
  const ids: string[] = [];
  for (const l of session.doc.layers()) {
    for (const o of session.doc.objects(l.id)) {
      if (o.id.includes("/")) continue;
      try {
        session.copyObjects([o.id]);
        ids.push(o.id);
      } catch {
        // not copyable alone
      }
    }
  }
  return ids.length ? session.copyObjects(ids) : null;
}

const copies: [string, ClipboardData][] = [];
let most: { file: string; records: number; data: ClipboardData } | undefined;
let fewest: typeof most;
let manyParts: { file: string; records: number; data: ClipboardData; held: number } | undefined;
let none: typeof most;
for (const f of [...walk(SAMPLES), ...walk(join(SAMPLES, "../vwx-rosetta"))]) {
  if (statSync(f).size > 80 << 20) continue;
  const bytes = new Uint8Array(readFileSync(f));
  const label = f.split("version-samples/").pop()!;
  for (const holdMin of [128, 64 << 10]) {
    let data: ClipboardData | null;
    try {
      data = await copiesOf(bytes, holdMin);
    } catch {
      continue;
    }
    if (!data) continue;
    counts.copies++;
    counts.records += data.records.length;
    const parts = wasm.call(1167, [data.records.map((r) => r.data)]);
    if (Array.isArray(parts)) counts.heldRecords += parts.filter(Boolean).length;
    await compare(`${label} (held from ${holdMin} bytes)`, data);
    if (Array.isArray(parts) && copies.length < 12) copies.push([`${label} (held from ${holdMin} bytes)`, data]);
    // for the timing, as the app holds parts (from 64 KB): the copies of most records, of fewest and of most parts that hold one, and of most records that hold none
    if (holdMin === 64 << 10 && Array.isArray(parts)) {
      if (!most || data.records.length > most.records) most = { file: f, records: data.records.length, data };
      if (!fewest || data.records.length < fewest.records) fewest = { file: f, records: data.records.length, data };
      if (!manyParts || parts.filter(Boolean).length > manyParts.held) manyParts = { file: f, records: data.records.length, data, held: parts.filter(Boolean).length };
    }
    if (holdMin === 64 << 10 && parts === null && (!none || data.records.length > none.records)) none = { file: f, records: data.records.length, data };
  }
}
console.log(`${counts.copies} copies of public samples, ${counts.records} records, ${counts.heldRecords} of them holding parts`);

// ---- mutations -----------------------------------------------------------------------------------------------------

const rnd = rng(0xc11b);
for (const [label, data] of copies) {
  const held = (wasm.call(1167, [data.records.map((r) => r.data)]) as (number[] | null)[]).flatMap((p, i) => (p ? [i] : []));
  for (let k = 0; k < ROUNDS; k++) {
    const records = data.records.slice();
    const what: string[] = [];
    for (let c = 0; c < 1 + Math.floor(rnd() * 2); c++) {
      const i = rnd() < 0.8 && held.length ? held[Math.floor(rnd() * held.length)]! : Math.floor(rnd() * records.length);
      const r = records[i]!;
      const kind = Math.floor(rnd() * 9);
      let text = r.data;
      if (kind === 0) {
        const at = Math.floor(rnd() * text.length);
        text = text.slice(0, at) + ["!", "=", "-", "é", "A"][Math.floor(rnd() * 5)] + text.slice(at + 1);
        what.push("base64 damaged");
      } else if (kind === 1) {
        text = text.replace(/=+$/, "");
        what.push("unpadded");
      } else if (kind === 2) {
        const at = Math.floor(rnd() * text.length);
        text = `${text.slice(0, at)} \n\t${text.slice(at)}`;
        what.push("spaced");
      } else if (kind === 3) {
        text = text.slice(0, Math.floor(rnd() * text.length));
        what.push("cut");
      } else {
        // the record's bytes changed (from the copy as made): a token's table, index or length, a section offset, the size
        text = data.records[i]!.data;
        const d = fromBase64(text);
        const dv = new DataView(d.buffer);
        const parts = wasm.call(1167, [[text]]) as (number[] | null)[] | null;
        const at = parts?.[0]?.[0] ?? -1;
        if (kind === 4 && at >= 0) dv.setUint32(at + 12, dv.getUint32(at + 12, true) + 1 + Math.floor(rnd() * 3), true);
        else if (kind === 5 && at >= 0) dv.setUint32(at + 16, dv.getUint32(at + 16, true) + (rnd() < 0.5 ? 1 : -1), true);
        else if (kind === 6 && at >= 0) dv.setUint32(at + 8, Math.floor(rnd() * 2 ** 32), true);
        else if (kind === 7 && d.length > 0x60) {
          const slot = 0x5a + 6 * Math.floor(rnd() * 16) + 2;
          if (slot + 4 <= d.length) dv.setUint32(slot, Math.floor(rnd() * (rnd() < 0.5 ? 0x100 : 2 ** 32)), true);
        } else if (d.length > 8) dv.setBigUint64(0, BigInt(Math.floor(rnd() * d.length * 2)), true);
        text = toBase64(d);
        what.push(["entry index", "entry length", "table", "section offset", "size"][kind - 4]!);
      }
      records[i] = { ...r, data: text };
    }
    counts.mutations++;
    await compare(`${label} mutation ${k} (${what.join("; ")})`, { ...data, records });
  }
}
console.log(`${counts.copies} copies and ${counts.mutations} mutations compared (${counts.holds} holding parts); both threw, or the module handed back where the TypeScript threw: ${counts.tsThrew}`);

// ---- time: each side's first call in fresh processes (median of 3), warm best -----------------------------------

const SCRATCH = mkdtempSync(join(tmpdir(), "vwx-clipboard-"));
const here = fileURLToPath(new URL(".", import.meta.url));
const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
const child = join(SCRATCH, "child.ts");
writeFileSync(
  child,
  `
import { readFileSync } from "node:fs";
import { wasm } from ${JSON.stringify(join(here, "wasm.ts"))};
import { bytesSource, readContainerStream } from ${JSON.stringify(join(here, "container.ts"))};
import { clipboardFlat, clipboardHolds, expandClipboard, Session } from ${JSON.stringify(join(here, "edit.ts"))};
import { Model } from ${JSON.stringify(join(here, "model.ts"))};
const [side, what, file, modulePath] = process.argv.slice(2);
if (side === "module") await wasm.use(await WebAssembly.compile(readFileSync(modulePath)));
const opened = await readContainerStream(bytesSource(new Uint8Array(readFileSync(file))), { hold: true, slice: 64 << 10, ahead: 3 });
const session = new Session(new Model(opened, "copy.vwx"));
const ids = [];
for (const l of session.doc.layers()) for (const o of session.doc.objects(l.id)) {
  if (o.id.includes("/")) continue;
  try { session.copyObjects([o.id]); ids.push(o.id); } catch {}
}
const data = session.copyObjects(ids);
const texts = data.records.map((r) => r.data);
globalThis.gc();
const s = performance.now();
let out;
if (what === "holds") out = side === "module" ? wasm.strict(904, [texts]) : clipboardHolds(data);
else out = side === "module" ? await expandClipboard(data) : await clipboardFlat.expandHere(data);
const ms = performance.now() - s;
if (out === null) throw new Error("no answer");
console.log(JSON.stringify({ ms }));
`,
);
let args: string[];
try {
  const ESBUILD = "esbuild";
  const esbuild = (await import(ESBUILD)) as { buildSync(o: object): unknown };
  esbuild.buildSync({ entryPoints: [child], bundle: true, platform: "node", format: "esm", outfile: join(SCRATCH, "child.mjs"), tsconfig: fileURLToPath(new URL("../../../tsconfig.json", import.meta.url)), logLevel: "warning" });
  args = [join(SCRATCH, "child.mjs")];
} catch {
  args = ["--import", "tsx", child];
}
const first = (side: string, what: string, file: string): number => {
  const t: number[] = [];
  for (let k = 0; k < 3; k++) t.push((JSON.parse(execFileSync(process.execPath, ["--expose-gc", "--max-old-space-size=8000", ...args, side, what, file, MODULE_PATH], { encoding: "utf8" }).trim().split("\n").pop()!) as { ms: number }).ms);
  return t.sort((a, b) => a - b)[1]!;
};
const warm = async (f: () => unknown): Promise<number> => {
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    let calls = 0;
    const s = performance.now();
    do {
      await f();
      calls++;
    } while (performance.now() - s < 200);
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
};
const timings: string[] = [];
for (const pick of [most, fewest, manyParts, none]) {
  if (!pick) continue;
  const { file, records, data } = pick;
  const texts = data.records.map((r) => r.data);
  const kb = Math.round(texts.reduce((s, t) => s + t.length, 0) / 1024);
  const held = ((wasm.call(1167, [texts]) as unknown[] | null) ?? []).filter(Boolean).length;
  for (const what of ["holds", "expand"] as const) {
    const tsFirst = first("ts", what, file);
    const modFirst = first("module", what, file);
    const tsWarm = await warm(what === "holds" ? () => clipboardHolds(data) : () => expandHere(data));
    const modWarm = await warm(what === "holds" ? () => wasm.strict(904, [texts]) : () => expandStrict(data));
    const line = `${what === "holds" ? "clipboardHolds" : "expandClipboard"}, ${records} records (${kb} KB of text, ${held} holding parts): TypeScript first ${tsFirst.toFixed(2)} ms, warm ${tsWarm.toFixed(3)} ms; module first ${modFirst.toFixed(2)} ms, warm ${modWarm.toFixed(3)} ms`;
    // expandClipboard is routed: with parts held the module must win both; with none it runs the same code as the TypeScript
    if (what === "expand" && held && (modFirst >= tsFirst || modWarm >= tsWarm)) fail(`routed and slower: ${line}`);
    timings.push(line);
  }
}
rmSync(SCRATCH, { recursive: true, force: true });
for (const t of timings) console.log(t);

for (const s of shown) console.log(`FAIL ${s}`);
console.log(failures ? `vwxClipboardWasm: ${failures} failures` : "vwxClipboardWasm: all match");
if (failures) process.exit(1);
