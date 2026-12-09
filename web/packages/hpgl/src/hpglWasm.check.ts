// Checks hpgl.wasm (the Rust in ../rust) against read.ts: the same drawing, the same command stream and the same error, to
// the bit. Run from web/:
//   npx tsx packages/hpgl/src/hpglWasm.check.ts </dev/null
// On the package's own check inputs, on thousands of made-up plot files (every command, PE with its encoding, labels
// with DT, escapes, PJL, unknown letters, huge parameters, and the same files cut short and with bytes changed), on the
// public samples (~/Desktop/openvwx-scratch/version-samples/hpgl, recursively, and cut and changed), on a long PE run, and
// on a big file, timed alone for each. HPGL_WASM_ROUNDS sets how many rounds of made-up files (default 1). Routing:
// after `wasm.use(null)`, index.ts's functions give read.ts's. `npx tsx scripts/rust.ts check` makes sure hpgl.wasm was
// built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { hpglCommands as hpglCommandsTs, parseHpgl as parseHpglTs } from "./read.ts";
import { hpglCommands, parseHpgl } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../hpgl.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `hpgl.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The drawing without its hiddenLayers Set, which the module does not give (index.ts adds it, empty, to both). */
type Drawing = Record<string, unknown>;
function plain(d: Drawing): Drawing {
  const { hiddenLayers: _h, ...rest } = d;
  return rest;
}

/** read.ts's drawing or error, and the module's: a trap is a failure, not a fallback. */
function both(file: Uint8Array): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { value: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  const ts = run(() => {
    const d = parseHpglTs(file) as unknown as Drawing;
    if ((d.hiddenLayers as Set<string>).size !== 0) throw new Error("a hidden layer was read");
    return plain(d);
  });
  const rust = run(() => plain(wasm.strict(1, [file]) as Drawing));
  return { ts, rust };
}

let compared = 0;
let firstDiff = "";
/** What the comparisons reached, so a pass says what it covered: drawings read, errors given, shapes and skipped keys. */
const coverage = { drawings: 0, errors: 0, shapes: new Set<string>(), skipped: new Set<string>(), entities: 0 };

function compare(file: Uint8Array, what = ""): void {
  const { ts, rust } = both(file);
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}${what ? ` (${what})` : ""}\n     in ${JSON.stringify(new TextDecoder("latin1").decode(file.subarray(0, 300)))}`;
  const v = ts as { value?: Drawing; error?: string };
  if (v.error !== undefined) coverage.errors++;
  else if (v.value) {
    coverage.drawings++;
    const es = v.value.entities as { type: string; shape: { kind: string } }[];
    coverage.entities += es.length;
    for (const e of es) coverage.shapes.add(`${e.type}:${e.shape.kind}`);
    for (const k of Object.keys(v.value.skipped as object)) coverage.skipped.add(k);
  }
}

/** The command stream as read.ts gives it and as the module gives it. */
function compareCommands(file: Uint8Array): void {
  const ts = (() => {
    try {
      return hpglCommandsTs(file).map((c) => ({ name: c.name, body: Array.from(c.body) }));
    } catch (e) {
      return { error: (e as Error).message };
    }
  })();
  const rust = (() => {
    try {
      return (wasm.strict(0, [file]) as { name: string; body: Uint8Array }[]).map((c) => ({ name: c.name, body: Array.from(c.body) }));
    } catch (e) {
      return { error: (e as Error).message };
    }
  })();
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `commands: ${d}`;
}

const raw = (...parts: (string | number)[]): Uint8Array => {
  const out: number[] = [];
  for (const p of parts) {
    if (typeof p === "number") out.push(p);
    else for (let k = 0; k < p.length; k++) out.push(p.charCodeAt(k) & 0xff);
  }
  return Uint8Array.from(out);
};

// ---- the package's own check inputs (hpgl.check.ts) ------------------------------------------------------------------

