// Railing: a balustrade, glass balustrade or fence along the floor edge it guards. Its corners are
// clicked along that edge (the Path, in the object's own frame); each straight run is divided evenly
// into bays no wider than Post Spacing, with a post at every corner and at both ends. Rails run from
// post face to post face; the infill (balusters, glass panels, bars, cables or pickets) fills each bay.
// The geometry is built by @rodeo.build/building/railingBuildShapes (building.wasm's op 2701 when in use).

import type { Pt, RecordValue } from "@rodeo.build/vwx";
import { registerBuilding } from "../engine.ts";
import { bool, choice, hidden, info, length, material, text, type BuildingKind, type BuildContext, type Gesture, type Values } from "../kind.ts";
import { dist, pt, type Built, type SolidPart } from "../kit.ts";
import { materialOf } from "../materials.ts";
import { BALUSTERS, BARS, CABLES, GLASS, PICKETS, railingBuildGeometry } from "@rodeo.build/building/railingBuildShapes";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";

export { infillFit } from "@rodeo.build/building/railingBuildShapes";

const STYLES = ["Timber Balustrade", "Glass Balustrade", "Steel Bars", "Cable Rail", "Picket Fence", "Custom"];
const INFILLS = [BALUSTERS, GLASS, BARS, CABLES, PICKETS, "None"];

/** What each style writes (Custom writes nothing). */
const PRESETS: Readonly<Record<string, Readonly<Record<string, RecordValue>>>> = {
  "Timber Balustrade": { Height: 1100, Posts: true, PostSpacing: 1200, PostSize: 90, PostShape: "Square", TopRail: true, RailSize: 60, RailDepth: 45, RailShape: "Rectangular", BottomRail: true, BottomGap: 100, Infill: BALUSTERS, InfillGap: 99, InfillSize: 32, PostMat: "Oak", RailMat: "Oak", InfillMat: "Painted Timber White" },
  "Glass Balustrade": { Height: 1100, Posts: true, PostSpacing: 1200, PostSize: 60, PostShape: "Square", TopRail: true, RailSize: 50, RailDepth: 50, RailShape: "Rectangular", BottomRail: true, BottomGap: 0, Infill: GLASS, InfillGap: 99, InfillSize: 32, GlassThk: 12, PostMat: "Stainless Steel", RailMat: "Stainless Steel", InfillMat: "Glass" },
  "Steel Bars": { Height: 1100, Posts: true, PostSpacing: 1200, PostSize: 60, PostShape: "Square", TopRail: true, RailSize: 60, RailDepth: 40, RailShape: "Rectangular", BottomRail: true, BottomGap: 100, Infill: BARS, InfillGap: 99, InfillSize: 12, PostMat: "Steel", RailMat: "Steel", InfillMat: "Steel" },
  "Cable Rail": { Height: 1100, Posts: true, PostSpacing: 1200, PostSize: 60, PostShape: "Square", TopRail: true, RailSize: 50, RailDepth: 50, RailShape: "Rectangular", BottomRail: true, BottomGap: 100, Infill: CABLES, InfillGap: 99, InfillSize: 5, PostMat: "Stainless Steel", RailMat: "Stainless Steel", InfillMat: "Stainless Steel" },
  "Picket Fence": { Height: 1200, Posts: true, PostSpacing: 1200, PostSize: 90, PostShape: "Square", TopRail: true, RailSize: 60, RailDepth: 45, RailShape: "Rectangular", BottomRail: true, BottomGap: 100, Infill: PICKETS, InfillGap: 50, InfillSize: 90, PostMat: "Oak", RailMat: "Oak", InfillMat: "Painted Timber White" },
};

const notGlass = (v: Values): boolean => v.text("Infill") !== GLASS;
const hasInfillSize = (v: Values): boolean => v.text("Infill") !== GLASS && v.text("Infill") !== "None";

/** The corners of the path, without repeats, in the object's frame. */
function cornersOf(v: Values): Pt[] {
  const raw = v.json<Pt[]>("Path", []);
  const out: Pt[] = [];
  for (const p of Array.isArray(raw) ? raw : []) {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) continue;
    const q = pt(p.x, p.y);
    if (!out.length || dist(out[out.length - 1], q) > 1e-6) out.push(q);
  }
  return out;
}

