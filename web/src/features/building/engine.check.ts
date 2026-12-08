// Checks the building objects' engine under Node on a blank drawing. Run from web/:
//   npx tsx src/features/building/engine.check.ts [--kind <file>]
// The kit's solids are closed and face out; every kind builds sound plan items and solids from its
// starting settings, the same each time; each is placed in a blank drawing as a plug-in object holding
// its drawing, stands at the right height on a raised layer, reads back with its settings, is drawn
// again when one changes, undoes, and the drawing saves and reopens with it. Nothing is drawn on screen.

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { buildingKinds, buildingOf, buildingsIn, contextOf, editBuilding, fieldSpecs, pathOf, placeBuilding, placeOnRing, renderBuilding, valuesProblem } from "./engine.ts";
import { valuesOf } from "./kind.ts";
import "./kinds/index.ts";
import { bar, boundsOf, box, cylinder, facesProblem, offsetRing, prism, rectRing, ringArea, roundBar, slopedPrism, volume } from "./kit.ts";
import { formatLayers, layersThickness, parseLayers } from "./layers.ts";
import { MATERIALS, materialOf } from "./materials.ts";
import { planSvg, solidsSvg } from "./picture.ts";

// --kind <file> also checks a kind whose file kinds/index.ts doesn't import yet
for (let i = 2; i < process.argv.length; i++) if (process.argv[i] === "--kind") await import(pathToFileURL(resolve(process.argv[++i])).href);

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

