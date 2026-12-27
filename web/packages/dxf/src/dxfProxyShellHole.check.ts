// Checks that a proxy shell's hole is cut out of its face: a face whose vertex count is negative marks a hole in the face
// before it (dwgProxy.ts shellFaces, rust/src/proxy.rs shell_faces). The hole must not be filled with triangles. Run from web/:
//   npx tsx packages/dxf/src/dxfProxyShellHole.check.ts </dev/null
// A made-up shell: a 10 by 10 square with a 4 by 4 hole in it (the hole's count is -4), a separate triangle, and a hole with
// no face before it (left out). The triangles must cover 84 square units (100 less the hole's 16), with no triangle inside
// the hole, the triangle kept as it is, and dxf.wasm must give the same graphic to the bit. A trap or any difference fails.

import { readFileSync } from "node:fs";
import { proxyGraphic } from "./dwgProxy.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V = [number, number, number];
/** A proxy graphic holding one SHELL (command 9): its vertices, then the faces as signed counts and indices. */
function shellGraphic(verts: V[], faces: { hole?: boolean; idx: number[] }[]): Uint8Array {
  const entries = faces.reduce((n, f) => n + 1 + f.idx.length, 0);
  const body = 4 + verts.length * 24 + 4 + entries * 4;
  const out = new Uint8Array(8 + 8 + body);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, out.length, true);
  dv.setUint32(4, 1, true);
  let at = 8;
  dv.setUint32(at, 8 + body, true);
  dv.setUint32(at + 4, 9, true);
  at += 8;
  dv.setUint32(at, verts.length, true);
  at += 4;
  for (const v of verts) {
    for (const c of v) {
      dv.setFloat64(at, c, true);
      at += 8;
    }
  }
  dv.setUint32(at, entries, true);
  at += 4;
  for (const f of faces) {
    // a hole's count is negative: it marks a hole in the face before it
    dv.setInt32(at, f.hole ? -f.idx.length : f.idx.length, true);
    at += 4;
    for (const i of f.idx) {
      dv.setUint32(at, i, true);
      at += 4;
    }
  }
  return out;
}

// the square 0 to 10 with the hole 3 to 7 (its corners 4 to 7, listed the other way round, as a hole is), and a triangle
const verts: V[] = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [3, 3, 0], [7, 3, 0], [7, 7, 0], [3, 7, 0], [20, 0, 0], [22, 0, 0], [20, 2, 0]];
const shell = shellGraphic(verts, [{ idx: [0, 1, 2, 3] }, { hole: true, idx: [4, 7, 6, 5] }, { idx: [8, 9, 10] }]);
// a hole with no face before it is left out
const orphan = shellGraphic(verts, [{ hole: true, idx: [4, 7, 6, 5] }, { idx: [8, 9, 10] }]);

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));

/** Each 3DFACE's three corners (the fourth repeats the third or is the first again for a quad). */
function faces(g: ReturnType<typeof proxyGraphic>): [V, V, V][] {
  return g.shapes
    .filter((s) => s.type === "3DFACE")
    .map((s) => {
      const get = (c: number): V => [
        Number(s.pairs.find((p) => p.code === c)!.value),
        Number(s.pairs.find((p) => p.code === c + 10)!.value),
        Number(s.pairs.find((p) => p.code === c + 20)!.value),
      ];
      return [get(10), get(11), get(12)];
    });
}
const area = (t: [V, V, V]): number => Math.abs(((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1])) / 2);
const centroid = (t: [V, V, V]): [number, number] => [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3];

const g = proxyGraphic(shell);
const tris = faces(g);
const square = tris.filter((t) => t.every((p) => p[0] <= 10 && p[1] <= 10));
const total = square.reduce((s, t) => s + area(t), 0);
check(Math.abs(total - 84) < 1e-9, `the square's faces cover 84 square units, the hole cut out (${total})`);
check(!square.some((t) => {
  const [cx, cy] = centroid(t);
  return cx > 3 && cx < 7 && cy > 3 && cy < 7;
}), "no triangle lies inside the hole");
const tri = tris.filter((t) => t.some((p) => p[0] >= 20));
check(tri.length === 1 && Math.abs(area(tri[0]) - 2) < 1e-9, `the separate triangle is kept as it is (${tri.length} face, area ${tri[0] ? area(tri[0]) : "none"})`);

const og = proxyGraphic(orphan);
check(faces(og).length === 1 && faces(og)[0].every((p) => p[0] >= 20), "a hole with no face before it draws nothing");

// dxf.wasm: the same graphic to the bit
for (const b of [shell, orphan]) {
  const ts = JSON.stringify(proxyGraphic(b));
  const rust = JSON.stringify(wasm.strict(10, [b]));
  check(ts === rust, "dxf.wasm gives the same proxy graphic as the TypeScript");
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
