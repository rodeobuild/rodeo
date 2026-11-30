// Rodeo's own things, for each look to put where that application keeps its add-ons: AutoCAD's and
// Revit's Add-ins tab (a ribbon panel), SketchUp's Extensions menu, Rhino's or Archicad's add-on menu
// along the menu bar, Illustrator's Window menu. The same few in every look, in the same order:
// the agents, Ask, Render Studio, the studies, the tutorials and what's new. The corner at the end
// of the menu or title bar (rodeoBar.ts) has the everyday ones too; this is where someone who knows
// the application looks for what an add-on brought.

import { openSearch } from "../../features/search/palette.ts";
import { lookIcon } from "./commands.ts";
import type { LookButton, RibbonPanel } from "./types.ts";

/** Icons drawn for Rodeo (stroke = currentColor, 24 units), never traced from another application. */
export const RODEO_ICONS = {
  /** a spark in a speech bubble: the agents (as the Agents palette's own icon) */
  agents: lookIcon('<path d="M5 5.5h14a1.5 1.5 0 011.5 1.5v8.5a1.5 1.5 0 01-1.5 1.5h-7l-4.5 3.5V17H5a1.5 1.5 0 01-1.5-1.5V7A1.5 1.5 0 015 5.5z"/><path d="M12 8.2l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/>'),
  /** a magnifier with a spark: ask or search */
  ask: lookIcon('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/><path d="M10.5 7.6l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7z"/>'),
  /** a camera with a lens: rendering */
  render: lookIcon('<rect x="3.5" y="7" width="17" height="12" rx="2"/><path d="M8.5 7l1.5-2.5h4L15.5 7"/><circle cx="12" cy="13" r="3.2"/>'),
  /** the sun over the horizon: the studies */
  studies: lookIcon('<path d="M3.5 17.5h17"/><path d="M7.5 17.5a4.5 4.5 0 019 0"/><path d="M12 6.5v2M5.6 9.1l1.4 1.4M18.4 9.1L17 10.5M3.5 13.5h1.8M18.7 13.5h1.8"/>'),
  /** an open book: the tutorials */
  tutorials: lookIcon('<path d="M12 7.5c-1.8-1.4-4.2-2-7-2V17c2.8 0 5.2.6 7 2 1.8-1.4 4.2-2 7-2V5.5c-2.8 0-5.2.6-7 2zM12 7.5V19"/>'),
  /** a star with a ray: what's new */
  news: lookIcon('<path d="M12 4.5l2.1 4.3 4.7.7-3.4 3.3.8 4.7L12 15.3l-4.2 2.2.8-4.7-3.4-3.3 4.7-.7z"/>'),
} as const;

/** Each of Rodeo's own things as a button, for a ribbon, a toolbar or a toolbox. */
export const RODEO_BUTTONS = {
  agents: { label: "Agents", do: { palette: "agents" }, icon: RODEO_ICONS.agents },
  ask: { label: "Ask", do: { run: () => openSearch("", true) }, icon: RODEO_ICONS.ask },
  render: { label: "Render Studio", do: { menu: "View › Render Studio" }, icon: RODEO_ICONS.render },
  studies: { label: "Studies", do: { menu: "Studies › Study Gallery…" }, icon: RODEO_ICONS.studies },
  tutorials: { label: "Tutorials", do: { menu: "Help › Tutorials" }, icon: RODEO_ICONS.tutorials },
  news: { label: "What's New", do: { menu: "Help › What's New…" }, icon: RODEO_ICONS.news },
} as const satisfies Record<string, LookButton>;

/** A ribbon panel of them (AutoCAD's and Revit's Add-ins tab): the agents and Ask large, the rest stacked small. */
export function rodeoPanel(title = "Rodeo"): RibbonPanel {
  const b = RODEO_BUTTONS;
  return {
    title,
    items: [
      { ...b.agents, size: "large" },
      { ...b.ask, size: "large" },
      [
        { ...b.render, size: "small" },
        { ...b.studies, size: "small" },
        { ...b.tutorials, size: "small" },
      ],
    ],
  };
}

/**
 * Rows for a look's menu (paths in Rodeo's menus, menuLayout.ts): the agents and voice, rendering,
 * the whole Studies menu as a submenu, the tutorials and what's new. A path is placed once in a look:
 * leave out any the look's own menus already place on purpose.
 */
export const RODEO_MENU_ROWS: readonly string[] = [
  "Window › Agents",
  "Tools › Voice Commands…",
  "-",
  "View › Render Studio",
  "Studies",
  "-",
  "Help › Tutorials",
  "Help › What's New…",
];
