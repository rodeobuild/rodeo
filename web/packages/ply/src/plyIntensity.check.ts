// Checks that a PLY point cloud keeps its intensity: a vertex property named intensity, scalar_Intensity or reflectance
// comes in as the cloud's intensity (0 to 65535, as E57 keeps it) when the vertices have no colours. A float from 0 to 1
// scales by 65535; other floats are scaled to their own range; an integer byte scales by 255. A cloud with colours keeps
// its colours and no intensity. Run from web/:
//   node_modules/.bin/tsx packages/ply/src/plyIntensity.check.ts </dev/null
// The files are made up here. A trap or a difference fails.

import { readFileSync } from "node:fs";
import { parsePly } from "./read.ts";
import { parsePly as parseRouted } from "./index.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../ply.wasm", import.meta.url)));

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** An ASCII PLY vertex cloud with the given vertex properties, one row of values per point. */
function ascii(props: string[], rows: number[][]): Uint8Array {
  const head = [
    "ply",
    "format ascii 1.0",
    `element vertex ${rows.length}`,
    ...props.map((p) => `property ${p}`),
    "end_header",
  ];
  const body = rows.map((r) => r.join(" "));
  return new TextEncoder().encode([...head, ...body, ""].join("\n"));
}

/** The intensity of the cloud the file makes, or undefined when it has none. */
function intensityOf(bytes: Uint8Array): number[] | undefined {
  const m = parsePly(bytes, "cloud.ply");
  // ply.wasm (routed through index.ts) gives the same cloud, the same intensity to the bit
  const r = parseRouted(bytes, "cloud.ply");
  const a = JSON.stringify(m.tree?.top.clouds ?? null, (_k, v) => (v instanceof Uint16Array || v instanceof Float64Array ? Array.from(v) : v));
  const b = JSON.stringify(r.tree?.top.clouds ?? null, (_k, v) => (v instanceof Uint16Array || v instanceof Float64Array ? Array.from(v) : v));
  if (a !== b) failures++, console.log(`FAIL the module and TypeScript clouds differ: ${a} against ${b}`);
  const cloud = m.tree?.top.clouds?.[0];
  return cloud?.intensity ? Array.from(cloud.intensity) : undefined;
}

// a float from 0 to 1 scales by 65535
const unit = intensityOf(ascii(["float x", "float y", "float z", "float intensity"], [[0, 0, 0, 0], [1, 0, 0, 0.5], [0, 1, 0, 1]]));
check(unit !== undefined && unit.join() === "0,32768,65535", `a float intensity from 0 to 1 scales by 65535 (${unit?.join()})`);

// a float outside 0 to 1 is scaled to its own range (the smallest to 0, the largest to 65535)
const range = intensityOf(ascii(["float x", "float y", "float z", "float scalar_Intensity"], [[0, 0, 0, 10], [1, 0, 0, 20], [0, 1, 0, 30]]));
check(range !== undefined && range.join() === "0,32768,65535", `a float intensity past 1 is scaled to its own range (${range?.join()})`);

// a byte scales by 255
const byteI = intensityOf(ascii(["float x", "float y", "float z", "uchar reflectance"], [[0, 0, 0, 0], [1, 0, 0, 255]]));
check(byteI !== undefined && byteI.join() === "0,65535", `a byte reflectance scales by 255 (${byteI?.join()})`);

// a whole number of a wider type goes past the byte's 255, or under 0: its own range too
const short = intensityOf(ascii(["float x", "float y", "float z", "short intensity"], [[0, 0, 0, -2048], [1, 0, 0, 0], [0, 1, 0, 2047]]));
check(short !== undefined && short.join() === "0,32776,65535", `a short intensity is scaled to its own range (${short?.join()})`);

// with colours, the colours are kept and the cloud has no intensity
const coloured = intensityOf(ascii(["float x", "float y", "float z", "uchar red", "uchar green", "uchar blue", "float intensity"], [[0, 0, 0, 255, 0, 0, 0.5], [1, 0, 0, 0, 255, 0, 1]]));
check(coloured === undefined, "a cloud with colours has no intensity from its vertices");

// no intensity property: no intensity
const plain = intensityOf(ascii(["float x", "float y", "float z"], [[0, 0, 0], [1, 1, 1]]));
check(plain === undefined, "a cloud with no intensity property has none");

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
