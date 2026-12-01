// The Rhino look's viewport title menu: the menu on a viewport's name (its chip, "Top ▾"). It keeps
// Rodeo's own rows for the pane (Show Plan Here, Show 3D Here, the standard views of a 3D pane) and
// builds Rhino 8's rows round them, in Rhino's order: Pan / Zoom, Set View, Set Display Mode,
// Viewport Properties, Maximize or Restore, Close Viewport, Split, Grid, Lock Viewport. Each row
// runs a real Rodeo command: a View menu row, a tool or a viewPanes function, with the pane made
// active first where the command works on the active view. Rhino's modes and rows Rodeo has no
// match for are greyed, with a reason.

import type { Item, Row } from "../menu.ts";
import { t } from "../i18n.ts";
import { menuItemAt } from "../menubar.ts";
import { store } from "../state.ts";
import { runCommand } from "./commands.ts";
import {
  canClosePane,
  canSplitPane,
  closePane,
  makePaneActive,
  multiPane,
  paneArrangement,
  paneKind,
  setPaneArrangement,
  setPaneLayout,
  splitPane,
  type PaneArrangement,
  type PaneKind,
} from "../viewPanes.ts";

/** The reason a row needs a 3D view in its pane. */
const NEEDS_3D = (): string => t("Show a 3D view in this pane first");

/** Saved when Maximize hides the other panes: the four-pane arrangement and the pane that was maximized. */
let saved: { readonly arrangement: PaneArrangement; readonly active: number } | null = null;

/**
 * A row that runs the Rodeo menu row at `path` on pane `i`: the pane is made active first, unless
 * `activate` is false (for a setting that is the same in every pane). Greyed while the menu row is
 * off, or while pane `i` is not of the kind the row needs.
 */
function viaMenu(i: number, label: string, path: string, options: { kind?: PaneKind; activate?: boolean } = {}): Row {
  const { kind, activate = true } = options;
  const item = (): Item | null => menuItemAt(path);
  return {
    label,
    enabled: () => {
      if (kind !== undefined && paneKind(i) !== kind) return false;
      const row = item();
      return !!row && (row.enabled?.() ?? true);
    },
    why: () => {
      if (kind !== undefined && paneKind(i) !== kind) return NEEDS_3D();
      return item()?.why?.() ?? null;
    },
    checked: () => item()?.checked?.() ?? false,
    run: () => {
      if (activate) makePaneActive(i);
      runCommand({ menu: path });
    },
  };
}

/** A row Rodeo has no match for: greyed with its reason. */
function absent(label: string, why: string): Row {
  return { label, enabled: () => false, why: () => why };
}

/** The Rodeo pane row with this label, if the pane's own menu has one (its standard views, in a 3D pane). */
function ownRow(rodeo: readonly Row[], label: string): Item | null {
  return rodeo.find((r): r is Item => r !== "-" && r.label === label) ?? null;
}

/** Pan / Zoom: zoom and the view history, as Rhino's Zoom and Undo/Redo View Change. */
function panZoom(i: number): Row {
  return {
    label: t("Pan / Zoom"),
    items: [
      viaMenu(i, t("Zoom Extents"), "View › Fit to Window"),
      viaMenu(i, t("Zoom Selected"), "View › Zoom to Selection"),
      {
        label: t("Zoom Window"),
        enabled: () => store.session !== null,
        run: () => {
          makePaneActive(i);
          runCommand({ tool: "zoom" });
        },
      },
      viaMenu(i, t("Zoom In"), "View › Zoom In"),
      viaMenu(i, t("Zoom Out"), "View › Zoom Out"),
      "-",
      viaMenu(i, t("Undo View Change"), "View › Previous View"),
      viaMenu(i, t("Redo View Change"), "View › Next View"),
    ],
  };
}

/**
 * Set View: the standard views. A 3D pane takes Rodeo's own rows for them; a plan pane's Top
 * shows its plan (Rodeo's Show Plan Here), and the 3D views greyed until the pane shows 3D.
 */
function setView(i: number, rodeo: readonly Row[]): Row {
  const standard = (label: string): Row => {
    const own = ownRow(rodeo, label);
    if (own) return own;
    return { label: t(label), enabled: () => false, why: NEEDS_3D };
  };
  const top: Row = (() => {
    const own = ownRow(rodeo, "Top");
    if (own) return own;
    const plan = ownRow(rodeo, "Show Plan Here");
    return {
      label: t("Top"),
      enabled: () => plan !== null,
      checked: () => paneKind(i) === "plan",
      run: () => plan?.run?.(),
    };
  })();
  const perspective: Row = {
    label: t("Perspective"),
    enabled: () => paneKind(i) === "3d",
    why: NEEDS_3D,
    checked: () => paneKind(i) === "3d" && store.viz3d.projection === "perspective" && !store.viz3d.twoPoint,
    run: () => {
      makePaneActive(i);
      runCommand({ menu: "View › Projection › Normal Perspective" });
    },
  };
  return {
    label: t("Set View"),
    items: [
      top,
      standard("Bottom"),
      standard("Left"),
      standard("Right"),
      standard("Front"),
      standard("Back"),
      "-",
      perspective,
      viaMenu(i, t("Two-Point Perspective"), "View › Projection › Two-Point Perspective", { kind: "3d" }),
    ],
  };
}

