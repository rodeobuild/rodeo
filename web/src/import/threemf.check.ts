// Checks the 3MF reader under Node. Run from web/:
//   npx tsx src/import/threemf.check.ts
// Each package is built here, in memory, as a stored zip of XML parts: units, build transforms (a
// translation with a quarter turn), a mirrored placement (its winding put back), components placed
// twice, the production extension's p:path into a second model part, base materials and colour groups
// per object and per triangle, a texture group with its image, beams and slices counted, the units,
// and the packages that must fail. THREEMF_SAMPLES=<folder> also walks a folder of public 3MF files,
// one row per file (its unit, parts, faces, textures and what was left out).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse3mf } from "./threemf.ts";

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
  check(near(f.parts[0].faces[0][3], 1), `unit ${unit ?? "(none)"}: the vertices stay in the file's units`);
}

// ---- build transform: a translation with a quarter turn about z ------------------------------------

{
  // x' = -y + 10, y' = x + 20, z' = z + 30: the point (1, 2, 3) lands at (8, 21, 33)
  const f = parse3mf(pack(MODEL("millimeter", `<resources>${TRI(1)}</resources><build><item objectid="1" transform="0 1 0 -1 0 0 0 0 1 10 20 30"/></build>`)));
  const v = f.parts[0].faces[0];
  check(near(v[0], 10) && near(v[1], 20) && near(v[2], 30), "build transform: origin goes to (10, 20, 30)");
  check(near(v[3], 10) && near(v[4], 21) && near(v[5], 30), "build transform: x axis (1, 0, 0) goes to (10, 21, 30)");
  check(near(v[6], 9) && near(v[7], 20) && near(v[8], 30), "build transform: y axis (0, 1, 0) goes to (9, 20, 30)");
}

// ---- mirrored placement keeps outward winding -----------------------------------------------------

{
  const f = parse3mf(pack(MODEL("millimeter", `<resources>${TRI(1)}</resources><build><item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/></build>`)));
  const plain = parse3mf(pack(MODEL("millimeter", `<resources>${TRI(1)}</resources><build><item objectid="1"/></build>`)));
  check(normalZ(plain.parts[0].faces[0]) > 0 && normalZ(f.parts[0].faces[0]) > 0, "mirrored placement: the triangle still faces up, as the unmirrored one does");
}

// ---- components: object 2 placed twice inside object 1 --------------------------------------------

{
  const body = `<resources>${TRI(2)}<object id="1" type="model"><components><component objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 0"/><component objectid="2" transform="1 0 0 0 1 0 0 0 1 100 0 0"/></components></object></resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  const faces = f.parts.flatMap((p) => p.faces);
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
  check(f.parts.length === 1 && f.parts[0].faces.length === 1, "production: the build item draws object 1 of the named part (one triangle), not the root's object 1 (two)");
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
  check(!!blue && blue.faces.length === 1, "colours: the object's default colour (pindex 1, blue) is on its triangle with no colour of its own");
  const yellow = byName.find((p) => p.color && near(p.color.r, 1) && near(p.color.g, 1) && near(p.color.b, 0));
  check(!!yellow && near(yellow.opacity ?? 1, 128 / 255, 1e-3), "colours: a triangle's own colour group entry (#FFFF0080) gives yellow at about half opacity");
  check(new Set(byName.map((p) => p.name)).size === byName.length, "colours: an object split into colours gives its parts different names");
}

// ---- support objects are left out ---------------------------------------------------------------

{
  const body = `<resources>${TRI(1)}<object id="2" type="support"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="5" y="0" z="0"/><vertex x="0" y="5" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/><item objectid="2"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  check(f.skipped.support === 1, `support: a support object is left out and counted (skipped ${JSON.stringify(f.skipped)})`);
  check(f.parts.flatMap((p) => p.faces).length === 1, "support: only the model's one triangle is drawn");
  check(f.parts.every((p) => p.group !== undefined), "support: with two build items the parts are grouped under the item's name");
}

// ---- a cycle and a bad face are skipped, not thrown --------------------------------------------------

