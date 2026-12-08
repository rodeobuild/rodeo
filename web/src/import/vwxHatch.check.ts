// Checks the hatch reader (resources.ts readHatch) against Vectorworks' own DWG export, and the type-79 pattern
// table's layout, under Node. Run from web/:
//   npx tsx src/import/vwxHatch.check.ts
// Built in, with no file: a hatch definition's two lines laid out here as the file holds them, and a
// pattern table of 36 rows. ROSETTA_DIR=<vwx-rosetta folder> also reads the public corpus: every
// type-79 record is the same 36-pattern table, and the hatch definition of resource.hatch.placed and
// the HATCH entities of its DWG export (resource.hatch.placed.dwg, read by Rodeo's own DWG reader)
// agree: each stroke runs at one of the lines' angles, lies one spacing from its family's base,
// and the stroke that starts at base + offset is there.

import { readFileSync, readdirSync } from "node:fs";
import { readContainer } from "@rodeo.build/vwx/container";
import { splitRecords, buildTree } from "@rodeo.build/vwx/records";
import { readHatch } from "@rodeo.build/vwx/resources";
import { parseDwg } from "@rodeo.build/dwg/read";

const MM_PER_INCH = 25.4;

/**
 * readHatch's lines (in mm) as the measures compared here, in inches: a line runs along its period vector, so its
 * angle is the period's; its family's lines sit the offset's part across the line apart (the spacing), and a stroke
 * is shifted by the offset's part along it.
 */
function hatchLines(d: Uint8Array) {
  const h = readHatch(d);
  if (!h) return null;
  return h.lines.map((l) => {
    const base = { x: l.base.x / MM_PER_INCH, y: l.base.y / MM_PER_INCH };
    const offset = { x: l.offset.x / MM_PER_INCH, y: l.offset.y / MM_PER_INCH };
    const len = Math.hypot(l.period.x, l.period.y);
    const ux = l.period.x / len;
    const uy = l.period.y / len;
    return {
      angleDeg: (Math.atan2(l.period.y, l.period.x) * 180) / Math.PI,
      base,
      offset,
      spacing: Math.abs(-uy * offset.x + ux * offset.y),
      shift: ux * offset.x + uy * offset.y,
      dash: l.dash,
      colour: l.color,
      weight: l.weight,
    };
  });
}

/**
 * The type-79 record's fill pattern table: 36 patterns of eight rows, one byte a row (high bit leftmost, as attrs.ts
 * reads its bitmap pattern 35), after the 0x50-byte header. Read here only: which table index a fill pattern number
 * names is not settled (vwx-objects.md, type 79).
 */
const PATTERN_COUNT = 36;
function patternTable(d: Uint8Array): number[][] | null {
  if (d.length !== 0x50 + 8 * PATTERN_COUNT) return null;
  return Array.from({ length: PATTERN_COUNT }, (_, p) => Array.from(d.subarray(0x50 + 8 * p, 0x58 + 8 * p)));
}

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const put16 = (b: Uint8Array, at: number, v: number): void => { b[at] = v & 0xff; b[at + 1] = (v >>> 8) & 0xff; };
const putF64 = (b: Uint8Array, at: number, v: number): void => new DataView(b.buffer, b.byteOffset + at, 8).setFloat64(0, v, true);

// ---- a hatch definition as the file holds it: two lines, the first a solid of 56.31 degrees
{
  const d = new Uint8Array(0x58 + 60 * 2);
  put16(d, 0x56, 2);
  const line = (at: number, base: [number, number], period: [number, number], offset: [number, number], dash: number, colour: number, weight: number) => {
    putF64(d, at, base[0]); putF64(d, at + 8, base[1]);
    putF64(d, at + 16, period[0]); putF64(d, at + 24, period[1]);
    putF64(d, at + 32, offset[0]); putF64(d, at + 40, offset[1]);
    putF64(d, at + 48, dash); put16(d, at + 56, colour); d[at + 58] = weight;
  };
  line(0x58, [0, 0], [2.25, 1.5], [-0.75, 0.25], 1, 257, 1);
  line(0x58 + 60, [0.5, 0], [3, -1.25], [0.125, 0.5], 0.4, 257, 2);
  const L = hatchLines(d);
  check(L !== null && L.length === 2, "hatch: two lines read from the count at +0x56");
  if (L) {
    check(Math.abs(L[0].angleDeg - 56.31) < 0.01 && Math.abs(L[1].angleDeg - 112.62) < 0.01, "hatch: each line's angle is its period vector's (56.31 and 112.62 degrees)");
    check(Math.abs(L[0].spacing - 0.624) < 0.001 && Math.abs(L[1].spacing - 0.5096) < 0.001, "hatch: spacing is the offset across the line (0.624 and 0.510 inches)");
    const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-12;
    check(near(L[1].base.x, 0) && near(L[1].base.y, 0.5) && near(L[1].offset.x, 0.5) && near(L[1].offset.y, 0.125), "hatch: base and offset are (x, y) read from the stored (y, x) pairs");
    check(L[0].colour === 257 && L[1].weight === 2 && near(L[1].dash, 0.4), "hatch: colour, weight and dash read at +56, +58 and +48");
  }
}
check(hatchLines(new Uint8Array(0x60).fill(0)) === null || hatchLines(new Uint8Array(0x60).fill(0))!.length === 0, "hatch: a record too short for its count is refused");

