// Times whole flows (open a file, save it as a Vectorworks file, export it) the way the converter runs them, over the public
// samples, one fresh process a file: milliseconds a stage, the peak memory after it, and whose time it was (the packages'
// WebAssembly, their TypeScript file by file, a third-party engine's, or the garbage collector). The port's per-function
// checks don't show what a whole open costs or where its TypeScript is still slow; this does.
//
//   npx tsx scripts/flow-bench.ts                     every flow, a line each
//   npx tsx scripts/flow-bench.ts vwx ifc             the flows whose name has one of these words
//   npx tsx scripts/flow-bench.ts --top 25 dwg        with the 25 functions that took the most time themselves
//   npx tsx scripts/flow-bench.ts --wide              the biggest public sample of every extension, to find what is slow
//   KEEP=<folder> … --hash                            keeps the written files there, to look at a difference
//   npx tsx scripts/flow-bench.ts --hash              with each written file's size and hash (TS=1 runs the TypeScript alone)
//   npx tsx scripts/flow-bench.ts --log "what landed" writes the numbers to docs/port/SPEED.md with today's date
//   NAMED=<folder> … --top 25                         names the Rust functions: <folder> holds every packages/<name>/<name>.wasm, those of
//                                                     interest built in packages/ with CARGO_PROFILE_RELEASE_STRIP=none and a
//                                                     CARGO_TARGET_DIR elsewhere (cargo build --release --target wasm32-unknown-unknown -p <crate>)
//
// The samples are not in the repository: SAMPLES (or ~/Desktop/openvwx-scratch/version-samples) is the folder they are in, and
// a missing one is skipped. Run it with nothing else running: a loaded machine reads up to twice as slow.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { formatOfName } from "../src/convert/formats.ts";
import { homedir } from "node:os";
import { basename, dirname, extname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

interface Flow {
  readonly name: string;
  readonly file: string;
  /** the formats it is written in after it is opened */
  readonly to: readonly string[];
}

const FLOWS: readonly Flow[] = [
  { name: "vwx plan, symbols", file: "vwx/found-2026-12-21/onokennote-VectorworksTools/コンセントスイッチ照明サンプル.vwx", to: ["vwx", "pdf", "dxf", "svg"] },
  { name: "vwx 2018 plug-ins", file: "vwx/found-2026-12-07/Ladybug-sample_v2018.vwx", to: ["vwx", "pdf", "dxf"] },
  { name: "vwx house, 3D", file: "vwx/found-2026-12-08/bedlam-floor-plan/floor-plan.vwx", to: ["vwx", "pdf", "dxf", "svg", "ifc", "glb", "skp", "obj", "fbx", "dae"] },
  { name: "ifc4 house", file: "ifc/IFC4/ifc4rac_basic_sample_project.ifc", to: ["vwx", "pdf", "dxf", "glb"] },
  { name: "ifc2x3 clinic", file: "ifc/IFC2X3/Clinic_A_20110906.ifc", to: ["vwx", "ifc"] },
  { name: "dwg 2018 blocks", file: "dwg/found-2026-12-08/libredwg-2018-Dynblocks.dwg", to: ["vwx", "pdf", "dxf"] },
  { name: "dxf 2018 blocks", file: "dwg/found-2026-12-08/libredwg-2018-Dynblocks.dxf", to: ["vwx", "dxf"] },
  { name: "dgn v7", file: "dgn/V7/tika-dgn7/1264t.dgn", to: ["vwx", "pdf"] },
  { name: "rhino wheel", file: "3dm/V4/v4_Wheel_PG.3dm", to: ["vwx", "glb"] },
  { name: "rhino scene", file: "3dm/github-osi/60_gramaziokohler__pose_estimation_visualization.3dm", to: ["vwx", "3dm"] },
  { name: "sketchup theatre", file: "skp/SU2017/skpwright_theater-2017.skp", to: ["vwx", "skp"] },
  { name: "revit house", file: "rvt/2014/rac_basic_sample_project.rvt", to: ["vwx", "pdf"] },
  { name: "archicad 28 sample", file: "pln/found-2026-12-08b/kuvbur-test_28/test_28.pln", to: ["vwx", "pdf"] },
  { name: "pdf pages", file: "pdf/_pdfscan/ghostpdl/doc_GS9_Color_Management.pdf", to: ["vwx"] },
  { name: "step part", file: "step/nist-pmi/nist_ftc_09_asme1_ap242-e1.stp", to: ["vwx", "step"] },
  { name: "sweet home flat", file: "sh3d/gallery_Loft_Apartment-compressed.sh3d", to: ["vwx", "glb"] },
  { name: "gbxml office", file: "gbxml/0.37/ChapelHillOffice.xml", to: ["vwx"] },
  { name: "ply scan", file: "ply/open3d/fragment.ply", to: ["vwx", "ply"] },
  { name: "obj head", file: "obj/threejs/walt/WaltHead.obj", to: ["vwx", "obj", "stl", "3mf"] },
  { name: "las survey", file: "las/pdal-extra/4_6.las", to: ["vwx", "las", "ply"] },
  { name: "e57 scan", file: "e57/1.0/pye57-test.e57", to: ["vwx", "las"] },
  { name: "blender bike", file: "blend/2.82/greasepencil-bike.blend", to: ["vwx"] },
  { name: "max house", file: "max/2022/BatakHouse.max", to: ["vwx", "fbx"] },
  { name: "usdz bike", file: "usdz/usda-1.0/CarbonFrameBike.usdz", to: ["vwx", "usdz"] },
  { name: "dwfx plans", file: "dwf/dwfx/autodesk-floor-plans.dwfx", to: ["vwx", "pdf"] },
];

interface Stage {
  readonly stage: string;
  readonly ms: number;
  /** the process's peak resident memory after the stage, MB */
  readonly peak: number;
  /** share of the stage's CPU samples, 0 to 1 */
  readonly wasm: number;
  readonly gc: number;
  readonly ts: number;
  readonly lib: number;
  readonly out?: string;
  readonly error?: string;
  /** the functions that took most time themselves */
  readonly top: readonly { readonly what: string; readonly ms: number }[];
}

const here = dirname(fileURLToPath(import.meta.url));

/** Which of the four a profile frame's file is. */
function kindOf(url: string, fn: string): "wasm" | "gc" | "ts" | "lib" | "idle" {
  if (fn === "(garbage collector)") return "gc";
  // the profiler's own calls are not the flow's
  if (fn === "(idle)" || fn === "(root)" || url === "node:inspector") return "idle";
  if (url.startsWith("wasm:")) return "wasm";
  if (url.includes("node_modules") || url.includes("/vendor/")) return "lib";
  return "ts";
}

/** The same random ids and times in every run, so two runs' files can be compared (--hash). */
function fixChance(): () => void {
  let seed = 1;
  const next = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  Math.random = next;
  crypto.getRandomValues = (<T extends ArrayBufferView | null>(into: T): T => {
    if (into) {
      const bytes = new Uint8Array(into.buffer, into.byteOffset, into.byteLength);
      for (let i = 0; i < bytes.length; i++) bytes[i] = next() * 256;
    }
    return into;
  }) as typeof crypto.getRandomValues;
  crypto.randomUUID = () => {
    const h = Array.from({ length: 32 }, () => Math.floor(next() * 16).toString(16)).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`;
  };
  const Real = Date;
  const at = Real.UTC(2026, 0, 1);
  globalThis.Date = class extends Real {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [at]) as [number]));
    }
    static override now(): number {
      return at;
    }
  } as DateConstructor;
  return () => {
    seed = 1;
  };
}

async function one(file: string, to: readonly string[]): Promise<void> {
  // as the rodeo command does (rodeo.ts): with no work pending Node blocks until the engine's background compiles end, which
  // was up to 0.8 s of a Rhino or STEP open here and is no part of the reader
  const busy = setInterval(() => {}, 1_000_000);
  const again = process.env.SAME ? fixChance() : undefined;
  await import("../src/convert/node.ts");
  const { readAny, writeAs } = await import("../src/convert/index.ts");
  // TS=1 leaves every module out, so each package runs its TypeScript: the same files must come out (--hash)
  if (process.env.TS) {
    const { useModuleDir } = await import("../src/app/formatWasm.ts");
    useModuleDir(new URL("file:///no/modules/here/"));
    console.warn = () => undefined;
  }
  // NAMED=<folder>: the modules in it, built with their functions' names, so --top names them (the header says how)
  if (process.env.NAMED) {
    const { useModuleDir } = await import("../src/app/formatWasm.ts");
    useModuleDir(pathToFileURL(`${process.env.NAMED}/`));
  }
  // V8 can lock up starting its profiler when a collection begins at the same moment, so a run that only compares files
  // leaves it off (and one that times goes again, see main)
  const { Session } = await import("node:inspector/promises");
  const session = again ? undefined : new Session();
  session?.connect();
  await session?.post("Profiler.enable");
  await session?.post("Profiler.setSamplingInterval", { interval: 500 });
  const stages: Stage[] = [];
  const run = async <T>(stage: string, work: () => Promise<T>, sum?: (t: T) => string): Promise<T | undefined> => {
    again?.();
    await session?.post("Profiler.start");
    const t0 = performance.now();
    let result: T | undefined;
    let error: string | undefined;
    try {
      result = await work();
    } catch (err) {
      error = String((err as Error).message ?? err).slice(0, 160);
    }
    const ms = performance.now() - t0;
    const profile = (await session?.post("Profiler.stop"))?.profile;
    const byId = new Map((profile?.nodes ?? []).map((n) => [n.id, n]));
    const kinds = { wasm: 0, gc: 0, ts: 0, lib: 0, idle: 0 };
    const own = new Map<string, number>();
    const deltas = profile?.timeDeltas ?? [];
    (profile?.samples ?? []).forEach((id, i) => {
      const f = byId.get(id)?.callFrame;
      if (!f) return;
      const us = Math.max(0, deltas[i] ?? 0);
      const kind = kindOf(f.url, f.functionName);
      kinds[kind] += us;
      if (kind === "idle") return;
      const where = kind === "wasm" ? "wasm" : f.url.replace(/^.*\/web\//, "").replace(/\?.*$/, "");
      const what = `${f.functionName || "(anonymous)"} ${where}${kind === "ts" && where ? `:${f.lineNumber + 1}` : ""}`;
      own.set(what, (own.get(what) ?? 0) + us);
    });
    const busy = kinds.wasm + kinds.gc + kinds.ts + kinds.lib || 1;
    stages.push({
      stage,
      ms,
      peak: process.resourceUsage().maxRSS / 1024,
      wasm: kinds.wasm / busy,
      gc: kinds.gc / busy,
      ts: kinds.ts / busy,
      lib: kinds.lib / busy,
      ...(result !== undefined && sum ? { out: sum(result) } : {}),
      ...(error ? { error } : {}),
      top: [...own].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([what, us]) => ({ what, ms: us / 1000 })),
    });
    return result;
  };
  const bytes = new Uint8Array(readFileSync(file));
  const drawing = await run("open", () => readAny(bytes, basename(file)));
  if (drawing) {
    // the file it came from is not handed back as it was: every write is a real one
    const fresh = { ...drawing, sources: undefined };
    for (const format of to) await run(format, () => writeAs(fresh, format), (w) => (process.env.KEEP && writeFileSync(join(process.env.KEEP, `${basename(file)}.${format}`), w.bytes), `${w.bytes.length} ${createHash("sha1").update(w.bytes).digest("hex").slice(0, 12)}`));
  }
  process.stdout.write(`\u0001${JSON.stringify(stages)}\n`);
  clearInterval(busy);
}

function pct(x: number): string {
  return `${Math.round(x * 100)}%`;
}

/** The biggest sample (of 40 MB or less) of every extension the converter reads: opened and saved as a drawing (--wide). */
function biggestOfEach(samples: string): typeof FLOWS {
  const best = new Map<string, { path: string; size: number }>();
  const walk = (dir: string): void => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, f.name);
      if (f.isDirectory()) {
        if (!/^(venv|node_modules|\.git)$/.test(f.name)) walk(path);
        continue;
      }
      const ext = extname(f.name).toLowerCase();
      if (!formatOfName(f.name)) continue;
      const { size } = statSync(path);
      if (size <= 40e6 && size > (best.get(ext)?.size ?? 0)) best.set(ext, { path, size });
    }
  };
  walk(samples);
  return [...best].sort().map(([ext, { path, size }]) => ({ name: `${ext.slice(1)} ${(size / 1e6).toFixed(1)} MB`, file: relative(samples, path), to: ["vwx"] }));
}

function main(args: string[]): void {
  const take = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i < 0 ? undefined : args.splice(i, 2)[1];
  };
  const top = Number(take("--top") ?? 0);
  const log = take("--log");
  const hash = args.includes("--hash");
  if (hash) args.splice(args.indexOf("--hash"), 1);
  const samples = process.env.SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples");
  const wide = args.includes("--wide");
  if (wide) args.splice(args.indexOf("--wide"), 1);
  const picked = (wide ? biggestOfEach(samples) : FLOWS).filter((f) => args.length === 0 || args.some((a) => f.name.includes(a)));
  const rows: string[] = [];
  let total = 0;
  let most = 0;
  for (const flow of picked) {
    const file = join(samples, flow.file);
    if (!existsSync(file)) {
      console.log(`${flow.name}: no sample here`);
      continue;
    }
    const go = () => spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), "--one", file, flow.to.join(",")], { cwd: join(here, ".."), env: { ...process.env, ...(hash ? { SAME: "1" } : {}) }, encoding: "utf8", maxBuffer: 1 << 28, timeout: 240_000 });
    let child = go();
    if (child.signal === "SIGTERM") child = go();
    const line = child.stdout.split("\n").find((l) => l.startsWith("\u0001"));
    if (!line) {
      console.log(`${flow.name}: failed (${child.signal ?? child.status}) ${child.stderr.trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`);
      continue;
    }
    const stages = JSON.parse(line.slice(1)) as Stage[];
    console.log(flow.name);
    for (const s of stages) {
      console.log(`  ${s.stage.padEnd(5)} ${s.ms.toFixed(0).padStart(7)} ms  peak ${s.peak.toFixed(0).padStart(5)} MB  wasm ${pct(s.wasm).padStart(4)}  ts ${pct(s.ts).padStart(4)}  gc ${pct(s.gc).padStart(4)}  engine ${pct(s.lib).padStart(4)}${hash && s.out ? `  ${s.out}` : ""}${s.error ? `  FAILED ${s.error}` : ""}`);
      for (const t of s.top.slice(0, top)) console.log(`        ${t.ms.toFixed(0).padStart(6)} ms  ${t.what}`);
      if (!s.error) total += s.ms;
    }
    const peak = stages[stages.length - 1].peak;
    most = Math.max(most, peak);
    rows.push(`| ${flow.name} | ${stages.map((s) => `${s.stage} ${s.error ? "failed" : Math.round(s.ms).toLocaleString("en-GB")}`).join(" · ")} | ${pct(stages[0].wasm)} / ${pct(stages[0].ts)} / ${pct(stages[0].gc)} / ${pct(stages[0].lib)} | ${Math.round(peak).toLocaleString("en-GB")} |`);
  }
  console.log(`\n${picked.length} flows, ${(total / 1000).toFixed(1)} s in all, highest peak ${most.toFixed(0)} MB`);
  if (log !== undefined) {
    const page = join(here, "../../docs/port/SPEED.md");
    const mark = "<!-- runs -->";
    const text = readFileSync(page, "utf8");
    const day = new Date().toISOString().slice(0, 16).replace("T", " ");
    const run = `\n### ${day} UTC: ${log}\n\n${(total / 1000).toFixed(1)} s in all, highest peak ${Math.round(most).toLocaleString("en-GB")} MB.\n\n| Flow | Milliseconds a stage | Open: wasm / TypeScript / GC / engine | Peak MB |\n|---|---|---|--:|\n${rows.join("\n")}\n`;
    writeFileSync(page, text.replace(mark, `${mark}\n${run}`));
  }
}

const args = process.argv.slice(2);
if (args[0] === "--one") await one(args[1], args[2].split(",").filter(Boolean));
else main(args);
