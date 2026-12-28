// Checks the axis-only elements of the IFC reader under Node (read.ts, axisGroupOf): a railing, a pipe or a covering
// whose only shape is its axis curve comes in as 3D lines on a group of its own, named after it and of its class, in
// metres, z up, through its placement. Run from web/:
//   npx tsx packages/ifc/src/ifcAxis.check.ts
// The file is built here, in IFC4 millimetres: a polyline axis (a railing, Curve3D), a trimmed circle on an IfcCircle
// (a pipe, Axis), a composite of two polylines (a covering), and a rail placed high up. The shapes that must NOT become
// lines are in it too: an element with a Body that is a box (it has a mesh), a Body that is only a curve (a Body is not
// an axis: counted as no body), and a gradient curve (not read here: counted as no body).

import type { IfcAPI } from "web-ifc";
import { parseIfc, type IfcMeshFile, type IfcReader } from "./read.ts";
import type { MeshTreeGroup } from "@rodeo.build/vwx/meshFile";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

/** An IFC4 file in millimetres: a site, a building and a storey, then the elements listed in `body`. */
function file(body: string): string {
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('axis.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'Axis',$,$,$,$,(#7),#8);
#2=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#3=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);
#4=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);
#8=IFCUNITASSIGNMENT((#2,#3,#4));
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
#18=IFCRECTANGLEPROFILEDEF(.AREA.,$,#51,100.,100.);
#19=IFCEXTRUDEDAREASOLID(#18,#17,#16,1000.);
${body}
ENDSEC;
END-ISO-10303-21;
`;
}

const pt = (id: number, x: number, y: number, z: number): string => `#${id}=IFCCARTESIANPOINT((${x}.,${y}.,${z}.));`;

// the five elements that come in as lines, then the ones that must not
const LINES = [
  // 1. a railing: an IfcPolyline on Curve3D, with a corner (sharp) at its middle; placed at 1,000 mm up
  pt(101, 0, 0, 0) + pt(102, 2000, 0, 0) + pt(103, 2000, 3000, 0),
  "#104=IFCPOLYLINE((#101,#102,#103));",
  "#105=IFCSHAPEREPRESENTATION(#7,'Axis','Curve3D',(#104));",
  "#106=IFCPRODUCTDEFINITIONSHAPE($,$,(#105));",
  "#107=IFCCARTESIANPOINT((0.,0.,1000.));\n#108=IFCAXIS2PLACEMENT3D(#107,$,$);\n#109=IFCLOCALPLACEMENT(#9,#108);",
  "#110=IFCRAILING('RAIL1',$,'Rail A',$,$,#109,#106,$,$);",
  // 2. a pipe: a trimmed circle (radius 500 mm, a quarter turn) on an IfcCircle
  "#120=IFCAXIS2PLACEMENT3D(#5,$,$);",
  "#121=IFCCIRCLE(#120,500.);",
  "#122=IFCTRIMMEDCURVE(#121,(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(1.5707963267949)),.T.,.PARAMETER.);",
  "#123=IFCSHAPEREPRESENTATION(#7,'Axis','Curve3D',(#122));",
  "#124=IFCPRODUCTDEFINITIONSHAPE($,$,(#123));",
  "#125=IFCPIPESEGMENT('PIPE1',$,'Pipe B',$,$,#9,#124,$,$);",
  // 3. a covering: a composite of two polylines, Axis on Curve2D (heights 0)
  pt(131, 0, 4000, 0) + pt(132, 3000, 4000, 0) + pt(133, 3000, 6000, 0),
  "#134=IFCPOLYLINE((#131,#132));",
  "#135=IFCPOLYLINE((#132,#133));",
  "#1361=IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#134);\n#1362=IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#135);\n#136=IFCCOMPOSITECURVE((#1361,#1362),.F.);",
  "#137=IFCSHAPEREPRESENTATION(#7,'Axis','Curve2D',(#136));",
  "#138=IFCPRODUCTDEFINITIONSHAPE($,$,(#137));",
  "#139=IFCCOVERING('COV1',$,'Covering C',$,$,#9,#138,$,$,$);",
  // 4. a rail with an axis AND a box body: the box is its mesh, so it is a mesh (and not lines)
  "#140=IFCSHAPEREPRESENTATION(#7,'Axis','Curve3D',(#104));",
  "#141=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#19));",
  "#142=IFCPRODUCTDEFINITIONSHAPE($,$,(#140,#141));",
  "#143=IFCRAILING('RAIL2',$,'Rail D',$,$,#109,#142,$,$);",
  // 5. a rail whose Body is only a curve: a Body is not an axis, so it is counted as having no body, not drawn as lines
  "#150=IFCSHAPEREPRESENTATION(#7,'Axis','Curve3D',(#104));",
  "#151=IFCSHAPEREPRESENTATION(#7,'Body','Curve3D',(#104));",
  "#152=IFCPRODUCTDEFINITIONSHAPE($,$,(#150,#151));",
  "#153=IFCRAILING('RAIL3',$,'Rail E',$,$,#109,#152,$,$);",
  // 6. a gradient curve: read by no one here, so the element is counted as having no body and is not drawn
  "#160=IFCGRADIENTCURVE(#104,#104,(IFCSEGMENT(.CONTINUOUS.,$,$)),.F.,$);",
  "#161=IFCSHAPEREPRESENTATION(#7,'Axis','Curve3D',(#160));",
  "#162=IFCPRODUCTDEFINITIONSHAPE($,$,(#161));",
  "#163=IFCRAILING('RAIL4',$,'Rail F',$,$,#109,#162,$,$);",
  "#170=IFCRELCONTAINEDINSPATIALSTRUCTURE('GC1',$,$,$,(#110,#125,#139,#143,#153,#163),#12);",
].join("\n");

async function main(): Promise<void> {
  const lib = await import("web-ifc");
  const api: IfcAPI = new lib.IfcAPI();
  await api.Init();
  const reader: IfcReader = { lib, api };
  const mf: IfcMeshFile = parseIfc(enc(file(LINES)), reader);
  const groups: MeshTreeGroup[] = mf.tree?.top.groups ?? [];
  const byName = new Map(groups.map((g) => [g.name, g]));
  console.log(`groups: ${groups.map((g) => `${g.name} (${g.tag}, ${g.lines?.length ?? 0} lines)`).join("; ")}`);
  console.log(`skipped: ${JSON.stringify(mf.skipped)}`);

  const rail = byName.get("Rail A");
  check(rail !== undefined && rail.tag === "IfcRailing", "a railing on an Axis curve comes in as a group named after it, of its class");
  // the polyline's corners, through the placement (1,000 mm up), in metres z up
  const pts = rail?.lines?.[0]?.points ?? [];
  check(pts.length === 9 && near(pts[0]!, 0, 1e-9) && near(pts[2]!, 1, 1e-9), `railing: first corner at (0, 0, 1) m (${pts.slice(0, 3).join(", ")})`);
  check(near(pts[3]!, 2, 1e-9) && near(pts[4]!, 0, 1e-9) && near(pts[5]!, 1, 1e-9), "railing: second corner at (2, 0, 1) m");
  check(near(pts[6]!, 2, 1e-9) && near(pts[7]!, 3, 1e-9) && near(pts[8]!, 1, 1e-9), "railing: the sharp corner at (2, 3, 1) m, no corner lost");

  const pipe = byName.get("Pipe B");
  check(pipe?.tag === "IfcPipeSegment" && (pipe.lines?.length ?? 0) === 1, "a pipe on a trimmed circle comes in as one line of its class");
  const arc = pipe?.lines?.[0]?.points ?? [];
  const n = arc.length / 3;
  check(n >= 3, `the arc has points (${n})`);
  check(near(arc[0]!, 0.5, 1e-6) && near(arc[1]!, 0, 1e-6) && near(arc[2]!, 0, 1e-6), `the arc starts at (0.5, 0, 0) m (${arc.slice(0, 3).join(", ")})`);
  const last = arc.length - 3;
  check(near(arc[last]!, 0, 1e-3) && near(arc[last + 1]!, 0.5, 1e-3), `the arc ends a quarter turn on at (0, 0.5, 0) m (${arc.slice(last, last + 2).join(", ")})`);
  for (let k = 0; k < n; k++) {
    const r = Math.hypot(arc[3 * k]!, arc[3 * k + 1]!);
    if (!near(r, 0.5, 1e-6)) {
      check(false, `arc point ${k} is on the circle (r ${r})`);
      break;
    }
  }

  const cov = byName.get("Covering C");
  // the two segments join at (3, 4) m: one continuous line of three corners, in metres
  const cline = cov?.lines?.[0]?.points ?? [];
  check(cov?.tag === "IfcCovering" && (cov.lines?.length ?? 0) === 1 && cline.length === 9, `a covering of two joined polylines comes in as one line of three corners (${cline.length / 3})`);
  check(near(cline[0]!, 0, 1e-9) && near(cline[1]!, 4, 1e-9) && near(cline[6]!, 3, 1e-9) && near(cline[7]!, 6, 1e-9), "covering: its corners at (0, 4) and (3, 6) m");

  check(byName.get("Rail D") === undefined && namedParts(mf, "Rail D") === 1, "a rail with a box body is a mesh, not lines");
  check(byName.get("Rail E") === undefined, "a rail whose body is only a curve is not drawn as lines");
  check(byName.get("Rail F") === undefined, "a curve with no points is not drawn as lines (counted as no body)");
  check((mf.skipped?.["IfcRailing with no body"] ?? 0) === 2, `the two left out are counted (${mf.skipped?.["IfcRailing with no body"]})`);

  console.log(failures ? `${failures} failed` : "all ok");
  process.exit(failures ? 1 : 0);
}

/** The mesh parts of a file's tree with a name, at the top or in any group. */
function namedParts(mf: IfcMeshFile, name: string): number {
  const walk = (n: { parts: { name: string }[]; groups: MeshTreeGroup[] }): number =>
    n.parts.filter((p) => p.name === name).length + n.groups.reduce((k, g) => k + walk(g), 0);
  return mf.tree ? walk(mf.tree.top) : mf.parts.filter((p) => p.name === name).length;
}

await main();
