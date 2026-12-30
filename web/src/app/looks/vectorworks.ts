// View › Work Like › Vectorworks: Vectorworks 2026 for Windows in its Architect workspace, light to start
// (View › Appearance › Dark gives its dark greys; the colours are in vectorworks.css).
// Its menu bar and menus are Rodeo's own (Rodeo's menus already follow Vectorworks'), the bars
// over the drawing are laid out as Vectorworks has them, and the palettes sit in the same two
// sidebars: Basic, Tool Sets and Snapping on the left; Object Info with Navigation and Attributes
// as its tabs, and Resource Manager, on the right. There is no ribbon, toolbar, toolbox, command
// line or status bar: Vectorworks has none of them.
//
// Its keys are Vectorworks' own default shortcuts (its Keyboard Shortcuts list, 2026; 2025 agrees
// except where the ledger says): the tools' keys, the menu commands' keys and the number pad. Where
// the Windows and Mac lists differ the key is chosen by IS_MAC. Keys that need code are in vwKeys.ts.
import "./vectorworks.css";
import { IS_MAC } from "../menu.ts";
import type { ToolId } from "../state.ts";
import { again, dim, nextMode } from "./extra.ts";
import { classStep, DESELECT, layerStep, nudge, pan, ZOOM_IN_TWICE, ZOOM_OUT_TWICE } from "./vwKeys.ts";
import type { Command, LookSpec } from "./types.ts";

const m = (path: string): Command => ({ menu: path });
const t = (tool: ToolId, mode?: string): Command => (mode === undefined ? { tool } : { tool, mode });
/** The key Windows gives, or the Mac's where the Mac list gives another (Attribute Mapping is Shift+A, Option+A). */
const os = (win: string, mac: string): string => (IS_MAC ? mac : win);

