// Checks the Navisworks reader under Node. Run from web/:
//   npx tsx packages/navisworks/src/navisworks.check.ts
// Every file is built here, in memory: the section headers, zlib streams (Rodeo's own deflate), the DbCache
// directory, a logical hierarchy with names, groups and a property tab, fragments with each pose kind, a
// geometry segment with a TOC, and records of each class (strips, a corner token map, polylines, points, a
// quantised record that must be refused). NWD_SAMPLES=<folder> also walks a folder of public .nwc, .nwd and
// .nwf files, one row per file: name, lichunk, navisworks number, geometry chunks, parts, triangles and what
// was skipped.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  navisworksDirectory,
  navisworksModel,
  navisworksSections,
  parseNavisworks,
  readNwf,
  type NavisworksStats,
} from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

import {
  buildFile,
  fragmentStream,
  geometrySegment,
  hierarchyStream,
  LINE_NW,
  recordBytes,
  te,
  type TFrag,
  type TNode,
} from "./navisworks.fixtures.ts";
import { faceCount, facesOf } from "@rodeo.build/format";


// ---------------------------------------------------------------------------------------------------------------
// The tests.
// ---------------------------------------------------------------------------------------------------------------

// 1. Headers: two sections, the first lichunk-008 and the second utf8 with navisworks:448 and lizlib.
{
  const file = buildFile([], null);
  const secs = navisworksSections(file);
  check(secs.length === 2, "the header scan finds two sections");
  check(secs[0].encoding === "C" && secs[0].marker === "lichunk-008" && secs[0].navisworks === null, "section 0 is C lichunk-008 with no navisworks: token");
  check(secs[1].encoding === "utf8" && secs[1].marker === "lizlib" && secs[1].navisworks === 448, "section 1 is utf8 lizlib navisworks:448");
}

// 2. A header-only file (two headers, no newline between them) lists its sections and has no directory.
{
  const skel = te(`${LINE_NW("lichunk-008").trimEnd()}#LcUStream-V1.1 binary double release utf8 navisworks:238`);
  const secs = navisworksSections(skel);
  check(secs.length === 2 && secs[1].navisworks === 238, "a header-only file with no newline between headers lists both");
  check(navisworksDirectory(skel) === null, "a header-only file has no directory and reads nothing");
}

// The records of one file, each on a null pose so its placed vertices are its own: faces and the skip counts.
function recordFaces(bytes: Uint8Array): { faces: number[][]; skipped: Record<string, number>; stats: NavisworksStats } {
  const st = {} as NavisworksStats;
  const f = parseNavisworks(oneRecordFile(bytes), "record.nwc", st);
  return { faces: f.parts.flatMap((p) => facesOf(p)), skipped: f.skipped, stats: st };
}

// 3. A strip of four corners gives two triangles, the second turned as the odd triangle of a strip is.
const positions = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
];
{
  const quad = recordFaces(recordBytes({ cls: 94, positions: positions.slice(0, 4), lengths: [4], bits: 4 }));
  check(quad.faces.length === 2, "a strip of four corners gives two triangles");
  // An .nwd's palette is 8 bits a value: the 16-bit reading fails on the words, and the 8-bit one takes the record.
  const quad8 = recordFaces(recordBytes({ cls: 94, positions: positions.slice(0, 4), lengths: [4], bits: 4, normalBits: 8 }));
  check(JSON.stringify(quad8.faces) === JSON.stringify(quad.faces), "a record with 8-bit normals (an .nwd's) reads the same triangles");
  // Triangle 1 is (p0,p1,p2); triangle 2 is (p2,p1,p3): its first two corners swapped, so it stays counter-clockwise.
  check(
    JSON.stringify(quad.faces) === JSON.stringify([[0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 0, 1, 0, 0, 1, 1, 0]]),
    "strip triangles alternate their winding (p0,p1,p2 then p2,p1,p3)",
  );
}

