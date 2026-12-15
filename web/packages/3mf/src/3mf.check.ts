// Checks the 3MF reader under Node. Run from web/:
//   npx tsx packages/3mf/src/3mf.check.ts
// Each package is built here, in memory, as a stored zip of XML parts: units, build transforms (a
// translation with a quarter turn), a mirrored placement (its winding put back), components placed
// twice, the production extension's p:path into a second model part, base materials and colour groups
// per object and per triangle, a texture group with its image, beams and slices counted, the units,
// and the packages that must fail. THREEMF_SAMPLES=<folder> also walks a folder of public 3MF files,
// one row per file (its unit, parts, faces, textures and what was left out).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse3mf } from "./read.ts";
import { faceCount, facesOf, facesOfMaybe, uvsOfPart, type FlatFaces } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** A stored (uncompressed) zip of the named files: text, or bytes for an image. */
function zip(files: Record<string, string | Uint8Array>): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let at = 0;
  const u16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
  const u32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const data = typeof text === "string" ? enc.encode(text) : text;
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
  chunks.push(new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(Object.keys(files).length), ...u16(Object.keys(files).length), ...u32(cdLength), ...u32(cdStart), ...u16(0)]));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

const RELS = (target: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="${target}" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;

/** A model part with the given resources and build, under the core namespace. */
const MODEL = (unit: string | null, body: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"${unit ? ` unit="${unit}"` : ""}>${body}</model>`;

/** A triangle object: vertices (0,0,0), (1,0,0), (0,1,0) and one face, with optional attributes. */
const TRI = (id: number, extra = ""): string =>
  `<object id="${id}" type="model"${extra}><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>`;

/** The package of one root model part, with any other parts. */
const pack = (root: string, extra: Record<string, string | Uint8Array> = {}): Uint8Array => zip({ "_rels/.rels": RELS("/3D/3dmodel.model"), "3D/3dmodel.model": root, ...extra });

/** Every corner of a file's parts, as x, y, z triples in part order. */
/** The z component of a triangle's normal from its corners in order (positive: it faces up). */
function normalZ(f: number[]): number {
  const ax = f[3] - f[0];
  const ay = f[4] - f[1];
  const bx = f[6] - f[0];
  const by = f[7] - f[1];
  return ax * by - ay * bx;
}

// ---- units ------------------------------------------------------------------------------------------

for (const [unit, mm] of [["inch", 25.4], ["meter", 1000], ["millimeter", 1], [null, 1]] as const) {
  const f = parse3mf(pack(MODEL(unit, `<resources>${TRI(1)}</resources><build><item objectid="1"/></build>`)));
  check(f.frame?.mm === mm && f.frame?.yUp === false, `unit ${unit ?? "(none, so millimetres)"}: frame gives ${mm} mm per unit, z up`);
  check(near(facesOf(f.parts[0])[0][3], 1), `unit ${unit ?? "(none)"}: the vertices stay in the file's units`);
}

// ---- build transform: a translation with a quarter turn about z ------------------------------------

{
  // x' = -y + 10, y' = x + 20, z' = z + 30: the point (1, 2, 3) lands at (8, 21, 33)
  const f = parse3mf(pack(MODEL("millimeter", `<resources>${TRI(1)}</resources><build><item objectid="1" transform="0 1 0 -1 0 0 0 0 1 10 20 30"/></build>`)));
  const v = facesOf(f.parts[0])[0];
  check(near(v[0], 10) && near(v[1], 20) && near(v[2], 30), "build transform: origin goes to (10, 20, 30)");
  check(near(v[3], 10) && near(v[4], 21) && near(v[5], 30), "build transform: x axis (1, 0, 0) goes to (10, 21, 30)");
  check(near(v[6], 9) && near(v[7], 20) && near(v[8], 30), "build transform: y axis (0, 1, 0) goes to (9, 20, 30)");
}

// ---- mirrored placement keeps outward winding -----------------------------------------------------

{
  const f = parse3mf(pack(MODEL("millimeter", `<resources>${TRI(1)}</resources><build><item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/></build>`)));
  const plain = parse3mf(pack(MODEL("millimeter", `<resources>${TRI(1)}</resources><build><item objectid="1"/></build>`)));
  check(normalZ(facesOf(plain.parts[0])[0]) > 0 && normalZ(facesOf(f.parts[0])[0]) > 0, "mirrored placement: the triangle still faces up, as the unmirrored one does");
}

// ---- components: object 2 placed twice inside object 1 --------------------------------------------

{
  const body = `<resources>${TRI(2)}<object id="1" type="model"><components><component objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 0"/><component objectid="2" transform="1 0 0 0 1 0 0 0 1 100 0 0"/></components></object></resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  const faces = f.parts.flatMap((p) => facesOf(p));
  check(faces.length === 2, `components: two placements give two triangles (got ${faces.length})`);
  check(faces.length === 2 && near(faces[1][0], 100), "components: the second placement is moved 100 along x");
}

// ---- production extension: p:path into a second model part, ids per part ---------------------------

{
  // the root's object 1 is a big square; the build item names object 1 of the part in /3D/Objects
  const root = MODEL(
    "millimeter",
    `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="9" y="0" z="0"/><vertex x="0" y="9" z="0"/><vertex x="9" y="9" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/><triangle v1="1" v2="3" v3="2"/></triangles></mesh></object></resources>` +
      `<build><item objectid="1" p:path="/3D/Objects/object_1.model"/></build>`,
  );
  const part = MODEL("millimeter", `<resources>${TRI(1)}</resources>`);
  const f = parse3mf(pack(root, { "3D/Objects/object_1.model": part }));
  check(f.parts.length === 1 && faceCount(f.parts[0]) === 1, "production: the build item draws object 1 of the named part (one triangle), not the root's object 1 (two)");
}

// ---- base materials and colour groups, per object and per triangle --------------------------------

{
  const body =
    `<resources>` +
    `<basematerials id="5"><base name="Red" displaycolor="#FF0000FF"/><base name="Blue" displaycolor="#0000FFFF"/></basematerials>` +
    `<m:colorgroup id="6"><m:color color="#00FF00"/><m:color color="#FFFF0080"/></m:colorgroup>` +
    `<object id="1" type="model" pid="5" pindex="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/><vertex x="1" y="1" z="0"/></vertices>` +
    `<triangles><triangle v1="0" v2="1" v3="2"/><triangle v1="1" v2="3" v3="2" pid="6" p1="1"/></triangles></mesh></object>` +
    `</resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  const byName = f.parts;
  const blue = byName.find((p) => p.color && near(p.color.b, 1) && near(p.color.r, 0));
  check(byName.length === 2, `colours: one object with two colours gives two parts (got ${byName.length})`);
  check(!!blue && faceCount(blue) === 1, "colours: the object's default colour (pindex 1, blue) is on its triangle with no colour of its own");
  const yellow = byName.find((p) => p.color && near(p.color.r, 1) && near(p.color.g, 1) && near(p.color.b, 0));
  check(!!yellow && near(yellow.opacity ?? 1, 128 / 255, 1e-3), "colours: a triangle's own colour group entry (#FFFF0080) gives yellow at about half opacity");
  check(new Set(byName.map((p) => p.name)).size === byName.length, "colours: an object split into colours gives its parts different names");
}

// ---- support objects are left out ---------------------------------------------------------------

{
  const body = `<resources>${TRI(1)}<object id="2" type="support"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="5" y="0" z="0"/><vertex x="0" y="5" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/><item objectid="2"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  check(f.skipped.support === 1, `support: a support object is left out and counted (skipped ${JSON.stringify(f.skipped)})`);
  check(f.parts.flatMap((p) => facesOf(p)).length === 1, "support: only the model's one triangle is drawn");
  check(f.parts.every((p) => p.group !== undefined), "support: with two build items the parts are grouped under the item's name");
}

// ---- a cycle and a bad face are skipped, not thrown --------------------------------------------------

{
  const body = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="0" v3="2"/><triangle v1="0" v2="1" v3="9"/></triangles></mesh><components><component objectid="1"/></components></object></resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  check(f.parts.flatMap((p) => facesOf(p)).length === 1, "bad faces: a repeated corner and an index out of range are left out (one face kept)");
  check((f.skipped["bad face"] ?? 0) === 2 && (f.skipped.component ?? 0) === 1, `bad faces and a self-component are counted (skipped ${JSON.stringify(f.skipped)})`);
}


// ---- textures: a texture group's image and tex2coord, placed on the triangle, mirrored too ----------

/** A PNG's signature and a little more: enough for the reader to know the type, not a picture. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

{
  // the image is /3D/Textures/a.png; the group gives each corner's (u, v), and p1, p2, p3 pick them
  const resources =
    `<resources><m:texture2d id="2" path="/3D/Textures/a.png" contenttype="image/png"/>` +
    `<m:texture2dgroup id="3" texid="2"><m:tex2coord u="0" v="0"/><m:tex2coord u="1" v="0"/><m:tex2coord u="0" v="1"/></m:texture2dgroup>` +
    `<object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>` +
    `<triangles><triangle v1="0" v2="1" v3="2" pid="3" p1="0" p2="1" p3="2"/></triangles></mesh></object></resources>`;
  const f = parse3mf(pack(MODEL("millimeter", `${resources}<build><item objectid="1"/></build>`), { "3D/Textures/a.png": PNG }));
  const part = f.parts[0];
  check(f.textures?.length === 1 && f.textures[0].mime === "image/png", "texture: the package's PNG comes in as the one texture, typed as PNG");
  check(part?.texture === 0 && uvsOfPart(part)?.[0]?.join(",") === "0,0,1,0,0,1", `texture: the triangle takes its corners' (u, v) in order (got ${uvsOfPart(part)?.[0]?.join(",")})`);
  check(part !== undefined && part.color === undefined, "texture: a textured part has no colour of its own");
  check(near(facesOfMaybe(part)[0][3] ?? NaN, 1), "texture: the faces stay where the vertices put them");
}
{
  // mirrored: the winding is put back, so the coordinates go back with their corners
  const resources =
    `<resources><m:texture2d id="2" path="/3D/Textures/a.png" contenttype="image/png"/>` +
    `<m:texture2dgroup id="3" texid="2"><m:tex2coord u="0" v="0"/><m:tex2coord u="1" v="0"/><m:tex2coord u="0" v="1"/></m:texture2dgroup>` +
    `<object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>` +
    `<triangles><triangle v1="0" v2="1" v3="2" pid="3" p1="0" p2="1" p3="2"/></triangles></mesh></object></resources>`;
  const f = parse3mf(pack(MODEL("millimeter", `${resources}<build><item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/></build>`), { "3D/Textures/a.png": PNG }));
  check(uvsOfPart(f.parts[0])?.[0]?.join(",") === "0,0,0,1,1,0", `texture: a mirrored placement keeps each corner with its (u, v) (got ${uvsOfPart(f.parts[0])?.[0]?.join(",")})`);
}
{
  // no image in the package: the faces are drawn plain, and that is said
  const resources =
    `<resources><m:texture2d id="2" path="/3D/Textures/missing.png" contenttype="image/png"/>` +
    `<m:texture2dgroup id="3" texid="2"><m:tex2coord u="0" v="0"/><m:tex2coord u="1" v="0"/><m:tex2coord u="0" v="1"/></m:texture2dgroup>` +
    `<object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>` +
    `<triangles><triangle v1="0" v2="1" v3="2" pid="3" p1="0" p2="1" p3="2"/></triangles></mesh></object></resources>`;
  const f = parse3mf(pack(MODEL("millimeter", `${resources}<build><item objectid="1"/></build>`)));
  check(f.parts[0]?.texture === undefined && (f.warnings ?? []).some((w) => w.includes("missing.png")), "texture: an image not in the package draws the faces plain, and the warning names it");
}

// ---- beam lattice and slices: beams as struts, balls as octahedra, slice stacks counted ------------

{
  const lattice = `<beamlattice radius="0.1"><beams><beam v1="0" v2="1"/><beam v1="1" v2="2" r1="0.2"/></beams><balls><ball vindex="0"/></balls></beamlattice>`;
  const body = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles>${lattice}</mesh></object>` +
    `<object id="2" type="model" slicestackid="7"/></resources><build><item objectid="1"/><item objectid="2"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  // a strut is 6 sides of 2 triangles and two ends of 4; a ball is 8; the lattice's default cap is a sphere, one
  // octahedron (8) per node and radius: (v0, 0.1), (v1, 0.1), (v1, 0.2) and (v2, 0.2) make four, 32 triangles
  check(f.parts.flatMap((p) => facesOf(p)).length === 1 + 2 * 20 + 4 * 8 + 8, `beams: the shell triangle, two struts, four sphere caps and a ball are drawn (${f.parts.flatMap((p) => facesOf(p)).length} triangles)`);
  check(f.skipped.beam === undefined && (f.warnings ?? []).some((w) => w.includes("2 lattice beams are drawn as six-sided struts") && w.includes("1 ball")), "beams: the struts and ball are said, not counted as left out");
  check(f.skipped["slice stack"] === 1, `slices: an object built from a slice stack with no mesh is counted (skipped ${JSON.stringify(f.skipped)})`);
}

{
  // a file that is only a beam lattice comes in as its struts, the sides facing out from the beam's axis
  const body = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/></vertices><beamlattice radius="1" cap="butt"><beams><beam v1="0" v2="1"/></beams></beamlattice></mesh></object></resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  const faces = f.parts.flatMap((p) => facesOf(p));
  check(faces.length === 20, `beams only: one strut of 20 triangles, its ends flat with cap "butt" (${faces.length})`);
  let outward = 0;
  for (const t of faces) {
    const [a, b, c] = [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)];
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    const m = [(a[0] + b[0] + c[0]) / 3 - 5, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] > 0) outward++;
  }
  check(outward === 20, `beams only: every triangle faces away from the strut's middle (${outward} of 20)`);
}

{
  // a ball is an octahedron wound outward: all eight faces point away from its centre
  const body = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/></vertices><beamlattice radius="1"><balls><ball vindex="0"/></balls></beamlattice></mesh></object></resources><build><item objectid="1"/></build>`;
  const faces = parse3mf(pack(MODEL("millimeter", body))).parts.flatMap((p) => facesOf(p));
  let out = 0;
  for (const t of faces) {
    const [a, b, c] = [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)];
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    if (n[0] * (a[0] + b[0] + c[0]) + n[1] * (a[1] + b[1] + c[1]) + n[2] * (a[2] + b[2] + c[2]) > 0) out++;
  }
  check(faces.length === 8 && out === 8, `ball: eight triangles, all facing out from the centre (${out} of ${faces.length})`);
}

{
  // a hemisphere cap on the start of a beam: four sides and a base on the far side of the end, its apex a unit out
  const body = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/></vertices><beamlattice radius="1" cap="butt"><beams><beam v1="0" v2="1" cap1="hemisphere"/></beams></beamlattice></mesh></object></resources><build><item objectid="1"/></build>`;
  const faces = parse3mf(pack(MODEL("millimeter", body))).parts.flatMap((p) => facesOf(p));
  const apex = faces.some((t) => [0, 1, 2].some((k) => near(t[3 * k], -1) && near(t[3 * k + 1], 0) && near(t[3 * k + 2], 0)));
  check(faces.length === 26 && apex, `hemisphere: a half sphere of six triangles on the start, its apex at (-1, 0, 0) (${faces.length} triangles)`);
}

{
  // two beams meeting at a node share its sphere: three nodes, three octahedra, two struts of 20 and 2 ends
  const body = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/></vertices><beamlattice radius="1"><beams><beam v1="0" v2="1"/><beam v1="0" v2="2"/></beams></beamlattice></mesh></object></resources><build><item objectid="1"/></build>`;
  const faces = parse3mf(pack(MODEL("millimeter", body))).parts.flatMap((p) => facesOf(p));
  check(faces.length === 40 + 3 * 8, `caps: a node shared by two beams gets one sphere (${faces.length} triangles, 40 struts and 3 spheres)`);
}

// ---- colour groups mixed in a multi-property group and a composite; the extensions a file needs --------

{
  // multi-properties: pids (basematerials 5 and colorgroup 6); the triangle's p1 picks the multi, whose
  // pindices pick each property's colour: the first coloured one wins, and the mix is said
  const body =
    `<resources><basematerials id="5"><base name="Red" displaycolor="#FF0000"/><base name="Blue" displaycolor="#0000FF"/></basematerials>` +
    `<m:colorgroup id="6"><m:color color="#00FF00"/><m:color color="#FFFF00"/></m:colorgroup>` +
    `<m:multiproperties id="7" pids="5 6"><m:multi pindices="1 0"/></m:multiproperties>` +
    `<m:compositematerials id="8" matid="5" matindices="0 1"><m:composite values="0.2 0.8"/><m:composite values="0.5 0.5"/></m:compositematerials>` +
    `<object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/><vertex x="1" y="1" z="0"/></vertices>` +
    `<triangles><triangle v1="0" v2="1" v3="2" pid="7" p1="0"/><triangle v1="1" v2="3" v3="2" pid="8" p1="0"/></triangles></mesh></object></resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  const blue = f.parts.find((p) => p.color && near(p.color.b, 1) && near(p.color.r, 0));
  check(!!blue && faceCount(blue) === 2, `multi-properties and composites: the largest share (blue) and the first colour of the multi (blue) are read (got ${f.parts.map((p) => JSON.stringify(p.color)).join(" ")})`);
}
{
  // the multi with a green (colorgroup) first and blue second: both coloured, so the mix is said
  const body =
    `<resources><basematerials id="5"><base name="Red" displaycolor="#FF0000"/><base name="Blue" displaycolor="#0000FF"/></basematerials>` +
    `<m:colorgroup id="6"><m:color color="#00FF00"/></m:colorgroup>` +
    `<m:multiproperties id="7" pids="6 5"><m:multi pindices="0 1"/></m:multiproperties>` +
    `<object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>` +
    `<triangles><triangle v1="0" v2="1" v3="2" pid="7" p1="0"/></triangles></mesh></object></resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  check(f.parts[0]?.color?.g === 1 && (f.warnings ?? []).some((w) => w.includes("mixes")), "multi-properties: a triangle that mixes two colours is drawn in its first and the mix is said");
}
{
  const f = parse3mf(pack(MODEL("millimeter", `<resources>${TRI(1)}</resources><build><item objectid="1"/></build>`).replace("<model ", '<model requiredextensions="b s" ')));
  check((f.warnings ?? []).some((w) => w.includes("beam lattice")) && (f.warnings ?? []).some((w) => w.includes("slice")), "required extensions: a file that needs beam lattice and slices says so");
}
check(throwsWith(() => parse3mf(pack(MODEL("millimeter", `<resources>${TRI(1)}</resources><build><item objectid="1"/></build>`).replace("<model ", '<model requiredextensions="sc" '))), "secure content"), "required extensions: secure content is refused with the reason");

// ---- an unknown unit is said, and taken as millimetres ------------------------------------------------

{
  const f = parse3mf(pack(MODEL("furlong", `<resources>${TRI(1)}</resources><build><item objectid="1"/></build>`)));
  check(f.frame?.mm === 1 && (f.warnings ?? []).some((w) => w.includes("furlong")), "unit: an unknown unit name is taken as millimetres and the warning names it");
}

// ---- failures ------------------------------------------------------------------------------------

check(throwsWith(() => parse3mf(zip({ "readme.txt": "hello" })), "not a 3MF file (no 3D model part in the package)"), "no model part: the package says so");
check(throwsWith(() => parse3mf(new TextEncoder().encode("not a zip")), "not a 3MF file"), "not a zip: refused as not a 3MF file");
check(throwsWith(() => parse3mf(pack(MODEL("millimeter", `<resources></resources>`))), "no meshes in this 3MF file"), "an empty model: no meshes");
{
  const support = `<object id="1" type="support"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="5" y="0" z="0"/><vertex x="0" y="5" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>`;
  check(throwsWith(() => parse3mf(pack(MODEL("millimeter", `<resources>${support}</resources><build><item objectid="1"/></build>`))), "no meshes in this 3MF file"), "only support objects: no meshes");
}
{
  // the fallback model part name when _rels/.rels is missing
  const f = parse3mf(zip({ "3D/3dmodel.model": MODEL("millimeter", `<resources>${TRI(1)}</resources><build><item objectid="1"/></build>`) }));
  check(f.parts.length === 1, "no _rels/.rels: the model part at 3D/3dmodel.model is read");
}

// ---- representation and clipping meshes; per-corner colours: the mean when they differ ----------------

{
  // object 1 is a lattice that its representation mesh (object 2, one triangle) stands for: only the triangle is drawn
  const body = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/></vertices><beamlattice radius="1" representationmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice></mesh></object>${TRI(2)}</resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  check(f.parts.flatMap((p) => facesOf(p)).length === 1, `representation: a lattice drawn from its representation mesh gives that mesh's triangle, not its beams (${f.parts.flatMap((p) => facesOf(p)).length})`);
  check((f.warnings ?? []).some((w) => w.includes("representation mesh")), "representation: the lattice drawn from its representation mesh is said");
}

// ---- beam lattice clipping: the struts, caps and balls are cut at the clipping mesh's surface, and the inside or the outside is kept ----

/** A closed cube of half-width h about c (outward faces, whatever their order), with the triangle `omit` left out (-1 for none). */
function CUBE(h: number, c: [number, number, number], omit = -1, pid: string | null = null): string {
  const corner = (i: number): [number, number, number] => [c[0] + (i & 1 ? h : -h), c[1] + (i & 2 ? h : -h), c[2] + (i & 4 ? h : -h)];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const faces: [number, number, number][] = [];
  for (const [a, b, cc, d] of quads) {
    for (const f of [[a, b, cc], [a, cc, d]] as [number, number, number][]) {
      const [p, q, r] = f.map(corner) as [number, number, number][];
      const n = [(q[1] - p[1]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[1] - p[1]), (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]), (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])];
      const mid = [(p[0] + q[0] + r[0]) / 3 - c[0], (p[1] + q[1] + r[1]) / 3 - c[1], (p[2] + q[2] + r[2]) / 3 - c[2]];
      faces.push(n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] >= 0 ? f : [f[0], f[2], f[1]]);
    }
  }
  const verts = Array.from({ length: 8 }, (_, i) => `<vertex x="${corner(i)[0]}" y="${corner(i)[1]}" z="${corner(i)[2]}"/>`).join("");
  const tris = faces.filter((_, k) => k !== omit).map(([a, b, cc]) => `<triangle v1="${a}" v2="${b}" v3="${cc}"/>`).join("");
  return `<object id="2" type="model"${pid ? ` pid="${pid}"` : ""}><mesh><vertices>${verts}</vertices><triangles>${tris}</triangles></mesh></object>`;
}

