// Checks the IFC reader under Node. Run from web/:
//   npx tsx packages/ifc/src/ifc.check.ts
//   IFC_SAMPLES=/path/to/folder npx tsx packages/ifc/src/ifc.check.ts   (also walks every .ifc in the folder)
// Built here, in code: a millimetre file (a wall with a property set, a quantity set, an opening and a
// box of 3 m × 2 m × 0.3 m), the same wall in inches (a conversion-based unit), the wall zipped (an
// IFC-ZIP) and zipped twice, an IFC-XML file (refused), a text that isn't STEP (refused), and a STEP file
// of another schema (refused). What each proves is printed beside it. With IFC_SAMPLES, each file in the
// folder prints one row: schema, length unit, storeys, parts, triangles, parts with property sets,
// openings seen, what was skipped, and whether it read or was refused.

import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { IfcAPI } from "web-ifc";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { ifcUnit, parseIfc, type IfcExtras, type IfcMeshFile, type IfcReader } from "./read.ts";
import { ifcWholeProperties } from "./ifcIdentity.ts";
import type { SpaceBoundaryRead } from "./ifcBoundaries.ts";
import type { MeshPart } from "@rodeo.build/format";
import { zipFiles } from "@rodeo.build/codecs";
import { encodePng } from "@rodeo.build/codecs";
import { isUnitTransform, textureTransformOf } from "./ifcTextures.ts";
import { inflate } from "@rodeo.build/codecs";
import { IFC2X2_READ_AS, IFC2X2_SCHEMA } from "./ifc2x2.ts";
import { faceCount, facesOf, facesOfMaybe, uvsOfPart } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The space boundary oracle (ifcBoundaries.oracle.py): ifcopenshell's reading of each IfcRelSpaceBoundary, in m². */
const ORACLE = fileURLToPath(new URL("./ifcBoundaries.oracle.py", import.meta.url));
interface OracleBoundary { rel: number; level: number; space: number | null; area_m2: number | null; reason: string | null }
/** The public files with space boundaries, collected while the folder is walked, for the table after it. */
const boundaryFiles: { name: string; path: string; boundaries: SpaceBoundaryRead[] }[] = [];

const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;

/** The model's box in metres, y up, as the reader gives it. */
/**
 * The bytes as web-ifc is given them: the header's schema name changed the way parseIfc changes it (an IFC 2x2 file read as
 * IFC 2x3, an IFC4 draft as IFC4), since web-ifc has neither schema. Any other file is returned as it is.
 */
function asWebIfc(bytes: Uint8Array): Uint8Array {
  const head = new TextDecoder().decode(bytes.subarray(0, 65536));
  const at = /FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(head);
  if (!at) return bytes;
  const declared = at[1];
  const readAs = /^IFC4RC\d+$/i.test(declared) ? "IFC4" : declared.toUpperCase() === IFC2X2_SCHEMA ? IFC2X2_READ_AS : null;
  if (!readAs) return bytes;
  // the header is ASCII, so its text offsets are byte offsets
  const start = at.index + at[0].length - 1 - declared.length;
  const out = new Uint8Array(start + readAs.length + (bytes.length - start - declared.length));
  out.set(bytes.subarray(0, start), 0);
  out.set(new TextEncoder().encode(readAs), start);
  out.set(bytes.subarray(start + declared.length), start + readAs.length);
  return out;
}

function extents(mf: MeshFile): number[] {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of mf.parts) for (const f of facesOf(p)) for (let i = 0; i < f.length; i += 3) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], f[i + k]);
    hi[k] = Math.max(hi[k], f[i + k]);
  }
  return hi.map((h, k) => h - lo[k]);
}