/**
 * Set Display Mode: Rhino's modes, each one Rodeo's View › Rendering row (the same mapping as the
 * Display panel's); the modes Rodeo has no row for are greyed with their reason.
 */
function displayMode(i: number): Row {
  const rendering = (label: string, menu: string): Row => viaMenu(i, t(label), menu, { kind: "3d" });
  return {
    label: t("Set Display Mode"),
    items: [
      rendering("Wireframe", "View › Rendering › Wireframe"),
      rendering("Shaded", "View › Rendering › Shaded"),
      // Rhino's Rendered is the lit picture Rodeo draws as Realistic
      rendering("Rendered", "View › Rendering › Realistic"),
      absent(t("Ghosted"), t("Rodeo has no Ghosted mode")),
      absent(t("X-Ray"), t("Rodeo has no X-Ray mode")),
      // Technical draws a model's edges and silhouettes over white, as Hidden Line does
      rendering("Technical", "View › Rendering › Hidden Line"),
      absent(t("Artistic"), t("Rodeo has no Artistic mode")),
      // Pen draws ink lines on paper, as Sketch does
      rendering("Pen", "View › Rendering › Sketch"),
      absent(t("Arctic"), t("Rodeo has no Arctic mode")),
      absent(t("Monochrome"), t("Rodeo has no Monochrome mode")),
      rendering("Raytraced", "View › Rendering › Path Traced"),
    ],
  };
}

/** True while a pane is maximized (Maximize, not a layout's page): its title stays, so its menu can Restore. */
export function maximized(): boolean {
  if (!saved || multiPane()) return false;
  const active = store.session?.doc.layers().find((l) => l.id === store.activeLayerId);
  return active?.kind !== "sheet";
}

/** Maximize and Restore: one pane to the whole drawing area and back to the four panes, as Rhino's title double-click does. */
function maximizeRows(i: number): Row[] {
  return [
    {
      label: t("Maximize"),
      enabled: () => multiPane(),
      run: () => {
        saved = { arrangement: paneArrangement(), active: i };
        makePaneActive(i);
        // one pane, of the kind the pane being maximized shows
        setPaneArrangement({ layout: "single", x: 0.5, y: 0.5, kinds: [paneKind(i)] });
      },
    },
    {
      label: t("Restore"),
      enabled: () => !multiPane(),
      run: () => {
        const back = saved;
        saved = null;
        if (back) {
          setPaneArrangement(back.arrangement);
          makePaneActive(back.active);
        } else {
          setPaneLayout("four");
        }
      },
    },
  ];
}

/** Grid: Rodeo's Show Grid and world axes; Rodeo keeps no grid axes. */
function gridRows(i: number): Row {
  return {
    label: t("Grid"),
    items: [
      viaMenu(i, t("Show Grid"), "View › Show Grid", { activate: false }),
      absent(t("Show Grid Axes"), t("Rodeo has no grid axes")),
      viaMenu(i, t("Show World Axes"), "View › Onscreen View Control › Show Axes", { activate: false }),
    ],
  };
}

/** The viewport title menu for pane `i`, built round Rodeo's own rows for the pane. */
export function rhinoPaneMenu(i: number, rodeo: readonly Row[]): Row[] {
  const showPlan = ownRow(rodeo, "Show Plan Here");
  const show3d = ownRow(rodeo, "Show 3D Here");
  return [
    panZoom(i),
    setView(i, rodeo),
    displayMode(i),
    {
      label: t("Viewport Properties…"),
      run: () => {
        makePaneActive(i);
        runCommand({ palette: "objectInfo" });
      },
    },
    "-",
    ...maximizeRows(i),
    {
      label: t("Close Viewport"),
      enabled: () => canClosePane(i),
      why: () => (multiPane() ? null : t("Only one view pane is open")),
      run: () => closePane(i),
    },
    "-",
    {
      label: t("Split Horizontal"),
      enabled: () => canSplitPane(false),
      run: () => {
        makePaneActive(i);
        splitPane(false);
      },
    },
    {
      label: t("Split Vertical"),
      enabled: () => canSplitPane(true),
      run: () => {
        makePaneActive(i);
        splitPane(true);
      },
    },
    "-",
    gridRows(i),
    absent(t("Lock Viewport"), t("Rodeo has no Lock Viewport")),
    // Rodeo's own rows, kept at the end so nothing Rodeo had is lost
    "-",
    ...(showPlan ? [showPlan] : []),
    ...(show3d ? [show3d] : []),
  ];
}
