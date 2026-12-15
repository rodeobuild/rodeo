// Checks the STL reader under Node. Run from web/:
//   npx tsx packages/stl/src/stl.check.ts
// The writers in write.ts make the files read back here: a binary file and an ASCII file of one
// cube, round-tripped through parseStl. The rest are built in the check as bytes: a binary file whose
// header starts "solid" (read by its size), ASCII with several solids and CRLF line ends, the VisCAM
// and SolidView attribute colour (bit 15), Materialise's COLOR= header, degenerate and NaN facets
// (left out and counted), and a stored normal against the winding (said, the winding kept).
// STL_SAMPLES=<folder> also walks a folder of public STL files, one row per file.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Mesh3D } from "@rodeo.build/vwx/types";
import { exportStlAscii, exportStlBinary } from "./write.ts";
import { parseStl } from "./index.ts";
import { faceCount, facesOf, facesOfMaybe } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-3): boolean => Math.abs(a - b) <= tol;

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** A Mesh3D of the given triangles (9 numbers each). */
function mesh(tri: number[]): Mesh3D {
  return {
    objectId: "o1",
    layerId: "l1",
    classIndex: 0,
    triangles: new Float32Array(tri),
    edges: new Float32Array(0),
    color: "#808080",
    opacity: 1,
    texture: -1,
  } as Mesh3D;
}

/** A unit cube's twelve triangles, counter-clockwise seen from outside, in millimetres. */
const CUBE: number[] = (() => {
  const q = (a: number[], b: number[], c: number[], d: number[]): number[] => [...a, ...b, ...c, ...a, ...c, ...d];
  const p = (x: number, y: number, z: number): number[] => [x, y, z];
  return [
    ...q(p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)),
    ...q(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)),
    ...q(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)),
    ...q(p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)),
    ...q(p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)),
    ...q(p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)),
  ];
})();

const bytesOf = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A binary STL from facets: each [normal (3), corners (9), attribute] as the file keeps them. */
function binary(facets: { n: number[]; v: number[]; attr?: number }[], header = "Rodeo test"): Uint8Array {
  const out = new Uint8Array(84 + 50 * facets.length);
  const dv = new DataView(out.buffer);
  const h = new TextEncoder().encode(header);
  out.fill(0x20, 0, 80);
  out.set(h.subarray(0, 80), 0);
  dv.setUint32(80, facets.length, true);
  facets.forEach((f, i) => {
    const at = 84 + 50 * i;
    [...f.n, ...f.v].forEach((x, k) => dv.setFloat32(at + 4 * k, x, true));
    dv.setUint16(at + 48, f.attr ?? 0, true);
  });
  return out;
}

const TRI = [0, 0, 0, 1, 0, 0, 0, 1, 0];
const NORMAL_Z = [0, 0, 1];

// ---- the writers round-trip ----------------------------------------------------------------------

{
  const bin = exportStlBinary([mesh(CUBE)]);
  const f = parseStl(bin, "cube");
  check(f.parts.length === 1 && faceCount(f.parts[0]) === 12, `binary round trip: the cube's 12 facets come back (got ${facesOfMaybe(f.parts[0]).length})`);
  const first = [0, 0, 0, 0, 1, 0, 1, 1, 0];
  check(f.parts[0] !== undefined && first.every((v, k) => near(facesOf(f.parts[0])[0][k], v)), `binary round trip: the first facet's corners are where the writer put them (got ${facesOfMaybe(f.parts[0])[0]?.join(",")})`);
  check(Object.keys(f.skipped).length === 0, "binary round trip: nothing left out");
}
{
  const text = exportStlAscii([mesh(CUBE)], "My part");
  const f = parseStl(bytesOf(text), "cube");
  check(f.parts.length === 1 && f.parts[0].name === "My_part" && faceCount(f.parts[0]) === 12, `ASCII round trip: one solid named as the writer names it, 12 facets (got ${f.parts[0]?.name}, ${facesOfMaybe(f.parts[0]).length})`);
  // a name with accents and letters outside ASCII is written as one ASCII word
  const named = exportStlAscii([mesh(CUBE)], "Café Wand 墙").split("\n")[0];
  check(named === "solid Cafe_Wand_", `the solid name is kept to ASCII: accents dropped, other letters and spaces as _ (got ${named})`);
  check(exportStlAscii([mesh(CUBE)], "墙").startsWith("solid _\n"), "a name of only non-ASCII letters is still one word");
}
{
  // the writer's header says millimetres and does not start "solid": a binary file whose header does is still binary, by its size
  const bin = exportStlBinary([mesh(CUBE)]);
  bin.set(bytesOf("solid cube, written as binary"), 0);
  const f = parseStl(bin, "cube");
  check(f.parts.length === 1 && faceCount(f.parts[0]) === 12, "binary with a header that starts 'solid': read as binary by its size, 12 facets");
}

// ---- several solids, CRLF, an empty solid ---------------------------------------------------------

{
  const text =
    "solid first\r\n facet normal 0 0 1\r\n  outer loop\r\n   vertex 0 0 0\r\n   vertex 1 0 0\r\n   vertex 0 1 0\r\n  endloop\r\n endfacet\r\nendsolid first\r\n" +
    "solid second\r\n facet normal 0 0 1\r\n  outer loop\r\n   vertex 0 0 5\r\n   vertex 2 0 5\r\n   vertex 0 2 5\r\n  endloop\r\n endfacet\r\nendsolid second\r\n" +
    "solid empty\r\nendsolid empty\r\n";
  const f = parseStl(bytesOf(text), "x");
  check(f.parts.length === 2 && f.parts[0].name === "first" && f.parts[1].name === "second", `several solids: one part per solid, named as the file names them (got ${f.parts.map((p) => p.name).join(", ")})`);
  check(facesOfMaybe(f.parts[1])[0]?.[2] === 5, "several solids: the second solid's corners keep their z");
}

