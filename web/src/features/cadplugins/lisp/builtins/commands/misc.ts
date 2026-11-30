// Settings, view, undo and reporting commands. Settings set the system variables AutoCAD keeps for them
// (OSMODE, ORTHOMODE, SNAPMODE, GRIDMODE, TEXTSIZE, LTSCALE, FILLETRAD, and the readouts AREA, PERIMETER,
// DISTANCE). View commands (ZOOM, PAN, REGEN, REDRAW) hand ZOOM to the page through host.zoom and
// otherwise do nothing here. Commands that are accepted and have no effect say so in their comment.

import { ensureSysvar, setSysvar, Cx, defCommand, keywordOf, numberOf, pointOf, selectLoop, stateOf, textOf, dist2, type Kw, numText, degOf, angleRad } from "./engine.ts";
import { unit, type V3 } from "../../host.ts";
import type { Interp } from "../../eval.ts";
import { LispError, type Val } from "../../types.ts";

const ON_OFF: readonly Kw[] = ["ON", "OFF"];

/** The variable AutoCAD keeps for each on/off setting, and its name for the prompt. */
function toggle(name: string, cmd: string): void {
  defCommand(cmd, [], async function* (cx) {
    const a = yield { prompt: `Enter mode [ON/OFF] <Off>:`, keywords: ON_OFF, orCommand: true };
    const kw = keywordOf(a);
    if (kw === null) return;
    setSysvar(cx.it, name, kw === "ON" ? 1n : 0n);
  });
}

// ---- settings ----------------------------------------------------------------------------------

const OSNAP_BITS: Readonly<Record<string, number>> = {
  END: 1,
  MID: 2,
  CEN: 4,
  NOD: 8,
  QUA: 16,
  INT: 32,
  INS: 64,
  PER: 128,
  TAN: 256,
  NEA: 512,
  APP: 2048,
  EXT: 1024,
  PAR: 8192,
};

defCommand("OSNAP", [], async function* (cx) {
  const text = textOf(yield { prompt: "Enter object snap modes:", text: true, orCommand: true });
  if (text === null || text.trim() === "") return;
  const tokens = text.split(",").map((t) => t.trim().toUpperCase()).filter((t) => t !== "");
  if (tokens.some((t) => t === "NONE" || t === "OFF")) {
    setSysvar(cx.it, "OSMODE", 0n);
    return;
  }
  let bits = 0;
  for (const t of tokens) {
    const b = OSNAP_BITS[t.slice(0, 3)];
    if (b === undefined) throw new LispError(`Unknown object snap mode: ${t}`);
    bits |= b;
  }
  setSysvar(cx.it, "OSMODE", BigInt(bits));
});

toggle("ORTHOMODE", "ORTHO");
toggle("GRIDMODE", "GRID");

defCommand("SNAP", [], async function* (cx) {
  const a = yield { prompt: "Specify snap spacing or [ON/OFF/Aspect/Rotate/Style/Type] <10>:", numbers: true, keywords: ON_OFF, orCommand: true };
  const kw = keywordOf(a);
  if (kw === "ON" || kw === "OFF") setSysvar(cx.it, "SNAPMODE", kw === "ON" ? 1n : 0n);
  // a spacing is accepted and not kept: Rodeo has its own snap
});

defCommand("UCS", [], async function* () {
  const a = yield { prompt: "Enter an option [World/...]:", text: true, numbers: true, points: true, keywords: [["World", "W"], ["Previous", "P"]], orCommand: true };
  if (a.kind === "enter") return;
  // the world is the only system Rodeo has, so World and Previous (the one before it, which is the world too) change nothing
  if (keywordOf(a) === "World" || keywordOf(a) === "Previous") return;
  throw new LispError("UCS: only the world coordinate system is supported");
});

defCommand("STYLE", [], async function* (cx) {
  const name = textOf(yield { prompt: "Enter name of text style:", text: true });
  if (!name) return;
  yield { prompt: "Enter font file name or font family name <txt>:", text: true };
  const h = numberOf(yield { prompt: "Specify height <0.0000>:", numbers: true });
  if (h !== null && h > 0) setSysvar(cx.it, "TEXTSIZE", h);
  yield { prompt: "Specify width factor <1.0000>:", numbers: true };
  yield { prompt: "Specify oblique angle <0>:", numbers: true };
  yield { prompt: "Enter text generation [Backwards] <N>:", text: true };
  yield { prompt: "Enter text generation [Upside-down] <N>:", text: true };
  yield { prompt: "Enter vertical text? [Yes/No] <N>:", text: true, orCommand: true };
});

