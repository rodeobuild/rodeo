// Checks openvwx.doc.meshes and openvwx.doc.meshDigests on a blank drawing with walls (Node, no browser):
//   npx tsx src/features/plugins/meshes.check.ts
// Every shown object's faces, by top-level object; a digest that stays for untouched objects and
// moves for a moved, recoloured or renamed one; deleted and hidden-layer objects left out; ids
// inside a group giving the group; the bootstrap's openvwx.on. Exits 1 when a check fails.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { workerSource } from "./bootstrap.ts";
import { type CallEnv, dispatch } from "./dispatch.ts";
import type { PluginMesh } from "./meshes.ts";

let failures = 0;
let passes = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${!ok && detail ? `  (${detail})` : ""}`);
}

const s = openVwx(blankDrawing("mm"), "live.vwx");
const layer = s.doc.layers().find((l) => l.kind === "design");
if (!layer) throw new Error("a blank drawing has a design layer");
const kind = s.wallTemplates()[0];
const walls = [
  s.addWall(layer.id, { x: 0, y: 0 }, { x: 5000, y: 0 }, kind.id),
  s.addWall(layer.id, { x: 0, y: 3000 }, { x: 5000, y: 3000 }, kind.id),
  s.addWall(layer.id, { x: 0, y: 6000 }, { x: 5000, y: 6000 }, kind.id),
];
const env: CallEnv = { session: s, activeLayerId: layer.id, selection: [] };
const meshes = (ids?: string[]): PluginMesh[] => dispatch("doc.meshes", ids ? [ids] : [], env) as PluginMesh[];
const digests = (): Record<string, string> => dispatch("doc.meshDigests", [], env) as Record<string, string>;

const all = meshes();
check("every wall has faces", walls.every((id) => all.some((m) => m.id === id)), `${all.length} objects`);
const first = all.find((m) => m.id === walls[0]);
check("a wall's faces are whole triangles", !!first && first.parts.length > 0 && first.parts.every((p) => p.triangles.length > 0 && p.triangles.length % 9 === 0));
check("a wall says its layer and kind", !!first && first.layerId === layer.id && first.layer === layer.name && first.kind.length > 0, first ? `${first.kind} on ${first.layer}` : "");
check("a part has a colour and opacity", !!first && /^#[0-9a-f]{6}$/i.test(first.parts[0].color) && first.parts[0].opacity > 0 && first.parts[0].opacity <= 1);
const zs = first ? Array.from(first.parts[0].triangles.filter((_, i) => i % 3 === 2)) : [];
check("a wall stands up from 0 in millimetres, z up", zs.length > 0 && Math.min(...zs) >= -1 && Math.max(...zs) > 500, `z ${Math.min(...zs)}..${Math.max(...zs)}`);
check("meshes are copies the plug-in owns", !!first && first.parts[0].triangles.buffer !== s.doc.model3d().find((m) => m.objectId === walls[0])?.triangles.buffer);

const d0 = digests();
check("a digest per shown object, as meshes gives", walls.every((id) => typeof d0[id] === "string" && d0[id] === all.find((m) => m.id === id)?.digest));
check("digests are steady with nothing changed", JSON.stringify(digests()) === JSON.stringify(d0));

s.moveObjects([walls[1]], 0, 500);
const d1 = digests();
check("a moved wall's digest changes", d1[walls[1]] !== d0[walls[1]]);
check("untouched walls keep their digests", d1[walls[0]] === d0[walls[0]] && d1[walls[2]] === d0[walls[2]]);

s.setObjectName(walls[2], "North wall");
const d2 = digests();
check("a renamed wall's digest changes", d2[walls[2]] !== d1[walls[2]] && d2[walls[0]] === d1[walls[0]]);
check("meshes gives the new name", meshes([walls[2]])[0]?.name === "North wall");

// an extrude takes its fill's colour in 3D (a wall its style's)
const [box] = s.extrudeObjects([s.addObject(layer.id, { kind: "rect", x0: 6000, y0: 0, x1: 7000, y1: 1000 })], 1000);
const before = meshes([box])[0]?.parts.map((p) => p.color).join();
const d3 = digests();
s.setAttributes([box], { fillFore: s.addColors(["#c03020"])[0], fillPattern: 1 });
const after = meshes([box])[0]?.parts.map((p) => p.color).join();
check("a recoloured object's digest follows its colour", !!before && !!after && after !== before && digests()[box] !== d3[box], `${before} -> ${after}`);
s.deleteObjects([box]);

check("ids pick only those objects", meshes([walls[1]]).map((m) => m.id).join() === walls[1]);
check("an unknown id is left out", meshes(["not-an-object"]).length === 0);

s.deleteObjects([walls[1]]);
const d4 = digests();
check("a deleted wall has no digest", !(walls[1] in d4) && walls[0] in d4 && walls[2] in d4);
check("a deleted wall's id gives nothing", meshes([walls[1]]).length === 0);

// an object inside a group: its id gives the group, which is what 3D shows and picks
const group = s.groupObjects([walls[0], walls[2]]);
const d5 = digests();
check("grouped walls are one object", group in d5 && !(walls[0] in d5) && !(walls[2] in d5), Object.keys(d5).join());
check("an id inside a group gives the group", meshes([walls[0]]).map((m) => m.id).join() === group);
check("a group's faces hold both walls", (meshes([group])[0]?.parts.reduce((n, p) => n + p.triangles.length, 0) ?? 0) >= 2 * (first?.parts.reduce((n, p) => n + p.triangles.length, 0) ?? 1) * 0.9);

// what the editor's 3D view shows decides, when it is given
const shown: CallEnv = { ...env, shownModel: () => ({ meshes: s.doc.model3d(), layers: new Set<string>() }) };
check("no layer shown, no meshes", (dispatch("doc.meshes", [], shown) as PluginMesh[]).length === 0 && Object.keys(dispatch("doc.meshDigests", [], shown) as object).length === 0);
s.setLayerVisibility(layer.id, "hidden");
check("a hidden layer's objects are left out", meshes().length === 0);

check("doc.meshes refuses ids that aren't a list", ((): boolean => {
  try {
    dispatch("doc.meshes", ["a"], env);
    return false;
  } catch {
    return true;
  }
})());

// the bootstrap offers openvwx.on, and hands "event" messages to its handlers
const src = workerSource("").source;
check("the bootstrap offers openvwx.on", src.includes("on: function (event, handler)") && src.includes('m.type === "event"') && src.includes('type: "listen"'));

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
