// Layer and colour commands: LAYER (with its options), COLOR, LINETYPE. An AutoCAD layer is a class in
// Rodeo (see guestDoc.ts): visible when on and thawed, hidden by OFF or FREEZE, and shown again by ON
// or THAW. LOCK and LINETYPE are accepted and have no effect here (say so in the report).

import { LispError } from "../../types.ts";
import type { Interp } from "../../eval.ts";
import {
  Cx,
  defCommand,
  ensureDynamicSysvar,
  keywordOf,
  setSysvar,
  penOf,
  stateOf,
  textOf,
  numberOf,
  type Answer,
  type Kw,
  type Want,
} from "./engine.ts";

/** The main LAYER prompt's options. "" ends the command; a command name typed here starts that command. */
const LAYER_KW: readonly Kw[] = [
  ["?", "?"],
  ["Make", "M"],
  ["New", "N"],
  ["Set", "S"],
  "ON",
  "OFF",
  ["Color", "C"],
  ["Ltype", "L"],
  ["Ltype", "LT"],
  ["Lweight", "LW"],
  ["Lock", "LO"],
  ["Unlock", "U"],
  ["Freeze", "F"],
  ["Thaw", "T"],
  ["Plot", "P"],
  ["PStyle", "PS"],
  ["Material", "MAT"],
  ["Transparency", "TR"],
  ["Description", "D"],
  ["Erase", "E"],
  ["Rename", "R"],
  ["Merge", "MER"],
  ["Match", "MA"],
  ["State", "ST"],
  ["VPFreeze", "VP"],
  ["VPThaw", "VPT"],
];

const YES_NO: readonly Kw[] = [
  ["Yes", "Y"],
  ["No", "N"],
];

interface Pending {
  /** the current layer turned off by the last OFF, until "Really turn it off?" is answered */
  offCurrent: string | null;
}

/** The names of layers, typed one list at a time until Enter. `apply` does the work for each name. */
async function* layerNames(cx: Cx, prompt: string, pend: Pending, apply: (name: string) => void): AsyncGenerator<Want, void, Answer> {
  for (;;) {
    const a = yield { prompt, text: true, keywords: pend.offCurrent !== null ? YES_NO : undefined };
    if (a.kind === "enter") return;
    const kw = keywordOf(a);
    if (kw === "Yes") {
      pend.offCurrent = null;
      continue;
    }
    if (kw === "No") {
      if (pend.offCurrent !== null) cx.doc.setLayer(pend.offCurrent, { visible: true });
      pend.offCurrent = null;
      continue;
    }
    const s = textOf(a);
    if (s === null) throw new LispError("LAYER: a layer name is needed");
    for (const name of s.split(",").map((x) => x.trim()).filter((x) => x !== "")) apply(name);
  }
}

/** An existing layer's name as the drawing has it; LispError when there is none. */
function existing(cx: Cx, name: string): string {
  const l = cx.doc.layer(name);
  if (l === null) throw new LispError(`Layer "${name}" doesn't exist`);
  return l.name;
}