/** A STEP file of IFC4 with one wall: a box of x, y and depth (file units), its property sets and quantities. */
function wallFile(o: { units: "milli" | "inch" | "inchOffset"; box: [number, number, number]; thickness: number; length: number; area: number }): string {
  const units =
    o.units === "milli"
      ? `#2=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);\n#3=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);\n#4=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);\n#8=IFCUNITASSIGNMENT((#2,#3,#4));`
      : o.units === "inchOffset"
        ? `#20=IFCCONVERSIONBASEDUNITWITHOFFSET(#21,.LENGTHUNIT.,'inch',#22,#24);\n#21=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);\n#22=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.0254),#23);\n#23=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);\n#24=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.),#23);\n#3=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);\n#4=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);\n#8=IFCUNITASSIGNMENT((#20,#3,#4));`
      : `#20=IFCCONVERSIONBASEDUNIT(#21,.LENGTHUNIT.,'inch',#22);\n#21=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);\n#22=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.0254),#23);\n#23=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);\n#3=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);\n#4=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);\n#8=IFCUNITASSIGNMENT((#20,#3,#4));`;
  const [x, y, z] = o.box;
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('check.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'Check',$,$,$,$,(#7),#8);
${units}
#5=IFCCARTESIANPOINT((0.,0.,0.));
#6=IFCAXIS2PLACEMENT3D(#5,$,$);
#7=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#6,$);
#9=IFCLOCALPLACEMENT($,#6);
#10=IFCSITE('GS',$,'Site',$,$,#9,$,$,.ELEMENT.,$,$,$,$,$);
#11=IFCBUILDING('GB',$,'Building',$,$,#9,$,$,.ELEMENT.,$,$,$);
#12=IFCBUILDINGSTOREY('GST',$,'Ground',$,$,#9,$,$,.ELEMENT.,0.);
#13=IFCRELAGGREGATES('GR1',$,$,$,#1,(#10));
#14=IFCRELAGGREGATES('GR2',$,$,$,#10,(#11));
#15=IFCRELAGGREGATES('GR3',$,$,$,#11,(#12));
#16=IFCDIRECTION((0.,0.,1.));
#17=IFCAXIS2PLACEMENT3D(#5,$,$);
#50=IFCCARTESIANPOINT((0.,0.));
#51=IFCAXIS2PLACEMENT2D(#50,$);
#18=IFCRECTANGLEPROFILEDEF(.AREA.,$,#51,${x},${y});
#19=IFCEXTRUDEDAREASOLID(#18,#17,#16,${z});
#31=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#19));
#32=IFCPRODUCTDEFINITIONSHAPE($,$,(#31));
#33=IFCLOCALPLACEMENT(#9,#6);
#34=IFCWALL('GW',$,'Wall A',$,$,#33,#32,$,$);
#35=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC',$,$,$,(#34),#12);
#36=IFCOPENINGELEMENT('GO',$,'Opening',$,$,#33,$,$,.OPENING.);
#37=IFCRELVOIDSELEMENT('GV',$,$,$,#34,#36);
#40=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);
#41=IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('2HR'),$);
#42=IFCPROPERTYSINGLEVALUE('Thickness',$,IFCLENGTHMEASURE(${o.thickness}),$);
#43=IFCPROPERTYSET('GPS',$,'Pset_WallCommon',$,(#40,#41,#42));
#44=IFCRELDEFINESBYPROPERTIES('GRP',$,$,$,(#34),#43);
#45=IFCQUANTITYLENGTH('Length',$,$,${o.length},$);
#46=IFCQUANTITYAREA('NetSideArea',$,$,${o.area},$);
#47=IFCELEMENTQUANTITY('GEQ',$,'Qto_WallBaseQuantities',$,$,(#45,#46));
#48=IFCRELDEFINESBYPROPERTIES('GRQ',$,$,$,(#34),#47);
ENDSEC;
END-ISO-10303-21;
`;
}

/**
 * Two IfcProjects in one file, each with its own unit assignment: project one in metres, project two in millimetres.
 * Each holds one wall of the same size (3 m × 2 m × 0.3 m), the second one 10 m along x from the first. A file merged
 * from two models this way must draw each wall in its own project's units (ifc-lite 14566).
 */
function twoProjectsFile(): string {
  const project = (base: number, name: string, prefix: string | null, scale: number, offsetX: number): string => {
    const n = (k: number): string => `#${base + k}`;
    const length = prefix ? `IFCSIUNIT(*,.LENGTHUNIT.,.${prefix}.,.METRE.)` : `IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)`;
    return [
      `${n(1)}=IFCPROJECT('P${base}',$,'${name}',$,$,$,$,(${n(7)}),${n(8)});`,
      `${n(2)}=${length};`,
      `${n(3)}=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);`,
      `${n(4)}=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);`,
      `${n(8)}=IFCUNITASSIGNMENT((${n(2)},${n(3)},${n(4)}));`,
      `${n(5)}=IFCCARTESIANPOINT((0.,0.,0.));`,
      `${n(6)}=IFCAXIS2PLACEMENT3D(${n(5)},$,$);`,
      `${n(7)}=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,${n(6)},$);`,
      `${n(9)}=IFCLOCALPLACEMENT($,${n(6)});`,
      `${n(10)}=IFCSITE('S${base}',$,'Site',$,$,${n(9)},$,$,.ELEMENT.,$,$,$,$,$);`,
      `${n(11)}=IFCBUILDING('B${base}',$,'Building',$,$,${n(9)},$,$,.ELEMENT.,$,$,$);`,
      `${n(12)}=IFCBUILDINGSTOREY('T${base}',$,'Ground',$,$,${n(9)},$,$,.ELEMENT.,0.);`,
      `${n(13)}=IFCRELAGGREGATES('R${base}a',$,$,$,${n(1)},(${n(10)}));`,
      `${n(14)}=IFCRELAGGREGATES('R${base}b',$,$,$,${n(10)},(${n(11)}));`,
      `${n(15)}=IFCRELAGGREGATES('R${base}c',$,$,$,${n(11)},(${n(12)}));`,
      `${n(16)}=IFCDIRECTION((0.,0.,1.));`,
      `${n(17)}=IFCAXIS2PLACEMENT3D(${n(5)},$,$);`,
      `${n(50)}=IFCCARTESIANPOINT((0.,0.));`,
      `${n(51)}=IFCAXIS2PLACEMENT2D(${n(50)},$);`,
      `${n(18)}=IFCRECTANGLEPROFILEDEF(.AREA.,$,${n(51)},${3 * scale},${0.3 * scale});`,
      `${n(19)}=IFCEXTRUDEDAREASOLID(${n(18)},${n(17)},${n(16)},${2 * scale});`,
      `${n(31)}=IFCSHAPEREPRESENTATION(${n(7)},'Body','SweptSolid',(${n(19)}));`,
      `${n(32)}=IFCPRODUCTDEFINITIONSHAPE($,$,(${n(31)}));`,
      `${n(52)}=IFCCARTESIANPOINT((${offsetX},0.,0.));`,
      `${n(53)}=IFCAXIS2PLACEMENT3D(${n(52)},$,$);`,
      `${n(33)}=IFCLOCALPLACEMENT(${n(9)},${n(53)});`,
      `${n(34)}=IFCWALL('W${base}',$,'${name} wall',$,$,${n(33)},${n(32)},$,$);`,
      `${n(35)}=IFCRELCONTAINEDINSPATIALSTRUCTURE('C${base}',$,$,$,(${n(34)}),${n(12)});`,
    ].join("\n");
  };
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('two.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
${project(100, "Metre model", null, 1, 0)}
${project(300, "Milli model", "MILLI", 1000, 10000)}
ENDSEC;
END-ISO-10303-21;
`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** The pixels of a PNG written with no filters (as encodePng writes them), per row from the top: [r, g, b, a] per pixel. */
function pngRows(png: Uint8Array): number[][][] | null {
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const width = v.getUint32(16);
  const height = v.getUint32(20);
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 8 <= png.length; ) {
    const len = v.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === "IDAT") idat.push(png.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const total = idat.reduce((n, b) => n + b.length, 0);
  const z = new Uint8Array(total);
  let p = 0;
  for (const b of idat) {
    z.set(b, p);
    p += b.length;
  }
  const raw = inflate(z);
  const channels = raw.length / height === width * 4 + 1 ? 4 : 3;
  const rows: number[][][] = [];
  for (let y = 0; y < height; y++) {
    if (raw[y * (width * channels + 1)] !== 0) return null;
    const row: number[][] = [];
    for (let x = 0; x < width; x++) {
      const at = y * (width * channels + 1) + 1 + x * channels;
      row.push(channels === 4 ? [raw[at], raw[at + 1], raw[at + 2], raw[at + 3]] : [raw[at], raw[at + 1], raw[at + 2], 255]);
    }
    rows.push(row);
  }
  return rows;
}

async function main(): Promise<void> {
  // web-ifc under Node: its own API, initialised as its module does by default (ifcReader() fetches its WebAssembly in a page)
  const lib = await import("web-ifc");
  const api: IfcAPI = new lib.IfcAPI();
  await api.Init();
  const reader: IfcReader = { lib, api };

  // ---- the millimetre wall -------------------------------------------------
  const milli = enc(wallFile({ units: "milli", box: [3000, 300, 2000], thickness: 300, length: 3000, area: 6 }));
  const mf = parseIfc(milli, reader);
  const part = mf.parts[0];
  const ex = part ? (part.extras as { ifc: IfcExtras }).ifc : undefined;
  check(mf.parts.length === 1 && part.name === "Wall A", `the millimetre wall reads as one part named "Wall A" (${mf.parts.length} part(s))`);
  check(part?.tag === "IfcWall" && part?.group === "Ground", `its tag is its IFC class (${part?.tag}) and its group its storey (${part?.group})`);
  check(faceCount(part) === 12, `its box is 12 triangles (${faceCount(part)})`);
  const e = extents(mf);
  check(near(e[0], 3.0) && near(e[1], 2.0) && near(e[2], 0.3), `web-ifc applies the millimetre unit: the box is 3.0 × 2.0 × 0.3 m, y up (${e.map((v) => v.toFixed(3)).join(" × ")})`);
  check(mf.frame?.mm === 1000 && mf.frame?.yUp === true, "the file's frame is metres, y up (the geometry is already in them)");
  check(ex?.type === "IfcWall" && ex?.globalId === "GW" && ex?.name === "Wall A", `extras.ifc carries the class, GlobalId and name (${ex?.type}, ${ex?.globalId}, ${ex?.name})`);
  const cs = ex?.psets["Pset_WallCommon"] ?? [];
  const byName = (n: string) => cs.find((p) => p.name === n);
  check(byName("IsExternal")?.kind === "boolean" && byName("IsExternal")?.value === true, "Pset_WallCommon's IsExternal is a boolean true");
  check(byName("FireRating")?.kind === "text" && byName("FireRating")?.value === "2HR", "its FireRating is text 2HR");
  check(byName("Thickness")?.kind === "length" && byName("Thickness")?.value === 300, "its Thickness, a length in a millimetre file, is 300 mm");
  const qs = ex?.psets["Qto_WallBaseQuantities"] ?? [];
  check(qs.find((p) => p.name === "Length")?.value === 3000 && qs.find((p) => p.name === "Length")?.kind === "length", "Qto_WallBaseQuantities' Length is 3000 mm");
  check(qs.find((p) => p.name === "NetSideArea")?.value === 6e6 && qs.find((p) => p.name === "NetSideArea")?.kind === "area", "its NetSideArea, 6 m² in the file's area unit, is 6,000,000 mm²");
  check(mf.skipped.opening === 1, `the IfcOpeningElement is left out and counted (skipped.opening ${mf.skipped.opening})`);
  check(!mf.parts.some((p) => p.tag === "IfcOpeningElement"), "no part is an opening");

  // ---- a wall with no body web-ifc can mesh ----------------------------------
  // a wall whose only representation is a bounding box is not drawn, and is counted in skipped by its class; a wall with no
  // representation at all has no geometry to leave out, so it is not counted
  const boxed = enc(wallFile({ units: "milli", box: [3000, 300, 2000], thickness: 300, length: 3000, area: 6 }).replace(
    "#31=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#19));",
    "#31=IFCSHAPEREPRESENTATION(#7,'Box','BoundingBox',(#40));\n#40=IFCBOUNDINGBOX(#5,3000.,300.,2000.);",
  ));
  const bm = parseIfc(boxed, reader);
  check(bm.parts.length === 0 && bm.skipped["IfcWall with no body"] === 1, `a wall whose only representation is a bounding box is not drawn and counted (${bm.parts.length} parts, skipped ${JSON.stringify(bm.skipped)})`);
  const bare = enc(wallFile({ units: "milli", box: [3000, 300, 2000], thickness: 300, length: 3000, area: 6 }).replace(
    "#34=IFCWALL('GW',$,'Wall A',$,$,#33,#32,$,$);",
    "#34=IFCWALL('GW',$,'Wall A',$,$,#33,$,$,$);",
  ));
  const bw = parseIfc(bare, reader);
  check(!("IfcWall with no body" in bw.skipped), `a wall with no representation at all is not counted as left out (skipped ${JSON.stringify(bw.skipped)})`);

  // ---- representations: a product draws its Body, and a product with no Body draws what it has ----------------
  // Six walls at the origin. Each has a Body of 3000 × 200 × 2000 mm (an extruded box, a mapped copy of one, a boolean
  // difference, or the IFC2X3 identifier Facetation), and a Clearance of 3200 × 400 × 2200 mm beside it, plus a Box of
  // 3400 × 600 × 2400 mm where it says so. WN has no Body (its Box is the 3000 mm box) and WE an empty identifier: both
  // draw what they have, as before. The Body's span is 3.0 × 0.2 × 2.0 m, so the Clearance's 3.2 m would show.
  // an extruded rectangle at #id (the solid) with its profile at #id+1, 3D along z by a depth
  const solidAt = (id: number, x: number, y: number, z: number): string =>
    `#${id}=IFCEXTRUDEDAREASOLID(#${id + 1},#6,#16,${z});\n#${id + 1}=IFCRECTANGLEPROFILEDEF(.AREA.,$,#51,${x},${y});`;
  const wallsFile = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('check.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'Check',$,$,$,$,(#7),#8);
#2=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#3=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);
#8=IFCUNITASSIGNMENT((#2,#3));
#5=IFCCARTESIANPOINT((0.,0.,0.));
#6=IFCAXIS2PLACEMENT3D(#5,$,$);
#7=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#6,$);
#9=IFCLOCALPLACEMENT($,#6);
#16=IFCDIRECTION((0.,0.,1.));
#50=IFCCARTESIANPOINT((0.,0.));
#51=IFCAXIS2PLACEMENT2D(#50,$);
#60=IFCCARTESIANTRANSFORMATIONOPERATOR3D($,$,#5,$,$);
#62=IFCRECTANGLEPROFILEDEF(.AREA.,$,#51,3000.,200.);
#63=IFCEXTRUDEDAREASOLID(#62,#6,#16,2000.);
#64=IFCRECTANGLEPROFILEDEF(.AREA.,$,#51,1000.,300.);
#65=IFCEXTRUDEDAREASOLID(#64,#6,#16,500.);
#66=IFCBOOLEANRESULT(.DIFFERENCE.,#63,#65);
#67=IFCREPRESENTATIONMAP(#6,#68);
#68=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#63));
#69=IFCMAPPEDITEM(#67,#60);
${solidAt(100, 3200, 400, 2200)}
${solidAt(102, 3400, 600, 2400)}
${solidAt(104, 3000, 200, 2000)}
#110=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#63));
#111=IFCSHAPEREPRESENTATION(#7,'Clearance','SweptSolid',(#100));
#112=IFCSHAPEREPRESENTATION(#7,'Body','MappedRepresentation',(#69));
#113=IFCSHAPEREPRESENTATION(#7,'Clearance','SweptSolid',(#100));
#114=IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#66));
#115=IFCSHAPEREPRESENTATION(#7,'Clearance','SweptSolid',(#100));
#116=IFCSHAPEREPRESENTATION(#7,'Box','BoundingBox',(#102));
#117=IFCSHAPEREPRESENTATION(#7,'Facetation','SweptSolid',(#63));
#118=IFCSHAPEREPRESENTATION(#7,'Clearance','SweptSolid',(#100));
#119=IFCSHAPEREPRESENTATION(#7,'Box','SweptSolid',(#104));
#120=IFCSHAPEREPRESENTATION(#7,'','SweptSolid',(#104));
#121=IFCPRODUCTDEFINITIONSHAPE($,$,(#110,#111,#116));
#122=IFCPRODUCTDEFINITIONSHAPE($,$,(#112,#113));
#123=IFCPRODUCTDEFINITIONSHAPE($,$,(#114,#115));
#124=IFCPRODUCTDEFINITIONSHAPE($,$,(#117,#118));
#125=IFCPRODUCTDEFINITIONSHAPE($,$,(#119));
#126=IFCPRODUCTDEFINITIONSHAPE($,$,(#120));
#130=IFCWALL('WB',$,'WB',$,$,#9,#121,$,$);
#131=IFCWALL('WM',$,'WM',$,$,#9,#122,$,$);
#132=IFCWALL('WO',$,'WO',$,$,#9,#123,$,$);
#133=IFCWALL('WF',$,'WF',$,$,#9,#124,$,$);
#134=IFCWALL('WN',$,'WN',$,$,#9,#125,$,$);
#135=IFCWALL('WE',$,'WE',$,$,#9,#126,$,$);
ENDSEC;
END-ISO-10303-21;
`;
  const rd = parseIfc(enc(wallsFile), reader);
  const guidOf = (p: MeshPart): string => (p.extras as { ifc: IfcExtras }).ifc.globalId;
  const of = (g: string): MeshPart[] => rd.parts.filter((p) => guidOf(p) === g);
  const span = (ps: MeshPart[]): number[] => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const p of ps) for (const f of facesOf(p)) for (let i = 0; i < f.length; i += 3) for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], f[i + k]);
      hi[k] = Math.max(hi[k], f[i + k]);
    }
    return hi.map((h, k) => h - lo[k]).sort((a, b) => a - b);
  };
  const tris = (ps: MeshPart[]): number => ps.reduce((n, p) => n + faceCount(p), 0);
  const bodySpan = (s: number[]): boolean => near(s[0], 0.2) && near(s[1], 2.0) && near(s[2], 3.0);
  const wb = of("WB");
  check(wb.length === 1 && tris(wb) === 12 && bodySpan(span(wb)), `a wall with a Body, a Clearance and a Box draws its Body alone: 12 triangles, 0.2 × 2.0 × 3.0 m (${wb.length} part(s), ${tris(wb)} triangles, ${span(wb).map((v) => v.toFixed(3)).join(" × ")})`);
  const wm = of("WM");
  check(wm.length === 1 && tris(wm) === 12 && bodySpan(span(wm)), `a Body that is a mapped copy of a box is drawn through its mapped representation, alone (${tris(wm)} triangles, ${span(wm).map((v) => v.toFixed(3)).join(" × ")})`);
  const wo = of("WO");
  check(wo.length >= 1 && tris(wo) > 12 && bodySpan(span(wo)), `a Body that is a boolean difference is drawn through its operands, and its Clearance is not (${tris(wo)} triangles, ${span(wo).map((v) => v.toFixed(3)).join(" × ")})`);
  const wf = of("WF");
  check(wf.length === 1 && tris(wf) === 12 && bodySpan(span(wf)), `the IFC2X3 Body identifier Facetation is a body too (${tris(wf)} triangles)`);
  const wn = of("WN");
  check(wn.length === 1 && tris(wn) === 12 && near(span(wn)[2], 3.0) && near(span(wn)[0], 0.2), `a wall with no Body draws its Box, as before (${wn.length} part(s), ${tris(wn)} triangles)`);
  const we = of("WE");
  check(we.length === 1 && tris(we) === 12, `a representation with an empty identifier is drawn when the product has no Body (${tris(we)} triangles)`);

  // ---- an IFC4X3 alignment: its vertical layout and its representation curve ----
  // a vertical profile of a constant gradient (0 to 100 m at 0.002, from 150 m) and a circular arc with the gradient changing
  // from 0 to 0.002 over 100 m (its end 0.1 m above its line), and a plan curve of a clothoid of 150 m, A² = 150 × 500
  // (its heading at the end is L²/2A² = 0.15 rad, its end 150 m long)
  {
    const align = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('align.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC4X3_ADD2'));
ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'Check',$,$,$,$,$,$);
#5=IFCCARTESIANPOINT((0.,0.,0.));
#6=IFCAXIS2PLACEMENT2D(#5,$);
#7=IFCAXIS2PLACEMENT2D(#5,$);
#20=IFCALIGNMENT('GAL',$,'Built alignment',$,$,$,#37,$);
#21=IFCALIGNMENTVERTICAL('GAV',$,$,$,$,$,$);
#22=IFCRELNESTS('GN1',$,$,$,#20,(#21));
#23=IFCALIGNMENTSEGMENT('GS1',$,$,$,$,$,$,#24);
#24=IFCALIGNMENTVERTICALSEGMENT($,$,0.,100.,150.,0.,0.002,$,.CIRCULARARC.);
#25=IFCALIGNMENTSEGMENT('GS2',$,$,$,$,$,$,#26);
#26=IFCALIGNMENTVERTICALSEGMENT($,$,100.,50.,150.1,0.002,0.002,$,.CONSTANTGRADIENT.);
#27=IFCRELNESTS('GN2',$,$,$,#21,(#23,#25));
#30=IFCCARTESIANPOINT((0.,0.));
#31=IFCAXIS2PLACEMENT2D(#30,#32);
#32=IFCDIRECTION((1.,0.));
#33=IFCCLOTHOID(#31,273.861278752584);
#34=IFCCURVESEGMENT(.CONTSAMEGRADIENTSAMECURVATURE.,#31,IFCNONNEGATIVELENGTHMEASURE(0.),IFCPARAMETERVALUE(150.),#33);
#35=IFCCOMPOSITECURVE((#34),.F.);
#36=IFCSHAPEREPRESENTATION($,'Axis','Curve2D',(#35));
#37=IFCPRODUCTDEFINITIONSHAPE($,$,(#36));
ENDSEC;
END-ISO-10303-21;
`;
    const m = parseIfc(enc(align), reader);
    const al = m.alignments ?? [];
    check(al.length === 1 && al[0].name === "Built alignment", `the alignment is read with its name (${al.map((a) => a.name).join(", ")})`);
    const v = al[0]?.vertical ?? [];
    check(v.length === 2 && v[0].kind === "CIRCULARARC" && v[1].kind === "CONSTANTGRADIENT", `its two vertical segments come in order (${v.map((x) => x.kind).join(", ")})`);
    const last = (p: number[][]): number[] => p[p.length - 1];
    const near3 = (a: number[], b: number[], eps: number): boolean => Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps;
    check(v.length === 2 && near3(v[0].points[0], [0, 150000], 1e-6) && near3(last(v[0].points), [100000, 150100], 1e-6), `the arc runs from (0, 150000) mm to (100000, 150100) mm: a height of 0.1 m over its gradient change (${v[0]?.points[0]} → ${last(v[0]?.points ?? [])})`);
    check(v.length === 2 && near3(v[1].points[0], [100000, 150100], 1e-6) && near3(last(v[1].points), [150000, 150200], 1e-6), `the line from the arc's end, at its gradient, meets the arc to 1e-6 mm (${v[1]?.points[0]} → ${last(v[1]?.points ?? [])})`);
    const c = al[0]?.curves[0];
    check(c !== undefined && c.points.length > 10, `its plan composite curve (a clothoid) comes as a polyline (${c?.points.length ?? 0} points)`);
    if (c) {
      // a clothoid of length L = 150 m with A² = 150 × 500: its end is at (∫cos θ, ∫sin θ) with θ = s²/2A², which is
      // (149 662.851, 7 487.955) mm (numerical integral, and the same as the design's point in LinearPlacement-1)
      const e = last(c.points);
      check(Math.abs(e[0] - 149662.851) < 0.01 && Math.abs(e[1] - 7487.955) < 0.01, `the clothoid ends at (149662.851, 7487.955) mm, its integral (${e[0].toFixed(3)}, ${e[1].toFixed(3)})`);
    }
  }

  // ---- a record number used twice (a file that breaks the rule): one wall, the last record ----------------------
  // web-ifc gives the last record with the number (ifc-lite's ordinary loading does too); the wall must come in once, not twice
  const wallLine = "#34=IFCWALL('GW',$,'Wall A',$,$,#33,#32,$,$);";
  const twice = wallFile({ units: "milli", box: [3000, 300, 2000], thickness: 300, length: 3000, area: 6 }).replace(
    wallLine,
    `${wallLine}\n#34=IFCWALL('GW',$,'Wall B',$,$,#33,#32,$,$);`,
  );
  const dup = parseIfc(enc(twice), reader);
  check(dup.parts.length === 1 && dup.parts[0]?.name === "Wall B", `a record number used twice reads as one wall, the last record (${dup.parts.map((p) => p.name).join(", ")})`);

  // ---- the inch wall: a conversion-based unit -------------------------------
  const inch = enc(wallFile({ units: "inch", box: [120, 8, 96], thickness: 2, length: 120, area: 6 }));
  const lu = ifcUnit(reader, api.OpenModel(inch, { COORDINATE_TO_ORIGIN: false }), "LENGTHUNIT");
  check(lu?.name === "inch" && near(lu.scale, 25.4, 1e-9), `an inch file's length unit is a conversion of a metre: 25.4 mm (${lu?.name}, ${lu?.scale})`);
  const mi = parseIfc(inch, reader);
  const ei = extents(mi);
  check(near(ei[0], 3.048, 1e-6) && near(ei[1], 2.4384, 1e-6), `web-ifc applies the inch: 120 × 96 in is 3.048 × 2.4384 m (${ei[0].toFixed(4)} × ${ei[1].toFixed(4)})`);
  const ii = (mi.parts[0]?.extras as { ifc: IfcExtras }).ifc;
  check(ii.psets["Pset_WallCommon"]?.find((p) => p.name === "Thickness")?.value === 50.8, "an inch Thickness of 2 in is 50.8 mm");
  check(ii.psets["Qto_WallBaseQuantities"]?.find((p) => p.name === "Length")?.value === 3048, "an inch Length of 120 in is 3048 mm");

  // a conversion-based unit with an offset (IFC4's IfcConversionBasedUnitWithOffset) is still a scale: an inch file
  // written that way is 25.4 mm to the inch, not read as metres
  const inchOff = enc(wallFile({ units: "inchOffset", box: [120, 8, 96], thickness: 2, length: 120, area: 6 }));
  const luOff = ifcUnit(reader, api.OpenModel(inchOff, { COORDINATE_TO_ORIGIN: false }), "LENGTHUNIT");
  check(luOff?.name === "inch" && near(luOff.scale, 25.4, 1e-9), `an inch unit written WithOffset is still 25.4 mm (${luOff?.name}, ${luOff?.scale})`);
  // ---- two projects in two units: each wall in its own project's unit (ifc-lite 14566) -----------
  // web-ifc scales a file by one project's unit only; with two it gives the raw coordinates, so each element is scaled here
  const two = parseIfc(enc(twoProjectsFile()), reader);
  const wallOf = (name: string): MeshPart | undefined => two.parts.find((p) => p.name === name);
  const metreWall = wallOf("Metre model wall");
  const milliWall = wallOf("Milli model wall");
  const bounds = (p: MeshPart | undefined): number[] => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const f of p ? facesOf(p) : []) for (let i = 0; i < f.length; i += 3) for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], f[i + k]);
      hi[k] = Math.max(hi[k], f[i + k]);
    }
    return [...lo, ...hi];
  };
  const mb = bounds(metreWall);
  const sb = bounds(milliWall);
  check(near(mb[3] - mb[0], 3, 1e-6) && near(sb[3] - sb[0], 3, 1e-6), `a metre project and a millimetre project each draw a 3 m wall (${(mb[3] - mb[0]).toFixed(4)} m, ${(sb[3] - sb[0]).toFixed(4)} m)`);
  check(near(sb[0], 8.5, 1e-6) && near(sb[3], 11.5, 1e-6) && near(sb[4] - sb[1], 2, 1e-6) && near(sb[5] - sb[2], 0.3, 1e-6), `the millimetre wall sits 10 m along, its 2 m × 0.3 m section kept (x ${sb[0].toFixed(4)} to ${sb[3].toFixed(4)})`);

  // ---- containers ----------------------------------------------------------
  const zipped = parseIfc(zipFiles([["wall.ifc", milli]]), reader);
  check(zipped.parts.length === 1 && near(extents(zipped)[0], 3.0), "an IFC-ZIP with one .ifc member reads the same wall");
  let twoRefused = "";
  try {
    parseIfc(zipFiles([["a.ifc", milli], ["b.ifc", milli]]), reader);
  } catch (err) {
    twoRefused = String(err);
  }
  check(/no single \.ifc file/.test(twoRefused), `an IFC-ZIP with two .ifc members is refused (${twoRefused.replace("Error: ", "")})`);
  let xmlRefused = "";
  try {
    parseIfc(enc(`<?xml version="1.0" encoding="utf-8"?>\n<ifcXML xmlns="http://www.buildingsmart-tech.org/ifcXML/IFC4/final"><IfcProject id="i1"/></ifcXML>`), reader);
  } catch (err) {
    xmlRefused = String(err);
  }
  check(/IFC-XML/.test(xmlRefused), `IFC-XML is refused by name, not read as an empty model (${xmlRefused.replace("Error: ", "")})`);
  let textRefused = "";
  try {
    parseIfc(enc("just some text\n"), reader);
  } catch (err) {
    textRefused = String(err);
  }
  check(/isn't an IFC file/.test(textRefused), "a text that isn't STEP is refused");
  // a draft IFC4 schema (IFC4RC4) is read as IFC4, and said; a schema web-ifc doesn't know is named, not called not IFC
  const draftText = new TextDecoder().decode(milli).replace("FILE_SCHEMA(('IFC4'));", "FILE_SCHEMA(('IFC4RC4'));");
  const draft = parseIfc(enc(draftText), reader);
  check(draftText.includes("IFC4RC4") && draft.parts.length === 1 && (draft.warnings ?? []).some((w) => /IFC4RC4, a draft of IFC4/.test(w)), `a file whose header names IFC4RC4 reads as IFC4, with a note (${draft.parts.length} part(s))`);
  let unknownRefused = "";
  try {
    parseIfc(enc(draftText.replace("IFC4RC4", "IFC9")), reader);
  } catch (err) {
    unknownRefused = String(err);
  }
  check(/it is IFC9, a schema web-ifc doesn't read/.test(unknownRefused), `a schema web-ifc doesn't know is named (${unknownRefused.replace("Error: ", "")})`);
  let otherRefused = "";
  try {
    parseIfc(enc("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('x'),'2;1');\nFILE_NAME('a.stp','',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\n#1=CARTESIAN_POINT('',(0.,0.,0.));\nENDSEC;\nEND-ISO-10303-21;\n"), reader);
  } catch (err) {
    otherRefused = String(err);
  }
  check(otherRefused !== "", `a STEP file of another schema is refused (${otherRefused.replace("Error: ", "")})`);

  // ---- a scene built here: placements, types, colours, groups, units, spaces, grids, annotations ----
  // The preamble below is a project, a site, a building and a storey, with a unit block and a geometry context (ids
  // #1-#17 and #50-#51); a scene's own lines take ids from #100 up. Every value is in millimetres unless a unit says.
  const sceneText = (body: string, angle: "radian" | "degree" = "radian", mass: "kg" | "pound" = "kg"): string => `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('scene.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'Check',$,$,$,$,(#7),#8);
#2=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#3=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);
#4=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);
#31=IFCSIUNIT(*,.MASSUNIT.,.KILO.,.GRAM.);
#32=IFCCONVERSIONBASEDUNIT(#33,.MASSUNIT.,'pound',#34);
#33=IFCDIMENSIONALEXPONENTS(0,0,1,0,0,0,0);
#34=IFCMEASUREWITHUNIT(IFCMASSMEASURE(0.45359237),#31);
#35=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#36=IFCCONVERSIONBASEDUNIT(#37,.PLANEANGLEUNIT.,'DEGREE',#38);
#37=IFCDIMENSIONALEXPONENTS(0,0,0,0,0,0,0);
#38=IFCMEASUREWITHUNIT(IFCPLANEANGLEMEASURE(0.0174532925199433),#35);
#8=IFCUNITASSIGNMENT((#2,#3,#4,${angle === "degree" ? "#36" : "#35"},${mass === "pound" ? "#32" : "#31"}));
#5=IFCCARTESIANPOINT((0.,0.,0.));
#6=IFCAXIS2PLACEMENT3D(#5,$,$);
#7=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#6,$);
#9=IFCLOCALPLACEMENT($,#6);
#10=IFCSITE('GS',$,'Yard',$,$,#9,$,$,.ELEMENT.,$,$,$,$,$);
#11=IFCBUILDING('GB',$,'Hall',$,$,#9,$,$,.ELEMENT.,$,$,$);
#12=IFCBUILDINGSTOREY('GST',$,'Ground',$,$,#9,$,$,.ELEMENT.,0.);
#13=IFCRELAGGREGATES('GR1',$,$,$,#1,(#10));
#14=IFCRELAGGREGATES('GR2',$,$,$,#10,(#11));
#15=IFCRELAGGREGATES('GR3',$,$,$,#11,(#12));
#16=IFCDIRECTION((0.,0.,1.));
#17=IFCAXIS2PLACEMENT3D(#5,$,$);
#50=IFCCARTESIANPOINT((0.,0.));
#51=IFCAXIS2PLACEMENT2D(#50,$);
${body}
ENDSEC;
END-ISO-10303-21;
`;
  /** A box's product shape (an extruded rectangle, x by y by z) under the context, as its IfcProductDefinitionShape id. */
  const boxShape = (id: number, x: number, y: number, z: number): { lines: string; shape: number } =>
    ({
      lines: `#${id}=IFCRECTANGLEPROFILEDEF(.AREA.,$,#51,${x},${y});\n#${id + 1}=IFCEXTRUDEDAREASOLID(#${id},#17,#16,${z});\n#${id + 2}=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#${id + 1}));\n#${id + 3}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${id + 2}));\n`,
      shape: id + 3,
    });
  const readScene = (text: string): IfcMeshFile => parseIfc(enc(text), reader);

  // type property sets: the type's set comes with each element of the type, into the set of the same name; the element's own
  // value of a property wins over the type's, and the type's other properties are added beside it
  {
    const box = boxShape(200, 3000, 300, 2000);
    const box2 = boxShape(300, 3000, 300, 2000);
    const m = readScene(sceneText(`#100=IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('1HR'),$);
#101=IFCPROPERTYSET('GPT',$,'Pset_WallCommon',$,(#100));
#102=IFCWALLTYPE('GWT',$,'Wall type A',$,$,(#101),$,$,$,.STANDARD.);
#103=IFCLOCALPLACEMENT(#9,#6);
${box.lines}#104=IFCWALL('GW2',$,'Typed wall',$,$,#103,#${box.shape},$,$);
#105=IFCRELDEFINESBYTYPE('GRT',$,$,$,(#104),#102);
#106=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC2',$,$,$,(#104),#12);
#107=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);
#108=IFCPROPERTYSET('GPS2',$,'Pset_WallOwn',$,(#107));
#109=IFCRELDEFINESBYPROPERTIES('GRP2',$,$,$,(#104),#108);
${box2.lines}#112=IFCWALL('GW6',$,'Typed wall 2',$,$,#103,#${box2.shape},$,$);
#113=IFCRELDEFINESBYTYPE('GRT2',$,$,$,(#112),#102);
#114=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC7',$,$,$,(#112),#12);
#115=IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('2HR'),$);
#116=IFCPROPERTYSET('GPS3',$,'Pset_WallCommon',$,(#115));
#117=IFCRELDEFINESBYPROPERTIES('GRP3',$,$,$,(#112),#116);`));
    const byName = (n: string) => m.parts.find((p) => p.name === n);
    const typed = (byName("Typed wall")?.extras as { ifc: IfcExtras } | undefined)?.ifc.psets ?? {};
    const own = (byName("Typed wall 2")?.extras as { ifc: IfcExtras } | undefined)?.ifc.psets ?? {};
    check(m.parts.length === 2, `the two typed walls read as two parts (${m.parts.length})`);
    check(typed["Pset_WallCommon"]?.some((p) => p.name === "FireRating" && p.value === "1HR") === true, `the type's FireRating comes with its element, in the set of the same name (Pset_WallCommon: ${Object.keys(typed).join(", ")})`);
    check(typed["Pset_WallOwn"]?.some((p) => p.name === "IsExternal" && p.value === true) === true, "the element's own property set is kept beside the type's");
    check(own["Pset_WallCommon"]?.filter((p) => p.name === "FireRating").length === 1 && own["Pset_WallCommon"]?.some((p) => p.name === "FireRating" && p.value === "2HR") === true, "an element's own value wins over its type's (2HR, not 1HR)");
  }

  // property values Rodeo reads as text: an enumeration's chosen items, a list, a bounded value, a table's rows, and a complex
  // property's members under its name
  {
    const box = boxShape(400, 3000, 300, 2000);
    const m = readScene(sceneText(`#120=IFCPROPERTYENUMERATEDVALUE('Finish',$,(IFCLABEL('Matt'),IFCLABEL('Gloss')),$);
#121=IFCPROPERTYLISTVALUE('Materials',$,(IFCLABEL('Brick'),IFCLABEL('Mortar')),$);
#122=IFCPROPERTYBOUNDEDVALUE('Range',$,IFCLENGTHMEASURE(200.),IFCLENGTHMEASURE(100.),$,$);
#123=IFCPROPERTYTABLEVALUE('Curve',$,(IFCREAL(1.),IFCREAL(2.)),(IFCREAL(10.),IFCREAL(20.)),$,$,$,$);
#124=IFCPROPERTYSINGLEVALUE('Inner',$,IFCLABEL('x'),$);
#125=IFCCOMPLEXPROPERTY('Frame',$,'Frame',(#124,#120));
#126=IFCPROPERTYSET('GPV',$,'Pset_Values',$,(#120,#121,#122,#123,#125));
#127=IFCRELDEFINESBYPROPERTIES('GRV',$,$,$,(#404),#126);
#103=IFCLOCALPLACEMENT(#9,#6);
${box.lines}#404=IFCWALL('GW7',$,'Valued wall',$,$,#103,#${box.shape},$,$);
#405=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC8',$,$,$,(#404),#12);`));
    const ps = ((m.parts[0]?.extras as { ifc: IfcExtras } | undefined)?.ifc.psets ?? {})["Pset_Values"] ?? [];
    const v = (n: string) => ps.find((p) => p.name === n);
    check(v("Finish")?.value === "Matt, Gloss" && v("Finish")?.kind === "text", `an enumerated value reads its chosen items (${v("Finish")?.value})`);
    check(v("Materials")?.value === "Brick, Mortar", `a list value joins its items (${v("Materials")?.value})`);
    check(v("Range")?.value === "100 to 200 mm", `a bounded value reads "lower to upper unit" (${v("Range")?.value})`);
    check(v("Curve")?.value === "1 = 10; 2 = 20", `a table value reads its rows as "defining = defined" (${v("Curve")?.value})`);
    check(v("Frame.Inner")?.value === "x" && v("Frame.Finish")?.value === "Matt, Gloss", `a complex property's members are under its name (Frame.Inner ${v("Frame.Inner")?.value}, Frame.Finish ${v("Frame.Finish")?.value})`);
  }

  // an IfcIndexedColourMap: two triangles of a quad, one red and one blue, each its own part (web-ifc gives both white)
  {
    const body = `#100=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1000.,0.,0.),(1000.,1000.,0.),(0.,1000.,0.)));
#101=IFCTRIANGULATEDFACESET(#100,$,.T.,((1,2,3),(1,3,4)),$);
#102=IFCCOLOURRGBLIST(((1.,0.,0.),(0.,0.,1.)));
#103=IFCINDEXEDCOLOURMAP(#101,$,#102,(2,1));
#104=IFCSHAPEREPRESENTATION(#7,'Body','Tessellation',(#101));
#105=IFCPRODUCTDEFINITIONSHAPE($,$,(#104));
#106=IFCLOCALPLACEMENT(#9,#6);
#107=IFCBUILDINGELEMENTPROXY('GBP',$,'Quad',$,$,#106,#105,$,.NOTDEFINED.);
#108=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC3',$,$,$,(#107),#12);`;
    const m = readScene(sceneText(body));
    const colours = m.parts.map((p) => `${p.color?.r},${p.color?.g},${p.color?.b}:${faceCount(p)}`).sort();
    check(m.parts.length === 2 && colours.join(" ") === "0,0,1:1 1,0,0:1", `an IfcIndexedColourMap gives each triangle its colour: a part a colour (${colours.join(" ")})`);
    check(m.parts.every((p) => p.name === "Quad" && p.tag === "IfcBuildingElementProxy"), "the coloured parts are the element, one per colour");
  }

  // groups: an element held by the building with no storey is grouped under the building's name; one held by the site under the site's
  {
    const box = boxShape(200, 3000, 300, 2000);
    const m = readScene(sceneText(`#103=IFCLOCALPLACEMENT(#9,#6);
${box.lines}#104=IFCWALL('GW3',$,'In the hall',$,$,#103,#${box.shape},$,$);
#105=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC4',$,$,$,(#104),#11);
#110=IFCWALL('GW4',$,'In the yard',$,$,#103,#${box.shape},$,$);
#111=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC5',$,$,$,(#110),#10);`));
    const g = Object.fromEntries(m.parts.map((p) => [p.name, p.group]));
    check(g["In the hall"] === "Hall" && g["In the yard"] === "Yard", `an element held by the building or the site is grouped under its name (${g["In the hall"]}, ${g["In the yard"]})`);
  }

  // units: a plane angle (radians, or degrees by a conversion unit) and a mass (kilograms, or pounds) read in Rodeo's kinds
  {
    const body = (): string => {
      const box = boxShape(200, 3000, 300, 2000);
      return `#100=IFCPROPERTYSINGLEVALUE('Slope',$,IFCPLANEANGLEMEASURE(0.5),$);
#101=IFCPROPERTYSET('GPA',$,'Pset_Angles',$,(#100));
#102=IFCQUANTITYWEIGHT('Weight',$,$,10.,$);
#103=IFCELEMENTQUANTITY('GEQW',$,'Qto_Mass',$,$,(#102));
#104=IFCLOCALPLACEMENT(#9,#6);
${box.lines}#105=IFCWALL('GW5',$,'Heavy',$,$,#104,#${box.shape},$,$);
#106=IFCRELDEFINESBYPROPERTIES('GRA',$,$,$,(#105),#101);
#107=IFCRELDEFINESBYPROPERTIES('GRQ2',$,$,$,(#105),#103);
#108=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC6',$,$,$,(#105),#12);`;
    };
    const radian = readScene(sceneText(body(), "radian", "kg")).parts[0];
    const rs = (radian.extras as { ifc: IfcExtras }).ifc.psets;
    const slope = rs["Pset_Angles"]?.find((p) => p.name === "Slope");
    check(slope?.kind === "angle" && Math.abs((slope.value as number) - 28.6479) < 1e-3, `a plane angle of 0.5 rad reads as ${slope?.value} degrees (kind ${slope?.kind})`);
    const weight = rs["Qto_Mass"]?.find((p) => p.name === "Weight");
    check(weight?.kind === "number" && weight.value === 10, `a mass of 10 kg reads as ${weight?.value} kg`);
    const pounds = readScene(sceneText(body(), "degree", "pound")).parts[0];
    const ps = (pounds.extras as { ifc: IfcExtras }).ifc.psets;
    const deg = ps["Pset_Angles"]?.find((p) => p.name === "Slope");
    check(deg?.kind === "angle" && Math.abs((deg.value as number) - 0.5) < 1e-9, `a DEGREE unit's value is degrees: 0.5 read as ${deg?.value}`);
    const lb = ps["Qto_Mass"]?.find((p) => p.name === "Weight");
    check(lb?.kind === "number" && Math.abs((lb.value as number) - 10 * 0.45359237) < 1e-9, `a pound mass of 10 is ${lb?.value} kg`);
  }

  // spaces: a space with geometry comes in as its own class with its name, group and quantities; one with none is counted
  {
    const box = boxShape(200, 4000, 3000, 2500);
    const m = readScene(sceneText(`#100=IFCLOCALPLACEMENT(#9,#6);
${box.lines}#101=IFCSPACE('GSP',$,'Room A',$,$,#100,#${box.shape},$,.ELEMENT.,$,$);
#102=IFCQUANTITYAREA('NetFloorArea',$,$,12.,$);
#103=IFCELEMENTQUANTITY('GSQ',$,'Qto_SpaceBaseQuantities',$,$,(#102));
#104=IFCRELDEFINESBYPROPERTIES('GRSQ',$,$,$,(#101),#103);
#105=IFCRELAGGREGATES('GRS',$,$,$,#12,(#101));
#106=IFCSPACE('GSN',$,'Room B',$,$,#100,$,$,.ELEMENT.,$,$);
#107=IFCRELAGGREGATES('GRS2',$,$,$,#12,(#106));
#108=IFCZONE('GZ',$,'Zone one',$,$);
#109=IFCRELASSIGNSTOGROUP('GZR',$,$,$,(#101),$,#108);`));
    const sp = m.parts.find((p) => p.tag === "IfcSpace");
    check(m.parts.length === 1 && sp?.name === "Room A" && sp?.group === "Ground", `a space with geometry is one IfcSpace part, named and grouped under its storey (${m.parts.length} part(s), ${sp?.name}, ${sp?.group})`);
    const q = (sp?.extras as { ifc: IfcExtras } | undefined)?.ifc.psets["Qto_SpaceBaseQuantities"]?.find((p) => p.name === "NetFloorArea");
    check(q?.kind === "area" && q.value === 12e6, `its NetFloorArea of 12 m² reads as ${q?.value} mm² (kind ${q?.kind})`);
    check(((sp?.extras as { ifc: IfcExtras }).ifc.groups ?? []).includes("Zone one"), "a zone the space is assigned to is named in its groups");
    check(m.skipped.space === 1, `a space with no geometry is counted, not drawn (skipped.space ${m.skipped.space})`);
  }

  // a space's LongName, InteriorOrExteriorSpace (IFC2X3) and ElevationWithFlooring (in mm, from a file in metres), and an
  // IFC2X3 stair's ShapeType, are kept beside the identity fields for the IFC writer to give back
  {
    const box = boxShape(200, 4, 3, 2.5);
    const stair = boxShape(210, 1, 3, 2.5);
    const text = sceneText(`#100=IFCLOCALPLACEMENT(#9,#6);
${box.lines}#101=IFCSPACE('GSL',$,'101',$,$,#100,#${box.shape},'Kitchen',.ELEMENT.,.INTERNAL.,0.15);
#102=IFCRELAGGREGATES('GRL',$,$,$,#12,(#101));
${stair.lines}#103=IFCSTAIR('GSR',$,'Stair',$,$,#100,#${stair.shape},'S1',.SPIRAL_STAIR.);
#104=IFCRELCONTAINEDINSPATIALSTRUCTURE('GCL',$,$,$,(#103),#12);`)
      .replace("FILE_SCHEMA(('IFC4'))", "FILE_SCHEMA(('IFC2X3'))")
      .replace("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)", "IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)");
    const m = readScene(text);
    const ifcOf = (cls: string): IfcExtras | undefined => (m.parts.find((p) => (p.extras as { ifc?: IfcExtras } | undefined)?.ifc?.type === cls)?.extras as { ifc: IfcExtras } | undefined)?.ifc;
    const space = ifcOf("IfcSpace");
    check(space?.longName === "Kitchen" && space.interiorOrExteriorSpace === "INTERNAL" && space.elevationWithFlooring === 150,
      `an IFC2X3 space keeps its LongName, InteriorOrExteriorSpace and ElevationWithFlooring of 0.15 m as mm (${space?.longName}, ${space?.interiorOrExteriorSpace}, ${space?.elevationWithFlooring})`);
    const st = ifcOf("IfcStair");
    check(st?.shapeType === "SPIRAL_STAIR" && st.tag === "S1" && st.predefinedType === undefined, `an IFC2X3 stair keeps its ShapeType apart from a PredefinedType (${st?.shapeType}, ${st?.predefinedType}, tag ${st?.tag})`);
    const four = readScene(sceneText(`#100=IFCLOCALPLACEMENT(#9,#6);
${boxShape(200, 4000, 3000, 2500).lines}#101=IFCSPACE('GSF',$,'102',$,$,#100,#203,$,.ELEMENT.,.SPACE.,$);
#102=IFCRELAGGREGATES('GRF',$,$,$,#12,(#101));`)).parts[0];
    const f = (four?.extras as { ifc: IfcExtras } | undefined)?.ifc;
    check(f?.predefinedType === "SPACE" && f.longName === undefined && f.elevationWithFlooring === undefined && f.interiorOrExteriorSpace === undefined,
      `an IFC4 space with no LongName or elevation keeps neither (${f?.predefinedType}, ${f?.longName}, ${f?.elevationWithFlooring})`);
  }

  // grids: each axis is drawn in plan through its placement chain (a translation, a rotation about z, a parent placement),
  // with its tag; an untrimmed axis is clipped to the grid's finite axes
  {
    const body = `#120=IFCAXIS2PLACEMENT3D(#122,$,$);
#122=IFCCARTESIANPOINT((100.,0.,0.));
#121=IFCLOCALPLACEMENT($,#120);
#124=IFCAXIS2PLACEMENT3D(#125,#126,#127);
#125=IFCCARTESIANPOINT((1000.,2000.,0.));
#126=IFCDIRECTION((0.,0.,1.));
#127=IFCDIRECTION((0.,1.,0.));
#123=IFCLOCALPLACEMENT(#121,#124);
#130=IFCCARTESIANPOINT((0.,0.));
#131=IFCCARTESIANPOINT((0.,5000.));
#132=IFCPOLYLINE((#130,#131));
#133=IFCGRIDAXIS('A',#132,.T.);
#134=IFCCARTESIANPOINT((0.,0.));
#135=IFCDIRECTION((1.,0.));
#136=IFCVECTOR(#135,1000.);
#137=IFCLINE(#134,#136);
#138=IFCGRIDAXIS('B',#137,.T.);
#139=IFCGRID('GG',$,'Test grid',$,$,#123,$,(#133,#138),$,$,$);`;
    const m = readScene(sceneText(body));
    const lines = (m.shapes ?? []).filter((s) => s.shape.kind === "polyline" && s.tag === "IfcGrid");
    const first = lines[0]?.shape;
    const pts = first?.kind === "polyline" ? first.points : [];
    check(lines.length === 2, `a grid draws its two axes (${lines.length})`);
    check(pts.length === 2 && Math.abs(pts[0].x - 1100) < 1e-6 && Math.abs(pts[0].y - 2000) < 1e-6 && Math.abs(pts[1].x + 3900) < 1e-6 && Math.abs(pts[1].y - 2000) < 1e-6, `the axis A runs from (1100, 2000) to (-3900, 2000) through the placements (${JSON.stringify(pts)})`);
    const b = lines[1]?.shape;
    const bp = b?.kind === "polyline" ? b.points : [];
    check(bp.length === 2 && bp[0].x === 1100 && bp[0].y === 1000 && bp[1].y === 3000, `the untrimmed axis B is clipped to the grid's finite extent (${JSON.stringify(bp)})`);
    const tags = (m.shapes ?? []).filter((s) => s.shape.kind === "text").map((s) => (s.shape.kind === "text" ? s.shape.text : ""));
    check(tags.sort().join(",") === "A,A,B,B", `each axis carries its tag at both ends, on the IfcGrid class (${tags.join(",")})`);
  }

  // annotation curves: a trimmed circle (a quarter), a trimmed line and a polyline, in the annotation's placement
  {
    const body = `#150=IFCCARTESIANPOINT((5000.,0.));
#151=IFCAXIS2PLACEMENT2D(#50,$);
#152=IFCAXIS2PLACEMENT3D(#150,$,$);
#153=IFCLOCALPLACEMENT(#9,#152);
#154=IFCCIRCLE(#151,1000.);
#155=IFCTRIMMEDCURVE(#154,(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(1.5707963267949)),.T.,.PARAMETER.);
#156=IFCCARTESIANPOINT((0.,3000.,0.));
#157=IFCDIRECTION((1.,0.,0.));
#158=IFCVECTOR(#157,1000.);
#159=IFCLINE(#156,#158);
#160=IFCTRIMMEDCURVE(#159,(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(2000.)),.T.,.PARAMETER.);
#161=IFCCARTESIANPOINT((0.,0.,0.));
#162=IFCCARTESIANPOINT((0.,500.,0.));
#163=IFCPOLYLINE((#161,#162));
#164=IFCSHAPEREPRESENTATION(#7,'Annotation','Curve3D',(#155,#160,#163));
#165=IFCPRODUCTDEFINITIONSHAPE($,$,(#164));
#166=IFCANNOTATION('GAN',$,'Note',$,$,#153,#165);
#167=IFCRELCONTAINEDINSPATIALSTRUCTURE('GCA',$,$,$,(#166),#12);`;
    const m = readScene(sceneText(body));
    const ann = (m.shapes ?? []).filter((s) => s.tag === "IfcAnnotation" && s.shape.kind === "polyline");
    check(ann.length === 3, `an annotation's three curves come in as lines (${ann.length})`);
    const arc = ann[0]?.shape;
    const ap = arc?.kind === "polyline" ? arc.points : [];
    check(ap.length > 4 && Math.abs(ap[0].x - 6000) < 1e-6 && Math.abs(ap[0].y) < 1e-6 && Math.abs(ap[ap.length - 1].x - 5000) < 1e-6 && Math.abs(ap[ap.length - 1].y - 1000) < 1e-6, `a quarter of a 1 m circle at (5, 0) runs from (6000, 0) to (5000, 1000) (${ap.length} points)`);
    const line2 = ann[1]?.shape;
    const lp = line2?.kind === "polyline" ? line2.points : [];
    check(lp.length === 2 && lp[0].x === 5000 && lp[0].y === 3000 && lp[1].x === 7000, `a line trimmed to 0..2000 mm runs from (5000, 3000) to (7000, 3000) (${JSON.stringify(lp)})`);
    check(ann.every((s) => s.group === "Ground"), "each annotation line is grouped under the storey that holds its annotation");
  }

  // annotations with text, fills and an ObjectType; space boundaries and path connections as data; products with no shape
  {
    const wallB = boxShape(200, 3000, 300, 2000);
    const wallC = boxShape(300, 3000, 300, 2000);
    const room = boxShape(400, 3000, 300, 2000);
    const m = readScene(sceneText(`#103=IFCLOCALPLACEMENT(#9,#6);
${wallB.lines}#104=IFCWALL('GWB',$,'Wall B',$,$,#103,#${wallB.shape},$,$);
${wallC.lines}#111=IFCWALL('GWC',$,'Wall C',$,$,#103,#${wallC.shape},$,$);
${room.lines}#106=IFCSPACE('GSP',$,'Room B',$,$,#103,#${room.shape},$,.ELEMENT.,.SPACE.,$);
#107=IFCRELSPACEBOUNDARY('GSB',$,$,$,#106,#104,$,.PHYSICAL.,.INTERNAL.);
#108=IFCRELSPACEBOUNDARY('GSV',$,$,$,#106,$,$,.VIRTUAL.,.INTERNAL.);
#110=IFCRELCONNECTSPATHELEMENTS('GPC',$,$,$,$,#104,#111,$,$,$,$);
#120=IFCROOF('GRF',$,'Roof A',$,$,#103,$,$,.FLAT_ROOF.);
#121=IFCVIRTUALELEMENT('GVE',$,'Virtual A',$,$,#103,$,$);
#122=IFCROOF('GRG',$,'Roof B',$,$,#103,$,$,.FLAT_ROOF.);
#123=IFCRELAGGREGATES('GRA',$,$,$,#122,(#111));
#130=IFCTEXTLITERAL('Note text',#133,.LEFT.);
#133=IFCAXIS2PLACEMENT2D(#134,#135);
#134=IFCCARTESIANPOINT((2000.,1000.));
#135=IFCDIRECTION((0.,1.));
#136=IFCPLANAREXTENT(200.,300.);
#137=IFCTEXTLITERALWITHEXTENT('Note text',#133,.LEFT.,#136,'bottom-left');
#138=IFCPOLYLINE((#139,#140,#141));
#139=IFCCARTESIANPOINT((3000.,0.));
#140=IFCCARTESIANPOINT((4000.,0.));
#141=IFCCARTESIANPOINT((4000.,1000.));
#142=IFCANNOTATIONFILLAREA(#138,$);
#143=IFCCOLOURRGB($,1.,0.,0.);
#144=IFCFILLAREASTYLE('Red fill',(#143),.T.);
#145=IFCPRESENTATIONSTYLEASSIGNMENT((#144));
#146=IFCSTYLEDITEM(#142,(#145),$);
#147=IFCPOLYLINE((#148,#149,#150,#151));
#148=IFCCARTESIANPOINT((0.,3000.));
#149=IFCCARTESIANPOINT((1000.,3000.));
#150=IFCCARTESIANPOINT((1000.,4000.));
#151=IFCCARTESIANPOINT((0.,4000.));
#152=IFCPOLYLINE((#153,#154,#155));
#153=IFCCARTESIANPOINT((100.,3100.));
#154=IFCCARTESIANPOINT((900.,3100.));
#155=IFCCARTESIANPOINT((500.,3900.));
#156=IFCANNOTATIONFILLAREA(#147,(#152));
#157=IFCSHAPEREPRESENTATION(#7,'Annotation','Annotation2D',(#137,#142,#156));
#158=IFCPRODUCTDEFINITIONSHAPE($,$,(#157));
#159=IFCANNOTATION('GAN2',$,'Note two',$,'Callout',#9,#158);
#160=IFCRELCONTAINEDINSPATIALSTRUCTURE('GCAN',$,$,$,(#159),#12);`));
    // annotations: the class is the ObjectType, the text is placed at its origin with the placement's angle and the extent's height
    const texts = (m.shapes ?? []).filter((s) => s.shape.kind === "text" && s.tag === "Callout");
    const t0 = texts[0]?.shape;
    check(texts.length === 1 && t0?.kind === "text" && t0.text === "Note text" && near(t0.at.x, 2000) && near(t0.at.y, 1000) && t0.kind === "text" && near(t0.height, 300) && t0.angle !== undefined && near(t0.angle, 90), `an annotation's text comes in on its ObjectType's class, at (2000, 1000), turned 90 degrees, 300 mm high (${texts.length} text)`);
    const fills = (m.shapes ?? []).filter((s) => s.tag === "Callout" && s.shape.kind === "polyline" && s.shape.closed);
    const f0 = fills[0];
    check(fills.length === 2 && f0?.fill?.r === 1 && f0?.fill?.g === 0 && f0?.fill?.b === 0 && f0?.shape.kind === "polyline" && f0.shape.points.length === 3, `an annotation fill area is a filled closed shape in its style's red (${fills.length} shapes, fill ${JSON.stringify(f0?.fill)})`);
    check(fills[1]?.fill !== undefined && fills[1]?.fill !== null, "a fill with no style of its own takes the default grey");
    check((m.warnings ?? []).some((w) => /inner boundaries drawn as outlines/.test(w)), `a fill with inner boundaries is said so in the warnings (${JSON.stringify(m.warnings ?? [])})`);
    const outlines = (m.shapes ?? []).filter((s) => s.tag === "Callout" && s.shape.kind === "polyline" && !s.shape.closed);
    check(outlines.length === 1, "a hole of a fill is drawn as an outline (1 open line)");

    // space boundaries and path connections: Object Info data on the space and the elements, nothing drawn for them
    const part = (name: string) => m.parts.find((p) => p.name === name);
    const info = (name: string): IfcExtras | undefined => (part(name)?.extras as { ifc?: IfcExtras } | undefined)?.ifc;
    // a space lists its boundaries by the element each bounds, physical or virtual and internal or external, with how many of each
    // (the scene's boundaries have no ConnectionGeometry, so no area is read: each kind says so)
    const sb = info("Room B")?.psets["Space boundaries"] ?? [];
    check(sb.some((x) => x.name === "Wall B (physical, internal)" && x.kind === "integer" && x.value === 1) && sb.some((x) => x.name === "no element (virtual, internal)" && x.value === 1), `a space counts its boundaries by element and kind, a virtual boundary with no element as "no element" (${JSON.stringify(sb.map((x) => `${x.name}=${x.value}`))})`);
    check(sb.some((x) => x.name === "Boundaries with no area read (physical, internal)" && x.value === 1), "a boundary whose surface is not given says so, and no area is made up");
    const wb = info("Wall B")?.psets["Space boundaries"] ?? [];
    check(wb.length === 1 && wb[0].value === "Room B (physical)", `a wall lists the space its boundary bounds (${JSON.stringify(wb)})`);
    const pcB = info("Wall B")?.psets["Path connections"] ?? [];
    const pcC = info("Wall C")?.psets["Path connections"] ?? [];
    check(pcB.length === 1 && pcB[0].value === "Wall C" && pcC.length === 1 && pcC[0].value === "Wall B", "a path connection is listed on both elements by the element on the other end");
    check((m.shapes ?? []).every((s) => s.tag !== "IfcRelSpaceBoundary" && s.tag !== "IfcRelConnectsPathElements"), "space boundaries and path connections are not drawn");

    // products with no shape of their own are counted by class, so the import says why they are not there
    check(m.skipped["IfcRoof with no shape"] === 1 && m.skipped["IfcVirtualElement with no shape"] === 1, `a roof and a virtual element with no representation and no parts are counted by class (${JSON.stringify(m.skipped)})`);
    check(m.parts.some((p) => p.name === "Wall C"), "a roof whose part (Wall C) carries its shape is drawn by it, not counted (Roof B; Roof A, with no parts, is the one roof counted)");
    check(m.skipped["IfcTextLiteral with no text or placement"] === undefined, "a text with its placement is not counted as left out");
  }

  // space boundary surfaces (IFC4, built here): a first-level boundary on a face-based surface model (a 6 m² polygon less a
  // 0.5 m² hole) and a second-level boundary on a curve-bounded plane (an 8 m² outline less a 1 m² one), each read as its
  // own area; the second level counts apart from the first in Object Info, and its parent is the first-level boundary
  {
    const roomBox = boxShape(300, 4000, 3000, 300);
    const wall = boxShape(350, 200, 200, 2000);
    const m = readScene(sceneText(`${roomBox.lines}${wall.lines}#103=IFCLOCALPLACEMENT(#9,#6);
#304=IFCSPACE('GSS',$,'Room C',$,$,#103,#${roomBox.shape},$,.ELEMENT.,.SPACE.,$);
#360=IFCWALL('GWD',$,'Wall D',$,$,#103,#${wall.shape},$,$);
#310=IFCCARTESIANPOINT((0.,0.,0.));
#311=IFCCARTESIANPOINT((2000.,0.,0.));
#312=IFCCARTESIANPOINT((2000.,3000.,0.));
#313=IFCCARTESIANPOINT((0.,3000.,0.));
#314=IFCPOLYLOOP((#310,#311,#312,#313));
#315=IFCFACEOUTERBOUND(#314,.T.);
#316=IFCCARTESIANPOINT((500.,500.,0.));
#317=IFCCARTESIANPOINT((1500.,500.,0.));
#318=IFCCARTESIANPOINT((1500.,1000.,0.));
#319=IFCCARTESIANPOINT((500.,1000.,0.));
#320=IFCPOLYLOOP((#316,#317,#318,#319));
#321=IFCFACEBOUND(#320,.T.);
#322=IFCFACE((#315,#321));
#323=IFCCONNECTEDFACESET((#322));
#324=IFCFACEBASEDSURFACEMODEL((#323));
#325=IFCCONNECTIONSURFACEGEOMETRY(#324,$);
#326=IFCRELSPACEBOUNDARY1STLEVEL('GB1',$,'Boundary one',$,#304,#360,#325,.PHYSICAL.,.INTERNAL.,$);
#331=IFCCARTESIANPOINT((0.,0.));
#332=IFCCARTESIANPOINT((4000.,0.));
#333=IFCCARTESIANPOINT((4000.,2000.));
#334=IFCCARTESIANPOINT((0.,2000.));
#335=IFCPOLYLINE((#331,#332,#333,#334));
#336=IFCCARTESIANPOINT((1000.,500.));
#337=IFCCARTESIANPOINT((2000.,500.));
#338=IFCCARTESIANPOINT((2000.,1500.));
#339=IFCCARTESIANPOINT((1000.,1500.));
#340=IFCPOLYLINE((#336,#337,#338,#339));
#341=IFCPLANE(#17);
#342=IFCCURVEBOUNDEDPLANE(#341,#335,(#340));
#343=IFCCONNECTIONSURFACEGEOMETRY(#342,$);
#344=IFCRELSPACEBOUNDARY2NDLEVEL('GB2',$,'Boundary two',$,#304,#360,#343,.VIRTUAL.,.EXTERNAL.,#326,$);`));
    const roomPart = m.parts.find((p) => p.name === "Room C");
    const roomInfo = (roomPart?.extras as { ifc?: IfcExtras } | undefined)?.ifc;
    const sets = roomInfo?.psets["Space boundaries"] ?? [];
    const value = (name: string): number | undefined => sets.find((x) => x.name === name)?.value as number | undefined;
    const sb = m.spaceBoundaries ?? [];
    const first = sb.find((b) => b.rel === 326);
    const second = sb.find((b) => b.rel === 344);
    check(sb.length === 2 && first?.level === 1 && second?.level === 2 && second.parent === 326 && second.corresponding === null, `both boundaries are read, the first level (#326) and the second (#344, whose ParentBoundary is #326) (${JSON.stringify(sb.map((b) => [b.rel, b.level, b.parent]))})`);
    check(first?.mm2 != null && Math.abs(first.mm2 - 5.5e6) < 1e-3 && second?.mm2 != null && Math.abs(second.mm2 - 7e6) < 1e-3, `a face-based surface model of a 6 m² face less its 0.5 m² hole reads 5.5 m², and a curve-bounded plane of 8 m² less 1 m² reads 7 m² (${first?.mm2}, ${second?.mm2} mm²)`);
    check(value("Wall D (physical, internal)") === 1 && value("Wall D (virtual, external, second level)") === 1, `the second-level boundary is counted apart from the first (${JSON.stringify(sets.map((x) => `${x.name}=${x.value}`))})`);
    check(value("Area (physical, internal)") !== undefined && Math.abs((value("Area (physical, internal)") ?? 0) - 5.5e6) < 1e-3 && Math.abs((value("Area (virtual, external, second level)") ?? 0) - 7e6) < 1e-3, "Object Info gives each level's area: 5.5 m² first-level physical-internal, 7 m² second-level virtual-external");
    const wallSets = (m.parts.find((p) => p.name === "Wall D")?.extras as { ifc?: IfcExtras } | undefined)?.ifc?.psets["Space boundaries"] ?? [];
    check(wallSets.length === 2 && wallSets.some((x) => x.value === "Room C (virtual, second level)"), `the wall's space list says which level each boundary is (${JSON.stringify(wallSets.map((x) => x.value))})`);
  }

  // ---- surface features, a terrain, alignments, and a line web-ifc can't construct -----------
  {
    // IFC4X3_ADD2 in millimetres: a road in the storey, a line marking that only adheres to the road, a terrain (a
    // triangulated irregular network in a solid stratum, in a facility under the site, coloured per triangle), and
    // an alignment (a horizontal line then an arc, placed at (10 m, 20 m))
    const ifc4x3 = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('x.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC4X3_ADD2'));
ENDSEC;
DATA;
#1=IFCPROJECT('PRJ',$,'Check',$,$,$,$,(#7),#8);
#2=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#3=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#8=IFCUNITASSIGNMENT((#2,#3));
#5=IFCCARTESIANPOINT((0.,0.,0.));
#6=IFCAXIS2PLACEMENT3D(#5,$,$);
#7=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#6,$);
#9=IFCLOCALPLACEMENT($,#6);
#10=IFCSITE('GS',$,'Site',$,$,#9,$,$,.ELEMENT.,$,$,$,$,$);
#11=IFCBUILDINGSTOREY('GST',$,'Ground',$,$,#9,$,$,.ELEMENT.,0.);
#13=IFCRELAGGREGATES('GR1',$,$,$,#1,(#10));
#14=IFCRELAGGREGATES('GR2',$,$,$,#10,(#11));
#20=IFCBUILDINGELEMENTPROXY('RD',$,'Road',$,$,#9,#31,$,$);
#31=IFCPRODUCTDEFINITIONSHAPE($,$,(#32));
#32=IFCSHAPEREPRESENTATION(#7,'Body','Tessellation',(#33));
#33=IFCTRIANGULATEDFACESET(#34,$,.T.,((1,2,3)),$);
#34=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1000.,0.,0.),(0.,1000.,0.)),$);
#15=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC1',$,$,$,(#20),#11);
#21=IFCLOCALPLACEMENT($,#6);
#22=IFCSURFACEFEATURE('SF',$,'Line marking',$,'linemarking',#21,#41,$,.LINEMARKING.);
#41=IFCPRODUCTDEFINITIONSHAPE($,$,(#42));
#42=IFCSHAPEREPRESENTATION(#7,'Body','Tessellation',(#43));
#43=IFCTRIANGULATEDFACESET(#44,$,.T.,((1,2,3)),$);
#44=IFCCARTESIANPOINTLIST3D(((2000.,0.,0.),(3000.,0.,0.),(2000.,1000.,0.)),$);
#16=IFCRELADHERESTOELEMENT('ADH',$,$,$,#20,(#22));
#50=IFCFACILITY('FAC',$,'tin',$,$,#9,$,$,.ELEMENT.);
#51=IFCRELAGGREGATES('AGG2',$,$,$,#10,(#50));
#52=IFCSOLIDSTRATUM('ST',$,'ground','12d Tin','Tin',#9,#53,$);
#53=IFCPRODUCTDEFINITIONSHAPE($,$,(#54));
#54=IFCSHAPEREPRESENTATION(#7,'Body','Tessellation',(#55));
#55=IFCTRIANGULATEDIRREGULARNETWORK(#56,$,.F.,((1,2,3),(1,3,4)),$,$);
#56=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1000.,0.,0.),(1000.,1000.,0.),(0.,1000.,0.)),$);
#57=IFCINDEXEDCOLOURMAP(#55,$,#58,(1,2));
#58=IFCCOLOURRGBLIST(((1.,0.,0.),(0.,0.,1.)));
#17=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC2',$,$,$,(#52),#50);
#60=IFCLOCALPLACEMENT($,#61);
#61=IFCAXIS2PLACEMENT3D(#62,$,$);
#62=IFCCARTESIANPOINT((10000.,20000.,0.));
#63=IFCALIGNMENT('AL',$,'Road A',$,$,#60,$,$);
#64=IFCALIGNMENTHORIZONTAL('HZ',$,'Horizontal',$,$,$,$,0.);
#65=IFCRELNESTS('N1',$,$,$,#63,(#64));
#66=IFCCARTESIANPOINT((0.,0.));
#67=IFCALIGNMENTHORIZONTALSEGMENT($,$,#66,0.,0.,0.,48.555,$,.LINE.);
#68=IFCALIGNMENTSEGMENT('S1',$,$,$,$,$,$,#67);
#69=IFCCARTESIANPOINT((48.555,0.));
#70=IFCALIGNMENTHORIZONTALSEGMENT($,$,#69,0.,150.,150.,99.118,$,.CIRCULARARC.);
#71=IFCALIGNMENTSEGMENT('S2',$,$,$,$,$,$,#70);
#72=IFCRELNESTS('N2',$,$,$,#64,(#68,#71));
ENDSEC;
END-ISO-10303-21;
`;
    const m = readScene(ifc4x3);
    // the road's line marking: no storey of its own, so the storey its road adheres to (its group)
    const marking = m.parts.find((p) => p.tag === "IfcSurfaceFeature");
    check(marking?.group === "Ground", `a surface feature that only adheres to a road takes the road's storey (group ${marking?.group ?? "none"})`);
    // the terrain: two triangles, coloured by the index map, in the facility under the site (its group the site's name)
    const terrain = m.parts.filter((p) => p.tag === "IfcSolidStratum");
    check(terrain.length === 2 && terrain.every((p) => faceCount(p) === 1), `a terrain comes in as one part per colour, one triangle each (${terrain.length} parts)`);
    check(terrain.every((p) => p.group === "Site"), "a terrain in a facility under the site is grouped under the site");
    const red = terrain.find((p) => p.color?.r === 1 && p.color?.b === 0);
    const f = facesOfMaybe(red)[0] ?? [];
    // mesh axes are x, z and -y of the file's, in metres: (0,0,0), (1,0,0), (1,0,-1) for the corners of the triangle (1,2,3)
    check(red !== undefined && [0, 0, 0, 1, 0, 0, 1, 0, -1].every((v, i) => near(f[i], v)), `the red triangle's corners are the file's (0,0,0), (1000,0,0), (1000,1000,0) mm as (0,0,0), (1,0,0), (1,0,-1) m, y up (${JSON.stringify(f.slice(0, 9))})`);
    // the alignment: a line of 48.555 mm then an arc of radius 150 mm for 99.118 mm, both placed at (10000, 20000)
    const align = (m.shapes ?? []).filter((s) => s.tag === "IfcAlignment" && s.shape.kind === "polyline");
    check(align.length === 2, `an alignment's horizontal segments come in as two polylines (${align.length})`);
    const pts = align.map((s) => (s.shape.kind === "polyline" ? s.shape.points : []));
    check(pts.length === 2 && near(pts[0][0].x, 10000, 1e-6) && near(pts[0][0].y, 20000, 1e-6) && near(pts[0][pts[0].length - 1].x, 10048.555, 1e-3), "the line runs from (10000, 20000) mm, 48.555 mm along x");
    const theta = 99.118 / 150;
    const endX = 10048.555 + 150 * Math.sin(theta);
    const endY = 20000 + 150 - 150 * Math.cos(theta);
    const arcEnd = pts[1]?.[pts[1].length - 1];
    check(pts[1] !== undefined && pts[1][0].x > 10048.5 && Math.abs(pts[1][0].x - 10048.555) < 1e-3 && arcEnd !== undefined && Math.abs(arcEnd.x - endX) < 0.05 && Math.abs(arcEnd.y - endY) < 0.05, `the arc turns left to (${endX.toFixed(3)}, ${endY.toFixed(3)}) mm (${arcEnd?.x.toFixed(3)}, ${arcEnd?.y.toFixed(3)})`);
    check(m.skipped["line whose attributes web-ifc can't read"] === undefined, `a terrain's product web-ifc can't construct is read from its text, not counted unread (skipped ${JSON.stringify(m.skipped)})`);

    // IFC4X2: a slab-standard-case line web-ifc can't construct: read as its geometry, its attributes counted as unread
    const ifc4x2 = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('x.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC4x2'));
