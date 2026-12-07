// Checks the Cinema 4D reader on real files. Run from web/:
//   C4D_SAMPLES=<folder> C4D_OUT=<folder> npx tsx src/import/c4d.check.ts </dev/null
// It walks the folder for .c4d files and prints one row per file: release, level byte, size, whether the walk
// reaches the end of the file with the START/STOP balance at zero, the polygon objects read (parts, triangles,
// bounds), and what readC4d does with it (read, or refused with the release named). With C4D_OUT set, each
// read file is written as an OBJ there (centimetres, y up, the points as stored).
// With no C4D_SAMPLES it checks the header and walk rules on bytes built here.

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { c4dHeader, readC4d } from "./c4d.ts";
import { walkC4d } from "./c4dWalk.ts";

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

// Self checks on bytes built here: the magic, the release field, the refusal, and a walk over a tiny scene.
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
  const tiny = new Uint8Array([
    ...Array(13).fill(0), 0x01, 0, 0, 0, 7, 0, 0, 0, 0, 0x0f, 0, 0, 0x13, 0xec, 0x02,
  ]);
  const w = walkC4d(tiny);
  if (w.end !== tiny.length || w.openAtEnd !== 0) fail(`tiny walk end ${w.end} open ${w.openAtEnd}`);
}

const folder = process.env.C4D_SAMPLES;
const outDir = process.env.C4D_OUT;
if (folder) {
  const files = walk(folder, []).sort();
  if (outDir) mkdirSync(outDir, { recursive: true });
  console.log(["file", "release", "level", "bytes", "walk", "reader"].join("\t"));
  let read = 0;
  let refused = 0;
  for (const file of files) {
    const bytes = new Uint8Array(readFileSync(file));
    const h = c4dHeader(bytes);
    let walkCell = "";
    try {
      const w = walkC4d(bytes);
      walkCell = w.end === bytes.length && w.openAtEnd === 0 ? "to EOF, depth 0" : `stop ${w.end}, open ${w.openAtEnd}`;
    } catch (e) {
      walkCell = `stop: ${(e as Error).message}`;
    }
    const label = file.split("/").slice(-2).join("/");
    let reader = "";
    try {
      const m = readC4d(bytes, basename(file));
      read++;
      const tris = m.parts.reduce((n, p) => n + p.faces.length, 0);
      if (basename(file) === "modeling_command_bridge.c4d") {
        // 386 points, 384 quads per object: two triangles each, so 768 per part; part A sits at +-100, B at x 200.9..400.9
        if (m.parts.length !== 2) fail(`bridge: ${m.parts.length} parts, want 2`);
        for (const p of m.parts) if (p.faces.length !== 768) fail(`bridge part ${p.name}: ${p.faces.length} triangles, want 768`);
        if (m.parts.length === 2) {
          const xs = m.parts[1].faces.flatMap((f) => [f[0], f[3], f[6]]);
          const bmin = Math.min(...xs);
          const bmax = Math.max(...xs);
          if (Math.abs(bmin - 200.92) > 0.05 || Math.abs(bmax - 400.92) > 0.05) fail(`bridge B x ${bmin}..${bmax}`);
        }
      }
      const pts = new Set<string>();
      let min = [Infinity, Infinity, Infinity];
      let max = [-Infinity, -Infinity, -Infinity];
      for (const p of m.parts)
        for (const f of p.faces)
          for (let k = 0; k < f.length; k += 3) {
            pts.add(`${f[k]},${f[k + 1]},${f[k + 2]}`);
            for (let c = 0; c < 3; c++) {
              min[c] = Math.min(min[c], f[k + c]);
              max[c] = Math.max(max[c], f[k + c]);
            }
          }
      // primitives: the shape's exact triangle count and bounds, placed by the object's position (see c4dPrimitives.ts)
      const expect: Record<string, { tris: number; x: [number, number]; y: [number, number]; z: [number, number] }> = {
        "py_tag_cube_sin.c4d": { tris: 12, x: [-100, 100], y: [204.3, 404.3], z: [-100, 100] },
        "py_tag_light_intensity.c4d": { tris: 800, x: [-200, 200], y: [0, 0], z: [37.7, 437.7] },
        "2_fields_3_checkerbox_field.c4d": { tris: 400, x: [-30, 30], y: [128.9, 188.9], z: [-30, 30] },
      };
      const want = expect[basename(file)];
      if (want) {
        if (tris !== want.tris) fail(`${basename(file)}: ${tris} triangles, want ${want.tris}`);
        const close = (a: number, b: number) => Math.abs(a - b) < 0.1;
        if (!close(min[0], want.x[0]) || !close(max[0], want.x[1]) || !close(min[1], want.y[0]) || !close(max[1], want.y[1]) || !close(min[2], want.z[0]) || !close(max[2], want.z[1]))
          fail(`${basename(file)}: bounds ${min.map((v) => v.toFixed(1))} ${max.map((v) => v.toFixed(1))}`);
      }
      reader = `read ${m.parts.length} part(s), ${tris} triangles, bounds x ${min[0].toFixed(1)}..${max[0].toFixed(1)} y ${min[1].toFixed(1)}..${max[1].toFixed(1)} z ${min[2].toFixed(1)}..${max[2].toFixed(1)}, skipped ${JSON.stringify(m.skipped)}`;
      if (outDir) {
        const lines: string[] = [`# ${basename(file)} as stored, cm, y up`];
        let base = 0;
        for (const p of m.parts) {
          lines.push(`o ${p.name.replace(/\s+/g, "_") || "part"}`);
          for (const f of p.faces) {
            for (let k = 0; k < 3; k++) lines.push(`v ${f[k * 3]} ${f[k * 3 + 1]} ${f[k * 3 + 2]}`);
          }
          for (let t = 0; t < p.faces.length; t++) lines.push(`f ${base + 3 * t + 1} ${base + 3 * t + 2} ${base + 3 * t + 3}`);
          base += 3 * p.faces.length;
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
    console.log([label, h?.version ?? "not c4d", h?.level ?? "", bytes.length, walkCell, reader].join("\t"));
  }
  console.log(`${files.length} file(s): ${read} read, ${refused} refused cleanly`);
}

console.log(failures === 0 ? "c4d checks passed" : `${failures} c4d check(s) failed`);
if (failures) process.exitCode = 1;
