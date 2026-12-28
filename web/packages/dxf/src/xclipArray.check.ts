// Checks an arrayed (MINSERT) block reference with a clip (XCLIP) in the DXF reader: each copy is clipped to the boundary
// placed with that copy, as AutoCAD clips it. A block holds a long line from -500 to 300 (x) at y 50, which runs out of
// the square 0..100 of the block on both sides. The insert is a DXF INSERT with two columns (70 and 71 set), 1000 apart, with the same clip on both. Copy k
// must keep only the part of its line inside its own square, from 1000 k to 1000 k + 100. Run from web/:
//   node --import tsx packages/dxf/src/xclipArray.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { parseDxf, type DxfEntity } from "./read.ts";
import { wasm } from "./wasm.ts";
import { clipEntities } from "./xclip.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const lines = (pairs: readonly (readonly [number, string | number])[]): string => pairs.map(([c, v]) => `${c}\n${v}`).join("\n");
const square = [0, 0, 100, 100];
const filterF1 = lines([
    [0, "SPATIAL_FILTER"],
    [5, "F1"],
    [100, "AcDbFilter"],
    [100, "AcDbSpatialFilter"],
    [70, 2],
    [10, square[0]],
    [20, square[1]],
    [10, square[2]],
    [20, square[3]],
    [210, 0],
    [220, 0],
    [230, 1],
    [11, 0],
    [21, 0],
    [31, 0],
    [71, 1],
    [72, 0],
    [73, 0],
    ...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0].map((v): [number, number] => [40, v]),
    ...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0].map((v): [number, number] => [40, v]),
  ]);
const dxf = [
  lines([[0, "SECTION"], [2, "BLOCKS"], [0, "BLOCK"], [2, "STRIP"], [70, 0], [10, 0], [20, 0]]),
  lines([[0, "LINE"], [8, "0"], [10, -500], [20, 50], [11, 300], [21, 50]]),
  lines([[0, "ENDBLK"]]),
  lines([[0, "ENDSEC"], [0, "SECTION"], [2, "ENTITIES"]]),
  lines([
    [0, "INSERT"],
    [5, "A1"],
    [102, "{ACAD_XDICTIONARY"],
    [360, "D1"],
    [102, "}"],
    [8, "ARRAY"],
    [2, "STRIP"],
    [10, 0],
    [20, 0],
    [41, 1],
    [42, 1],
    [43, 1],
    [50, 0],
    [70, 2],
    [71, 1],
    [44, 1000],
    [45, 0],
  ]),
  lines([[0, "ENDSEC"], [0, "SECTION"], [2, "OBJECTS"]]),
  // the clip: a boundary of the square 0..100 in the block's own frame, in the insert's frame the identity
  lines([[0, "DICTIONARY"], [5, "D1"], [100, "AcDbDictionary"], [3, "ACAD_FILTER"], [360, "D2"]]),
  lines([[0, "DICTIONARY"], [5, "D2"], [100, "AcDbDictionary"], [3, "SPATIAL"], [360, "F1"]]),
  filterF1,
  lines([[0, "ENDSEC"], [0, "EOF"]]),
].join("\n");

const drawing = parseDxf(dxf);
const strip = drawing.entities.filter((e: DxfEntity) => e.layer === "ARRAY" && e.shape.kind === "line");
const xs = (e: DxfEntity): number[] => (e.shape.kind === "line" ? [e.shape.a.x, e.shape.b.x] : []);

check(strip.length === 2, `two copies, one line each (${strip.length} lines)`);
for (let k = 0; k < 2; k++) {
  const lo = 1000 * k;
  const inside = strip.filter((e) => xs(e).every((x) => x >= lo - 1e-6 && x <= lo + 100 + 1e-6));
  check(inside.length >= 1, `copy ${k} keeps a line inside its own square ${lo}..${lo + 100}`);
}
const widest = Math.max(...strip.map((e) => Math.max(...xs(e)) - Math.min(...xs(e))));
check(widest <= 100 + 1e-6, `no copy's line runs out of its square (widest ${widest.toFixed(2)})`);