// ---- colours: VisCAM and SolidView (bit 15), Materialise (COLOR= in the header) ------------------------

{
  // attribute bit 15 with 31 red: (31, 0, 0) in five bits each; a second facet green (31 << 5); a third without a colour
  const red = 0x8000 | 31;
  const green = 0x8000 | (31 << 5);
  const f = parseStl(binary([{ n: NORMAL_Z, v: TRI, attr: red }, { n: NORMAL_Z, v: TRI, attr: green }, { n: NORMAL_Z, v: TRI }]), "viscam");
  const red1 = f.parts.find((p) => p.color && p.color.r === 1 && p.color.g === 0);
  const green1 = f.parts.find((p) => p.color && p.color.g === 1 && p.color.r === 0);
  const plain = f.parts.find((p) => p.color === undefined);
  check(!!red1 && !!green1 && !!plain && f.parts.length === 3, `VisCAM colour: bit 15 and five bits each make the facet's colour (parts ${f.parts.length})`);
}
{
  // Materialise: the header starts COLOR= and four bytes of red, green, blue, alpha follow it
  const headed = binary([{ n: NORMAL_Z, v: TRI }, { n: NORMAL_Z, v: TRI }], "COLOR=");
  headed.set([0, 128, 255, 255], 6);
  const f = parseStl(headed, "materialise");
  check(f.parts.length === 1 && f.parts[0].color !== undefined && near(f.parts[0].color!.b, 1) && near(f.parts[0].color!.g, 128 / 255, 1e-3), "Materialise COLOR=: the header's colour is the colour of the facets that have none of their own");
  const withAttr = binary([{ n: NORMAL_Z, v: TRI, attr: 0x8000 | 31 }, { n: NORMAL_Z, v: TRI }], "COLOR=");
  withAttr.set([0, 128, 255, 255], 6);
  const g = parseStl(withAttr, "materialise");
  check(g.parts.length === 2 && g.parts.some((p) => p.color?.r === 1 && p.color?.b === 0), "Materialise COLOR= with a facet of its own colour: the facet keeps its own colour");
}

// ---- degenerate and NaN facets: left out and counted ----------------------------------------------------

{
  const degenerate = [0, 0, 0, 0, 0, 0, 1, 0, 0];
  const nan = [0, 0, 0, Number.NaN, 0, 0, 0, 1, 0];
  const f = parseStl(binary([{ n: NORMAL_Z, v: TRI }, { n: NORMAL_Z, v: degenerate }, { n: NORMAL_Z, v: nan }]), "bad");
  check(facesOfMaybe(f.parts[0]).length === 1, "bad facets: one good facet kept");
  check(f.skipped["degenerate facet"] === 1 && f.skipped["NaN facet"] === 1, `bad facets: one degenerate and one NaN facet counted (skipped ${JSON.stringify(f.skipped)})`);
}
{
  const text = "solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 0 0 0\nvertex 1 0 0\nendloop\nendfacet\nfacet normal 0 0 1\nouter loop\nvertex nan 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n";
  const f = parseStl(bytesOf(text), "t");
  check(facesOfMaybe(f.parts[0]).length === 1 && f.skipped["degenerate facet"] === 1 && f.skipped["NaN facet"] === 1, `ASCII bad facets: the same counts (skipped ${JSON.stringify(f.skipped)})`);
}

// ---- stored normals against the winding: said, the winding kept --------------------------------------

{
  const f = parseStl(binary([{ n: [0, 0, -1], v: TRI }, { n: NORMAL_Z, v: TRI }]), "flip");
  check(facesOfMaybe(f.parts[0]).length === 2 && facesOf(f.parts[0])[0][7] === 1, "normals: the winding is kept, the facet with the stored normal against it is still drawn as its corners give it");
  check((f.warnings ?? []).some((w) => w.includes("1 facet has a stored normal against its winding")), "normals: one facet against its winding is said");
}

// ---- files that must fail --------------------------------------------------------------------------------

check(throwsWith(() => parseStl(bytesOf("not an stl file at all, no count"), "x"), "it isn't an STL file"), "a text that is not an STL is refused");

// ---- public files: STL_SAMPLES=<folder> walks the .stl files under it, one row each ---------------------

const folder = process.env.STL_SAMPLES;
if (folder) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.stl$/i.test(n) ? [p] : [];
    });
  for (const file of walk(folder)) {
    const name = file.slice(folder.length + 1);
    try {
      const f = parseStl(new Uint8Array(readFileSync(file)), name.replace(/\.[^.]*$/, ""));
      const faces = f.parts.reduce((n, p) => n + faceCount(p), 0);
      const coloured = f.parts.filter((p) => p.color !== undefined).length;
      console.log(`row  ${name}: ${f.parts.length} parts, ${faces} facets, ${coloured} coloured parts, skipped ${JSON.stringify(f.skipped)}${f.warnings ? `, warnings ${JSON.stringify(f.warnings)}` : ""}`);
    } catch (e) {
      console.log(`row  ${name}: refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
if (failures) process.exit(1);
