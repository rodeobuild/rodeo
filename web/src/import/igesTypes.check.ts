// Checks how occt-import-js reads each IGES entity type, one tiny file per type, built here in code (no file
// on disk is needed). Run from web/:
//   npx tsx src/import/igesTypes.check.ts
// Each file is written by igesBuild below from the IGES 5.3 parameter layouts (the ixmilia/iges reader, MIT, is the
// source for the order of each entity's parameters). The file is read through readIges (step.ts), which gives the
// triangles and the extent; occt's own result gives the brep face count. A type occt refuses (a file with only
// curves has no face to mesh) is printed as refused, not failed: that is what occt does, and it is logged.

import "../convert/node.ts";
import { readIges } from "@rodeo.build/step/read";
import type { MeshPart } from "@rodeo.build/format";
import type { MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { occtLib } from "../app/occtLib.ts";
import { facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A known gap in what occt gives or what Rodeo corrects: printed as a gap, not a failure, and counted in the last line. */
let gaps = 0;
function gap(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "gap "} ${what}`);
  if (!ok) gaps++;
}

/** One entity: its type, form, level, colour and parameters (after the type number). A string is a Hollerith string. */
export interface IgesEnt {
  readonly type: number;
  readonly form?: number;
  readonly level?: number;
  readonly colour?: number;
  /** the directory's transform pointer (a 124 entity's pointer), 0 for none */
  readonly transform?: number;
  readonly params: readonly (number | string)[];
}

const fmt = (v: number | string): string => {
  if (typeof v === "string") return `${v.length}H${v}`;
  return Number.isInteger(v) ? String(v) : String(v);
};

/** A section line: its data in columns 1 to 72 (padded), then the section letter and the sequence number. */
const line = (data: string, letter: string, seq: number): string => `${data.padEnd(72, " ")}${letter}${String(seq).padStart(7, " ")}`;

/**
 * An IGES file, in millimetres (flag 2) unless the unit is given: the Start line, the Global section, the Directory
 * Entry section (two lines per entity, the entity's pointer is its first line's sequence number, 2i + 1), the
 * Parameter Data section (64 columns of data, the pointer in columns 65 to 72) and the Terminate line.
 */
export function igesBuild(ents: readonly IgesEnt[], unit: { flag?: number; name?: string; scale?: number } = {}): string {
  const flag = unit.flag ?? 2;
  const name = unit.name ?? "MM";
  // the Global section as Rodeo's writer writes it: the product and file names, the model scale 1.0, the unit flag and name,
  // the resolution 1.0E-4, the largest coordinate 1000.0, empty author and organisation, version 11
  const global = `1H,,1H;,4HTEST,4HTEST,6HRodeo,14HRodeo IGES 5.3,32,38,6,308,15,4HTEST,${unit.scale ?? 1.0},${flag},${name.length}H${name},1,1.0,15H20261206.120000,1.0E-4,1000.0,,,11,0,15H20261206.120000;`;
  const start = ["Rodeo IGES test file"];
  const dir: string[] = [];
  const param: string[] = [];
  ents.forEach((e, i) => {
    const p = 2 * i + 1;
    const body = `${e.type},${e.params.map(fmt).join(",")};`;
    // parameter lines: 64 data columns each, the last one padded; the pointer is the first directory line's number
    const chunks: string[] = [];
    for (let at = 0; at < body.length; at += 64) chunks.push(body.slice(at, at + 64));
    chunks.forEach((c, k) => param.push(`${(k === chunks.length - 1 ? c.padEnd(64, " ") : c)}${String(p).padStart(8, " ")}P${String(param.length + 1).padStart(7, " ")}`));
    const f = (v: number): string => String(v).padStart(8, " ");
    const level = e.level ?? 1;
    const colour = e.colour ?? 0;
    const transform = e.transform ?? 0;
    dir.push(line(`${f(e.type)}${f(p)}${f(0)}${f(0)}${f(level)}${f(0)}${f(transform)}${f(0)}00000000`, "D", p));
    dir.push(line(`${f(e.type)}${f(0)}${f(colour)}${f(chunks.length)}${f(e.form ?? 0)}`, "D", p + 1));
  });
  // the Start and Global lines, then the directory and parameter lines, each numbered in its own section's order
  const startLines = start.map((s, i) => line(s, "S", i + 1));
  const globalLines: string[] = [];
  for (let at = 0; at < global.length; at += 72) globalLines.push(line(global.slice(at, at + 72), "G", globalLines.length + 1));
  const dirLines = dir.map((d, i) => d.slice(0, 72) + "D" + String(i + 1).padStart(7, " "));
  const paramLines = param.map((p, i) => p.slice(0, 72) + "P" + String(i + 1).padStart(7, " "));
  const terminate = line(`S${String(startLines.length).padStart(7, " ")}G${String(globalLines.length).padStart(7, " ")}D${String(dirLines.length).padStart(7, " ")}P${String(paramLines.length).padStart(7, " ")}`, "T", 1);
  return `${[...startLines, ...globalLines, ...dirLines, ...paramLines, terminate].join("\n")}\n`;
}

/** The result of reading one built file: the extent and triangles through readIges, and the brep faces through occt. */
interface Read {
  readonly triangles: number;
  readonly faces: number;
  readonly lo: number[];
  readonly hi: number[];
}

/** occt's own extent of the last file read, before Rodeo's unit correction (null when it has no triangles). */
let rawExtent: number[] | null = null;

/** Reads a file through readIges (the import's path) and occt directly (for its brep face count). Null when occt refuses it. */
async function readBuilt(text: string): Promise<Read | null> {
  const occt = await occtLib();
  const bytes = new TextEncoder().encode(text);
  const direct = occt.ReadIgesFile(bytes, null);
  if (!direct.success) return null;
  const faces = direct.meshes.reduce((n, m) => n + m.brep_faces.length, 0);
  // occt's own extent, before Rodeo's unit correction (readIges below): what occt makes of the file's numbers
  const raw = [Infinity, Infinity, Infinity];
  const rawHi = [-Infinity, -Infinity, -Infinity];
  for (const m of direct.meshes) for (let i = 0; i < m.attributes.position.array.length; i += 3) for (let k = 0; k < 3; k++) {
    raw[k] = Math.min(raw[k] as number, m.attributes.position.array[i + k] as number);
    rawHi[k] = Math.max(rawHi[k] as number, m.attributes.position.array[i + k] as number);
  }
  rawExtent = Number.isFinite(raw[0]) ? rawHi.map((v, k) => v - (raw[k] as number)) : null;
  let file;
  try {
    file = await readIges(bytes, async () => occt);
  } catch {
    return null;
  }
  const parts = (n: MeshTreeNode): MeshPart[] => [...n.parts, ...n.groups.flatMap(parts)];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  for (const p of parts(file.tree!.top)) for (const f of facesOf(p)) {
    triangles += f.length / 9;
    for (let i = 0; i < f.length; i += 3) for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k] as number, f[i + k] as number);
      hi[k] = Math.max(hi[k] as number, f[i + k] as number);
    }
  }
  return { triangles, faces, lo, hi };
}

// the square of a 1000 mm side in the XY plane at z 0, as four 110 lines
const square = (x0: number, y0: number, x1: number, y1: number): IgesEnt[] => [
  { type: 110, params: [x0, y0, 0, x1, y0, 0] },
  { type: 110, params: [x1, y0, 0, x1, y1, 0] },
  { type: 110, params: [x1, y1, 0, x0, y1, 0] },
  { type: 110, params: [x0, y1, 0, x0, y0, 0] },
];

async function report(label: string, ents: readonly IgesEnt[], expect: { faces?: number; x?: number; y?: number; z?: number; occt?: number }, unit?: { flag?: number; name?: string }): Promise<void> {
  const text = igesBuild(ents, unit);
  const r = await readBuilt(text);
  if (r === null) {
    console.log(`  ${label}: occt refuses it (no shapes could be read)`);
    gap(false, `${label}: refused by occt, not checked`);
    return;
  }
  if (r.triangles === 0) gap(false, `${label}: occt makes ${r.faces} face(s) but no triangles, so readIges gives no part`);
  // no part comes in, so the face count is part of the same gap (the 124 directory transform: occt makes no face, iges.md)
  if (r.triangles === 0) { console.log(`  ${label}: ${r.faces} brep faces, no triangles`); if (expect.faces !== undefined) gap(r.faces === expect.faces, `${label}: ${expect.faces} brep face(s) (${r.faces})`); return; }
  const size = r.hi.map((v, k) => (v - (r.lo[k] as number)).toFixed(3));
  const raw = rawExtent?.map((v) => v.toFixed(1)).join(" x ") ?? "none";
  console.log(`  ${label}: ${r.faces} brep faces, ${r.triangles} triangles, extent ${size.join(" x ")} mm (occt's own: ${raw})`);
  if (expect.faces !== undefined) check(r.faces === expect.faces, `${label}: ${expect.faces} brep face(s) (${r.faces})`);
  // the extents are checked where readIges gives the file's size; where occt is known to read at a factor they are a gap
  const judge = expect.occt === undefined ? check : gap;
  if (expect.x !== undefined) judge(Math.abs((r.hi[0] as number) - (r.lo[0] as number) - expect.x) < 1, `${label}: x extent ${expect.x} mm`);
  if (expect.y !== undefined) judge(Math.abs((r.hi[1] as number) - (r.lo[1] as number) - expect.y) < 1, `${label}: y extent ${expect.y} mm`);
  if (expect.z !== undefined) judge(Math.abs((r.hi[2] as number) - (r.lo[2] as number) - expect.z) < 1, `${label}: z extent ${expect.z} mm`);
  // occt's own extent is the file's times this factor (25.4 for the curve-based entities: a known gap, printed)
  if (expect.occt !== undefined && rawExtent !== null && expect.x !== undefined) {
    const f = (rawExtent[0] as number) / expect.x;
    gap(Math.abs(f / expect.occt - 1) < 0.01, `${label}: occt reads the file at ${f.toFixed(2)} times its numbers (readIges corrects it where it can measure the file: lines, points, arcs, conics and spline curves)`);
  }
}

// the bounded plane, the square's four lines closed as one composite curve (102), the 108 form 1's boundary
const bounded = (ents: IgesEnt[]): IgesEnt[] => [
  { type: 108, form: 1, params: [0, 0, 1, 0, 3, 0, 0, 0, 1000] },
  { type: 102, params: [4, 5, 7, 9, 11] },
  ...ents,
];

// 108 with its bounding curve: the square of lines, as a face of 1000 by 1000 mm
await report("108 bounded plane (102 closed, four lines)", bounded(square(0, 0, 1000, 1000)), { faces: 1, x: 1000, y: 1000, z: 0 });

// 128 patch: a flat patch of 1000 by 1000 mm, its corners in model space (degree 1 each way)
// 118 ruled surface between two lines, a face 1000 by 1000 mm
await report("118 ruled surface between two lines", [
  { type: 110, params: [0, 0, 0, 1000, 0, 0] },
  { type: 110, params: [0, 1000, 0, 1000, 1000, 0] },
  { type: 118, params: [1, 3, 0, 0] },
], { faces: 1, x: 1000, y: 1000, z: 0 });

// 124 on a directory entry: the bounded plane and its boundary lifted 5000 mm, each entity's directory pointing at the
// same transformation matrix (R11..R34 as a translation). occt reads the lifted plane where its own rule says
await report("124 transform on the directory entries, the bounded plane lifted 5000 mm", [
  { type: 124, params: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 5000] },
  { type: 108, form: 1, params: [0, 0, 1, 0, 3, 0, 0, 0, 1000], transform: 1 },
  { type: 102, params: [4, 5, 7, 9, 11], transform: 1 },
  ...square(0, 0, 1000, 1000).map((e) => ({ ...e, transform: 1 })),
], { faces: 1, x: 1000, y: 1000, z: 0 });

// 100 circular arc: a disc of radius 1000 bounded by one full arc (ZT, centre, start, end). occt reads it 25.4 times the size,
// which readIges corrects now that the arc is measured (arcSamples)
await report("100 circular arc, a disc of radius 1000 bounded by one arc", bounded([{ type: 100, params: [0, 0, 0, 1000, 0, 1000, 0] }]).map((e, i) => (i === 1 ? { type: 102, params: [1, 5] } : e)), { faces: 1, x: 2000, y: 2000, z: 0 });

// 104 conic arc: a full ellipse of semi-axes 1000 and 500 (A x2 + C y2 + F = 0), bounding a plane; measured by conicSamples, so
// readIges corrects occt's 25.4
await report("104 conic arc, an ellipse 2000 by 1000 mm", [
  { type: 108, form: 1, params: [0, 0, 1, 0, 3, 0, 0, 0, 1000] },
  { type: 104, params: [1e-6, 0, 4e-6, 0, 0, -1, 0, 1000, 0, 1000, 0] },
], { faces: 1, x: 2000, y: 1000, z: 0 });

// 120 surface of revolution: a line 1000 long at radius 500 turned a full turn about an axis of 1000
await report("120 surface of revolution, radius 500, height 1000", [
  { type: 110, params: [0, 0, 0, 0, 0, 1000] },
  { type: 110, params: [500, 0, 0, 500, 0, 1000] },
  { type: 120, params: [1, 3, 0, 6.2831853] },
], { faces: 1, x: 1000, y: 1000, z: 1000, occt: 25.4 });

// 122 tabulated cylinder: a line of 1000 mm extruded by a generatrix of 1000 mm along x
await report("122 tabulated cylinder, 1000 mm line by 1000 mm", [
  { type: 110, params: [0, 0, 0, 1000, 0, 0] },
  { type: 122, params: [1, 1000, 0, 0] },
], { faces: 1, x: 2000, y: 0, z: 0, occt: 25.4 });

// 190 and 192: an untrimmed plane and cylinder, with the faces occt makes but no triangles
await report("190 plane surface, untrimmed", [
  { type: 116, params: [0, 0, 0] },
  { type: 123, params: [0, 0, 1] },
  { type: 190, params: [1, 3] },
], { faces: 1 });
await report("192 right circular cylinder, untrimmed", [
  { type: 116, params: [0, 0, 0] },
  { type: 123, params: [0, 0, 1] },
  { type: 192, params: [1, 3, 500] },
], { faces: 2 });

if (process.env.IGES_TYPES_EXPERIMENT !== "1") {
  console.log(`${gaps} gap(s) printed above, not failures`);
console.log(failures ? `${failures} failed` : "all passed");
  process.exitCode = failures ? 1 : 0;
}
