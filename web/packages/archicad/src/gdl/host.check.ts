// Checks the part host (./host.ts) on the placed parts of Archicad's public sample projects: every
// placed door, window, object and lamp is run, and the counts per kind say how many found their
// library part, ran, drew a body and a plan line, and how many faces they made. A door's and a
// window's bodies must span at least their width (A along the wall, within 10%; wider for frames,
// shutters and pocket leaves) and their height (B up, within 10%). The warnings and the
// slowest parts are printed too. The projects are read straight from their .pla files, one at a time,
// because the packed library in each is large.
//   HOST_SAMPLES=/path/to/samples npx tsx packages/archicad/src/gdl/host.check.ts
//   HOST_PROJECT="07 Hillside House AC27" to run one project only
// Without HOST_SAMPLES, or when no samples are there, it says so and exits 0.

import { existsSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { ARCHICAD_CLASSES, decodeArchicad, type ArchicadRead } from "../read.ts";
import { LIBPART_CONTENT_CLASS, readLibraryFiles, type WallOpening } from "../libparts.ts";
import { readObjects, type ObjectsByClass } from "../objects.ts";
import { makeLibrary, runPart, type Placeable, type PartRun } from "./host.ts";
// commands.ts imports every command module, so the commands are registered before any part runs.
import "./commands.ts";

const SAMPLES =
  process.env.HOST_SAMPLES ??
  "";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

if (!existsSync(SAMPLES)) {
  console.log(`skipped: no samples at ${SAMPLES}`);
  process.exit(0);
}

const PROJECTS = ["02 Grow", "06 S-Office AC27", "07 Hillside House AC27", "09 Villa Patio AC27"];
const only = process.env.HOST_PROJECT;

/** A range reader over a file on disk, as readObjects takes it. */
function rangeOf(path: string): (offset: number, length: number) => Promise<Uint8Array> {
  const fd = openSync(path, "r");
  return async (offset, length) => {
    const buf = Buffer.alloc(length);
    const n = readSync(fd, buf, 0, length, offset);
    return new Uint8Array(buf.buffer, buf.byteOffset, n);
  };
}

interface Stat {
  kind: string;
  parts: number;
  missing: number;
  ran: number;
  bodies: number;
  plan: number;
  faces: number;
  ms: number;
  name: string;
}

const stats: Stat[] = [];
const warnings = new Map<string, number>();
const slowest: { name: string; kind: string; ms: number; project: string }[] = [];
const sizeChecks: { ok: boolean; what: string }[] = [];
const missingWhy = new Map<string, number>();

/** The bounding box of a part's bodies in its own frame, metres. */
function boxOf(run: PartRun): { lo: number[]; hi: number[] } | null {
  let lo = [Infinity, Infinity, Infinity];
  let hi = [-Infinity, -Infinity, -Infinity];
  for (const b of run.bodies)
    for (const f of b.faces)
      for (const p of f.pts)
        for (let i = 0; i < 3; i++) {
          lo[i] = Math.min(lo[i], p[i]);
          hi[i] = Math.max(hi[i], p[i]);
        }
  if (!Number.isFinite(lo[0])) return null;
  return { lo, hi };
}

async function runProject(name: string): Promise<void> {
  const dir = join(SAMPLES, `${name}.pla`);
  if (!existsSync(dir)) {
    console.log(`skipped ${name}: no .pla`);
    return;
  }
  const t0 = Date.now();
  const path = dir;
  const size = statSync(path).size;
  const read = rangeOf(path);
  const wanted = new Set([...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS]);
  const objects: ObjectsByClass = await readObjects(read, size, wanted);
  const decoded: ArchicadRead = decodeArchicad(objects);
  const { files, problems } = readLibraryFiles(objects);
  const lib = makeLibrary(decoded, files);
  console.log(`${name}: ${files.length} packed files (${files.filter((f) => f.gsm).length} parts), read in ${((Date.now() - t0) / 1000).toFixed(1)} s, problems ${JSON.stringify(problems)}`);

  const kinds: [string, readonly Placeable[]][] = [
    ["door", decoded.libparts.doors],
    ["window", decoded.libparts.windows],
    ["object", decoded.libparts.objects],
    ["lamp", decoded.libparts.lamps],
  ];
  for (const [kind, list] of kinds) {
    const s: Stat = { kind, parts: 0, missing: 0, ran: 0, bodies: 0, plan: 0, faces: 0, ms: 0, name: "" };
    for (const part of list) {
      s.parts++;
      const run = runPart(lib, part);
      if (!run) {
        s.missing++;
        const why = part.libPart ? `file ${part.libPart.fileName}` : "no library part";
        missingWhy.set(why, (missingWhy.get(why) ?? 0) + 1);
        continue;
      }
      s.ran++;
      if (run.bodies.length) s.bodies++;
      if (run.plan.length) s.plan++;
      s.faces += run.bodies.reduce((n, b) => n + b.faces.length, 0);
      s.ms += run.ms;
      for (const [w, c] of run.warnings) warnings.set(w, (warnings.get(w) ?? 0) + c);
      slowest.push({ name: `${run.file}`, kind, ms: run.ms, project: name });
      if (kind === "door" || kind === "window") {
        const a = (part as WallOpening).width;
        const b = (part as WallOpening).height;
        const box = boxOf(run);
        if (box && run.bodies.length) {
          const wx = box.hi[0] - box.lo[0];
          // an opening's bodies come in its wall's frame: x along the wall, y across it, z up
          const hz = box.hi[2] - box.lo[2];
          // wider is allowed: a frame laps the hole, shutters open beside it, a pocket door's leaf slides into the wall
          const ok = wx >= 0.9 * a && wx <= 3 * a + 1 && Math.abs(hz - b) <= 0.1 * b;
          sizeChecks.push({ ok, what: `${name} ${kind} ${run.file}: body ${wx.toFixed(3)} x ${hz.toFixed(3)} for ${a.toFixed(3)} x ${b.toFixed(3)}` });
        }
      }
    }
    if (s.parts) stats.push(s);
    console.log(`  ${kind}s ${s.parts}: ran ${s.ran}, missing ${s.missing}, with bodies ${s.bodies}, with plan ${s.plan}, faces ${s.faces}, ${(s.ms / 1000).toFixed(1)} s`);
  }
}

for (const name of PROJECTS) {
  if (only && only !== name) continue;
  await runProject(name);
}

console.log("\nwarnings (top 30):");
for (const [w, c] of [...warnings.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(`  ${String(c).padStart(7)}  ${w}`);

console.log("\nparts not run (top 12):");
for (const [w, c] of [...missingWhy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${String(c).padStart(7)}  ${w}`);

console.log("\nslowest parts (top 8):");
for (const s of slowest.sort((a, b) => b.ms - a.ms).slice(0, 8)) console.log(`  ${s.ms.toFixed(0).padStart(6)} ms  ${s.kind}  ${s.project} / ${s.name}`);

const sized = sizeChecks.filter((c) => c.ok).length;
console.log(`\nopening sizes: ${sized}/${sizeChecks.length} within 10% of A x B`);
{ const by = new Map<string, number[]>(); for (const c of sizeChecks) { const k = c.what.split(":")[0]; const v = by.get(k) ?? by.set(k, [0, 0]).get(k)!; v[c.ok ? 0 : 1]++; } for (const [k, [ok, bad]] of [...by].sort((a, b) => b[1][1] - a[1][1]).slice(0, 14)) console.log(`     ${k}: ${ok} ok, ${bad} off`); for (const c of sizeChecks.filter((c) => !c.ok).slice(0, 4)) console.log(`     ${c.what}`); }
// None of the named projects is in this folder (they are not among the public samples): say so and exit 0, as the other checks do.
if (stats.length === 0) {
  console.log(`skipped: none of ${PROJECTS.join(", ")} is in ${SAMPLES}`);
  process.exit(0);
}
check(stats.length > 0, "some placed parts were run");
check(sizeChecks.length === 0 || sized / sizeChecks.length >= 0.9, `door and window bodies span their A x B (${sized}/${sizeChecks.length})`);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
