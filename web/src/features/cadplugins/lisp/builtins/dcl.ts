// The DCL family of AutoLISP built-ins: load_dialog, new_dialog, start_dialog and the tile functions
// that work on the dialog's state (dcl/model.ts). The dialog itself is drawn by whatever the page gives
// as ui.dialogView; this file never touches the screen.

import type { Interp } from "../eval.ts";
import { checkArgs, fromArray, int, LispError, num, point, str, T, type Val } from "../types.ts";
import { DclError, parseDcl, resolveAll, type Tile, type DclFile } from "../dcl/parser.ts";
import { baseFile } from "../dcl/base.ts";
import { DialogModel, type ActionRunner, type ActionVars, type ImageOp } from "../dcl/model.ts";

/** A loaded file: its top-level definitions, each resolved. */
interface Loaded {
  readonly file: DclFile;
  readonly tiles: Map<string, Tile>;
}

interface DclState {
  readonly loaded: Map<number, Loaded>;
  nextId: number;
  /** dialogs made with new_dialog and not yet finished, oldest first: the last is the one tile functions work on */
  readonly created: DialogModel[];
  /** dialogs being shown by start_dialog, oldest first: done_dialog ends the last */
  readonly running: DialogModel[];
}

function remove(list: DialogModel[], m: DialogModel): void {
  const i = list.indexOf(m);
  if (i >= 0) list.splice(i, 1);
}

