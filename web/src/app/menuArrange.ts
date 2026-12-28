// How Rodeo's own menus are arranged: the menus as built (menubar.ts and the rows features add), put
// in the order and parts ARRANGEMENT gives, for showing. A long menu is laid out in columns under
// headings, so it reads as short lists; a row may be listed in another menu than it was built in, or
// in a new submenu; and a menu as built may be shown as two (AEC as Building and Site).
//
// Only what the menus show changes. A command keeps its path as built ("AEC › Terrain › Update Site
// Model"): its shortcut, the Work Like layouts' menus and buttons, the agents' commands and
// menuItemAt all name it by that. A Work Like layout and a layout Menus… arranged show the menus as
// built, arranged their own way (menuLayout.ts).
//
// A row ARRANGEMENT does not list is never lost: it goes after the row it followed as built (so a
// row a feature adds after "Open Recent" stays after it), else before the one it preceded, else at
// the end of its menu. menuArrange.check.ts lists what is placed that way.

import { isHeading, type Item, type Row } from "./menu.ts";

const SEP = " › ";

/** A menu to show. */
export interface ShownMenu {
  readonly title: string;
  readonly rows: readonly Row[];
  /** how many columns its rows are laid out in; one when left out */
  readonly columns?: number;
}

/**
 * One line of a menu's arrangement:
 * - a row by its path as built, from where it is listed ("Zoom In" in View, "Import DXF…" inside
 *   `from: "Import"`) or from its menu's title ("Window › File X-ray…"); a path the menus lack is skipped
 * - "-" for a separator
 * - a heading over the rows that follow
 * - `menu`: a new submenu, made here
 * - `from`: a submenu as built, with its rows arranged (`restLast`: the rows it does not list go to its end)
 */
type Line =
  | string
  | { readonly heading: string; readonly i18n?: string }
  | { readonly menu: string; readonly i18n?: string; readonly columns?: number; readonly rows: readonly Line[] }
  | { readonly from: string; readonly columns?: number; readonly rows: readonly Line[]; /** rows no line lists go to its end, not after their neighbours as built (a list in the alphabet's order) */ readonly restLast?: true };

interface MenuSpec {
  readonly title: string;
  /** the menu as built its lines are listed from, when that is not its title */
  readonly from?: string;
  /** menus as built whose rows no line lists end up here */
  readonly rest?: readonly string[];
  readonly columns?: number;
  /** left out: the menu's rows as built */
  readonly rows?: readonly Line[];
}

const heading = (text: string, i18n?: string): Line => ({ heading: text, i18n });

