// Checks archicad.wasm's part host (gdl_host.rs, operations 480 to 483) against the TypeScript (gdl/host.ts runPart,
// gdlParts.ts, building.ts panelPartBodies) to the bit:
//   - every placed door, window, object and lamp of the public projects (under ARCHICAD_SAMPLES, default
//     ~/Desktop/openvwx-scratch/version-samples/pln and plan): the whole PartRun, both ways, and partKey;
//   - partBodies and partPlan of each run, through made-up frames and looks;
//   - panelPartBodies of made-up curtain wall panels;
//   - seeded made-up input: library files with bytes changed, placed values of the wrong type, and parts whose library
//     part is missing, both ways;
//   - made-up parts whose 3D is a binary model, one of them under a packed part's name; one whose script ends its lines with
//     carriage returns alone, and one locked with a password.
// A trap or any difference is a failure. A part the module hands to the TypeScript (its command or value it doesn't have) is
// counted and printed. The largest project is timed both ways, the TypeScript's makeLibrary and runPart against the module's
// one call (copy in and out included), warm, best of two.
// Without ARCHICAD_SAMPLES's projects the check says so and exits 0.

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { readArchicad, type ArchicadRead } from "./read.ts";
import { readGsm, type LibraryFile, type PlacedObject } from "./libparts.ts";
import { makeLibrary, runPart, type Library, type Placeable, type PartRun } from "./gdl/host.ts";
import { partBodies, partKey, partPlan, type PartFrame, type PlanLook, type SurfaceLook } from "./gdlParts.ts";
import { panelPartBodies, runOfMaker } from "./building.ts";
import { recordOf } from "./gdlRoute.ts";
import { PartMaterials } from "./gdl/runtime.ts";
import type { Railing, Stair } from "./structure.ts";
import { wasm } from "./wasm.ts";

/** The text of a GUID of sixteen equal bytes, as a library part's file and its placed elements give it. */
const makeText = (id: number): string => {
  const b = id.toString(16).padStart(2, "0").toUpperCase();
  return [4, 2, 2, 2, 6].map((n) => b.repeat(n)).join("-");
};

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
    stringers: s.stringers,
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
    ...(run.wires ? { wires: run.wires } : {}),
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
    const flipped = rnd() < 0.5;
    const along = { x: Math.cos(t) * (rnd() < 0.5 ? 1 : -1), y: Math.sin(t) * (rnd() < 0.5 ? 1 : -1) };
    const look: SurfaceLook = () => ({});
    const want = panelPartBodies(run, polygon, along, flipped, look);
    const got = wasm.strict(483, {
      read: readInput(firstProject.arch),
      files: firstProject.files.map((f) => ({ fileName: f.fileName, guid: f.guid, library: f.library ?? null, bytes: f.bytes })),
      parts: [{ part: firstProject.records[i], polygon: polygon.map((p) => [p.x, p.y, p.z]), flipped, along: [along.x, along.y], looks: [] }],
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

// ---- stage 5: made-up parts whose 3D is a binary model (3DBN), as the ones a project's embedded library holds -------

/** A 3DBN section of one body in layout 4020: a box of the given size (../gdl/binary.check.ts checks the reader itself). */
function boxSection(a: number, b: number, c: number): Uint8Array {
  const verts = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i % 4 === 1 || i % 4 === 2 ? a : 0, i % 4 > 1 ? b : 0, i > 3 ? c : 0]);
  const edges: number[][] = [];
  const pgons = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].map((f) =>
    f.map((p, i) => {
      const q = f[(i + 1) % 4]!;
      const at = edges.findIndex(([x, y]) => (x === p && y === q) || (x === q && y === p));
      if (at >= 0) return edges[at]![0] === p ? at + 1 : -(at + 1);
      return edges.push([p, q]);
    }),
  );
  const pgonAt = 0x54 + 136;
  const [pedgeAt, edgeAt] = [pgonAt + 6 * 32, pgonAt + 6 * 32 + 24 * 4];
  const vertAt = edgeAt + 12 * 24;
  const dv = new DataView(new ArrayBuffer(vertAt + 8 * 24 + 6 * 24 + 64));
  [..."NBD3WW"].forEach((ch, i) => dv.setUint8(i, ch.charCodeAt(0)));
  dv.setUint16(6, 0x11, true);
  [dv.byteLength, 1, 4020, 0, 1, 6, 24, 12, 8, 6].forEach((x, i) => dv.setUint32(8 + 4 * i, x, true));
  [1, 6, 1, 24, 1, 12, 1, 8, 1, 6].forEach((x, i) => dv.setInt32(0x54 + 0x30 + 4 * i, x, true));
  pgons.forEach((q, i) => {
    dv.setInt32(pgonAt + 32 * i + 16, 4 * i, true);
    dv.setInt32(pgonAt + 32 * i + 20, 4 * i + 3, true);
    q.forEach((s, j) => dv.setInt32(pedgeAt + 4 * (4 * i + j), s, true));
  });
  edges.forEach(([p, q], i) => {
    dv.setInt32(edgeAt + 24 * i + 8, p!, true);
    dv.setInt32(edgeAt + 24 * i + 12, q!, true);
  });
  verts.forEach((v, i) => v.forEach((x, j) => dv.setFloat64(vertAt + 24 * i + 8 * j, x, true)));
  return new Uint8Array(dv.buffer);
}

