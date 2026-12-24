// Whether the pointer is on its way to an open submenu: cutting the corner across the rows between
// a row and its submenu should not shut it. Pure, so a Node check can load it (menuAim.check.ts).

export interface At {
  readonly x: number;
  readonly y: number;
}

export interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** how far outside the way there still counts (CSS px): a hand is not a ruler */
const SLACK = 6;

/** Whether going from `from` to `to` heads into `sub`, the submenu open beside `menu`: between the lines to its near corners. */
export function aimsAt(from: At, to: At, menu: Box, sub: Box): boolean {
  const rightwards = sub.left + sub.right > menu.left + menu.right;
  const edge = rightwards ? sub.left : sub.right;
  const gone = rightwards ? to.x - from.x : from.x - to.x;
  const whole = Math.abs(edge - from.x);
  if (gone <= 0 || whole === 0) return false;
  const t = Math.min(1, gone / whole);
  return to.y >= from.y + (sub.top - from.y) * t - SLACK && to.y <= from.y + (sub.bottom - from.y) * t + SLACK;
}
