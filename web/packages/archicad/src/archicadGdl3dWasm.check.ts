// Checks the 3D primitives of GDL (rust/src/gdl/prisms.rs and prims3d.rs, through operation 320) against the TypeScript
// (gdl/prisms.ts, gdl/prims3d.ts), to the bit (differ), and that the arc budget charges agree. Run from web/:
//   npx tsx packages/archicad/src/archicadGdl3dWasm.check.ts </dev/null
// The 3D cases: every 3D script of every library part in the public projects (ARCHICAD_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/pln, recursively; never committed), with the part's master in front, as host.ts
// runs it; the GDL sources of the 3D checks (the exec("…") and parse("…") literals of gdl/*.check.ts), run as 3D scripts;
// the fixed boundary scripts; and seeded made-up 3D scripts (every prism and primitive with too few, too many and wrongly
// typed arguments, every status and mask bit, NaN, infinities, -0, zero heights and degenerate polygons, a RESOL against the
// budget). A command the module doesn't have is handed over and counted by command. GDL_STRIDE widens the public set;
// GDL_MADE sets the made-up count. The public runs are also run with a budget that never runs out: the results must match,
// so the arc charges change no public script.

import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { objectsInFile } from "./objects.ts";
import { signedVolume } from "./gdl/prisms.ts";
import { brepFaces } from "./gdl/primitives.ts";
import { binaryLayoutProblem, readBinary3d } from "./gdl/binary.ts";
import { gsmScript, readLibraryFiles, readGdlParams, type GdlParam } from "./libparts.ts";
import { wasm } from "./wasm.ts";
import { type Case, type MacroIn, macroParts, reachable, wasmInput, tsRun, filesUnder, pardValue } from "./archicadGdlCheckShared.check.ts";

const WASM_BYTES = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(WASM_BYTES);
if (!wasm.inUse()) throw new Error("archicad.wasm did not start");

const STRIDE = Math.max(1, Number(process.env.GDL_STRIDE ?? 1));
const MADE = Number(process.env.GDL_MADE ?? 1200);
const PUBLIC_BUDGET = 2_000_000;
const CASE_BUDGET = 200_000;
let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The 3D commands this check names: the prisms and primitives (the module's) and the later slices' (handed over). */
const COMMANDS_3D = [
  "BLOCK", "BRICK", "CYLIND", "CONE", "SPHERE", "ELLIPS", "ELBOW", "PYRAMID", "ARMC", "ARME", "RECT", "POLY", "POLY_", "PLANE",
  "PLANE_", "CIRCLE", "ARC", "LIN_", "TEXT", "PICTURE", "LIGHT", "PRISM", "PRISM_", "CPRISM_", "CPRISM_{2}", "CPRISM_{3}",
  "CPRISM_{4}", "BPRISM_", "SPRISM_", "SPRISM_{2}", "FPRISM_", "HPRISM_", "CROOF_", "SLAB", "SLAB_", "CSLAB_", "BWALL_",
  "EXTRUDE", "REVOLVE", "RULED", "SWEEP", "TUBE", "TUBEA", "COONS", "MESH", "MASS", "VERT", "VECT", "EDGE", "PGON", "PIPG",
  "BODY", "BASE", "CUTPLANE", "CUTPOLY", "CUTPOLYA", "CUTSHAPE", "CUTFORM", "CUTEND", "GROUP", "ENDGROUP", "PLACEGROUP",
  "KILLGROUP", "ADDGROUP", "SUBGROUP", "ISECTGROUP", "BINARY", "REVOLVE{2}", "REVOLVE{3}", "REVOLVE{4}", "REVOLVE{5}",
  "RULED{2}", "TUBE{2}", "COONS{2}", "PGON{2}", "TEVE", "COOR", "VECT",
];
const counts = { compared: 0, finished: 0, handed: 0, refused: 0 };
const finishedBy = new Map<string, number>();
const handedBy = new Map<string, number>();
const handedWhy = new Map<string, number>();
const commandRe = COMMANDS_3D.map((name) => {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
  return [name, new RegExp(`(^|[^A-Z0-9_{])${esc}(?![A-Z0-9_])`, "i")] as const;
});
/** The 3D commands a script's text names (for the per-command counts). */
function commandsIn(text: string): string[] {
  return commandRe.filter(([, re]) => re.test(text)).map(([name]) => name);
}

let firstDiff = "";
/** Finished runs that make bodies, and the faces those bodies have: what the comparison really covers. */
let runsWithBodies = 0;
let bodiesCompared = 0;
const EMPTY_MACROS = new Map<string, MacroIn>();

/** Runs cases through the module and the TypeScript, counting what is finished, handed over, refused or different. */
const slowest: { label: string; tsMs: number; wasmMs: number }[] = [];
async function batch(cases: { c: Case; macros: Map<string, MacroIn> }[], group: string): Promise<void> {
  // GDL_LABELS=a,b: only the cases with those labels (to time one case alone)
  const only = process.env.GDL_LABELS?.split(",");
  for (const { c, macros } of cases) {
    if (only && !only.includes(c.label)) continue;
    if (only) console.log(`text of ${c.label}: ${JSON.stringify(c.text)}`);
    if (process.env.GDL_TRACE) console.log(`case ${c.label}: ${c.text.replace(/\n/g, " | ")}`);
    const parts = macroParts(macros);
    const tA = performance.now();
    const want = tsRun(c, parts);
    const tsMs = performance.now() - tA;
    if (want === null) {
      counts.refused++;
      continue;
    }
    const input = wasmInput(c, macros);
    counts.compared++;
    const named = commandsIn(c.text);
    let got: unknown;
    const tB = performance.now();
    try {
      got = wasm.strict(320, input);
      slowest.push({ label: c.label, tsMs, wasmMs: performance.now() - tB });
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        counts.handed++;
        const why = e.message.slice(0, 60);
        handedWhy.set(why, (handedWhy.get(why) ?? 0) + 1);
        const key = named.length ? named.join(", ") : "(none)";
        handedBy.set(key, (handedBy.get(key) ?? 0) + 1);
        continue;
      }
      if (e instanceof Error && e.message.includes("unpaired surrogate")) {
        counts.handed++;
        handedWhy.set("lone surrogate", (handedWhy.get("lone surrogate") ?? 0) + 1);
        continue;
      }
      if (e instanceof WebAssembly.RuntimeError) {
        await wasm.use(WASM_BYTES);
        if (!firstDiff) firstDiff = `${group} ${c.label}: trap`;
        console.log(`trap in ${group} ${c.label}`);
        failures++;
        continue;
      }
      throw e;
    }
    counts.finished++;
    for (const name of named) finishedBy.set(name, (finishedBy.get(name) ?? 0) + 1);
    const bodies = (want as { bodies: { faces: unknown[] }[] }).bodies;
    if (bodies.length) {
      runsWithBodies++;
      bodiesCompared += bodies.reduce((s, b) => s + b.faces.length, 0);
    }
    const d = differ(got, want);
    if (d) {
      if (!firstDiff) firstDiff = `${group} ${c.label}: ${d}`;
      failures++;
    }
  }
}