const OWN: Uint8Array[] = [
  raw("IN;SP1;PU100,200;PD300,200,300,400;PU;"),
  raw("in;sp2;pu 10 20 ;pd30,20 ;"),
  raw("IN;SP1;PU10-20;PD10,+5;"),
  raw("IN;SP1;PU0,0;PR;PD10,0,0,10;PA;PU;"),
  raw("IN;SP2;PU0,0;PD10,0;SP3;PU0,0;PD0,10;SP9;PU5,0;PD5,5;PU;"),
  raw("IN;PC2,100,0,0;SP2;PU0,0;PD10,0;PC3,0,235,235;SP3;PU0,0;PD5,0;"),
  raw("IN;PW0.3,2;SP1;PU0,0;PD10,0;SP2;PU0,0;PD0,10;"),
  raw("IN;PW0.5;SP1;PU0,0;PD10,0;"),
  raw("IN;SP1;PU1000,1000;CI500;PD0,0;"),
  raw("IN;SP1;PU100,0;PD;AA0,0,90;PD0,0;"),
  raw("IN;SP1;PU200,200;PD;AR-100,0,180;"),
  raw("IN;SP1;DT@;PU0,0;LBHI@;"),
  raw("IN;SP1;PU0,0;PE7if;"),
  raw("IN;SP1;PU0,0;PM0;PD100,0;PD100,100;PD0,100;PM2;FP;"),
  raw("IN;SP1;PM0;PU0,0;PD100,0;PD100,100;PU200,200;PD300,200;PD300,300;PM2;EP;"),
  raw("IN;SP1;PU50,50;EA150,100;ER5,5;RA10,10;"),
  raw("IN;SP1;PU100,100;WG50,0,90;"),
  raw("IN;IP0,0,10400,7650;SC0,1000,0,500;SP1;PU0,0;PD1000,500;"),
  raw("IN;SC0,1000,0,500,1;SP1;PU0,0;PD1000,500;"),
  raw("IN;SC0,100,0,50;SP1;PU100,0;PD;AA0,0,90;"),
  raw("IN;RO90;SP1;PU100,0;PD200,0;"),
  raw("IN;SP1;IW0,0,100,100;PU0,0;PD200,0;"),
  raw("IN;SP1;IW0,0,100,100;PU1000,1000;CI5;"),
  raw("IN;SP1;LT2,1;PU0,0;PD10,0;LT;PU0,5;PD10,5;"),
  raw("IN;SP1;PU0,0;PD10,0;PG;PD0,0;PD0,10;"),
  raw("IN;BP;NR;TR;MC;PP;QQ;SP1;PU0,0;PD1,1;"),
  raw("hello world, this is not a plot file at all"),
  raw("IN;SP1;PU5,5;PR;DF;PD10,0;"),
  raw("IN;SP1;PU1,2,3;PD;AA;CI;LB\x03PE;EP;FP;SC1,2;IP;ES1,2,3;FT;WG;XX99;PM9;"),
  raw("IN;SP1;PU100,100;DI0,1;SI0.2,0.3;LBHELLO", 3, ";PA0,0;"),
  raw("IN;SP1;PU0,0;SR0.84,1.8;LBA", 3, ";IP0,0,1000,2000;SR;LBB", 3, ";"),
  raw("IN;SP1;PU0,0;PE", 0xc9, 0xc6, ";"),
  raw("IN;SP1;PU0,0;PE", 0x47, 0xc2, 0xc9, ";"),
  raw("IN;SP1;PU20,20;PE=", 0xc9, 0xc6, ";"),
  raw("IN;SP1;PU0,0;PE>", 0xc3, 0xe7, 0xcc, ";"),
  raw("IN;PE:", 0xc3, 0xc9, 0xc6, ";"),
  raw("IN;SP1;PE<", 0xc9, 0xc6, 0xc9, 0xc6, ";"),
  raw("\x1b%-12345X@PJL ENTER LANGUAGE=HPGL2\r\n\x1b%1BIN;SP1;PU0,0;PD10,10;\x1b%0A\x1bE"),
];
for (const [i, f] of OWN.entries()) {
  compare(f, `own ${i}`);
  compareCommands(f);
}
check(!firstDiff, `the package's own inputs read the same (${OWN.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- long PE runs, past V8's argument limit (read.ts used to spread them into push) ----------------------------------

{
  // 300,000 one-byte values in base 64 (191..254 is a terminator: each is one value), as pairs of 150,000 points
  const head = raw("IN;SP1;PU0,0;PE");
  const long = new Uint8Array(head.length + 300000 + 1);
  long.set(head, 0);
  for (let k = 0; k < 300000; k++) long[head.length + k] = 191 + (k % 60);
  long[long.length - 1] = 59;
  const t0 = performance.now();
  const d = parseHpglTs(long);
  const n = d.entities.length;
  check(n >= 1 && (d.entities[0].shape as unknown as { points: unknown[] }).points.length > 100000, `a PE run of 150,000 points reads (${n} entity, ${(performance.now() - t0).toFixed(0)} ms)`);
  compare(long, "long PE");
  check(!firstDiff, `the long PE run reads the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- made-up files ------------------------------------------------------------------------------------------------------

let seed = 9901;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

const NAMES = [
  "IN", "IN", "DF", "SP", "SP", "NP", "PU", "PU", "PD", "PD", "PA", "PR", "PE", "PE", "CI", "AA", "AR", "AT", "RT", "BZ", "BR",
  "CT", "EA", "ER", "EW", "EP", "FP", "FT", "LB", "LB", "LT", "PW", "WU", "PC", "SC", "SC", "IP", "IR", "IW", "RO", "PG", "RP",
  "BP", "NR", "TR", "MC", "PP", "PS", "SI", "SR", "DI", "DR", "LO", "LO", "ES", "SL", "SM", "CA", "WG", "RA", "RR", "PM", "PM",
  "DT", "CS", "RF", "OA", "OC", "CO", "EC", "ZZ", "XX", "P", "x", "pu", "pd", "Pa", "in", "", "EW", "WG",
];
const PARAMS = [
  "0", "1", "2", "3", "4", "5", "-1", "-2", "90", "180", "270", "360", "100", "0.5", "-0.25", "1000", "1e3", "+7", "99999999999999999999",
  "0.0000001", "10400", "7650", "400", "200.5", "-0", ".5", "5.", "1.2.3", "0,0", "1,2,3", "A", "", " ", "x", "9".repeat(400),
  "100000000000", "5000", "720", "0.1", "45", "1000000",
];

function num(): string {
  return rand() < 0.6 ? String(int(2000) - 500) : pick(PARAMS);
}

function params(): string {
  const n = int(7);
  const sep = pick([",", ",", " ", "", ", "]);
  const parts: string[] = [];
  for (let k = 0; k < n; k++) parts.push(rand() < 0.85 ? num() : pick(PARAMS));
  return parts.join(sep);
}

/** PE's bytes: groups of digits, terminators, and the control characters the encoding uses. */
function peBytes(): number[] {
  const out: number[] = [];
  const n = int(40);
  for (let k = 0; k < n; k++) {
    const r = rand();
    if (r < 0.55) out.push(63 + int(64));
    else if (r < 0.85) out.push(191 + int(40));
    else if (r < 0.9) out.push(95 + int(32));
    else if (r < 0.94) out.push(pick([58, 60, 62, 61, 55]));
    else if (r < 0.97) out.push(int(63));
    else out.push(127 + int(128));
  }
  return out;
}

function madeUp(): Uint8Array {
  const parts: number[] = [];
  const text = (s: string): void => {
    for (let k = 0; k < s.length; k++) parts.push(s.charCodeAt(k) & 0xff);
  };
  if (rand() < 0.8) text("IN;");
  const n = 1 + int(25);
  for (let k = 0; k < n; k++) {
    const r = rand();
    if (r < 0.06) {
      text(pick(["\x1b%-1B", "\x1b%0A", "\x1bE", "\x1b.I81;;17:", "\x1b&l1O", "\x1b%1BIN;", "\x1b%", "\x1b", "\x1b(s1P"]));
    } else if (r < 0.08) {
      text(pick(["@PJL ENTER LANGUAGE=HPGL2\r\n", "@PJL X\n", "@PJL"]));
    } else if (r < 0.14) {
      const name = pick(NAMES);
      text(`${name}`);
      text(pick(["", "", ";"]));
    } else if (r < 0.2) {
      text("PE");
      for (const b of peBytes()) parts.push(b);
      text(pick([";", ";", ""]));
    } else if (r < 0.24) {
      text(pick(["LB", "lb"]));
      text(pick(["HELLO", "ABCé", "", "x".repeat(int(20)), "ÿ\u0080", "\n"]));
      parts.push(pick([3, 3, 3, 64, 59, 10, 13, 0]));
    } else if (r < 0.26) {
      text(pick(["DT", "DT@", "DT ", "DT!", "DTÿ"]));
      text(";");
    } else if (r < 0.28) {
      text(pick(["AA", "AR", "EW", "WG"]));
      text(`${num()},${num()},${pick(["90", "360", "-45", "1e400", "1000000000", "0", "1"])}${pick(["", ",5", ",0.5", ",100000"])};`);
    } else {
      text(pick(NAMES));
      text(params());
      text(pick([";", ";", ";", "", "\r\n", " ;"]));
    }
  }
  const r = rand();
  let file = Uint8Array.from(parts);
  if (r < 0.12) file = file.subarray(0, int(file.length + 1));
  else if (r < 0.18 && file.length) {
    file = file.slice();
    file[int(file.length)] = int(256);
  } else if (r < 0.2) {
    file = Uint8Array.from([...file.subarray(0, int(file.length + 1)), ...raw("\x1bE")]);
  }
  return file;
}

const rounds = Number(process.env.HPGL_WASM_ROUNDS ?? 1);
const MADE = 3000 * rounds;
let madeCount = 0;
for (let k = 0; k < MADE; k++) {
  const f = madeUp();
  compare(f, `made-up ${k}`);
  if (k % 10 === 0) compareCommands(f);
  madeCount++;
}
check(!firstDiff, `${madeCount.toLocaleString("en")} made-up plot files, whole, cut and changed, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// the same files, cut and changed, every few bytes: the reader's own errors and the runaway guards
for (let k = 0; k < 400 * rounds; k++) {
  const f = madeUp();
  for (let c = 0; c < 6; c++) {
    const cut = f.subarray(0, int(f.length + 1));
    compare(cut, `cut ${k}`);
    const changed = f.slice();
    if (changed.length) changed[int(changed.length)] = pick([0, 27, 59, 63, 64, 95, 191, 255, 46, 45]);
    compare(changed, `changed ${k}`);
  }
}
check(!firstDiff, `those files cut at six points and changed at six, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the public samples ----------------------------------------------------------------------------------------------

const samples = process.env.HPGL_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/hpgl`;
const sampleFiles: string[] = [];
if (existsSync(samples)) {
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (!name.startsWith(".") && name !== "SOURCES.tsv") sampleFiles.push(p);
    }
  };
  walk(samples);
}
let sampleBytes = 0;
for (const p of sampleFiles) {
  const f = new Uint8Array(readFileSync(p));
  sampleBytes += f.length;
  compare(f, p);
  compareCommands(f);
  for (let c = 0; c < 3; c++) {
    compare(f.subarray(0, int(f.length + 1)), `${p} cut`);
    const changed = f.slice();
    changed[int(changed.length)] = int(256);
    compare(changed, `${p} changed`);
  }
}
check(!firstDiff, `${sampleFiles.length} public samples (${sampleBytes.toLocaleString("en")} bytes), whole, cut and changed, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
if (!sampleFiles.length) console.log("note: no samples found at " + samples);

// ---- a big file, timed, each alone ---------------------------------------------------------------------------------------

{
  // a sample's body repeated: its own IN resets the plotter each time, so the copies read as one long file
  const big = sampleFiles.find((p) => p.endsWith("GB01_Stahlbau.plt"));
  const base = big ? new Uint8Array(readFileSync(big)) : madeUp();
  const copies = big ? 12 : 1;
  const file = new Uint8Array(base.length * copies);
  for (let c = 0; c < copies; c++) file.set(base, c * base.length);
  let t0 = performance.now();
  let ts: unknown = parseHpglTs(file);
  const tsMs = performance.now() - t0;
  const tsEntities = (ts as { entities: unknown[] }).entities.length;
  ts = null;
  t0 = performance.now();
  let rust: unknown = wasm.strict(1, [file]);
  const rustMs = performance.now() - t0;
  const rustEntities = (rust as { entities: unknown[] }).entities.length;
  rust = null;
  console.log(`     big file ${file.length.toLocaleString("en")} bytes, ${tsEntities.toLocaleString("en")} entities: read.ts ${tsMs.toFixed(0)} ms, hpgl.wasm ${rustMs.toFixed(0)} ms`);
  check(rustEntities === tsEntities, `the big file gives as many entities (${rustEntities})`);
  // the same file compared in full, the drawing held once at a time
  const { ts: a, rust: b } = both(file);
  const d = differ(b, a);
  check(!d, `the big file reads the same${d ? `: ${d}` : ""}`);
}

// ---- routing ------------------------------------------------------------------------------------------------------------

{
  const file = raw("IN;SP1;PU0,0;PD10,10;LBHI;PE>", 0x41, ";");
  await wasm.use(null);
  check(!wasm.inUse(), "wasm.use(null) puts the module out of use");
  const routed = parseHpgl(file);
  const tsOut = parseHpglTs(file);
  check(!differ(plain(routed as unknown as Drawing), plain(tsOut as unknown as Drawing)) && routed.hiddenLayers.size === 0, "with no module, index.ts's parseHpgl gives read.ts's drawing");
  const cmds = hpglCommands(file).map((c) => c.name);
  check(JSON.stringify(cmds) === JSON.stringify(hpglCommandsTs(file).map((c) => c.name)), "with no module, index.ts's hpglCommands gives read.ts's commands");
  await wasm.use(bytes);
  const again = parseHpgl(file);
  check(!differ(plain(again as unknown as Drawing), plain(tsOut as unknown as Drawing)) && again.hiddenLayers.size === 0, "with the module, index.ts's parseHpgl gives the same drawing");
}

console.log(
  `coverage: ${coverage.drawings.toLocaleString("en")} drawings (${coverage.entities.toLocaleString("en")} entities) and ${coverage.errors.toLocaleString("en")} refusals; ` +
    `${coverage.shapes.size} type:shape pairs (${[...coverage.shapes].sort().join(" ")}); ${coverage.skipped.size} skipped keys`,
);
console.log(`${compared.toLocaleString("en")} comparisons`);
if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all ok");
