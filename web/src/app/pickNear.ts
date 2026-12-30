// The object a click in the 3D view picks: the one under it, or one the click just missed. A truss, a railing or a
// tree is mostly gaps, so a point with the same object close by on two opposite sides, nearer than what shows through,
// is that object's; and over empty space so is anything within PICK_NEAR. One side alone never takes a click from
// another object, so the floor right beside a box is still the floor.

/** What a ray met: an object's id and how far off it was. */
export interface Met {
  readonly id: string;
  readonly far: number;
}

/** how near a click over empty space picks an object it missed, px */
const PICK_NEAR = 8.4;
/** how far each way a click looks for an object it fell in a gap of, px, in steps a tube a pixel or two wide can't slip between: over another object, and over nothing */
const GAPS_OVER_OBJECT = [1.4, 2.8, 4.2, 5.6, 7, 8.4] as const;
const GAPS_OVER_NOTHING = [...GAPS_OVER_OBJECT, 10, 12, 14, 16, 18, 20, 22, 24] as const;
/** how long that may take, ms: a model whose rays are slow keeps its click quick */
const PICK_MS = 60;

/** The object a click picks, or null; `cast` is what the ray `dx`, `dy` px from the click meets first. */
export function pickNear(cast: (dx: number, dy: number) => Met | null): string | null {
  const under = cast(0, 0);
  const from = performance.now();
  // what each of eight ways has met so far, and how far off it was: the two sides of a gap are seldom as near
  const met = Array.from({ length: 8 }, () => new Map<string, number>());
  for (const reach of under ? GAPS_OVER_OBJECT : GAPS_OVER_NOTHING) {
    const found: Met[] = [];
    for (let k = 0; k < 8; k++) {
      const h = cast(reach * Math.cos((k * Math.PI) / 4), reach * Math.sin((k * Math.PI) / 4));
      if (!h || (under && (h.id === under.id || h.far >= under.far))) continue;
      met[k].set(h.id, Math.min(h.far, met[k].get(h.id) ?? Infinity));
      if (!under && reach <= PICK_NEAR) found.push(h);
    }
    for (let k = 0; k < 4; k++) {
      for (const [id, far] of met[k]) {
        const other = met[k + 4].get(id);
        if (other !== undefined) found.push({ id, far: Math.min(far, other) });
      }
    }
    if (found.length) return found.reduce((a, b) => (b.far < a.far ? b : a)).id;
    if (performance.now() - from > PICK_MS) break;
  }
  return under?.id ?? null;
}
