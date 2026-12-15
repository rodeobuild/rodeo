// Checks an ACIS file read on its own (satFile.ts) under Node. Run from web/:
//   npx tsx src/import/satFile.check.ts
// Built in, from text written here: a box in ACIS 7.0 (acis.fixture.ts) gives one part of triangles in its file's
// units with the header's frame; a spline plate in ACIS 7.0 (bounded by four straight edges, with an rgb colour on
// its body) and a header scale of 1000 mm per unit gives one coloured part with triangles, its coordinates still in
// the file's units; bytes that aren't ACIS are refused. With SAT_SAMPLES set to a folder of the public SAT files
// (version-samples/sat, never committed), each file gives one row: bodies, parts, triangles and what was skipped.
// Every file must give triangles, and the ConceptFORGE pulleys' procedural faces must be counted as skipped by kind.
// The numbered (2000 to 3100) form is covered by those rows, not by a built-in plate.

import "../convert/node.ts";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseAcisReport } from "@rodeo.build/acis/read";
import { boxText } from "@rodeo.build/acis/acis.fixture";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { occtLib } from "../app/occtLib.ts";
import { parseSat } from "@rodeo.build/acis/satFile";
import { faceCount, facesOfMaybe } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const encoder = new TextEncoder();

/** The triangles of every part a file gives (in the top of its tree, where satFile.ts puts them). */
function trianglesOf(file: MeshFile): number {
  return (file.tree?.top.parts ?? []).reduce((n, p) => n + faceCount(p), 0);
}

/**
 * One spline plate in ACIS 7.0 (unnumbered, as ConceptFORGE's files are): a body of one face on a bilinear
 * B-spline surface, bounded by four straight edges through four vertices, in `mm` millimetres per unit, with an
 * rgb colour on the body. Its corners are (0,0,0), (10,0,0), (10,20,5) and (0,20,0).
 */
function plateText(mm: number): string {
  const corners: [number, number, number][] = [
    [0, 0, 0],
    [10, 0, 0],
    [10, 20, 5],
    [0, 20, 0],
  ];
  // records are numbered by their order: 0 body, 1 lump, 2 shell, 3 face, 4 loop, 5..8 coedges, 9..12 edges,
  // 13..16 vertices, 17..20 points, 21..24 straight curves, 25 the spline surface, 26 the colour
  const records: string[] = [
    "body $26 -1 $-1 $1 $-1 $-1",
    "lump $-1 -1 $-1 $-1 $2 $0",
    "shell $-1 -1 $-1 $-1 $-1 $3 $-1 $1",
    "face $-1 -1 $-1 $-1 $4 $2 $-1 $25 forward single",
    "loop $-1 -1 $-1 $-1 $5 $3",
  ];
  for (let i = 0; i < 4; i++) {
    records.push(`coedge $-1 -1 $-1 $${5 + ((i + 1) % 4)} $${5 + ((i + 3) % 4)} $-1 $${9 + i} forward $4 $-1`);
  }
  for (let i = 0; i < 4; i++) {
    records.push(`edge $-1 -1 $-1 $${13 + i} 0 $${13 + ((i + 1) % 4)} 1 $${5 + i} $${21 + i} forward @7 unknown`);
  }
  for (let i = 0; i < 4; i++) records.push(`vertex $-1 -1 $-1 $${9 + i} $${17 + i}`);
  for (const c of corners) records.push(`point $-1 -1 $-1 ${c.join(" ")}`);
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    records.push(`straight-curve $-1 -1 $-1 ${a.join(" ")} ${b.map((x, k) => x - a[k]).join(" ")} I I`);
  }
  // the bilinear surface through the corners, its control points u-fastest as the file writes them
  records.push(
    "spline-surface $-1 -1 $-1 forward { exactsur full nurbs 1 1 both open open none none 2 2 0 1 1 1 0 1 1 1 0 0 0 1 10 0 0 1 0 20 0 1 10 20 5 1 0 0 0 0 0 0 0 F 1 F 0 F 1 F 0 } I I I I",
  );
  records.push("rgb_color-st-attrib $-1 -1 $-1 $-1 $0 0.2 0.4 0.6");
  return ["700 0 1 0           ", "22 Rodeo ACIS 7.0 NT 24 Mon Jan 01 00:00:00 2024", `${mm} 9.9999999999999995e-07 1e-10`, ...records.map((r) => `${r} #`), "End-of-ACIS-data", ""].join("\n");
}