defCommand("LAYER", [], async function* (cx) {
  const pend: Pending = { offCurrent: null };
  for (;;) {
    const a = yield { prompt: "Enter an option [Make/New/Set/ON/OFF/Color/Ltype/Lock/Unlock/Freeze/Thaw/Lweight]:", keywords: LAYER_KW, orCommand: true };
    if (a.kind === "enter") return;
    const kw = keywordOf(a);
    switch (kw) {
      case "Make": {
        const name = textOf(yield { prompt: "Enter name for new layer to be made current:", text: true });
        if (!name) return;
        cx.doc.setCurrentLayer(name);
        break;
      }
      case "New": {
        yield* layerNames(cx, "Enter name list for new layers:", { offCurrent: null }, (name) => cx.doc.ensureLayer(name));
        break;
      }
      case "Set": {
        const name = textOf(yield { prompt: "Enter name of layer to make current:", text: true });
        if (!name) return;
        cx.doc.setCurrentLayer(existing(cx, name));
        break;
      }
      case "ON":
      case "OFF": {
        const on = kw === "ON";
        yield* layerNames(cx, `Enter name(s) of layer(s) to turn ${on ? "on" : "off"}:`, pend, (name) => {
          const real = existing(cx, name);
          cx.doc.setLayer(real, { visible: on });
          if (!on && cx.doc.currentLayer() === real) pend.offCurrent = real;
        });
        break;
      }
      case "Freeze":
      case "Thaw": {
        const freeze = kw === "Freeze";
        yield* layerNames(cx, `Enter name(s) of layer(s) to ${freeze ? "freeze" : "thaw"}:`, { offCurrent: null }, (name) => cx.doc.setLayer(existing(cx, name), { visible: !freeze }));
        break;
      }
      case "Color": {
        const v = yield { prompt: "Enter color name or number (1-255) or [True color]:", text: true, numbers: true };
        let pen: string;
        const n = numberOf(v);
        const t = textOf(v);
        if (n !== null) pen = penOf(n);
        else if (t !== null && t.toUpperCase() === "T") pen = penOf(textOf(yield { prompt: "Enter RGB value (r,g,b):", text: true }));
        else if (t !== null) pen = penOf(t);
        else break;
        if (pen === "bylayer") throw new LispError("LAYER: a layer's colour can't be by layer");
        yield* layerNames(cx, "Enter name list for changing color:", { offCurrent: null }, (name) => {
          cx.doc.setLayer(existing(cx, name), { pen });
        });
        break;
      }
      case "Lweight": {
        yield { prompt: "Enter new lineweight:", text: true, numbers: true };
        yield* layerNames(cx, "Enter name list for changing lineweight:", { offCurrent: null }, () => undefined);
        break;
      }
      case "Ltype": {
        yield { prompt: "Enter name of linetype to load or set:", text: true };
        yield* layerNames(cx, "Enter name list for changing linetype:", { offCurrent: null }, () => undefined);
        break;
      }
      case "Lock":
      case "Unlock":
        yield* layerNames(cx, `Enter name list for ${kw === "Lock" ? "locking" : "unlocking"} layers:`, { offCurrent: null }, () => undefined);
        break;
      case "?":
        yield* layerNames(cx, "Enter name(s) of layer(s) to list <*>:", { offCurrent: null }, () => undefined);
        break;
      case "Rename": {
        const oldName = textOf(yield { prompt: "Enter old layer name:", text: true });
        const newName = textOf(yield { prompt: "Enter new layer name:", text: true });
        if (oldName && newName) cx.doc.setLayer(existing(cx, oldName), { rename: newName });
        break;
      }
      case "Plot":
      case "PStyle":
      case "Material":
      case "Transparency":
      case "Description":
      case "Erase":
      case "Merge":
      case "Match":
      case "State":
      case "VPFreeze":
      case "VPThaw":
        // accepted with its answers; Rodeo keeps no plot, material or state settings per layer
        yield* layerNames(cx, `Enter name list for ${kw.toLowerCase()}:`, { offCurrent: null }, () => undefined);
        break;
      default:
        throw new LispError("LAYER: that option isn't supported yet");
    }
  }
});

// ---- COLOR, LINETYPE --------------------------------------------------------------------------

defCommand("COLOR", [], async function* (cx) {
  const v = yield { prompt: "Enter default object color or [ByLayer/True color]:", text: true, numbers: true };
  const n = numberOf(v);
  let typed: string | null = textOf(v);
  let value: string | number | null = n ?? typed;
  if (typed !== null && typed.toUpperCase() === "T") {
    typed = textOf(yield { prompt: "Enter RGB value (r,g,b):", text: true });
    value = typed;
  }
  if (value === null || value === "") return;
  const st = stateOf(cx.it);
  st.pen = penOf(value);
  st.penText = typeof value === "number" ? String(value) : value.toUpperCase();
  // CECOLOR may belong to the tables family (a text variable); write the value through it as well.
  setSysvar(cx.it, "CECOLOR", st.penText);
});

defCommand("LINETYPE", [], async function* () {
  const kw = keywordOf(
    yield { prompt: "Enter an option [Create/Load/Set]:", keywords: [["Create", "C"], ["Load", "L"], ["Set", "S"]] },
  );
  if (kw === "Create") throw new LispError("LINETYPE: Create isn't supported yet");
  if (kw === "Load" || kw === "Set") {
    // accepted and ignored: Rodeo draws its own line styles
    for (;;) {
      const a = yield { prompt: "Enter linetype name:", text: true };
      if (a.kind === "enter") return;
      if (kw === "Set") return;
    }
  }
});

/** The layer and colour sysvars: CLAYER is the drawing's current layer; CECOLOR is the colour new objects get. */
export function installLayerVars(it: Interp): void {
  ensureDynamicSysvar(
    it,
    "CLAYER",
    () => {
      const doc = it.host.doc;
      return doc ? doc.currentLayer() : "0";
    },
    (v) => {
      if (typeof v === "string" && it.host.doc) it.host.doc.setCurrentLayer(v);
    },
  );
  ensureDynamicSysvar(
    it,
    "CECOLOR",
    () => stateOf(it).penText,
    (v) => {
      const st = stateOf(it);
      st.pen = penOf(v);
      st.penText = typeof v === "string" ? v.toUpperCase() : String(v);
    },
  );
}
