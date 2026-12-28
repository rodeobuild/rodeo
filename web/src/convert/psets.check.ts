// Checks that the converter keeps an IFC element's property sets as records on its meshes, as the editor's import
// does (app/meshProperties.ts): a wall with a Pset_WallCommon gives a record format of that name, and a file with no
// sets gives none. Run from web/:
//   node_modules/.bin/tsx --expose-gc src/convert/psets.check.ts

import "./node.ts";
import { readAny } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const enc = (s: string) => new TextEncoder().encode(s);
const head = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('wall.ifc','2026-12-28',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'Pset probe',$,$,$,$,(),#2);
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
`;
const tail = `ENDSEC;
END-ISO-10303-21;
`;
const withSets = `${head}#15=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);
#16=IFCPROPERTYSINGLEVALUE('Reference',$,IFCLABEL('W-01'),$);
#17=IFCPROPERTYSET('0O3q0Mybn76eiXvZYgcbTk',$,'Pset_WallCommon',$,(#15,#16));
#18=IFCRELDEFINESBYPROPERTIES('1bXWv5V0P1cBGvGmBCzP4p',$,$,$,(#14),#17);
${tail}`;

async function formats(text: string): Promise<string[]> {
  const drawing = await readAny(enc(text), "wall.ifc");
  return drawing.session.doc.recordFormats().map((f) => f.name);
}

const setNames = await formats(withSets);
check(setNames.includes("Pset_WallCommon"), `a wall's Pset_WallCommon is a record format (got ${setNames.join(", ") || "none"})`);
const bare = await formats(`${head}${tail}`);
check(!bare.some((n) => n.startsWith("Pset_")), "a wall with no sets gives no Pset record format");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
