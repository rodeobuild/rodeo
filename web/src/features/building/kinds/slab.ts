// Slab: a floor, deck or flat roof over any outline, made of layers. Its outline is clicked corner by
// corner (or dragged as a rectangle); the Reshape tool moves its corners afterwards and Clip Surface
// cuts holes in it. The layers stack down from its top: "Finish | Oak | 20; Screed | Screed | 65; …".

import type { Pt, RecordValue } from "../../../core/index.ts";
import { registerBuilding } from "../engine.ts";
import { choice, hidden, info, length, text, type BuildingKind, type Values } from "../kind.ts";
import { cleanRing, offsetRing, pathLength, planPoly, planText, prism, ringArea, centroid, type PlanItem, type SolidPart } from "../kit.ts";
import { layersThickness, parseLayers, type BuildUp } from "../layers.ts";
import { materialOf } from "../materials.ts";

export const SLAB_BUILD_UPS: readonly BuildUp[] = [
  { label: "Concrete Ground Floor", layers: "Finish | Oak | 20; Screed | Screed | 65; Insulation | Rigid Insulation | 100; Slab | Concrete | 150" },
  { label: "Timber Upper Floor", layers: "Boards | Pine | 22; Joists | Softwood Framing | 220; Ceiling | Plasterboard | 13" },
  { label: "Concrete Upper Floor", layers: "Finish | Carpet Grey | 10; Screed | Screed | 50; Slab | Concrete | 200" },
  { label: "Flat Roof Deck", layers: "Membrane | Roof Membrane | 5; Insulation | Rigid Insulation | 150; Deck | Plywood | 18; Joists | Softwood Framing | 200; Ceiling | Plasterboard | 13" },
  { label: "Terrace", layers: "Paving | Paving | 40; Bedding | Gravel | 50; Slab | Concrete | 150" },
  { label: "Plain Concrete", layers: "Slab | Concrete | 200" },
];
const CUSTOM = "Custom";

const outlineOf = (v: Values): Pt[] => cleanRing(v.json<Pt[]>("Path", []));
const holesOf = (v: Values): Pt[][] => v.json<Pt[][]>("Holes", []).map((h) => cleanRing(h)).filter((h) => h.length >= 3);

export const slab: BuildingKind = {
  name: "Rodeo Slab",
  label: "Slab",
  blurb: "A floor, deck or flat roof over any outline, in layers",
  place: "path",
  closed: true,
  minPoints: 3,
  pathField: "Path",
  fields: [
    text("Mark", "Mark"),
    choice("BuildUp", "Build-Up", SLAB_BUILD_UPS[0].label, [...SLAB_BUILD_UPS.map((b) => b.label), CUSTOM]),
    text("Layers", "Layers", SLAB_BUILD_UPS[0].layers),
    length("Top", "Top Height", 0, { min: -100000 }),
    length("EdgeOffset", "Edge Offset", 0, { min: -5000 }),
    info("Thickness", "Thickness", { group: "Sizes" }),
    info("Area", "Area", { group: "Sizes" }),
    info("Perimeter", "Perimeter", { group: "Sizes" }),
    info("Volume", "Volume", { group: "Sizes" }),
    hidden("Path", "[]"),
    hidden("Holes", "[]"),
  ],
  from(g): Record<string, RecordValue> {
    // a dragged rectangle is an outline of four corners
    if (g.kind !== "rect") return {};
    return { Path: JSON.stringify([{ x: 0, y: 0 }, { x: g.width, y: 0 }, { x: g.width, y: g.height }, { x: 0, y: g.height }]) };
  },
  follow(v, changed): Record<string, RecordValue> {
    // choosing a build-up writes its layers; typing layers of one's own makes it Custom
    if (changed.includes("BuildUp")) {
      const preset = SLAB_BUILD_UPS.find((b) => b.label === v.text("BuildUp"));
      return preset ? { Layers: preset.layers } : {};
    }
    if (changed.includes("Layers")) return { BuildUp: SLAB_BUILD_UPS.find((b) => b.layers === v.text("Layers"))?.label ?? CUSTOM };
    return {};
  },
  problem(v) {
    if (outlineOf(v).length < 3 || Math.abs(ringArea(outlineOf(v))) < 1) return "A slab takes an outline of three corners or more.";
    if (!parseLayers(v.text("Layers")).length) return 'A slab needs a layer: a name, a material and a thickness, such as "Slab | Concrete | 200".';
    return null;
  },
  build(v, ctx) {
    const layers = parseLayers(v.text("Layers"));
    const ring = offsetRing(outlineOf(v), v.num("EdgeOffset"));
    const holes = holesOf(v);
    const top = v.num("Top");
    const solids: SolidPart[] = [];
    let z = top;
    for (const layer of layers) {
      solids.push({ role: layer.name, material: layer.material, faces: prism(ring, z - layer.thickness, z, holes) });
      z -= layer.thickness;
    }
    const area = Math.abs(ringArea(ring)) - holes.reduce((sum, h) => sum + Math.abs(ringArea(h)), 0);
    const thickness = layersThickness(layers);
    const tint = materialOf(layers[0].material).color;
    const plan: PlanItem[] = [planPoly(ring, true, { weight: 0.25, fill: tint, opacity: 0.12 }), ...holes.map((h) => planPoly(h, true, { weight: 0.18, fill: "#ffffff" }))];
    const mark = v.text("Mark").trim();
    if (mark) plan.push(planText(centroid(ring), mark, 2.5 * ctx.scale));
    return {
      plan,
      solids,
      data: {
        Thickness: ctx.len(thickness),
        Area: ctx.area(area),
        Perimeter: ctx.len(pathLength(ring, true)),
        Volume: ctx.volume(area * thickness),
      },
    };
  },
};

registerBuilding(slab);
