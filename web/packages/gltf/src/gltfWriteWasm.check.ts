// Checks the glTF writer's pure step in gltf.wasm (rust/src/write.rs, operations 5 and 6) against write.ts's glbBytes:
// the same bytes, to the bit. Run from web/:
//   npx tsx packages/gltf/src/gltfWriteWasm.check.ts </dev/null
// Operation 5 takes the scene as gatherGlb gives it, operation 6 the scene flat (glbFlat), which writeGlb routes. On
// made-up scenes (seeded: layers and meshes, colours that read and ones that don't, opacities out of range, NaN,
// degenerate and infinite corners, names with every kind of character, empty layers and empty scenes, and meshes of up to
// 480 triangles over several of write.rs's blocks; a scene whose corners or normals are NaN is handed to the TypeScript,
// as the module cannot give a NaN's sign to the bit), on flat scenes that do not add up, on a drawing made with the vwx
// package, and timed on a 1,000,000-triangle scene. writeGlb routes a scene to the module past the gate
// (gltfExportRoute.check.ts times that). GLTF_WRITE_ROUNDS sets the number of made-up scenes (default 60, and 20 big).
// The public glTF samples are not used here: they are read into the reader's model, not a GlbScene.
// Point clouds (operation 7, glbCloudsFlat): made-up scenes with clouds among their meshes (colours or none, origins far
// from the origin, NaN positions handed to the TypeScript), the edges (clouds alone, a cloud of no points), the hand-offs,
// writeGlb's gate, and a million-point cloud timed.

import { readFileSync } from "node:fs";
import { HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportGlb, gatherGlb, glbBytes, glbCloudPoints, glbCloudsFlat, glbFlat, MODULE_GLB_CLOUD_MIN_POINTS, writeGlb, type GlbScene } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytesOfModule = readFileSync(new URL("../gltf.wasm", import.meta.url));
await wasm.use(bytesOfModule);
check(wasm.inUse(), `gltf.wasm starts (${bytesOfModule.length.toLocaleString("en")} bytes)`);

/** The first byte where two files differ, or "" when they are the same. */
function firstDiff(a: Uint8Array, b: Uint8Array): string {
  if (a.length !== b.length) return `length ${a.length} against ${b.length}`;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return `byte ${i}: ${a[i]} against ${b[i]}`;
  return "";
}

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ["Wall", "", " ", "a\u0000b\u001fc", "naïve ✓", "tab\there", "<&>\"'", "𝔘nicode", "L".repeat(300), "Group 1", "  pad  "];
const COLOURS = ["#ff0000", "#00ff00", "#0A0b0C", "#123456", "#abc", "#ABCDEF", "zzzzzz", "", "#00000", " #ffffff ", "#ffffff", "#000000"];
const OPACITIES = [1, 0.5, 0, 0.25, 2, -1, NaN, 1 / 3, 0.999, -0];

/** Triangles: n of them, with degenerate ones, NaN and infinite corners and -0 mixed in. */
function triangles(r: () => number, n: number, finite = false): Float32Array {
  const out = new Float32Array(9 * n);
  for (let i = 0; i < out.length; i++) {
    const roll = r();
    out[i] = roll < 0.02 ? (finite ? 0 : NaN) : roll < 0.03 ? (finite ? 1 : Infinity) : roll < 0.04 ? -0 : Math.round((r() * 2 - 1) * 4000) / (r() < 0.5 ? 1 : 4);
  }
  // some triangles with two equal corners
  for (let t = 0; t < n; t += 7) for (let k = 0; k < 3; k++) out[9 * t + 3 + k] = out[9 * t + k]!;
  return out;
}

/** A made-up scene: `seed` picks its shape; `scale` its size (meshes per layer and triangles per mesh). */
function randomScene(seed: number, scale = 1, finite = false): GlbScene {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const groups: GlbScene["groups"] = [];
  const layers = Math.floor(r() * 5);
  for (let g = 0; g < layers; g++) {
    const meshes: GlbScene["groups"][number]["meshes"] = [];
    const count = Math.floor(r() * 4 * scale);
    for (let m = 0; m < count; m++) {
      meshes.push({
        name: pick(NAMES),
        color: pick(COLOURS),
        opacity: pick(OPACITIES),
        triangles: triangles(r, 1 + Math.floor(r() * 6 * scale), finite),
      });
    }
    groups.push({ name: pick(NAMES), meshes });
  }
  return { groups };
}

/** A scene as each operation takes it: operation 5 the scene's objects, operation 6 the scene flat (glbFlat). */
const inputOf = (op: 5 | 6, scene: GlbScene): unknown => (op === 5 ? scene : glbFlat(scene));