ENDSEC;
DATA;
#1=IFCPROJECT('PRJ',$,'Check',$,$,$,$,(#7),#8);
#2=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#8=IFCUNITASSIGNMENT((#2));
#5=IFCCARTESIANPOINT((0.,0.,0.));
#6=IFCAXIS2PLACEMENT3D(#5,$,$);
#7=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#6,$);
#9=IFCLOCALPLACEMENT($,#6);
#11=IFCBUILDINGSTOREY('GST',$,'Ground',$,$,#9,$,$,.ELEMENT.,0.);
#12=IFCSITE('GS',$,'Site',$,$,#9,$,$,.ELEMENT.,$,$,$,$,$);
#13=IFCRELAGGREGATES('GR1',$,$,$,#1,(#12));
#14=IFCRELAGGREGATES('GR2',$,$,$,#12,(#11));
#21=IFCSLABSTANDARDCASE('SL',$,$,$,$,#9,#31,$,$);
#31=IFCPRODUCTDEFINITIONSHAPE($,$,(#32));
#32=IFCSHAPEREPRESENTATION(#7,'Body','Tessellation',(#33));
#33=IFCTRIANGULATEDFACESET(#34,$,.T.,((1,2,3)),$);
#34=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1000.,0.,0.),(0.,1000.,0.)),$);
#15=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC1',$,$,$,(#21),#11);
ENDSEC;
END-ISO-10303-21;
`;
    const slab = readScene(ifc4x2);
    check(slab.parts.length === 1 && slab.parts[0].group === "Ground", `an IFC4X2 slab-standard-case that web-ifc can't construct is read as its triangles, grouped under its storey (${slab.parts.length} part)`);
    check(slab.skipped["line whose attributes web-ifc can't read"] === 1, "its attributes count as unread, not a crash");
  }

  // ---- materials, classifications, presentation layers and the georeference: a scene built here ----
  {
    const scene = (extra: string, siteLine?: string): string => {
      let text = sceneText(extra);
      if (siteLine) text = text.replace("#10=IFCSITE('GS',$,'Yard',$,$,#9,$,$,.ELEMENT.,$,$,$,$,$);", siteLine);
      return text;
    };
    const wallBox = boxShape(200, 3000, 300, 2000);
    const typedBox = boxShape(220, 3000, 300, 2000);
    const body = `${wallBox.lines}#103=IFCLOCALPLACEMENT(#9,#6);
#104=IFCWALL('GWM',$,'Layered wall',$,$,#103,#${wallBox.shape},$,$);
#106=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC3',$,$,$,(#104),#12);
#130=IFCMATERIAL('Brick',$,$);
#131=IFCMATERIAL('Insulation',$,$);
#132=IFCMATERIALLAYER(#130,200.,$,$,$,$,$);
#133=IFCMATERIALLAYER(#131,50.,$,$,$,$,$);
#134=IFCMATERIALLAYERSET((#132,#133),'Cavity wall',$);
#135=IFCMATERIALLAYERSETUSAGE(#134,.AXIS2.,.POSITIVE.,0.,$);
#136=IFCRELASSOCIATESMATERIAL('GM1',$,$,$,(#104),#135);
#150=IFCCLASSIFICATION($,'2015',$,'Uniclass',$,$,$);
#151=IFCCLASSIFICATIONREFERENCE($,'Ss_25_10_30','Masonry walls',#150,$,$);
#152=IFCRELASSOCIATESCLASSIFICATION('GCL',$,$,$,(#104),#151);
#160=IFCPRESENTATIONLAYERASSIGNMENT('A-WALL',$,(#${wallBox.shape - 1}),$);
#140=IFCWALLTYPE('GWT2',$,'Type B',$,$,$,$,$,$,.STANDARD.);
${typedBox.lines}#141=IFCWALL('GWM2',$,'Typed layered wall',$,$,#103,#${typedBox.shape},$,$);
#142=IFCRELDEFINESBYTYPE('GRT2',$,$,$,(#141),#140);
#143=IFCRELASSOCIATESMATERIAL('GM2',$,$,$,(#140),#135);
#144=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC4',$,$,$,(#141),#12);
`;
    const georefSite = "#10=IFCSITE('GS',$,'Yard',$,$,#9,$,$,.ELEMENT.,(48,30,0,0),(-11,-15,-36,0),519000.,$,$);";
    const georefBody = `#120=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#121=IFCPROJECTEDCRS('EPSG:25832',$,'ETRS89',$,'UTM','32N',#120);
#122=IFCMAPCONVERSION(#7,#121,15000.,2000.,10.,0.6,0.8,1.);
`;
    const m = parseIfc(enc(scene(body)), reader);
    const w = m.parts.find((p) => p.name === "Layered wall");
    const wx = (w?.extras as { ifc: IfcExtras } | undefined)?.ifc;
    check(wx?.materials?.join(",") === "Brick,Insulation", `a layer set's materials come in by name (${wx?.materials?.join(", ")})`);
    check(wx?.materialSet === "Cavity wall", `its layer set's name comes in (${wx?.materialSet})`);
    check(wx?.layers?.length === 2 && wx.layers[0].material === "Brick" && near(wx.layers[0].thickness, 200) && near(wx.layers[1].thickness, 50), `its layers come in order with thicknesses in mm (${JSON.stringify(wx?.layers)})`);
    const tw = m.parts.find((p) => p.name === "Typed layered wall");
    const tx = (tw?.extras as { ifc: IfcExtras } | undefined)?.ifc;
    check(tx?.materials?.join(",") === "Brick,Insulation", `an element takes its type's materials when it has none of its own (${tx?.materials?.join(", ")})`);
    check(wx?.classifications?.length === 1 && wx.classifications[0].system === "Uniclass" && wx.classifications[0].code === "Ss_25_10_30" && wx.classifications[0].name === "Masonry walls", `a classification reference comes in with its system, code and name (${JSON.stringify(wx?.classifications)})`);
    check(w?.tag === "IfcWall", `tagBy defaults to the class (${w?.tag})`);
    const ml = parseIfc(enc(scene(body)), reader, { tagBy: "layer" });
    const wl = ml.parts.find((p) => p.name === "Layered wall");
    const tl = ml.parts.find((p) => p.name === "Typed layered wall");
    check(wl?.tag === "A-WALL", `tagBy "layer" tags a part with its presentation layer (${wl?.tag})`);
    check(tl?.tag === "IfcWall", `tagBy "layer" keeps the class where no layer is assigned (${tl?.tag})`);
    check(facesOfMaybe(wl).length === facesOfMaybe(w).length && ml.parts.length === m.parts.length, "the layer option changes tags, not geometry");
    check((wl?.extras as { ifc: IfcExtras } | undefined)?.ifc.type === "IfcWall", "extras.ifc keeps the class under the layer option");

    const g = parseIfc(enc(scene(georefBody, georefSite)), reader).georeference;
    check(g !== undefined && near(g.latitude ?? NaN, 48.5, 1e-9), `IfcSite's RefLatitude (48, 30, 0) is 48.5 degrees (${g?.latitude})`);
    check(g !== undefined && near(g.longitude ?? NaN, -11.26, 1e-9), `a negative RefLongitude (-11, -15, -36) is -11.26 degrees (${g?.longitude})`);
    check(g !== undefined && near(g.elevation ?? NaN, 519, 1e-9), `RefElevation 519000 mm is 519 m (${g?.elevation})`);
    const mc = g?.mapConversion;
    check(mc !== undefined && near(mc.eastings, 15000) && near(mc.northings, 2000) && near(mc.height, 10), `IFC4's IfcMapConversion gives eastings, northings and height in metres (${mc?.eastings}, ${mc?.northings}, ${mc?.height})`);
    check(mc !== undefined && near(mc.xAxis[0], 0.6) && near(mc.xAxis[1], 0.8) && mc.scale === 1, "its x axis and scale come in as given");
    check(g?.crs?.name === "EPSG:25832" && g?.crs?.geodeticDatum === "ETRS89" && g?.crs?.mapProjection === "UTM" && g?.crs?.mapZone === "32N", `its projected CRS comes in by name, datum, projection and zone (${JSON.stringify(g?.crs)})`);
    check(parseIfc(enc(scene(body)), reader).georeference === undefined, "a file with no georeference gives none");
  }

  // ---- an IFC 2x2 file: web-ifc has no such schema, so it is read through IFC 2x3 (ifc2x2.ts) ----
  // built in code with the 2x2 parameter layouts the public files use: a project, its units, a site, a building,
  // a storey, two IfcWallStandardCase walls (a 3 m × 0.3 m × 2 m extruded rectangle each), the walls in the
  // storey, and an IfcRelConnectsPathElements between them (11 parameters, as the 2x2 files write it)
  {
    const ifc2x2 = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('IFC 2x2'),'2;1');
