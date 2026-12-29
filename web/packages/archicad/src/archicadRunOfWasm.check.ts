// Checks archicad.wasm's runOf (run_of.rs, operations 436 to 438) against the TypeScript (building.ts runOfMaker, partBodiesOf,
// gdlProperty, openingRunKey and objectRunKey) to the bit (differ):
//   - 436 runOfParts over each public project (under ARCHICAD_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/pln
//     and plan): the calls archicadDoorsWindows and the objects loop make, in order (doors and windows with their thickness,
//     then objects and lamps), each answering its key text, its run (or null) and its partBodiesOf bodies through a frame
//     (the placed element's own, or a made-up one, every fifth call far from the origin, so the 1 km filter drops bodies)
//     and a made-up look table. The TypeScript runs every call in TypeScript (runOfMaker with no module), so the runs the
//     module makes are compared with the TypeScript's own runPart;
//   - 437 runKeys over made-up records: JSON text of values that JavaScript writes oddly (NaN, -0, Infinity, huge and tiny
//     numbers, nested arrays, quotes and backslashes, control characters, non-ASCII), undefined fields, both key kinds;
//   - 438 gdlProperties over made-up parameters of every GDL type, with values of every shape.
// A trap, a difference, or an error the TypeScript doesn't give is a failure. A call the module hands to the TypeScript is
// counted and printed. The largest project is timed (the TypeScript's runOfMaker and partBodiesOf over every call, against
// the module's op 436 over the file, which reads it too), warm, best of three.
// Run from web/:  npx tsx packages/archicad/src/archicadRunOfWasm.check.ts </dev/null
// Without any public project the check says so and exits 0.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { decodeArchicad, ARCHICAD_CLASSES, type ArchicadRead } from "./read.ts";
import { readObjects } from "./objects.ts";
import { LIBPART_CONTENT_CLASS, type GdlParam, type PlacedObject, type WallOpening } from "./libparts.ts";
import { runOfMaker, openingRunKey, objectRunKey, partBodiesOf, gdlProperty } from "./building.ts";
import { MODEL_VIEW_OPTIONS_CLASSES } from "./modelViewOptions.ts";
import type { PartRun, Placeable } from "./gdl/host.ts";
import { partBodies, type PartFrame, type SurfaceLook } from "./gdlParts.ts";
import { PartMaterials } from "./gdl/runtime.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `archicad.wasm loads (${wasmBytes.length.toLocaleString("en")} bytes)`);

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

const projects = projectRoots.flatMap(filesUnder);
if (!projects.length) {
  console.log(`skipped: no public projects under ${SAMPLES}`);
  process.exit(0);
}

const WANTED: string[] = [...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS];
const M = 1000;

/** The TypeScript's read of bytes gathering the classes (readArchicad's read). */
async function tsRead(bytes: Uint8Array, classes: readonly string[]): Promise<ArchicadRead> {
  const read = async (off: number, len: number): Promise<Uint8Array> => bytes.subarray(off, off + len);
  return decodeArchicad(await readObjects(read, bytes.length, new Set(classes)));
}

/** seeded generator in [0, 1) */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A run in the module's wire form (the host check's normRun). */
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

/** The look table both sides use: a made-up colour, opacity and model material per material number (others: none). */
const looks: [number, Record<string, unknown>][] = [0, 1, 2, 3, 4].map((m) => [m, { color: [m * 40, 128, 255 - m * 40], opacity: m % 2 ? 50 : 100, material: m + 1 }]);
const lookOf = (m: number): ReturnType<SurfaceLook> => (looks.find(([k]) => Object.is(k, m) || k === m)?.[1] ?? {}) as ReturnType<SurfaceLook>;

/** The element's own frame, as the module takes a call with none sent: its position and turn (an opening is at the origin, unturned). */
function defaultFrame(o: Placeable, opening: boolean): PartFrame {
  const pos: [number, number, number] = opening ? [0, 0, 0] : [(o as PlacedObject).position.x, (o as PlacedObject).position.y, (o as PlacedObject).position.z];
  const angle = opening ? 0 : (o as PlacedObject).angle;
  return { o: pos, x: [Math.cos(angle), Math.sin(angle)], y: [-Math.sin(angle), Math.cos(angle)] };
}

let handed = 0;
let handedFiles = 0;
let shared = 0;
let ranWithBodies = 0;
let calls = 0;
let bodiesOut = 0;