// made-up scenes: the module's bytes are the TypeScript's, to the bit, by both operations; past the first rounds, scenes
// of finite corners with meshes of up to 480 triangles (several of write.rs's blocks, a triangle of no area every seventh)
const rounds = Number(process.env.GLTF_WRITE_ROUNDS ?? 60);
for (const op of [5, 6] as const) {
  let same = 0;
  let handed = 0;
  let firstFail = "";
  for (let seed = 1; seed <= rounds + 20; seed++) {
    const scene = seed > rounds ? randomScene(seed, 20 + (seed % 5) * 15, true) : randomScene(seed, seed % 4 === 0 ? 3 : 1);
    const ts = glbBytes(scene);
    let rs: Uint8Array;
    try {
      rs = wasm.strict(op, inputOf(op, scene)) as Uint8Array;
    } catch (err) {
      // a NaN corner or normal: the module hands the scene to the TypeScript, which writes it
      if (!(err instanceof HandedToTypeScript)) throw err;
      handed++;
      continue;
    }
    const d = firstDiff(ts, rs);
    if (d) {
      if (!firstFail) firstFail = `seed ${seed}: ${d}`;
    } else same++;
  }
  check(!firstFail, firstFail || `operation ${op}: ${rounds + 20} made-up scenes: ${same} written the same by the module and the TypeScript, ${handed} handed to the TypeScript (a NaN corner)`);
  check(same > 20, `operation ${op}: some made-up scenes are written by the module (${same})`);

  // the edges: an empty scene, a layer with no meshes, a scene of one empty mesh, a mesh with no triangles
  const edges: GlbScene[] = [
    { groups: [] },
    { groups: [{ name: "Empty", meshes: [] }] },
    { groups: [{ name: "One", meshes: [{ name: "m", color: "#ff0000", opacity: 1, triangles: new Float32Array(0) }] }] },
  ];
  for (const [i, scene] of edges.entries()) {
    const d = firstDiff(glbBytes(scene), wasm.strict(op, inputOf(op, scene)) as Uint8Array);
    check(!d, `operation ${op}: edge scene ${i} written the same${d ? `: ${d}` : ""}`);
  }

  // the hand-off: a colour that is not ASCII, and a name with a lone surrogate, cannot cross into the module; the routed
  // call then gives NO_WASM and the TypeScript writes the file
  const nonAscii: GlbScene = { groups: [{ name: "x", meshes: [{ name: "m", color: "#é00000", opacity: 1, triangles: new Float32Array(9) }] }] };
  let nonAsciiHanded = false;
  try {
    wasm.strict(op, inputOf(op, nonAscii));
  } catch (err) {
    nonAsciiHanded = err instanceof HandedToTypeScript;
  }
  check(nonAsciiHanded, `operation ${op}: a colour that is not ASCII is handed to the TypeScript (strict throws HandedToTypeScript)`);
  check(wasm.call(op, inputOf(op, nonAscii)) === NO_WASM, `operation ${op}: a colour that is not ASCII gives NO_WASM through wasm.call (exportGlb then writes the TypeScript's bytes)`);
  const loneSurrogate: GlbScene = { groups: [{ name: "x\ud800y", meshes: [] }] };
  check(wasm.call(op, inputOf(op, loneSurrogate)) === NO_WASM, `operation ${op}: a name with a lone surrogate gives NO_WASM through wasm.call`);
}

// operation 6's flat scene: a mesh whose triangles are not a Float32Array, or a name that is not a string, is not made
// flat (writeGlb then writes it in TypeScript); a flat scene that does not add up is handed back
check(glbFlat({ groups: [{ name: "x", meshes: [{ name: "m", color: "#fff", opacity: 1, triangles: [0, 0, 0, 1, 0, 0, 0, 1, 0] as unknown as Float32Array }] }] }) === null, "glbFlat: a mesh of a plain array is left to the TypeScript");
check(glbFlat({ groups: [{ name: 7 as unknown as string, meshes: [] }] }) === null, "glbFlat: a name that is not a string is left to the TypeScript");
for (const [what, input] of [
  ["a length past the text", ["ab", Float64Array.from([1, 5, 0]), new Float32Array(0)]],
  ["counts left over", ["ab", Float64Array.from([1, 2, 0, 9]), new Float32Array(0)]],
  ["text left over", ["abc", Float64Array.from([1, 2, 0]), new Float32Array(0)]],
  ["floats left over", ["ab", Float64Array.from([1, 2, 0]), new Float32Array(9)]],
  ["a fractional count", ["ab", Float64Array.from([1.5, 2, 0]), new Float32Array(0)]],
  ["a length that splits a character", ["𝔘", Float64Array.from([1, 1, 0]), new Float32Array(0)]],
  ["a list of meshes' floats one short", ["ab", Float64Array.from([1, 2, 1, 0, 0, 9, 1]), []]],
  ["a list of meshes' floats one over", ["ab", Float64Array.from([1, 2, 1, 0, 0, 9, 1]), [new Float32Array(9), new Float32Array(9)]]],
  ["a mesh's floats in the list of another length", ["ab", Float64Array.from([1, 2, 1, 0, 0, 9, 1]), [new Float32Array(6)]]],
] as const) {
  let handedBack = false;
  try {
    wasm.strict(6, input);
  } catch (err) {
    handedBack = err instanceof HandedToTypeScript;
  }
  check(handedBack, `operation 6: ${what} is handed to the TypeScript`);
}
{
  // writeGlb, the routed export, on a made-up scene with the module warm (every scene goes to it)
  wasm.warmHere();
  const scene = randomScene(3, 3, true);
  const d = firstDiff(writeGlb(scene), glbBytes(scene));
  check(!d && wasm.warm(6), `writeGlb on a warm module gives the TypeScript's bytes${d ? `: ${d}` : ""}`);
}