// 4. The corner token map: corners [0,1,2,0] written as a run of 0..2 then a copy of 0 at distance 3.
{
  const tok = recordFaces(
    recordBytes({ cls: 94, positions: positions.slice(0, 3), lengths: [4], bits: 3, corners: { s: 4, tokens: [0x02, 0x43] } }),
  );
  check(
    JSON.stringify(tok.faces) === JSON.stringify([[0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 0, 1, 0, 0, 0, 0, 0]]),
    "a corner token map (a run, then a copy at distance 3) expands to the strip's corners",
  );
}

// 5. A polyline and a point are not faces: each is skipped and counted. A quantised record (negative render vertex
//    count) fails both widths and is skipped as a bad record.
{
  const poly = recordFaces(recordBytes({ cls: 95, positions: positions.slice(0, 4), lengths: [2, 2], bits: 3 }));
  check(poly.faces.length === 0 && poly.skipped.polyline === 1, "a polyline record is skipped and counted as a polyline");
  const point = recordFaces(recordBytes({ cls: 96, positions: positions.slice(0, 2) }));
  check(point.faces.length === 0 && point.skipped.point === 1, "a point record is skipped and counted as a point");
  const quantised = recordFaces(recordBytes({ cls: 94, positions: positions.slice(0, 3), lengths: [3], bits: 2, p1: -3 }));
  check(quantised.faces.length === 0 && quantised.skipped.record === 1, "a quantised record is refused (negative render vertex count) and counted as a bad record");
}