/** One project: the module's calls against the TypeScript's, in the same order. */
async function compareProject(name: string, bytes: Uint8Array, classes: readonly string[], frameSeed: number): Promise<void> {
  const arch = await tsRead(bytes, classes);
  const { thickness, list, frames, input } = callsOf(arch, bytes, classes, frameSeed);
  // the TypeScript's runOf (the module not in use: every run through runPart, made on the first call)
  const runOf = runOfMaker(arch, null);
  const seen = new Set<string>();
  const expected = list.map((c, i) => {
    const key = c.opening ? openingRunKey(c.o as WallOpening, thickness[i], (c.o as WallOpening).width * M, (c.o as WallOpening).height * M) : objectRunKey(c.o as PlacedObject);
    if (key !== null) {
      if (seen.has(key)) shared++;
      seen.add(key);
    }
    const run = runOf(c.o, key);
    const frame = frames[i] ?? defaultFrame(c.o, c.opening);
    const bodies = run ? partBodiesOf(run, frame, lookOf) : [];
    if (run && run.bodies.length) ranWithBodies++;
    bodiesOut += bodies.length;
    return { key: key === null ? null : key, run: run ? normRun(run) : null, bodies };
  });
  let got: { key?: string | null; handedOver?: boolean; bodies?: unknown[] }[];
  try {
    got = wasm.strict(436, input) as typeof got;
  } catch (err) {
    // the module hands the whole file to the TypeScript (a name past ASCII in the Model View Options): counted, not compared
    if (!(err instanceof HandedToTypeScript)) throw err;
    handedFiles++;
    check(true, `${name}: the module hands the file to TypeScript (${err.message})`);
    return;
  }
  check(got.length === expected.length, `${name}: one answer per call (${got.length}, TypeScript ${expected.length})`);
  let diffs = 0;
  let first = "";
  got.forEach((g, i) => {
    if (g && typeof g === "object" && "handedOver" in g) {
      handed++;
      expected[i] = g as never;
      return;
    }
    calls++;
    const d = differ(expected[i], g);
    if (d) {
      diffs++;
      if (!first) first = `call ${i}: ${d}`;
    }
  });
  check(diffs === 0, `${name}: ${expected.length} calls agree${diffs ? ` (${diffs} differ; first ${first.slice(0, 300)})` : ""}`);
}

/** The calls of a read in the module's order, the thickness of each door and window, the frames (every fifth call far away
 * from the origin, the others the element's own), and the probe's input. */
function callsOf(arch: ArchicadRead, bytes: Uint8Array, classes: readonly string[], frameSeed: number) {
  const walls = arch.construction.walls;
  const list: { o: Placeable; opening: boolean }[] = [];
  const thickness: number[] = [];
  for (const o of [...arch.libparts.doors, ...arch.libparts.windows]) {
    const w = walls.find((x) => x.guid === (o as WallOpening).wall);
    thickness.push(Math.max(w ? w.thickness * M : 1, 1));
    list.push({ o, opening: true });
  }
  for (const o of [...arch.libparts.objects, ...arch.libparts.lamps]) list.push({ o, opening: false });
  const rnd = seeded(frameSeed);
  const frames: (PartFrame | null)[] = list.map((_, i) => {
    if (i % 5 !== 3) return null;
    const far = (rnd() - 0.5) * 4e6;
    return { o: [far, -far, 0], x: [1, 0], y: [0, 1] };
  });
  const input = {
    file: bytes,
    wanted: classes,
    thickness,
    frames: frames.map((f) => (f ? { o: f.o, x: f.x, y: f.y } : null)),
    looks: looks.map(([m, l]) => [m, l]),
  };
  return { thickness, list, frames, input };
}

/** Made-up: no Model View Options classes (a name past ASCII hands the whole file to the TypeScript, so this one runs the parts). */
const NO_MVO: string[] = WANTED.filter((c) => !MODEL_VIEW_OPTIONS_CLASSES.includes(c));
for (const path of projects) {
  const name = path.slice(SAMPLES.length + 1);
  const bytes = new Uint8Array(readFileSync(path));
  await compareProject(name, bytes, WANTED, name.length * 7 + 11);
  await compareProject(`${name} (no Model View Options classes)`, bytes, NO_MVO, name.length * 7 + 12);
}

// ---- 437: keys over made-up records --------------------------------------------------------------------------------

const ODD_VALUES: unknown[] = [
  NaN, -0, 0, Infinity, -Infinity, 1e300, -1e300, 5e-324, 0.1, 1 / 3, 123456789.123456789, -2.5, 1.0005, 0.0005, -0.0005,
  "quote\"back\\slash", "tab\tnew\nline\u0001", "é—😀", "", "'single'", true, false, null, undefined,
  [1, NaN, -0, "x", [2, [3]]], [], { a: NaN, b: [null], c: undefined }, [Infinity, -Infinity],
];
const ODD_NAMES = ["a.gsm", "Door 'big'.gsm", "wall \"x\".GSM", "é-ü.gsm", "😀.gsm", "plain", ""];