// a drawing with one extruded rectangle: exportGlb (the TypeScript writer, which is what ships) against the module on the
// same scene
{
  const s = openVwx(blankDrawing("mm"), "a.vwx");
  const layer = s.doc.layers()[0]!;
  const [c] = s.addColors(["#e9c46a"]);
  const id = s.addObject(layer.id, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 }, undefined, { fillPattern: 1, fillFore: c, fillBack: c });
  s.extrudeObjects([id], 3000);
  const ours = exportGlb(s.doc, new Set([layer.id]));
  for (const op of [5, 6] as const) {
    const rs = wasm.strict(op, inputOf(op, gatherGlb(s.doc, new Set([layer.id])))) as Uint8Array;
    const d = firstDiff(ours, rs);
    check(!d, `operation ${op}: a drawing's glTF is the same from the module as from exportGlb${d ? `: ${d}` : ""}`);
  }
}

// the largest case: 1,000,000 triangles in ten meshes
{
  const big: GlbScene = {
    groups: [
      {
        name: "Big",
        meshes: Array.from({ length: 10 }, (_, k) => ({ name: `Part ${k}`, color: "#c08040", opacity: 1, triangles: triangles(rng(900 + k), 100000, true) })),
      },
    ],
  };
  const t0 = performance.now();
  const ts = glbBytes(big);
  const tsMs = performance.now() - t0;
  const t1 = performance.now();
  const rs = wasm.strict(6, glbFlat(big)) as Uint8Array;
  const rsMs = performance.now() - t1;
  const d = firstDiff(ts, rs);
  check(!d, `1,000,000 triangles written the same: module ${rsMs.toFixed(0)} ms, TypeScript ${tsMs.toFixed(0)} ms${d ? `: ${d}` : ""}`);
  console.log(`time: module ${rsMs.toFixed(0)} ms, TypeScript ${tsMs.toFixed(0)} ms on 1,000,000 triangles`);
}