// nested: a clipped insert (INNER, its boundary the same square) inside an unclipped one (OUTER): INNER's line is cut
// to its square, OUTER's own line is not
const nestedDxf = [
  lines([[0, "SECTION"], [2, "BLOCKS"], [0, "BLOCK"], [2, "INNER"], [70, 0], [10, 0], [20, 0]]),
  lines([[0, "LINE"], [8, "0"], [10, -500], [20, 50], [11, 300], [21, 50]]),
  lines([[0, "ENDBLK"]]),
  lines([[0, "BLOCK"], [2, "OUTER"], [70, 0], [10, 0], [20, 0]]),
  lines([[0, "INSERT"], [5, "B1"], [8, "0"], [2, "INNER"], [10, 0], [20, 0], [102, "{ACAD_XDICTIONARY"], [360, "D1"], [102, "}"]]),
  lines([[0, "LINE"], [8, "0"], [10, -500], [20, 80], [11, 300], [21, 80]]),
  lines([[0, "ENDBLK"]]),
  lines([[0, "ENDSEC"], [0, "SECTION"], [2, "ENTITIES"]]),
  lines([[0, "INSERT"], [5, "A2"], [8, "NEST"], [2, "OUTER"], [10, 0], [20, 0]]),
  lines([[0, "ENDSEC"], [0, "SECTION"], [2, "OBJECTS"]]),
  lines([[0, "DICTIONARY"], [5, "D1"], [100, "AcDbDictionary"], [3, "ACAD_FILTER"], [360, "D2"]]),
  lines([[0, "DICTIONARY"], [5, "D2"], [100, "AcDbDictionary"], [3, "SPATIAL"], [360, "F1"]]),
  filterF1,
  lines([[0, "ENDSEC"], [0, "EOF"]]),
].join("\n");
const nested = parseDxf(nestedDxf).entities.filter((e: DxfEntity) => e.layer === "NEST" && e.shape.kind === "line");
const nestedSpan = (e: DxfEntity): [number, number] => {
  const x = xs(e);
  return [Math.min(...x), Math.max(...x)];
};
check(nested.length === 2, `nested: the inner line and the outer line (${nested.length} lines)`);
check(nested.some((e) => nestedSpan(e)[0] >= -1e-6 && nestedSpan(e)[1] <= 100 + 1e-6), "nested: the inner insert's line is cut to its square 0..100");
check(nested.some((e) => nestedSpan(e)[1] - nestedSpan(e)[0] > 700), "nested: the outer insert's own line is not cut");

// a picture that meets the boundary is cut to the part inside (its clip), one wholly outside is dropped, one inside kept
const picture = (corners: [number, number][]): DxfEntity => ({ layer: "P", shape: { kind: "picture", corners: corners.map(([x, y]) => ({ x, y })), clip: null, file: "p.png", bytes: new Uint8Array(0) } } as unknown as DxfEntity);
const boundary = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
const partial = [picture([[50, 50], [150, 50], [150, 150], [50, 150]])];
clipEntities(partial, 0, boundary);
const cutShape = partial[0]?.shape as { kind: string; clip: { x: number; y: number }[] | null };
check(partial.length === 1 && cutShape.kind === "picture" && cutShape.clip !== null, "picture: one that meets the boundary is kept with a clip");
check(!!cutShape.clip && cutShape.clip.every((p) => p.x >= 50 - 1e-6 && p.x <= 100 + 1e-6 && p.y >= 50 - 1e-6 && p.y <= 100 + 1e-6), "picture: the clip is the part inside, the square 50..100");
const outside = [picture([[200, 200], [300, 200], [300, 300], [200, 300]])];
clipEntities(outside, 0, boundary);
check(outside.length === 0, "picture: one wholly outside the boundary is dropped");
const inside = [picture([[10, 10], [20, 10], [20, 20], [10, 20]])];
clipEntities(inside, 0, boundary);
check(inside.length === 1 && (inside[0]?.shape as { clip: unknown }).clip === null, "picture: one wholly inside is kept whole, no clip");

// the editor reads with the module: the same drawings, to the bit
const typescript = [dxf, nestedDxf].map((t) => parseDxf(t));
await wasm.use(await WebAssembly.compile(readFileSync(new URL("../dxf.wasm", import.meta.url))));
check(wasm.inUse(), "dxf.wasm starts");
[dxf, nestedDxf].forEach((t, i) => check(!differ(parseDxf(t), typescript[i]), `dxf.wasm reads the ${i ? "nested" : "arrayed"} one the same`));

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
