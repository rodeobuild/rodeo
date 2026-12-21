// Checks archicad.wasm's part host (gdl_host.rs, operations 480 to 483) against the TypeScript (gdl/host.ts runPart,
// gdlParts.ts, building.ts panelPartBodies) to the bit:
//   - every placed door, window, object and lamp of the public projects (under ARCHICAD_SAMPLES, default
//     ~/Desktop/openvwx-scratch/version-samples/pln and plan): the whole PartRun, both ways, and partKey;
//   - partBodies and partPlan of each run, through made-up frames and looks;
//   - panelPartBodies of made-up curtain wall panels;
//   - seeded made-up input: library files with bytes changed, placed values of the wrong type, and parts whose library
//     part is missing, both ways.
// A trap or any difference is a failure. A part the module hands to the TypeScript (its command or value it doesn't have) is
// counted and printed. The largest project is timed both ways, the TypeScript's makeLibrary and runPart against the module's
// one call (copy in and out included), warm, best of two.
// Without ARCHICAD_SAMPLES's projects the check says so and exits 0.

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { readArchicad, type ArchicadRead } from "./read.ts";
import { readGsm, type LibraryFile, type PlacedObject, type WallOpening } from "./libparts.ts";
import { makeLibrary, runPart, type Library, type Placeable, type PartRun } from "./gdl/host.ts";
import { partBodies, partKey, partPlan, type PartFrame, type PlanLook, type SurfaceLook } from "./gdlParts.ts";
import { panelPartBodies } from "./building.ts";
import { PartMaterials } from "./gdl/runtime.ts";
import type { Railing, Stair } from "./structure.ts";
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

// ---- the probe's inputs: the read's pieces the host reads, and each placed part -------------------------------

function stairPick(s: Stair): unknown {
  const pl = s.placement;
  return {
    placement: pl ? { origin: [pl.origin.x, pl.origin.y, pl.origin.z], matrix: [...pl.matrix] } : null,
    stepLines: s.stepLines.flatMap((l) => [l.a.x, l.a.y, l.b.x, l.b.y]),
    treads: [...s.treads],
    risers: [...s.risers],
    structures: [...s.structures],
    treadOutlines: s.treadOutlines?.map((o) => (o ? o.flatMap((p) => [p.x, p.y]) : null)),
    treadThickness: { ...s.treadThickness },
    riserThickness: { ...s.riserThickness },
    riserSlant: { ...s.riserSlant },
  };
}

function railPick(r: Railing): unknown {
  return {
    placed: r.placement !== null && r.placement !== undefined,
    nodes: r.nodes.map((n) => (n ? [n.x, n.y, n.z] : null)),
    componentSegment: { ...r.componentSegment },
    nodeParts: { ...(r.nodeParts ?? {}) },
    partRails: { ...(r.partRails ?? {}) },
    parts: { ...r.parts },
    segmentHeights: r.segmentHeights ? [...r.segmentHeights] : [],
    segmentRaises: r.segmentRaises ? [...r.segmentRaises] : [],
    railHeights: { ...(r.railHeights ?? {}) },
  };
}

/** A placed element as the component and railing readers read it in the read's objects: owner, position, angle, library file, parameters as numbers. */
function objectPick(o: PlacedObject): unknown {
  return {
    owner: o.owner ? [o.owner.kind, o.owner.guid] : null,
    pos: [o.position.x, o.position.y, o.position.z],
    angle: o.angle,
    lib: o.libPart ? { fileName: o.libPart.fileName, subtype: o.libPart.subtype } : null,
    params: o.params.map((p) => [p.name, typeof p.value === "number" && Number.isFinite(p.value) ? p.value : null]),
  };
}

/** The read the host gets: its attributes, walls, library parts, Model View Options and the stair, railing and object readers' pieces. */
function readInput(arch: ArchicadRead): unknown {
  return {
    attributes: arch.attributes,
    walls: arch.construction.walls.map((w) => ({
      guid: w.guid,
      begin: [w.begin.x, w.begin.y],
      end: [w.end.x, w.end.y],
      thickness: w.thickness,
      centre: w.centre ? [w.centre.x, w.centre.y] : null,
      bottomOffset: w.bottomOffset,
      topFloor: w.topFloor,
      floor: w.floor,
      topOffset: w.topOffset,
      height: w.height,
    })),
    libraryParts: arch.libparts.libraryParts.map((lp) => ({ fileName: lp.fileName, content: lp.content, mainGuid: lp.mainGuid })),
    modelViewOptions: arch.modelViewOptions ?? new Map(),
    stairs: arch.structure.stairs.map(stairPick),
    railings: (arch.structure.railings ?? []).map(railPick),
    curtainWalls: (arch.structure.curtainWalls ?? []).map((w) => w.panels.map((p) => ({ guid: p.guid, polygon: p.polygon ? p.polygon.map((q) => [q.x, q.y, q.z]) : null }))),
    objects: arch.libparts.objects.map(objectPick),
    materials: (arch.attributes.buildingMaterials ?? []).map((b) => [b.index, b.surface ?? null]),
  };
}

