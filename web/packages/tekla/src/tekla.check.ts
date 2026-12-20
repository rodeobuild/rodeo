// Checks the Tekla Structures reader under Node. Run from web/:
//   npx tsx packages/tekla/src/tekla.check.ts </dev/null
// The built-in checks need no files: they test the profile parser, the sweep, and the container walk on a
// synthetic database built here. With TEKLA_SAMPLES set to a folder of .db1 models (any depth; xslib.db1 is the
// catalog and is skipped), each model is also read and printed as a row: its internal format, the members and
// triangles read, the skipped counts, and the bounding box. Each read model is written as an OBJ to TEKLA_OUT
// (default: the folder tekla-out beside the samples' parent).
//   TEKLA_SAMPLES=~/Desktop/openvwx-scratch/version-samples/tekla npx tsx packages/tekla/src/tekla.check.ts </dev/null

import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { readTekla, sweepSection } from "./read.ts";
import { readTeklaContainer } from "./tekla-container.ts";
import { teklaSection, earClip } from "./tekla-profile.ts";
import { facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type Box = { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
function boxOf(faces: number[][]): Box {
  const b: Box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity };
  for (const f of faces) {
    for (let i = 0; i < f.length; i += 3) {
      b.x0 = Math.min(b.x0, f[i]); b.x1 = Math.max(b.x1, f[i]);
      b.y0 = Math.min(b.y0, f[i + 1]); b.y1 = Math.max(b.y1, f[i + 1]);
      b.z0 = Math.min(b.z0, f[i + 2]); b.z1 = Math.max(b.z1, f[i + 2]);
    }
  }
  return b;
}
const near = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol;

// 1. profile parser
const ipe = teklaSection("IPE200");
check(!!ipe && near(ipe.width, 100) && near(ipe.depth, 200) && ipe.source === "table", "IPE200 is 100 across and 200 deep, exact");
check(teklaSection("IPE 200")?.depth === 200, "a space in the profile name is ignored");
check(teklaSection("PL20*300")?.width === 300 && teklaSection("PL20*300")?.depth === 20, "PL20*300 is 300 across, 20 thick");
check(teklaSection("SHS100*100*5")?.inner !== undefined, "SHS100*100*5 is hollow");
check(teklaSection("CHS219.1*6.3")?.width !== undefined && near(teklaSection("CHS219.1*6.3")!.width, 219.1, 0.2), "CHS219.1*6.3 is 219.1 across");
check(teklaSection("D20") !== null && near(teklaSection("D20")!.width, 20, 0.2), "a round bar D20 is 20 across");
check(Math.abs((teklaSection("L102X102X9.5")?.width ?? 0) - 101.6) < 0.5, "an angle L102X102X9.5 is the table angle L4X4X3/8 (101.6 across)");
check(teklaSection("CH20") === null, "a contour plate name (CH20) is not read, so it is counted");
check(near(teklaSection("W250X73")?.depth ?? 0, 254, 0.5) && teklaSection("W250X73")?.source === "table", "W250X73 is the table W10x49 (254 deep), from the table");

// 2. ear clipping: a 12-corner I section gives 10 triangles
const i12 = teklaSection("IPE200")!;
check(earClip(i12.outer).length === 10, "the I outline triangulates into 10 triangles");

// 3. the sweep: an IPE200 from (0,0,0) to (0,0,3000), its length along z (ydir along y)
const vertical = sweepSection([0, 0, 0], [0, 0, 1], [0, 1, 0], 3000, ipe!);
const vb = boxOf(vertical);
check(near(vb.z0, 0) && near(vb.z1, 3000), `IPE200 from z 0 to 3000 spans z 0..3000 (got ${vb.z0}..${vb.z1})`);
check(near(vb.y0, -50) && near(vb.y1, 50), `its web-flange width runs across y -50..50 (got ${vb.y0}..${vb.y1})`);
check(near(vb.x0, -100) && near(vb.x1, 100), `its depth runs across x -100..100 (got ${vb.x0}..${vb.x1})`);
const horizontal = sweepSection([0, 0, 0], [1, 0, 0], [0, 1, 0], 3000, ipe!);
const hb = boxOf(horizontal);
check(near(hb.x0, 0) && near(hb.x1, 3000) && near(hb.z0, -100) && near(hb.z1, 100), "an IPE200 along x is 3000 long and 200 deep in z");
check(horizontal.length > 0, "the sweep returns triangles");

// 4. the container walk on a synthetic database: a header, two tables, and a final table
function u32(n: number): number[] { return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]; }
function table(tuple: number, desc: number[], rows: Array<{ marker: number; body: number[] }>, footer: number[]): number[] {
  const out: number[] = [...u32(tuple), ...u32(desc.length), ...desc.flatMap(u32)];
  for (const r of rows) out.push(r.marker, ...r.body, ...new Array(8).fill(0));
  return out.concat(footer);
}
const END = [0x66, 0xc0, 0xce, 0xdb];
const plain = [0x00, ...END];
const head = [...Array.from("Xsteel").map((c) => c.charCodeAt(0)), 0x85, 0x20, ...Array.from("8.95").map((c) => c.charCodeAt(0)), 0x20, ...Array.from("1d095ff5-e384-4b1b-b63c-92013390e023").map((c) => c.charCodeAt(0)), 1, 0, 0, 0, 0xbc, 0xc0, 0xce, 0xdb];
const body = [
  // the global section the first delimiter closes: the SDK reads tables after it, so the file's own one is skipped here
  ...table(0, [], [], plain),
  ...table(4, [0, 1], [{ marker: 0, body: [1, 0, 0, 0] }, { marker: 0x08, body: [2, 0, 0, 0] }], plain),
  ...table(2, [0], [{ marker: 0, body: [3, 0] }], plain),
  ...table(4, [0], [{ marker: 0, body: [9, 9, 9, 9] }], [0x00, 0x4f, 0x61, 0xbc, 0x00]),
];
const synthetic = new Uint8Array([...head, ...body]);
const c = readTeklaContainer(synthetic);
check(c.product === "Xsteel" && c.format === "8.95" && c.uuid === "1d095ff5-e384-4b1b-b63c-92013390e023", "the synthetic header reads its format and UUID");
check(c.tables.length === 3, `three tables are walked (got ${c.tables.length})`);
check(c.tables[0].rows === 2 && c.tables[0].visible === 1, "an invisible record (marker bit 0x08) is not visible");
check(c.tables[1].tuple === 2 && c.tables[2].tuple === 4, "each table's tuple size is read");