defCommand("UNITS", [], async function* () {
  // six answers (types and precisions, angle direction, clockwise): consumed, not kept
  for (let i = 0; i < 6; i++) yield { prompt: "Enter units option:", text: true, numbers: true, orCommand: i === 5 };
});

defCommand("LIMITS", [], async function* () {
  const a = yield { prompt: "Specify lower left corner or [ON/OFF] <0.0000,0.0000>:", points: true, keywords: ON_OFF };
  if (a.kind === "enter" || keywordOf(a) !== null) return;
  yield { prompt: "Specify upper right corner <12.0000,9.0000>:", points: true };
});

defCommand("LTSCALE", [], async function* (cx) {
  const n = numberOf(yield { prompt: "Enter new linetype scale factor <1.0000>:", numbers: true });
  if (n !== null) setSysvar(cx.it, "LTSCALE", n);
});

// ---- view --------------------------------------------------------------------------------------

const ZOOM_KW: readonly Kw[] = [["All", "A"], ["Center", "C"], ["Dynamic", "D"], ["Extents", "E"], ["Previous", "P"], ["Scale", "S"], ["Window", "W"], ["Object", "O"]];

/** A drawing-unit point as millimetres, for the page. */
function mm(cx: Cx, p: V3): V3 {
  return cx.toMm(p);
}

defCommand("ZOOM", [], async function* (cx) {
  const a = yield {
    prompt: "Specify corner of window, enter a scale factor (nX or nXP), or [All/Center/Dynamic/Extents/Previous/Scale/Window/Object] <real time>:",
    points: true,
    numbers: true,
    text: true,
    keywords: ZOOM_KW,
  };
  if (a.kind === "enter") return;
  const zoom = cx.it.host.zoom;
  const p = pointOf(a);
  if (p !== null) {
    const q = pointOf(yield { prompt: "Specify opposite corner:", points: true });
    if (q !== null) zoom?.("window", mm(cx, p), mm(cx, q));
    return;
  }
  const kw = keywordOf(a);
  switch (kw) {
    case "All":
    case "Extents":
    case "Previous":
    case "Dynamic":
      zoom?.(kw === "All" ? "all" : kw === "Extents" ? "extents" : kw === "Previous" ? "previous" : "dynamic");
      return;
    case "Window": {
      const p1 = pointOf(yield { prompt: "Specify first corner:", points: true });
      const p2 = pointOf(yield { prompt: "Specify opposite corner:", points: true });
      if (p1 !== null && p2 !== null) zoom?.("window", mm(cx, p1), mm(cx, p2));
      return;
    }
    case "Center": {
      const c = pointOf(yield { prompt: "Specify center point:", points: true });
      const h = numberOf(yield { prompt: "Enter magnification or height:", numbers: true });
      if (c !== null) zoom?.("center", mm(cx, c), h === null ? null : cx.len(h));
      return;
    }
    case "Object": {
      const ids = yield* selectLoop(cx, "Select objects:");
      zoom?.("object", ids);
      return;
    }
    case "Scale":
      throw new LispError("ZOOM: give a scale factor, such as 2x");
    default:
      break;
  }
  const n = numberOf(a);
  if (n !== null) {
    zoom?.("scale", n, false);
    return;
  }
  const t = textOf(a);
  const m = t === null ? null : /^(\d*\.?\d+)x$/i.exec(t.trim());
  if (m !== null && m[1] !== undefined) {
    zoom?.("scale", Number(m[1]), true);
    return;
  }
  throw new LispError(`ZOOM: ${t ?? "that"} isn't a zoom option`);
});

defCommand("PAN", [], async function* () {
  const first = yield { prompt: "Specify base point or displacement:", points: true };
  if (pointOf(first) === null) return;
  yield { prompt: "Specify second point:", points: true };
});

// Regenerating and redrawing have nothing to do in Rodeo: the page draws each change as it is made.
for (const name of ["REGEN", "REGENALL", "REDRAW", "REDRAWALL", "QSAVE", "SAVE", "TEXTSCR", "GRAPHSCR"]) {
  defCommand(name, [], async function* () {
    // no effect
  });
}

