// The graphics family of AutoLISP built-ins: lines and text drawn over the drawing for a moment (they go
// away at the next redraw or when the command ends), and grread, which reads the next move, click or key.
// Drawing goes through LispUi.draw / clear / status. With nobody at the screen (a program run without a
// user) the drawing calls do nothing; grread still needs the user.

import type { Interp } from "../eval.ts";
import { fromMm, needUi, toMm, type TempLine } from "../host.ts";
import { prin1 } from "../printer.ts";
import { Ename, LispError, checkArgs, fromArray, int, num, point, pointVal, str, toArray, type Val } from "../types.ts";

type P3 = [number, number, number];

/** AutoLISP's test for a flag: nil and 0 are false, anything else true. */
function truthy(v: Val): boolean {
  if (v === null) return false;
  if (typeof v === "bigint") return v !== 0n;
  if (typeof v === "number") return v !== 0;
  return true;
}

/** A 4 x 4 transformation matrix, by rows. */
function matrixOf(v: Val): number[][] {
  const rows = toArray(v);
  if (rows.length !== 4) throw new LispError("bad matrix: it needs four rows");
  return rows.map((row) => {
    const cells = toArray(row);
    if (cells.length !== 4) throw new LispError("bad matrix: each row needs four numbers");
    return cells.map((c) => num(c));
  });
}

function applyMatrix(m: readonly number[][], p: P3): P3 {
  const [x, y, z] = p;
  const r = (i: number): number => (m[i]?.[0] ?? 0) * x + (m[i]?.[1] ?? 0) * y + (m[i]?.[2] ?? 0) * z + (m[i]?.[3] ?? 0);
  return [r(0), r(1), r(2)];
}

export function install(it: Interp): void {
  it.def("GRDRAW", (a, me) => {
    checkArgs(a, 3, 4);
    const from = point(a[0]);
    const to = point(a[1]);
    const color = Number(int(a[2], "grdraw"));
    const line: TempLine = { a: toMm(me, from), b: toMm(me, to), color, highlight: a.length > 3 && truthy(a[3]) };
    me.host.ui?.draw([line]);
    return null;
  });

  // grvecs: a list of colour numbers and points. Each two points make a line, in the colour given before them
  // (7 until one is given). An optional 4 x 4 matrix moves the points before they are drawn.
  it.def("GRVECS", (a, me) => {
    checkArgs(a, 1, 2);
    const m = a.length > 1 && a[1] !== null ? matrixOf(a[1]) : null;
    const lines: TempLine[] = [];
    let color = 7;
    let open: P3 | null = null;
    for (const item of toArray(a[0])) {
      if (typeof item === "bigint") {
        color = Number(item);
        continue;
      }
      const raw = point(item);
      const p = m ? applyMatrix(m, raw) : raw;
      if (open === null) {
        open = p;
      } else {
        lines.push({ a: toMm(me, open), b: toMm(me, p), color, highlight: false });
        open = null;
      }
    }
    if (open !== null) throw new LispError("grvecs: the vector list ends with one point");
    me.host.ui?.draw(lines);
    return null;
  });

  it.def("GRCLEAR", (a, me) => {
    checkArgs(a, 0);
    me.host.ui?.clear();
    return null;
  });

  // redraw: with nothing, clears the temporary graphics. With an entity and a mode (1 show, 2 hide,
  // 3 highlight, 4 unhighlight) it does nothing: the drawing does not hide or highlight single objects yet.
  it.def("REDRAW", (a, me) => {
    checkArgs(a, 0, 2);
    if (a.length === 0 || a[0] === null) {
      me.host.ui?.clear();
      return null;
    }
    if (!(a[0] instanceof Ename)) throw new LispError(`bad argument type: enamep: ${prin1(a[0])}`);
    if (a.length === 2) {
      const mode = Number(int(a[1], "redraw"));
      if (mode < 1 || mode > 4) throw new LispError(`bad argument type: redraw mode ${mode}`);
    }
    return null;
  });

  // grtext: box -1 and -2 are the status line. Other box numbers (the menu's text boxes) are not drawn.
  it.def("GRTEXT", (a, me) => {
    if (a.length === 0) {
      me.host.ui?.status("");
      return null;
    }
    checkArgs(a, 2, 3);
    const box = Number(int(a[0], "grtext"));
    const text = str(a[1], "grtext");
    if (box === -1 || box === -2) me.host.ui?.status(text);
    return null;
  });

  // grread: [track [allkeys [curtype]]]. curtype is not used. Esc raises "Function cancelled" unless
  // allkeys has bit 8, when it gives (2 27).
  it.def("GRREAD", async (a, me) => {
    checkArgs(a, 0, 3);
    const track = a.length > 0 && truthy(a[0]);
    const allkeys = a.length > 1 && a[1] !== null ? Number(int(a[1], "grread")) : 0;
    const ev = await needUi(me, "grread").event({ track });
    switch (ev.kind) {
      case "move":
        return fromArray([5n, pointVal(fromMm(me, ev.at))]);
      case "pick":
        return fromArray([3n, pointVal(fromMm(me, ev.at))]);
      case "key":
        return fromArray([2n, BigInt(Math.trunc(ev.code))]);
      case "rightclick":
        return fromArray([25n, 0n]);
      case "cancel":
        if (allkeys & 8) return fromArray([2n, 27n]);
        throw new LispError("Function cancelled");
    }
  });
}
