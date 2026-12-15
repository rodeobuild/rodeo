// Checks the Cinema 4D reader. Run from web/:
//   npx tsx packages/c4d/src/c4d.check.ts                                  (built bytes only)
//   C4D_SAMPLES=<folder> C4D_OUT=<folder> npx tsx packages/c4d/src/c4d.check.ts </dev/null
// With no C4D_SAMPLES it checks, on bytes built here: the header, the refusal, the walk over every array element type
// the walker knows (one array of each, walked to its end), and a scene with a material, a texture tag and a cube (the
// part takes the material's colour; a tag that links to no material leaves the default). With C4D_SAMPLES it walks the
// folder for .c4d files and prints one row per file: release, the walk (reached, or the byte it stopped at and why),
// the polygon objects read, the primitives read, the materials read, and what readC4d does with it. With C4D_OUT set,
// each read file is written as an OBJ there (centimetres, y up, the points as stored).

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { c4dHeader, c4dPolygonObjects, readC4d } from "./read.ts";
import { C4D_ELEMENT_SIZES, C4dWalkError, walkC4d } from "./c4dWalk.ts";
import { c4dMaterials } from "./c4dMaterials.ts";
import { c4dPrimitives, primitiveTris } from "./c4dPrimitives.ts";
import { faceCount, facesOf } from "@rodeo.build/format";

function walk(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.c4d$/i.test(entry)) out.push(path);
  }
  return out;
}

let failures = 0;
const fail = (msg: string) => {
  failures++;
  console.log("FAIL " + msg);
};

// --- bytes built here: a chunk is START (0x01, id u32 BE, level u32 BE), its items, STOP (0x02)
const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const start = (id: number) => [0x01, ...u32(id), ...u32(0)];
const chunk = (id: number, ...parts: number[][]) => [...start(id), ...parts.flat(), 0x02];
const i32 = (v: number) => [0x0f, ...u32(v)];
const vec = (x: number, y: number, z: number) => {
  const dv = new DataView(new ArrayBuffer(25));
  dv.setUint8(0, 0x17);
  dv.setFloat64(1, x, false);
  dv.setFloat64(9, y, false);
  dv.setFloat64(17, z, false);
  return [...new Uint8Array(dv.buffer)];
};
const str = (s: string) => {
  const units = [...s].flatMap((ch) => [ch.charCodeAt(0) >> 8, ch.charCodeAt(0) & 255]);
  return [0x82, ...u32(units.length), ...units];
};
const blob = (bytes: number[]) => [0x80, ...u32(bytes.length), ...bytes];
/** The 13-byte header the walk starts after (the magic, the release R20.059, a zero) */
const header = [...Array.from("QC4DC4D6", (c) => c.charCodeAt(0)), ...u32(20059), 0];
const bytesOf = (parts: number[][]) => new Uint8Array([...header, ...parts.flat()]);
const alias2 = (identity: number[]) => [...Array.from("alias2", (c) => c.charCodeAt(0)), ...identity];
const IDENTITY_RED = [0x40, 0xd5, 0x63, 0x33, 0xa7, 0x02, 0x00, 0x00];
const IDENTITY_BLUE = [0x40, 0xa7, 0x64, 0x33, 0xa7, 0x02, 0x00, 0x00];

// 1. the header, and a refusal
{
  const bytes = new Uint8Array(40);
  "QC4DC4D6".split("").forEach((ch, i) => (bytes[i] = ch.charCodeAt(0)));
  bytes.set([0x00, 0x00, 0x4e, 0x5b], 8); // 20059 = R20.059
  bytes[30] = 0x02;
  const h = c4dHeader(bytes);
  if (!h || h.version !== "R20.059" || h.level !== 2) fail(`header of built bytes ${JSON.stringify(h)}`);
  if (c4dHeader(new Uint8Array(40))) fail("zero bytes read as Cinema 4D");
  try {
    readC4d(bytes, "built.c4d");
    fail("readC4d read a scene with no objects");
  } catch (e) {
    const msg = (e as Error).message;
    if (!msg.includes("R20.059") || !msg.includes("Export FBX from Cinema 4D, then import that.")) fail(`refusal text ${msg}`);
  }
  // a START (id 7, level 0), a 0x0f 5100 and a STOP, then EOF: walks balanced
  const tiny = new Uint8Array([...Array(13).fill(0), 0x01, 0, 0, 0, 7, 0, 0, 0, 0, 0x0f, 0, 0, 0x13, 0xec, 0x02]);
  const w = walkC4d(tiny);
  if (w.end !== tiny.length || w.openAtEnd !== 0) fail(`tiny walk end ${w.end} open ${w.openAtEnd}`);
  // an array type the walker does not know stops the walk, naming the type
  const unknown = bytesOf([chunk(7, i32(1), [0x8c, 0, 0, 0x77, 1, 3], [0, 0, 0, 0])]);
  try {
    walkC4d(unknown);
    fail("walk read an unknown array type");
  } catch (e) {
    if (!(e instanceof C4dWalkError) || !e.message.includes("0x77")) fail(`unknown array message ${(e as Error).message}`);
  }
}

