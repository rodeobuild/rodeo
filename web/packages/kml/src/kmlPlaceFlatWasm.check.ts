// Checks the batched places (KmlOptions.placeFlat, one call for every corner) in the module's KML writer against the
// per-corner place: the same text to the bit, with the module (kml.wasm, op 4) run strictly, on seeded made-up drawings
// (layers and objects with several meshes, names with XML specials, places that give negative, huge and NaN
// coordinates, a height offset). Also the TypeScript writer with placeFlat set aside, which never calls it. Run from web/:
//   npx tsx packages/kml/src/kmlPlaceFlatWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { kmlDocument, kmlDocumentWasm, type KmlOptions } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../kml.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `kml.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

let seed = 20261225;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const NUMS = [0, -0, 1e7, -1e7, Number.NaN, 12.5];
const coord = (): number => (rand() < 0.1 ? NUMS[int(NUMS.length)]! : (rand() * 2 - 1) * 5000);
const NAMES = ["Roof & <gutter>", 'say "hi"', "Ünïcode", "", "Layer 1", "plain"];

function meshes(count: number): Mesh3D[] {
  return Array.from({ length: count }, () => {
    const tris = 9 * (1 + int(6));
    const triangles = new Float32Array(tris);
    for (let k = 0; k < triangles.length; k++) triangles[k] = coord();
    return { objectId: `o${int(4)}`, layerId: String(int(3)), triangles, color: rand() < 0.5 ? "#c08040" : "rgba(10,200,30,0.5)", opacity: rand() < 0.5 ? 1 : 0.4 } as Mesh3D;
  });
}

// the place: a made-up affine map with the odd values (negative, huge, NaN) passed through unchanged
const place = (p: { x: number; y: number }) => ({ lat: 51.5 + p.y * 9e-9, lon: -0.12 + p.x * 1.4e-8 });
const flatCalls: number[] = [];
const placeFlat = (xy: Float64Array): Float64Array => {
  flatCalls.push(xy.length / 2);
  const out = new Float64Array(xy.length);
  for (let i = 0; i < xy.length; i += 2) {
    const p = place({ x: xy[i]!, y: xy[i + 1]! });
    out[i] = p.lat;
    out[i + 1] = p.lon;
  }
  return out;
};
const base = (zOffset: number): KmlOptions => ({
  name: "Drawing <1>",
  layerName: (id) => NAMES[Number(id) % NAMES.length] ?? id,
  objectName: (id) => NAMES[(id.length + id.charCodeAt(1)) % NAMES.length] || "Object",
  place,
  zOffset,
});

const CASES = Number(process.env.WASM_CHECK_CASES ?? 60);
let compared = 0;
let diffs = 0;
let first = "";
let withFlat = 0;
for (let c = 0; c < CASES; c++) {
  const ms = meshes(1 + int(5));
  const z = rand() < 0.5 ? 0 : (rand() - 0.5) * 2000;
  const o = base(z);
  const perCorner = kmlDocumentWasm(ms, o);
  flatCalls.length = 0;
  const flat = kmlDocumentWasm(ms, { ...o, placeFlat });
  if (flatCalls.length === 1) withFlat++;
  compared++;
  if (typeof perCorner !== "string" || typeof flat !== "string" || differ(flat, perCorner)) {
    diffs++;
    if (!first) first = "module text differs with placeFlat";
  }
  // the TypeScript writer never calls placeFlat, so its text is the same with or without it
  if (differ(kmlDocument(ms, { ...o, placeFlat }), kmlDocument(ms, o))) diffs++;
}
check(diffs === 0, `kml.wasm with placeFlat: ${compared} drawings, one batch each (${withFlat} calls), ${diffs} differences${first ? ` (first: ${first})` : ""}`);

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
