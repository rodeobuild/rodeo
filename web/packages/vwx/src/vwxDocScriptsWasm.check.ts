// Checks doc_scripts.rs (op 1164: documentScripts on a held drawing) against docScripts.ts, deep-equal to the bit and in
// key order: on every public sample (the Vectorworks samples, vwx-rosetta and the public Ladybug corpus, two of whose
// drawings keep a script in a script palette), and on seeded mutations of those two: script texts rewritten (ASCII,
// UTF-8, a byte-order mark, bytes that are not UTF-8, a NUL, nothing), their length fields off by one, records cut short,
// scripts and palettes copied, name indexes and types changed. Where the TypeScript throws, the module must hand the
// read back. Then the time of both sides, first call (fresh process, the module's index built or not) and warm: the
// module is not routed (see RUST-COVERAGE.md). Run from web/:
// node --expose-gc --import tsx packages/vwx/src/vwxDocScriptsWasm.check.ts </dev/null
// (VWX_SAMPLES as vwxMarionetteWasm.check.ts; VWX_CORPUS, default ~/Desktop/openvwx-scratch/vwp2/corpus; VWX_ROUNDS
// mutations a drawing, default 60.)

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { setU16, setU64 } from "./bytes.ts";
import { documentScripts, scriptsHere } from "./docScripts.ts";
import type { Model } from "./model.ts";
import { drawingOf, modelOf, rng, type Drawing } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const SAMPLES = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const CORPUS = process.env.VWX_CORPUS ?? join(homedir(), "Desktop/openvwx-scratch/vwp2/corpus");
const ROUNDS = Number(process.env.VWX_ROUNDS ?? 60);
const OP = 1164;
const SCRIPT = 49;
const PALETTE = 51;

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { drawings: 0, scripts: 0, tsThrew: 0 };

const tsRead = (m: Model): unknown => {
  try {
    return { value: JSON.parse(JSON.stringify(scriptsHere(m))) };
  } catch (e) {
    return { error: (e as Error).message };
  }
};

function compare(label: string, model: Model): void {
  const held = model.heldMirror();
  if (!held) {
    fail(`${label}: the drawing was not held`);
    return;
  }
  counts.drawings++;
  const want = tsRead(model) as { value?: { text: string }[]; error?: string };
  let got: unknown;
  try {
    got = wasm.strict(OP, [held.id]);
  } catch (e) {
    if (e instanceof HandedToTypeScript && want.error !== undefined) counts.tsThrew++;
    else fail(`${label}: the module ${e instanceof HandedToTypeScript ? "handed back" : "threw"} (${(e as Error).message}) where the TypeScript ${want.error ? "threw too" : "answers"}`);
    model.dropMirror();
    return;
  }
  model.dropMirror();
  if (want.error !== undefined) {
    fail(`${label}: the TypeScript threw (${want.error}), the module answered`);
    return;
  }
  counts.scripts += want.value!.length;
  const d = differ(got, documentScripts(model)) || differ(JSON.parse(JSON.stringify(got)), want.value);
  if (d) fail(`${label}: ${d}`);
}

const walk = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort().flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : /\.vwx$/i.test(n) ? [join(dir, n)] : []));
  } catch {
    console.log(`(no public samples in ${dir})`);
    return [];
  }
};

// ---- every public drawing ------------------------------------------------------------------------------------------

const withScripts: [string, Drawing, string][] = [];
for (const f of [...walk(SAMPLES), ...walk(join(SAMPLES, "../vwx-rosetta")), ...walk(CORPUS)]) {
  let d: Drawing;
  let m: Model;
  try {
    d = drawingOf(new Uint8Array(readFileSync(f)));
    m = modelOf(d);
  } catch {
    continue;
  }
  const label = f.split("/").slice(-2).join("/");
  const before = counts.scripts;
  compare(label, m);
  if (counts.scripts > before && withScripts.length < 2) withScripts.push([label, d, f]);
}
console.log(`public drawings: ${counts.drawings} compared, ${counts.scripts} scripts`);
if (!withScripts.length) console.log("(no public drawing keeps a script: the mutations are skipped)");

