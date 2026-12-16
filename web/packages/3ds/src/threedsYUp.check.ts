// Checks parse3dsYUp (3ds.wasm's operation 3, yUpModel's turn made in the module) against the same model turned in
// JavaScript: operation 0's flat model, its every part's corners turned (x, y, z) to (x, z, -y) face by face, its frame
// { mm: 1, yUp: true }. Bit for bit. Run from web/: npx tsx packages/3ds/src/threedsYUp.check.ts </dev/null
// On the public 3DS samples (~/Desktop/openvwx-scratch/version-samples/3ds) and a made-up file of 60,000 triangles in
// several meshes. Also checks the TypeScript fallback (no module): frame { mm: 1, yUp: false } and the model unturned.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { parse3ds, parse3dsYUp } from "./index.ts";
import { parse3ds as parse3dsTs } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../3ds.wasm", import.meta.url)));
check(wasm.inUse(), "3ds.wasm starts");

/** operation 0's flat model with yUp applied in JavaScript: the reference for operation 3 */
function turnedInJs(file: any): any {
  const parts = file.parts.map((p: any) => {
    const xyz = Float64Array.from(p.xyz);
    const s = p.starts as Uint32Array;
    for (let f = 0; f + 1 < s.length; f++) {
      const a = s[f]!;
      const b = s[f + 1]!;
      let i = a;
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
  const { frame: _f, ...rest } = file;
  return { ...rest, parts, frame: { mm: 1, yUp: true } };
}

function compare(label: string, bytes: Uint8Array): void {
  const flat = parse3ds(bytes);
  if ((flat as unknown) === NO_WASM) return check(false, `${label}: operation 0 is not in use`);
  const want = turnedInJs(flat);
  const got = parse3dsYUp(bytes);
  const d = differ(got, want);
  check(d === "", `${label}: operation 3 is operation 0 turned in JavaScript${d ? " (" + d.slice(0, 160) + ")" : ""}`);
}

const dir = join(process.env.HOME ?? "", "Desktop/openvwx-scratch/version-samples/3ds");
let n = 0;
if (existsSync(dir)) {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.3ds$/i.test(e.name) ? [join(d, e.name)] : []));
  for (const p of walk(dir)) {
    compare(p.slice(dir.length + 1), readFileSync(p));
    n++;
  }
}
check(n > 0, `public 3DS samples read (${n})`);

// a made-up file: objects of 20,000 triangles each, three of them
function make3ds(objects: number, tris: number): Uint8Array {
  const chunk = (id: number, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(6 + body.length);
    const dv = new DataView(out.buffer);
    dv.setUint16(0, id, true);
    dv.setUint32(2, out.length, true);
    out.set(body, 6);
    return out;
  };
  const cat = (parts: Uint8Array[]): Uint8Array => {
    const total = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  };
  const objs: Uint8Array[] = [];
  for (let o = 0; o < objects; o++) {
    const verts = new Uint8Array(2 + tris * 3 * 12);
    const vdv = new DataView(verts.buffer);
    vdv.setUint16(0, tris * 3, true);
    for (let i = 0; i < tris * 3 * 3; i++) vdv.setFloat32(2 + i * 4, Math.sin(i * 0.37 + o) * 1000, true);
    const faces = new Uint8Array(2 + tris * 8);
    const fdv = new DataView(faces.buffer);
    fdv.setUint16(0, tris, true);
    for (let t = 0; t < tris; t++) {
      fdv.setUint16(2 + t * 8, t * 3, true);
      fdv.setUint16(2 + t * 8 + 2, t * 3 + 1, true);
      fdv.setUint16(2 + t * 8 + 4, t * 3 + 2, true);
    }
    const name = new Uint8Array([0x6f, 0x62, 0x6a, 0x30 + o, 0]);
    objs.push(chunk(0x4000, cat([name, chunk(0x4100, cat([chunk(0x4110, verts), chunk(0x4120, faces)]))])));
  }
  const edit = chunk(0x3d3d, cat(objs));
  const version = chunk(0x0002, new Uint8Array([3, 0, 0, 0]));
  return chunk(0x4d4d, cat([version, edit]));
}
const big = make3ds(3, 20000);
compare("made-up 60,000 triangles", big);

// no module: the TypeScript model, frame z up (yUpModel turns it in TypeScript)
await wasm.use(null);
const fallback = parse3dsYUp(big) as any;
check(fallback.frame?.yUp === false && fallback.frame?.mm === 1, "no module: the TypeScript model with frame { mm: 1, yUp: false }");
check(differ(fallback, { ...parse3dsTs(big), frame: { mm: 1, yUp: false } }) === "", "no module: the model is read.ts's, unturned");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