/** A library part file: its main GUID (sixteen times the byte `id`), its 3D script and its binary model; `locked` with a password. */
function partFile(id: number, script: string, binary: Uint8Array | null, locked = false): Uint8Array {
  const text = new TextEncoder().encode(script).map((c) => (locked ? c ^ 0xa5 : c));
  const scriptSection = new Uint8Array(16 + text.length);
  scriptSection.set(text, 16);
  scriptSection[14] = locked ? 1 : 0;
  const sections: [string, Uint8Array][] = [["CSD3", scriptSection], ...(binary ? ([["NBD3", binary]] as [string, Uint8Array][]) : [])];
  let at = 0x80 + 16 * sections.length;
  const out = new Uint8Array(at + sections.reduce((n, [, s]) => n + s.length, 0));
  const dv = new DataView(out.buffer);
  const ascii = (o: number, s: string): void => [...s].forEach((ch, i) => dv.setUint8(o + i, ch.charCodeAt(0)));
  ascii(0, "WW");
  dv.setUint16(2, 0x2b, true);
  dv.setUint32(0x24, sections.length, true);
  ascii(0x28, "MYSG");
  ascii(0x30, "DAEH");
  dv.setUint32(0x34, 0x80, true);
  out.fill(id, 0x48, 0x58);
  out.fill(id + 1, 0x58, 0x68);
  sections.forEach(([name, s], i) => {
    ascii(0x80 + 16 * i, name);
    dv.setUint32(0x84 + 16 * i, at, true);
    dv.setUint32(0x88 + 16 * i, s.length, true);
    out.set(s, at);
    at += s.length;
  });
  return out;
}

if (madeFirst) {
  const file = (fileName: string, bytes: Uint8Array, guid: string, library: string | null): LibraryFile => ({ guid, fileName, mime: "model/vnd.gs-gdl", bytes, gsm: readGsm(bytes), library });
  const G = (id: number): string => makeText(id);
  const files = [
    file("Bed.gsm", partFile(0x10, "BLOCK 9, 9, 9\n", null), "a1".repeat(16), "A Library"),
    file("Bed.gsm", partFile(0x20, "BINARY 1, 1\n", boxSection(2, 1, 0.5)), "a2".repeat(16), null),
    file("Caller.gsm", partFile(0x30, 'ADDZ 1\nCALL "Drawn"\nDEL 1\nBINARY 1, 1\n', null), "a3".repeat(16), null),
    file("Drawn.gsm", partFile(0x40, "BINARY 1, 1, 1\n", boxSection(1, 1, 3)), "a4".repeat(16), null),
    file("Old Mac.gsm", partFile(0x50, "! lines ended by carriage returns alone\rBLOCK 1, 2, 3\r", null), "a5".repeat(16), null),
    file("Locked.gsm", partFile(0x60, "BLOCK 1, 1, 1\n", null, true), "a6".repeat(16), null),
  ];
  const part = (id: number, fileName: string): Placeable => ({
    ...(madeFirst.parts.find((p) => madeFirst.arch.libparts.objects.includes(p as PlacedObject)) as PlacedObject),
    params: [],
    libPart: { reference: "", fileName, name: fileName.slice(0, -4), mainGuid: G(id), revisionGuid: G(id + 1), subtype: "", library: "", userParams: null, currentParams: null, programParams: null },
  });
  const parts = [part(0x10, "Bed.gsm"), part(0x20, "Bed.gsm"), part(0x30, "Caller.gsm"), part(0x50, "Old Mac.gsm"), part(0x60, "Locked.gsm")];
  // the catalogue lists the packed "Bed" with its content; the embedded library's parts have none
  const listed = { ...madeFirst.arch.libparts.libraryParts[0]!, fileName: "Bed.gsm", name: "Bed", mainGuid: G(0x10), content: "a1".repeat(16) };
  const arch = { ...madeFirst.arch, library: files, libparts: { ...madeFirst.arch.libparts, libraryParts: [listed] } } as unknown as ArchicadRead;
  const runs = runsTs(makeLibrary(arch, files), parts) as PartRun[];
  const spans = runs.map((r) => (r?.bodies ?? []).map((b) => [0, 1, 2].map((k) => { const v = b.faces.flatMap((f) => f.pts.map((p) => p[k]!)); return Math.max(...v) - Math.min(...v); }).join("x")).join());
  check(spans[0] === "9x9x9" && spans[1] === "2x1x0.5", `a part of the embedded library is run from its own file, not a packed one of the same name (${spans[0]}; ${spans[1]})`);
  check(spans[2] === "1x1x3" && [...(runs[2]?.warnings.keys() ?? [])].some((w) => w.includes("no binary 3D data")), `a macro's BINARY draws the macro's model, and its caller's own BINARY finds none (${spans[2]})`);
  check(spans[3] === "1x2x3", `a script whose lines end with carriage returns alone runs (${spans[3]})`);
  const runOf = runOfMaker(arch, null);
  const why = [parts[1]!, parts[4]!, part(0x70, "Nowhere.gsm")].map((p) => runOf.undrawn(p) ?? "drawn");
  check(runs[4] === null && why[0] === "drawn" && why[1]!.includes("locked") && why[2]!.includes("missing"), `a part locked with a password isn't run, and is told apart from one the archive lacks (${why.join("; ")})`);
  const out = wasm.strict(480, { read: readInput(arch), files: files.map((f) => ({ fileName: f.fileName, guid: f.guid, library: f.library ?? null, bytes: f.bytes })), parts: parts.map(recordOf) }) as unknown[];
  const wrong = runs.map((r, i) => differ(out[i], r ? normRun(r) : null)).filter(Boolean);
  check(!wrong.length, `the module draws them the same, handing none over${wrong.length ? `: ${wrong[0]}` : ""}`);
}

// ---- stage 6: timing on the largest project -----------------------------------------------------------------------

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