// 1. a box in ACIS 7.0: one part, triangles, the frame from the header
{
  const bytes = encoder.encode(boxText(700));
  const file = await parseSat(bytes, occtLib);
  const parts = file.tree?.top.parts.length ?? 0;
  check(parts === 1, `box: one body makes one part (${parts})`);
  check(trianglesOf(file) >= 12, `box: the six faces mesh to triangles (${trianglesOf(file)})`);
  check(file.frame?.yUp === false && file.frame.mm === parseAcisReport(bytes).mmPerUnit, `box: the frame is z up, ${file.frame?.mm} mm per unit from the header`);
  check(Object.keys(file.skipped).length === 0, `box: nothing skipped (${JSON.stringify(file.skipped)})`);
}

// 2. a spline plate in a header scale of 1000 mm per unit: one coloured part in the file's units
{
  const bytes = encoder.encode(plateText(1000));
  const file = await parseSat(bytes, occtLib);
  const part = file.tree?.top.parts[0];
  check(file.frame?.mm === 1000, `spline plate: the frame is 1000 mm per unit from the header (${file.frame?.mm})`);
  check(part?.name === "Body 1", `spline plate: one part named "Body 1" (${part?.name})`);
  check(part?.color !== undefined && Math.abs(part.color.r - 0.2) < 1e-9 && Math.abs(part.color.g - 0.4) < 1e-9 && Math.abs(part.color.b - 0.6) < 1e-9, `spline plate: the part takes the body's colour (${JSON.stringify(part?.color)})`);
  check(trianglesOf(file) > 0, `spline plate: the spline face meshes to triangles (${trianglesOf(file)})`);
  // the coordinates stay in the file's units: the plate reaches x 10 and y 20, not 10000 and 20000
  const xs = (facesOfMaybe(part) ?? []).flatMap((t) => [t[0], t[3], t[6]]);
  const reach = xs.length ? Math.max(...xs) : Number.NaN;
  check(reach <= 10.0001 && reach > 9.9, `spline plate: coordinates stay in the file's units (x up to ${reach.toFixed(3)})`);
}

// 3. bytes that aren't ACIS are refused with a reason
{
  let refused = "";
  try {
    await parseSat(encoder.encode("this is not an ACIS file\n"), occtLib);
  } catch (error) {
    refused = error instanceof Error ? error.message : String(error);
  }
  check(refused.length > 0, `refusal: text that is not ACIS is refused (${refused})`);
}

// 4. the public SAT files, one row each
const samples = process.env.SAT_SAMPLES;
if (samples) {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(sat|sab)$/i.test(name)) files.push(p);
    }
  };
  walk(samples);
  files.sort();
  console.log("file | bodies | parts | triangles | skipped");
  const rows: { name: string; tri: number; skipped: Record<string, number>; parts: number }[] = [];
  for (const path of files) {
    const bytes = new Uint8Array(readFileSync(path));
    const name = path.slice(samples.length + 1);
    const bodies = parseAcisReport(bytes).bodies.length;
    let file: MeshFile;
    try {
      file = await parseSat(bytes, occtLib);
    } catch (error) {
      console.log(`FAIL ${name}: ${error instanceof Error ? error.message : error}`);
      failures++;
      continue;
    }
    const parts = file.tree?.top.parts.length ?? 0;
    const tri = trianglesOf(file);
    console.log(`${name} | ${bodies} | ${parts} | ${tri} | ${JSON.stringify(file.skipped)}`);
    rows.push({ name, tri, skipped: file.skipped, parts });
    check(tri > 0, `${name}: gives triangles (${tri})`);
  }
  check(
    rows.some((r) => Object.keys(r.skipped).some((k) => k.startsWith("spline ") && k.endsWith(" face"))),
    "public files: a face on a procedural surface is counted as skipped by its kind",
  );
  const pulleys = rows.filter((r) => r.name.startsWith("700/conceptforge"));
  check(
    pulleys.length === 4 && pulleys.every((r) => Object.keys(r.skipped).some((k) => k.endsWith(" face") && k !== "body with no triangles")),
    `pulleys: each of the four ConceptFORGE files counts its procedural faces (${pulleys.length} files)`,
  );
} else {
  console.log("skip public SAT files (set SAT_SAMPLES to a folder of them)");
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