FILE_NAME('old.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC2X2_FINAL'));
ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'Old',$,$,$,$,(#7),#8);
#2=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#3=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);
#4=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);
#8=IFCUNITASSIGNMENT((#2,#3,#4));
#5=IFCCARTESIANPOINT((0.,0.,0.));
#6=IFCAXIS2PLACEMENT3D(#5,$,$);
#7=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#6,$);
#9=IFCLOCALPLACEMENT($,#6);
#10=IFCSITE('GS',$,'Yard',$,$,#9,$,$,.ELEMENT.,$,$,$,$,$);
#11=IFCBUILDING('GB',$,'Hall',$,$,#9,$,$,.ELEMENT.,$,$,$);
#12=IFCBUILDINGSTOREY('GST',$,'Ground',$,$,#9,$,$,.ELEMENT.,0.);
#13=IFCRELAGGREGATES('GR1',$,$,$,#1,(#10));
#14=IFCRELAGGREGATES('GR2',$,$,$,#10,(#11));
#15=IFCRELAGGREGATES('GR3',$,$,$,#11,(#12));
#20=IFCCARTESIANPOINT((0.,0.));
#21=IFCAXIS2PLACEMENT2D(#20,$);
#22=IFCDIRECTION((0.,0.,1.));
#23=IFCDIRECTION((1.,0.,0.));
#24=IFCAXIS2PLACEMENT3D(#5,#22,#23);
#25=IFCRECTANGLEPROFILEDEF(.AREA.,$,#21,3000.,300.);
#26=IFCEXTRUDEDAREASOLID(#25,#24,#22,2000.);
#27=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#26));
#28=IFCPRODUCTDEFINITIONSHAPE($,$,(#27));
#29=IFCLOCALPLACEMENT(#9,#6);
#30=IFCWALLSTANDARDCASE('W1',$,'Wall 1',$,$,#29,#28,$);
#31=IFCCARTESIANPOINT((5000.,0.,0.));
#32=IFCAXIS2PLACEMENT3D(#31,$,$);
#33=IFCLOCALPLACEMENT(#9,#32);
#34=IFCWALLSTANDARDCASE('W2',$,'Wall 2',$,$,#33,#28,$);
#35=IFCRELCONTAINEDINSPATIALSTRUCTURE('CS1',$,$,$,(#30,#34),#12);
#36=IFCRELCONNECTSPATHELEMENTS('CP1',$,$,$,$,#30,#34,(),(),.ATSTART.,.ATPATH.);
ENDSEC;
END-ISO-10303-21;
`;
    const model2x2 = parseIfc(enc(ifc2x2), reader);
    const walls2x2 = model2x2.parts.filter((p) => p.tag === "IfcWallStandardCase");
    const boxOf = (faces: number[][]): number[] => {
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (const f of faces) for (let i = 0; i < f.length; i += 3) for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], f[i + k]);
        hi[k] = Math.max(hi[k], f[i + k]);
      }
      return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]].sort((a, b) => a - b);
    };
    check(walls2x2.length === 2, `an IFC 2x2 file opens through IFC 2x3, with its two walls (${walls2x2.length} part(s))`);
    check(walls2x2.every((w) => near(boxOf(facesOf(w))[0], 0.3) && near(boxOf(facesOf(w))[1], 2) && near(boxOf(facesOf(w))[2], 3)), `each 2x2 wall's box is its extrusion, 3 m × 0.3 m × 2 m (${walls2x2.map((w) => boxOf(facesOf(w)).map((d) => d.toFixed(3)).join(" × ")).join("; ")})`);
    check(walls2x2.every((w) => w.group === "Ground"), "both 2x2 walls are grouped under their storey, the connection line beside them not refused");
    check((model2x2.warnings ?? []).some((w) => /IFC2X2_FINAL, an IFC 2x2 file, so it is read as IFC 2x3/.test(w)), "the file's read as IFC 2x3 is said in its warnings");
  }

  // ---- a file of a schema web-ifc doesn't read at all is refused by name ----
  {
    let refused = "";
    try {
      parseIfc(enc(`ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('IFC 2x9'),'2;1');
FILE_NAME('old.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC2X9'));
ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'Old',$,$,$,$,$,$);
ENDSEC;
END-ISO-10303-21;
`), reader);
    } catch (err) {
      refused = String(err);
    }
    check(/IFC2X9/.test(refused) && /web-ifc doesn't read/.test(refused), `a file of an unknown IFC schema is refused by its schema name (${refused.replace("Error: ", "")})`);
  }

  // ---- textures: a picture on a face set's triangles, built here, and the public texture samples ----------
  {
    // a 2 × 2 PNG, and the pixel texture's 2 × 2 ARGB pixels (rows from the bottom: the top row is the last two)
    const png22 = encodePng(2, 2, 3, new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]));
    const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("").toUpperCase();
    // a triangulated face set of two triangles over a unit square, styled with a texture (IFC4 writes these as the spec's samples do)
    const square = `#100=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1000.,0.,0.),(0.,1000.,0.),(1000.,1000.,0.)));
#101=IFCTRIANGULATEDFACESET(#100,$,.F.,((1,2,3),(2,4,3)),$);
#103=IFCSURFACESTYLE($,.BOTH.,(#105,#106));
#105=IFCSURFACESTYLERENDERING(#107,$,$,$,$,$,$,$,.NOTDEFINED.);
#107=IFCCOLOURRGB($,1.,1.,1.);
#109=IFCTEXTUREVERTEXLIST(((0.,0.),(1.,0.),(0.,1.),(1.,1.)));
#110=IFCINDEXEDTRIANGLETEXTUREMAP($,#101,#109,((1,2,3),(2,4,3)));
#111=IFCSHAPEREPRESENTATION(#7,'Body','Tessellation',(#101));
#112=IFCPRODUCTDEFINITIONSHAPE($,$,(#111));
#113=IFCBUILDINGELEMENTPROXY('0000000000000000000001',$,'Textured panel',$,$,#9,#112,$,$);
#114=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000002',$,$,$,(#113),#12);
#115=IFCSTYLEDITEM(#101,(#103),$);`;
    const styleWith = (texture: string): string => `#106=IFCSURFACESTYLEWITHTEXTURES((#108));
#108=${texture};`;
    const withTexture = (texture: string): string => `${square}
${styleWith(texture)}`;
    const blobText = `IFCBLOBTEXTURE(.T.,.T.,'DIFFUSE',$,$,'PNG',"0${hex(png22)}")`;
    const blob = readScene(sceneText(withTexture(blobText)));
    const bp = blob.parts.find((p) => p.texture !== undefined);
    check(blob.parts.length === 1 && facesOfMaybe(bp).length === 2 && blob.textures?.length === 1 && blob.textures[0].mime === "image/png", `an IfcBlobTexture PNG on two triangles comes in as one textured part of 2 faces (${blob.parts.length} parts, ${facesOfMaybe(bp).length} faces, ${blob.textures?.[0]?.mime})`);
    const img = blob.textures?.[0]?.image;
    check(!!img && img.length === png22.length && img.every((b, i) => b === png22[i]), "the blob's PNG bytes come in unchanged as the picture");
    const uvs = uvsOfPart(bp) ?? [];
    check(uvs.length === 2 && uvs[0].join(",") === "0,0,1,0,0,1" && uvs[1].join(",") === "1,0,1,1,0,1", `each triangle's (u, v) at its corners come from its TexCoordIndex row (${JSON.stringify(uvs)})`);

    // an IfcImageTexture: a file beside the IFC, found in the zip that holds the IFC; without it, the picture is said to be missing
    const imageText = `IFCIMAGETEXTURE(.T.,.T.,'DIFFUSE',$,$,'./tex/wood.png')`;
    const ifcOnly = readScene(sceneText(withTexture(imageText)));
    check(ifcOnly.parts.every((p) => p.texture === undefined) && ifcOnly.skipped["texture image not in the file"] === 1, `an image texture with no file beside the IFC is drawn plain and said so (${JSON.stringify(ifcOnly.skipped)})`);
    const zipped = parseIfc(zipFiles([["m.ifc", enc(sceneText(withTexture(imageText)))], ["tex/wood.png", png22]]), reader);
    check(zipped.parts.some((p) => p.texture === 0 && uvsOfPart(p)?.length === 2) && zipped.textures?.[0]?.name === "./tex/wood.png", `an image texture finds its file in the zip by its relative URL, and its part is textured (${zipped.textures?.[0]?.name})`);

    // an IfcPixelTexture: its pixels (ARGB, rows from the bottom) come out as PNG; the decoded corners are what the samples' own PNG shows
    const pixelText = `IFCPIXELTEXTURE(.T.,.T.,'DIFFUSE',$,$,2,2,4,('0FF0000FF','0FF00FF00','0FFFF0000','0FF000000'))`;
    const pixels = readScene(sceneText(withTexture(pixelText)));
    const pp = pixels.textures?.[0];
    check(pp?.mime === "image/png" && pixels.parts.some((p) => p.texture === 0), `a pixel texture comes in as a PNG and textures its part (${pp?.mime})`);
    const rows = pp ? pngRows(pp.image) : null;
    // IFC's first row is the bottom: the pixels 0xFF0000FF (blue) and 0xFF00FF00 (green) are the picture's bottom row
    check(rows !== null && rows[1][0].join(",") === "0,0,255,255" && rows[1][1].join(",") === "0,255,0,255" && rows[0][0].join(",") === "255,0,0,255" && rows[0][1].join(",") === "0,0,0,255", `a pixel texture's rows run from the bottom and its ARGB pixels read as RGBA (${JSON.stringify(rows)})`);
    const pixelBad = readScene(sceneText(withTexture(`IFCPIXELTEXTURE(.T.,.T.,'DIFFUSE',$,$,2,2,4,('0FF0000FF'))`)));
    check(pixelBad.parts.every((p) => p.texture === undefined) && (pixelBad.skipped["pixel texture with no readable pixels"] ?? 0) === 1, "a pixel texture with the wrong number of pixels is drawn plain and said so");

    // a TextureTransform (a turn of 90°, a centre at (0.5, 0.25), scales 2 and 3 in a non-uniform operator) is read and said,
    // not applied: the picture keeps the face set's own (u, v) and the warning names the transform
    const turned = `#120=IFCCARTESIANTRANSFORMATIONOPERATOR2DNONUNIFORM(#121,$,#122,2.,3.);
#121=IFCDIRECTION((0.,1.));
#122=IFCCARTESIANPOINT((0.5,0.25));`;
    const transformed = readScene(sceneText(`${square}
${styleWith(`IFCBLOBTEXTURE(.T.,.T.,'DIFFUSE',#120,$,'PNG',"0${hex(png22)}")`)}
${turned}`));
    const tp = transformed.parts.find((p) => p.texture !== undefined);
    const tuv = uvsOfPart(tp) ?? [];
    check(tuv.length === 2 && tuv[0].join(",") === "0,0,1,0,0,1" && tuv[1].join(",") === "1,0,1,1,0,1", `a picture with a TextureTransform keeps its (u, v): the transform is not applied (${JSON.stringify(tuv)})`);
    check((transformed.warnings ?? []).some((w) => w.includes("texture transform (scales 2 and 3, turned 90°, centre 0.5, 0.25) is not applied")), `the transform is said in the warnings (${JSON.stringify(transformed.warnings)})`);
    const decoded = textureTransformOf({ origin: [0.5, 0.25], axis1: [0, 1], scale: 2, scale2: 3 });
    check(decoded !== null && Math.abs(decoded.rotation - Math.PI / 2) < 1e-12 && decoded.scaleS === 2 && decoded.scaleT === 3 && decoded.centre.join(",") === "0.5,0.25", `the operator reads as X3D's fields: a turn of a quarter, scales 2 and 3, centre (0.5, 0.25)`);
    const plainOp = textureTransformOf({ origin: [0, 0], axis1: null, scale: null, scale2: null });
    check(plainOp !== null && isUnitTransform(plainOp) && textureTransformOf({ origin: [0, 0], axis1: null, scale: 0, scale2: null }) === null, "an operator with no turn and scale 1 changes nothing, and a zero scale is refused");
    const unitText = readScene(sceneText(`${square}
${styleWith(`IFCBLOBTEXTURE(.T.,.T.,'DIFFUSE',#120,$,'PNG',"0${hex(png22)}")`)}
#120=IFCCARTESIANTRANSFORMATIONOPERATOR2D($,$,#122,1.);
#122=IFCCARTESIANPOINT((0.,0.));`));
    check(!(unitText.warnings ?? []).some((w) => w.includes("texture transform")), "a unit transform is not said in the warnings");

    // a MODULATE image texture (a name, not a file, in the bimcraft and bit-atelier files) is not a diffuse picture: it is
    // skipped before any file is looked up, so it is said as not a picture and never fetched
    const modulate = readScene(sceneText(withTexture(`IFCIMAGETEXTURE(.T.,.T.,'MODULATE',$,$,'cadcraft-material:brick-painted')`)));
    check(modulate.parts.every((p) => p.texture === undefined) && modulate.skipped["texture that isn't a diffuse picture"] === 1 && modulate.skipped["texture image not in the file"] === undefined, `a MODULATE texture named by a URL that is not a file is said as not a picture, not looked up (${JSON.stringify(modulate.skipped)})`);

    // a file that places nothing but declares types with shapes: each type is drawn once, side by side, and the file says so
    const typeOnly = (a: number, b: number): string => `#200=IFCRECTANGLEPROFILEDEF(.AREA.,$,#51,${a},${a});
#201=IFCEXTRUDEDAREASOLID(#200,#17,#16,500.);
#202=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#201));
#203=IFCREPRESENTATIONMAP(#17,#202);
#204=IFCFURNITURETYPE('0000000000000000000010',$,'Crate',$,$,$,(#203),$,$,$,.NOTDEFINED.);
#210=IFCRECTANGLEPROFILEDEF(.AREA.,$,#51,${b},${b});
#211=IFCEXTRUDEDAREASOLID(#210,#17,#16,500.);
#212=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#211));
#213=IFCREPRESENTATIONMAP(#17,#212);
#214=IFCFURNITURETYPE('0000000000000000000011',$,'Box',$,$,$,(#213),$,$,$,.NOTDEFINED.);
#215=IFCRELDECLARES('0000000000000000000012',$,$,$,#1,(#204,#214));`;
    const types = readScene(sceneText(typeOnly(1000, 400)));
    const xs = (name: string): number[] => (types.parts.filter((p) => p.name === name).flatMap((p) => facesOf(p).flatMap((f) => [f[0], f[3], f[6]])));
    const crate = xs("Crate");
    const box = xs("Box");
    const span = (v: number[]): [number, number] => [Math.min(...v), Math.max(...v)];
    check(
      crate.length > 0 && box.length > 0 && near(span(crate)[1] - span(crate)[0], 1) && near(span(box)[0] - span(crate)[1], 0.25) && near(span(box)[1] - span(box)[0], 0.4),
      `a file of two types and no occurrence draws each type once, side by side with a gap a quarter of the first's width (crate ${span(crate)}, box ${span(box)}, metres)`,
    );
    check(types.parts.every((p) => (p.extras as { ifc?: IfcExtras }).ifc?.type === "IfcFurnitureType") && (types.warnings ?? []).some((w) => /places none of its types/.test(w)), `the types' parts carry their class and the file says its types are drawn unplaced (${JSON.stringify(types.warnings)})`);
    const placedToo = readScene(sceneText(`${typeOnly(1000, 400)}\n${square}`));
    check(!placedToo.parts.some((p) => p.name === "Crate" || p.name === "Box") && !(placedToo.warnings ?? []).some((w) => /places none/.test(w)), "a file that places anything leaves its unplaced types out");

    // the public samples: the buildingSMART tessellation examples show their texture on a type, which a building has no
    // occurrence of, so the check places one occurrence of the type's shape in the file's text (only that line is added)
    const withOccurrence = (src: string): string => {
      const map = /#(\d+)\s*=\s*IFCREPRESENTATIONMAP\(/.exec(src);
      const ctx = /#(\d+)\s*=\s*IFCGEOMETRICREPRESENTATIONCONTEXT\(\s*'3D'/.exec(src) ?? /#(\d+)\s*=\s*IFCGEOMETRICREPRESENTATIONCONTEXT\(\$,'Model'/.exec(src);
      if (!map || !ctx) throw new Error("no representation map or context to place");
      const extra = `#9001=IFCCARTESIANPOINT((0.,0.,0.));
#9002=IFCAXIS2PLACEMENT3D(#9001,$,$);
#9003=IFCLOCALPLACEMENT($,#9002);
#9004=IFCCARTESIANTRANSFORMATIONOPERATOR3D($,$,#9001,$,$);
#9005=IFCMAPPEDITEM(#${map[1]},#9004);
#9006=IFCSHAPEREPRESENTATION(#${ctx[1]},'Body','MappedRepresentation',(#9005));
#9007=IFCPRODUCTDEFINITIONSHAPE($,$,(#9006));
#9008=IFCBUILDINGELEMENTPROXY('0000000000000000000003',$,'Occurrence of the sample type',$,$,#9003,#9007,$,$);
`;
      const at = src.lastIndexOf("ENDSEC;");
      return src.slice(0, at) + extra + src.slice(at);
    };
    const samples = process.env.IFC_SAMPLES;
    if (samples) {
      const folder = (rel: string): string => join(samples, "IFC4", "textures", rel);
      const spec = parseIfc(enc(withOccurrence(readFileSync(folder("spec-ifc4x3-add2/tessellation-with-image-texture.ifc"), "utf8"))), reader, { files: new Map([["texture.png", new Uint8Array(readFileSync(folder("spec-ifc4x3-add2/texture.png")))]]) });
      const sp = spec.parts.find((p) => p.texture !== undefined);
      const spUv = uvsOfPart(sp)?.[0] ?? [];
      check(spec.textures?.length === 1 && spec.textures[0].name === "texture.png" && facesOfMaybe(sp).length === 64 && near(spUv[0], 0.5) && near(spUv[1], 0.5) && near(spUv[2], 0.961939766255643) && near(spUv[4], 1), `tessellation-with-image-texture (IFC4X3_ADD2, with a placed occurrence): its texture.png beside it is read, and its 64 faces take the map's (u, v) (${spec.textures?.length} picture, ${facesOfMaybe(sp).length} faces)`);
      check((spec.warnings ?? []).some((w) => w.includes("texture transform (scale 48, centre 0, 0) is not applied")), `tessellation-with-image-texture's TextureTransform (scale 48) is read and said, not applied (${JSON.stringify(spec.warnings)})`);
      const std = parseIfc(enc(withOccurrence(readFileSync(folder("std-ifc4-add2tc1/tessellation-with-image-texture.ifc"), "utf8"))), reader);
      check(std.skipped["texture image not in the file"] === 1 && std.parts.every((p) => p.texture === undefined), "the IFC4 ADD2 TC1 image-texture sample, whose texture.png is not in its folder, is drawn plain and said so");
      const blobFile = parseIfc(enc(withOccurrence(readFileSync(folder("std-ifc4-add2tc1-blob/tessellation-with-blob-texture.ifc"), "utf8"))), reader);
      const bfp = blobFile.textures?.[0]?.image;
      check(blobFile.textures?.length === 1 && blobFile.textures[0].mime === "image/png" && !!bfp && bfp[0] === 0x89 && bfp[1] === 0x50 && blobFile.parts.some((p) => p.texture === 0 && faceCount(p) === 64), `tessellation-with-blob-texture: its IfcBlobTexture's PNG comes in and textures 64 faces (${blobFile.textures?.[0]?.mime})`);
      const bareBlob = parseIfc(new Uint8Array(readFileSync(folder("std-ifc4-add2tc1-blob/tessellation-with-blob-texture.ifc"))), reader);
      check(bareBlob.parts.some((p) => p.texture === 0 && faceCount(p) === 64) && (bareBlob.warnings ?? []).some((w) => /places none/.test(w)), `tessellation-with-blob-texture as it is (its IfcBoilerType placed nowhere): the type is drawn once, textured (${bareBlob.parts.length} parts)`);
      const pixelFile = parseIfc(enc(withOccurrence(readFileSync(folder("std-ifc4-add2tc1-pixel/tessellation-with-pixel-texture.ifc"), "utf8"))), reader);
      const pr = pixelFile.textures?.[0] ? pngRows(pixelFile.textures[0].image) : null;
      // the pixel sample's first value is 0xFF000000 (black), its bottom-left pixel, and its last 0xFFC0C0C0 (light grey) is the top-right one
      check(pixelFile.parts.some((p) => p.texture === 0) && pr !== null && pr[255][0].join(",") === "0,0,0,255" && pr[0][255].join(",") === "192,192,192,255", `tessellation-with-pixel-texture: its 256 × 256 pixels come out as PNG, black at the bottom left and light grey at the top right (${pr?.[255][0]}, ${pr?.[0][255]})`);
    }
  }

  // ---- public files, when a folder is named -------------------------------
  const folder = process.env.IFC_SAMPLES;
  if (folder) {
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.ifc$/i.test(name)) files.push(p);
      }
    };
    walk(folder);
    console.log(`\nIFC_SAMPLES ${folder}: ${files.length} file(s)`);
    console.log("file | schema | length unit | storeys | parts | triangles | parts with psets | spaces | shapes | openings | skipped | result, grouped");
    for (const path of files.sort()) {
      const bytes = new Uint8Array(readFileSync(path));
      const name = path.slice(folder.length + 1);
      let schema = "";
      let unit = "";
      let storeys = 0;
      let openings = 0;
      const groupNames = new Set<string>();
      try {
        // the names are read from the model web-ifc opens, which for an IFC 2x2 or IFC4 draft file has its header's schema
        // renamed as parseIfc renames it (asWebIfc), so the storeys and sites are the ones the reader groups by
        const m = api.OpenModel(asWebIfc(bytes), { COORDINATE_TO_ORIGIN: false });
        schema = api.GetModelSchema(m) ?? "";
        unit = ifcUnit(reader, m, "LENGTHUNIT")?.name ?? "none";
        storeys = api.GetLineIDsWithType(m, lib.IFCBUILDINGSTOREY).size();
        for (let i = 0; i < api.GetLineIDsWithType(m, lib.IFCBUILDINGSTOREY).size(); i++) {
          groupNames.add(String(api.GetLine(m, api.GetLineIDsWithType(m, lib.IFCBUILDINGSTOREY).get(i)).Name?.value ?? ""));
        }
        for (const [cls, fallback] of [[lib.IFCSITE, "Site"], [lib.IFCBUILDING, "Building"]] as const) {
          for (let i = 0; i < api.GetLineIDsWithType(m, cls).size(); i++) {
            groupNames.add(String(api.GetLine(m, api.GetLineIDsWithType(m, cls).get(i)).Name?.value ?? "") || fallback);
          }
        }
        openings = api.GetLineIDsWithType(m, lib.IFCOPENINGELEMENT).size();
        api.CloseModel(m);
      } catch (err) {
        console.log(`${name} | ${schema} | ${unit} | ${storeys} | - | - | - | - | - | ${openings} | - | refused by web-ifc: ${String(err)}`);
        continue;
      }
      try {
        const sm = parseIfc(bytes, reader);
        if (sm.spaceBoundaries?.length) boundaryFiles.push({ name, path, boundaries: sm.spaceBoundaries });
        const tris = sm.parts.reduce((n, p) => n + faceCount(p), 0);
        const withSets = sm.parts.filter((p) => Object.keys((p.extras as { ifc?: IfcExtras } | undefined)?.ifc?.psets ?? {}).length).length;
        const bad = sm.parts.filter((p) => p.tag === "IfcOpeningElement" || faceCount(p) === 0).length;
        check(bad === 0, `${name}: no opening or empty part among ${sm.parts.length}`);
        // the presentation-layer option changes tags only: the same parts and triangles come out
        const layered = parseIfc(bytes, reader, { tagBy: "layer" });
        const triangles = (f: MeshFile): number => f.parts.reduce((n, p) => n + faceCount(p), 0);
        check(layered.parts.length === sm.parts.length && triangles(layered) === tris, `${name}: tagBy "layer" reads the same ${sm.parts.length} parts and ${tris} triangles`);
        // what the file's own lines say, checked against ifcopenshell's reading of the same file (its values are in the notes)
        const ifcOf = (p: MeshPart | undefined): IfcExtras | undefined => (p?.extras as { ifc?: IfcExtras } | undefined)?.ifc;
        const near2 = (a: number | undefined, b: number): boolean => a !== undefined && Math.abs(a - b) < 1e-6;
        if (name === "IFC4/RE19-Sandwich-wall-with-windows.ifc") {
          const layered1 = sm.parts.filter((p) => (ifcOf(p)?.layers?.length ?? 0) > 0);
          check(layered1.length === 7 && layered1.some((p) => ifcOf(p)?.layers?.some((l) => l.thickness === 300)), `${name}: 7 parts have a layer set, one of them 300 mm thick (ifcopenshell: 7 products are given a layer set directly, the two wall types more)`);
          check(near2(sm.georeference?.latitude, 52 + 30 / 60 + (59 + 0.765625) / 3600) && near2(sm.georeference?.longitude, 13 + 23 / 60 + (59 + 0.998626) / 3600), `${name}: IfcSite's (52, 30, 59.765625) and (13, 23, 59.998626) are read as decimal degrees`);
        }
        if (name === "IFC4/AC-20-Smiley-West-10-Bldg.ifc") {
          check(near2(sm.georeference?.latitude, 49.0332445) && near2(sm.georeference?.longitude, 8.39098) && near2(sm.georeference?.elevation, 110), `${name}: the site is at 49.03324°, 8.39098°, 110 m (${sm.georeference?.latitude}, ${sm.georeference?.longitude}, ${sm.georeference?.elevation})`);
        }
        if (name === "IFC4/AC22-Simple-Test-with-Weather.ifc") {
          check(sm.parts.some((p) => ifcOf(p)?.classifications?.some((c) => c.system === "ARCHICAD Klassifizierung" && c.code === "Raum")) === true, `${name}: an element carries its ArchiCAD classification "Raum"`);
          check(layered.parts.some((p) => p.tag === "Wand Aussen") && !sm.parts.some((p) => p.tag === "Wand Aussen"), `${name}: with tagBy "layer" a wall takes its layer "Wand Aussen", and by class it does not`);
        }
        // the walls web-ifc gives no mesh for (ifcopenshell reads them as walls with a bounding box, a 2D annotation or a clipping result)
        if (name === "IFC2X3/WallStandardCase-01A.ifc") check(sm.skipped["IfcWall with no body"] === 4, `${name}: its 4 walls with only a bounding box are counted in skipped (${sm.skipped["IfcWall with no body"]})`);
        if (name === "IFC4/ifcopenshell-bonsai-annotation.ifc") check(sm.skipped["IfcWall with no body"] === 1 && sm.parts.length === 0, `${name}: its wall with only a 2D annotation is counted, not drawn (${JSON.stringify(sm.skipped)})`);
        if (name === "IFC2X3/windows_in_curved_wall_vw.ifc") check(sm.skipped["IfcWallStandardCase with no body"] === 1, `${name}: its curved wall, a clipping result web-ifc can't mesh, is counted in skipped (${JSON.stringify(sm.skipped)})`);
        // the alignments (IFC4X3): a vertical profile continuous from segment to segment, to the file's own heights, and a
        // clothoid and a circular arc on the composite curve that meet the design's next points (the file's values)
        if (name === "IFC4X3_ADD2/infra-unit/LinearPlacement-1.ifc") {
          const v = sm.alignments?.[0]?.vertical ?? [];
          const joins = v.slice(1).map((seg, i) => Math.hypot(seg.points[0][0] - v[i].points[v[i].points.length - 1][0], seg.points[0][1] - v[i].points[v[i].points.length - 1][1]));
          check(v.length === 3 && joins.every((d) => d < 1e-3), `${name}: its 3 vertical segments join to 1e-3 mm (${joins.map((d) => d.toExponential(1)).join(", ")})`);
          check(v.length === 3 && Math.abs(v[1].points[v[1].points.length - 1][1] - 149522.222225) < 1e-3, `${name}: its arc ends at the file's next start height, 149.522222225 m (${v[1]?.points[v[1].points.length - 1][1]} mm)`);
          const c = sm.alignments?.[0]?.curves[0]?.points ?? [];
          const near = (x: number, y: number): boolean => c.some((p) => Math.hypot(p[0] - x, p[1] - y) < 0.01);
          check(near(549662.851380011, -7487.95505445), `${name}: the clothoid ends on the design's next start point (549.662851380011, -7.48795505445) m to 0.01 mm`);
        }
        if (name === "IFC4X3_ADD2/infra-unit/Alignment-ACCA-1.ifc") {
          // the design's arc: radius 500 (turning right), sweep 0.8 rad (400 m), from its start heading, so its chord is 2 R sin(0.4)
          const h0 = 6.13318530717958 - 2 * Math.PI;
          const chord = 2 * 500 * Math.sin(0.4);
          const avg = h0 - 0.4;
          const ex = 549662.851380011 + chord * Math.cos(avg) * 1000;
          const ey = -7487.95505445 + chord * Math.sin(avg) * 1000;
          const c = sm.alignments?.[0]?.curves[0]?.points ?? [];
          const e = c[c.length - 1];
          check(e !== undefined && Math.hypot(e[0] - ex, e[1] - ey) < 1, `${name}: the arc ends where its radius and sweep put it, to 1 mm (${e?.[0].toFixed(3)}, ${e?.[1].toFixed(3)} vs ${ex.toFixed(3)}, ${ey.toFixed(3)})`);
        }
        if (name === "IFC4X3_ADD2/infra-unit/rail-alignment-01-1.ifc") {
          // the Bloss (third-order polynomial spiral) curve starts at curvature 1/300 and ends at 1/1000: its design's radii
          const c = sm.alignments?.[0]?.curves[0]?.points ?? [];
          const th = (i: number): number => Math.atan2(c[i + 1][1] - c[i][1], c[i + 1][0] - c[i][0]);
          const k = 40;
          const ds = Math.hypot(c[k][0] - c[0][0], c[k][1] - c[0][1]) / k;
          const n = c.length - 1;
          const k0 = (th(k) - th(0)) / (k * ds);
          const k1 = (th(n - 1) - th(n - 1 - k)) / (k * ds);
          // the points are in mm, so the radii are 300 000 mm and 1 000 000 mm
          check(Math.abs(k0 * 300000 - 1) < 0.01 && Math.abs(k1 * 1000000 - 1) < 0.01, `${name}: its curvature is 1/300 at the start and 1/1000 at the end (${(1 / k0).toFixed(1)} and ${(1 / k1).toFixed(1)} mm radius)`);
        }
        if (name === "IFC2X3/AP14-Two-Building.ifc") {
          check(sm.parts.some((p) => ifcOf(p)?.layers?.some((l) => l.material === "Default Floor" && l.thickness === 250)), `${name}: its floor's layer set is 250 mm of Default Floor (ifcopenshell: IfcMaterialLayerSet of 250)`);
        }
        if (name === "IFC4/ifcviewer-georef-a.ifc") {
          const mc = sm.georeference?.mapConversion;
          check(mc !== undefined && near2(mc.eastings, 1000) && near2(mc.northings, 2000) && sm.georeference?.crs?.name === "EPSG:3857", `${name}: its map conversion (1000, 2000) is in EPSG:3857`);
        }
        const spaces = sm.parts.filter((p) => p.tag === "IfcSpace").length;
        const shapes = (sm.shapes ?? []).length;
        // every part is its IFC class, and each one that is grouped is grouped under a storey, site or building of the file
        const classed = sm.parts.every((p) => /^Ifc/.test(p.tag ?? ""));
        const grouped = sm.parts.filter((p) => p.group !== undefined);
        const groupOk = grouped.every((p) => groupNames.has(p.group ?? "") || p.group?.startsWith("Storey "));
        check(classed && groupOk, `${name}: every part has its IFC class, and each group is a storey, site or building of the file (${grouped.length} grouped)`);
        console.log(`${name} | ${schema} | ${unit} | ${storeys} | ${sm.parts.length} | ${tris} | ${withSets} | ${spaces} | ${shapes} | ${openings} | ${JSON.stringify(sm.skipped)} | read, ${grouped.length} grouped`);
      } catch (err) {
        console.log(`${name} | ${schema} | ${unit} | ${storeys} | - | - | - | - | - | ${openings} | - | refused: ${String(err)}`);
      }
    }
  }

  // space boundaries against ifcopenshell, one row per public file: the counts by level, the measured areas, and the largest
  // difference of any boundary both readings measure (in m², the oracle's ConnectionGeometry triangulated by the kernel)
  if (process.env.IFC_SAMPLES && boundaryFiles.length) {
    const python = process.env.IFC_PYTHON;
    console.log(`\nspace boundaries (${boundaryFiles.length} file(s)): boundaries, first and second level, measured by Rodeo / ifcopenshell, area sum m² (Rodeo | ifcopenshell), largest per-boundary difference m², spaces whose sums agree`);
    if (!python) console.log("space boundary oracle not run: set IFC_PYTHON to a Python with ifcopenshell (the counts and areas are Rodeo's only)");
    for (const bf of boundaryFiles) {
      const rodeo = bf.boundaries;
      const levels = [0, 1, 2].map((l) => rodeo.filter((b) => b.level === l).length);
      const rodeoSum = rodeo.reduce((n, b) => n + (b.mm2 ?? 0), 0) / 1e6;
      const rodeoMeasured = rodeo.filter((b) => b.mm2 !== null).length;
      if (!python) {
        console.log(`${bf.name} | ${rodeo.length} | ${levels[1] + levels[0]} | ${levels[2]} | ${rodeoMeasured} / - | ${rodeoSum.toFixed(6)} | - | - | -`);
        continue;
      }
      const runOracle = (path: string): OracleBoundary[] =>
        (JSON.parse(execFileSync(python, ["-I", ORACLE, path], { encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] })) as { boundaries: OracleBoundary[] }).boundaries;
      let oracle: OracleBoundary[];
      try {
        oracle = runOracle(bf.path);
      } catch (err) {
        // ifcopenshell 0.9 doesn't open IFC2X_FINAL. The entities a boundary is measured through are IFC2X3's but for
        // IFC 2x's 2D composite curve, which is IFC2X3's composite curve with the same attributes, so a copy of the file
        // relabelled IFC2X3 (the header's schema, and that one entity name) is what the oracle reads instead. Any other
        // refusal is said per file, not counted as a failure.
        const text = readFileSync(bf.path, "latin1");
        let relabelled: OracleBoundary[] | null = null;
        if (/FILE_SCHEMA\s*\(\s*\(\s*'IFC2X_FINAL'/i.test(text)) {
          const copy = join(mkdtempSync(join(tmpdir(), "ifc2x-")), "relabelled.ifc");
          writeFileSync(copy, text.replace(/'IFC2X_FINAL'/i, "'IFC2X3'").replace(/\bIFC2DCOMPOSITECURVE(\s*\()/g, "IFCCOMPOSITECURVE$1"), "latin1");
          try {
            relabelled = runOracle(copy);
            console.log(`note  ${bf.name}: ifcopenshell doesn't read IFC2X_FINAL; the oracle reads a copy relabelled IFC2X3 (its 2D composite curves as composite curves)`);
          } catch {
            relabelled = null;
          }
        }
        if (!relabelled) {
          const why = String((err as { stderr?: unknown }).stderr ?? err).split("\n").filter((l) => /Error/.test(l)).pop() ?? "refused";
          console.log(`${bf.name} | ${rodeo.length} | ${levels[0] + levels[1]} | ${levels[2]} | ${rodeoMeasured} / - | ${rodeoSum.toFixed(6)} | - | oracle refused: ${why.slice(0, 120)} | -`);
          continue;
        }
        oracle = relabelled;
      }
      const byRel = new Map(oracle.map((o) => [o.rel, o]));
      const oLevels = [0, 1, 2].map((l) => oracle.filter((o) => o.level === l).length);
      const oracleSum = oracle.reduce((n, o) => n + (o.area_m2 ?? 0), 0);
      const oracleMeasured = oracle.filter((o) => o.area_m2 !== null).length;
      // the largest difference over the boundaries both read, and the boundaries one reads and the other does not
      let worst = 0;
      let worstRel = -1;
      let bothOnly = 0;
      for (const b of rodeo) {
        const o = byRel.get(b.rel);
        if (!o || b.mm2 === null || o.area_m2 === null) continue;
        bothOnly++;
        const d = Math.abs(b.mm2 / 1e6 - o.area_m2);
        if (d > worst) {
          worst = d;
          worstRel = b.rel;
        }
      }
      // each space's sum over the boundaries both readings measure, Rodeo's against the oracle's
      const spaceSums = new Map<number, { rodeo: number; oracle: number }>();
      for (const b of rodeo) {
        const o = byRel.get(b.rel);
        if (!o || b.mm2 === null || o.area_m2 === null) continue;
        const s = spaceSums.get(b.space) ?? { rodeo: 0, oracle: 0 };
        s.rodeo += b.mm2 / 1e6;
        s.oracle += o.area_m2;
        spaceSums.set(b.space, s);
      }
      const spaces = [...spaceSums.values()];
      const agree = spaces.filter((s) => Math.abs(s.rodeo - s.oracle) <= 1e-6).length;
      console.log(`${bf.name} | ${rodeo.length} | ${levels[0] + levels[1]} | ${levels[2]} | ${rodeoMeasured} / ${oracleMeasured} | ${rodeoSum.toFixed(6)} | ${oracleSum.toFixed(6)} | ${worst.toExponential(2)}${worstRel >= 0 ? ` (#${worstRel})` : ""} | ${agree} of ${spaces.length}`);
      check(levels[0] + levels[1] === oLevels[0] + oLevels[1] && levels[2] === oLevels[2], `${bf.name}: the first and second level counts equal ifcopenshell's (${levels[0] + levels[1]} and ${levels[2]}; ${oLevels[0] + oLevels[1]} and ${oLevels[2]})`);
      // a file whose boundaries carry no surface (no ConnectionGeometry: asunisoft-builtModel, modelscript-simple-building) has
      // no area to compare, so the check is that neither reading measures one, not that some pair agrees
      if (bothOnly > 0) check(worst <= 1e-6, `${bf.name}: every boundary both readings measure agrees to 1e-6 m² (${bothOnly} boundaries, largest difference ${worst.toExponential(2)} m²${worstRel >= 0 ? ` at #${worstRel}` : ""})`);
      else check(rodeoMeasured === 0 && oracleMeasured === 0, `${bf.name}: no boundary of its ${rodeo.length} has a surface in either reading, so there is no area to compare (Rodeo measures ${rodeoMeasured}, ifcopenshell ${oracleMeasured})`);
      check(rodeoMeasured === oracleMeasured, `${bf.name}: the oracle measures every boundary Rodeo does (${rodeoMeasured} and ${oracleMeasured}; in the Clinic, its eight arc-profile extrusions through the oracle's hand reading of their arcs)`);
    }
  }

  // ---- wholes: the parts of an element with no body of its own carry that element as their `whole' ----------------------
  // An IfcRoof and an IfcStair with no representation of their own, each with its parts (two slabs; a flight and a landing),
  // an IfcElementAssembly with a beam, and an IfcWall with a body and a part of its own. The parts of the roof, stair and
  // assembly get their whole (its GlobalId, class, Name and identity attributes); the wall's part gets none, since the wall
  // has a body; a part's whole is the nearest one. Each box is 1000 × 400 × 500 mm.
  const box = (id: number): string[] => [
    `#${id}=IFCEXTRUDEDAREASOLID(#${id + 1},#17,#16,500.);`,
    `#${id + 1}=IFCRECTANGLEPROFILEDEF(.AREA.,$,#51,1000.,400.);`,
    `#${id + 2}=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#${id}));`,
    `#${id + 3}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${id + 2}));`,
  ];
  const shape = (id: number): number => id + 3;
  const wholesText = [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');",
    "FILE_NAME('wholes.ifc','',(''),(''),'','','');",
    "FILE_SCHEMA(('IFC4'));",
    "ENDSEC;",
    "DATA;",
    "#1=IFCPROJECT('PRJ',$,'Check',$,$,$,$,(#7),#8);",
    "#2=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);",
    "#3=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);",
    "#4=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);",
    "#8=IFCUNITASSIGNMENT((#2,#3,#4));",
    "#5=IFCCARTESIANPOINT((0.,0.,0.));",
    "#6=IFCAXIS2PLACEMENT3D(#5,$,$);",
    "#7=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#6,$);",
    "#9=IFCLOCALPLACEMENT($,#6);",
    "#10=IFCSITE('SIT',$,'Site',$,$,#9,$,$,.ELEMENT.,$,$,$,$,$);",
    "#11=IFCBUILDING('BLD',$,'Building',$,$,#9,$,$,.ELEMENT.,$,$,$);",
    "#12=IFCBUILDINGSTOREY('STY',$,'Ground',$,$,#9,$,$,.ELEMENT.,0.);",
    "#13=IFCRELAGGREGATES('R1',$,$,$,#1,(#10));",
    "#14=IFCRELAGGREGATES('R2',$,$,$,#10,(#11));",
    "#15=IFCRELAGGREGATES('R3',$,$,$,#11,(#12));",
    "#16=IFCDIRECTION((0.,0.,1.));",
    "#17=IFCAXIS2PLACEMENT3D(#5,$,$);",
    "#50=IFCCARTESIANPOINT((0.,0.));",
    "#51=IFCAXIS2PLACEMENT2D(#50,$);",
    "#33=IFCLOCALPLACEMENT(#9,#6);",
    ...box(100),
    ...box(200),
    ...box(300),
    ...box(400),
    ...box(500),
    ...box(600),
    ...box(700),
    ...box(800),
    "#60=IFCROOF('RF',$,'Roof 1',$,'Flat',#33,$,'R1',.FLAT_ROOF.);",
    `#61=IFCSLAB('SA',$,'Slab A',$,'roof a',#33,#${shape(100)},$,.ROOF.);`,
    `#62=IFCSLAB('SB',$,'Slab B',$,'roof b',#33,#${shape(200)},$,.ROOF.);`,
    "#63=IFCRELAGGREGATES('RA1',$,$,$,#60,(#61,#62));",
    "#64=IFCSTAIR('ST',$,'Stair 1',$,$,#33,$,$,.STRAIGHT_RUN_STAIR.);",
    `#65=IFCSTAIRFLIGHT('FL',$,'Flight 1',$,$,#33,#${shape(300)},$,$,$,$,$,.STRAIGHT.);`,
    `#66=IFCSLAB('LD',$,'Landing 1',$,$,#33,#${shape(400)},$,.LANDING.);`,
    "#67=IFCRELAGGREGATES('RA2',$,$,$,#64,(#65,#66));",
    "#68=IFCELEMENTASSEMBLY('EA',$,'Assembly 1',$,$,#33,$,$,.NOTDEFINED.,$);",
    `#69=IFCBEAM('BM',$,'Beam 1',$,$,#33,#${shape(500)},$,$);`,
    "#70=IFCRELAGGREGATES('RA3',$,$,$,#68,(#69));",
    `#71=IFCWALL('WB',$,'Wall B',$,$,#33,#${shape(600)},$,$);`,
    `#72=IFCBUILDINGELEMENTPART('WP',$,'Wall part',$,$,#33,#${shape(700)},$,$);`,
    "#73=IFCRELAGGREGATES('RA4',$,$,$,#71,(#72));",
    "#74=IFCRELCONTAINEDINSPATIALSTRUCTURE('RC',$,$,$,(#60,#64,#68,#71),#12);",
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
  const wholesModel = parseIfc(enc(wholesText), reader);
  const ifcOf = (gid: string) => (wholesModel.parts.find((p) => (p.extras as { ifc: IfcExtras } | undefined)?.ifc.globalId === gid)?.extras as { ifc: IfcExtras } | undefined)?.ifc;
  const roofPart = ifcOf("SA");
  check(wholesModel.parts.length === 7, `the wholes file reads its seven parts with bodies (${wholesModel.parts.length} parts)`);
  check(roofPart?.whole?.type === "IfcRoof" && roofPart.whole.globalId === "RF", `a roof's slab part keeps its whole: its class and GlobalId (${roofPart?.whole?.type}, ${roofPart?.whole?.globalId})`);
  check(roofPart?.whole?.name === "Roof 1" && roofPart.whole.predefinedType === "FLAT_ROOF" && roofPart.whole.objectType === "Flat" && roofPart.whole.tag === "R1",
    `the whole keeps its Name, PredefinedType, ObjectType and Tag (${roofPart?.whole?.name}, ${roofPart?.whole?.predefinedType}, ${roofPart?.whole?.objectType}, ${roofPart?.whole?.tag})`);
  check(roofPart?.globalId === "SA" && roofPart.type === "IfcSlab" && roofPart.predefinedType === "ROOF", "the slab keeps its own identity beside its whole");
  const flightPart = ifcOf("FL");
  check(flightPart?.whole?.type === "IfcStair" && flightPart.whole.globalId === "ST" && flightPart.whole.shapeType === undefined && flightPart.whole.name === "Stair 1",
    `a flight's whole is its stair, by GlobalId and Name (${flightPart?.whole?.type}, ${flightPart?.whole?.globalId}, ${flightPart?.whole?.name})`);
  check(ifcOf("LD")?.whole?.globalId === "ST", "a landing of the same stair has the same whole");
  check(ifcOf("BM")?.whole?.type === "IfcElementAssembly" && ifcOf("BM")?.whole?.globalId === "EA", "a beam's whole is its element assembly (a class the writer doesn't write, kept all the same)");
  check(ifcOf("WP")?.whole === undefined, "a part of a wall with a body of its own has no whole");
  check(ifcOf("WB")?.whole === undefined && ifcOf("RF") === undefined, "the wall, and the roof which draws no part, have no whole of their own");
  const wholeProps = ifcWholeProperties(roofPart!.whole!);
  check(wholeProps.find((p) => p.name === "GlobalId")?.value === "RF" && wholeProps.find((p) => p.name === "Class")?.value === "IfcRoof" && wholeProps.find((p) => p.name === "PredefinedType")?.value === "FLAT_ROOF",
    "the 'IFC whole' set gives the whole's GlobalId, Class and PredefinedType");
  const groupOf = (gid: string) => wholesModel.parts.find((p) => (p.extras as { ifc: IfcExtras } | undefined)?.ifc.globalId === gid)?.group;
  check(groupOf("SA") === "Ground" && groupOf("FL") === "Ground", "the parts stay in their storey's group, as before");

  if (failures > 0) {
    console.log(`${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("all checks passed");
}

main();