/** A lattice object 1 with the given vertices and lattice XML, the cube (object 2) and the build item (with a transform, if given). */
function scene(verts: [number, number, number][], lattice: string, cube = CUBE(1, [0, 0, 0]), transform = "", latticePid = "", resources = ""): Uint8Array {
  const v = verts.map((p) => `<vertex x="${p[0]}" y="${p[1]}" z="${p[2]}"/>`).join("");
  const body = `<resources>${resources}${cube}<object id="1" type="model"${latticePid}><mesh><vertices>${v}</vertices>${lattice}</mesh></object></resources><build><item objectid="1"${transform ? ` transform="${transform}"` : ""}/></build>`;
  return pack(MODEL("millimeter", body));
}

/** The triangles' corners of a parsed file, as points. */
function cornersOf(f: { parts: FlatFaces[] }): [number, number, number][] {
  return f.parts.flatMap((p) => facesOf(p).flatMap((t) => [0, 1, 2].map((k): [number, number, number] => [t[3 * k], t[3 * k + 1], t[3 * k + 2]])));
}

/** The signed volume of a parsed file's triangles (positive when they face outward and enclose a solid). */
function volumeOf(f: { parts: FlatFaces[] }): number {
  let v = 0;
  for (const p of f.parts)
    for (const t of facesOf(p)) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = t;
      v += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
    }
  return v;
}