defCommand("SAVEAS", [], async function* () {
  yield { prompt: "Enter file name:", text: true };
});

defCommand("VSLIDE", [], async function* () {
  yield { prompt: "Enter slide file name:", text: true };
});

defCommand("MENU", [], async function* () {
  yield { prompt: "Enter menu file name:", text: true };
});

// ---- undo --------------------------------------------------------------------------------------

defCommand("UNDO", [], async function* (cx) {
  const a = yield {
    prompt: "Enter an option [Auto/Control/Begin/End/Mark/Back/Number/Group] <1>:",
    numbers: true,
    keywords: [["Auto", "A"], ["Control", "C"], ["Begin", "BE"], ["End", "E"], ["Mark", "M"], ["Back", "B"], ["Group", "G"]],
  };
  if (a.kind === "enter") return;
  const st = stateOf(cx.it);
  const kw = keywordOf(a);
  if (kw === "Begin") {
    st.undoMarks.push(cx.doc.beginUndo());
    return;
  }
  if (kw === "End") {
    const mark = st.undoMarks.pop();
    if (mark !== undefined) cx.doc.endUndo(mark);
    return;
  }
  // Auto, Control, Mark, Back, Group and a number are accepted and do nothing here.
});

defCommand("U", [], async function* (cx) {
  cx.doc.s.undo();
});

// ---- delay and dialogs -------------------------------------------------------------------------

defCommand("DELAY", [], async function* () {
  const ms = numberOf(yield { prompt: "Enter delay in milliseconds:", numbers: true }) ?? 0;
  // at most a tenth of a second in Rodeo: a program's pause does not hold the page
  await new Promise<void>((resolve) => setTimeout(resolve, Math.min(Math.max(0, ms), 100)));
});

// PURGE consumes its three prompts (what kind, names, verify each): nothing is purged.
defCommand("PURGE", [], async function* () {
  yield { prompt: "Enter type of items to purge [All/Blocks/...]:", text: true, orCommand: true };
  yield { prompt: "Enter name(s) to purge <*>:", text: true };
  yield { prompt: "Verify each name before purging? [Yes/No] <N>:", text: true };
});

// DRAWORDER takes its objects and a front or back option: nothing is reordered, since Rodeo keeps no order to change.
defCommand("DRAWORDER", [], async function* (cx) {
  yield* selectLoop(cx, "Select objects:");
  yield { prompt: "Enter object order option [Above/Under/Front/Back]:", keywords: [["Front", "F"], ["Back", "B"]] };
});

// ---- setvar ------------------------------------------------------------------------------------

defCommand("SETVAR", [], async function* (cx) {
  const name = textOf(yield { prompt: "Enter variable name or [?]:", text: true });
  if (!name) return;
  const sv = cx.it.host.sysvars?.get(name.toUpperCase());
  if (!sv) throw new LispError(`Unknown variable name "${name.toUpperCase()}"`);
  const v = yield { prompt: `Enter new value for ${name.toUpperCase()}:`, text: true, numbers: true, orCommand: true };
  const n = numberOf(v);
  const t = textOf(v);
  if (n === null && t === null) return;
  if (!sv.set) throw new LispError(`${name.toUpperCase()} is read-only`);
  let value: Val;
  if (n !== null) value = Number.isInteger(n) ? BigInt(n) : n;
  else {
    const parsed = numText(t ?? "");
    value = parsed === null ? (t as string) : Number.isInteger(parsed) && !/[.eE]/.test(t ?? "") ? BigInt(parsed) : parsed;
  }
  sv.set(cx.it, value);
});

// ---- readouts: AREA, DIST, ID, LIST ----------------------------------------------------------

const fix4 = (x: number): string => x.toFixed(4);

/** Shoelace area of a closed polygon of (x, y) in any units. */
function shoelace(pts: readonly V3[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i] as V3;
    const q = pts[(i + 1) % pts.length] as V3;
    s += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(s) / 2;
}

function perimeterOf(pts: readonly V3[], closed: boolean): number {
  let s = 0;
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) s += dist2(pts[i] as V3, pts[(i + 1) % pts.length] as V3);
  return s;
}

function report(cx: Cx, area: number, perimeter: number): void {
  setSysvar(cx.it, "AREA", area);
  setSysvar(cx.it, "PERIMETER", perimeter);
  cx.it.write(`Area = ${fix4(area)}, Perimeter = ${fix4(perimeter)}\n`);
}

