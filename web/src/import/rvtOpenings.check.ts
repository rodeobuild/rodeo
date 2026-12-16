// Checks the holes cut in walls drawn as bodies (rvtOpenings.ts). Run from web/:
//   npx tsx src/import/rvtOpenings.check.ts
// Built here, with no file: a wall body (a closed box along x, 6 in thick, 10 ft high) and a door in it. The
// door's hole is cut: the rays through its box all stop before the cut and all pass after it, the body's
// volume drops by the hole's, and the cut body is still closed. A body that already has the hole is left
// alone, an open body fails its cut and is left as it was, and an opening whose outline is read from IFC cuts
// that outline. With RVT_SAMPLES set to a folder of Revit projects (as rvtBuilding.check.ts takes it), each
// project's body walls with doors are checked the same way once the import has cut them: every door's box
// lets its rays through, and the counts per file are printed.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as rvt from "../../vendor/rvt-rs/rvt.js";
import type { Body } from "@rodeo.build/vwx/building";
import { facesOf, flatFaces } from "@rodeo.build/format";
import { revitBuilding } from "@rodeo.build/rvt/rvtBuilding";
import { readWith } from "@rodeo.build/rvt/rvtModel";
import { type WallBox, type WallFrame, boxTriangles, cutBodyWall, holeRays, ifcOpenings, isClosed, openingBoxIn, outlineIn, parseStep, signedVolume, triangulateBody, wallFrameOf } from "@rodeo.build/rvt/rvtOpenings";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, slack: number): boolean => Math.abs(a - b) <= slack;

rvt.initSync({ module: readFileSync(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url)) });

/** A closed box's faces, as polygon faces (one quad each), from a box in a wall's frame. */
const boxBody = (frame: WallFrame, b: WallBox): Body => {
  const t = boxTriangles(frame, b);
  const faces: number[][] = [];
  for (let k = 0; k < t.length; k += 9) faces.push(t.slice(k, k + 9));
  return { ...flatFaces(faces) };
};
const rays = (bodies: readonly Body[], frame: WallFrame, box: WallBox): number[] => holeRays(bodies.flatMap((b) => triangulateBody(b)), frame, box);

// ---- a wall body and its door, built here -----------------------------------------------------------

// a wall 20 ft along x from (0, 0), 6 in thick (152.4 mm), 10 ft high
const wall = { extrusion: { width_feet: 20, depth_feet: 0.5, height_feet: 10 }, location_feet: [10, 0, 0] as [number, number, number], rotation_radians: 0 };
const frame = wallFrameOf(wall)!;
check(!!frame && near(frame.start[0], 0, 1e-6) && near(frame.len, 6096, 1e-6) && near(frame.thickness, 152.4, 1e-6), `the wall's frame is its middle line, 6096 mm long and 152.4 mm thick (${JSON.stringify(frame && { s: frame.start, l: frame.len, t: frame.thickness })})`);

const WALL_BOX: WallBox = { a0: 0, a1: 6096, n0: -76.2, n1: 76.2, z0: 0, z1: 3000 };
const wallBody = boxBody(frame, WALL_BOX);
const volumeOf = (bodies: readonly Body[]): number => bodies.reduce((v, b) => v + signedVolume(triangulateBody(b)), 0);
const wallVolume = 6096 * 152.4 * 3000;
check(near(volumeOf([wallBody]), wallVolume, wallVolume * 1e-9), `the wall body is a closed box of its volume (${volumeOf([wallBody]).toExponential(4)} mm³)`);
check(isClosed(triangulateBody(wallBody)), "and closed, every edge shared by two triangles");

// a door 1 m wide and 2.1 m high in it, its body a box across the wall's middle
const DOOR_BOX: WallBox = { a0: 2000, a1: 3000, n0: -40, n1: 40, z0: 0, z1: 2100 };
const doorBody = boxBody(frame, DOOR_BOX);
const door = openingBoxIn(frame, facesOf(doorBody));
check(!!door && near(door.a0, 2000, 1e-6) && near(door.a1, 3000, 1e-6) && near(door.z1, 2100, 1e-6), `the door's box in its wall is read from its body (${JSON.stringify(door)})`);

check(rays([wallBody], frame, DOOR_BOX).every((r) => r === 2), `before the cut, every ray through the door's box stops in the solid wall (${rays([wallBody], frame, DOOR_BOX)})`);

const cut = cutBodyWall([wallBody], frame, [{ box: door!, cutter: door!, fromIfc: false }]);
check(cut.cut === 1 && cut.holed === 0 && cut.failed === 0 && cut.partly === 0 && cut.fromIfc === 0, `the door's hole is cut from its own box (${JSON.stringify({ ...cut, bodies: undefined })})`);
const holeVolume = 1000 * 152.4 * 2100;
check(near(volumeOf(cut.bodies), wallVolume - holeVolume, wallVolume * 1e-6), `the body's volume drops by the hole's (${volumeOf(cut.bodies).toExponential(5)} from ${wallVolume.toExponential(5)}, minus ${holeVolume.toExponential(5)})`);
check(cut.bodies.every((b) => isClosed(triangulateBody(b))), "and the body is still closed");
check(rays(cut.bodies, frame, DOOR_BOX).every((r) => r === 0), `after the cut, every ray through the door's box passes (${rays(cut.bodies, frame, DOOR_BOX)})`);
check(rays(cut.bodies, frame, { a0: 4000, a1: 5000, n0: -40, n1: 40, z0: 0, z1: 2100 }).every((r) => r === 2), "and the rays through the wall beside it still stop (control)");