// ---- mutations -----------------------------------------------------------------------------------------------------

const enc = new TextEncoder();
const TEXTS: (number[] | string)[] = [
  "print('hi')\n", "", "名前\nvs.Message('é')\n", "a\u0000b", "\r\n\r\n", "🙂 emoji", "x".repeat(5000),
  [0xef, 0xbb, 0xbf, 0x61, 0x62], [0xef, 0xbb, 0xbf], [0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61], [0xff, 0x61], [0xc0, 0x80],
  [0xed, 0xa0, 0x80], [0xe2, 0x82], [0x61, 0xf4, 0x90, 0x80, 0x80], [0xf0, 0x9f, 0x99, 0x82], [0x80], [0x61, 0x00],
];

function scriptBytes(template: Uint8Array, text: number[] | string, lengthOff: number): Uint8Array {
  const body = typeof text === "string" ? enc.encode(text) : Uint8Array.from(text);
  const out = new Uint8Array(0x59 + body.length);
  out.set(template.subarray(0, 0x59));
  out.set(body, 0x59);
  setU64(out, 0, BigInt(out.length));
  setU64(out, 0x50, BigInt(Math.max(0, out.length - 0x58 + lengthOff)));
  return out;
}

for (const [label, d] of withScripts) {
  const base = modelOf(d);
  const palettes = base.classList!.children.filter((c) => c.type === PALETTE);
  const scripts = palettes.flatMap((p) => p.children.filter((c) => c.type === SCRIPT));
  const nameIndexes = [...base.names.keys()];
  const rnd = rng(0xd0c + label.length);
  for (let k = 0; k < ROUNDS; k++) {
    let records = d.records.slice();
    const what: string[] = [];
    const changes = 1 + Math.floor(rnd() * 3);
    for (let c = 0; c < changes; c++) {
      const kind = Math.floor(rnd() * 7);
      const s = scripts[Math.floor(rnd() * scripts.length)]!;
      const p = palettes[Math.floor(rnd() * palettes.length)]!;
      if (kind === 0) {
        const t = TEXTS[Math.floor(rnd() * TEXTS.length)]!;
        const off = rnd() < 0.8 ? 0 : rnd() < 0.5 ? 1 : -1;
        records[s.index] = scriptBytes(s.data, t, off);
        what.push(`script text ${JSON.stringify(t).slice(0, 30)}, length ${off}`);
      } else if (kind === 1) {
        // cut short: to the text's start, just past it, or inside the length field
        const n = [0x59, 0x5a, 0x58, 0x54][Math.floor(rnd() * 4)]!;
        const cut = records[s.index]!.slice(0, n);
        setU64(cut, 0, BigInt(n));
        if (n >= 0x58 && rnd() < 0.5) setU64(cut, 0x50, BigInt(n - 0x58));
        records[s.index] = cut;
        what.push(`script cut to ${n}`);
      } else if (kind === 2 || kind === 3) {
        // a script or a whole palette copied after itself, with a fresh GUID
        const from = kind === 2 ? s.index : p.index;
        let end = from + 1;
        if (kind === 3) while (end < records.length && base.recs[end] && isUnder(base.recs[end]!, p)) end++;
        const copy = records.slice(from, end).map((r) => {
          const x = r.slice();
          for (let b = 0x38; b < 0x48 && b < x.length; b++) x[b] = Math.floor(rnd() * 256);
          return x;
        });
        records = [...records.slice(0, end), ...copy, ...records.slice(end)];
        what.push(kind === 2 ? "script copied" : "palette copied");
        break; // the indexes above no longer hold
      } else if (kind === 4) {
        const r = rnd() < 0.5 ? s : p;
        const x = records[r.index]!.slice();
        const v = rnd() < 0.7 ? nameIndexes[Math.floor(rnd() * nameIndexes.length)]! : 0xfff0 + Math.floor(rnd() * 15);
        setU16(x, 0x1a, v);
        records[r.index] = x;
        what.push(`${r === s ? "script" : "palette"} name index ${v}`);
      } else if (kind === 5) {
        const r = rnd() < 0.5 ? s : p;
        const x = records[r.index]!.slice();
        x[0x19] = [SCRIPT, PALETTE, 48, 43, 50][Math.floor(rnd() * 5)]!;
        records[r.index] = x;
        what.push(`${r === s ? "script" : "palette"} type ${x[0x19]}`);
      } else {
        // the flag byte, which nothing reads
        const x = records[s.index]!.slice();
        if (x.length > 0x58) x[0x58] = Math.floor(rnd() * 256);
        records[s.index] = x;
        what.push("flag byte");
      }
    }
    let m: Model;
    try {
      m = modelOf(d, records);
    } catch {
      continue;
    }
    compare(`${label} mutation ${k} (${what.join("; ")})`, m);
  }
}

