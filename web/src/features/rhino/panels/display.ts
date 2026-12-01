// Rhino's Display panel (palette "rhDisplay"): the display mode of the 3D view and the settings that
// go with it. Each choice runs Rodeo's own row (View > Rendering, View > Show Grid, View >
// Onscreen View Control > Show Axes) or sets Rodeo's own setting (the Shaded Options and Shadows in
// store.viz3d). Rhino modes Rodeo has no match for are greyed, with a tooltip saying so, and a
// setting Rodeo doesn't keep is greyed the same way. The controls are made once and updated on each
// redraw, so a control keeps its keyboard focus while the drawing changes.

import { appContext, registerPalette } from "../../../app/ext.ts";
import { t } from "../../../app/i18n.ts";
import { menuItemAt } from "../../../app/menubar.ts";
import { runCommand } from "../../../app/looks/commands.ts";
import { setViz, store } from "../../../app/state.ts";
import { RENDER_MODES } from "../../../app/viewbar.ts";
import type { RenderMode } from "../../../app/view3d.ts";
import type { ShadowQuality } from "../../../app/heliodon.ts";
import { live, panelRoot, propsGrid, RH_ICON } from "./kit.ts";
import "./displayHelp.css";

/** A Rhino display mode, with the Rodeo row that shows it (none when Rodeo has no match) and the mode it reads back as. */
interface RhinoMode {
  readonly label: string;
  readonly menu?: string;
  readonly shows?: RenderMode;
  /** why it is greyed, when Rodeo has no match: one whole sentence, so it translates whole */
  readonly why?: string;
}

const MODES: readonly RhinoMode[] = [
  { label: "Wireframe", menu: "View › Rendering › Wireframe", shows: "wireframe" },
  { label: "Shaded", menu: "View › Rendering › Shaded", shows: "shaded" },
  // Rhino's Rendered is the lit picture Rodeo draws as Realistic
  { label: "Rendered", menu: "View › Rendering › Realistic", shows: "realistic" },
  { label: "Ghosted", why: "Rodeo has no Ghosted mode" },
  { label: "X-Ray", why: "Rodeo has no X-Ray mode" },
  // Technical draws a model's edges and silhouettes over white, as Hidden Line does (the typed SetDisplayMode agrees, rhino.ts)
  { label: "Technical", menu: "View › Rendering › Hidden Line", shows: "hidden" },
  { label: "Artistic", why: "Rodeo has no Artistic mode" },
  // Pen draws ink lines on paper, as Sketch does
  { label: "Pen", menu: "View › Rendering › Sketch", shows: "sketch" },
  { label: "Arctic", why: "Rodeo has no Arctic mode" },
  { label: "Monochrome", why: "Rodeo has no Monochrome mode" },
  { label: "Raytraced", menu: "View › Rendering › Path Traced", shows: "pathtraced" },
];

const QUALITIES: readonly { readonly value: ShadowQuality; readonly label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "veryHigh", label: "Very High" },
];

/** Greys `control` with a tooltip giving the reason, or makes it live again. */
function gate(control: HTMLInputElement, enabled: boolean, why: string): void {
  control.disabled = !enabled;
  control.title = enabled ? "" : why;
}