// ---- the 3D sources the checks write: the exec("…") and parse("…") literals of gdl/*.check.ts, run as 3D scripts ----

const literalTexts: string[] = [];
for (const file of ["gdl/prisms.check.ts", "gdl/prims3d.check.ts", "gdl/primitives.check.ts", "gdl/sweeps.check.ts", "gdl/binary.check.ts", "gdl/cuts.check.ts", "gdl/interp.check.ts"]) {
  const src = readFileSync(new URL(file, import.meta.url), "utf8");
  for (const m of src.matchAll(/(?:exec|parse)\(\s*(`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/g)) {
    try {
      const v = new Function(`return ${m[1]}`)();
      if (typeof v === "string") literalTexts.push(v);
    } catch {
      /* not a plain literal */
    }
  }
}
console.log(`${literalTexts.length} script literals in the 3D checks`);

const checkCases: { c: Case; macros: Map<string, MacroIn> }[] = [];
const lit = (label: string, text: string): void => {
  checkCases.push({ c: { label, text, kind: "3d", vars: [], globals: [], macros: EMPTY_MACROS, requests: [], attributes: [], budget: CASE_BUDGET }, macros: EMPTY_MACROS });
};
for (const [i, text] of literalTexts.entries()) lit(`check ${i} 3d`, text);

// the boundary scripts: every prism's status and mask bits, degenerate and zero sizes, NaN and infinities, the budget
const FIXED_3D: string[] = [
  "PRISM_ 2, 1, 0,0,15, 1,0,15, 1,1,15\nEND 0\n",
  "PRISM_ 3, 1, 0,0,15, 1,0,15, 1,1,15, 0,1,15\nEND 0\n",
  "PRISM_ 4, 0, 0,0,15, 1,0,15, 1,1,15, 0,1,15\nEND 0\n",
  "PRISM_ 4, -2, 0,0,15, 1,0,15, 1,1,15, 0,1,15\nEND 0\n",
  "PRISM_ 4, 1E300*1E300, 0,0,15, 1,0,15, 1,1,15, 0,1,15\nEND 0\n",
  "PRISM_ 4, 1, 0,0,0, 1,0,0, 1,1,0, 0,1,0\nEND 0\n",
  "PRISM_ 6, 1, 0,0,0, 1,0,8, 1,1,1, 0,1,9, 0,0,-1, 0,0,600\nEND 0\n",
  "PRISM_ 6, 1, 0,0,600, 2,0,4000, 2,1,1, 0,1,600, 0,0,-1, 5,5,15\nEND 0\n",
  "PRISM 3, 1, 0,0, 1,0, 1,1\nEND 0\n",
  "PRISM 2, 1, 0,0, 1,0, 1,1, 2,2\nEND 0\n",
  "CPRISM_ 1, 2, 3, 4, 1, 0,0,15, 2,0,15, 2,2,15, 0,2,15\nEND 0\n",
  "CPRISM_ 1, 2, 3, 4, 1, 0,0,15, 2,0,15, 2,2,15, 0,2,15, 9,9,15\nEND 0\n",
  "CPRISM_{2} 1, 2, 3, 4, 1, 0,0,0,15,0, 2,0,0,15,0, 2,2,0,15,0, 0,2,0,15,0\nEND 0\n",
  "CPRISM_{2} 1, 2, 3, 3, 1, 0,0,1,15,1, 2,0,1,15,1, 2,2,1,15,1\nEND 0\n",
  "CPRISM_{3} 1, 2, 3, 5, 1, 0,0,0,15,0, 2,0,0,15,0, 2,2,0,15,0, 0,2,0,15,0, 0,0,0,-1,0\nEND 0\n",
  "CPRISM_{4} 1, 2, 3, 7, 2, 0,0,0,15,0, 2,0,0,15,0, 2,2,0,15,0, 0,2,0,15,0\nEND 0\n",
  "BPRISM_ 1, 2, 3, 4, 1, 0.5, 2, 0,0,15, 1,0,15, 1,1,15, 0,1,15\nEND 0\n",
  "BPRISM_ 1, 2, 3, 4, 1, 0.5, 0, 0,0,15, 1,0,15, 1,1,15, 0,1,15\nEND 0\n",
  "BPRISM_ 1, 2, 3, 4, 1, 1E300*1E300, 1E300*1E300, 0,0,15, 1,0,15, 1,1,15, 0,1,15\nEND 0\n",
  "BPRISM_ 1, 2, 3, 4, 1, -0.5, 2, 0,0,15, 1,0,15, 1,1,15, 0,1,15\nEND 0\n",
  "SPRISM_ 1, 2, 3, 4, 0,0, 2,0, 1, 45, 0,0,15, 1,0,15, 1,1,15, 0,1,15\nEND 0\n",
  "SPRISM_ 1, 2, 3, 4, 0,0, 0,0, 1, 45, 0,0,15, 1,0,15, 1,1,15, 0,1,15\nEND 0\n",
  "SPRISM_{2} 1, 2, 3, 4, 0,0,0, 2,0,1, 0,0,0, 2,0,1, 0,0,15, 1,0,15, 1,1,15, 0,1,15, 0,0,0,0\nEND 0\n",
  "FPRISM_ 1, 2, 3, 4, 1, 0.5, 0, 0.2, 0,0,15, 2,0,15, 2,2,15, 0,2,15\nEND 0\n",
  "FPRISM_ 1, 2, 3, 4, 1, 0.5, 0, 0.2, 0,0,15, 2,0,15, 2,2,15, 0,2,15, 0,0,15\nEND 0\n",
  "FPRISM_ 1, 2, 3, 4, 1, 0.5, 0, 1E300*1E300-1E300*1E300, 0,0,15, 2,0,15, 2,2,15, 0,2,15\nEND 0\n",
  "FPRISM_ 1, 2, 3, 4, 1, 0.5, 30, 0.2, 0,0,15, 2,0,15, 2,2,15, 0,2,15\nEND 0\n",
  "HPRISM_ 1, 2, 3, 4, 1, 0.5, 0, 0.2, 1, 0,0,15, 2,0,15, 2,2,15, 0,2,15\nEND 0\n",
  "HPRISM_ 1, 2, 3, 4, 1, 0.5, 0, 0.8, 0, 0,0,15, 2,0,15, 2,2,15, 0,2,15\nEND 0\n",
  "CROOF_ 1, 2, 3, 4, 0,0, 4,0, 2, 0, 0.2, 0,0,0,15, 4,0,0,15, 4,2,0,15, 0,2,0,15\nEND 0\n",
  "CROOF_ 1, 2, 3, 4, 0,0, 4,0, 2, 30, 0.2, 0,0,0,15, 4,0,0,15, 4,2,0,15, 0,2,0,15\nEND 0\n",
  "CROOF_ 1, 2, 3, 4, 0,0, 4,0, 2, 90, 0.2, 0,0,0,15, 4,0,0,15, 4,2,0,15, 0,2,0,15\nEND 0\n",
  "CROOF_ 1, 2, 3, 4, 0,0, 4,0, 2, 30, 0.2, 0,0,0,15, 4,0,0,15, 4,2,0,15, 0,2,0,8\nEND 0\n",
  "SLAB 0.2, 1, 0,0,2, 1,0,2, 1,1,3, 0,1,2\nEND 0\n",
  "SLAB_ 0.2, 1, 0,0,2,15, 1,0,2,15, 1,1,3,15, 0,1,2,15\nEND 0\n",
  "CSLAB_ 1, 2, 3, 0.2, 1, 0,0,2,15, 1,0,2,15, 1,1,3,15, 0,1,2,15\nEND 0\n",
  "SLAB_ 0.2, 1, 0,0,2,15, 1,0,2,15, 1,1,3,15, 0.5,1,2,15\nEND 0\n",
  "BWALL_ 1, 2, 3\nEND 0\n",
  "BLOCK 1, 2, 3\nEND 0\n",
  "BLOCK 0, 2, 3\nEND 0\n",
  "BLOCK 0, 0, 3\nEND 0\n",
  "BRICK -1, 2, 3\nEND 0\n",
  "BLOCK 1E300*1E300, 2, 3\nEND 0\n",
  "BLOCK 1, 2\nEND 0\n",
  "CYLIND 2, 1\nEND 0\n",
  "CYLIND 0, 1\nEND 0\n",
  "CYLIND -2, 1\nEND 0\n",
  "CYLIND 2, 0\nEND 0\n",
  "CYLIND 2, -1\nEND 0\n",
  "CYLIND 2, 1E300*1E300\nEND 0\n",
  "CONE 2, 1, 0.5, 90, 90\nEND 0\n",
  "CONE 0, 1, 0.5, 90, 90\nEND 0\n",
  "CONE 2, 1, 1, 60, 90\nEND 0\n",
  "CONE 0, 0, 0, 90, 90\nEND 0\n",
  "SPHERE 1\nEND 0\n",
  "SPHERE -1\nEND 0\n",
  "SPHERE 0\nEND 0\n",
  "ELLIPS 2, 1\nEND 0\n",
  "ELLIPS -2, 1\nEND 0\n",
  "ELLIPS 0, 1\nEND 0\n",
  "ELBOW 2, 90, 0.5\nEND 0\n",
  "ELBOW 2, -90, 0.5\nEND 0\n",
  "ELBOW 0.2, 90, 0.5\nEND 0\n",
  "ELBOW 2, 0, 0.5\nEND 0\n",
  "ELBOW 2, 1E300*1E300-1E300*1E300, 0.5\nEND 0\n",
  "PYRAMID 4, 2, 5\nEND 0\n",
  "PYRAMID 4, 2, 1\nEND 0\n",
  "PYRAMID 2, 2, 5\nEND 0\n",
  "PYRAMID 4, 2.4, 2.6\nEND 0\n",
  "RECT 2, 3\nEND 0\n",
  "RECT 0, 3\nEND 0\n",
  "POLY 4, 0,0, 2,0, 2,2, 0,2\nEND 0\n",
  "POLY_ 5, 0,0,15, 4,0,15, 4,4,15, 0,4,15, 1,1,-1, 2,1,15, 2,2,15, 1,2,15\nEND 0\n",
  "POLY_ 4, 0,0,15, 4,0,15, 4,4,15, 0,4,15, 2,2,15\nEND 0\n",
  "POLY_ 4, 0,0,15, 0,0,15, 0,0,15, 0,0,15\nEND 0\n",
  "PLANE 3, 0,0,0, 2,0,0, 0,2,2\nEND 0\n",
  "PLANE 3, 0,0,0, 2,0,0, 0,0,0\nEND 0\n",
  "PLANE_ 4, 0,0,0,15, 2,0,0,15, 2,2,1,15, 0,2,1,15\nEND 0\n",
  "PLANE_ 4, 0,0,0,15, 2,0,0,15, 2,2,1,-1, 0,2,1,15\nEND 0\n",
  "CIRCLE 1\nARC 1, 0, 90\nLIN_ 0,0,0, 1,1,1\nTEXT 0,0,0,\"x\"\nPICTURE 0,0\nLIGHT 1,1\nEND 0\n",
  "ARMC 1, 2\nARME 1, 2\nEND 0\n",
  "RESOL 200000\nCYLIND 2, 1\nEND 0\n",
  "RESOL 100000\nRESOL 100000\nCYLIND 1, 1\nEND 0\n",
  "TOLER 0.001\nSPHERE 2\nEND 0\n",
  "RADIUS 1, 2\nCYLIND 1, 1.5\nEND 0\n",
  "ADDZ 2\nMULX 3\nROTY 45\nBLOCK 1,1,1\nEND 0\n",
  "MATERIAL 2\nCYLIND 1, 1\nPRISM_ 3, 1, 0,0,15, 1,0,15, 0,1,15\nEND 0\n",
];
for (const [i, text] of FIXED_3D.entries()) lit(`fixed ${i} 3d`, text);

// ---- the public projects: every 3D script of every library part, with its PARD defaults and its project's macros -----

const roots = process.env.ARCHICAD_SAMPLES ? [process.env.ARCHICAD_SAMPLES] : [join(homedir(), "Desktop/openvwx-scratch/version-samples/pln")];
const publicCases: { c: Case; macros: Map<string, MacroIn> }[] = [];
let projects = 0;
for (const path of roots.flatMap(filesUnder)) {
  const objects = objectsInFile(readFileSync(path), null);
  const files = readLibraryFiles(objects).files.filter((f) => f.gsm);
  if (!files.length) continue;
  projects++;
  const all = new Map<string, MacroIn>();
  for (const f of files) {
    const gsm = f.gsm!;
    const master = gsmScript(f.bytes, gsm, "1DSC");
    const withMaster = (section: string): string | null => {
      const own = gsmScript(f.bytes, gsm, section);
      return own === null ? null : master === null ? own : `${master}\n${own}`;
    };
    let params: [string, unknown][] = [];
    try {
      params = readGdlParams(f.bytes).map((p: GdlParam) => [p.name.toUpperCase(), pardValue(p)]);
    } catch {
      params = [];
    }
    all.set(f.fileName.replace(/\.gsm$/i, ""), { master, script2d: withMaster("2DSC"), script3d: withMaster("3DSC"), params });
  }
  for (const f of files) {
    const gsm = f.gsm!;
    const name = f.fileName.replace(/\.gsm$/i, "");
    const master = gsmScript(f.bytes, gsm, "1DSC");
    const mine = all.get(name)!;
    let vars: [string, unknown][] = [];
    try {
      vars = readGdlParams(f.bytes).map((p: GdlParam) => [p.name.toUpperCase(), pardValue(p)]);
    } catch {
      vars = [];
    }
    // the 3D run is the part's 3D script with its master in front (host.ts: scripts.script3d ?? scripts.master)
    const text = mine.script3d ?? master;
    if (text === null || text.length === 0) continue;
    const c: Case = {
      label: `${path.split("/").pop()} ${f.fileName} 3d`,
      text,
      kind: "3d",
      vars,
      globals: [
        ["GLOB_CONTEXT", 2],
        ["GLOB_SCRIPT_TYPE", 2],
      ],
      macros: new Map(),
      requests: [],
      attributes: [],
      budget: PUBLIC_BUDGET,
    };
    publicCases.push({ c, macros: reachable(c.text, all) });
  }
}
const publicSet = publicCases.filter((_, i) => i % STRIDE === 0);
// GDL_DUMP=<file>: writes the TypeScript's run of every public 3D case (its bodies, warnings, plan) as JSON and stops, so two
// trees' results can be compared before and after a change (`cmp` of the two files).
if (process.env.GDL_DUMP) {
  const dump = publicSet.map(({ c, macros }) => [c.label, tsRun(c, macroParts(macros))]);
  writeFileSync(process.env.GDL_DUMP, JSON.stringify(dump, (_k, v) => (v instanceof Map ? [...v] : v === undefined ? null : v)));
  console.log(`dumped ${dump.length} public 3D runs`);
  process.exit(0);
}
console.log(`${publicSet.length} public 3D scripts in ${projects} projects (stride ${STRIDE})`);

// ---- made-up 3D scripts from a seed -----------------------------------------------------------------------------

let seed = 7717;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)];

const NUM = ["0", "1", "-1", "0.5", "2", "-0", "3.25", "1E300*1E300", "-1E300*1E300", "1E300*1E300-1E300*1E300", "0.001", "100", "100000", "360", "90", "-90", "180", "45", "5", "8", "0.2", "2.5", "-2", "12"];
const STR = ['"A"', '""', '"Rod"', '"ß"', '"😀"'];
const LONE = `"x${"\uD800"}y"`;
const VARS = ["A", "B", "X", "Y", "NSP", "PI", "ARR[1]", "GLOB_CONTEXT", "NTR()", "M[1,2]"];
const STATUS = ["0", "1", "2", "3", "4", "5", "8", "9", "15", "64", "65", "79", "-1", "-1", "100", "101", "104", "108", "114", "115", "200", "201", "250", "300", "315", "400", "500", "600", "604", "700", "800", "900", "915", "1000", "1004", "1100", "2000", "2004", "3000", "3004", "4000", "4004", "4360", "5000", "-5", "-100", "1E300*1E300-1E300*1E300", "2.5"];
const MASKS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "-1", "1E300*1E300-1E300*1E300", "2.5"];

/** An argument: mostly numbers, some strings, some variables and expressions, and rarely a lone surrogate. */
function arg(): string {
  const k = int(24);
  if (k < 14) return pick(NUM);
  if (k < 17) return pick(STR);
  if (k < 19) return pick(VARS);
  if (k < 20) return `${pick(NUM)} ${pick(["+", "-", "*", "/"])} ${pick(NUM)}`;
  if (k < 21) return LONE;
  return pick(["TRUE", "FALSE", "NOT 1", "-A"]);
}

/** A polygon list: a count (sometimes wrong), then rows of x, y and (for w 3, 5 and 4) the values the row takes. */
function rowsText(w: number, rows: number): string {
  const out: string[] = [];
  for (let r = 0; r < rows; r++) {
    out.push(pick(NUM.concat(["A"])), pick(NUM));
    if (w === 3) out.push(pick(STATUS));
    if (w === 4) out.push(pick(STATUS), pick(["0", "1", "2", "7"]));
    if (w === 5) out.push(pick(["0", "0", "0", "1"]), pick(STATUS), pick(["0", "1", "5"]));
  }
  return out.join(", ");
}

/** The arguments of one command, with a random count (the expected one, a little more or less) and random values. */
function argsFor(n: number): string {
  const count = Math.max(0, n + pick([0, 0, 0, 0, 0, 1, -1, 2, -2]));
  return Array.from({ length: count }, () => arg()).join(", ");
}

/** One 3D command line, with a random shape of arguments. */
// F3c generator additions (inserted before `default:` of command3d)
const triples = (n: number): string => Array.from({ length: n }, () => `${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}`).join(", ");
const path4 = (n: number): string => Array.from({ length: n }, () => `${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}`).join(", ");
const quads = (n: number): string => Array.from({ length: n }, () => `${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(STATUS)}`).join(", ");
const edgeList = (n: number): string => Array.from({ length: n }, () => pick(["1", "2", "-1", "-2", "3", "0", "4", "-3", "9"])).join(", ");
const SIDES = ["2", "3", "4", "5"];
function coonsText(): string {
  const n = pick(SIDES), m = pick(SIDES);
  return `COONS ${n}, ${m}, ${pick(MASKS)}, ${triples(2 * Number(n) + 2 * Number(m))}`;
}
function gridText(): string {
  const m = Number(pick(SIDES)), n = Number(pick(SIDES));
  const heights = Array.from({ length: m * n }, () => pick(NUM)).join(", ");
  return `MESH ${pick(NUM)}, ${pick(NUM)}, ${m}, ${n}, ${pick(MASKS)}, ${heights}`;
}

function command3d(): string {
  const k = int(84);
  switch (k) {
    case 0: return `BLOCK ${argsFor(3)}`;
    case 1: return `BRICK ${argsFor(3)}`;
    case 2: return `CYLIND ${argsFor(2)}`;
    case 3: return `CONE ${argsFor(5)}`;
    case 4: return `SPHERE ${argsFor(1)}`;
    case 5: return `ELLIPS ${argsFor(2)}`;
    case 6: return `ELBOW ${argsFor(3)}`;
    case 7: return `PYRAMID ${argsFor(3)}`;
    case 8: return `RECT ${argsFor(2)}`;
    case 9: return `POLY ${Math.max(0, int(7))}, ${rowsText(2, 1 + int(5))}`;
    case 10: return `POLY_ ${Math.max(0, int(7))}, ${rowsText(3, 1 + int(6))}`;
    case 11: return `PLANE ${Math.max(0, int(6))}, ${rowsText(2, 1 + int(4)).replace(/^/, "0, ")}`;
    case 12: return `PLANE_ ${Math.max(0, int(6))}, 0, 0, 0, ${pick(STATUS)}, 2, 0, 1, 15, 2, 2, 1, ${pick(STATUS)}, 0, 2, 0, 15`;
    case 13: return `PRISM ${argsFor(2)}, ${rowsText(2, 1 + int(5))}`;
    case 14: return `PRISM_ ${argsFor(2)}, ${rowsText(3, 1 + int(6))}`;
    case 15: return `CPRISM_ ${argsFor(3)}, ${argsFor(2)}, ${rowsText(3, 1 + int(5))}`;
    case 16: return `CPRISM_{2} ${argsFor(3)}, ${argsFor(2)}, ${rowsText(5, 1 + int(5))}`;
    case 17: return `CPRISM_{3} ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(MASKS)}, ${pick(NUM)}, ${pick(NUM)}, ${rowsText(5, 1 + int(5))}`;
    case 18: return `CPRISM_{4} ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(MASKS)}, ${pick(NUM)}, ${pick(NUM)}, ${rowsText(5, 1 + int(5))}`;
    case 19: return `BPRISM_ ${argsFor(3)}, ${argsFor(2)}, ${rowsText(3, 1 + int(6))}`;
    case 20: return `SPRISM_ ${argsFor(3)}, ${argsFor(6)}, ${rowsText(3, 1 + int(6))}`;
    case 21: return `SPRISM_{2} ${argsFor(3)}, ${argsFor(12)}, ${rowsText(4, 1 + int(5))}`;
    case 22: return `FPRISM_ ${argsFor(4)}, ${rowsText(3, 1 + int(6))}`;
    case 23: return `HPRISM_ ${argsFor(4)}, ${pick(STATUS)}, ${rowsText(3, 1 + int(6))}`;
    case 24: return `CROOF_ ${argsFor(3)}, ${argsFor(7)}, ${rowsText(4, 1 + int(5))}`;
    case 25: return `SLAB ${argsFor(2)}, ${rowsText(3, 1 + int(5))}`;
    case 26: return `SLAB_ ${argsFor(2)}, ${rowsText(4, 1 + int(5))}`;
    case 27: return `CSLAB_ ${argsFor(3)}, ${argsFor(2)}, ${rowsText(4, 1 + int(5))}`;
    case 28: return `BWALL_ ${argsFor(3)}`;
    case 29: return `CIRCLE ${argsFor(3)}`;
    case 30: return `ARC ${argsFor(5)}`;
    case 31: return `LIN_ ${argsFor(4)}`;
    case 32: return `TEXT ${argsFor(3)}`;
    case 33: return `PICTURE ${argsFor(2)}`;
    case 34: return `LIGHT ${argsFor(2)}`;
    case 35: return `ARMC ${argsFor(2)}`;
    case 36: return `ARME ${argsFor(2)}`;
    case 37: return `RESOL ${pick(NUM)}`;
    case 38: return `TOLER ${pick(NUM)}`;
    case 39: return `RADIUS ${pick(NUM)}, ${pick(NUM)}`;
    case 40: return `MATERIAL ${pick(NUM.concat(STR))}`;
    case 41: return `ADDZ ${pick(NUM)}`;
    case 42: return `ROTX ${pick(NUM)}`;
    case 43: return `MULY ${pick(NUM)}`;
    case 44: return `PEN ${pick(NUM)}`;
    case 45: return `EXTRUDE ${argsFor(3)}`;
    case 46: return `REVOLVE ${argsFor(3)}`;
    case 47: return `VERT ${argsFor(3)}`;
    case 48: return `BODY ${argsFor(2)}`;
    case 49: return `CUTPLANE ${argsFor(6)}`;
    case 50: return `CYLIND ${pick(NUM)}, ${pick(NUM)}`;
    case 51: return `SPHERE ${pick(NUM)}`;
    case 52: return `ELBOW ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}`;
    case 53: return `BLOCK ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}`;
    case 54: return `RECT ${pick(NUM)}, ${pick(NUM)}`;
    case 55: return `CONE ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}`;
    case 56: return `PYRAMID ${pick(NUM)}, ${pick(NUM)}, ${pick(MASKS)}`;
    case 57: return `FPRISM_ ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}`;
    case 58: return `CROOF_ ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}`;
    case 59: return `SLAB_ ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}`;
    case 60: return `EXTRUDE ${pick(["3", "4", "1", "0", "-1"])}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(MASKS)}, ${rowsText(3, 1 + int(5))}`;
    case 61: return `REVOLVE ${pick(["3", "4", "5", "0"])}, ${pick(NUM)}, ${pick(MASKS)}, ${rowsText(3, 1 + int(5))}`;
    case 62: return `REVOLVE{2} ${pick(["3", "4"])}, ${pick(NUM)}, ${pick(NUM)}, ${pick(MASKS)}, ${pick(NUM)}, ${rowsText(4, 1 + int(5))}`;
    case 63: return `REVOLVE{${pick(["3", "4", "5"])}} ${pick(["3", "4"])}, ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${pick(MASKS)}, ${pick(NUM)}, ${pick(NUM)}, ${rowsText(4, 1 + int(5))}`;
    case 64: { const n = 1 + int(4); return `RULED ${n + 2}, ${pick(MASKS)}, ${rowsText(3, n + 2)}, ${triples(n + 2)}`; }
    case 65: { const n = 1 + int(4); return `RULED{2} ${n + 2}, ${pick(MASKS)}, ${rowsText(3, n + 2)}, ${triples(n + 2)}`; }
    case 66: { const n = 1 + int(4), m = 1 + int(4); return `SWEEP ${n + 2}, ${m + 1}, ${pick(NUM)}, ${pick(NUM)}, ${pick(MASKS)}, ${rowsText(3, n + 2)}, ${triples(m + 1)}`; }
    case 67: { const n = 1 + int(4), m = 1 + int(4); return `TUBE ${n + 2}, ${m + 2}, ${pick(MASKS)}, ${rowsText(3, n + 2)}, ${path4(m + 2)}`; }
    case 68: { const n = 1 + int(4), m = 1 + int(4); return `TUBE{2} ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${n + 2}, ${m + 2}, ${pick(MASKS)}, ${rowsText(4, n + 2)}, ${pick(NUM)}, ${path4(m + 2)}`; }
    case 69: { const n = 1 + int(4), m = 1 + int(4); return `TUBEA ${n + 2}, ${m + 2}, ${pick(MASKS)}, ${rowsText(3, n + 2)}, ${triples(m + 2)}`; }
    case 70: return coonsText();
    case 71: return `COONS{2} ${coonsText().slice(6)}`;
    case 72: return gridText();
    case 73: { const n = 3 + int(3); return `MASS ${pick(NUM)}, ${pick(NUM)}, ${pick(NUM)}, ${n}, 0, ${pick(MASKS)}, ${pick(NUM)}, ${quads(n)}`; }
    case 74: { const n = 3 + int(3); return `PGON ${n}, 0, 15, ${edgeList(n)}`; }
    case 75: { const n = 3 + int(3); return `PGON{2} ${n}, 0, 15, ${pick(["0", "6", "262"])}, ${Array.from({ length: 12 }, () => pick(NUM)).join(", ")}, ${edgeList(n)}`; }
    case 76: return `VERT ${argsFor(3)}`;
    case 77: return `EDGE ${argsFor(2)}`;
    case 78: return `TEVE ${argsFor(5)}`;
    case 79: return `BINARY ${pick(["0", "1", "2", "-1"])}, ${pick(["1", "2"])}, ${pick(["0", "1", "2", "3"])}`;
    case 80: return `ELBOW 1E9, 1E9, 360`;
    case 81: return `RESOL ${pick(["1000000", "1E9", "1E6"])}\nCYLIND ${pick(["1", "2"])}, 1`;
    case 82: return `PYRAMID ${pick(["1E9", "100000", "1E6"])}, 1, 5`;
    case 83: return `RESOL ${pick(["1E9", "1E6"])}\nREVOLVE 3, 360, 15, ${rowsText(3, 20)}`;
    default: return `${pick(["PRISM_", "POLY_", "CPRISM_{3}", "SPRISM_{2}"])} ${pick(["3", "4", "5"])}, ${rowsText(pick([2, 3, 4, 5]), 1 + int(4))}`;
  }
}

/** A made-up 3D script: a few lines with the 3D commands, sometimes a stack change first and a RESOL. */
function madeUp3d(): string {
  const lines: string[] = [];
  if (rand() < 0.1) lines.push(`RESOL ${pick(["1E6", "1E9", "1000000"])}`);
  if (rand() < 0.3) lines.push(`${pick(["ADD", "ROT", "MUL"])}${pick(["X", "Y", "Z", ""])} ${pick(NUM)}`);
  if (rand() < 0.2) lines.push(`RESOL ${pick(["1", "3", "8", "36", "100", "-1", "0.5"])}`);
  if (rand() < 0.1) lines.push(`TOLER ${pick(["0.01", "0.5", "1", "0", "-1"])}`);
  if (rand() < 0.1) lines.push(`MATERIAL ${pick(["1", "2", "0", "-1", "\"Rod\""])}`);
  const n = 1 + int(3);
  for (let i = 0; i < n; i++) lines.push(command3d());
  lines.push("END 0");
  return lines.join("\n") + "\n";
}

const madeCases: { c: Case; macros: Map<string, MacroIn> }[] = [];
for (let i = 0; i < MADE; i++) {
  const text = madeUp3d();
  // a budget that runs out part way: the bodies a run makes are cut short by it (cut to the room left), and the budget warns
  const budget = pick([40, 300, 3000, CASE_BUDGET]);
  madeCases.push({ c: { label: `made ${i} 3d`, text, kind: "3d", vars: [], globals: [], macros: EMPTY_MACROS, requests: [], attributes: [], budget }, macros: EMPTY_MACROS });
}

// ---- go ----------------------------------------------------------------------------------------------------------

const all = [...checkCases, ...publicSet, ...madeCases];
const t0 = performance.now();
await batch(all, "3d scripts");
console.log(`compared ${counts.compared}: ${counts.finished} finished in the module, ${counts.handed} handed to the TypeScript; ${counts.refused} refused by the TypeScript too (parse errors)`);
console.log("finished in the module, by 3D command named in the script:");
for (const [name, n] of [...finishedBy].sort((a, b) => b[1] - a[1])) console.log(`  finished ${n} ${name}`);
console.log("handed to the TypeScript, by the commands the script names (a run naming two counts under both):");
for (const [key, n] of [...handedBy].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`  handed ${n} ${key}`);
console.log("handed to the TypeScript, by reason:");
for (const [why, n] of [...handedWhy].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  handed ${n} ${why}`);
console.log(`batch took ${Math.round(performance.now() - t0)} ms`);
for (const r of slowest.sort((a, b) => b.tsMs + b.wasmMs - (a.tsMs + a.wasmMs)).slice(0, 5)) console.log(`  slowest ${r.label}: TypeScript ${Math.round(r.tsMs)} ms, module ${Math.round(r.wasmMs)} ms`);
console.log(`${runsWithBodies} of the compared runs make bodies, ${bodiesCompared} faces in all`);
// Probe 324: signedVolume, bit for bit, on literal face sets (a box, a tetrahedron, an empty list, a NaN point).
{
  const box = [
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1]],
    [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]],
    [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]],
    [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]],
  ];
  const tetra = [[[0, 0, 0], [2, 0, 0], [0, 3, 0], [0, 0, 4]]];
  const nan = [[[0, 0, 0], [1, NaN, 0], [0, 1, 0]]];
  const cases: number[][][][] = [box, tetra, [], nan];
  let bad = 0;
  for (const faces of cases) {
    const want = signedVolume(faces.map((pts) => ({ pts, material: 0 })));
    const got = wasm.strict(324, faces) as number;
    if (!Object.is(got, want)) bad++;
  }
  check(bad === 0, "probe 324 (signedVolume) agrees with the TypeScript on literal face sets");
}


