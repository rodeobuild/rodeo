// Checks the building model with the placed library parts' runs routed through archicad.wasm (gdlRoute.ts, operation 480,
// one call per project) against the TypeScript-only path (wasm.use(null): makeLibrary and runPart, as before), to the bit:
//   - the whole building model (archicadBuilding) of every public project (under ARCHICAD_SAMPLES, default
//     ~/Desktop/openvwx-scratch/version-samples: pln and plan), both ways;
//   - the routed runs of every placed part against runPart, part by part, and how many the module handed over;
//   - timings, warm, best of several: the parts stage (the module's one call with its input and output against the
//     TypeScript's makeLibrary and runPart of every part), and the whole build and the whole open (read and build) of the
//     largest public project, both ways.
// A trap or any difference is a failure. Without the projects the check says so and exits 0.

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { readArchicad, type ArchicadRead } from "./read.ts";
import { archicadBuilding } from "./building.ts";
import { makeLibrary, runPart, type PartRun, type Placeable } from "./gdl/host.ts";
import { PartMaterials } from "./gdl/runtime.ts";
import { hostRead, recordOf, routedRuns } from "./gdlRoute.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), "archicad.wasm loads");

const SAMPLES = process.env.ARCHICAD_SAMPLES ?? `${homedir()}/Desktop/openvwx-scratch/version-samples`;
const projectRoots = [join(SAMPLES, "pln"), join(SAMPLES, "plan")].filter((d) => existsSync(d));

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln)$/i.test(name)) out.push(p);
  }
  return out.sort();
}

const projects = projectRoots.flatMap(filesUnder).map((path) => ({ path, size: statSync(path).size }));
if (!projects.length) {
  console.log(`skipped: no public projects under ${SAMPLES}`);
  process.exit(0);
}

/** A project read by ranges, as the decoders read it (the whole ArchicadRead). */
async function readProject(path: string): Promise<ArchicadRead> {
  const size = statSync(path).size;
  const fd = openSync(path, "r");
  try {
    const at = async (off: number, len: number): Promise<Uint8Array> => {
      const b = Buffer.alloc(len);
      readSync(fd, b, 0, len, off);
      return new Uint8Array(b.buffer, b.byteOffset, len);
    };
    return await readArchicad(at, size);
  } finally {
    closeSync(fd);
  }
}

/** Every placed part of a read, in the order the building model's stages run them (doors, windows, objects, lamps). */
function partsOf(arch: ArchicadRead): Placeable[] {
  const lp = arch.libparts;
  return [...lp.doors, ...lp.windows, ...lp.objects, ...lp.lamps];
}

/** The building model with the module's runs (wasm in use), or with the TypeScript only (wasm.use(null), then back). */
async function buildBoth(arch: ArchicadRead, name: string): Promise<{ routed: unknown; ts: unknown; routedMs: number; tsMs: number }> {
  const t0 = performance.now();
  const routed = archicadBuilding(arch, name, () => 0);
  const routedMs = performance.now() - t0;
  await wasm.use(null);
  const t1 = performance.now();
  const ts = archicadBuilding(arch, name, () => 0);
  const tsMs = performance.now() - t1;
  await wasm.use(wasmBytes);
  return { routed, ts, routedMs, tsMs };
}

let totalParts = 0;
let handedTotal = 0;
let runsWithBodies = 0;
const diffs: string[] = [];
let largest: { path: string; size: number } | null = null;

for (const pr of projects) {
  const name = pr.path.split("/").pop() ?? pr.path;
  const arch = await readProject(pr.path);
  const parts = partsOf(arch);
  // the module's runs, part by part: the TypeScript's runs, and how many the module handed over
  // (as the building model does: the library goes over when the read has one, even an empty one)
  const runs = arch.library ? routedRuns(arch, arch.library, parts) : null;
  check(!arch.library || runs !== null, `${name}: the module answers the parts (${parts.length} placed${arch.library ? "" : ", no library"})`);
  if (runs) {
    const lib = makeLibrary(arch, arch.library ?? []);
    let handed = 0;
    parts.forEach((p, i) => {
      const got = runs.get(p);
      if (got === "ts") {
        handed++;
        return;
      }
      let want: PartRun | null = null;
      if (lib) {
        try {
          want = runPart(lib, p);
        } catch {
          want = null;
        }
      }
      if (got && want && want.bodies.length) runsWithBodies++;
      const d = differ(got ? stripMs(got) : got, want ? stripMs(want) : want);
      if (d) diffs.push(`${name} part ${i} (${p.guid}): ${d.slice(0, 200)}`);
    });
    handedTotal += handed;
    totalParts += parts.length;
    console.log(`${name}: ${parts.length} placed parts, ${handed} handed to the TypeScript`);
  }
  const { routed, ts, routedMs, tsMs } = await buildBoth(arch, name);
  const d = differ(routed, ts);
  if (d) diffs.push(`${name} building model: ${d.slice(0, 300)}`);
  check(!d, `${name}: the building model is the same routed and in TypeScript (${routedMs.toFixed(0)} ms routed, ${tsMs.toFixed(0)} ms TypeScript, one build each)`);
  if (!largest || pr.size > largest.size) largest = pr;
}