function displayPanel(): HTMLElement {
  // ---- the display mode ----
  const modeSelect = document.createElement("select");
  modeSelect.className = "rh-display-select";
  modeSelect.setAttribute("aria-label", t("Display mode"));
  for (const [i, m] of MODES.entries()) modeSelect.append(new Option(t(m.label), String(i)));
  // Rodeo's own mode when Rhino has no name for it (Textured, Sketch, AI Render, Dashed Hidden Line)
  const extra = new Option("", "rodeo");
  modeSelect.addEventListener("change", () => {
    const m = MODES[Number(modeSelect.value)];
    if (m?.menu) runCommand({ menu: m.menu });
    draw();
  });

  // ---- settings ----
  const grid = propsGrid();
  grid.row("Display mode", modeSelect);

  grid.heading("Background");
  const swatch = document.createElement("span");
  swatch.className = "rh-display-swatch";
  swatch.title = t("Rodeo has no background colour setting");
  grid.row("Colour", swatch);

  grid.heading("Grid");
  const showGrid = checkbox(() => runCommand({ menu: "View › Show Grid" }));
  grid.row("Show grid", showGrid);
  // Rodeo keeps no grid axes: the row is greyed with its reason
  const gridAxes = checkbox(() => undefined);
  gridAxes.disabled = true;
  gridAxes.title = t("Rodeo has no grid axes");
  grid.row("Show grid axes", gridAxes);
  const worldAxes = checkbox(() => runCommand({ menu: "View › Onscreen View Control › Show Axes" }));
  grid.row("Show world axes", worldAxes);

  grid.heading("Lighting");
  const shadows = checkbox(() => setViz({ shadows: !store.viz3d.shadows }));
  grid.row("Shadows", shadows);
  const quality = document.createElement("select");
  quality.className = "rh-display-select";
  quality.setAttribute("aria-label", t("Shadow quality"));
  for (const q of QUALITIES) quality.append(new Option(t(q.label), q.value));
  quality.addEventListener("change", () => {
    setViz({ shaded: { ...store.viz3d.shaded, shadowQuality: quality.value as ShadowQuality } });
  });
  grid.row("Shadow quality", quality);

  grid.heading("Objects");
  const edges = checkbox(() => setViz({ shaded: { ...store.viz3d.shaded, edges: !store.viz3d.shaded.edges } }));
  grid.row("Edges", edges);

  /** Reads Rodeo's state into the controls; runs on each change to the drawing's view, display or grid. */
  function draw(): void {
    const ctx = appContext();
    const cur = ctx ? ctx.renderMode() : null;

    // the mode the 3D view shows; a Rodeo mode with no Rhino name is shown as itself, greyed
    const idx = MODES.findIndex((m) => m.shows === cur);
    // a mode is live when there's a drawing and its View > Rendering row is on (a submenu's own
    // state isn't read here: menuItemAt finds rows, not submenus)
    const hasDoc = store.session !== null;
    MODES.forEach((m, i) => {
      const opt = modeSelect.options[i];
      const item = m.menu ? menuItemAt(m.menu) : null;
      const on = !!item && hasDoc && (item.enabled?.() ?? true);
      opt.disabled = !on;
      if (!m.menu && m.why) opt.title = t(m.why);
      else if (!hasDoc) opt.title = t("Open a drawing first");
      else opt.title = on ? "" : (item?.why?.() ?? "");
    });
    if (idx < 0 && cur) {
      const label = RENDER_MODES.find(([m]) => m === cur)?.[1] ?? cur;
      extra.text = t(label);
      if (!extra.isConnected) modeSelect.append(extra);
      extra.selected = true;
      extra.disabled = true;
    } else {
      if (extra.isConnected) extra.remove();
      modeSelect.value = idx >= 0 ? String(idx) : "";
    }
    modeSelect.disabled = !hasDoc;

    showGrid.checked = store.showGrid;
    const axes = menuItemAt("View › Onscreen View Control › Show Axes");
    worldAxes.checked = axes?.checked?.() ?? false;
    gate(worldAxes, axes !== null && (axes.enabled?.() ?? true), axes?.why?.() ?? t("Rodeo has no world axes"));

    shadows.checked = store.viz3d.shadows;
    quality.value = store.viz3d.shaded.shadowQuality;
    edges.checked = store.viz3d.shaded.edges;
  }

  live(["session", "view3d", "viz3d", "display", "snap"], draw);

  const root = panelRoot("rh-display");
  root.append(grid.el);
  return root;
}

/** A checkbox for a setting; `change` runs when it is clicked. */
function checkbox(change: () => void): HTMLInputElement {
  const box = document.createElement("input");
  box.type = "checkbox";
  box.className = "rh-display-check";
  box.addEventListener("change", change);
  return box;
}

registerPalette({
  id: "rhDisplay",
  title: "Display",
  side: "right",
  hidden: true,
  fill: true,
  icon: RH_ICON.properties,
  body: displayPanel(),
});
