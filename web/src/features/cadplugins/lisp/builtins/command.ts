// The command family of AutoLISP: (command ...), (command-s ...) and (vl-cmdf ...), the PAUSE variable,
// the screen-switch functions, and the system variables the commands keep (CMDACTIVE, LASTPOINT, CLAYER,
// CECOLOR and the settings). The commands themselves are in commands/ (one file per group); importing a
// file registers its commands, so a new group is added by importing it below.

import type { Interp } from "../eval.ts";
import { pointVal, T, type Val } from "../types.ts";
import { PAUSE, endActive, endStrict, ensureDynamicSysvar, ensureSysvar, feedCommandArg, runCommandArgs, stateOf } from "./commands/engine.ts";
import "./commands/draw.ts";
import "./commands/modify.ts";
import "./commands/layer.ts";
import "./commands/misc.ts";
import { installExtra } from "./commands/extra.ts";
import { installLayerVars } from "./commands/layer.ts";
import { installMisc } from "./commands/misc.ts";

async function runEach(it: Interp, forms: readonly Val[], strict: boolean): Promise<void> {
  if (forms.length === 0) {
    await endActive(it);
    return;
  }
  for (const f of forms) await feedCommandArg(it, await it.eval(f));
  await endStrict(it, strict);
}

export function install(it: Interp): void {
  // (command ...) evaluates each argument as it gives it to the command, not all of them first
  it.defSpecial("COMMAND", async (forms, me) => {
    await runEach(me, forms, false);
    return null;
  });
  it.defSpecial("COMMAND-S", async (forms, me) => {
    await runEach(me, forms, true);
    return null;
  });
  // as a value (apply, funcall, mapcar) the name is a function, whose arguments come evaluated first
  it.redef("COMMAND", async (args, me) => {
    await runCommandArgs(me, args, false);
    return null;
  });
  it.redef("COMMAND-S", async (args, me) => {
    await runCommandArgs(me, args, true);
    return null;
  });
  it.def("VL-CMDF", async (args, me) => {
    await runCommandArgs(me, args, false);
    return T;
  });
  // the variable PAUSE: an argument with its value asks the user
  it.set("PAUSE", PAUSE);
  for (const name of ["TEXTSCR", "GRAPHSCR", "TEXTPAGE"]) it.def(name, () => null);
  ensureDynamicSysvar(it, "CMDACTIVE", () => (stateOf(it).active !== null ? 1n : 0n));
  ensureSysvar(it, "LASTPOINT", pointVal([0, 0, 0]));
  installLayerVars(it);
  installMisc(it);
  installExtra(it);
}