// point clouds (operation 7): the module's bytes are the TypeScript's, to the bit, on made-up scenes with clouds
{
  const cloudsOf = (seed: number, finite: boolean): GlbScene => {
    const scene = randomScene(seed, 2, finite);
    const r = rng(seed + 5000);
    for (const g of scene.groups) {
      const n = Math.floor(r() * 3);
      g.clouds = Array.from({ length: n }, (_, k) => {
        const points = Math.floor(r() * 400);
        const xyz = new Float32Array(3 * points);
        for (let i = 0; i < xyz.length; i++) xyz[i] = Math.fround((r() - 0.5) * 60_000);
        if (!finite && points > 2 && r() < 0.3) xyz[0] = NaN;
        const origin: [number, number, number] = r() < 0.5 ? [530_099_000 + k, 180_098_000, 20_000] : [Math.round((r() - 0.5) * 2e6), Math.round((r() - 0.5) * 2e6), 0];
        return { name: NAMES[Math.floor(r() * NAMES.length)]!, origin, xyz, ...(r() < 0.6 ? { rgb: Uint8Array.from({ length: 3 * points }, () => Math.floor(r() * 256)) } : {}) };
      });
    }
    return scene;
  };
  const cloudRounds = Number(process.env.GLTF_CLOUD_ROUNDS ?? 60);
  let same = 0;
  let handed = 0;
  let firstFail = "";
  for (let seed = 1; seed <= cloudRounds; seed++) {
    const scene = cloudsOf(seed, seed % 3 !== 0);
    if (!scene.groups.some((g) => g.clouds?.length)) continue;
    const ts = glbBytes(scene);
    const flat = glbCloudsFlat(scene);
    if (!flat) throw new Error(`glbCloudsFlat refused made-up scene ${seed}`);
    let rs: Uint8Array;
    try {
      rs = wasm.strict(7, flat) as Uint8Array;
    } catch (err) {
      if (!(err instanceof HandedToTypeScript)) throw err;
      handed++;
      continue;
    }
    const d = firstDiff(ts, rs);
    if (d) {
      if (!firstFail) firstFail = `seed ${seed}: ${d}`;
    } else same++;
  }
  check(!firstFail, firstFail || `operation 7: ${cloudRounds} made-up scenes with clouds: ${same} written the same by the module and the TypeScript, ${handed} handed to the TypeScript (a NaN position)`);
  check(same > 10, `operation 7: some scenes with clouds are written by the module (${same})`);

  // the edges: clouds alone (no meshes, so no materials), a cloud of no points, a layer of clouds and no meshes
  const edges: GlbScene[] = [
    { groups: [{ name: "Scan", meshes: [], clouds: [{ name: "c", origin: [530_099_000, 180_098_000, 20_000], xyz: Float32Array.from([1000, 2000, 3000, 4000, 5000, 6000]), rgb: Uint8Array.from([255, 0, 7, 9, 9, 9]) }] }] },
    { groups: [{ name: "Scan", meshes: [], clouds: [{ name: "none", origin: [0, 0, 0], xyz: new Float32Array(0) }] }] },
    { groups: [{ name: "A", meshes: [{ name: "m", color: "#ff0000", opacity: 1, triangles: new Float32Array(9) }], clouds: [{ name: "c", origin: [-5, 0, 7], xyz: Float32Array.from([1, 2, 3]) }] }, { name: "B", meshes: [], clouds: [] }] },
  ];
  for (const [i, scene] of edges.entries()) {
    const d = firstDiff(glbBytes(scene), wasm.strict(7, glbCloudsFlat(scene)!) as Uint8Array);
    check(!d, `operation 7: edge scene ${i} written the same${d ? `: ${d}` : ""}`);
  }

  // hand-offs: a NaN position gives NO_WASM through wasm.call; a cloud whose colours don't match its points is left to the TypeScript
  const nan: GlbScene = { groups: [{ name: "x", meshes: [], clouds: [{ name: "c", origin: [0, 0, 0], xyz: Float32Array.from([NaN, 0, 0]) }] }] };
  check(wasm.call(7, glbCloudsFlat(nan)!) === NO_WASM, "operation 7: a NaN position gives NO_WASM through wasm.call (the TypeScript writes it)");
  const short: GlbScene = { groups: [{ name: "x", meshes: [], clouds: [{ name: "c", origin: [0, 0, 0], xyz: new Float32Array(6), rgb: new Uint8Array(3) }] }] };
  check(glbCloudsFlat(short) === null, "glbCloudsFlat: a cloud whose colours don't match its points is left to the TypeScript");

  // writeGlb routes a scene of clouds past the gate once the module is in use, and gives the TypeScript's bytes
  const big = (n: number): GlbScene => ({ groups: [{ name: "Scan", meshes: [], clouds: [{ name: "c", origin: [530_099_000, 180_098_000, 20_000], xyz: Float32Array.from({ length: 3 * n }, (_, i) => (i * 37) % 9000), rgb: Uint8Array.from({ length: 3 * n }, (_, i) => i % 256) }] }] });
  wasm.warmHere();
  const routed = big(MODULE_GLB_CLOUD_MIN_POINTS);
  check(glbCloudPoints(routed) >= MODULE_GLB_CLOUD_MIN_POINTS && !firstDiff(writeGlb(routed), glbBytes(routed)), `writeGlb on a scene of ${MODULE_GLB_CLOUD_MIN_POINTS.toLocaleString("en")} points gives the TypeScript's bytes`);

  // timed: a million-point cloud, TypeScript against module, warm, median of three
  const huge = big(1_000_000);
  const times = (f: () => unknown): number => {
    f();
    const xs: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      f();
      xs.push(performance.now() - t0);
    }
    return xs.sort((a, b) => a - b)[1]!;
  };
  const tsMs = times(() => glbBytes(huge));
  const rsMs = times(() => wasm.strict(7, glbCloudsFlat(huge)!));
  const d = firstDiff(glbBytes(huge), wasm.strict(7, glbCloudsFlat(huge)!) as Uint8Array);
  check(!d, `1,000,000 points written the same: module ${rsMs.toFixed(0)} ms, TypeScript ${tsMs.toFixed(0)} ms (median of three, warm)${d ? `: ${d}` : ""}`);
}
if (failures) process.exit(1);
console.log(`ok: ${rounds} scenes and the edges written the same by the module and the TypeScript`);
