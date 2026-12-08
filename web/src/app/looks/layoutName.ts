// A layout's name as Rhino gave it. A sheet layer's name has to differ from every class's and
// layer's, so a Rhino layout named as a layer of the model ("101") comes in as "101 Layout" with
// Rhino's name kept as its title (rhinoLayouts.ts). The Rhino look's tabs and Layouts panel show
// Rhino's name; a layout renamed since, or made in Rodeo, shows its own.

import type { LayerInfo } from "@rodeo.build/vwx/types";

/** The name the Rhino look shows for sheet layer `l`. */
export function layoutName(l: Pick<LayerInfo, "name" | "title">): string {
  const t = l.title.trim();
  if (!t || t === l.name) return l.name;
  return l.name === `${t} Layout` || l.name.startsWith(`${t} Layout `) ? t : l.name;
}