// 6. A whole file: three groups' leaves with each pose kind, a merged leaf, a polyline and a point, and the units.
const top: TNode[] = [
  {
    cls: 53,
    name: "Level 1",
    children: [
      {
        cls: 22,
        name: "Wall A",
      },
      {
        cls: 22,
        name: "Wall B",
      },
    ],
  },
  {
    cls: 53,
    name: "Level 2",
    children: [
      {
        cls: 22,
        name: "Door",
        tabs: [{ name: "Fire", props: [
          { key: "Rating", type: 2, value: 60 },
          { key: "Finish", type: 4, value: "Oak" },
          { key: "Width", type: 1, value: 0.9 },
        ] }],
      },
      { cls: 22, name: "Line" },
    ],
  },
];
// Preorder: root 0, Level 1 1, Wall A 2, Wall B 3, Level 2 4, Door 5, Line 6.
const s2 = Math.SQRT1_2;
const records = [
  recordBytes({ cls: 94, positions: positions.slice(0, 4), lengths: [4], bits: 4 }), // record 1: a quad (2 triangles)
  recordBytes({ cls: 94, positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], lengths: [3], bits: 3 }), // record 2: one triangle
  recordBytes({ cls: 95, positions: positions.slice(0, 4), lengths: [2, 2], bits: 3 }), // record 3: a polyline
  recordBytes({ cls: 96, positions: positions.slice(0, 2) }), // record 4: points
];
const frags: TFrag[] = [
  { seq: 2, record: 1, primitives: 2, pose: { kind: 15, t: [10, 0, 0], q: [0, 0, s2, s2] }, colour: [0.2, 0.4, 0.6], centre: [0, 0, 0] },
  { seq: 3, record: 2, primitives: 1, pose: { kind: 14, t: [0, 5, 0] }, colour: [1, 0, 0], centre: [0, 0, 0] },
  { seq: 5, record: 1, primitives: 2, pose: { kind: 17, rows: [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 20] }, colour: [0, 1, 0], centre: [0, 0, 0] },
  { seq: 6, record: 3, primitives: 2, pose: { kind: "null" }, colour: [0, 0, 1], centre: [0, 0, 0] },
  { seq: 2, record: 4, primitives: 0, pose: { kind: "null" }, colour: [0, 0, 0], centre: [0, 0, 0] },
  { seq: 2, record: 2, primitives: 1, pose: { kind: "null" }, colour: [0.2, 0.4, 0.6], centre: [0, 0, 0] },
];
const hier = hierarchyStream(top);
const frag = fragmentStream(frags);
const geo = geometrySegment(records);
const revit = buildFile(
  [
    { name: "cache\\LcOpNwdLogicalHierarchy", data: hier, kind: "zlib" },
    { name: "cache\\LcOpNwdFragments", data: frag, kind: "zlib" },
    { name: "cache\\LcOpNwdGeometry", data: geo.seg, kind: "geometry", b: geo.b },
  ],
  "LcNwcLoaderPlugin:lcldrevit",
);
{
  const st = {} as NavisworksStats;
  const file = parseNavisworks(revit, "synthetic.nwc", st);
  const byName = (n: string) => file.parts.filter((p) => p.name === n);
  check(file.parts.length === 3, `the synthetic file gives three parts (Wall A, Wall B, Door; Line is a polyline and is skipped): got ${file.parts.length}`);
  check(byName("Wall A").length === 1 && faceCount(byName("Wall A")[0]) === 3, "Wall A's two fragments with one colour merge into one part of three triangles");
  const wallA = byName("Wall A")[0];
  check(wallA.group === "Level 1" && wallA.tag === "Level 1", "Wall A is grouped under Level 1 and tagged with its parent");
  // Pose 15: a quarter turn about z then a shift of (10,0,0): the vertex (1,0,0) goes to (10,1,0).
  const hasPt = (faces: number[][], x: number, y: number, z: number) => faces.some((f) => [0, 3, 6].some((i) => near(f[i], x, 1e-4) && near(f[i + 1], y, 1e-4) && near(f[i + 2], z, 1e-4)));
  check(hasPt(facesOf(wallA), 10, 1, 0), "a class-15 pose turns and shifts a vertex: (1,0,0) becomes (10,1,0)");
  check(wallA.color !== undefined && near(wallA.color.r, 0.2) && near(wallA.color.b, 0.6), "the fragment's diffuse colour is the part's colour");
  const wallB = byName("Wall B")[0];
  check(wallB && hasPt(facesOf(wallB), 1, 5, 0), "a class-14 pose shifts a vertex: (1,0,0) becomes (1,5,0)");
  const door = byName("Door")[0];
  check(door && door.group === "Level 2", "Door is grouped under Level 2");
  // Pose 17 with a negative determinant: the vertex (1,0,0) goes to (-1,0,20), and the winding turns over.
  check(door && hasPt(facesOf(door), -1, 0, 20), "a class-17 pose with a mirrored basis places its vertices");
  check(door && near(facesOf(door)[0][0], 0) && near(facesOf(door)[0][2], 20) && near(facesOf(door)[0][3], 0, 1e-4) && near(facesOf(door)[0][4], 1, 1e-4), "a mirrored pose turns each face's winding (its second corner is the third vertex)");
  const psets = (door?.extras as { ifc?: { psets?: Record<string, { name: string; kind: string; value: unknown }[]> } } | undefined)?.ifc?.psets;
  check(psets?.Fire?.length === 3 && psets.Fire[0].name === "Rating" && psets.Fire[0].value === 60, "the leaf's property tab becomes a property set (Fire: Rating 60)");
  check(psets?.Fire?.[1]?.value === "Oak" && near(psets.Fire[2].value as number, 0.9), "the set keeps the string and the double values");
  check(file.frame?.mm === 304.8 && file.frame.yUp === false, "a Revit loader names feet: frame is 304.8 mm per unit, z up");
  check(file.warnings?.length === 0, "a file that reads cleanly gives no warnings");
  check(file.skipped.polyline === 1 && file.skipped.point === 1, `the polyline and the point fragments are skipped and counted: ${JSON.stringify(file.skipped)}`);
  check(st.fragments === 6 && st.fragmentMismatches === 0, "every triangle fragment's record gives its own primitive count (0 mismatches)");
  check(st.chunks === 1, "the geometry segment has one chunk stream");
}

// 7. The same file without a loader: no frame, and a warning that the unit is not named.
{
  const plain = buildFile(
    [
      { name: "cache\\LcOpNwdLogicalHierarchy", data: hier, kind: "zlib" },
      { name: "cache\\LcOpNwdFragments", data: frag, kind: "zlib" },
      { name: "cache\\LcOpNwdGeometry", data: geo.seg, kind: "geometry", b: geo.b },
    ],
    null,
  );
  const file = parseNavisworks(plain, "plain.nwc");
  check(file.frame?.mm === 1000 && file.frame.yUp === false, "a file that names no loader is taken as metres, z up");
  check((file.warnings ?? []).some((w) => w.includes("does not name its length unit") && w.includes("metres")), "and says its unit is not named and taken as metres");
  let federationSaid = "";
  try {
    navisworksModel(plain, "site.nwf");
  } catch (e) {
    federationSaid = e instanceof Error ? e.message : String(e);
  }
  check(federationSaid.includes("federation"), `a .nwf is refused as a federation (${federationSaid.slice(0, 80)})`);
}

