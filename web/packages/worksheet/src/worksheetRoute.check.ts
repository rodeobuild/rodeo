// Times the routed functions of index.ts (parseDif, readSylk, windows1252, difText, sylkText, and parseDelimited,
// delimitedText, readWorksheetFile on CSV and formattedRows, which have a warmed gate too) against their TypeScript, each
// size in fresh processes: the first call (the median of FIRSTS processes a side, each from a collected heap, with the
// module handed over and never called before, or for the warmed side warmed as formatWarm.ts warms it: warmModule hot on a
// compiled copy, markWarm, warmHere, when a worksheet or CSV dialog opens) and warm (the best of five calls after it, in that process). A
// gate is a first-call gate (RUST.md rule 6: the editor's first call is the one a user waits for), so a size past a
// gate must not lose on its first call: it FAILs when a routed first call (unwarmed or warmed) is slower than the
// TypeScript's by more than LEVEL_MS. Sizes are rows; the gate is in characters, rows or cells as index.ts says, and the
// text is printed with its size.
// Run from web/ (it takes a few minutes):
//   node --expose-gc --import tsx packages/worksheet/src/worksheetRoute.check.ts </dev/null
// Each child is this file bundled by esbuild and run by plain node with `child` (as the packages' timings are taken, so
// no loader's work is timed): it builds the input with the TypeScript (so the module is never warmed by the input),
// hands the module over (side "mod", or "warmed" then warmHere) or not (side "ts"), and times the routed call through
// index.ts. ROUTE_SIZES=big adds 200,000 and 400,000 rows for the functions with a warmed gate.

import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { delimitedText as delimitedTextTs, difText as difTextTs, isPlainNumber, sylkText as sylkTextTs } from "./delimited.ts";
import {
  DELIMITED_READ_MIN_CHARS,
  DELIMITED_READ_WARM_MIN_CHARS,
  DELIMITED_WRITE_MIN_CELLS,
  DELIMITED_WRITE_WARM_MIN_CELLS,
  FILE_READ_MIN_CHARS,
  FILE_READ_WARM_MIN_CHARS,
  FORMAT_MIN_CELLS,
  FORMAT_WARM_MIN_CELLS,
  delimitedText,
  difText,
  formattedRows,
  parseDelimited,
  parseDif,
  readSylk,
  readWorksheetFile,
  sylkText,
  windows1252,
  DIF_WRITE_WARM_MIN_ROWS,
  SYLK_WRITE_WARM_MIN_ROWS,
  WINDOWS_WARM_MIN_CHARS,
} from "./index.ts";
import { wasm } from "./wasm.ts";
import { WARM_HOT_MS, warmModule } from "@rodeo.build/format";

const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const LEVEL_MS = 0.05;
/**
 * Functions whose call runs a route with no gate (the port ledger's parity-first rule, 2026-12-21: new ports are routed at
 * every size, their slow spots logged as weak points): readWorksheetFile decodes every text file in op 4 and finds a CSV's
 * separator in op 3, so its unwarmed first call meets the module cold below its own gate. The editor warms worksheet when
 * a worksheet or CSV dialog opens, so the warmed side is the user's first call and still FAILs if it loses.
 */
const UNGATED_COLD = new Map<string, string>([["readWorksheetFile", "decodeText op 4 and csvSeparator op 3"]]);
const SELF = fileURLToPath(import.meta.url);
// the child is a bundle elsewhere, so it is told where the module is
const MODULE = process.argv[2] === "child" ? process.argv[6] : fileURLToPath(new URL("../worksheet.wasm", import.meta.url));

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
  if (fn === "parseDelimited") {
    const text = delimitedTextTs(cells, "comma");
    return { call: () => parseDelimited(text, ","), chars: text.length };
  }
  if (fn === "readWorksheetFile") {
    const text = delimitedTextTs(cells, "comma");
    const bytes = new TextEncoder().encode(text);
    return { call: () => readWorksheetFile("made.csv", bytes), chars: text.length };
  }
  if (fn === "delimitedText") return { call: () => delimitedText(cells, "comma"), chars: 0 };
  if (fn === "formattedRows") {
    // a grid as the editor makes it: every cell, its alignment the general one, a fifth bold, a few merges
    let seed = rows;
    const r = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const gridCells: Record<string, unknown>[] = [];
    cells.forEach((row, i) =>
      row.forEach((text, j) =>
        gridCells.push({ row: i, col: j, rowSpan: r() < 0.004 ? 2 : 1, colSpan: 1, text, align: text !== "" && isPlainNumber(text) ? "right" : "left", bold: r() < 0.2, size: 11, italic: false, wrap: false, fill: null }),
      ),
    );
    const grid = { name: "Made", colWidths: [], rowHeights: [], cells: gridCells };
    return { call: () => formattedRows(cells, grid as never), chars: 0 };
  }
  const text = difTextTs(cells, "T");
  return { call: () => windows1252(text), chars: text.length };
}

