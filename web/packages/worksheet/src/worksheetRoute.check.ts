// Times the routed functions of index.ts (parseDif, readSylk, windows1252, difText, sylkText) against their TypeScript,
// each size in fresh processes: the first call (the median of FIRSTS processes a side, each from a collected heap, with
// the module handed over and never called before) and warm (the best of five calls after it, in that process). A gate
// is a first-call gate (RUST.md rule 6: the editor's first call is the one a user waits for), so a size past a gate must
// not lose on its first call: it FAILs when the module's first call is slower than the
// TypeScript's. Sizes are rows; the gate is in characters or rows as index.ts says, and the text is printed with its size.
// Run from web/ (it takes a few minutes):
//   node --expose-gc --import tsx packages/worksheet/src/worksheetRoute.check.ts </dev/null
// Each child is this file run with `child`: it builds the input with the TypeScript (so the module is never warmed by
// the input), hands the module over (side "mod") or not (side "ts"), and times the routed call through index.ts.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { difText as difTextTs, sylkText as sylkTextTs } from "./delimited.ts";
import { difText, parseDif, readSylk, sylkText, windows1252 } from "./index.ts";
import { wasm } from "./wasm.ts";

const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const LEVEL_MS = 0.05;
const SELF = fileURLToPath(import.meta.url);
const MODULE = fileURLToPath(new URL("../worksheet.wasm", import.meta.url));

/** the made-up sheet of `rows` rows: the same from one size to the next, mixed numbers, words, quotes and empty cells */
function sheet(rows: number): string[][] {
  let seed = 4242 + rows;
  const r = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
  const out: string[][] = [];
  for (let i = 0; i < rows; i++) {
    const row: string[] = [];
    for (let j = 0; j < 8; j++) {
      const x = r();
      row.push(x < 0.35 ? String((r() * 1000) | 0) : x < 0.5 ? (r() * 100).toFixed(2) : x < 0.9 ? `item ${i}-${j}` : x < 0.95 ? `"q ${i}";${j}` : "");
    }
    out.push(row);
  }
  return out;
}

/** The routed call and its input for a function at a size: [call, text size in characters]. */
function caseOf(fn: string, rows: number): { call: () => unknown; chars: number } {
  const cells = sheet(rows);
  if (fn === "difText") return { call: () => difText(cells, "T"), chars: 0 };
  if (fn === "sylkText") return { call: () => sylkText(cells), chars: 0 };
  if (fn === "parseDif") {
    const text = difTextTs(cells, "T");
    return { call: () => parseDif(text), chars: text.length };
  }
  if (fn === "readSylk") {
    const text = sylkTextTs(cells);
    return { call: () => readSylk(text), chars: text.length };
  }
  const text = difTextTs(cells, "T");
  return { call: () => windows1252(text), chars: text.length };
}

if (process.argv[2] === "child") {
  const [, , , fn, rowsArg, side] = process.argv;
  const rows = Number(rowsArg);
  const { call, chars } = caseOf(fn, rows);
  if (side === "mod") await wasm.use(await WebAssembly.compile(readFileSync(MODULE)));
  // counts the module's calls, so a first call that went to the module is known to have
  let moduleCalls = 0;
  const slot = wasm as unknown as { call: (op: number, input: unknown) => unknown };
  const realCall = slot.call;
  slot.call = (op: number, input: unknown) => {
    moduleCalls++;
    return realCall(op, input);
  };
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) throw new Error("run with node --expose-gc: a first call must start from a collected heap");
  gc();
  const t0 = performance.now();
  call();
  const firstMs = performance.now() - t0;
  // a call made with no module handed over gives NO_WASM at once: only a module in use is routed
  const routed = side === "mod" && moduleCalls > 0;
  let warm = Infinity;
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    call();
    warm = Math.min(warm, performance.now() - t);
  }
  console.log(JSON.stringify({ firstMs, warm, chars, routed }));
} else {
  const cases: [string, number[]][] = [
    ["parseDif", [200, 1000, 2600, 4000, 4500, 5000, 10000, 20000, 50000]],
    ["readSylk", [200, 700, 800, 1000, 1200, 2600, 5000, 20000, 50000]],
    ["windows1252", [200, 1000, 2600, 4000, 5000, 10000, 20000, 50000]],
    ["difText", [200, 1000, 2600, 4000, 5000, 10000, 20000, 50000]],
    ["sylkText", [200, 1000, 2600, 4000, 5000, 10000, 20000, 50000]],
  ];
  // a function's gate: the first size it routes to the module, per index.ts (characters for the readers, rows for the writers)
  const gate: Record<string, string> = {
    parseDif: "640,000 characters",
    readSylk: "170,000 characters",
    windows1252: "24,000 characters",
    difText: "2,500 rows",
    sylkText: "4,000 rows",
  };
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const child = (fn: string, rows: number, side: string) => {
    const out = execFileSync(process.execPath, ["--expose-gc", "--import", "tsx", SELF, "child", fn, String(rows), side], {
      encoding: "utf8",
      cwd: process.cwd(),
      maxBuffer: 64 << 20,
    });
    return JSON.parse(out.trim().split("\n").pop() ?? "{}") as { firstMs: number; warm: number; chars: number; routed: boolean };
  };
  let failures = 0;
  // ROUTE_FN and ROUTE_ROWS (comma lists) narrow the run, for measuring a gate
  const only = process.env.ROUTE_FN?.split(",");
  const rowsOnly = process.env.ROUTE_ROWS?.split(",").map(Number);
  for (const [fn, sizes0] of cases) {
    if (only && !only.includes(fn)) continue;
    const sizes = rowsOnly ?? sizes0;
    console.log(`${fn} (routed from ${gate[fn]}):`);
    for (const rows of sizes) {
      const ts = Array.from({ length: FIRSTS }, () => child(fn, rows, "ts"));
      const mod = Array.from({ length: FIRSTS }, () => child(fn, rows, "mod"));
      const tsFirst = median(ts.map((x) => x.firstMs));
      const modFirst = median(mod.map((x) => x.firstMs));
      const tsWarm = Math.min(...ts.map((x) => x.warm));
      const modWarm = Math.min(...mod.map((x) => x.warm));
      const routed = mod.every((x) => x.routed);
      const chars = mod[0].chars;
      const size = chars > 0 ? `${chars.toLocaleString("en")} characters` : "";
      const line =
        `  ${String(rows).padStart(6)} rows ${size}: first TypeScript ${tsFirst.toFixed(2)} ms, module ${modFirst.toFixed(2)} ms; ` +
        `warm TypeScript ${tsWarm.toFixed(3)}, module ${modWarm.toFixed(3)}${routed ? "" : " (not routed here)"}`;
      console.log(line);
      if (routed && modFirst > tsFirst + LEVEL_MS) {
        failures++;
        console.log(`    FAIL: routed here, but its first call loses`);
      }
    }
  }
  console.log(failures === 0 ? "worksheet route check passed" : `${failures} routed sizes lose their first call`);
  process.exitCode = failures === 0 ? 0 : 1;
}