// 5. refusal for another internal format: a 7.82-style header with no UUID
const old = new Uint8Array([...Array.from("Xsteel").map((x) => x.charCodeAt(0)), 0x81, 0x20, ...Array.from("7.82").map((x) => x.charCodeAt(0)), 1, 0, 0, 0, 0xbc, 0xc0, 0xce, 0xdb, ...table(0, [], [], plain), ...table(4, [0], [{ marker: 0, body: [1, 2, 3, 4] }], plain), ...table(4, [0], [{ marker: 0, body: [5, 6, 7, 8] }], [0x00, 0x4f, 0x61, 0xbc, 0x00])]);
const oldC = readTeklaContainer(old);
check(oldC.format === "7.82" && oldC.uuid === "", "a 7.82 header has no UUID and reads its format");
let refused = "";
try { readTekla(old, "old.db1"); } catch (e) { refused = String((e as Error).message); }
check(/internal format 7\.82/.test(refused) && /Export IFC from Tekla Structures/.test(refused), "a 7.82 model is refused with its version and the IFC instruction");

// 6. samples
const samples = process.env.TEKLA_SAMPLES;
if (samples) {
  const outDir = process.env.TEKLA_OUT ?? join(samples, "..", "tekla-out");
  mkdirSync(outDir, { recursive: true });
  const found: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.db1$/i.test(e) && !/^xslib\.db1$/i.test(e)) found.push(p);
    }
  };
  walk(samples);
  console.log(`file | format | members | triangles | bbox (x y z, mm) | skipped`);
  for (const p of found.sort()) {
    const label = p.slice(samples.length + 1);
    try {
      const bytes = new Uint8Array(readFileSync(p));
      const m = readTekla(bytes, basename(p));
      const faces = m.parts.flatMap((x) => facesOf(x));
      const b = boxOf(faces);
      const tris = faces.length;
      const bbox = tris ? `${(b.x1 - b.x0).toFixed(0)} x ${(b.y1 - b.y0).toFixed(0)} x ${(b.z1 - b.z0).toFixed(0)} from ${b.x0.toFixed(0)},${b.y0.toFixed(0)},${b.z0.toFixed(0)}` : "none";
      console.log(`${label} | 8.95 | ${m.parts.length} | ${tris} | ${bbox} | ${JSON.stringify(m.skipped)}`);
      const lines: string[] = [];
      let v = 0;
      for (const part of m.parts) {
        lines.push(`o ${part.name.replace(/\s+/g, "_")}`);
        for (const f of facesOf(part)) {
          const ids: number[] = [];
          for (let i = 0; i < f.length; i += 3) {
            lines.push(`v ${f[i]} ${f[i + 1]} ${f[i + 2]}`);
            ids.push(++v);
          }
          lines.push(`f ${ids.join(" ")}`);
        }
      }
      writeFileSync(join(outDir, basename(p, ".db1") + ".obj"), lines.join("\n") + "\n");
    } catch (e) {
      const msg = String((e as Error).message).replace(/\s+/g, " ");
      const fmt = (() => { try { return readTeklaContainer(new Uint8Array(readFileSync(p))).format; } catch { return "?"; } })();
      console.log(`${label} | ${fmt} | - | - | - | ${msg}`);
    }
  }
}

console.log(failures ? `${failures} FAILED` : "all checks passed");
process.exit(failures ? 1 : 0);
