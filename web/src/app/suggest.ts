// What to do next with a selection: a row of up to four actions at the top of Object Info that suit
// what is selected (a wall takes a door, two solids join), so a newcomer finds them where they are
// looking. Each is a menu command or a tool the program already has, and shows only while it applies.
// Rodeo's own layout only. `suggestionsFor` is pure (suggest.check.ts).

import type { ToolId } from "./state.ts";

export interface Suggestion {
  readonly label: string;
  /** a menu command, by its path as built (menubar.ts) */
  readonly run?: string;
  /** or a tool to pick up */
  readonly tool?: ToolId;
  /** a command's icon (toolColumn.ts); a tool has its own */
  readonly icon?: string;
}

/** What a suggestion turns on: a selected object's type, and its plug-in's name when it has one. */
export interface Kind {
  readonly type: string;
  readonly plugin?: string;
}

/** the most shown at once: a row or two of the panel */
export const MOST = 4;

const FLAT: ReadonlySet<string> = new Set(["rectangle", "rounded-rectangle", "polygon", "polyline", "arc"]);
const SOLID: ReadonlySet<string> = new Set(["extrude", "multiple-extrude", "sweep", "solid", "generic-solid"]);

const tool = (label: string, id: ToolId): Suggestion => ({ label, tool: id });
const run = (label: string, path: string, icon: string): Suggestion => ({ label, run: path, icon });

const EXTRUDE = run("Extrude", "Model › Extrude…", "extrude");
const GROUP = run("Group", "Modify › Group", "group");
const SIMILAR = run("Draw Another", "Edit › Create Similar Object", "similar");
const DUPLICATE = run("Duplicate", "Edit › Duplicate", "duplicate");

/** The actions that suit a selection, best first; those that don't apply now are the caller's to leave out. */
export function suggestionsFor(kinds: readonly Kind[]): readonly Suggestion[] {
  if (kinds.length === 0) return [];
  const all = (test: (k: Kind) => boolean): boolean => kinds.every(test);
  const several = kinds.length > 1;
  const type = (name: string) => (k: Kind) => k.type === name;
  const plugin = (name: RegExp) => (k: Kind) => k.plugin !== undefined && name.test(k.plugin);

  if (all(type("wall"))) return [tool("Add Door", "door"), tool("Add Window", "window"), several ? tool("Join Walls", "walljoin") : SIMILAR];
  if (all((k) => SOLID.has(k.type))) {
    if (several) return [run("Add Solids", "Model › Add Solids", "add"), run("Subtract Solids", "Model › Subtract Solids", "subtract"), run("Intersect Solids", "Model › Intersect Solids", "intersect"), GROUP];
    return [tool("Push/Pull", "pushpull"), tool("Fillet Edge", "filletedge"), tool("Shell Solid", "shellsolid"), tool("Paint Material", "paintmaterial")];
  }
  if (all((k) => FLAT.has(k.type))) {
    if (several) return [run("Combine", "Modify › Surfaces › Add Surface", "add"), run("Cut Out", "Modify › Surfaces › Clip Surface", "subtract"), run("Align", "Modify › Align › Align/Distribute…", "align"), GROUP];
    return [EXTRUDE, run("Building Part", "AEC › Create Objects from Shapes…", "build"), tool("Offset", "offset"), SIMILAR];
  }
  if (all(type("line"))) return several ? [run("Join", "Modify › Compose", "add"), tool("Fillet", "fillet"), tool("Trim", "trim"), GROUP] : [tool("Offset", "offset"), tool("Trim", "trim")];
  if (!several) {
    if (all(type("group"))) return [run("Edit Group", "Modify › Edit Group", "edit"), run("Ungroup", "Modify › Ungroup", "ungroup"), run("Create Symbol", "Modify › Create Symbol…", "symbol")];
    if (all(type("symbol"))) return [run("Edit Symbol", "Modify › Edit Symbol", "edit"), run("Replace", "Modify › Convert › Replace with Symbol…", "symbol")];
    if (all(type("viewport"))) return [run("Edit Crop", "Modify › Edit Crop…", "crop")];
  }
  if (all(plugin(/instrument|lighting device/i))) return [tool("Focus Lights", "focusinstrument"), run("Number", "Stage › Lighting › Spotlight Numbering…", "number"), several ? run("Align", "Modify › Align › Align/Distribute…", "align") : SIMILAR];
  if (all(plugin(/^(cc|connectcad|device$)/i))) return [tool("Add Socket", "ccsocket"), tool("Connect", "ccconnect")];
  if (several) return [run("Align", "Modify › Align › Align/Distribute…", "align"), GROUP];
  return [SIMILAR, DUPLICATE];
}