export const look: LookSpec = {
  id: "vectorworks",
  name: "Vectorworks",
  theme: "light",
  menus: null,
  // Rodeo's palette is called "Resources"; Vectorworks' is the Resource Manager
  terms: { Resources: "Resource Manager" },
  palettes: {
    basic: { where: "left", order: 0, collapsed: false },
    toolsets: { where: "left", order: 1, weight: 400 },
    snapping: { where: "left", order: 2 },
    objectInfo: { where: "right", order: 0, weight: 420 },
    resources: { where: "right", order: 1, weight: 360 },
    navigation: { where: "right", tabOf: "objectInfo" },
    attributes: { where: "right", tabOf: "objectInfo" },
    visualization: { where: "hidden" },
    workingPlanes: { where: "hidden" },
    agents: { where: "hidden" },
  },
  docks: { left: 210, right: 300 },
  topBar: false,
  menuBar: true,
  modeBar: "options",
  viewBar: "hud",
  snapPill: false,
  rails: false,
  // Vectorworks' tool letters and numbers are the only single keys that pick tools: Rodeo's are off
  toolKeys: "own",
  keys: {
    // Basic palette. X and C pressed twice quickly do what Vectorworks does: X X deselects, C C zooms in by two
    x: again("select", DESELECT),
    c: again("zoom", ZOOM_IN_TWICE),
    h: t("pan"),
    "⇧c": t("flyover"),
    "1": t("text"),
    "Alt+1": t("callout"),
    "0": t("locus"),
    "Alt+0": t("symbol"),
    "2": t("line"),
    "Alt+2": t("doubleline"),
    "4": t("rect"),
    "Alt+4": t("roundrect"),
    "6": t("circle"),
    "Alt+6": t("oval"),
    "3": t("arc"),
    "Alt+3": t("quarterarc"),
    "Alt+5": t("freehand"),
    "5": t("polyline"),
    "8": t("polygon"),
    "Alt+8": t("dlpolygon"),
    "Alt+Shift+R": t("regpoly"),
    "Alt+Shift+S": t("spiral"),
    "⇧e": t("eyedropper"),
    v: t("visibility"),
    [os("⇧a", "Alt+A")]: t("attrmap"),
    "-": t("reshape"),
    "Alt+=": t("rotate"),
    "=": t("mirror"),
    l: t("split"),
    [os(";", "Alt+L")]: t("connect"),
    "Alt+Shift+L": t("trim"),
    "7": t("fillet"),
    "Alt+7": t("chamfer"),
    "⇧-": t("offset"),
    [os("⇧n", "Alt+C")]: t("clip"),
    "⇧m": t("moveby"),

    // Building Shell tool set
    "9": t("wall"),
    "Alt+J": t("walljoin"),
    "Alt+Shift+D": t("door"),
    [os("⇧d", "Alt+Shift+W")]: t("window"),

    // 3D Modeling tool set. Set Working Plane is Rodeo's menu row (a tool in Vectorworks)
    "⇧1": m("Modify › Working Plane › Set Working Plane"),
    "Alt+Shift+1": t("alignplane"),
    "⇧r": t("pushpull"),
    "⇧0": t("locus3d"),
    "⇧3": t("sphere"),
    "Alt+Shift+3": t("hemisphere"),
    "⇧f": t("filletedge"),
    "⇧j": t("chamferedge"),
    "⇧g": t("shellsolid"),
    "⇧k": t("loftsurface"),
    "⇧l": t("extract"),
    "⇧;": t("project"),
    [os("⇧'", "⇧a")]: t("analysis"),

    // Visualization tool set
    "⇧u": t("walkthrough"),
    "⇧v": t("translateview"),
    "⇧z": t("light"),

    // Dims/Notes tool set: Angular and Radial Dimension (Constrained Linear is left out, see the ledger)
    ".": dim("angular"),
    ",": dim("radial"),

    // Tools' modes: U, I, O, P, [ and ] go round the active tool's first six groups of modes
    u: nextMode(0),
    i: nextMode(1),
    o: nextMode(2),
    p: nextMode(3),
    "[": nextMode(4),
    "]": nextMode(5),

    // Miscellaneous keys that Rodeo has a command for
    r: m("Edit › Repeat Last Command"),
    m: m("View › Multiple View Panes › Enable Multiple View Panes"),

    // Number pad: the standard views
    Num0: m("View › Standard Views › Top/Plan"),
    Num1: m("View › Standard Views › Left Isometric"),
    Num2: m("View › Standard Views › Front"),
    Num3: m("View › Standard Views › Right Isometric"),
    Num4: m("View › Standard Views › Left"),
    Num5: m("View › Standard Views › Top"),
    Num6: m("View › Standard Views › Right"),
    Num7: m("View › Standard Views › Left Rear Isometric"),
    Num8: m("View › Standard Views › Back"),
    Num9: m("View › Standard Views › Right Rear Isometric"),

    // Arrow keys: the arrow pans the drawing, Shift+arrow nudges the selection, Shift+Ctrl+arrow moves
    // it ten steps, Ctrl+up and down switch the layer, Ctrl+left and right the class
    ArrowLeft: pan("ArrowLeft"),
    ArrowRight: pan("ArrowRight"),
    ArrowUp: pan("ArrowUp"),
    ArrowDown: pan("ArrowDown"),
    "⇧ArrowLeft": nudge("ArrowLeft", 1),
    "⇧ArrowRight": nudge("ArrowRight", 1),
    "⇧ArrowUp": nudge("ArrowUp", 1),
    "⇧ArrowDown": nudge("ArrowDown", 1),
    "Ctrl+Shift+ArrowLeft": nudge("ArrowLeft", 10),
    "Ctrl+Shift+ArrowRight": nudge("ArrowRight", 10),
    "Ctrl+Shift+ArrowUp": nudge("ArrowUp", 10),
    "Ctrl+Shift+ArrowDown": nudge("ArrowDown", 10),
    "Ctrl+ArrowUp": layerStep(-1),
    "Ctrl+ArrowDown": layerStep(1),
    "Ctrl+ArrowLeft": classStep(-1),
    "Ctrl+ArrowRight": classStep(1),

    // Ctrl (⌘) keys of Vectorworks' menus that Rodeo's menus don't key yet, or key differently.
    // Ctrl+= and Ctrl+- take Rodeo's Zoom In and Zoom Out keys here (Vectorworks uses them for these)
    "Ctrl+Alt+P": m("File › Page Setup…"),
    "Ctrl+1": ZOOM_IN_TWICE,
    "Ctrl+2": ZOOM_OUT_TWICE,
    "Ctrl+3": m("View › Normal Scale"),
    "Ctrl+4": m("View › Fit to Page Area"),
    "Ctrl+0": m("View › Set 3D View…"),
    "Ctrl+Shift+.": m("View › Next View"),
    "Ctrl+Shift+,": m("View › Previous View"),
    "Ctrl+Shift+G": m("View › Rendering › Shaded"),
    "Ctrl+Shift+E": m("View › Rendering › Hidden Line"),
    "Ctrl+Shift+D": m("View › Rendering › Dashed Hidden Line"),
    // Layer Options' Show/Snap/Modify Others: the Mac list gives Cmd+Option+9 (Cmd+Option+8 is macOS's)
    [os("Ctrl+Alt+8", "Ctrl+Alt+9")]: m("View › Layer Options › Show/Snap/Modify Others"),
    "Ctrl+Alt+Shift+D": m("Edit › Duplicate Array…"),
    "Ctrl+Alt+G": m("Modify › Guides › Show Guides"),
    "Ctrl+M": m("Modify › Move…"),
    "Ctrl+Alt+M": m("Modify › Move 3D…"),
    "Ctrl+-": m("Modify › Align › Align to Grid"),
    "Ctrl+=": m("Modify › Align › Align/Distribute…"),
    "Ctrl+Shift+R": m("Modify › Rotate Right 90°"),
    "Ctrl+Shift+H": m("Modify › Flip Horizontal"),
    "Ctrl+Shift+V": m("Modify › Flip Vertical"),
    "Ctrl+Shift+/": m("Modify › Rotate Each Left 90°"),
    "Ctrl+Shift+\\": m("Modify › Rotate Each Right 90°"),
    "Ctrl+\\": m("Modify › Working Plane › Set Working Plane"),
    "Ctrl+Alt+R": m("Modify › Convert › Convert to Mesh"),
    "Ctrl+Alt+O": m("Modify › Convert › Convert to 3D Polygons"),
    "Ctrl+Alt+A": m("Model › Add Solids"),
    "Ctrl+Alt+S": m("Model › Subtract Solids"),
    "Ctrl+Alt+W": m("Model › Sweep…"),
    "Ctrl+Alt+Shift+A": m("Modify › Surfaces › Add Surface"),
    "Ctrl+Alt+Shift+C": m("Modify › Surfaces › Clip Surface"),
    "Ctrl+Alt+Shift+I": m("Modify › Surfaces › Intersect Surface"),
    "Ctrl+Alt+Shift+P": m("Modify › Compose"),
    // ⇧⌘Z is the Plug-in Manager here, so Redo is ⌘Y alone, as Vectorworks keys it
    "Ctrl+Y": m("Edit › Redo"),
    "Ctrl+Shift+Z": m("Tools › Plug-ins › Plug-in Manager…"),
    "Ctrl+Shift+A": m("Window › Palettes › Attributes"),
    "Ctrl+Alt+Shift+V": m("Window › Palettes › Visualization"),
    "Ctrl+Shift+K": m("Window › Palettes › Working Planes"),
    "Ctrl+`": m("Window › Palettes › Activate Object Info Palette"),
    "Ctrl+Alt+Shift+M": m("Tools › Find and Modify…"),
    "Ctrl+Alt+Shift+N": m("Stage › Lighting › Spotlight Numbering…"),
    "Ctrl+Alt+Shift+O": m("Stage › Lighting › Auto Number Positions"),
    "Ctrl+Alt+Shift+R": m("Stage › Lighting › Replace Lighting Devices…"),
    "Ctrl+Alt+Shift+L": m("Stage › Lighting › Label Legend Manager…"),
    ...(IS_MAC ? { "Ctrl+Alt+Shift+H": m("Window › Palettes › Hide Enabled Palettes") } : {}),
  },
  mouse: { middle: "pan", right: "menu", left: "select" },
  paper: "#ffffff",
  background3d: "#e8e8e8",
};