export function install(it: Interp): void {
  const st: DclState = { loaded: new Map(), nextId: 1, created: [], running: [] };

  /** The dialog a tile function works on, or undefined when none is open. */
  const current = (): DialogModel | undefined => st.created[st.created.length - 1];

  /** Runs an action string with $value, $key, $reason, $data, $x and $y set, and puts back what they were. */
  const runner: ActionRunner = {
    async run(action: string, vars: ActionVars): Promise<void> {
      const names = ["$value", "$key", "$reason", "$data", "$x", "$y"];
      const saved = names.map((n) => it.get(n));
      it.set("$value", vars.value);
      it.set("$key", vars.key);
      it.set("$reason", BigInt(vars.reason));
      it.set("$data", vars.data);
      it.set("$x", vars.x === undefined ? null : BigInt(vars.x));
      it.set("$y", vars.y === undefined ? null : BigInt(vars.y));
      try {
        await it.evalText(action);
      } catch (e) {
        if (!(e instanceof LispError)) throw e;
        it.write(`${e.message}\n`);
      } finally {
        names.forEach((n, i) => it.set(n, saved[i]));
      }
    },
  };

  /** The name of a .dcl file the program installed: with or without the extension, any case. */
  const findFile = (name: string): string | null => {
    const files = it.host.files;
    if (!files) return null;
    const names = /\.dcl$/i.test(name) ? [name] : [name, `${name}.dcl`];
    for (const n of names) {
      const found = files.find(n);
      if (found !== null) return found;
    }
    return null;
  };

  const includeText = (name: string): string | null => {
    const found = findFile(name);
    return found === null ? null : (it.host.files?.read(found) ?? null);
  };

  it.def("load_dialog", (args) => {
    checkArgs(args, 1);
    const name = str(args[0]);
    const found = findFile(name);
    const text = found === null ? null : (it.host.files?.read(found) ?? null);
    if (found === null || text === null) return -1n;
    try {
      const file = parseDcl(text, { base: baseFile(), include: includeText });
      const tiles = resolveAll(file);
      const id = st.nextId++;
      st.loaded.set(id, { file, tiles });
      return BigInt(id);
    } catch (e) {
      if (!(e instanceof DclError)) throw e;
      it.write(`${found}: ${e.message}\n`);
      return -1n;
    }
  });

  it.def("unload_dialog", (args) => {
    checkArgs(args, 1);
    st.loaded.delete(Number(int(args[0])));
    return null;
  });

  it.def("new_dialog", (args) => {
    checkArgs(args, 2, 4);
    const name = str(args[0]);
    const loaded = st.loaded.get(Number(int(args[1])));
    if (loaded === undefined) return null;
    const tile = loaded.tiles.get(name);
    if (tile === undefined || tile.type !== "dialog") return null;
    const action = args.length > 2 && args[2] !== null ? str(args[2]) : undefined;
    const at = args.length > 3 && args[3] !== null ? point(args[3]) : undefined;
    st.created.push(new DialogModel(name, tile, runner, { defaultAction: action, x: at && Math.round(at[0]), y: at && Math.round(at[1]) }));
    return T;
  });

  it.def("start_dialog", async (args) => {
    checkArgs(args, 0);
    const view = it.host.ui?.dialogView?.();
    if (view === undefined) throw new LispError("start_dialog: there is nobody to show the dialog to");
    const model = current();
    if (model === undefined) throw new LispError("start_dialog: no dialog has been made with new_dialog");
    st.running.push(model);
    try {
      return BigInt(await model.start(view));
    } finally {
      remove(st.running, model);
      remove(st.created, model);
    }
  });

  it.def("done_dialog", (args) => {
    checkArgs(args, 0, 1);
    const model = st.running[st.running.length - 1];
    if (model === undefined) return null;
    model.finish(args.length > 0 && args[0] !== null ? Number(int(args[0])) : 0);
    return fromArray([BigInt(model.x), BigInt(model.y)]);
  });

  it.def("term_dialog", (args) => {
    checkArgs(args, 0);
    for (const m of [...st.running]) m.finish(0);
    st.created.length = 0;
    st.loaded.clear();
    return null;
  });

  it.def("action_tile", (args) => {
    checkArgs(args, 2);
    const action = str(args[1]);
    return current()?.setAction(str(args[0]), action) ? action : null;
  });

  it.def("get_tile", (args) => {
    checkArgs(args, 1);
    return current()?.get(str(args[0])) ?? null;
  });

  it.def("set_tile", (args) => {
    checkArgs(args, 2);
    const value = str(args[1]);
    return current()?.set(str(args[0]), value) ? value : null;
  });

  it.def("mode_tile", (args) => {
    checkArgs(args, 2);
    const m = current();
    const key = str(args[0]);
    const mode = Number(int(args[1]));
    if (m === undefined) return null;
    let ok: boolean;
    switch (mode) {
      case 0:
        ok = m.setEnabled(key, true);
        break;
      case 1:
        ok = m.setEnabled(key, false);
        break;
      case 2:
        ok = m.show(key, "focus");
        break;
      case 3:
        ok = m.show(key, "select");
        break;
      case 4:
        ok = m.show(key, "highlight");
        break;
      default:
        throw new LispError(`mode_tile: bad mode ${mode}`);
    }
    return ok ? T : null;
  });

  it.def("get_attr", (args) => {
    checkArgs(args, 2);
    return current()?.attr(str(args[0]), str(args[1])) ?? null;
  });

  it.def("start_list", (args) => {
    checkArgs(args, 1, 3);
    const m = current();
    const op = args.length > 1 && args[1] !== null ? Number(int(args[1])) : 3;
    if (op < 1 || op > 3) throw new LispError(`start_list: bad operation ${op}`);
    const index = args.length > 2 && args[2] !== null ? Number(int(args[2])) : undefined;
    return m?.beginList(str(args[0]), op, index) ? T : null;
  });

  it.def("add_list", (args) => {
    checkArgs(args, 1);
    const s = str(args[0]);
    return current()?.addList(s) ? s : null;
  });

  it.def("end_list", (args) => {
    checkArgs(args, 0);
    return current()?.endList() ? T : null;
  });

  it.def("start_image", (args) => {
    checkArgs(args, 1);
    return current()?.beginImage(str(args[0])) ? T : null;
  });

  it.def("vector_image", (args) => {
    checkArgs(args, 5);
    const [x1, y1, x2, y2, color] = args.map((a) => num(a));
    const op: ImageOp = { kind: "line", x1, y1, x2, y2, color };
    return current()?.drawImage(op) ? T : null;
  });

  it.def("fill_image", (args) => {
    checkArgs(args, 5);
    const [x, y, w, h, color] = args.map((a) => num(a));
    const op: ImageOp = { kind: "fill", x, y, w, h, color };
    return current()?.drawImage(op) ? T : null;
  });

  // Accepted, and draws nothing: slides are not shown by Rodeo. Returns T while an image is open, as the call would.
  it.def("slide_image", (args) => {
    checkArgs(args, 5);
    return current()?.imageOpen() ? T : null;
  });

  it.def("end_image", (args) => {
    checkArgs(args, 0);
    return current()?.endImage() ? T : null;
  });

  it.def("dimx_tile", (args) => {
    checkArgs(args, 1);
    const s = current()?.size(str(args[0]));
    return s === undefined ? null : BigInt(s[0]);
  });

  it.def("dimy_tile", (args) => {
    checkArgs(args, 1);
    const s = current()?.size(str(args[0]));
    return s === undefined ? null : BigInt(s[1]);
  });

  it.def("client_data_tile", (args) => {
    checkArgs(args, 2);
    const data: Val = args[1];
    return current()?.setData(str(args[0]), data) ? data : null;
  });

}