const keyRecords = (() => {
  const rnd = seeded(20261212);
  const out: { opening: boolean; o: Record<string, unknown>; t: number; width: number; height: number }[] = [];
  for (let i = 0; i < 400; i++) {
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
    const params = Array.from({ length: Math.floor(rnd() * 5) }, (_, k) => ({
      name: `P${k}`,
      type: pick(["length", "real", "string", "boolean", "integer"]),
      code: 1,
      value: pick(ODD_VALUES),
      dims: pick([null, [2, 0], [1, 3]]),
      flags: 0,
      ...(rnd() < 0.2 ? { text: pick(ODD_NAMES) } : {}),
    }));
    const libPart = rnd() < 0.1 ? null : { fileName: pick(ODD_NAMES), mainGuid: "x", revisionGuid: "y", subtype: "", name: "n", library: "L" };
    const o = {
      libPart,
      params,
      mirrored: pick([true, false, undefined]),
      otherSide: pick([true, false, undefined]),
      refSide: pick([true, false, undefined]),
      revealDepthFromSide: pick([0, 0.13, -0.01, 1 / 3, NaN, undefined]),
      width: pick([1.2, 0.9, 1e-9, 1234.5678, NaN, -0, 0]),
      height: pick([2.1, 1 / 3, NaN, 0]),
      position: { x: 1, y: 2, z: 3 },
      angle: 0.1,
    };
    out.push({ opening: rnd() < 0.6, o, t: pick([1, 0.5, 300, NaN, 1 / 3, 1e9]), width: 0, height: 0 });
  }
  return out;
})();
const keyGot = wasm.strict(437, keyRecords.map((r) => ({ opening: r.opening, o: r.o, t: r.t }))) as (string | null)[];
let keyDiffs = 0;
let keyFirst = "";
let keyNonNull = 0;
keyRecords.forEach((r, i) => {
  const want = r.opening ? openingRunKey(r.o as unknown as WallOpening, r.t, (r.o.width as number) * M, (r.o.height as number) * M) : objectRunKey(r.o as unknown as PlacedObject);
  if (want !== null) keyNonNull++;
  const got = keyGot[i] ?? null;
  if (differ(want, got)) {
    keyDiffs++;
    if (!keyFirst) keyFirst = `record ${i}: TypeScript ${JSON.stringify(want)?.slice(0, 200)} module ${JSON.stringify(got)?.slice(0, 200)}`;
  }
});
check(keyDiffs === 0, `runKeys: ${keyRecords.length} made-up records agree (${keyNonNull} with keys)${keyDiffs ? `; first ${keyFirst}` : ""}`);

// ---- 438: gdlProperty over made-up parameters ----------------------------------------------------------------------

const TYPES = ["length", "angle", "real", "intensity", "integer", "lineType", "material", "fillPattern", "penColor", "buildingMaterial", "profile", "boolean", "lightSwitch", "string", "unknown", undefined];
const NUMS = [NaN, -0, 0, 1, -1, 0.5, 1.5, 2.5, -2.5, 1 / 3, 1234.56789, 1e9, Infinity, -Infinity, 5e-324];
const PROP_VALUES: unknown[] = [...NUMS, "text", "", true, false, null, undefined, [1, 2], [], "é😀"];
const propRecords = (() => {
  const rnd = seeded(438);
  const out: unknown[] = [];
  for (const type of TYPES)
    for (const value of PROP_VALUES) for (const name of ["Width", "", undefined]) out.push({ name, type, code: 1, value, dims: null, flags: 0 });
  for (let i = 0; i < 200; i++) out.push({ name: `Q${i}`, type: TYPES[Math.floor(rnd() * TYPES.length)], code: 0, value: NUMS[Math.floor(rnd() * NUMS.length)], dims: null, flags: 0 });
  return out;
})();
const propGot = wasm.strict(438, propRecords) as unknown[];
let propDiffs = 0;
let propFirst = "";
let propsWithValue = 0;
propRecords.forEach((p, i) => {
  const want = gdlProperty(p as GdlParam) ?? null;
  if (want !== null) propsWithValue++;
  if (differ(want, propGot[i] ?? null)) {
    propDiffs++;
    if (!propFirst) propFirst = `param ${i} (${(p as { type?: string }).type}): TypeScript ${JSON.stringify(want)} module ${JSON.stringify(propGot[i])}`;
  }
});
check(propDiffs === 0, `gdlProperty: ${propRecords.length} made-up parameters agree (${propsWithValue} give a property)${propDiffs ? `; first ${propFirst}` : ""}`);

// ---- 439: partBodiesOf over made-up bodies and frames (the 1 km filter with far origins, NaN and 1e220 coordinates) ------

