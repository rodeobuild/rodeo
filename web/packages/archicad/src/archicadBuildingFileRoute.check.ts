// Checks the whole-file route of the building model (buildingRoute.ts: operation 464, archicadBuildingOfFile, and its gate
// routesBuilding) on every public Archicad project, against the editor's TypeScript path (readArchicad, then archicadBuilding,
// with the module in use for the reads and the parts' runs, as archicadImport.ts runs them when the file is not routed):
// - the model to the bit (differ), with each drawing and view item's drawing order, wherever the module answers, and the
//   module's reason where it hands the file back;
// - timings, each side in its own fresh processes (the module compiled before the clock starts, as the import's worker has it
//   before it reads; gc() just before the call): the first call (best of FIRSTS processes) and warm (the best of WARM more calls
//   in each); the routed side is archicadBuildingOfFile, and the TypeScript after it when it hands the file back, so a file the
//   gate would send to a module that hands it back pays for both.
// A routed file must win both ways (RUST.md rule 6: one the module wins warm by 20% or more may take up to 5% longer on its first
// call); a difference, a routed file the module hands back, or a loss is a FAIL. The projects are under ARCHICAD_SAMPLES (folders
// separated by ":"; default ~/Desktop/openvwx-scratch/version-samples/pln and plan, and the three public Archicad 28 and 30
// projects under format-teams/shots/batch29-ac30); without any the check says so and exits 0.
// Run from web/: node --expose-gc --max-old-space-size=12000 --import tsx packages/archicad/src/archicadBuildingFileRoute.check.ts </dev/null

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { drawOrderOf } from "@rodeo.build/vwx/drawOrder";
import { archicadBuilding, type ArchicadModel } from "./building.ts";
import { archicadBuildingOfFile, ROUTE_MAX_BYTES, ROUTE_MIN_BYTES, routesBuilding } from "./buildingRoute.ts";
import { LIBPART_CONTENT_CLASS } from "./libparts.ts";
import { paletteOf, paletteTable } from "./model.ts";
import { ARCHICAD_CLASSES, readArchicad } from "./read.ts";
import { wasm } from "./wasm.ts";

const FIRSTS = Number(process.env.ROUTE_FIRSTS ?? 3);
const WARM = 5;
const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
const gc = (globalThis as { gc?: () => void }).gc ?? (() => undefined);

/** The editor's TypeScript path on the bytes: readArchicad by ranges, then archicadBuilding with the drawing's palette. */
async function tsModel(bytes: Uint8Array, name: string): Promise<ArchicadModel> {
  const r = await readArchicad(async (off: number, len: number) => bytes.subarray(off, off + len), bytes.length);
  return archicadBuilding(r, name, paletteOf(openVwx(blankDrawing("mm"))));
}

/** The routed path: the module, and the TypeScript after it when it hands the file back. */
async function routedModel(bytes: Uint8Array, name: string): Promise<ArchicadModel> {
  return (await archicadBuildingOfFile(bytes, name, paletteTable(openVwx(blankDrawing("mm"))))) ?? (await tsModel(bytes, name));
}

// ---- a child: one side on one file, its first call and then warm ------------------------------------------------------
if (process.argv[2] === "--child") {
  const [path, side] = process.argv.slice(3);
  await wasm.use(await WebAssembly.compile(wasmBytes));
  const bytes = new Uint8Array(readFileSync(path!));
  const name = path!.split("/").pop()!;
  const run = side === "module" ? routedModel : tsModel;
  const once = async (): Promise<number> => {
    gc();
    const t = performance.now();
    await run(bytes, name);
    return performance.now() - t;
  };
  const first = await once();
  let warm = Infinity;
  for (let i = 0; i < WARM; i++) warm = Math.min(warm, await once());
  console.log(JSON.stringify({ first, warm }));
  process.exit(0);
}

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const ROOTS = (process.env.ARCHICAD_SAMPLES ?? ["version-samples/pln", "version-samples/plan", "format-teams/shots/batch29-ac30"].map((d) => join(homedir(), "Desktop/openvwx-scratch", d)).join(":")).split(":").filter((d) => existsSync(d));
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln|tpl)$/i.test(name)) out.push(p);
  }
  return out;
}
const projects = ROOTS.flatMap(filesUnder)
  .map((path) => ({ path, name: path.split("/").pop()!, size: statSync(path).size }))
  .sort((a, b) => a.size - b.size);
if (!projects.length) {
  console.log(`skipped: no public projects under ${ROOTS.join(", ") || "ARCHICAD_SAMPLES"}`);
  process.exit(0);
}