/** A placed part as the host's input: its own fields, its GDL parameters, and its numbers for the readers. */
function recordOf(o: Placeable): unknown {
  const opening = "wall" in o;
  const params = o.params;
  const base = {
    opening,
    guid: o.guid,
    floor: o.floor,
    libPart: o.libPart ? { fileName: o.libPart.fileName, mainGuid: o.libPart.mainGuid, revisionGuid: o.libPart.revisionGuid, subtype: o.libPart.subtype } : null,
    lib: o.libPart ? { fileName: o.libPart.fileName, subtype: o.libPart.subtype } : null,
    gdlParams: params.map((p) => ({ name: p.name, value: p.value, dims: p.dims })),
    params: params.map((p) => [p.name, typeof p.value === "number" && Number.isFinite(p.value) ? p.value : null]),
    mirrored: o.mirrored,
  };
  if (opening) {
    const w = o as WallOpening;
    return {
      ...base,
      owner: null,
      pos: null,
      angle: 0,
      a: 0,
      b: 0,
      height: w.height,
      wall: w.wall,
      width: w.width,
      along: w.along,
      anchor: w.anchor,
      sill: w.sill,
      otherSide: w.otherSide,
      reveal: w.reveal,
      revealDepthFromSide: w.revealDepthFromSide,
      jambDepth: w.jambDepth,
      jambDepth2: w.jambDepth2,
      jambDepthHead: w.jambDepthHead,
      jambDepthSill: w.jambDepthSill,
    };
  }
  const obj = o as PlacedObject;
  return {
    ...base,
    owner: obj.owner ? [obj.owner.kind, obj.owner.guid] : null,
    pos: [obj.position.x, obj.position.y, obj.position.z],
    angle: obj.angle,
    a: obj.a,
    b: obj.b,
    height: obj.height,
  };
}

/** Every placed part of a read, in the order the operation answers (doors, windows, objects, lamps). */
function partsOf(arch: ArchicadRead): Placeable[] {
  const lp = arch.libparts;
  return [...lp.doors, ...lp.windows, ...lp.objects, ...lp.lamps];
}

// ---- the TypeScript's side, in the operation's shape ---------------------------------------------------------

/** A PartRun as the operation gives it (bodies, plan, warnings, placements, file, via, has3d, materials, random). */
function normRun(run: PartRun): unknown {
  const materials: unknown[] = [];
  for (let i = 0; ; i++) {
    const d = run.materials.get(PartMaterials.BASE + i);
    if (!d) break;
    materials.push([PartMaterials.BASE + i, { rgb: [...d.rgb], transparency: d.transparency, textured: d.textured, cutOut: d.cutOut }]);
  }
  return {
    bodies: run.bodies.map((b) => ({ closed: b.closed, faces: b.faces.map((f) => ({ material: f.material, pts: f.pts.map((p) => [p[0], p[1], p[2]]) })) })),
    plan: run.plan,
    warnings: [...run.warnings],
    place: [...run.place],
    placeFlat: [...run.placeFlat],
    file: run.file,
    via: run.via,
    has3d: run.has3d,
    materials,
    ...(run.random !== undefined ? { random: run.random } : {}),
    light: run.light ? [...run.light] : null,
  };
}

/** The TypeScript's runs of every part (null where runPart gives null, "threw" where it throws). */
function runsTs(lib: Library, parts: Placeable[]): (PartRun | null | "threw")[] {
  return parts.map((p) => {
    try {
      return runPart(lib, p);
    } catch {
      return "threw";
    }
  });
}

// ---- stage 1: every placed part, both ways ---------------------------------------------------------------------

interface ProjectCase {
  name: string;
  arch: ArchicadRead;
  files: LibraryFile[];
  parts: Placeable[];
  records: unknown[];
  runs: (PartRun | null | "threw")[];
  tsMs: number;
}

let handed = 0;
let compared = 0;
let runsWithBodies = 0;
let firstDiff = "";
const diffs: string[] = [];
/** Records a mismatch: the first one overall is printed at the end, and each stage keeps its own list. */
function note(m: string): void {
  diffs.push(m);
  if (!firstDiff) firstDiff = m;
}
let allCases: ProjectCase[] = [];

