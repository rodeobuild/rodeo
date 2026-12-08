// Checks the REQUESTs answered from a project's attributes (./attributeRequests.ts) by running a
// script through the interpreter against a made-up profile and building material. Run from web/:
//   npx tsx packages/archicad/src/gdl/attributeRequests.check.ts

import type { ArchicadAttributes, ArchicadProfile } from "../attributes.ts";
import { attributeRequests, contourPoints } from "./attributeRequests.ts";
import { run } from "./interp.ts";
import { parse } from "./parser.ts";
import { defaultState, Model3, Plan2, Space, type GdlArray, type Value } from "./runtime.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

// Profile 23: a 0.1 by 0.2 m rectangle in building material 7, and a half disc of 0.1 m radius (its
// straight side on the x axis from 0 to 0.2, the arc turning counter-clockwise back over the top) in 8.
const profile: ArchicadProfile = {
  guid: "p",
  index: 23,
  name: "test",
  parts: [
    { buildingMaterial: 7, fill: 3, fillPen: 4, fillBackgroundPen: -1, contours: [{ points: [{ x: -0.05, y: 0 }, { x: 0.05, y: 0 }, { x: 0.05, y: 0.2 }, { x: -0.05, y: 0.2 }, { x: -0.05, y: 0 }], arcs: [] }] },
    { buildingMaterial: 8, fill: 3, fillPen: 4, fillBackgroundPen: -1, contours: [{ points: [{ x: 0, y: 0 }, { x: 0.2, y: 0 }, { x: 0, y: 0 }], arcs: [{ from: 1, angle: Math.PI }] }] },
  ],
};
const at = { profiles: [profile], buildingMaterials: [{ index: 7, surface: 12 }, { index: 8, surface: 13 }] } as unknown as ArchicadAttributes;

{
  const pts = contourPoints(profile.parts[1].contours[0]);
  const top = pts.find((p) => near(p.x, 0.1) && near(p.y, 0.1));
  const round = pts.slice(1, -1).every((p) => near(Math.hypot(p.x - 0.1, p.y), 0.1));
  check(pts.length === 20 && !!top && round && near(pts[19].x, 0) && near(pts[19].y, 0), `an arc divided every 10 degrees on its circle, through its top, closed (${pts.length} points)`);
}

const script = `
dim types[]
n = 0
r1 = request{2}("Profile_components", 23, n, types)
r2 = request("Profile_default_boundingbox", 23, x0, y0, x1, y1)
dim g[]
r3 = request("Profile_default_geometry", 23, g)
b = 0
r4 = request("Profile_component_info", 23, 2, "gs_profile_bmat", b)
dim s[]
r5 = request("Profile_component_info", 23, 1, "gs_profile_comp_surfaces", s)
m = 0
r6 = request{2}("Building_Material_info", 7, "gs_bmat_surface", m)
sf = 0
r8 = request("Profile_component_info", 23, 2, "gs_profile_surface", sf)
n2 = 5
r7 = request{2}("Profile_components", 99, n2, t2)
end
`;
const vars = new Map<string, Value>();
const warnings = new Map<string, number>();
const space = new Space();
run(parse(script), { script: "3d", vars, globals: new Map(), space, model: new Model3(space), plan: new Plan2(space), state: defaultState(), buffer: [], warnings, request: attributeRequests(at) });
const v = (name: string): Value | undefined => vars.get(name.toUpperCase());
const arr = (name: string): number[] => ((v(name) as GdlArray | undefined)?.data ?? []) as number[];

check(v("r1") === 2 && v("n") === 2 && JSON.stringify(arr("types")) === "[0,0]", `Profile_components: 2 parts, both core (${v("n")}, ${JSON.stringify(arr("types"))})`);
check(v("r2") === 4 && near(Number(v("x0")), -0.05) && near(Number(v("y0")), 0) && near(Number(v("x1")), 0.2) && near(Number(v("y1")), 0.2), `Profile_default_boundingbox: every part's box (${[v("x0"), v("y0"), v("x1"), v("y1")].join(", ")})`);
const g = arr("g");
check(v("r3") === 1 && g[0] === 5 && g[1] === 20 && g.length === 2 + 25 * 5, `Profile_default_geometry: point counts first (${g[0]}, ${g[1]}), then 5 values a point (${g.length})`);
check(near(g[2], -0.05) && near(g[3], 0) && g[4] === 1 && g[5] === 1 && g[6] === 0 && g[2 + 4 * 5 + 4] === -1 && g[2 + 5 * 5 + 4] === 0 && g.at(-1) === -1, "Profile_default_geometry: x, y, edge flags, status 0 and -1 closing each contour");
check(v("r4") === 1 && v("b") === 8, `Profile_component_info gs_profile_bmat: the part's building material (${v("b")})`);
check(v("r5") === 1 && arr("s").length === 5 && arr("s").every((x) => x === 12), `Profile_component_info gs_profile_comp_surfaces: the material's surface on every edge (${JSON.stringify(arr("s"))})`);
check(v("r8") === 1 && v("sf") === 13, `Profile_component_info gs_profile_surface: the part's material's surface (${v("sf")})`);
check(v("r6") === 1 && v("m") === 12, `Building_Material_info gs_bmat_surface (${v("m")})`);
check(v("r7") === 0 && v("n2") === 5 && (warnings.get("request Profile_components") ?? 0) === 1, "a profile the project doesn't have isn't answered, and is counted");

console.log(failures === 0 ? "all passed" : `${failures} failed`);
if (failures) process.exitCode = 1;