const ARRANGEMENT: readonly MenuSpec[] = [
  {
    title: "File",
    rows: [
      "New",
      "New from Template…",
      "Open…",
      "Open Recent",
      "Open from Cloud…",
      "Open from Google Drive…",
      "Open from OneDrive…",
      "Recover Drawings…",
      "-",
      "Close",
      "Close All",
      "-",
      "Save",
      "Save As…",
      "Save to Cloud…",
      "Save to Google Drive…",
      "Save to OneDrive…",
      "Save a Copy As…",
      "Save as Template…",
      "Save All",
      "Revert",
      "-",
      "Version History",
      "Branches",
      "Share",
      "-",
      {
        from: "Import",
        columns: 4,
        rows: [
          heading("Drawings and Pictures"),
          "Import DWG…",
          "Import DXF…",
          "Import DGN…",
          "Import DWF…",
          "Import PDF…",
          "Import SVG…",
          "Import Image File(s)…",
          "Import HPGL…",
          "Import Metafile…",
          heading("Buildings"),
          "Import IFC…",
          "Import SketchUp…",
          "Import Rhino 3DM…",
          "Import Allplan…",
          "Import Navisworks…",
          "Import Tekla…",
          "Import Sweet Home 3D…",
          "Import gbXML…",
          "Import BCF…",
          heading("3D Models"),
          "Import OBJ…",
          "Import glTF…",
          "Import FBX…",
          "Import 3DS…",
          "Import STL…",
          "Import PLY…",
          "Import 3MF…",
          "Import USD…",
          "Import Collada (SketchUp)…",
          "Import Blender…",
          heading("Solids"),
          "Import STEP…",
          "Import IGES…",
          "Import OpenCascade BREP…",
          "Import ACIS…",
          "Import CAD Parts…",
          "Import OpenSCAD…",
          "Import JT…",
          "Import AVEVA RVM…",
          "Import 3D PDF or U3D…",
          heading("Other 3D Programs"),
          "Import 3ds Max…",
          "Import Maya…",
          "Import Cinema 4D…",
          "Import LightWave…",
          "Import Houdini…",
          "Import Alembic…",
          "Import VRML or X3D…",
          "Import AMF…",
          "Import OFF…",
          "Import AC3D…",
          "Import DirectX…",
          "Import MilkShape 3D…",
          "Import MagicaVoxel…",
          heading("Site and Survey"),
          "Import Site Context…",
          "Import LandXML…",
          "Import CityGML…",
          "Import CityJSON…",
          "Import Shapefile…",
          "Import 3D Tiles…",
          "Import Scene Layer Package…",
          "Import LAS…",
          "Import E57…",
          heading("Data"),
          "Import Worksheet…",
          "Import Script…",
          "Import Resources…",
          "Import Lighting Device Data…",
          "Import GDTF…",
        ],
      },
      {
        from: "Export",
        columns: 3,
        rows: [
          heading("Drawings and Pictures"),
          "Export PDF…",
          "Export Image File…",
          "Export SVG…",
          "Export DXF…",
          "Export Vectorworks…",
          "Export Photoshop (PSD)…",
          "Export EPSF…",
          "Export Metafile",
          "Export Original Files…",
          heading("3D Models"),
          "Export OBJ",
          "Export glTF…",
          "Export FBX…",
          "Export 3DS…",
          "Export STL…",
          "Export PLY…",
          "Export 3MF…",
          "Export USD…",
          "Export Collada (SketchUp)…",
          heading("Buildings and Solids"),
          "Export IFC…",
          "Export BCF…",
          "Export SketchUp…",
          "Export Rhino 3DM…",
          "Export STEP (3D only)…",
          "Export IGES (3D only)…",
          heading("Site and Survey"),
          "Export KML…",
          "Export Shapefile…",
          heading("Augmented Reality"),
          "Export USDZ (AR)…",
          "Export glTF (AR)…",
          heading("Renders and Animations"),
          "Render Image…",
          "Export HDRI…",
          "Export Panorama…",
          "Export Sun Study…",
          "Export Study Animation…",
          "Export Timelapse…",
          heading("Data"),
          "Export Worksheet…",
          "Export Database…",
          "Export Script",
          "Export Simple VectorScript (3D only)…",
          "Export Lighting Device Data…",
          "Export ASCII Patch…",
        ],
      },
      "Convert Files…",
      "-",
      "Print…",
      "Publish…",
      "Page Setup…",
      "Project Info…",
      "Title Block Manager…",
      "-",
      "File Info…",
      "Document Settings",
      "-",
      "Quit Rodeo",
      "Exit",
    ],
  },
  { title: "Edit" },
  {
    title: "View",
    columns: 3,
    rows: [
      heading("Zoom"),
      "Zoom In",
      "Zoom Out",
      "Fit to Window",
      "Fit to Objects",
      "Fit to Page Area",
      "Zoom to Selection",
      "Normal Scale",
      "Zoom Line Thickness",
      heading("Views"),
      "Previous View",
      "Next View",
      "Save View…",
      "3D View",
      "Standard Views",
      "Projection",
      "Rotate Plan",
      "Rotated Top/Plan",
      "Set 3D View…",
      "Rotate 3D View…",
      "Match Photo…",
      "Multiple View Panes",
      "Clip Cube",
      "Exploded View",
      "Onscreen View Control",
      heading("Render"),
      "Rendering",
      "Renderworks Style",
      "Render Studio",
      "Render Settings",
      "Set Sun Position…",
      "Sun Study",
      "Set Lighting Options…",
      heading("Visibility"),
      "Layer Options",
      "Class Options",
      "Unhide Objects",
      "Show Selected Objects Only",
      "Hide Selected Objects",
      "Object Visibility…",
      "Show or Hide Site Modifiers",
      "Window › Visibility Grid…",
      heading("Grid and Snapping"),
      "Show Grid",
      "Snap to Grid",
      "Snap to Objects",
      "Ortho",
      "Rulers",
      heading("Viewports"),
      "Create Viewport…",
      "Create Detail Viewport…",
      "Create Section Viewport…",
      "Create Interior Elevation Viewport…",
      "Create Horizontal Section Viewport…",
      "Create Multiple Viewports…",
      "Update Selected Viewports",
      "Update All Viewports",
      heading("Interface"),
      "Appearance",
      "Work Like",
      "Crit Mode",
      "Pencil Draws Only",
    ],
  },
  {
    title: "Modify",
    columns: 3,
    rows: [
      heading("Group"),
      "Group",
      "Ungroup",
      "Edit Group",
      "Exit Group",
      "Top Level",
      "Lock",
      "Unlock",
      heading("Symbols"),
      "Create Symbol…",
      "Edit Symbol",
      "Exit Symbol",
      "Edit Auto Hybrid",
      heading("Arrange"),
      "Send to Front",
      "Send Forward",
      "Send Backward",
      "Send to Back",
      "Align",
      "Distribute",
      heading("Move and Transform"),
      "Move…",
      "Move 3D…",
      "Move Geographic…",
      "Scale Objects…",
      "Rotate…",
      "Rotate 3D…",
      "Rotate Left 90°",
      "Rotate Right 90°",
      "Rotate Each Left 90°",
      "Rotate Each Right 90°",
      "Unrotate 3D Objects",
      "Flip Horizontal",
      "Flip Vertical",
      "Flip in Wall",
      "Take Out of Wall",
      heading("Shape"),
      "Surfaces",
      "Combine into Surface",
      "Compose",
      "Decompose",
      "Join",
      "Convert",
      "Poly Smoothing",
      "Drafting Aids",
      "Hatch…",
      "Simplify Mesh…",
      heading("Attributes and Guides"),
      "Attributes",
      "Guides",
      "Working Plane",
      heading("Image"),
      "Edit Crop…",
      "Trace Bitmap…",
      "Bitmap",
    ],
  },
  { title: "Text" },
  {
    title: "Building",
    from: "AEC",
    rest: ["AEC"],
    columns: 2,
    rows: [
      heading("Walls"),
      "Wall Types…",
      "Wall Type",
      "Create Polys from Walls…",
      "Dimension Exterior Walls…",
      heading("Floors and Roofs"),
      "Create Roof…",
      "Roof Face…",
      "Roof from Selection",
      "Slab from Selection",
      "Pillar…",
      heading("Rooms"),
      "Space Planning",
      heading("Building Objects"),
      "Building Objects…",
      "Place",
      "Object Settings…",
      "Create Objects from Shapes…",
      "Create Auto Hybrid",
      "Number Doors and Windows…",
      "Tag New Doors and Windows",
      heading("Structure and Services"),
      "Framing",
      "MEP",
      heading("Materials"),
      "Materials",
      "Texture Building Materials",
      "Remove Material Textures",
    ],
  },
  { title: "Model" },
  {
    title: "Site",
    from: "AEC",
    rows: [
      "Terrain",
      "Survey Input",
      "-",
      "Existing Trees",
      "Plants",
      "Roads",
    ],
  },
  { title: "Stage" },
  { title: "Studies" },
  {
    title: "Tools",
    rows: [
      "Organization…",
      "Class and Layer Mapping…",
      "-",
      "Quick Search…",
      "Custom Selection…",
      "Find and Modify…",
      "Custom Modification…",
      "Custom Tool/Attribute…",
      "-",
      "Records",
      "Reports",
      "-",
      "Utilities",
      "Check File Health…",
      "Compress Images…",
      "Window › File X-ray…",
      "Origin",
      "Machine Design",
      "-",
      "Options",
      "Snap Settings…",
      "Smart Point Settings…",
      "Voice Commands…",
    ],
  },
  {
    title: "Plug-ins",
    rows: [
      "Tools › Plug-ins › Run Script…",
      "Tools › Plug-ins › Script Console…",
      "Window › Script Palettes",
      "Tools › Plug-ins › Marionette Nodes…",
      "Tools › Marionette Nodes…",
      "-",
      "Plug-in Library…",
      "Install Plug-in…",
      "Install from GitHub…",
      "Vectorworks Plug-ins",
      "Plug-ins from Other Programs…",
      "Tools › Plug-ins › Plug-in Manager…",
    ],
  },
  {
    title: "Window",
    columns: 2,
    rows: [
      heading("Workspace"),
      "Home Screen",
      "Workspaces",
      "Compact Interface",
      "Use Full Screen",
      heading("Palettes"),
      {
        from: "Palettes",
        columns: 3,
        restLast: true,
        rows: [
          heading("Everyday"),
          "Activate Object Info Palette",
          "Object Info",
          "Attributes",
          "Navigation",
          "Resource Manager",
          "Snapping",
          "Visualization",
          "Working Planes",
          heading("Tools"),
          "Basic",
          "Tool Sets",
          "Script Palettes",
          heading("Object Info"),
          "Shape",
          "Data",
          "Render (Object Info)",
          heading("Navigation"),
          "Design Layers",
          "Sheet Layers",
          "Classes",
          "Stories",
          "Viewports",
          "Saved Views",
          heading("Render and Stage"),
          "Render",
          "Materials",
          "Lights",
          "Cameras",
          "Scenes",
          "Looks",
          heading("Working Together"),
          "Agents",
          "Collaborators",
          "Crit",
          "Compare",
          "Blame",
          "Merge Requests",
          "Version History",
          heading("Bitmap"),
          "Adjustments",
          "Channels",
          "Color",
          "Histogram",
          "History",
          "Info",
          "Swatches",
          heading("Rhino"),
          "Display",
          "Layouts",
          "Named Views",
          "Notes",
          "Rendering",
          "Help",
          heading("All Palettes"),
          "Hide Enabled Palettes",
          "Save Palette Positions",
        ],
      },
      "Palette Options",
      "Roll Up All Palettes",
      "Unroll All Palettes",
      "Fold Left Dock",
      "Fold Right Dock",
      "Auto-Hide Left Dock",
      "Auto-Hide Right Dock",
      "Reset Palette Layout",
      heading("Panels"),
      "Smart Options",
      "Notification Center",
      "Agents",
      "Connect an Agent…",
      "Collaborators",
      heading("Bars"),
      "Top Bar",
      "View Bar",
      "View Bar Options",
      "Mode Bar",
      "Snapping Bar",
      "Data Bar Options",
      "Edit Group and Object Visibility Options",
      "Reset Bars",
      heading("Open Drawings"),
      "Drawings",
      "Show Document Tabs",
    ],
  },
  { title: "Help" },
];