// a body that already has the hole is left as it is
const holed: Body[] = [
  boxBody(frame, { a0: 0, a1: 2000, n0: -76.2, n1: 76.2, z0: 0, z1: 3000 }),
  boxBody(frame, { a0: 3000, a1: 6096, n0: -76.2, n1: 76.2, z0: 0, z1: 3000 }),
  boxBody(frame, { a0: 2000, a1: 3000, n0: -76.2, n1: 76.2, z0: 2100, z1: 3000 }),
];
const already = cutBodyWall(holed, frame, [{ box: door!, cutter: door!, fromIfc: false }]);
check(already.holed === 1 && already.cut === 0 && already.bodies.length === holed.length, "a body with the hole already is counted as holed and not cut");

// an open body cannot be cut: its door stays as it was
// the same body with its first triangle taken away
const tris = triangulateBody(wallBody);
const openFaces: number[][] = [];
for (let k = 9; k < tris.length; k += 9) openFaces.push(tris.slice(k, k + 9));
const open: Body = { ...flatFaces(openFaces) };
const failed = cutBodyWall([open], frame, [{ box: door!, cutter: door!, fromIfc: false }]);
check(failed.failed === 1 && failed.cut === 0 && failed.bodies.length === 1 && triangulateBody(failed.bodies[0]).length === tris.length - 9, "a body with an open surface is not cut: counted as failed, and drawn as it was");

// a hole half in the body: the rays that stop and those that pass disagree, so the wall is left alone
const half: Body[] = [boxBody(frame, { a0: 0, a1: 2500, n0: -76.2, n1: 76.2, z0: 0, z1: 3000 }), boxBody(frame, { a0: 2500, a1: 6096, n0: -76.2, n1: 76.2, z0: 0, z1: 3000 })];
const partly = cutBodyWall(half, frame, [{ box: { a0: 2000, a1: 2600, n0: -40, n1: 40, z0: 0, z1: 2100 }, cutter: { a0: 2000, a1: 2600, n0: -40, n1: 40, z0: 0, z1: 2100 }, fromIfc: false }]);
check(partly.cut === 0 && partly.bodies.length === 2, "an opening the body is only part open at is left alone");

// the opening's own outline from IFC cuts its own depth: a 0.8 m by 0.12 m opening, 2.1 m high, in a wall on the x axis
const STEP = `ISO-10303-21;
DATA;
#1=IFCCARTESIANPOINT((0.,0.,0.));
#2=IFCDIRECTION((0.,0.,1.));
#3=IFCDIRECTION((1.,0.,0.));
#4=IFCAXIS2PLACEMENT3D(#1,#2,#3);
#5=IFCLOCALPLACEMENT($,#4);
#6=IFCCARTESIANPOINT((3.048,0.,3.));
#7=IFCAXIS2PLACEMENT3D(#6,#2,#3);
#8=IFCLOCALPLACEMENT(#5,#7);
#9=IFCCARTESIANPOINT((0.,0.,0.));
#10=IFCAXIS2PLACEMENT3D(#9,#2,#3);
#11=IFCCARTESIANPOINT((0.,0.));
#12=IFCDIRECTION((1.,0.));
#13=IFCAXIS2PLACEMENT2D(#11,#12);
#14=IFCRECTANGLEPROFILEDEF(.AREA.,$,#13,0.8,0.12);
#15=IFCEXTRUDEDAREASOLID(#14,#10,#2,2.1);
#16=IFCSHAPEREPRESENTATION(#17,'Body','SweptSolid',(#15));
#17=IFCPRODUCTDEFINITIONSHAPE($,$,(#16));
#18=IFCOPENINGELEMENT('0000000000000000000000',#5,'Opening for Single-Flush:800 x 2100:4001',$,$,#8,#17,'4001',.OPENING.);
#19=IFCWALL('0000000000000000000001',#5,'Basic Wall:Generic - 6":2001',$,$,#8,#17,'2001',.NOTDEFINED.);
#20=IFCDOOR('0000000000000000000002',#5,'Single-Flush:800 x 2100:4001',$,$,#8,#17,'4001',2.1,0.8,.DOOR.,$,$);
#21=IFCRELVOIDSELEMENT('0000000000000000000003',#5,$,$,#19,#18);
#22=IFCRELFILLSELEMENT('0000000000000000000004',#5,$,$,#18,#20);
ENDSEC;
END-ISO-10303-21;`;
const { openings, skipped } = ifcOpenings(STEP);
check(skipped === 0 && openings.length === 1, `the IFC opening is read (${openings.length} read, ${skipped} skipped)`);
const o = openings[0];
check(o?.element === "4001" && o.host === "2001" && o.filling === "4001", `its element, its host wall and its filling door are its Element IDs (${o?.element}, ${o?.host}, ${o?.filling})`);
check(!!o && near(o.xDim, 800, 1e-6) && near(o.yDim, 120, 1e-6) && near(o.depth, 2100, 1e-6), `its profile is 800 by 120 mm, 2100 mm deep (${o && [o.xDim, o.yDim, o.depth]})`);
check(!!o && near(o.centre[0], 3048, 1e-3) && near(o.centre[1], 0, 1e-3) && near(o.centre[2], 3000 + 1050, 1e-3), `its centre is at its placement, half its height up (${o && o.centre.map((v) => v.toFixed(1))})`);
const outline = o ? outlineIn(frame, o) : null;
check(!!outline && near(outline.a0, 2648, 1e-3) && near(outline.a1, 3448, 1e-3) && near(outline.z0, 3000, 1e-3) && near(outline.z1, 5100, 1e-3), `in its wall, along 2648 to 3448 mm and up from 3000 to 5100 mm (${JSON.stringify(outline)})`);
check(!!outline && near(outline.n1 - outline.n0, 120, 1e-6), "a shallower opening (120 mm, against the wall's 152.4) cuts its own depth, not the whole wall");