for (const pr of projects) {
  const arch = await readProject(pr.path);
  const files = (arch.library ?? []).filter((f) => f.gsm);
  const parts = partsOf(arch);
  const t0 = performance.now();
  const lib = makeLibrary(arch, files);
  const runs = runsTs(lib, parts);
  const tsMs = performance.now() - t0;
  allCases.push({ name: pr.path.split("/").pop() ?? pr.path, arch, files, parts, records: parts.map(recordOf), runs, tsMs });
  console.log(`${pr.path.split("/").pop()}: ${parts.length} placed parts, ${files.length} library files, TypeScript ${tsMs.toFixed(0)} ms`);
}

/** The module's answers for one project's parts (the whole list in one call), compared with the TypeScript's runs. */
function compareCase(c: ProjectCase, label: string): void {
  const input = { read: readInput(c.arch), files: c.files.map((f) => ({ fileName: f.fileName, guid: f.guid, library: f.library ?? null, bytes: f.bytes })), parts: c.records };
  const out = wasm.strict(480, input) as unknown[];
  check(out.length === c.parts.length, `${label}: one answer per part (${out.length})`);
  c.runs.forEach((run, i) => {
    const got = out[i] as { handedOver?: boolean } | null;
    if (got && typeof got === "object" && "handedOver" in got) {
      handed++;
      return;
    }
    compared++;
    if (run === "threw") {
      note(`${label} part ${i}: the TypeScript threw and the module answered`);
      return;
    }
    const want = run ? normRun(run) : null;
    if (run && run.bodies.length) runsWithBodies++;
    const d = differ(got, want);
    if (d) note(`${label} part ${i} (${c.parts[i].guid}, ${(c.parts[i].libPart as { fileName?: string } | null)?.fileName}): ${d}`);
  });
}

for (const c of allCases) compareCase(c, c.name);
check(compared > 0, `placed parts compared with the TypeScript (${compared}, ${runsWithBodies} with bodies, handed over ${handed})`);
for (const m of diffs) console.log("  DIFF", m.slice(0, 260));
check(diffs.length === 0, `every placed part's run agrees: ${diffs.length} differ${diffs.length ? `; first ${diffs[0].slice(0, 200)}` : ""}`);
let stageStart = diffs.length;

// partKey on every run
stageStart = diffs.length;
let keys = 0;
for (const c of allCases) {
  c.runs.forEach((run, i) => {
    const p = c.parts[i];
    if (!run || run === "threw" || !p.libPart) return;
    keys++;
    const params = p.params.map((x) => [x.name, x.value]);
    const want = partKey(p.libPart.fileName, p.params);
    const have = wasm.strict(481, [p.libPart.fileName, params]) as string;
    if (have !== want) note(`partKey ${p.libPart.fileName}: module ${have} vs TypeScript ${want} for ${JSON.stringify(params).slice(0, 300)}`);
  });
}
check(keys > 0 && diffs.length === stageStart, `partKey agrees on ${keys} parts${diffs.length > stageStart ? `: ${diffs[stageStart]}` : ""}`);
stageStart = diffs.length;

// ---- stage 2: partBodies and partPlan through made-up frames and looks ------------------------------------------

const frames: PartFrame[] = [
  { o: [0, 0, 0], x: [1, 0], y: [0, 1] },
  { o: [1234.5, -678.9, 3000], x: [Math.cos(0.7), Math.sin(0.7)], y: [-Math.sin(0.7), Math.cos(0.7)] },
  { o: [-40, 90, -250], x: [Math.cos(2.1), Math.sin(2.1)], y: [Math.sin(2.1), -Math.cos(2.1)] },
];