{
  const body = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="0" v3="2"/><triangle v1="0" v2="1" v3="9"/></triangles></mesh><components><component objectid="1"/></components></object></resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  check(f.parts.flatMap((p) => p.faces).length === 1, "bad faces: a repeated corner and an index out of range are left out (one face kept)");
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
  check(part?.texture === 0 && part.uvs?.[0]?.join(",") === "0,0,1,0,0,1", `texture: the triangle takes its corners' (u, v) in order (got ${part?.uvs?.[0]?.join(",")})`);
  check(part !== undefined && part.color === undefined, "texture: a textured part has no colour of its own");
  check(near(part?.faces[0][3] ?? NaN, 1), "texture: the faces stay where the vertices put them");
}
{
  // mirrored: the winding is put back, so the coordinates go back with their corners
  const resources =
    `<resources><m:texture2d id="2" path="/3D/Textures/a.png" contenttype="image/png"/>` +
    `<m:texture2dgroup id="3" texid="2"><m:tex2coord u="0" v="0"/><m:tex2coord u="1" v="0"/><m:tex2coord u="0" v="1"/></m:texture2dgroup>` +
    `<object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>` +
    `<triangles><triangle v1="0" v2="1" v3="2" pid="3" p1="0" p2="1" p3="2"/></triangles></mesh></object></resources>`;
  const f = parse3mf(pack(MODEL("millimeter", `${resources}<build><item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/></build>`), { "3D/Textures/a.png": PNG }));
  check(f.parts[0]?.uvs?.[0]?.join(",") === "0,0,0,1,1,0", `texture: a mirrored placement keeps each corner with its (u, v) (got ${f.parts[0]?.uvs?.[0]?.join(",")})`);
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
  check(f.parts.flatMap((p) => p.faces).length === 1 + 2 * 20 + 4 * 8 + 8, `beams: the shell triangle, two struts, four sphere caps and a ball are drawn (${f.parts.flatMap((p) => p.faces).length} triangles)`);
  check(f.skipped.beam === undefined && (f.warnings ?? []).some((w) => w.includes("2 lattice beams are drawn as six-sided struts") && w.includes("1 ball")), "beams: the struts and ball are said, not counted as left out");
  check(f.skipped["slice stack"] === 1, `slices: an object built from a slice stack with no mesh is counted (skipped ${JSON.stringify(f.skipped)})`);
}

{
  // a file that is only a beam lattice comes in as its struts, the sides facing out from the beam's axis
  const body = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/></vertices><beamlattice radius="1" cap="butt"><beams><beam v1="0" v2="1"/></beams></beamlattice></mesh></object></resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  const faces = f.parts.flatMap((p) => p.faces);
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
  const faces = parse3mf(pack(MODEL("millimeter", body))).parts.flatMap((p) => p.faces);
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
  const faces = parse3mf(pack(MODEL("millimeter", body))).parts.flatMap((p) => p.faces);
  const apex = faces.some((t) => [0, 1, 2].some((k) => near(t[3 * k], -1) && near(t[3 * k + 1], 0) && near(t[3 * k + 2], 0)));
  check(faces.length === 26 && apex, `hemisphere: a half sphere of six triangles on the start, its apex at (-1, 0, 0) (${faces.length} triangles)`);
}

{
  // two beams meeting at a node share its sphere: three nodes, three octahedra, two struts of 20 and 2 ends
  const body = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/></vertices><beamlattice radius="1"><beams><beam v1="0" v2="1"/><beam v1="0" v2="2"/></beams></beamlattice></mesh></object></resources><build><item objectid="1"/></build>`;
  const faces = parse3mf(pack(MODEL("millimeter", body))).parts.flatMap((p) => p.faces);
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
  check(!!blue && blue.faces.length === 2, `multi-properties and composites: the largest share (blue) and the first colour of the multi (blue) are read (got ${f.parts.map((p) => JSON.stringify(p.color)).join(" ")})`);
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
  check(f.parts.flatMap((p) => p.faces).length === 1, `representation: a lattice drawn from its representation mesh gives that mesh's triangle, not its beams (${f.parts.flatMap((p) => p.faces).length})`);
  check((f.warnings ?? []).some((w) => w.includes("representation mesh")), "representation: the lattice drawn from its representation mesh is said");
}

{
  // a clipping mesh is not applied, and the import says so
  const body = `<resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/></vertices><beamlattice radius="1" clippingmode="inside" clippingmesh="2"><beams><beam v1="0" v2="1"/></beams></beamlattice></mesh></object>${TRI(2)}</resources><build><item objectid="1"/></build>`;
  const f = parse3mf(pack(MODEL("millimeter", body)));
  check((f.warnings ?? []).some((w) => w.includes("clipping mesh") && w.includes("not applied")), "clipping: a lattice clipped by a mesh is drawn whole, and the import says the clipping is not applied");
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
      const faces = f.parts.reduce((n, p) => n + p.faces.length, 0);
      const textured = f.parts.filter((p) => p.texture !== undefined).length;
      console.log(`row  ${name}: ${f.parts.length} parts, ${faces} faces, ${textured} textured parts, ${f.textures?.length ?? 0} textures, frame ${f.frame?.mm} mm, skipped ${JSON.stringify(f.skipped)}${f.warnings ? `, warnings ${JSON.stringify(f.warnings)}` : ""}`);
    } catch (e) {
      console.log(`row  ${name}: refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures === 0 ? "all checks pass" : `${failures} failed`);
if (failures) process.exit(1);