if (process.argv[2] === "child") {
  const [, , , fn, rowsArg, side] = process.argv;
  const rows = Number(rowsArg);
  const { call, chars } = caseOf(fn, rows);
  if (side === "warmed") {
    // the editor's warm-up as formatWarm.ts runs it: the warm-up calls over and over for WARM_HOT_MS on a compiled copy
    // (so the engine optimises their code, which the compiled module keeps), then the module handed over, marked hot, and
    // warmHere's calls in this instance
    const mod = await WebAssembly.compile(readFileSync(MODULE));
    await warmModule(mod, wasm.warmCalls(), WARM_HOT_MS);
    await wasm.use(mod);
    wasm.markWarm(mod, true);
    wasm.warmHere();
  } else if (side !== "ts") await wasm.use(await WebAssembly.compile(readFileSync(MODULE)));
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
  const routed = side !== "ts" && moduleCalls > 0;
  let warm = Infinity;
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    call();
    warm = Math.min(warm, performance.now() - t);
  }
  console.log(JSON.stringify({ firstMs, warm, chars, routed }));
} else {
  const big = process.env.ROUTE_SIZES === "big" ? [200000, 400000] : [];
  const cases: [string, number[]][] = [
    ["parseDif", [200, 1000, 2600, 4000, 4500, 5000, 10000, 20000, 50000]],
    ["readSylk", [200, 700, 800, 1000, 1200, 2600, 5000, 20000, 50000]],
    ["windows1252", [200, 1000, 2600, 4000, 5000, 10000, 20000, 50000]],
    ["difText", [10, 100, 200, 1000, 2600, 4000, 5000, 10000, 20000, 50000]],
    ["sylkText", [10, 100, 200, 1000, 2600, 4000, 5000, 10000, 20000, 50000]],
    ["parseDelimited", [10, 100, 1000, 5000, 9000, 10000, 12000, 100000, ...big]],
    ["readWorksheetFile", [10, 100, 400, 600, 800, 1000, 10000, 100000, ...big]],
    ["delimitedText", [10, 100, 1000, 5000, 9000, 10000, 12000, 100000, ...big]],
    ["formattedRows", [10, 100, 1000, 5000, 7000, 7500, 10000, 100000, ...big]],
  ];
  // the functions with a warmed gate too, timed a third way: handed over and warmed (wasm.warmHere) before the first call
  const WARMED = new Set(["parseDelimited", "readWorksheetFile", "delimitedText", "formattedRows", "parseDif", "readSylk", "difText", "sylkText", "windows1252"]);
  const n = (x: number) => x.toLocaleString("en");
  // a function's gate: the first size it routes to the module, per index.ts (characters for the readers, rows for the writers)
  const gate: Record<string, string> = {
    parseDif: "900,000 characters",
    readSylk: "500,000 characters",
    windows1252: `400,000 characters, warmed ${n(WINDOWS_WARM_MIN_CHARS)}`,
    difText: `8,000 rows, warmed ${n(DIF_WRITE_WARM_MIN_ROWS)}`,
    sylkText: `8,000 rows, warmed ${n(SYLK_WRITE_WARM_MIN_ROWS)}`,
    parseDelimited: `${n(DELIMITED_READ_MIN_CHARS)} characters, warmed ${n(DELIMITED_READ_WARM_MIN_CHARS)}`,
    readWorksheetFile: `${n(FILE_READ_MIN_CHARS)} characters of CSV, warmed ${n(FILE_READ_WARM_MIN_CHARS)}`,
    delimitedText: `${n(DELIMITED_WRITE_MIN_CELLS)} cells, warmed ${n(DELIMITED_WRITE_WARM_MIN_CELLS)}`,
    formattedRows: `${n(FORMAT_MIN_CELLS)} grid cells, warmed ${n(FORMAT_WARM_MIN_CELLS)}`,
  };
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const bundle = join(tmpdir(), `worksheetRoute-${process.pid}.mjs`);
  execFileSync("npx", ["esbuild", SELF, "--bundle", "--platform=node", "--format=esm", "--log-level=warning", `--outfile=${bundle}`], { cwd: process.cwd(), stdio: "inherit" });
  process.on("exit", () => rmSync(bundle, { force: true }));
  const child = (fn: string, rows: number, side: string) => {
    const out = execFileSync(process.execPath, ["--expose-gc", bundle, "child", fn, String(rows), side, MODULE], {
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
      let line =
        `  ${String(rows).padStart(6)} rows ${size}: first TypeScript ${tsFirst.toFixed(2)} ms, module ${modFirst.toFixed(2)} ms${routed ? "" : " (not routed)"}`;
      let warmedRouted = false;
      let warmedFirst = 0;
      if (WARMED.has(fn)) {
        const warmed = Array.from({ length: FIRSTS }, () => child(fn, rows, "warmed"));
        warmedFirst = median(warmed.map((x) => x.firstMs));
        warmedRouted = warmed.every((x) => x.routed);
        line += `, warmed module ${warmedFirst.toFixed(2)} ms${warmedRouted ? "" : " (not routed)"}`;
      }
      line += `; warm TypeScript ${tsWarm.toFixed(3)}, module ${modWarm.toFixed(3)}`;
      console.log(line);
      if (routed && modFirst > tsFirst + LEVEL_MS) {
        if (UNGATED_COLD.has(fn)) {
          // parity first (2026-12-21): an ungated route inside this call meets the module cold; logged, the warmed side stays strict
          console.log(`    weak point: its unwarmed first call loses (${UNGATED_COLD.get(fn)}, no gate; docs/port/formats.md Weak points)`);
        } else {
          failures++;
          console.log(`    FAIL: routed here, but its first call loses`);
        }
      }
      if (warmedRouted && warmedFirst > tsFirst + LEVEL_MS) {
        failures++;
        console.log(`    FAIL: routed here once warmed, but its first call loses`);
      }
    }
  }
  console.log(failures === 0 ? "worksheet route check passed" : `${failures} routed sizes lose their first call`);
  process.exitCode = failures === 0 ? 0 : 1;
}