// the kit
{
  check(near(volume(box(0, 0, 0, 1000, 500, 200)), 1e8), "a box's volume is its sides multiplied, its faces facing out");
  const holed = prism(rectRing(0, 0, 1000, 1000), 0, 100, [rectRing(200, 200, 400, 400)]);
  check(near(volume(holed), (1e6 - 4e4) * 100) && facesProblem(holed) === null, "a prism with a hole has the volume left");
  check(near(volume(prism([...rectRing(0, 0, 10, 10)].reverse(), 5, 0)), 500), "a prism takes its ring either way round and its heights in either order");
  const wedge = slopedPrism(rectRing(0, 0, 1000, 1000), () => 0, (p) => p.x);
  check(near(volume(wedge), 5e8) && wedge.every((f) => f.length >= 9), "a wedge is half its box, with no face of two corners");
  check(near(volume(cylinder({ x: 0, y: 0 }, 100, 0, 1000, 64)), Math.PI * 1e7, 0.01), "a cylinder of 64 sides is within 1% of round");
  check(near(volume(bar([[0, 0, 0], [1000, 0, 0]], 50, 100)), 5e6), "a straight bar's volume is its section times its length");
  check(near(volume(bar([[0, 0, 0], [0, 0, 1000]], 50, 100)), 5e6), "an upright bar is as sound as a level one");
  const bent = bar([[0, 0, 0], [1000, 0, 0], [1000, 1000, 0]], 50, 50);
  check(volume(bent) > 4.5e6 && volume(bent) < 5.5e6 && boundsOf(bent)!.max[0] <= 1025.01, "a bar bent a quarter turn is mitred, as wide at the bend as along it");
  const rail = bar([[0, 0, 900], [2000, 0, 2300], [3000, 0, 2300]], 60, 40);
  check(volume(rail) > 0 && facesProblem(rail) === null, "a bar that rises and levels out faces out");
  check(near(volume(roundBar([[0, 0, 0], [0, 500, 0]], 20, 32)), Math.PI * 400 * 500, 0.01), "a round bar is a cylinder on its side");
  check(near(Math.abs(ringArea(offsetRing(rectRing(0, 0, 1000, 1000), 100))), 1.44e6), "a square moved out 100 is 200 wider each way");
  const layers = parseLayers("Finish | Oak | 20; Screed | Screed | 65;; Bad | Oak | 0; Brick | Brick Red | 102 | 0 | -150");
  check(layers.length === 3 && layersThickness(layers) === 187 && layers[2].bottomOffset === -150 && parseLayers(formatLayers(layers)).length === 3, "a build-up's text gives its layers, and back");
  check(MATERIALS.every((m) => /^#[0-9a-f]{6}$/.test(m.color)) && new Set(MATERIALS.map((m) => m.label)).size === MATERIALS.length && materialOf("oak").label === "Oak" && materialOf("No such").color === "#b9b9b4", "materials are named once each, coloured, and found by name");
}

const kinds = buildingKinds();
check(kinds.length > 0, `${kinds.length} kinds of building object`);
const ring = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
/** the settings a kind is checked with: its own, and an outline for those drawn from one */
const startOf = (kind: (typeof kinds)[number]): Record<string, string> => (kind.pathField ? { [kind.pathField]: JSON.stringify(kind.closed === false ? ring.slice(0, 3) : ring) } : {});

for (const kind of kinds) {
  check(fieldSpecs(kind).length === kind.fields.length && valuesProblem(kind, valuesOf(kind).all()) === null, `${kind.label}: its starting settings are good`);
  let built;
  try {
    built = renderBuilding(kind, startOf(kind), contextOf(50, "Millimeters"));
  } catch (err) {
    check(false, `${kind.label}: builds from its starting settings (${(err as Error).message})`);
    continue;
  }
  const faces = built.solids.flatMap((p) => p.faces);
  check(built.plan.length > 0 && built.solids.length > 0 && faces.length > 0, `${kind.label}: ${built.plan.length} plan items and ${built.solids.length} parts of ${faces.length} faces`);
  check(built.solids.every((p) => p.role && volume(p.faces) > 0), `${kind.label}: every part is named and closed, its faces facing out (${built.solids.filter((p) => !(volume(p.faces) > 0)).map((p) => p.role).join(", ") || "all"})`);
  check(JSON.stringify(renderBuilding(kind, startOf(kind), contextOf(50, "Millimeters"))) === JSON.stringify(built), `${kind.label}: the same settings draw the same thing`);
  const infos = kind.fields.filter((f) => f.type === "info").map((f) => f.name);
  check(infos.every((name) => typeof built.data?.[name] === "string" && built.data[name] !== ""), `${kind.label}: its worked-out values are filled in (${infos.join(", ") || "none"})`);
  check(planSvg(built.plan).includes("<svg") && solidsSvg(built).includes("<path"), `${kind.label}: its pictures draw`);
}

// in a drawing
{
  const s = openVwx(blankDrawing("mm"), "building.vwx");
  const layer = s.doc.layers()[0];
  const placed: string[] = [];
  s.batch(() => {
    kinds.forEach((kind, i) => {
      const at = { x: i * 12000, y: 0 };
      placed.push(kind.pathField ? placeOnRing(s, layer.id, kind, (kind.closed === false ? ring.slice(0, 3) : ring).map((p) => ({ x: p.x + at.x, y: p.y })), {}) : placeBuilding(s, layer.id, kind, at, 30));
    });
  });
  check(buildingsIn(s).length === kinds.length, "the drawing lists every one placed");
  const model = s.doc.model3d();
  for (const [i, id] of placed.entries()) {
    const kind = kinds[i];
    const found = buildingOf(s, id);
    const parts = s.doc.objects(layer.id).filter((o) => o.parentId === id);
    const want = renderBuilding(kind, found?.values ?? {}, contextOf(layer.scale || 1, s.doc.info.units));
    const mine = model.filter((m) => m.objectId === id);
    check(found?.kind === kind && parts.length >= want.plan.length && mine.length >= 1, `${kind.label}: it is a plug-in object holding its drawing (${parts.length} plan objects for ${want.plan.length} items, ${mine.length} meshes for ${want.solids.length} parts)`);
    const zs = mine.flatMap((m) => Array.from(m.triangles).filter((_, k) => k % 3 === 2));
    const box3 = boundsOf(want.solids.flatMap((p) => p.faces))!;
    check(mine.length > 0 && near(Math.min(...zs), box3.min[2], 1e-3) && near(Math.max(...zs), box3.max[2], 1e-3), `${kind.label}: its 3D stands where its builder put it (${Math.round(Math.min(...zs))} to ${Math.round(Math.max(...zs))} mm)`);
    if (kind.pathField) check(pathOf(s, id)?.points.length === (kind.closed === false ? 3 : 4), `${kind.label}: its corners read back`);
    // a number setting changed, then undone
    const field = kind.fields.find((f) => (f.type === "length" || f.type === "number") && typeof f.value === "number" && f.value > 0) ?? kind.fields.find((f) => f.type === "length");
    if (field) {
      const before = found!.values[field.name] as number;
      // a size that starts at 0 means "the usual size": half a metre is a size any kind takes
      const next = before > 0 ? before * 1.1 : 500;
      s.batch(() => editBuilding(s, id, { [field.name]: next }));
      check(near(buildingOf(s, id)!.values[field.name] as number, next), `${kind.label}: ${field.label} changes and it is drawn again`);
      s.undo();
      check(buildingOf(s, id)!.values[field.name] === before, `${kind.label}: undo puts it back`);
    }
  }
  let refused = false;
  try {
    s.batch(() => editBuilding(s, placed[0], { [kinds[0].fields.find((f) => f.type === "length" || f.type === "number")?.name ?? "x"]: "wide" }));
  } catch {
    refused = true;
  }
  check(refused, "a number that isn't one is refused");

  // on a layer standing above the ground the 3D rises with it
  const high = s.createLayer("Upper", "design");
  s.setLayerElevation(high, 3000);
  const kind = kinds[0];
  const up = s.batch(() => (kind.pathField ? placeOnRing(s, high, kind, ring, {}) : placeBuilding(s, high, kind, { x: 0, y: 0 })));
  const built = renderBuilding(kind, buildingOf(s, up)!.values, contextOf(1));
  const b = boundsOf(built.solids.flatMap((p) => p.faces))!;
  const zs = s.doc.model3d().filter((m) => m.objectId === up).flatMap((m) => Array.from(m.triangles).filter((_, k) => k % 3 === 2));
  check(near(Math.min(...zs), b.min[2] + 3000, 1e-3) && near(Math.max(...zs), b.max[2] + 3000, 1e-3), `on a layer 3000 up, ${kind.label} stands 3000 higher (${Math.round(Math.min(...zs))} to ${Math.round(Math.max(...zs))})`);

  const again = openVwx(s.doc.toBytes(), "building.vwx");
  check(buildingsIn(again).length === kinds.length + 1, "saved and reopened, every one is still a building object");
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