let bodyCases = 0;
for (const c of allCases) {
  c.runs.forEach((run, i) => {
    if (!run || run === "threw" || run.via === "builtin") return;
    const frame = frames[i % frames.length];
    // a made-up look for each material the run draws that its scripts don't define
    const looks = new Map<number, Record<string, unknown>>();
    for (const b of run.bodies)
      for (const f of b.faces) {
        if (run.materials.get(f.material) || looks.has(f.material)) continue;
        const k = Math.abs(Math.trunc(f.material)) % 5;
        looks.set(f.material, k === 0 ? {} : k === 1 ? { color: { r: 10, g: 200, b: 30 }, material: 3 } : k === 2 ? { color: { r: 1, g: 2, b: 3 }, opacity: 40 } : { material: 7 });
      }
    const pens = new Map<number, Record<string, unknown>>();
    const fills = new Map<string, Record<string, unknown> | null>();
    for (const it of run.plan) {
      const pen = "pen" in it ? it.pen : 0;
      if (!pens.has(pen)) pens.set(pen, { pen, lineWeight: 0.25 + (Math.abs(Math.trunc(pen)) % 3) });
      if (it.k === "poly" && it.fill) {
        const key = `${it.fill.pattern}|${it.fill.pen}|${it.fill.background}`;
        if (!fills.has(key)) fills.set(key, Math.trunc(it.fill.pattern) % 2 === 0 ? { fillPattern: 1, fillFore: { r: 9, g: 9, b: 9 } } : null);
      }
    }
    const look: SurfaceLook = (m) => (looks.get(m) ?? {}) as ReturnType<SurfaceLook>;
    const planLook: PlanLook = {
      pen: (pen) => (pens.get(pen) ?? {}) as ReturnType<PlanLook["pen"]>,
      fill: (pattern, pen, background) => {
        const v = fills.get(`${pattern}|${pen}|${background}`);
        return (v ?? null) as ReturnType<PlanLook["fill"]>;
      },
      textHeight: 2,
    };
    const want = { bodies: partBodies(run, frame, look), symbol: partPlan(run, frame, planLook) };
    const got = wasm.strict(482, {
      read: readInput(c.arch),
      files: c.files.map((f) => ({ fileName: f.fileName, guid: f.guid, library: f.library ?? null, bytes: f.bytes })),
      parts: [
        {
          part: c.records[i],
          frame: { o: frame.o, x: frame.x, y: frame.y },
          looks: [...looks.entries()],
          pens: [...pens.entries()],
          fills: [...fills.entries()].map(([k, v]) => {
            const [pa, pe, bg] = k.split("|").map(Number);
            return [pa, pe, bg, v];
          }),
          textHeight: 2,
        },
      ],
    }) as unknown[];
    const g = got[0] as { handedOver?: boolean } | null;
    if (g && typeof g === "object" && "handedOver" in g) return;
    bodyCases++;
    const d = differ(g, want);
    if (d) note(`partBodies/partPlan ${c.name} part ${i}: ${d} | looks ${JSON.stringify([...looks.entries()]).slice(0, 300)} | module ${JSON.stringify(g).slice(0, 300)} | TS ${JSON.stringify(want.bodies).slice(0, 300)}`);
  });
}
check(bodyCases > 0 && diffs.length === stageStart, `partBodies and partPlan agree on ${bodyCases} runs${diffs.length > stageStart ? `: ${diffs[stageStart]}` : ""}`);
stageStart = diffs.length;

// ---- stage 3: panelPartBodies of made-up upright panels -------------------------------------------------------

let seed = 0x4f1d;
const rnd = (): number => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
let panelCases = 0;
const firstProject = allCases.find((c) => c.runs.some((r) => r && r !== "threw" && r.bodies.length > 0));
if (firstProject) {
  const cases = firstProject.runs.map((r, i) => ({ r, i })).filter((x) => x.r && x.r !== "threw" && x.r.bodies.length > 0).slice(0, 40);
  for (const { r, i } of cases) {
    const run = r as PartRun;
    const ax = rnd() * 10 - 5;
    const ay = rnd() * 10 - 5;
    const t = rnd() * 6.28;
    const len = 0.5 + rnd() * 4;
    const height = 0.5 + rnd() * 3;
    const z0 = rnd() * 2;
    const bx = ax + len * Math.cos(t);
    const by = ay + len * Math.sin(t);
    const polygon = [
      { x: ax, y: ay, z: z0 },
      { x: bx, y: by, z: z0 },
      { x: bx, y: by, z: z0 + height },
      { x: ax, y: ay, z: z0 + height },
    ];
    const from = { x: ax + (rnd() - 0.5) * 3, y: ay + (rnd() - 0.5) * 3 };
    const along = { x: Math.cos(t) * (rnd() < 0.5 ? 1 : -1), y: Math.sin(t) * (rnd() < 0.5 ? 1 : -1) };
    const look: SurfaceLook = () => ({});
    const want = panelPartBodies(run, polygon, from, along, look);
    const got = wasm.strict(483, {
      read: readInput(firstProject.arch),
      files: firstProject.files.map((f) => ({ fileName: f.fileName, guid: f.guid, library: f.library ?? null, bytes: f.bytes })),
      parts: [{ part: firstProject.records[i], polygon: polygon.map((p) => [p.x, p.y, p.z]), from: [from.x, from.y], along: [along.x, along.y], looks: [] }],
    }) as unknown[];
    const g = got[0];
    if (g && typeof g === "object" && !Array.isArray(g) && "handedOver" in g) continue;
    panelCases++;
    const d = differ(g, want);
    if (d) note(`panelPartBodies part ${i}: ${d}`);
  }
}
check(panelCases > 0 && diffs.length === stageStart, `panelPartBodies agrees on ${panelCases} made-up panels${diffs.length > stageStart ? `: ${diffs[stageStart]}` : ""}`);
stageStart = diffs.length;

