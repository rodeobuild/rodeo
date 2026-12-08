// Every GDL command, loaded in one place. Each module registers its commands with registerCommands
// when it is imported; the interpreter's own commands (the coordinate stack, PEN, MATERIAL, RESOL…)
// come first, so a geometry module that names one of them on purpose replaces it.

import "./interp.ts";
import "./prisms.ts";
import "./prims3d.ts";
import "./sweeps.ts";
import "./primitives.ts";
import "./binary.ts";
import "./cuts.ts";
import "./prims2d.ts";

export { run, type MacroPart, type RunOptions } from "./interp.ts";
export { parse } from "./parser.ts";
