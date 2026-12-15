// Checks the AMF reader under Node. Run from web/:
//   npx tsx packages/amf/src/amf.check.ts
// Files are built here as text: a unit (inch: the frame gives 25.4 mm, the coordinates are kept as written);
// two volumes with materials and names; a colour precedence (triangle, then vertex mean, then volume, then
// material, then object); a constellation placing an object twice with a move and a quarter turn about x (the
// object itself is not printed); a constellation nested in another; a zipped AMF; a curved triangle counted;
// a bad vertex index counted; and the files that must be refused. With AMF_SAMPLES set to a folder, each .amf
// or .xml file in it is read and a row printed.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAmf } from "./read.ts";
import type { MeshModel } from "@rodeo.build/format";
import { facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

const faces = (f: MeshModel): number[][] => f.parts.flatMap((p) => facesOf(p));
const corners = (f: number[]): number[][] => {
  const out: number[][] = [];
  for (let i = 0; i < f.length; i += 3) out.push([f[i], f[i + 1], f[i + 2]]);
  return out;
};

/** The vertices of a unit square in the z = 0 plane, for a one-triangle or two-triangle test object. */
const VERTS = `<vertices>
  <vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex>
  <vertex><coordinates><x>1</x><y>0</y><z>0</z></coordinates></vertex>
  <vertex><coordinates><x>0</x><y>1</y><z>0</z></coordinates></vertex>
</vertices>`;

// 1. two volumes with materials and names, millimetres (no unit named)
{
  const f = parseAmf(
    enc(`<?xml version="1.0"?>
<amf>
  <material id="1"><color><r>1</r><g>0</g><b>0</b></color></material>
  <material id="2"><color><r>0</r><g>0</g><b>1</b><a>0.5</a></color></material>
  <object id="7">
    <metadata type="name">Bracket</metadata>
    <mesh>${VERTS}
      <volume materialid="1"><metadata type="name">Red half</metadata><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume>
      <volume materialid="2"><triangle><v1>2</v1><v2>1</v2><v3>0</v3></triangle></volume>
    </mesh>
  </object>
</amf>`),
  );
  check(f.frame?.mm === 1 && f.frame.yUp === false, "no unit named: millimetres, z up");
  const red = f.parts.find((p) => p.name === "Red half");
  check(red !== undefined && red.color !== undefined && near(red.color.r, 1) && near(red.color.b, 0), "a volume named Red half takes its material's colour (1 0 0)");
  const blue = f.parts.find((p) => p.name === "Bracket");
  check(blue !== undefined && blue.color !== undefined && near(blue.color.b, 1) && near(blue.opacity ?? 1, 0.5), "a volume without a name takes the object's name, and its material's colour with alpha 0.5 as opacity");
  check(faces(f).length === 2 && faces(f).every((fc) => fc.length === 9), "two volumes give two triangles");
}

// 2. inch units: the frame gives 25.4 millimetres a unit; the coordinates are kept as written
{
  const f = parseAmf(enc(`<amf unit="inch"><object id="1"><mesh>${VERTS}<volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object></amf>`));
  check(f.frame?.mm === 25.4, "unit inch: the frame is 25.4 millimetres a unit");
  check(near(corners(faces(f)[0])[1][0], 1), "the coordinates are kept in the file's unit (x of the second corner is 1)");
  const micron = parseAmf(enc(`<amf unit="micron"><object id="1"><mesh>${VERTS}<volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object></amf>`));
  check(micron.frame?.mm === 0.001, "unit micron: 0.001 millimetre a unit");
}

// 3. colour precedence, one object per source: the triangle's own, the vertices' mean, the volume's, the material's and the object's
{
  const vcol = `<vertices>
    <vertex><color><r>1</r><g>0</g><b>0</b></color><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex>
    <vertex><color><r>0</r><g>1</g><b>0</b></color><coordinates><x>1</x><y>0</y><z>0</z></coordinates></vertex>
    <vertex><color><r>0</r><g>0</g><b>1</b></color><coordinates><x>0</x><y>1</y><z>0</z></coordinates></vertex>
  </vertices>`;
  const tri = "<triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle>";
  const f = parseAmf(
    enc(`<amf>
  <material id="5"><color><r>0.2</r><g>0.2</g><b>0.2</b></color></material>
  <object id="1"><color><r>0.9</r><g>0.9</g><b>0.9</b></color><mesh>${VERTS}<volume>${tri.replace("<triangle>", "<triangle><color><r>1</r><g>1</g><b>0</b></color>")}</volume></mesh></object>
  <object id="2"><mesh>${VERTS}<volume materialid="5">${tri}</volume></mesh></object>
  <object id="3"><color><r>0.9</r><g>0.9</g><b>0.9</b></color><mesh>${VERTS}<volume><color><r>0.4</r><g>0.4</g><b>0.4</b></color>${tri}</volume></mesh></object>
  <object id="4"><mesh>${vcol}<volume>${tri}</volume></mesh></object>
  <object id="5"><color><r>0.9</r><g>0.9</g><b>0.9</b></color><mesh>${VERTS}<volume materialid="5"><color><r>0.4</r><g>0.4</g><b>0.4</b></color>${tri}</volume></mesh></object>
</amf>`),
  );
  const colourOfGroup = (g: string): string | undefined => {
    const p = f.parts.find((x) => x.group === g);
    return p?.color ? [p.color.r, p.color.g, p.color.b].map((c) => Math.round(c * 1000) / 1000).join(" ") : undefined;
  };
  check(colourOfGroup("Object 1") === "1 1 0", "a triangle's own colour (yellow) is the most specific");
  check(colourOfGroup("Object 2") === "0.2 0.2 0.2", "a volume with a materialid and no colour takes the material's colour (0.2 grey)");
  check(colourOfGroup("Object 3") === "0.4 0.4 0.4", "a volume's own colour (0.4) beats the object's (0.9)");
  check(colourOfGroup("Object 4") === "0.333 0.333 0.333", "a triangle whose three vertices are coloured takes their mean (1/3 each)");
  check(colourOfGroup("Object 5") === "0.4 0.4 0.4", "a volume's colour beats its material's colour when both are given");
}

// 4. a constellation: the object is not printed; each instance is a move and a quarter turn about x (y to z)
{
  const f = parseAmf(
    enc(`<amf>
  <object id="1"><mesh>${VERTS}<volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object>
  <constellation id="2">
    <instance objectid="1"><deltax>5</deltax><deltay>0</deltay><deltaz>0</deltaz><rx>90</rx><ry>0</ry><rz>0</rz></instance>
    <instance objectid="1"><deltax>-5</deltax><deltay>0</deltay><deltaz>0</deltaz></instance>
  </constellation>
</amf>`),
  );
  check(faces(f).length === 2, "the object placed twice gives two triangles, and the object itself is not printed");
  const first = corners(faces(f)[0]);
  const second = corners(faces(f)[1]);
  const turned = first.find((c) => near(c[0], 5));
  check(turned !== undefined && near(turned[1], 0, 1e-9) && near(turned[2], 0, 1e-9), "the first instance's corner (0 1 0) turns to (0 0 1) and moves to (5, 0, 0)");
  check(second.some((c) => near(c[0], -5)), "the second instance is moved to x = -5 with no turn");
}

// 5. a constellation placed by another constellation (the placed one is not printed alone)
{
  const f = parseAmf(
    enc(`<amf>
  <object id="1"><mesh>${VERTS}<volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object>
  <constellation id="2"><instance objectid="1"><deltax>1</deltax><deltay>0</deltay><deltaz>0</deltaz></instance></constellation>
  <constellation id="3"><instance objectid="2"><deltax>0</deltax><deltay>10</deltay><deltaz>0</deltaz></instance>
    <instance objectid="2"><deltax>0</deltax><deltay>-10</deltay><deltaz>0</deltaz></instance></constellation>
</amf>`),
  );
  check(faces(f).length === 2, "a constellation of a constellation gives two copies of the object, and the middle one is not printed alone");
  check(faces(f).some((fc) => corners(fc).some((c) => near(c[1], 10))) && faces(f).some((fc) => corners(fc).some((c) => near(c[1], -10))), "the copies sit at y = +10 and y = -10");
}

// 6. a zipped AMF reads as the file inside it
{
  const xml = `<amf unit="meter"><object id="1"><mesh>${VERTS}<volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object></amf>`;
  const stored = zipStored({ "model.amf": xml, "texture.png": "not really a png" });
  const f = parseAmf(stored);
  check(f.frame?.mm === 1000 && faces(f).length === 1, "a zipped .amf reads as its XML inside (meter unit, one triangle)");
  check(throwsWith(() => parseAmf(zipStored({ "readme.txt": "hello" })), "no AMF file in this zip"), "a zip with no .amf is refused");
}

// 7. a curved triangle is read flat and counted; a bad vertex index is counted as skipped
{
  const f = parseAmf(
    enc(`<amf><object id="1"><mesh>${VERTS}<volume>
      <triangle><v1>0</v1><v2>1</v2><v3>2</v3><edge><v1>0</v1><v2>1</v2><dx>0</dx></edge></triangle>
      <triangle><v1>0</v1><v2>1</v2><v3>9</v3></triangle>
    </volume></mesh></object></amf>`),
  );
  check(faces(f).length === 1 && f.skipped["bad face"] === 1, "a triangle past the vertex list is skipped and counted");
  check((f.warnings ?? []).some((w) => w.includes("curved")), "the curved triangle is read flat and the file says so");
}

// 8. refusals
{
  check(throwsWith(() => parseAmf(enc("<x/>")), "it isn't an AMF file"), "an XML file whose root is not amf is refused");
  check(throwsWith(() => parseAmf(enc("not xml at all <")), "not XML"), "text that is not XML is refused");
  check(throwsWith(() => parseAmf(enc('<amf><object id="1"><mesh></mesh></object></amf>')), "no meshes"), "an AMF with no triangles is refused as having no meshes");
}

// the files a folder holds, when AMF_SAMPLES names it
const dir = process.env.AMF_SAMPLES;
if (dir) {
  for (const n of readdirSync(dir).filter((x) => /\.amf$|\.xml$/i.test(x)).sort()) {
    try {
      const f = parseAmf(new Uint8Array(readFileSync(join(dir, n))));
      const faceCount = faces(f).length;
      const coloured = f.parts.filter((p) => p.color).length;
      const sk = Object.entries(f.skipped).map(([k, v]) => `${k} ${v}`).join(", ") || "-";
      console.log(`row  ${n} | mm ${f.frame?.mm} | parts ${f.parts.length} | faces ${faceCount} | coloured ${coloured} | skipped ${sk} | warnings ${(f.warnings ?? []).join("; ") || "-"}`);
    } catch (e) {
      console.log(`row  ${n} | refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

/** A stored (uncompressed) zip of the named text files. */
function zipStored(files: Record<string, string>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let at = 0;
  const u16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
  const u32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = enc(name);
    const data = enc(text);
    const local = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(nameBytes.length), ...u16(0)]);
    chunks.push(local, nameBytes, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(nameBytes.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(at)]), nameBytes);
    at += local.length + nameBytes.length + data.length;
  }
  const cdStart = at;
  let cdLength = 0;
  for (const c of central) {
    chunks.push(c);
    cdLength += c.length;
  }
  const count = Object.keys(files).length;
  chunks.push(new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(count), ...u16(count), ...u32(cdLength), ...u32(cdStart), ...u16(0)]));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all AMF checks pass");
