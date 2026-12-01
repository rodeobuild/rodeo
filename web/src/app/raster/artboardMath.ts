// The Artboard Tool's geometry and naming, in canvas pixels (x to the right, y down from the canvas's
// top-left, as sliceMath.ts): the presets Size offers, the board a drag or a "+" makes beside another,
// the next free "Artboard n" name, portrait and landscape, and the board a new one goes beside. Pure,
// so artboardMath.check.ts covers it; artboardTool.ts draws and commits the boards.

/** The gap, in pixels, between a board and the one a "+" adds beside it. */
export const BOARD_GAP = 100;

/** A board's rectangle in canvas pixels: x0 < x1 and y0 < y1. */
export interface BoardRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** A preset size, in pixels; "custom" keeps the size the W and H boxes give. */
export interface BoardPreset {
  readonly id: string;
  readonly label: string;
  readonly w?: number;
  readonly h?: number;
}

/** The sizes Size offers, in Photoshop's order. */
export const BOARD_PRESETS: readonly BoardPreset[] = [
  { id: "custom", label: "Custom" },
  { id: "iphone15", label: "iPhone 15", w: 393, h: 852 },
  { id: "ipad", label: "iPad", w: 820, h: 1180 },
  { id: "web", label: "Web", w: 1920, h: 1080 },
  { id: "a4", label: "A4", w: 2480, h: 3508 },
  { id: "letter", label: "Letter", w: 2550, h: 3300 },
];

/** The side of a board a "+" sits beside. */
export type BoardSide = "left" | "right" | "top" | "bottom";

/** A board's width and height. */
export function boardSize(r: BoardRect): { w: number; h: number } {
  return { w: r.x1 - r.x0, h: r.y1 - r.y0 };
}

/** The name of the n-th board: "Artboard 1". */
export function boardName(n: number): string {
  return `Artboard ${n}`;
}

/** One more than the highest "Artboard n" among the names, so a name is never used twice. */
export function nextBoardNumber(names: readonly string[]): number {
  let top = 0;
  for (const name of names) {
    const m = /^Artboard (\d+)$/.exec(name.trim());
    if (m) top = Math.max(top, Number(m[1]));
  }
  return top + 1;
}

/** A board `w` × `h` pixels at the top-left corner (x0, y0). */
export function boardAt(x0: number, y0: number, w: number, h: number): BoardRect {
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

/** The board of the same size beside `r` on `side`, `gap` pixels away (BOARD_GAP by default). */
export function beside(r: BoardRect, side: BoardSide, gap: number = BOARD_GAP): BoardRect {
  const { w, h } = boardSize(r);
  if (side === "left") return boardAt(r.x0 - gap - w, r.y0, w, h);
  if (side === "right") return boardAt(r.x1 + gap, r.y0, w, h);
  if (side === "top") return boardAt(r.x0, r.y0 - gap - h, w, h);
  return boardAt(r.x0, r.y1 + gap, w, h);
}

/** A new board `w` × `h` to the right of `last`, aligned with its top edge, BOARD_GAP away. */
export function rightOf(last: BoardRect, w: number, h: number): BoardRect {
  return boardAt(last.x1 + BOARD_GAP, last.y0, w, h);
}

/** A drag's rectangle in whole pixels (floor of the low corner, ceiling of the high), or null when it has no area. */
export function dragBoard(ax: number, ay: number, bx: number, by: number): BoardRect | null {
  const x0 = Math.floor(Math.min(ax, bx));
  const y0 = Math.floor(Math.min(ay, by));
  const x1 = Math.ceil(Math.max(ax, bx));
  const y1 = Math.ceil(Math.max(ay, by));
  return x1 - x0 >= 1 && y1 - y0 >= 1 ? { x0, y0, x1, y1 } : null;
}

/** The portrait (taller than wide) and landscape (wider than tall) sizes of a board's two sides. */
export function oriented(w: number, h: number, portrait: boolean): { w: number; h: number } {
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  return portrait ? { w: short, h: long } : { w: long, h: short };
}

/** A whole number of pixels, at least one; what a W or H box gives. */
export function sidePixels(v: number): number {
  return Math.max(1, Math.round(v));
}
