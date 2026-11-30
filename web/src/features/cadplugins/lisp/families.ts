// Every family of AutoLISP built-ins, in the order they are registered. Each file under builtins/
// exports install(it); a name two families both register throws as the interpreter is made, so a
// clash shows at once.

import { createInterp, type Interp, type LispHost } from "./eval.ts";
import "./host.ts";
import * as command from "./builtins/command.ts";
import * as dcl from "./builtins/dcl.ts";
import * as entities from "./builtins/entities.ts";
import * as files from "./builtins/files.ts";
import * as graphics from "./builtins/graphics.ts";
import * as input from "./builtins/input.ts";
import * as selection from "./builtins/selection.ts";
import * as strings from "./builtins/strings.ts";
import * as tables from "./builtins/tables.ts";
import * as vla from "./builtins/vla.ts";
import * as misc from "./builtins/misc.ts";
import * as acet from "./builtins/acet.ts";

const FAMILIES = [strings, files, tables, entities, selection, input, graphics, command, dcl, vla, misc, acet];

/** An interpreter with the whole of Rodeo's AutoLISP, working on what `host` gives it. */
export function createLisp(host: LispHost = {}): Interp {
  const it = createInterp();
  it.host = { ...it.host, ...host };
  for (const family of FAMILIES) family.install(it);
  return it;
}