defCommand("AREA", [], async function* (cx) {
  const first = yield { prompt: "Specify first corner point or [Object/Add/Subtract]:", points: true, keywords: [["Object", "O"]] };
  if (first.kind === "enter") return;
  const k = unit(cx.it);
  if (keywordOf(first) === "Object") {
    const e = yield { prompt: "Select objects:", entity: true };
    if (e.kind !== "entity") return;
    const ent = cx.doc.get(e.id);
    if (ent === null) return;
    if (ent.kind === "circle" && ent.center && ent.radius !== undefined) {
      const r = ent.radius / k;
      report(cx, Math.PI * r * r, 2 * Math.PI * r);
      return;
    }
    if (ent.kind === "polyline" && ent.points && ent.closed) {
      const pts = ent.points.map((p) => [p[0] / k, p[1] / k, 0] as V3);
      report(cx, shoelace(pts), perimeterOf(pts, true));
      return;
    }
    throw new LispError("AREA: that object has no area here");
  }
  const start = pointOf(first);
  if (start === null) return;
  const pts: V3[] = [start];
  for (;;) {
    const p = pointOf(yield { prompt: "Specify next point or [Arc/Length/Undo]:", points: true });
    if (p === null) break;
    pts.push(p);
  }
  if (pts.length < 3) throw new LispError("AREA: needs at least three points");
  report(cx, shoelace(pts), perimeterOf(pts, true));
});

defCommand("DIST", [], async function* (cx) {
  const p1 = pointOf(yield { prompt: "Specify first point:", points: true });
  if (p1 === null) return;
  const p2 = pointOf(yield { prompt: "Specify second point:", points: true });
  if (p2 === null) return;
  const d = Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]);
  const ang = degOf(angleRad(p1, p2));
  setSysvar(cx.it, "DISTANCE", d);
  cx.it.write(
    `Distance = ${fix4(d)}, Angle in XY Plane = ${fix4(ang)}, Delta X = ${fix4(p2[0] - p1[0])}, Delta Y = ${fix4(p2[1] - p1[1])}, Delta Z = ${fix4(p2[2] - p1[2])}\n`,
  );
});

defCommand("ID", [], async function* (cx) {
  const p = pointOf(yield { prompt: "Specify point:", points: true });
  if (p === null) return;
  cx.it.write(`X = ${fix4(p[0])}  Y = ${fix4(p[1])}  Z = ${fix4(p[2])}\n`);
});

defCommand("LIST", [], async function* (cx) {
  const ids = yield* selectLoop(cx, "Select objects:");
  const k = unit(cx.it);
  for (const id of ids) {
    const e = cx.doc.get(id);
    if (e === null) continue;
    const lines = [`${e.typeName.toUpperCase()}`, `  Layer: ${e.layer}`];
    if (e.kind === "line" && e.a && e.b) lines.push(`  From: ${fix4(e.a[0] / k)}, ${fix4(e.a[1] / k)}`, `  To: ${fix4(e.b[0] / k)}, ${fix4(e.b[1] / k)}`, `  Length = ${fix4(dist2(e.a, e.b) / k)}`);
    if (e.kind === "circle" && e.center && e.radius !== undefined) lines.push(`  Radius = ${fix4(e.radius / k)}`);
    cx.it.write(lines.join("\n") + "\n");
  }
});

// ---- commands registered only to say they are not supported yet ------------------------------

for (const name of ["HATCH", "BHATCH", "DIM", "DIM1", "DIMLINEAR", "DIMALIGNED"]) {
  defCommand(name, [], async function* () {
    throw new LispError(`${name} isn't supported yet`);
  });
}

/** Registers the settings' system variables that no other family has. */
export function installMisc(it: Interp): void {
  ensureSysvar(it, "OSMODE", 0n);
  ensureSysvar(it, "ORTHOMODE", 0n);
  ensureSysvar(it, "GRIDMODE", 0n);
  ensureSysvar(it, "SNAPMODE", 0n);
  ensureSysvar(it, "TEXTSIZE", 0.2);
  ensureSysvar(it, "LTSCALE", 1);
  ensureSysvar(it, "FILLETRAD", 0);
  ensureSysvar(it, "PEDITACCEPT", 0n);
  ensureSysvar(it, "AREA", 0);
  ensureSysvar(it, "PERIMETER", 0);
  ensureSysvar(it, "DISTANCE", 0);
}