/** A row as built: where it was, and its place among its menu's or submenu's rows. */
interface Built {
  readonly item: Item;
  readonly parent: string;
}

/** A node of the arranged menus, before they are rows. */
type Node =
  | { readonly kind: "sep" }
  | { readonly kind: "heading"; readonly label: string; readonly i18n?: string }
  | { readonly kind: "row"; readonly path: string }
  | Box;

/** A menu or submenu being arranged: a new one, or one as built (`path`) with its rows arranged. */
interface Box {
  readonly kind: "box";
  readonly label: string;
  readonly i18n?: string;
  readonly columns?: number;
  readonly path?: string;
  readonly nodes: Node[];
}

/** Rows without separators at either end or two in a row, and without a heading that names nothing. */
function tidy(rows: readonly Row[]): Row[] {
  const out: Row[] = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (last !== undefined && isHeading(last) && (row === "-" || isHeading(row))) out.pop();
    if (row === "-" && (out.length === 0 || out[out.length - 1] === "-")) continue;
    out.push(row);
  }
  const end = out[out.length - 1];
  if (end !== undefined && isHeading(end)) out.pop();
  if (out[out.length - 1] === "-") out.pop();
  return out;
}

/** What arranging gives: the menus to show, and where each row as built is shown. */
export interface Arranged {
  readonly menus: ShownMenu[];
  /** a row's path as shown, by its path as built, for the rows whose two differ */
  readonly shown: ReadonlyMap<string, string>;
  /** the paths as built that no line of ARRANGEMENT lists, which followed their neighbours */
  readonly unlisted: readonly string[];
}