export const railing: BuildingKind = {
  name: "Rodeo Railing",
  label: "Railing",
  blurb: "A balustrade, glass balustrade, steel bar rail, cable rail or picket fence along a path",
  place: "path",
  closed: false,
  minPoints: 2,
  pathField: "Path",
  fields: [
    choice("Style", "Style", "Timber Balustrade", STYLES),
    length("Height", "Height", 1100, { group: "Sizes" }),
    length("Bottom", "Bottom", 0, { min: -100000, group: "Sizes" }),
    bool("Posts", "Posts", true, { group: "Posts" }),
    length("PostSpacing", "Post Spacing", 1200, { group: "Posts" }),
    length("PostSize", "Post Size", 90, { group: "Posts" }),
    choice("PostShape", "Post Shape", "Square", ["Square", "Round"], { group: "Posts" }),
    bool("TopRail", "Top Rail", true, { group: "Handrails" }),
    length("RailSize", "Rail Width", 60, { group: "Handrails" }),
    length("RailDepth", "Rail Depth", 45, { group: "Handrails", when: (v) => v.text("RailShape") !== "Round" }),
    choice("RailShape", "Rail Shape", "Rectangular", ["Rectangular", "Round"], { group: "Handrails" }),
    bool("BottomRail", "Bottom Rail", true, { group: "Handrails" }),
    length("BottomGap", "Bottom Gap", 100, { group: "Handrails", when: (v) => v.bool("BottomRail") }),
    choice("Infill", "Infill", BALUSTERS, INFILLS, { group: "Infill" }),
    length("InfillGap", "Infill Gap", 99, { min: 1, group: "Infill", when: hasInfillSize }),
    length("InfillSize", "Infill Size", 32, { min: 1, group: "Infill", when: hasInfillSize }),
    length("GlassThk", "Glass Thickness", 12, { min: 1, group: "Infill", when: (v) => v.text("Infill") === GLASS }),
    bool("Closed", "Closed", false),
    material("PostMat", "Post Material", "Oak", { group: "Materials" }),
    material("RailMat", "Rail Material", "Oak", { group: "Materials" }),
    material("InfillMat", "Infill Material", "Painted Timber White", { group: "Materials", when: notGlass }),
    text("Mark", "Mark"),
    hidden("Path", "[]"),
    info("Length", "Length", { group: "Totals" }),
    info("PostCount", "Post Count", { group: "Totals" }),
    info("InfillCount", "Infill Count", { group: "Totals" }),
  ],
  from(g: Gesture): Record<string, RecordValue> {
    // a dragged line is a run of two corners; a dragged rectangle, four corners closed
    if (g.kind === "linear") return { Path: JSON.stringify([{ x: 0, y: 0 }, { x: g.length, y: 0 }]) };
    if (g.kind === "rect") return { Path: JSON.stringify([{ x: 0, y: 0 }, { x: g.width, y: 0 }, { x: g.width, y: g.height }, { x: 0, y: g.height }]), Closed: true };
    return {};
  },
  follow(v, changed): Record<string, RecordValue> {
    // choosing a style writes its settings; Custom leaves them as they are
    if (!changed.includes("Style")) return {};
    return { ...(PRESETS[v.text("Style")] ?? {}) };
  },
  problem(v) {
    const pts = cornersOf(v);
    if (pts.length < 2) return "A railing takes a path of two corners or more.";
    if (v.bool("Closed") && pts.length < 3) return "A closed railing takes three corners or more.";
    if (v.num("Height") < 300) return "A railing is at least 300 mm high.";
    if (v.num("PostSpacing") < 300) return "Posts can't be less than 300 mm apart.";
    const picket = v.text("Infill") === PICKETS;
    const rd = v.text("RailShape") === "Round" ? v.num("RailSize") : v.num("RailDepth");
    const taken = (v.bool("BottomRail") ? v.num("BottomGap") + rd : 0) + (v.bool("TopRail") ? rd + (picket ? 150 : 0) : 0);
    if (v.num("Height") - taken < 50) return "The rails take up the whole height.";
    return null;
  },
  build(v: Values, ctx: BuildContext): Built {
    startBuildingWasm();
    const pts = cornersOf(v);
    const g = railingBuildGeometry({
      path: pts,
      closed: v.bool("Closed") && pts.length > 2,
      bottom: v.num("Bottom"),
      height: v.num("Height"),
      infill: v.text("Infill"),
      posts: v.bool("Posts"),
      topRail: v.bool("TopRail"),
      bottomRail: v.bool("BottomRail"),
      roundRail: v.text("RailShape") === "Round",
      railSize: v.num("RailSize"),
      railDepth: v.num("RailDepth"),
      postSize: v.num("PostSize"),
      roundPost: v.text("PostShape") === "Round",
      infillSize: v.num("InfillSize"),
      glassThk: v.num("GlassThk"),
      infillGap: v.num("InfillGap"),
      postSpacing: v.num("PostSpacing"),
      bottomGap: v.num("BottomGap"),
      scale: ctx.scale,
      postFill: materialOf(v.text("PostMat")).color,
      mark: v.text("Mark"),
    });

    const solids: SolidPart[] = [];
    const part = (role: string, material: string, faces: SolidPart["faces"]): void => {
      if (faces.length) solids.push({ role, material, faces });
    };
    part("Post", v.text("PostMat"), g.faces.posts);
    part("Top Rail", v.text("RailMat"), g.faces.topRail);
    part("Bottom Rail", v.text("RailMat"), g.faces.bottomRail);
    part("Baluster", v.text("InfillMat"), g.faces.balusters);
    part("Picket", v.text("InfillMat"), g.faces.pickets);
    part("Bar", v.text("InfillMat"), g.faces.bars);
    part("Cable", v.text("InfillMat"), g.faces.cables);
    part("Glass Panel", "Glass", g.faces.glass);

    return {
      plan: g.plan,
      solids,
      data: { Length: ctx.len(g.length), PostCount: String(g.postCount), InfillCount: String(g.infillCount) },
    };
  },
};

registerBuilding(railing);