// 2. every array element type the walker knows: one array of three elements, walked to its end and balanced
for (const [typeS, size] of Object.entries(C4D_ELEMENT_SIZES)) {
  const type = Number(typeS);
  const arr = [0x8c, 0, 0, type, 1, 3, ...Array(3 * size).fill(0)];
  const bytes = bytesOf([chunk(9, i32(3), arr), chunk(10, i32(1))]);
  try {
    const w = walkC4d(bytes);
    const found = w.root.children[0].items.find((x) => x.kind === "array");
    if (w.end !== bytes.length || w.openAtEnd !== 0) fail(`array type 0x${type.toString(16)}: walk ends at ${w.end} of ${bytes.length}`);
    if (!found || found.kind !== "array" || found.count !== 3 || found.elementSize !== size) fail(`array type 0x${type.toString(16)} read as ${JSON.stringify(found)}`);
  } catch (e) {
    fail(`array type 0x${type.toString(16)}: ${(e as Error).message}`);
  }
}

// 3. a material and a texture tag on a cube: the cube takes the colour of the material its tag links to
const cubeWrapper = (tagIdentity: number[]) =>
  chunk(
    5154,
    chunk(110064, i32(5159), str("Box")),
    chunk(110052, vec(0, 0, 0), vec(1, 1, 1), vec(0, 0, 0)),
    chunk(132, i32(-1), i32(1100), i32(23), vec(100, 100, 100)),
    chunk(110108, chunk(5616, chunk(110050, chunk(132, i32(-1), i32(1010), i32(133), blob(alias2(tagIdentity)))))),
  );
const material = (name: string, colour: [number, number, number], identity: number[]) =>
  chunk(
    5703,
    chunk(110012, str(name)),
    chunk(110050, chunk(132, i32(-1), i32(2100), i32(23), vec(...colour), blob(identity))),
  );
{
  const tagged = readC4d(bytesOf([cubeWrapper(IDENTITY_RED), material("Red", [1, 0, 0], IDENTITY_RED), material("Blue", [0, 0, 1], IDENTITY_BLUE)]), "tagged.c4d");
  const red = tagged.parts[0]?.color;
  if (tagged.parts.length !== 1 || !red || Math.abs(red.r - 1) > 1e-9 || red.g !== 0 || red.b !== 0) fail(`tagged cube colour ${JSON.stringify(tagged.parts[0]?.color)}`);
  const names = c4dMaterials(walkC4d(bytesOf([cubeWrapper(IDENTITY_RED), material("Red", [1, 0, 0], IDENTITY_RED), material("Blue", [0, 0, 1], IDENTITY_BLUE)])).root).map((m) => m.name);
  if (names.join() !== "Red,Blue") fail(`material names ${names.join()}`);
  const unlinked = readC4d(bytesOf([cubeWrapper([9, 9, 9, 9, 9, 9, 9, 9]), material("Red", [1, 0, 0], IDENTITY_RED)]), "unlinked.c4d");
  if (unlinked.parts[0]?.color) fail("a tag with no matching material coloured the cube");
  const plain = readC4d(bytesOf([chunk(5154, chunk(110064, i32(5159), str("Box")), chunk(110052, vec(0, 0, 0), vec(1, 1, 1), vec(0, 0, 0)), chunk(132, i32(-1), i32(1100), i32(23), vec(100, 100, 100))), material("Red", [1, 0, 0], IDENTITY_RED)]), "plain.c4d");
  if (plain.parts[0]?.color) fail("a cube with no tag took a colour");
}

