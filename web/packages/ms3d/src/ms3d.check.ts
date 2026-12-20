// Checks the MilkShape 3D reader under Node. Run from web/:
//   npx tsx packages/ms3d/src/ms3d.check.ts </dev/null
// Builds a version 4 file in code (3 vertices, 1 triangle, 1 group, 1 material with a diffuse colour, transparency and a
// texture path) and checks counts, bounds, colour, opacity, texture and the errors. A version 3 file reads the same way.
// With MS3D_SAMPLES set (default: ~/Desktop/openvwx-scratch/version-samples/ms3d), every .ms3d in it is read and
// a row printed: parts, triangles, bounds, skipped.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readMs3d } from "./read.ts";
import type { MeshModel } from "@rodeo.build/format";
import { faceCount, facesOf, uvsOfPart } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-5) => Math.abs(a - b) <= tol;
const triCount = (r: MeshModel) => r.parts.reduce((a, p) => a + faceCount(p), 0);
function bounds(r: MeshModel): [number, number][] {
  return [0, 1, 2].map((ax) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of r.parts) for (const f of facesOf(p)) for (let i = ax; i < f.length; i += 3) {
      lo = Math.min(lo, f[i]!);
      hi = Math.max(hi, f[i]!);
    }
    return [lo, hi];
  });
}

class W {
  bytes: number[] = [];
  u8(v: number) { this.bytes.push(v & 255); }
  u16(v: number) { this.bytes.push(v & 255, (v >> 8) & 255); }
  i8(v: number) { this.bytes.push(v & 255); }
  i32(v: number) { this.bytes.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255); }
  f32(v: number) { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, v, true); this.bytes.push(...new Uint8Array(d.buffer)); }
  str(s: string, len: number) { const b = [...new TextEncoder().encode(s)].slice(0, len); while (b.length < len) b.push(0); this.bytes.push(...b); }
  out() { return new Uint8Array(this.bytes); }
}

function file(version: number, opts: { transparency: number; texture: string }): Uint8Array {
  const w = new W();
  w.str("MS3D000000", 10);
  w.i32(version);
  // vertices: (0,0,0), (1,0,0), (0,2,0)
  w.u16(3);
  for (const v of [[0, 0, 0], [1, 0, 0], [0, 2, 0]]) { w.u8(0); v.forEach((x) => w.f32(x)); w.i8(-1); w.u8(0); }
  // one triangle on those vertices, with uvs
  w.u16(1);
  w.u16(0); w.u16(0); w.u16(1); w.u16(2);
  for (let i = 0; i < 9; i++) w.f32(0);
  for (const s of [0, 1, 0]) w.f32(s);
  for (const t of [0, 0, 1]) w.f32(t);
  w.u8(1); w.u8(0);
  // one group: its triangle index 0, material 0
  w.u16(1);
  w.u8(0); w.str("body", 32); w.u16(1); w.u16(0); w.i8(0);
  // one material: red diffuse, transparency, texture
  w.u16(1);
  w.str("paint", 32);
  for (const c of [0.2, 0.2, 0.2, 1]) w.f32(c);
  for (const c of [1, 0, 0, 1]) w.f32(c);
  for (const c of [0, 0, 0, 1]) w.f32(c);
  for (const c of [0, 0, 0, 1]) w.f32(c);
  w.f32(20); w.f32(opts.transparency); w.u8(0);
  w.str(opts.texture, 128); w.str("", 128);
  // animation header and no joints
  w.f32(24); w.f32(0); w.i32(0); w.u16(0);
  return w.out();
}

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

// 1. version 4: one part named for its group, 1 triangle, bounds of the triangle, red, 0.75 opaque, textured
const v4 = readMs3d(file(4, { transparency: 0.25, texture: "textures\\paint.png" }), "t", new Map([["paint.png", png]]));
check(v4.parts.length === 1 && triCount(v4) === 1, `version 4: 1 part, 1 triangle (got ${v4.parts.length}, ${triCount(v4)})`);
check(v4.parts[0]!.name === "body", "version 4: part named by its group");
check(bounds(v4).every(([lo, hi], i) => near(lo, 0) && near(hi, [1, 2, 0][i]!)), "version 4: bounds 0..1, 0..2, 0");
check(v4.parts[0]!.color?.r === 1 && v4.parts[0]!.color?.g === 0, "version 4: diffuse red");
check(near(v4.parts[0]!.opacity ?? -1, 0.25), `version 4: opacity is the material's transparency field, 0.25 (got ${v4.parts[0]!.opacity})`);
check(v4.parts[0]!.texture === 0 && uvsOfPart(v4.parts[0]!)?.[0]?.[2] === 1 && uvsOfPart(v4.parts[0]!)?.[0]?.[5] === 1, "version 4: texture found, corner uvs read from s and t");
check(v4.textures?.length === 1 && v4.textures[0]!.name === "paint", "version 4: texture named by its base name");
check(v4.frame === undefined, "version 4: frame unset (no units in the file)");

// 2. version 3 reads the same way
const v3 = readMs3d(file(3, { transparency: 0, texture: "" }), "t");
check(v3.parts.length === 1 && v3.parts[0]!.opacity === undefined && v3.parts[0]!.texture === undefined, "version 3: read, no transparency, no texture");

// 3. errors: another version, a bad magic, a cut-off file
const bad = (b: Uint8Array) => { try { readMs3d(b, "bad"); return "no error"; } catch (e) { return (e as Error).message; } };
check(/version 5/.test(bad(file(5, { transparency: 0, texture: "" }))), "version 5: refused");
check(/not a MilkShape/.test(bad(new Uint8Array([...new TextEncoder().encode("MS3D999999"), 4, 0, 0, 0]))), "bad magic: refused");
check(/cut short/.test(bad(file(4, { transparency: 0, texture: "" }).slice(0, 60))), "cut-off file: refused");

// 4. samples
const folder = process.env.MS3D_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/ms3d`;
if (existsSync(folder)) {
  const tex = new Map<string, Uint8Array>();
  for (const f of readdirSync(folder)) if (/\.(png|jpe?g)$/i.test(f)) tex.set(f, readFileSync(join(folder, f)));
  for (const f of readdirSync(folder).filter((n) => n.endsWith(".ms3d")).sort()) {
    try {
      const r = readMs3d(readFileSync(join(folder, f)), f, tex);
      const b = bounds(r).map(([lo, hi]) => `${lo.toFixed(2)}..${hi.toFixed(2)}`).join(" ");
      console.log(`sample ${f}: parts ${r.parts.length}, triangles ${triCount(r)}, bounds ${b}, skipped ${JSON.stringify(r.skipped)}${r.warnings ? ` [${r.warnings.join("; ")}]` : ""}`);
    } catch (e) {
      console.log(`sample ${f}: refused: ${(e as Error).message}`);
    }
  }
} else console.log("no MS3D sample folder; samples not run");

console.log(failures ? `${failures} failed` : "all MS3D checks pass");
process.exitCode = failures ? 1 : 0;