// a quote inside a STEP string is written twice, and a line the reader can't take is left out, not thrown
{
  const ents = parseStep("#1=IFCSPACE('0aB',#2,'Children''s Bedroom',$,.T.,(1.5,-2.E-3));\n#2=IFCOWNERHISTORY(@);\n#3=IFCLABEL('it''s');");
  const room = ents.get(1);
  check(room?.args[2] === "Children's Bedroom" && room.args[3] === null && JSON.stringify(room.args[4]) === '{"enum":"T"}' && JSON.stringify(room.args[5]) === "[1.5,-0.002]", `a doubled quote is one quote in its string (${JSON.stringify(room?.args)})`);
  check(!ents.has(2) && ents.get(3)?.args[0] === "it's", "a line it can't read is left out and the next is read");
}

// ---- the Revit projects, if a folder of them is named ----------------------------------------------

const samples = process.env.RVT_SAMPLES;
if (samples) {
  const names = readdirSync(samples)
    .filter((n) => /\.rvt$/i.test(n))
    .sort();
  check(names.length > 0, `RVT_SAMPLES holds Revit projects (${names.length})`);
  for (const name of names) {
    try {
      const bytes = new Uint8Array(readFileSync(join(samples, name)));
      const read = readWith(rvt, bytes);
      const built = revitBuilding(read, name, undefined, undefined, () => rvt.modelToIfcStep(read.model));
      const ents = read.model.entities;
      // each wall drawn as a body that holds doors or windows: every door's box lets its rays through the drawn body
      const bodyWalls = ents
        .map((e, i) => ({ e, i }))
        .filter(({ e, i }) => e.kind === "BuildingElement" && e.ifc_type === "IFCWALL" && e.solid_shape && ents.some((d) => d.kind === "BuildingElement" && (d.ifc_type === "IFCDOOR" || d.ifc_type === "IFCWINDOW") && d.host_element_index === i));
      let walls = 0;
      let doors = 0;
      let through = 0;
      const blocked: string[] = [];
      for (const { e, i } of bodyWalls) {
        const fr = wallFrameOf(e);
        const id = e.name?.split(":").pop();
        const drawn = built.objects.find((o) => o.properties.Revit?.find((p) => p.name === "Element ID")?.value === Number(id) && built.categories[o.category]?.name === "Walls");
        if (!fr || !drawn) {
          blocked.push(`${id} not drawn`);
          continue;
        }
        walls++;
        for (const d of ents.filter((x) => x.kind === "BuildingElement" && (x.ifc_type === "IFCDOOR" || x.ifc_type === "IFCWINDOW") && x.host_element_index === i)) {
          const dId = d.name?.split(":").pop();
          const dOpening = built.openings.find((o) => o.properties.Revit?.find((p) => p.name === "Element ID")?.value === Number(dId));
          const box = dOpening && openingBoxIn(fr, dOpening.bodies.flatMap((b) => facesOf(b)));
          if (!box) continue;
          doors++;
          const r = rays(drawn.bodies, fr, box);
          if (r.every((x) => x === 0)) through++;
          else blocked.push(`${dId} ${r.join("/")}`);
        }
      }
      check(blocked.length === 0 && (bodyWalls.length === 0 || walls > 0), `${name}: ${walls} body walls with ${doors} doors or windows, every door's rays pass through its wall body (${through} of ${doors}${blocked.length ? `; not: ${blocked.join(", ")}` : ""})`);
      console.log(`     ${name}: ${built.notes.filter((n) => /walls drawn as bodies|drawn as a body/.test(n)).join(" | ") || "no body wall's door in the notes"}`);
    } catch (err) {
      check(false, `${name}: reads (${err instanceof Error ? err.message : String(err)})`);
    }
  }
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
if (failures) process.exitCode = 1;