// --- real files, one row each
const folder = process.env.C4D_SAMPLES;
const outDir = process.env.C4D_OUT;
if (folder) {
  const files = walk(folder, []).sort();
  if (outDir) mkdirSync(outDir, { recursive: true });
  console.log(["file", "release", "level", "bytes", "walk", "objects", "primitives", "materials", "reader"].join("\t"));
  let read = 0;
  let refused = 0;
  for (const file of files) {
    const bytes = new Uint8Array(readFileSync(file));
    const h = c4dHeader(bytes);
    let walkCell = "";
    let objects = "";
    let prims = "";
    let mats = "";
    let root = null as ReturnType<typeof walkC4d>["root"] | null;
    try {
      const w = walkC4d(bytes);
      root = w.root;
      walkCell = w.end === bytes.length && w.openAtEnd === 0 ? "to EOF" : `stop at ${w.end}, open ${w.openAtEnd}`;
    } catch (e) {
      const err = e as C4dWalkError;
      walkCell = `stop at ${err.at ?? "?"}: ${err.message}`;
    }
    if (root) {
      objects = String(c4dPolygonObjects(root, bytes).objects.length);
      const p = c4dPrimitives(root).objects;
      prims = String(p.filter((o) => primitiveTris(o)).length);
      mats = String(c4dMaterials(root).length);
    }
    const label = file.split("/").slice(-2).join("/");
    let reader = "";
    try {
      const m = readC4d(bytes, basename(file));
      read++;
      const tris = m.parts.reduce((n, p) => n + faceCount(p), 0);
      if (basename(file) === "modeling_command_bridge.c4d") {
        // 386 points, 384 quads per object: two triangles each, so 768 per part; part A sits at +-100, B at x 200.9..400.9
        if (m.parts.length !== 2) fail(`bridge: ${m.parts.length} parts, want 2`);
        for (const p of m.parts) if (faceCount(p) !== 768) fail(`bridge part ${p.name}: ${faceCount(p)} triangles, want 768`);
        if (m.parts.length === 2) {
          const xs = facesOf(m.parts[1]).flatMap((f) => [f[0], f[3], f[6]]);
          const bmin = Math.min(...xs);
          const bmax = Math.max(...xs);
          if (Math.abs(bmin - 200.92) > 0.05 || Math.abs(bmax - 400.92) > 0.05) fail(`bridge B x ${bmin}..${bmax}`);
        }
      }
      const pts = new Set<string>();
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (const p of m.parts)
        for (const f of facesOf(p))
          for (let k = 0; k < f.length; k += 3) {
            pts.add(`${f[k]},${f[k + 1]},${f[k + 2]}`);
            for (let c = 0; c < 3; c++) {
              min[c] = Math.min(min[c], f[k + c]);
              max[c] = Math.max(max[c], f[k + c]);
            }
          }
      // primitives: the shape's exact triangle count and bounds, placed by the object's position (see c4dPrimitives.ts).
      // z is negated (Cinema 4D is left-handed), so the bounds of a shape at z 37.7..437.7 read -437.7..-37.7
      const expect: Record<string, { tris: number; x: [number, number]; y: [number, number]; z: [number, number] }> = {
        "py_tag_cube_sin.c4d": { tris: 12, x: [-100, 100], y: [204.3, 404.3], z: [-100, 100] },
        "py_tag_light_intensity.c4d": { tris: 800, x: [-200, 200], y: [0, 0], z: [-437.7, -37.7] },
        "2_fields_3_checkerbox_field.c4d": { tris: 400, x: [-30, 30], y: [128.9, 188.9], z: [-30, 30] },
      };
      const want = expect[basename(file)];
      if (want) {
        if (tris !== want.tris) fail(`${basename(file)}: ${tris} triangles, want ${want.tris}`);
        const close = (a: number, b: number) => Math.abs(a - b) < 0.1;
        if (!close(min[0], want.x[0]) || !close(max[0], want.x[1]) || !close(min[1], want.y[0]) || !close(max[1], want.y[1]) || !close(min[2], want.z[0]) || !close(max[2], want.z[1]))
          fail(`${basename(file)}: bounds ${min.map((v) => v.toFixed(1))} ${max.map((v) => v.toFixed(1))}`);
      }
      const coloured = m.parts.filter((p) => p.color).length;
      reader = `read ${m.parts.length} part(s), ${tris} triangles, ${coloured} coloured, bounds x ${min[0].toFixed(1)}..${max[0].toFixed(1)} y ${min[1].toFixed(1)}..${max[1].toFixed(1)} z ${min[2].toFixed(1)}..${max[2].toFixed(1)}, skipped ${JSON.stringify(m.skipped)}`;
      if (outDir) {
        const lines: string[] = [`# ${basename(file)} as stored, cm, y up`];
        let base = 0;
        for (const p of m.parts) {
          lines.push(`o ${p.name.replace(/\s+/g, "_") || "part"}`);
          for (const f of facesOf(p)) {
            for (let k = 0; k < 3; k++) lines.push(`v ${f[k * 3]} ${f[k * 3 + 1]} ${f[k * 3 + 2]}`);
          }
          for (let t = 0; t < faceCount(p); t++) lines.push(`f ${base + 3 * t + 1} ${base + 3 * t + 2} ${base + 3 * t + 3}`);
          base += 3 * faceCount(p);
        }
        writeFileSync(join(outDir, basename(file).replace(/\.c4d$/i, "") + ".obj"), lines.join("\n") + "\n");
      }
    } catch (e) {
      refused++;
      const msg = (e as Error).message;
      reader = `refused (${h?.version ?? "not c4d"}): ${msg.slice(0, 110)}`;
      if (!h && !msg.includes("not a Cinema 4D file")) fail(`non-c4d refusal ${label}`);
      if (h && !msg.includes(h.version)) fail(`refusal of ${label} does not name ${h.version}`);
    }
    console.log([label, h?.version ?? "not c4d", h?.level ?? "", bytes.length, walkCell, objects, prims, mats, reader].join("\t"));
  }
  console.log(`${files.length} file(s): ${read} read, ${refused} refused cleanly`);
}

console.log(failures === 0 ? "c4d checks passed" : `${failures} c4d check(s) failed`);
if (failures) process.exitCode = 1;
