// Curtain Wall: a glazed screen along a line. A stick system of mullions and transoms with glass
// between them (doors, solid panels and open bays can be set in any bay), a frameless glass screen on
// channels, sliding doors or bifold doors on tracks, or a shopfront with a stall riser and a door. The
// origin is the wall's start at the floor; it runs along +x, centred on the x axis in thickness.
// The geometry is in @rodeo.build/building (curtainWallShapes.ts, built by building.wasm's op 2601); this
// kind reads its Values, sets the info and the problems.

import type { RecordValue } from "@rodeo.build/vwx";
import {
  CURTAIN_BIFOLD,
  CURTAIN_FRAMELESS,
  CURTAIN_SLIDING,
  CURTAIN_STICK,
  CURTAIN_SYSTEMS,
  curtainBays,
  curtainWallGeometry,
  parsePanels,
  transomsOf,
  type CurtainInput,
} from "@rodeo.build/building/curtainWallShapes";
import { startBuildingWasm } from "../../../app/buildingWasm.ts";
import { registerBuilding } from "../engine.ts";
import { bool, choice, info, length, material, text, type BuildingKind, type BuildContext, type Gesture, type Values } from "../kind.ts";
import type { Built } from "../kit.ts";
import { materialOf } from "../materials.ts";

const STICK = CURTAIN_STICK;
const FRAMELESS = CURTAIN_FRAMELESS;
const SHOPFRONT = "Shopfront";
const SYSTEMS = CURTAIN_SYSTEMS;

const stickish = (v: Values): boolean => v.text("System") === STICK || v.text("System") === SHOPFRONT;

/** The settings each system writes when it is chosen. */
const PRESETS: Readonly<Record<string, Readonly<Record<string, RecordValue>>>> = {
  [STICK]: { BayWidth: 1000, Transoms: "2100", MullionWidth: 50, MullionDepth: 150, TransomWidth: 50, Frame: true, GlassThk: 24, Panels: "" },
  [FRAMELESS]: { BayWidth: 1200, Transoms: "", Frame: false, GlassThk: 12, Panels: "" },
  [CURTAIN_SLIDING]: { BayWidth: 1000, Transoms: "", Frame: false, GlassThk: 24, Panels: "" },
  [CURTAIN_BIFOLD]: { BayWidth: 1000, Transoms: "", Frame: false, GlassThk: 24, Panels: "" },
  [SHOPFRONT]: { BayWidth: 1000, Transoms: "300, 2100", MullionWidth: 50, MullionDepth: 150, TransomWidth: 50, Frame: true, GlassThk: 24, Panels: "*, 1 = Solid; 2, 1 = Door; 2, 2 = Open" },
};

/** The settings as the package's input (the colours of the frame and the panels are set here). */
function inputOf(v: Values, scale: number): CurtainInput {
  const frameMat = v.text("FrameMat");
  const panelMat = v.text("PanelMat");
  return {
    system: v.text("System"),
    length: v.num("Length"),
    height: v.num("Height"),
    bottom: v.num("Bottom"),
    bayWidth: v.num("BayWidth"),
    transoms: v.text("Transoms"),
    mullionWidth: v.num("MullionWidth"),
    mullionDepth: v.num("MullionDepth"),
    transomWidth: v.num("TransomWidth"),
    frame: v.bool("Frame"),
    glassThk: v.num("GlassThk"),
    panels: v.text("Panels"),
    frameMat,
    panelMat,
    frameColor: materialOf(frameMat).color,
    panelColor: materialOf(panelMat).color,
    mark: v.text("Mark"),
    scale,
  };
}

export const curtainWall: BuildingKind = {
  name: "Rodeo Curtain Wall",
  label: "Curtain Wall",
  blurb: "A glazed screen of mullions, transoms and glass, frameless, sliding or bifold doors, or a shopfront",
  place: "linear",
  fields: [
    length("Length", "Length", 4000, { group: "Size" }),
    length("Height", "Height", 2700, { group: "Size" }),
    length("Bottom", "Bottom", 0, { min: -100000, group: "Size" }),
    choice("System", "System", STICK, SYSTEMS, { group: "System" }),
    length("BayWidth", "Bay Width", 1000, { min: 100, group: "Bays" }),
    info("Bays", "Bays", { group: "Bays" }),
    text("Transoms", "Transoms", "2100", { group: "Frame", when: stickish }),
    length("MullionWidth", "Mullion Width", 50, { group: "Frame", when: stickish }),
    length("MullionDepth", "Mullion Depth", 150, { group: "Frame", when: stickish }),
    length("TransomWidth", "Transom Width", 50, { group: "Frame", when: stickish }),
    bool("Frame", "Perimeter Frame", true, { group: "Frame", when: stickish }),
    length("GlassThk", "Glass Thickness", 24, { min: 1, group: "Glass" }),
    text("Panels", "Panels", "", { group: "Panels", when: stickish }),
    material("FrameMat", "Frame Material", "Aluminium Black", { group: "Materials" }),
    material("PanelMat", "Panel Material", "Aluminium", { group: "Materials" }),
    text("Mark", "Mark"),
    info("GlassArea", "Glass Area", { group: "Totals" }),
    info("FrameLength", "Frame Length", { group: "Totals" }),
  ],
  from(g: Gesture): Record<string, RecordValue> {
    // a dragged line sets the wall's length when it is more than 300 mm
    if (g.kind !== "linear" || g.length <= 300) return {};
    return { Length: Math.round(g.length) };
  },
  follow(v, changed): Record<string, RecordValue> {
    // choosing a system writes its settings
    if (!changed.includes("System")) return {};
    return { ...(PRESETS[v.text("System")] ?? {}) };
  },
  problem(v) {
    const L = v.num("Length");
    const H = v.num("Height");
    if (L < 300) return "A curtain wall is at least 300 mm long.";
    if (H < 300) return "A curtain wall is at least 300 mm high.";
    if (!stickish(v)) return null;
    const ts = transomsOf(v.text("Transoms"));
    if (ts === null) return 'Transoms are heights in millimetres separated by commas, such as "2100".';
    if (ts.some((t) => t <= 0 || t >= H)) return "A transom sits between the foot and the head of the wall.";
    const levels = [0, ...ts, H];
    if (levels.some((z, i) => i > 0 && z - levels[i - 1] < 100)) return "Transoms are at least 100 mm apart and clear of the foot and head.";
    const n = curtainBays(L, v.num("BayWidth"));
    if (L / n <= v.num("MullionWidth") + 20) return "The mullions leave no room for glass in a bay.";
    const { rows, bad } = parsePanels(v.text("Panels"));
    if (bad !== null) return `The panel "${bad}" is not "bay, row = Solid, Door or Open", such as "2, 1 = Door".`;
    for (const r of rows) {
      if (r.bay !== "*" && (r.bay < 1 || r.bay > n)) return `There is no bay ${r.bay}: the wall has ${n}.`;
      if (r.row < 1 || r.row > ts.length + 1) return `There is no row ${r.row}: the wall has ${ts.length + 1}.`;
    }
    return null;
  },
  build(v, ctx: BuildContext): Built {
    startBuildingWasm();
    const g = curtainWallGeometry(inputOf(v, ctx.scale));
    return {
      plan: g.plan,
      solids: g.parts,
      data: { Bays: `${g.bays} at ${ctx.len(g.bayWidth)}`, GlassArea: ctx.area(g.glassArea), FrameLength: ctx.len(g.frameLength) },
    };
  },
};

export { parsePanels };

registerBuilding(curtainWall);
