// Checks the IFC reader under Node. Run from web/:
//   npx tsx src/import/ifc.check.ts
//   IFC_SAMPLES=/path/to/folder npx tsx src/import/ifc.check.ts   (also walks every .ifc in the folder)
// Built here, in code: a millimetre file (a wall with a property set, a quantity set, an opening and a
// box of 3 m × 2 m × 0.3 m), the same wall in inches (a conversion-based unit), the wall zipped (an
// IFC-ZIP) and zipped twice, an IFC-XML file (refused), a text that isn't STEP (refused), and a STEP file
// of another schema (refused). What each proves is printed beside it. With IFC_SAMPLES, each file in the
// folder prints one row: schema, length unit, storeys, parts, triangles, parts with property sets,
// openings seen, what was skipped, and whether it read or was refused.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { IfcAPI } from "web-ifc";
import type { MeshFile } from "./mesh.ts";
import { ifcUnit, parseIfc, type IfcExtras, type IfcReader } from "./ifc.ts";
import { zipFiles } from "../export/zip.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;

/** The model's box in metres, y up, as the reader gives it. */
function extents(mf: MeshFile): number[] {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of mf.parts) for (const f of p.faces) for (let i = 0; i < f.length; i += 3) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], f[i + k]);
    hi[k] = Math.max(hi[k], f[i + k]);
  }
  return hi.map((h, k) => h - lo[k]);
}

/** A STEP file of IFC4 with one wall: a box of x, y and depth (file units), its property sets and quantities. */
function wallFile(o: { units: "milli" | "inch"; box: [number, number, number]; thickness: number; length: number; area: number }): string {
  const units =
    o.units === "milli"
      ? `#2=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);\n#3=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);\n#4=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);\n#8=IFCUNITASSIGNMENT((#2,#3,#4));`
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

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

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
  check(part.faces.length === 12, `its box is 12 triangles (${part.faces.length})`);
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

  // ---- the inch wall: a conversion-based unit -------------------------------
  const inch = enc(wallFile({ units: "inch", box: [120, 8, 96], thickness: 2, length: 120, area: 6 }));
  const lu = ifcUnit(reader, api.OpenModel(inch, { COORDINATE_TO_ORIGIN: false }), "LENGTHUNIT", 1);
  check(lu?.name === "inch" && near(lu.scale, 25.4, 1e-9), `an inch file's length unit is a conversion of a metre: 25.4 mm (${lu?.name}, ${lu?.scale})`);
  const mi = parseIfc(inch, reader);
  const ei = extents(mi);
  check(near(ei[0], 3.048, 1e-6) && near(ei[1], 2.4384, 1e-6), `web-ifc applies the inch: 120 × 96 in is 3.048 × 2.4384 m (${ei[0].toFixed(4)} × ${ei[1].toFixed(4)})`);
  const ii = (mi.parts[0]?.extras as { ifc: IfcExtras }).ifc;
  check(ii.psets["Pset_WallCommon"]?.find((p) => p.name === "Thickness")?.value === 50.8, "an inch Thickness of 2 in is 50.8 mm");
  check(ii.psets["Qto_WallBaseQuantities"]?.find((p) => p.name === "Length")?.value === 3048, "an inch Length of 120 in is 3048 mm");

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
  let otherRefused = "";
  try {
    parseIfc(enc("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('x'),'2;1');\nFILE_NAME('a.stp','',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\n#1=CARTESIAN_POINT('',(0.,0.,0.));\nENDSEC;\nEND-ISO-10303-21;\n"), reader);
  } catch (err) {
    otherRefused = String(err);
  }
  check(otherRefused !== "", `a STEP file of another schema is refused (${otherRefused.replace("Error: ", "")})`);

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
    console.log("file | schema | length unit | storeys | parts | triangles | parts with psets | openings | skipped | result, grouped");
    for (const path of files.sort()) {
      const bytes = new Uint8Array(readFileSync(path));
      const name = path.slice(folder.length + 1);
      let schema = "";
      let unit = "";
      let storeys = 0;
      let openings = 0;
      let storeyNames = new Set<string>();
      try {
        const m = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
        schema = api.GetModelSchema(m) ?? "";
        unit = ifcUnit(reader, m, "LENGTHUNIT", 1)?.name ?? "none";
        storeys = api.GetLineIDsWithType(m, lib.IFCBUILDINGSTOREY).size();
        for (let i = 0; i < api.GetLineIDsWithType(m, lib.IFCBUILDINGSTOREY).size(); i++) {
          storeyNames.add(String(api.GetLine(m, api.GetLineIDsWithType(m, lib.IFCBUILDINGSTOREY).get(i)).Name?.value ?? ""));
        }
        openings = api.GetLineIDsWithType(m, lib.IFCOPENINGELEMENT).size();
        api.CloseModel(m);
      } catch (err) {
        console.log(`${name} | ${schema} | ${unit} | ${storeys} | - | - | - | ${openings} | - | refused by web-ifc: ${String(err)}`);
        continue;
      }
      try {
        const sm = parseIfc(bytes, reader);
        const tris = sm.parts.reduce((n, p) => n + p.faces.length, 0);
        const withSets = sm.parts.filter((p) => Object.keys((p.extras as { ifc?: IfcExtras } | undefined)?.ifc?.psets ?? {}).length).length;
        const bad = sm.parts.filter((p) => p.tag === "IfcOpeningElement" || p.faces.length === 0).length;
        check(bad === 0, `${name}: no opening or empty part among ${sm.parts.length}`);
        // every part is its IFC class, and each one that is grouped is grouped under a storey of the file
        const classed = sm.parts.every((p) => /^Ifc/.test(p.tag ?? ""));
        const grouped = sm.parts.filter((p) => p.group !== undefined);
        const storeyed = grouped.every((p) => storeyNames.has(p.group ?? "") || p.group?.startsWith("Storey "));
        check(classed && storeyed, `${name}: every part has its IFC class, and each group is one of the file's storeys (${grouped.length} grouped)`);
        console.log(`${name} | ${schema} | ${unit} | ${storeys} | ${sm.parts.length} | ${tris} | ${withSets} | ${openings} | ${JSON.stringify(sm.skipped)} | read, ${grouped.length} grouped`);
      } catch (err) {
        console.log(`${name} | ${schema} | ${unit} | ${storeys} | - | - | - | ${openings} | - | refused: ${String(err)}`);
      }
    }
  }

  if (failures > 0) {
    console.log(`${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("all checks passed");
}

main();