// ---- stage 4: made-up input: library bytes changed, placed values of the wrong type, missing parts ------------

const made = (() => {
  let s = 0x2b7e;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
})();
const WRONG: unknown[] = [null, "text", true, [1, 2, 3], [], 0, -1, 1e300, NaN];
let madeCases = 0;
let madeHanded = 0;
const madeFirst = allCases.find((c) => c.files.length > 0);
if (madeFirst) {
  for (let round = 0; round < 3; round++) {
    const files = madeFirst.files.slice(0, 40).map((f) => {
      const bytes = new Uint8Array(f.bytes);
      const changes = round === 0 ? 0 : 3 + round * 4;
      for (let k = 0; k < changes; k++) bytes[Math.floor(made() * bytes.length)] = Math.floor(made() * 256);
      return { ...f, bytes, gsm: readGsm(bytes) };
    });
    const libFiles = files as unknown as LibraryFile[];
    const parts = madeFirst.parts.slice(0, 120).map((p, i) => {
      const params = p.params.map((x, k) => (k % 4 === 1 ? { ...x, value: WRONG[(i + k) % WRONG.length] as never } : x));
      const libPart = i % 9 === 0 && p.libPart ? { ...p.libPart, fileName: "no such part.gsm", mainGuid: "0", revisionGuid: "0", subtype: "" } : p.libPart;
      return { ...p, params, libPart } as Placeable;
    });
    const lib = makeLibrary(
      { ...madeFirst.arch, library: libFiles } as unknown as ArchicadRead,
      libFiles,
    );
    const runs = runsTs(lib, parts);
    const input = {
      read: readInput(madeFirst.arch),
      files: libFiles.map((f) => ({ fileName: f.fileName, guid: f.guid, library: f.library ?? null, bytes: f.bytes })),
      parts: parts.map(recordOf),
    };
    const out = wasm.strict(480, input) as unknown[];
    runs.forEach((run, i) => {
      const g = out[i] as { handedOver?: boolean } | null;
      if (g && typeof g === "object" && !Array.isArray(g) && "handedOver" in g) {
        madeHanded++;
        return;
      }
      madeCases++;
      if (run === "threw") {
        note(`made-up round ${round} part ${i}: the TypeScript threw and the module answered`);
        return;
      }
      const d = differ(g, run ? normRun(run) : null);
      if (d) note(`made-up round ${round} part ${i}: ${d}`);
    });
  }
}
check(madeCases > 0 && diffs.length === stageStart, `made-up input agrees on ${madeCases} parts (handed over ${madeHanded})${diffs.length > stageStart ? `: ${diffs[stageStart]}` : ""}`);

// ---- stage 5: timing on the largest project -----------------------------------------------------------------------

// the project with the most library parts: its parts run their own scripts (a project of built-in parts times nothing)
const largest = allCases.reduce((a, b) => (b.files.length > a.files.length ? b : a));
{
  const inputOf = () => ({ read: readInput(largest.arch), files: largest.files.map((f) => ({ fileName: f.fileName, guid: f.guid, library: f.library ?? null, bytes: f.bytes })), parts: largest.records });
  const tsTimes: number[] = [];
  const wasmTimes: number[] = [];
  for (let k = 0; k < 2; k++) {
    const t0 = performance.now();
    const lib = makeLibrary(largest.arch, largest.files);
    runsTs(lib, largest.parts);
    tsTimes.push(performance.now() - t0);
  }
  for (let k = 0; k < 3; k++) {
    const input = inputOf();
    const t0 = performance.now();
    wasm.strict(480, input);
    wasmTimes.push(performance.now() - t0);
  }
  const ts = Math.min(...tsTimes);
  const mod = Math.min(...wasmTimes);
  console.log(`timing ${largest.name} (${largest.parts.length} placed parts): TypeScript makeLibrary + runPart ${ts.toFixed(0)} ms, module one call ${mod.toFixed(0)} ms`);
}

if (firstDiff) console.log(`first difference: ${firstDiff}`);
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