/** Most coordinates are ordinary (a few metres: a run's points are in metres, its frame turns them to millimetres); some are the
 * odd values a script can draw (NaN, 1e220, and kilometres away, which the 1 km filter drops). */
const ODD_COORDS = [NaN, 1e220, -1e220, 5e3, 2e3, 1e7, -3e3, -0, 1e-9];
const ORIGINS = [
  [0, 0, 0],
  [5e6, 0, 0],
  [-2e6, 1e6, 0],
  [1e220, 0, 0],
  [NaN, 0, 0],
  [0.5, 0.5, 0.5],
];
const bodyCases = (() => {
  const rnd = seeded(439);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const out: { bodies: unknown[]; frame: { o: number[]; x: number[]; y: number[] } }[] = [];
  for (let i = 0; i < 300; i++) {
    const bodies = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => ({
      closed: rnd() < 0.5,
      faces: Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => ({
        material: pick([0, 1, 2, 3, -1, NaN]),
        pts: Array.from({ length: 2 + Math.floor(rnd() * 4) }, () => [0, 1, 2].map(() => (rnd() < 0.9 ? (rnd() - 0.5) * 8 : pick(ODD_COORDS)))),
      })),
    }));
    const turn = rnd() * 6.3;
    const mirrored = rnd() < 0.3;
    const x = mirrored ? [-Math.sin(turn), Math.cos(turn)] : [Math.cos(turn), Math.sin(turn)];
    const y = mirrored ? [Math.cos(turn), Math.sin(turn)] : [-Math.sin(turn), Math.cos(turn)];
    out.push({ bodies, frame: { o: [...pick(ORIGINS)], x, y } });
  }
  return out;
})();
const bodiesGot = wasm.strict(439, { looks: looks.map(([m, l]) => [m, l]), items: bodyCases }) as unknown[][];
let bodyDiffs = 0;
let bodyFirst = "";
let filtered = 0;
let kept = 0;
bodyCases.forEach((c, i) => {
  const want = partBodiesOf({ bodies: c.bodies } as never, c.frame as never, lookOf);
  const unfiltered = partBodies({ bodies: c.bodies } as never, c.frame as never, lookOf).length;
  filtered += unfiltered - want.length;
  kept += want.length;
  if (differ(want, bodiesGot[i] ?? null)) {
    bodyDiffs++;
    if (!bodyFirst) bodyFirst = `case ${i}: TypeScript ${JSON.stringify(want).slice(0, 200)} module ${JSON.stringify(bodiesGot[i]).slice(0, 200)}`;
  }
});
check(bodyDiffs === 0, `partBodiesOf: ${bodyCases.length} made-up body lists agree (${kept} bodies kept, the 1 km filter left out ${filtered} of the rest)${bodyDiffs ? `; first ${bodyFirst}` : ""}`);

// ---- timing: the largest project, warm, best of three ---------------------------------------------------------------

const largest = projects.reduce((a, b) => (statSync(b).size > statSync(a).size ? b : a));
const largestBytes = new Uint8Array(readFileSync(largest));
const timeIt = async (fn: () => unknown): Promise<number> => {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    await fn();
    best = Math.min(best, performance.now() - t);
  }
  return best;
};
const bigArch = await tsRead(largestBytes, WANTED);
const bigCalls = callsOf(bigArch, largestBytes, WANTED, 99);
const tsMs = await timeIt(() => {
  const runOf = runOfMaker(bigArch, null);
  bigCalls.list.forEach((c, i) => {
    const key = c.opening ? openingRunKey(c.o as WallOpening, bigCalls.thickness[i], (c.o as WallOpening).width * M, (c.o as WallOpening).height * M) : objectRunKey(c.o as PlacedObject);
    const run = runOf(c.o, key);
    if (run) partBodiesOf(run, bigCalls.frames[i] ?? defaultFrame(c.o, c.opening), lookOf);
  });
});
const modMs = await timeIt(() => wasm.strict(436, bigCalls.input));
console.log(
  `time, ${largest.slice(SAMPLES.length + 1)} (${largestBytes.length.toLocaleString("en")} bytes, ${bigCalls.list.length} calls): ` +
    `TypeScript runOfMaker and partBodiesOf ${tsMs.toFixed(1)} ms (its read not counted); module op 436 (its read, runs and bodies) ${modMs.toFixed(1)} ms`
);

console.log(`compared ${calls} calls (${shared} repeated keys, ${ranWithBodies} runs with bodies, ${bodiesOut} bodies); ${handed} calls handed to TypeScript`);
console.log(failures ? `${failures} FAILED` : "all ok");
process.exit(failures ? 1 : 0);
