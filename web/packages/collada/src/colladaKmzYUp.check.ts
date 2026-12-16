// Checks parseKmzYUp (collada.wasm's operation 6: parseKmz with yUpModel's turn made in the module) against parseKmz
// (operation 2) turned in JavaScript when its frame is z up (yUp false) and it is not a tree; a y-up model comes back as
// parseKmz gives it. Made-up KMZ files (a Z_UP and a Y_UP Collada document in a zip, with a mesh of 3,000 triangles),
// bit for bit; then the TypeScript fallback (no module). Run from web/: npx tsx packages/collada/src/colladaKmzYUp.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { zipFiles } from "@rodeo.build/codecs";
import { parseKmz, parseKmzYUp } from "./index.ts";
import { parseKmz as parseKmzTs } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../collada.wasm", import.meta.url)));
check(wasm.inUse(), "collada.wasm starts");

function turnedInJs(file: any): any {
  const parts = file.parts.map((p: any) => {
    const xyz = Float64Array.from(p.xyz);
    const s = p.starts as Uint32Array;
    for (let f = 0; f + 1 < s.length; f++) {
      let i = s[f]!;
      const b = s[f + 1]!;
      while (i + 2 < b) {
        const x = xyz[i]!;
        const y = xyz[i + 1]!;
        const z = xyz[i + 2]!;
        xyz[i] = x;
        xyz[i + 1] = z;
        xyz[i + 2] = -y;
        i += 3;
      }
      while (i < b) xyz[i++] = 0;
    }
    return { ...p, xyz };
  });
  return { ...file, parts, frame: { mm: file.frame.mm, yUp: true } };
}

function colladaDoc(up: string, tris: number): string {
  const n = tris * 3;
  const pos: number[] = [];
  for (let i = 0; i < n * 3; i++) pos.push(Math.round(Math.sin(i * 0.31) * 1000) / 1000);
  const idx: number[] = [];
  for (let i = 0; i < n; i++) idx.push(i);
  return `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><unit meter="0.01" name="cm"/><up_axis>${up}</up_axis></asset>
<library_geometries><geometry id="g"><mesh><source id="p"><float_array id="pa" count="${pos.length}">${pos.join(" ")}</float_array>
<technique_common><accessor source="#pa" count="${n}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="v"><input semantic="POSITION" source="#p"/></vertices>
<triangles count="${tris}"><input semantic="VERTEX" source="#v" offset="0"/><p>${idx.join(" ")}</p></triangles></mesh></geometry></library_geometries>
<library_visual_scenes><visual_scene id="s"><node id="n"><instance_geometry url="#g"/></node></visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#s"/></scene></COLLADA>`;
}

const enc = new TextEncoder();
for (const up of ["Z_UP", "Y_UP"]) {
  const zip = zipFiles([["model.dae", enc.encode(colladaDoc(up, 1000))]]);
  const flat = parseKmz(zip);
  if ((flat as unknown) === NO_WASM) {
    check(false, `${up}: operation 2 is not in use`);
    continue;
  }
  const got = parseKmzYUp(zip);
  const frame = (flat as any).frame;
  const want = frame.yUp === false && !(flat as any).tree ? turnedInJs(flat) : flat;
  const d = differ(got, want);
  check(d === "", `${up} (frame yUp ${frame.yUp}): operation 6 is operation 2 turned in JavaScript where z up${d ? " (" + d.slice(0, 160) + ")" : ""}`);
}

await wasm.use(null);
const zUp = zipFiles([["model.dae", enc.encode(colladaDoc("Z_UP", 1000))]]);
const fallback = parseKmzYUp(zUp) as any;
check(differ(fallback, parseKmzTs(zUp)) === "" && fallback.frame?.yUp === false, "no module: the TypeScript model, unturned, frame yUp false");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