await wasm.use(await WebAssembly.compile(wasmBytes));
check(wasm.inUse(), `archicad.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes); the gate routes files of ${(ROUTE_MIN_BYTES / 1048576).toFixed(0)} to ${(ROUTE_MAX_BYTES / 1048576).toFixed(0)} MB`);

/** Each drawing and view item's drawing order, in the model's order (null for none). */
function orders(m: ArchicadModel): unknown {
  return [m.drawing.map((it) => drawOrderOf(it) ?? null), m.views.map((v) => v.items.map((it) => drawOrderOf(it) ?? null))];
}

// ---- the answers ----------------------------------------------------------------------------------------------------
const answers = new Map<string, string>();
for (const p of projects) {
  const bytes = new Uint8Array(readFileSync(p.path));
  let mod: ArchicadModel | null = null;
  let why = "";
  try {
    mod = await archicadBuildingOfFile(bytes, p.name, paletteTable(openVwx(blankDrawing("mm"))));
    if (!mod) {
      try {
        wasm.strict(464, { wanted: [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS], file: bytes, palette: paletteTable(openVwx(blankDrawing("mm"))) });
      } catch (err) {
        why = err instanceof HandedToTypeScript ? err.message : `a throw: ${String(err)}`;
      }
    }
  } catch (err) {
    why = `a throw: ${String(err)}`;
  }
  answers.set(p.name, mod ? "answers" : `hands back (${why})`);
  const routed = routesBuilding(p.size);
  if (!mod) {
    check(!routed, `${p.name} (${(p.size / 1048576).toFixed(1)} MB): the module hands it back (${why}); ${routed ? "routed" : "not routed"}`);
    continue;
  }
  const ts = await tsModel(bytes, p.name);
  const d = differ(mod, ts) || differ(orders(mod), orders(ts));
  check(!d, `${p.name} (${(p.size / 1048576).toFixed(1)} MB): the module's model is the TypeScript's (${ts.walls.length} walls, ${ts.slabs.length} slabs, ${ts.openings.length} openings, ${ts.objects.length} objects, ${ts.drawing.length} drawn, ${ts.views.length} views, ${ts.notes.length} notes); ${routed ? "routed" : "not routed"}${d ? `; first difference ${d.slice(0, 300)}` : ""}`);
}

// ---- the timings, each side in fresh processes ---------------------------------------------------------------------
const self = fileURLToPath(import.meta.url);
function child(path: string, side: string): { first: number; warm: number } {
  const out = execFileSync(process.execPath, ["--expose-gc", "--max-old-space-size=12000", "--import", "tsx", self, "--child", path, side], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1 << 20 });
  return JSON.parse(out.trim().split("\n").pop()!);
}
const ms = (t: number): string => t.toFixed(0);
const rows: string[] = ["| project | size | module | routed | TypeScript first call | routed path first call | TypeScript warm | routed path warm |", "|---|---|---|---|---|---|---|---|"];
for (const p of FIRSTS > 0 ? projects : []) {
  const sides = { ts: { first: Infinity, warm: Infinity }, module: { first: Infinity, warm: Infinity } };
  for (let i = 0; i < FIRSTS; i++) {
    for (const side of ["ts", "module"] as const) {
      const t = child(p.path, side);
      sides[side].first = Math.min(sides[side].first, t.first);
      sides[side].warm = Math.min(sides[side].warm, t.warm);
    }
  }
  const routed = routesBuilding(p.size);
  const { ts, module } = sides;
  rows.push(`| ${p.name} | ${(p.size / 1048576).toFixed(1)} MB | ${answers.get(p.name)} | ${routed ? "yes" : "no"} | ${ms(ts.first)} | ${ms(module.first)} | ${ms(ts.warm)} | ${ms(module.warm)} |`);
  const winsWarm = module.warm <= ts.warm;
  const tolerated = module.warm <= 0.8 * ts.warm && module.first <= 1.05 * ts.first;
  const winsFirst = module.first <= ts.first || tolerated;
  const line = `${p.name}: first call ${ms(module.first)} ms routed against ${ms(ts.first)} TypeScript, warm ${ms(module.warm)} against ${ms(ts.warm)} (best of ${FIRSTS} fresh processes a side)`;
  if (routed) check(winsWarm && winsFirst, `routed ${line}${module.first > ts.first && tolerated ? " (passes on the 5% first-call tolerance)" : ""}`);
  else console.log(`info not routed ${line}`);
}
console.log(rows.join("\n"));
process.exit(failures ? 1 : 0);
