// Checks that a plain .zip holding one .ifc opens as that IFC, the same as the .ifc itself, and that a zip with
// two .ifc files or none is still refused. Run from web/:
//   node_modules/.bin/tsx --expose-gc src/convert/zipIfc.check.ts

import "./node.ts";
import { zipFiles } from "@rodeo.build/codecs";
import { describe, readAny } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const enc = (s: string) => new TextEncoder().encode(s);
const ifc = enc(`ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('wall.ifc','2026-12-27',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'Zip probe',$,$,$,$,(),#2);
#2=IFCUNITASSIGNMENT((#3));
#3=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#4=IFCCARTESIANPOINT((0.,0.,0.));
#5=IFCAXIS2PLACEMENT3D(#4,$,$);
#6=IFCLOCALPLACEMENT($,#5);
#7=IFCAXIS2PLACEMENT2D(#4,$);
#8=IFCRECTANGLEPROFILEDEF(.AREA.,$,#7,3000.,300.);
#9=IFCDIRECTION((0.,0.,1.));
#10=IFCEXTRUDEDAREASOLID(#8,#5,#9,2000.);
#11=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#5,$);
#12=IFCSHAPEREPRESENTATION(#11,'Body','SweptSolid',(#10));
#13=IFCPRODUCTDEFINITIONSHAPE($,$,(#12));
#14=IFCWALL('2O2Fr$t4X7Zf8NOew3FLKG',$,'Wall',$,$,#6,#13,$,$);
ENDSEC;
END-ISO-10303-21;
`);

const bare = await readAny(ifc, "wall.ifc");
const zipped = await readAny(zipFiles([["wall.ifc", ifc]]), "wall.zip").catch((err) => {
  console.log(`     refused: ${String(err).replace("Error: ", "")}`);
  return null;
});
check(zipped?.from === "ifc", `a .zip holding one .ifc opens as IFC (from ${zipped?.from ?? "nothing"})`);
check(zipped !== null && zipped.from === bare.from && describe(zipped).layers.length === describe(bare).layers.length, "the zipped file reads the same as the .ifc");

let twoRefused = "";
try {
  await readAny(zipFiles([["a.ifc", ifc], ["b.ifc", ifc]]), "two.zip");
} catch (err) {
  twoRefused = String(err);
}
check(twoRefused !== "", `a .zip with two .ifc files is refused (${twoRefused.replace("Error: ", "")})`);

let noneRefused = "";
try {
  await readAny(zipFiles([["notes.txt", enc("hello")]]), "none.zip");
} catch (err) {
  noneRefused = String(err);
}
check(/doesn't read \.zip files/.test(noneRefused), `a .zip with no .ifc is still refused by name (${noneRefused.replace("Error: ", "")})`);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("zipIfc.check.ts: all checks passed");