// Probe 325: brepFaces (the B-rep faces BODY and BINARY share), bit for bit, on made-up polygon lists: holes, NaN corners,
// edges and corners out of range, fractional indices, zero edges, both orientations.
let seedB = 12345;
const rndB = (): number => (seedB = (Math.imul(seedB, 1103515245) + 12345) >>> 0) / 4294967296;
const riB = (k: number): number => Math.floor(rndB() * k);
{
  let bad = 0;
  const N = 400;
  for (let t = 0; t < N; t++) {
    const nv = 1 + riB(7), ne = riB(9), np = 1 + riB(5);
    const verts: number[][] = Array.from({ length: nv }, () => [rndB() * 4 - 2, rndB() * 4 - 2, riB(3) === 0 ? 0 : rndB() * 2 - 1]);
    if (riB(20) === 0) verts[0][1] = NaN;
    const edges = Array.from({ length: ne }, () => ({ a: riB(nv + 1) - 1 + (riB(15) === 0 ? 0.5 : 0), b: riB(nv + 1) - 1 }));
    const pgons = Array.from({ length: np }, () =>
      Array.from({ length: 1 + riB(5) }, () => (riB(8) === 0 ? 0 : (riB(2) ? 1 : -1) * (1 + riB(ne + 1)))),
    );
    const material = riB(4) ? 1 + riB(5) : -1;
    const got = wasm.strict(325, { verts, edges: edges.map((e) => [e.a, e.b]), pgons, material });
    const want = brepFaces({ verts, edges, pgons } as never, material);
    if (differ(got, want)) bad++;
  }
  check(bad === 0, `probe 325 (brepFaces) agrees with the TypeScript on ${N} made-up polygon lists`);
}