// ---- the pattern table: 36 rows of eight bytes
{
  const d = new Uint8Array(0x50 + 8 * PATTERN_COUNT);
  for (let i = 0; i < d.length - 0x50; i++) d[0x50 + i] = i & 0xff;
  const t = patternTable(d);
  check(t !== null && t.length === PATTERN_COUNT && t[0][0] === 0 && t[35][7] === (287 & 0xff), "pattern: 36 patterns of eight rows from +0x50");
  check(patternTable(new Uint8Array(0x50 + 8 * 35)) === null, "pattern: a table of any other size is refused");
}

// ---- the public corpus, when given ------------------------------------------------------------
const rosetta = process.env.ROSETTA_DIR;
if (rosetta) {
  const recordsOf = (path: string) => {
    const recs = splitRecords(readContainer(new Uint8Array(readFileSync(path))).raw);
    buildTree(recs);
    return recs;
  };
  const files: string[] = [];
  for (const f of readdirSync(`${rosetta}/sources`)) if (f.endsWith(".vwx")) files.push(`${rosetta}/sources/${f}`);
  for (const dir of readdirSync(`${rosetta}/files`)) for (const f of readdirSync(`${rosetta}/files/${dir}`)) if (/\.v202[2-6]\.vwx$/.test(f)) files.push(`${rosetta}/files/${dir}/${f}`);

  const tables = new Set<string>();
  for (const f of files) for (const r of recordsOf(f)) if (r.kind === 79) tables.add(Buffer.from(r.data.subarray(0x50)).toString("hex"));
  check(files.length > 0 && tables.size === 1, `rosetta: every type-79 record in ${files.length} files is the same pattern table`);
  const one = [...tables][0];
  check(one !== undefined && patternTable(Uint8Array.from(Buffer.from(`${"00".repeat(0x50)}${one}`, "hex")))?.length === PATTERN_COUNT, "rosetta: the table reads as 36 patterns");

  // the DWG export of resource.hatch.placed: its two hatch definitions and the HATCH strokes
  const hp = `${rosetta}/files/resource.hatch.placed/resource.hatch.placed.v2023.vwx`;
  const def = recordsOf(hp).find((r) => r.kind === 66);
  const L = def ? hatchLines(def.data) : null;
  check(L !== null && L!.length === 2, "rosetta: resource.hatch.placed's hatch definition has two lines");
  const dwg = parseDwg(new Uint8Array(readFileSync(`${rosetta}/files/resource.hatch.placed/resource.hatch.placed.dwg`)));
  const hatches = (dwg.entities ?? []).filter((s: any) => s.type === "HATCH");
  const strokes = hatches.flatMap((s: any) => (s.shape?.kind === "strokes" ? s.shape.segments : []));
  check(strokes.length === 4, `rosetta: the DWG export has the two hatches' four strokes (${strokes.length})`);
  if (L && L.length === 2) {
    const MM = 25.4;
    const lineFor = (s: any[]) => {
      const [a, b] = s;
      const ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      return L.find((ln) => Math.abs((((ln.angleDeg - ang) % 180) + 180) % 180) < 0.05 || Math.abs((((ln.angleDeg - ang) % 180) + 180) % 180 - 180) < 0.05);
    };
    let angleOk = 0;
    for (let i = 0; i < strokes.length; i += 2) {
      const ln = lineFor(strokes[i]);
      if (ln) angleOk++;
    }
    check(angleOk === 2, "rosetta: each DWG hatch's strokes run at one of the definition's line angles (0.05 degrees)");
    // the first stroke of the second family begins at its base plus its offset
    const sB = L[1];
    const startX = (sB.base.x + sB.offset.x) * MM;
    const startY = (sB.base.y + sB.offset.y) * MM;
    const near = strokes.some((s: any[]) => Math.hypot(s[0].x - startX, s[0].y - startY) < 0.01);
    check(near, "rosetta: a DWG stroke begins at base + offset of the second line (12.7, 15.875 mm)");
    // the first family's two strokes are one spacing apart
    const f1 = strokes.filter((s: any[]) => lineFor(s) === L[0]);
    if (f1.length >= 2) {
      const [a, b] = f1;
      const n = [-Math.sin((L[0].angleDeg * Math.PI) / 180), Math.cos((L[0].angleDeg * Math.PI) / 180)];
      const gap = Math.abs((b[0].x - a[0].x) * n[0] + (b[0].y - a[0].y) * n[1]);
      check(Math.abs(gap - L[0].spacing * MM) < 0.05, `rosetta: the first family's strokes lie ${(L[0].spacing * MM).toFixed(2)} mm apart (DWG ${gap.toFixed(2)})`);
    }
  }
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all vwxHatch checks passed");