/** The menus as built, arranged as Rodeo's own layout shows them. */
export function arrangeDefault(menus: readonly { title: string; rows: readonly Row[] }[]): Arranged {
  // every row as built by its path, and each menu's and fixed submenu's rows in order
  const built = new Map<string, Built>();
  const kids = new Map<string, string[]>();
  const index = (parent: string, rows: readonly Row[]): void => {
    const list: string[] = [];
    kids.set(parent, list);
    for (const row of rows) {
      if (row === "-" || isHeading(row)) continue;
      const path = `${parent}${SEP}${row.label}`;
      if (built.has(path)) continue;
      built.set(path, { item: row, parent });
      list.push(path);
      if (row.items && typeof row.items !== "function") index(path, row.items);
    }
  };
  for (const m of menus) index(m.title, m.rows);

  /** where each placed row is: the box it is in */
  const placed = new Map<string, Box>();
  /** submenus as built whose rows a `from` line arranged, by path */
  const opened = new Map<string, Box>();
  /** those of them whose unlisted rows go to their end */
  const restLast = new Set<string>();
  const tops: { spec: MenuSpec; box: Box }[] = ARRANGEMENT.map((spec) => ({ spec, box: { kind: "box", label: spec.title, columns: spec.columns, nodes: [] } }));

  const find = (ctx: string, name: string): string | null => {
    const near = `${ctx}${SEP}${name}`;
    if (built.has(near)) return near;
    return built.has(name) ? name : null;
  };

  const lay = (lines: readonly Line[], ctx: string, box: Box): void => {
    for (const line of lines) {
      if (line === "-") {
        box.nodes.push({ kind: "sep" });
      } else if (typeof line === "string") {
        const path = find(ctx, line);
        if (!path || placed.has(path)) continue;
        placed.set(path, box);
        box.nodes.push({ kind: "row", path });
      } else if ("heading" in line) {
        box.nodes.push({ kind: "heading", label: line.heading, i18n: line.i18n });
      } else if ("menu" in line) {
        const sub: Box = { kind: "box", label: line.menu, i18n: line.i18n, columns: line.columns, nodes: [] };
        box.nodes.push(sub);
        lay(line.rows, ctx, sub);
      } else {
        const path = find(ctx, line.from);
        const item = path ? built.get(path)?.item : undefined;
        if (!path || !item || placed.has(path)) continue;
        // a submenu read as it opens cannot be arranged: it is shown whole
        if (!item.items || typeof item.items === "function") {
          placed.set(path, box);
          box.nodes.push({ kind: "row", path });
          continue;
        }
        const sub: Box = { kind: "box", label: item.label, columns: line.columns, path, nodes: [] };
        placed.set(path, box);
        opened.set(path, sub);
        if (line.restLast) restLast.add(path);
        box.nodes.push(sub);
        lay(line.rows, path, sub);
      }
    }
  };

  // the menus with lines of their own first, so a row one of them lists is theirs
  for (const { spec, box } of tops) if (spec.rows) lay(spec.rows, spec.from ?? spec.title, box);
  // a menu shown as built: its rows as they stand, less those another menu listed
  for (const { spec, box } of tops) {
    if (spec.rows) continue;
    const from = menus.find((m) => m.title === (spec.from ?? spec.title));
    if (!from) continue;
    lay(
      from.rows.flatMap((r): Line[] => (r === "-" ? ["-"] : isHeading(r) ? [heading(r.label, r.i18n)] : [`${from.title}${SEP}${r.label}`])),
      from.title,
      box,
    );
  }

  /** the node a placed path is shown by, in its box */
  const nodeOf = (path: string): { box: Box; at: number } | null => {
    const box = placed.get(path);
    if (!box) return null;
    const at = box.nodes.findIndex((n) => (n.kind === "row" && n.path === path) || (n.kind === "box" && n.path === path));
    return at < 0 ? null : { box, at };
  };

  /** the menu a menu as built's unlisted rows end up in when they have no neighbour to follow */
  const homeOf = (title: string): Box => {
    const own = tops.find((t) => t.spec.rest?.includes(title)) ?? tops.find((t) => (t.spec.from ?? t.spec.title) === title);
    if (own) return own.box;
    // a menu ARRANGEMENT does not know (a feature's own): shown as built, before Window
    const box: Box = { kind: "box", label: title, nodes: [] };
    const at = tops.findIndex((t) => t.spec.title === "Window");
    tops.splice(at < 0 ? tops.length : at, 0, { spec: { title }, box });
    return box;
  };

  const unlisted: string[] = [];
  /** Places the rows of `parent` that no line listed: after the row each followed as built, else before the one it preceded. */
  const sweep = (parent: string, home: () => Box): void => {
    const list = kids.get(parent) ?? [];
    list.forEach((path, i) => {
      if (placed.has(path)) {
        const sub = opened.get(path);
        if (sub) sweep(path, () => sub);
        return;
      }
      unlisted.push(path);
      const follow = !restLast.has(parent);
      let prev: { box: Box; at: number } | null = null;
      for (let k = i - 1; follow && k >= 0 && !prev; k--) prev = nodeOf(list[k]);
      let next: { box: Box; at: number } | null = null;
      for (let k = i + 1; follow && k < list.length && !prev && !next; k++) next = nodeOf(list[k]);
      const node: Node = { kind: "row", path };
      if (prev) {
        prev.box.nodes.splice(prev.at + 1, 0, node);
        placed.set(path, prev.box);
      } else if (next) {
        next.box.nodes.splice(next.at, 0, node);
        placed.set(path, next.box);
      } else {
        const box = home();
        box.nodes.push(node);
        placed.set(path, box);
      }
    });
  };
  for (const m of menus) sweep(m.title, () => homeOf(m.title));

  const shown = new Map<string, string>();
  /** a row as built with the rows of its submenu that are shown elsewhere left out; null when nothing of it is left */
  const take = (path: string, at: string): Item | null => {
    const { item } = built.get(path)!;
    const here = `${at}${SEP}${item.label}`;
    if (here !== path) shown.set(path, here);
    if (!item.items || typeof item.items === "function") return item;
    const rows = tidy(
      item.items.flatMap((r): Row[] => {
        if (r === "-" || isHeading(r)) return [r];
        const p = `${path}${SEP}${r.label}`;
        if (placed.has(p)) return [];
        const kept = take(p, here);
        return kept ? [kept] : [];
      }),
    );
    return rows.length ? { ...item, items: rows } : null;
  };
  const rowsOf = (box: Box, at: string): Row[] =>
    tidy(
      box.nodes.flatMap((n): Row[] => {
        if (n.kind === "sep") return ["-"];
        if (n.kind === "heading") return [{ label: n.label, heading: true, i18n: n.i18n }];
        if (n.kind === "row") {
          const kept = take(n.path, at);
          return kept ? [kept] : [];
        }
        const here = `${at}${SEP}${n.label}`;
        const rows = rowsOf(n, here);
        if (rows.length === 0) return [];
        if (n.path === undefined) return [{ label: n.label, i18n: n.i18n, columns: n.columns, items: rows }];
        if (here !== n.path) shown.set(n.path, here);
        return [{ ...built.get(n.path)!.item, columns: n.columns, items: rows }];
      }),
    );

  const out: ShownMenu[] = [];
  for (const { box } of tops) {
    const rows = rowsOf(box, box.label);
    if (rows.length) out.push({ title: box.label, rows, columns: box.columns });
  }
  return { menus: out, shown, unlisted };
}