// Probes 326 and 327: binaryLayoutProblem and readBinary3d on made-up 3DBN sections (both layouts, consistent and cut or
// scrambled), against the TypeScript's reader, bit for bit.
function binaryMade(): Uint8Array {
  const layout = riB(2) ? 4020 : 4012;
  const L = layout === 4020 ? { header: 0x54, rec: 136, ranges: 0x30, pgon: 32, pgonFirst: 4, edge: 24, edgeA: 2 } : { header: 0x4c, rec: 76, ranges: 0x24, pgon: 28, pgonFirst: 3, edge: 20, edgeA: 1 };
  const nBodies = 1 + riB(2), nPgon = 1 + riB(4), nPedge = 2 + riB(8), nEdge = 1 + riB(6), nVert = 2 + riB(6), nNorm = riB(3);
  const size = L.header + nBodies * L.rec + nPgon * L.pgon + nPedge * 4 + nEdge * L.edge + nVert * 24 + nNorm * 24;
  const buf = new ArrayBuffer(Math.max(size, 0x30));
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  u8.set([0x4e, 0x42, 0x44, 0x33, 0x57, 0x57], 0);
  dv.setUint32(0x10, layout, true);
  dv.setUint32(0x18, nBodies, true);
  dv.setUint32(0x1c, nPgon, true);
  dv.setUint32(0x20, nPedge, true);
  dv.setUint32(0x24, nEdge, true);
  dv.setUint32(0x28, nVert, true);
  dv.setUint32(0x2c, nNorm, true);
  const pgonAt = L.header + nBodies * L.rec, pedgeAt = pgonAt + nPgon * L.pgon, edgeAt = pedgeAt + nPedge * 4, vertAt = edgeAt + nEdge * L.edge;
  for (let b = 0; b < nBodies; b++) {
    const r = L.header + b * L.rec + L.ranges;
    const ranges = [[1, nPgon], [1, nPedge], [1, nEdge], [1, nVert]];
    ranges.forEach(([lo, hi], k) => {
      dv.setInt32(r + 8 * k, lo, true);
      dv.setInt32(r + 8 * k + 4, riB(12) === 0 ? hi + 1 : hi, true);
    });
  }
  for (let k = 0; k < nPgon; k++) {
    const first = riB(nPedge), last = first + riB(nPedge - first);
    dv.setInt32(pgonAt + k * L.pgon + 4 * L.pgonFirst, riB(15) === 0 ? -1 : first, true);
    dv.setInt32(pgonAt + k * L.pgon + 4 * L.pgonFirst + 4, last, true);
  }
  for (let k = 0; k < nPedge; k++) dv.setInt32(pedgeAt + 4 * k, (riB(2) ? 1 : -1) * (1 + riB(nEdge + (riB(10) === 0 ? 3 : 0))), true);
  for (let k = 0; k < nEdge; k++) {
    dv.setInt32(edgeAt + k * L.edge + 4 * L.edgeA, riB(nVert + 1) - (riB(12) === 0 ? 1 : 0), true);
    dv.setInt32(edgeAt + k * L.edge + 4 * L.edgeA + 4, riB(nVert), true);
  }
  for (let k = 0; k < nVert * 3; k++) dv.setFloat64(vertAt + 8 * k, rndB() * 10 - 5, true);
  if (riB(10) === 0) return u8.slice(0, Math.floor(size / 2));
  if (riB(15) === 0) u8[riB(4)] ^= 0x20;
  return u8;
}
{
  let bad = 0, parsed = 0, refused = 0;
  const N = 300;
  for (let t = 0; t < N; t++) {
    const bytes = binaryMade();
    const wantProblem = binaryLayoutProblem(bytes);
    if (wasm.strict(326, bytes) !== wantProblem) bad++;
    const want = readBinary3d(bytes);
    if (want === null) refused++;
    else parsed++;
    if (differ(wasm.strict(327, bytes), want)) bad++;
  }
  check(bad === 0, `probes 326 and 327 (binaryLayoutProblem, readBinary3d) agree with the TypeScript on ${N} made-up 3DBN sections (${parsed} read, ${refused} refused)`);
}