function isUnder(r: { parent: unknown }, p: unknown): boolean {
  for (let x = r.parent as { parent: unknown } | null; x; x = x.parent as { parent: unknown } | null) if (x === p) return true;
  return false;
}

console.log(`${counts.drawings} drawings compared, ${counts.scripts} scripts; handed back where the TypeScript threw: ${counts.tsThrew}`);

// ---- time: why the module is not routed -----------------------------------------------------------------------------

if (withScripts.length) {
  const [label, d, path] = withScripts[0]!;
  const SCRATCH = mkdtempSync(join(tmpdir(), "vwx-docscripts-"));
  const here = fileURLToPath(new URL(".", import.meta.url));
  const child = join(SCRATCH, "child.ts");
  writeFileSync(
    child,
    `
import { readFileSync } from "node:fs";
import { wasm } from ${JSON.stringify(join(here, "wasm.ts"))};
import { documentScripts } from ${JSON.stringify(join(here, "docScripts.ts"))};
import { drawingOf, modelOf } from ${JSON.stringify(join(here, "vwxMarionette.fixtures.ts"))};
const [side, file, modulePath] = process.argv.slice(2);
const model = modelOf(drawingOf(new Uint8Array(readFileSync(file))));
let held = null;
if (side !== "ts") {
  await wasm.use(await WebAssembly.compile(readFileSync(modulePath)));
  held = model.heldMirror();
  if (side === "built") wasm.call(1106, [held.id, ["x"]]);
}
globalThis.gc();
const s = performance.now();
if (held) wasm.call(${OP}, [held.id]);
else documentScripts(model);
console.log(JSON.stringify({ ms: performance.now() - s }));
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
  const first = (side: string): number => {
    const t: number[] = [];
    for (let k = 0; k < 3; k++) t.push((JSON.parse(execFileSync(process.execPath, ["--expose-gc", ...args, side, path, MODULE_PATH], { encoding: "utf8" }).trim().split("\n").pop()!) as { ms: number }).ms);
    return t.sort((a, b) => a - b)[1]!;
  };
  const warm = (f: () => unknown): number => {
    let best = Infinity;
    for (let round = 0; round < 3; round++) {
      let calls = 0;
      const s = performance.now();
      do {
        f();
        calls++;
      } while (performance.now() - s < 20);
      best = Math.min(best, (performance.now() - s) / calls);
    }
    return best;
  };
  const m = modelOf(d);
  const held = m.heldMirror()!;
  const modWarm = warm(() => wasm.strict(OP, [held.id]));
  m.dropMirror();
  const tsWarm = warm(() => scriptsHere(m));
  console.log(`${label}: TypeScript first ${first("ts").toFixed(3)} ms, warm ${tsWarm.toFixed(4)}; module first ${first("cold").toFixed(3)} (index cold) / ${first("built").toFixed(3)} (built), warm ${modWarm.toFixed(4)}`);
  rmSync(SCRATCH, { recursive: true, force: true });
}

for (const s of shown) console.log(`FAIL ${s}`);
console.log(failures ? `vwxDocScriptsWasm: ${failures} failures` : "vwxDocScriptsWasm: all match");
if (failures) process.exit(1);
