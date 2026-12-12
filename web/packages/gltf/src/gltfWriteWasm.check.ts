// Checks the glTF writer's pure step in gltf.wasm (rust/src/write.rs, operation 5) against write.ts's glbBytes: the same
// bytes, to the bit. Run from web/:
//   npx tsx packages/gltf/src/gltfWriteWasm.check.ts </dev/null
// On made-up scenes (seeded: layers and meshes, colours that read and ones that don't, opacities out of range, NaN,
// degenerate and infinite corners, names with every kind of character, empty layers and empty scenes; a scene whose
// corners or normals are NaN is handed to the TypeScript, as the module cannot give a NaN's sign to the bit), on a
// drawing made with the vwx package, and timed on a 1,000,000-triangle scene. The module is a probe only: it is slower
// there than the TypeScript, so exportGlb keeps glbBytes. GLTF_WRITE_ROUNDS sets the number of made-up scenes (default 60).
// The public glTF samples are not used here: they are read into the reader's model, not a GlbScene.

import { readFileSync } from "node:fs";
import { HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportGlb, gatherGlb, glbBytes, type GlbScene } from "./write.ts";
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
function randomScene(seed: number, scale = 1): GlbScene {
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
        triangles: triangles(r, 1 + Math.floor(r() * 6 * scale)),
      });
    }
    groups.push({ name: pick(NAMES), meshes });
  }
  return { groups };
}

// made-up scenes: the module's bytes are the TypeScript's, to the bit
const rounds = Number(process.env.GLTF_WRITE_ROUNDS ?? 60);
let same = 0;
let handed = 0;
let firstFail = "";
for (let seed = 1; seed <= rounds; seed++) {
  const scene = randomScene(seed, seed % 4 === 0 ? 3 : 1);
  const ts = glbBytes(scene);
  let rs: Uint8Array;
  try {
    rs = wasm.strict(5, scene) as Uint8Array;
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
check(!firstFail, firstFail || `${rounds} made-up scenes: ${same} written the same by the module and the TypeScript, ${handed} handed to the TypeScript (a NaN corner)`);
check(same > 0, `some made-up scenes are written by the module (${same})`);

// the edges: an empty scene, a layer with no meshes, a scene of one empty mesh, a mesh with no triangles
const edges: GlbScene[] = [
  { groups: [] },
  { groups: [{ name: "Empty", meshes: [] }] },
  { groups: [{ name: "One", meshes: [{ name: "m", color: "#ff0000", opacity: 1, triangles: new Float32Array(0) }] }] },
];
for (const [i, scene] of edges.entries()) {
  const d = firstDiff(glbBytes(scene), wasm.strict(5, scene) as Uint8Array);
  check(!d, `edge scene ${i} written the same${d ? `: ${d}` : ""}`);
}

// the hand-off: a colour that is not ASCII, and a name with a lone surrogate, cannot cross into the module; the routed
// call then gives NO_WASM and the TypeScript writes the file
const nonAscii: GlbScene = { groups: [{ name: "x", meshes: [{ name: "m", color: "#é00000", opacity: 1, triangles: new Float32Array(9) }] }] };
let nonAsciiHanded = false;
try {
  wasm.strict(5, nonAscii);
} catch (err) {
  nonAsciiHanded = err instanceof HandedToTypeScript;
}
check(nonAsciiHanded,"a colour that is not ASCII is handed to the TypeScript (strict throws HandedToTypeScript)");
check(wasm.call(5, nonAscii) === NO_WASM, "a colour that is not ASCII gives NO_WASM through wasm.call (operation 5 is probe only; exportGlb keeps glbBytes)");
const loneSurrogate: GlbScene = { groups: [{ name: "x\ud800y", meshes: [] }] };
check(wasm.call(5, loneSurrogate) === NO_WASM, "a name with a lone surrogate gives NO_WASM through wasm.call");

// a drawing with one extruded rectangle: exportGlb (the TypeScript writer, which is what ships) against the module on the
// same scene
{
  const s = openVwx(blankDrawing("mm"), "a.vwx");
  const layer = s.doc.layers()[0]!;
  const [c] = s.addColors(["#e9c46a"]);
  const id = s.addObject(layer.id, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 }, undefined, { fillPattern: 1, fillFore: c, fillBack: c });
  s.extrudeObjects([id], 3000);
  const ours = exportGlb(s.doc, new Set([layer.id]));
  const rs = wasm.strict(5, gatherGlb(s.doc, new Set([layer.id]))) as Uint8Array;
  const d = firstDiff(ours, rs);
  check(!d, `a drawing's glTF is the same from the module as from exportGlb${d ? `: ${d}` : ""}`);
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
  const rs = wasm.strict(5, big) as Uint8Array;
  const rsMs = performance.now() - t1;
  const d = firstDiff(ts, rs);
  check(!d, `1,000,000 triangles written the same: module ${rsMs.toFixed(0)} ms, TypeScript ${tsMs.toFixed(0)} ms${d ? `: ${d}` : ""}`);
  console.log(`time: module ${rsMs.toFixed(0)} ms, TypeScript ${tsMs.toFixed(0)} ms on 1,000,000 triangles`);
}

if (failures) process.exit(1);
console.log(`ok: ${rounds} scenes and the edges written the same by the module and the TypeScript`);