check(firstDiff === "" && failures === 0, `every 3D run the module finishes agrees with the TypeScript${firstDiff ? ` (first: ${firstDiff})` : ""}`);

// ---- the budget: the public runs, with the arc charges, give the same results as with a budget that never runs out -----

let budgetDiffs = 0;
let budgetBlind = 0;
for (const { c, macros } of publicSet) {
  const parts = macroParts(macros);
  const a = tsRun({ ...c, budget: PUBLIC_BUDGET }, parts);
  const b = tsRun({ ...c, budget: 1e12 }, parts);
  if (a === null) continue;
  if (differ(a, b)) budgetDiffs++;
  const w = (a as { warnings: Map<string, number> }).warnings;
  if (w.has("budget")) budgetBlind++;
}
check(budgetDiffs === 0, `the arc charges change no public 3D run (${budgetDiffs} differ; ${budgetBlind} run out of the budget)`);

// ---- timing: the 3D runs that finish in the module, warm, module against TypeScript ----------------------------------

const finishedCases = all.filter(({ c, macros }) => {
  try {
    wasm.strict(320, wasmInput(c, macros));
    return true;
  } catch {
    return false;
  }
});
const tsMs = (): number => {
  const t = performance.now();
  for (const { c, macros } of finishedCases) tsRun(c, macroParts(macros));
  return performance.now() - t;
};
const modMs = (): number => {
  const t = performance.now();
  for (const { c, macros } of finishedCases) {
    try {
      wasm.strict(320, wasmInput(c, macros));
    } catch {
      /* handed over: not timed */
    }
  }
  return performance.now() - t;
};
const best = (f: () => number): number => Math.min(f(), f());
console.log(`timing over ${finishedCases.length} 3D runs that finish in the module (warm, best of 2, parsing included on the TypeScript side): TypeScript ${Math.round(best(tsMs))} ms, module ${Math.round(best(modMs))} ms`);
console.log(failures === 0 ? "all passed" : `${failures} failed`);
if (failures) process.exit(1);