/** The volume of a hexagonal frustum of height h whose ends are regular hexagons of circumradius r0 and r1 (the struts' sides). */
const hexFrustum = (r0: number, r1: number, h: number): number => ((3 * Math.sqrt(3)) / 2) * (h / 3) * (r0 * r0 + r0 * r1 + r1 * r1);

/** The distance from p to the line through a and b. */
function distToLine(p: [number, number, number], a: [number, number, number], b: [number, number, number]): number {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(d[0], d[1], d[2]);
  const q = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const along = (q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / l;
  return Math.sqrt(Math.max(0, q[0] * q[0] + q[1] * q[1] + q[2] * q[2] - along * along));
}

const modelFaces = (f: { parts: FlatFaces[] }): number => f.parts.reduce((n, p) => n + faceCount(p), 0);
const warned = (f: { warnings?: string[] }, text: string): boolean => (f.warnings ?? []).some((w) => w.includes(text));

{
  // a beam from x=-3 to x=0 (radius 0.1 at the outer end, 0.3 at the inner) crosses the cube of half-width 1 once, at x=-1.
  // Its sides are cut at the face, and the opening is closed by the face's own triangles inside the strut.
  const lat = `<beamlattice radius="1" cap="butt" clippingmode="inside" clippingmesh="2"><beams><beam v1="0" v2="1" r1="0.1" r2="0.3"/></beams></beamlattice>`;
  const f = parse3mf(scene([[-3, 0, 0], [0, 0, 0]], lat));
  // the radius at the crossing is two thirds of the way from x=-3 to x=0
  const cut = 0.1 + 0.2 * (2 / 3);
  const pts = cornersOf(f);
  check(pts.every((p) => p[0] >= -1 - 1e-6 && p[0] <= 1 + 1e-6 && Math.hypot(p[1], p[2]) <= 0.3 + 1e-6), "clip inside, crossed once: no corner lies outside the cube");
  check(pts.filter((p) => near(p[0], -1, 1e-6)).every((p) => distToLine(p, [0, 0, 0], [1, 0, 0]) <= cut + 1e-6) && pts.some((p) => near(p[0], -1, 1e-6) && near(distToLine(p, [0, 0, 0], [1, 0, 0]), cut, 1e-6)), `clip inside, crossed once: the sides reach the face at the interpolated radius (${cut.toFixed(4)}), and the opening is closed inside it`);
  check(pts.some((p) => near(p[0], -1, 1e-6) && distToLine(p, [0, 0, 0], [1, 0, 0]) < cut - 1e-3), "clip inside, crossed once: the cap is the face's own triangles inside the strut (corners inside the cut radius)");
  check(pts.filter((p) => near(p[0], 0, 1e-6)).length > 0 && pts.filter((p) => near(p[0], 0, 1e-6)).every((p) => near(distToLine(p, [0, 0, 0], [1, 0, 0]), 0.3, 1e-6)), "clip inside, crossed once: the original end at x=0 keeps its radius 0.3");
  check(near(volumeOf(f), hexFrustum(cut, 0.3, 1), 1e-6), `clip inside, crossed once: the kept part is closed and faces outward, its volume is the hexagonal frustum from x=-1 to 0 (${volumeOf(f).toFixed(6)})`);
  check(warned(f, "1 lattice is clipped by its clipping mesh: 1 beam cut, 0 beams and 0 balls dropped"), "clip inside, crossed once: the import says the beam cut");

  const out = parse3mf(scene([[-3, 0, 0], [0, 0, 0]], lat.replace('clippingmode="inside"', 'clippingmode="outside"')));
  const pts2 = cornersOf(out);
  check(pts2.every((p) => p[0] <= -1 + 1e-6), "clip outside, crossed once: every corner of the part outside the cube lies at x <= -1");
  check(near(volumeOf(out), hexFrustum(0.1, cut, 2), 1e-6), `clip outside, crossed once: the outside part is closed, and its volume is the frustum from x=-3 to -1 (${volumeOf(out).toFixed(6)})`);
  check(pts2.some((p) => near(p[0], -3, 1e-6) && near(distToLine(p, [0, 0, 0], [1, 0, 0]), 0.1, 1e-6)), "clip outside, crossed once: the original end at x=-3 keeps its own radius 0.1");
}

{
  // a beam through the cube, from x=-3 to x=3 with radius 0.2: it crosses twice, so the inside is one strut and the outside two
  const lat = `<beamlattice radius="0.2" cap="butt" clippingmode="inside" clippingmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice>`;
  const inside = parse3mf(scene([[-3, 0, 0], [3, 0, 0]], lat));
  check(cornersOf(inside).every((p) => p[0] >= -1 - 1e-6 && p[0] <= 1 + 1e-6) && near(volumeOf(inside), hexFrustum(0.2, 0.2, 2), 1e-6), `clip inside, crossed twice: one strut between x=-1 and x=1, closed (volume ${volumeOf(inside).toFixed(6)})`);
  const outside = parse3mf(scene([[-3, 0, 0], [3, 0, 0]], lat.replace('"inside"', '"outside"')));
  check(cornersOf(outside).every((p) => p[0] <= -1 + 1e-6 || p[0] >= 1 - 1e-6) && near(volumeOf(outside), 2 * hexFrustum(0.2, 0.2, 2), 1e-6), "clip outside, crossed twice: two closed struts, beyond each face");
  check(warned(outside, "1 beam cut, 0 beams and 0 balls dropped"), "clip outside, crossed twice: one beam cut, none dropped");
}

{
  // a beam wholly inside, and one wholly outside: each kept by its own mode, whole, with its own caps
  const lat = (a: string) => `<beamlattice radius="0.1" cap="butt" clippingmode="${a}" clippingmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice>`;
  check(modelFaces(parse3mf(scene([[-0.5, 0, 0], [0.5, 0, 0]], lat("inside")))) === 20, "clip inside, a beam wholly inside: kept whole (20 triangles)");
  check(throwsWith(() => parse3mf(scene([[-0.5, 0, 0], [0.5, 0, 0]], lat("outside"))), "nothing is left"), "clip outside, a beam wholly inside: dropped, and with nothing else left the import says so");
  check(modelFaces(parse3mf(scene([[3, 0, 0], [5, 0, 0]], lat("outside")))) === 20, "clip outside, a beam wholly outside: kept whole (20 triangles)");
  check(throwsWith(() => parse3mf(scene([[3, 0, 0], [5, 0, 0]], lat("inside"))), "nothing is left"), "clip inside, a beam wholly outside: dropped, and said");
  const two = parse3mf(scene([[-0.5, 0, 0], [0.5, 0, 0], [3, 0, 0], [5, 0, 0]], `<beamlattice radius="0.1" cap="butt" clippingmode="outside" clippingmesh="2"><beams><beam v1="0" v2="1"/><beam v1="2" v2="3"/></beams></beamlattice>`));
  check(modelFaces(two) === 20 && warned(two, "1 beam and 0 balls dropped"), `clip outside, one beam inside and one outside: the inside one is dropped and said (${modelFaces(two)} triangles)`);
}

{
  // balls: a ball whose centre is inside is kept whole and the one outside dropped, eight triangles each
  const balls = `<beamlattice radius="0.1" clippingmode="inside" clippingmesh="2"><balls><ball vindex="0" r="0.5"/><ball vindex="1" r="0.5"/></balls></beamlattice>`;
  const f = parse3mf(scene([[0, 0, 0], [3, 0, 0]], balls));
  check(modelFaces(f) === 8, `clip inside, balls: the ball whose centre is inside is kept and the other dropped (${modelFaces(f)} triangles)`);
  check(warned(f, "0 beams and 1 ball dropped"), "clip inside, balls: the dropped ball is said");
  check(modelFaces(parse3mf(scene([[0, 0, 0], [3, 0, 0]], balls.replace('"inside"', '"outside"')))) === 8, "clip outside, balls: the ball whose centre is outside is kept");
}

{
  // a ball straddling the face x=1: its half inside is kept and closed by the face, nothing is dropped whole
  const ball = (a: string) => `<beamlattice radius="0.1" clippingmode="${a}" clippingmesh="2"><balls><ball vindex="0" r="0.5"/></balls></beamlattice>`;
  const inside = parse3mf(scene([[0.9, 0, 0]], ball("inside")));
  const pts = cornersOf(inside);
  check(pts.length > 0 && pts.every((p) => p[0] <= 1 + 1e-6) && pts.some((p) => near(p[0], 1, 1e-6)), "clip inside, a ball straddling the face: the part at x <= 1 is kept, closed on the face");
  check(!warned(inside, "1 ball dropped"), "clip inside, a ball straddling the face: it is cut, not dropped whole");
  const outside = parse3mf(scene([[0.9, 0, 0]], ball("outside")));
  check(cornersOf(outside).every((p) => p[0] >= 1 - 1e-6), "clip outside, a ball straddling the face: the part at x >= 1 is kept");
}

{
  // clippingmode none: the beam is drawn whole, through the cube, and nothing is said about clipping
  const lat = `<beamlattice radius="1" cap="butt" clippingmode="none" clippingmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice>`;
  const f = parse3mf(scene([[-3, 0, 0], [0, 0, 0]], lat));
  check(modelFaces(f) === 20 && !(f.warnings ?? []).some((w) => w.includes("clipped")), "clip none: the beam crossing the cube is drawn whole, with no clipping said");
}

{
  // the older attribute name, clipping="inside", clips the same way
  const lat = `<beamlattice radius="1" cap="butt" clipping="inside" clippingmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice>`;
  const f = parse3mf(scene([[-3, 0, 0], [0, 0, 0]], lat));
  const modern = parse3mf(scene([[-3, 0, 0], [0, 0, 0]], lat.replace('clipping="inside"', 'clippingmode="inside"')));
  check(modelFaces(f) === modelFaces(modern) && near(volumeOf(f), volumeOf(modern), 1e-9) && warned(f, "clipped by its clipping mesh"), `clip older name: clipping="inside" cuts the beam as clippingmode does (${modelFaces(f)} triangles)`);
}

{
  // a clipping mesh that is not closed (one face left out) is noted and the lattice drawn whole
  const lat = `<beamlattice radius="1" cap="butt" clippingmode="inside" clippingmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice>`;
  const f = parse3mf(scene([[-3, 0, 0], [0, 0, 0]], lat, CUBE(1, [0, 0, 0], 3)));
  check(modelFaces(f) === 20 && warned(f, "drawn whole, not clipped: its clipping mesh is not closed"), "clip open mesh: a cube with a face missing is noted and the lattice drawn whole");
  const single = parse3mf(scene([[-3, 0, 0], [0, 0, 0]], lat.replace("clippingmesh=\"2\"", "clippingmesh=\"2\""), TRI(2)));
  check(modelFaces(single) === 20 && warned(single, "not closed"), "clip open mesh: a single triangle as the clipping mesh is noted and the lattice drawn whole");
  check(modelFaces(parse3mf(scene([[-3, 0, 0], [0, 0, 0]], lat.replace('clippingmesh="2"', ""), CUBE(1, [0, 0, 0])))) === 20, "clip with no clipping mesh named: drawn whole (20 triangles)");
}

{
  // a beam whose axis lies in the cube's face: the half inside the cube is kept by inside, the half outside by outside
  const lat = (a: string) => `<beamlattice radius="0.1" cap="butt" clippingmode="${a}" clippingmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice>`;
  const inside = parse3mf(scene([[-1, -0.5, -0.5], [-1, 0.5, -0.5]], lat("inside")));
  check(cornersOf(inside).every((p) => p[0] >= -1 - 1e-6) && cornersOf(inside).some((p) => near(p[0], -1, 1e-6)), "clip on the surface: a beam lying in the face is cut in half, the half inside kept");
  const outside = parse3mf(scene([[-1, -0.5, -0.5], [-1, 0.5, -0.5]], lat("outside")));
  check(cornersOf(outside).every((p) => p[0] <= -1 + 1e-6) && cornersOf(outside).some((p) => near(p[0], -1, 1e-6)), "clip on the surface: the half outside kept by outside");
}

{
  // a beam through an edge of the cube (from (-2,-2,0) to the centre): it meets the edge once, so one strut is kept inside
  const lat = `<beamlattice radius="0.1" cap="butt" clippingmode="inside" clippingmesh="2"><beams><beam v1="0" v2="1" r1="0.1" r2="0.3"/></beams></beamlattice>`;
  const f = parse3mf(scene([[-2, -2, 0], [0, 0, 0]], lat));
  check(modelFaces(f) > 0 && cornersOf(f).every((p) => Math.abs(p[0]) <= 1 + 1e-6 && Math.abs(p[1]) <= 1 + 1e-6 && Math.abs(p[2]) <= 1 + 1e-6), `clip through an edge: every corner lies inside the cube (${modelFaces(f)} triangles)`);
}

{
  // the cut faces take the colour of the clipping mesh: red cube, blue lattice. Only the cube's own caps are red.
  const colours = `<basematerials id="5"><base name="red" displaycolor="#FF0000"/><base name="blue" displaycolor="#0000FF"/></basematerials>`;
  const lat = `<beamlattice radius="1" cap="butt" clippingmode="inside" clippingmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice>`;
  const f = parse3mf(scene([[-3, 0, 0], [0, 0, 0]], lat, CUBE(1, [0, 0, 0], -1, "5"), "", ' pid="5" pindex="1"', colours));
  const red = f.parts.find((p) => p.color && p.color.r === 1 && p.color.b === 0);
  const blue = f.parts.find((p) => p.color && p.color.b === 1 && p.color.r === 0);
  const redFaces = facesOfMaybe(red) ?? [];
  check(redFaces.length > 0 && redFaces.every((t) => [0, 1, 2].every((k) => near(t[3 * k], -1, 1e-6))), `clip colours: the cut face is the clipping cube's red, all at x=-1 (${redFaces.length} triangles)`);
  check((facesOfMaybe(blue).length ?? 0) > 0 && (facesOfMaybe(blue) ?? []).every((t) => [0, 1, 2].every((k) => t[3 * k] >= -1 - 1e-6)), `clip colours: the rest of the strut is the lattice's blue (${facesOfMaybe(blue).length} triangles)`);
}

{
  // the lattice is clipped in its own frame: placed by a build item moved 10 along x, the cut lands at x=9
  const lat = `<beamlattice radius="1" cap="butt" clippingmode="inside" clippingmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice>`;
  const f = parse3mf(scene([[-3, 0, 0], [0, 0, 0]], lat, CUBE(1, [0, 0, 0]), "1 0 0 0 1 0 0 0 1 10 0 0"));
  const pts = cornersOf(f);
  check(pts.every((p) => p[0] >= 9 - 1e-6 && p[0] <= 11 + 1e-6) && pts.some((p) => near(p[0], 9, 1e-6)), "clip placed: the cube and the lattice move together, the cut lands at x=9 (the lattice's own frame)");
}

{
  // a lattice of a whole cube's edge length: beams between points that are all inside stay whole (the cube is convex)
  const lat = `<beamlattice radius="0.1" cap="butt" clippingmode="inside" clippingmesh="2"><beams><beam v1="0" v2="1"/><beam v1="1" v2="2"/></beams></beamlattice>`;
  const f = parse3mf(scene([[-0.5, -0.5, 0], [0.5, 0.5, 0], [0.9, 0.2, -0.9]], lat));
  check(modelFaces(f) === 40, `clip inside, every end inside: no beam cut (${modelFaces(f)} triangles)`);
}

{
  // minlength: a beam shorter than the lattice's minlength is ignored (a MUST); the longer one is drawn
  const lat = `<beamlattice radius="0.1" cap="butt" minlength="1"><beams><beam v1="0" v2="1"/><beam v1="2" v2="3"/></beams></beamlattice>`;
  const f = parse3mf(scene([[0, 0, 0], [0.5, 0, 0], [3, 0, 0], [5, 0, 0]], lat));
  check(modelFaces(f) === 20 && warned(f, "1 lattice beam is shorter than the lattice's minlength and ignored"), `minlength: the beam of length 0.5 is ignored, the one of length 2 drawn (${modelFaces(f)} triangles)`);
}

{
  // ballmode mixed: a ball at each beam end whose vertex has a ball element; ballmode all: a ball at every beam end
  const beam = `<beams><beam v1="0" v2="1"/></beams>`;
  const mixed = parse3mf(scene([[0, 0, 0], [2, 0, 0]], `<beamlattice radius="0.1" cap="butt" ballmode="mixed" ballradius="0.25">${beam}<balls><ball vindex="0"/></balls></beamlattice>`));
  check(modelFaces(mixed) === 28, `ballmode mixed: the beam and the ball at the end with a ball element, none at the other end (${modelFaces(mixed)} triangles)`);
  const mixedNone = parse3mf(scene([[0, 0, 0], [2, 0, 0]], `<beamlattice radius="0.1" cap="butt" ballmode="mixed" ballradius="0.25">${beam}</beamlattice>`));
  check(modelFaces(mixedNone) === 20, `ballmode mixed: with no ball element, the beam alone (${modelFaces(mixedNone)} triangles)`);
  const every = parse3mf(scene([[0, 0, 0], [2, 0, 0]], `<beamlattice radius="0.1" cap="butt" ballmode="all" ballradius="0.25">${beam}</beamlattice>`));
  check(modelFaces(every) === 36 && cornersOf(every).some((p) => near(p[0], -0.25, 1e-6)) && cornersOf(every).some((p) => near(p[0], 2.25, 1e-6)), `ballmode all: a ball of ballradius at both beam ends (${modelFaces(every)} triangles)`);
  const allR = parse3mf(scene([[0, 0, 0], [2, 0, 0]], `<beamlattice radius="0.1" cap="butt" ballmode="all" ballradius="0.25">${beam}<balls><ball vindex="0" r="0.5"/></balls></beamlattice>`));
  check(modelFaces(allR) === 36 && cornersOf(allR).some((p) => near(p[0], -0.5, 1e-6)) && cornersOf(allR).some((p) => near(p[0], 2.25, 1e-6)), "ballmode all: the ball element gives its own radius at its end, the other end takes ballradius");
}

{
  // a colour group with red and blue: a triangle whose corners take red, blue and blue is drawn in their mean
  const body = `<resources><m:colorgroup id="5"><m:color color="#FF0000"/><m:color color="#0000FF"/></m:colorgroup><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2" pid="5" p1="0" p2="1" p3="1"/></triangles></mesh></object></resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  const c = f.parts[0]?.color;
  check(!!c && near(c.r, 85 / 255, 1e-3) && near(c.b, 170 / 255, 1e-3) && c.g === 0, `gradient: corners red, blue, blue are drawn in their mean (${JSON.stringify(c)})`);
  check((f.warnings ?? []).some((w) => w.includes("changes colour")), "gradient: the triangle whose colour changes across it is said");
  const same = parse3mf(pack(MODEL("millimeter", body.replace('p2="1" p3="1"', 'p2="0" p3="0"'))));
  check(same.parts[0]?.color?.r === 1 && !(same.warnings ?? []).some((w) => w.includes("changes colour")), "gradient: a triangle whose corners share a colour is not called a gradient");
}

// ---- watertight cut joins: a cut element's edges are each used by two triangles, with the corners on the cut shared ----

/**
 * The edges used by one triangle and by more than two, vertices matched by position: two corners are one vertex when
 * they lie within `tol` of each other (a grid of cells `tol` wide, each corner matched against the cells around it).
 */
function openEdges(f: { parts: FlatFaces[] }, tol = 1e-7): { single: number; over: number } {
  const cells = new Map<string, number[]>();
  const pts: [number, number, number][] = [];
  const vertexOf = (x: number, y: number, z: number): number => {
    const cx = Math.floor(x / tol);
    const cy = Math.floor(y / tol);
    const cz = Math.floor(z / tol);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of cells.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
            const q = pts[j];
            if (Math.hypot(q[0] - x, q[1] - y, q[2] - z) <= tol) return j;
          }
    pts.push([x, y, z]);
    const k = `${cx},${cy},${cz}`;
    cells.set(k, [...(cells.get(k) ?? []), pts.length - 1]);
    return pts.length - 1;
  };
  const uses = new Map<string, number>();
  for (const p of f.parts)
    for (const t of facesOf(p)) {
      const k = [0, 1, 2].map((i) => vertexOf(t[3 * i], t[3 * i + 1], t[3 * i + 2]));
      for (let i = 0; i < 3; i++) {
        const a = k[i];
        const b = k[(i + 1) % 3];
        if (a === b) continue;
        const e = a < b ? `${a}|${b}` : `${b}|${a}`;
        uses.set(e, (uses.get(e) ?? 0) + 1);
      }
    }
  let single = 0;
  let over = 0;
  for (const n of uses.values()) {
    if (n === 1) single++;
    else if (n > 2) over++;
  }
  return { single, over };
}

{
  // a strut through the face x=-1 of the cube: its cut sides meet the closing caps along the whole cut
  const lat = `<beamlattice radius="1" cap="butt" clippingmode="inside" clippingmesh="2"><beams><beam v1="0" v2="1" r1="0.1" r2="0.3"/></beams></beamlattice>`;
  const e = openEdges(parse3mf(scene([[-3, 0, 0], [0, 0, 0]], lat)));
  check(e.single === 0 && e.over === 0, `watertight: a strut cut by a cube face has every edge used by two triangles (${e.single} used once, ${e.over} more than twice)`);
  const capped = `<beamlattice radius="0.3" clippingmode="inside" clippingmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice>`;
  const ec = openEdges(parse3mf(scene([[-3, 0, 0], [0, 0, 0]], capped)));
  check(ec.single === 0 && ec.over === 0, `watertight: a strut with sphere caps cut by a face is closed too (${ec.single} used once, ${ec.over} more than twice)`);
  const through = `<beamlattice radius="0.1" cap="butt" clippingmode="outside" clippingmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice>`;
  const et = openEdges(parse3mf(scene([[-3, 0, 0], [3, 0, 0]], through)));
  check(et.single === 0 && et.over === 0, `watertight: a strut through two faces, outside kept, is closed at both cuts (${et.single} used once, ${et.over} more than twice)`);
  // a ball straddling the face x=1 (centre 0.8, radius 0.5), kept inside
  const ball = `<beamlattice radius="0.1" clippingmode="inside" clippingmesh="2"><balls><ball vindex="0" r="0.5"/></balls></beamlattice>`;
  const eb = openEdges(parse3mf(scene([[0.8, 0, 0]], ball)));
  check(eb.single === 0 && eb.over === 0, `watertight: a ball cut by a face is closed on the face (${eb.single} used once, ${eb.over} more than twice)`);
}

// ---- public files: THREEMF_SAMPLES=<folder> walks the .3mf files under it, one row each -----------

const folder = process.env.THREEMF_SAMPLES;
if (folder) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.3mf$/i.test(n) ? [p] : [];
    });
  for (const file of walk(folder)) {
    const name = file.slice(folder.length + 1);
    try {
      const f = parse3mf(new Uint8Array(readFileSync(file)));
      const faces = f.parts.reduce((n, p) => n + faceCount(p), 0);
      const textured = f.parts.filter((p) => p.texture !== undefined).length;
      console.log(`row  ${name}: ${f.parts.length} parts, ${faces} faces, ${textured} textured parts, ${f.textures?.length ?? 0} textures, frame ${f.frame?.mm} mm, skipped ${JSON.stringify(f.skipped)}${f.warnings ? `, warnings ${JSON.stringify(f.warnings)}` : ""}`);
      // a file with a cut lattice: its edges used by one triangle (a join left open) and by more than two. Reported, not
      // checked: the public files' cut joins are not all closed yet (see the format page)
      if ((f.warnings ?? []).some((w) => w.includes("clipped by its clipping mesh"))) {
        for (const tol of [1e-7, 1e-4]) {
          const e = openEdges(f, tol);
          console.log(`open ${name}: at ${tol} of a unit, ${e.single} edges used by one triangle, ${e.over} used by more than two (the whole file, so overlapping beams can share an edge)`);
        }
      }
    } catch (e) {
      console.log(`row  ${name}: refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
if (failures) process.exit(1);