/** A run without its wall-clock time (the module's runs have none; no part of the model reads it), its objects' keys in order. */
function stripMs(r: PartRun): unknown {
  const { ms: _ms, materials, ...rest } = r;
  void _ms;
  // the materials a run defines, by index: the module's PartMaterials keeps no names (no part of the model reads them)
  const defined: unknown[] = [];
  for (let i = 0; ; i++) {
    const d = materials.get(PartMaterials.BASE + i);
    if (!d) break;
    defined.push([PartMaterials.BASE + i, { rgb: [...d.rgb], transparency: d.transparency, textured: d.textured, cutOut: d.cutOut }]);
  }
  return sortKeys({ ...rest, materials: defined });
}

/** The value with every plain object's keys sorted (the order of keys is not what a run is). */
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object" && !(v instanceof Map) && !ArrayBuffer.isView(v)) {
    const o = v as Record<string, unknown>;
    return Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortKeys(o[k])]));
  }
  return v;
}

check(totalParts > 0 && handedTotal < totalParts, `the parts agree with runPart: ${diffs.length} differ, ${handedTotal} of ${totalParts} handed over, ${runsWithBodies} with bodies`);
for (const m of diffs) console.log("  DIFF", m);
check(diffs.length === 0, "every routed part and building model agrees with the TypeScript");

// ---- timings on the largest public project -------------------------------------------------------------------

if (largest) {
  const big = largest;
  const arch = await readProject(big.path);
  const parts = partsOf(arch);
  const files = arch.library ?? [];
  const bigName = big.path.split("/").pop() ?? "";
  // the parts stage: the TypeScript's makeLibrary and runPart of every part, against the module's one call (its input
  // built, the call and the runs read back, each in turn); interleaved, best of three each, warm
  const tsStage: number[] = [];
  const routedStage: number[] = [];
  const inputStage: number[] = [];
  const callStage: number[] = [];
  const input = () => ({
    read: hostRead(arch),
    files: files.filter((f) => f.gsm).map((f) => ({ fileName: f.fileName, guid: f.guid, library: f.library ?? null, bytes: f.bytes })),
    parts: parts.map(recordOf),
  });
  for (let k = 0; k < 3; k++) {
    let t0 = performance.now();
    const lib = arch.library ? makeLibrary(arch, files) : null;
    for (const p of parts) {
      try {
        if (lib) runPart(lib, p);
      } catch {
        // the build keeps the part as nothing, as it does
      }
    }
    tsStage.push(performance.now() - t0);
    t0 = performance.now();
    if (arch.library) routedRuns(arch, arch.library, parts);
    routedStage.push(performance.now() - t0);
    t0 = performance.now();
    const built = input();
    inputStage.push(performance.now() - t0);
    t0 = performance.now();
    wasm.call(480, built);
    callStage.push(performance.now() - t0);
  }
  const best = (xs: number[]) => Math.min(...xs);
  console.log(`timing the parts stage of ${bigName} (${parts.length} placed parts, ${files.length} library files, best of 3, warm): TypeScript makeLibrary + runPart ${best(tsStage).toFixed(0)} ms, module with its input and output ${best(routedStage).toFixed(0)} ms (input built ${best(inputStage).toFixed(0)} ms, the call ${best(callStage).toFixed(0)} ms)`);

  // the whole build and the whole open of every public project, the module in use and the TypeScript only, interleaved:
  // best of five each
  const timed = (f: () => void): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  for (const q of projects) {
    const qName = q.path.split("/").pop() ?? "";
    const reps = 5;
    const model = await readProject(q.path);
    const buildRouted: number[] = [];
    const buildTs: number[] = [];
    const openRouted: number[] = [];
    const openTs: number[] = [];
    for (let k = 0; k < reps; k++) {
      await wasm.use(wasmBytes);
      buildRouted.push(timed(() => archicadBuilding(model, qName, () => 0)));
      openRouted.push(await timedOpen(q.path, qName));
      await wasm.use(null);
      buildTs.push(timed(() => archicadBuilding(model, qName, () => 0)));
      openTs.push(await timedOpen(q.path, qName));
    }
    await wasm.use(wasmBytes);
    const mb = (q.size / 1048576).toFixed(1);
    console.log(`timing the whole build of ${qName} (${mb} MB, best of ${reps}): routed ${Math.min(...buildRouted).toFixed(0)} ms, TypeScript ${Math.min(...buildTs).toFixed(0)} ms`);
    console.log(`timing the whole open of ${qName} (${mb} MB, read and build, best of ${reps}): routed ${Math.min(...openRouted).toFixed(0)} ms, TypeScript ${Math.min(...openTs).toFixed(0)} ms`);
  }
  async function timedOpen(path: string, name: string): Promise<number> {
    const t0 = performance.now();
    const a = await readProject(path);
    archicadBuilding(a, name, () => 0);
    return performance.now() - t0;
  }
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