// 8. A federation: a .nwf names its models and opens nothing.
{
  const nwf = buildFile(
    [
      { name: "cache\\LcOpNwfSceneSet", data: te("rme_basic_sample_project.nwc\u0000E:\\\\Work\\\\ENG\\\\rme_basic_sample_project.nwc"), kind: "zlib" },
    ],
    null,
  );
  let msg = "";
  try {
    parseNavisworks(nwf, "fed.nwf");
  } catch (e) {
    msg = (e as Error).message;
  }
  check(msg.includes("federation"), "a federation file is refused with a message that points to the model list");
  const names = readNwf(nwf);
  check(names.includes("rme_basic_sample_project.nwc"), "readNwf lists the models the scene set names");
}

// 9. Not Navisworks, and a truncated file, are refused with a message, not a crash.
{
  let msg = "";
  try {
    parseNavisworks(te("PK\u0003\u0004 not a navisworks file"), "x.nwc");
  } catch (e) {
    msg = (e as Error).message;
  }
  check(msg.includes("not a Navisworks file"), "a file with no LcUStream header is refused by name");
  let msg2 = "";
  try {
    parseNavisworks(revit.subarray(0, 300), "cut.nwc");
  } catch (e) {
    msg2 = (e as Error).message;
  }
  check(msg2.length > 0, "a truncated file is refused with a message");
}

// A file holding one geometry record, on one fragment with a null pose, colour black and the record's own box.
function oneRecordFile(bytes: Uint8Array): Uint8Array {
  const geoSeg = geometrySegment([bytes]);
  return buildFile(
    [
      { name: "cache\\LcOpNwdLogicalHierarchy", data: hierarchyStream([]), kind: "zlib" },
      { name: "cache\\LcOpNwdFragments", data: fragmentStream([{ seq: 0, record: 1, primitives: 0, pose: { kind: "null" }, colour: [0, 0, 0], centre: [0, 0, 0] }]), kind: "zlib" },
      { name: "cache\\LcOpNwdGeometry", data: geoSeg.seg, kind: "geometry", b: geoSeg.b },
    ],
    null,
  );
}

// 10. NWD_SAMPLES=<folder>: walk the public files, one row per file.
const samples = process.env.NWD_SAMPLES;
if (samples) {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  for (const file of walk(samples).filter((f) => /\.(nwc|nwd|nwf)$/i.test(f))) {
    const bytes = new Uint8Array(readFileSync(file));
    const name = file.slice(samples.length + 1);
    const secs = navisworksSections(bytes);
    const lichunk = secs[0]?.marker ?? "-";
    const nav = secs[1]?.navisworks ?? "-";
    if (/\.nwf$/i.test(file)) {
      console.log(`${name}\t${lichunk}\tnavisworks ${nav}\tfederation: ${readNwf(bytes).join(" | ")}`);
      continue;
    }
    const st = {} as NavisworksStats;
    try {
      const f = parseNavisworks(bytes, name, st);
      const faces = f.parts.reduce((s, p) => s + faceCount(p), 0);
      console.log(`${name}\t${lichunk}\tnavisworks ${nav}\tchunks ${st.chunks}\tparts ${f.parts.length}\ttriangles ${faces}\tfragments ${st.fragments}\tskipped ${JSON.stringify(f.skipped)}\tmismatches ${st.fragmentMismatches}`);
    } catch (e) {
      console.log(`${name}\t${lichunk}\tnavisworks ${nav}\tERR ${(e as Error).message}`);
    }
  }
}

console.log(failures === 0 ? "all navisworks checks passed" : `${failures} navisworks check(s) failed`);
if (failures) process.exit(1);
