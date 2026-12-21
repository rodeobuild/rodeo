// The springs and the neaps of a tide chart's span, moved from kinds/tideChart.ts: the high water of the widest tide and of the
// narrowest tide in each spring-neap swing, at least four days apart. springsAndNeaps routes to site.wasm (module 43, op 4301,
// ../../rust/src/tide_extremes.rs), one call a span; springsAndNeapsTs is its TypeScript body, which the module answers to the
// bit. The chart's curve, its labels and its moons stay in the kind.

import { NO_WASM } from "@rodeo.build/format";
import type { TideTurn } from "@rodeo.build/astro/tide";
import { fastKept } from "../wasm.ts";

const DAY_MS = 86_400_000;

/** The springs and neaps of a span, as the waters they are (the high water of each swing). */
export interface Extremes {
  springs: TideTurn[];
  neaps: TideTurn[];
}

/** The TypeScript body: a local extreme is the widest (sign 1) or narrowest (sign -1) of the tides within about 3.5 days. */
export function springsAndNeapsTs(turns: readonly TideTurn[]): Extremes {
  const rows: { turn: TideTurn; range: number }[] = [];
  turns.forEach((t, i) => {
    const next = turns[i + 1];
    if (t.kind === "high" && next && next.kind === "low") rows.push({ turn: t, range: t.height - next.height });
  });
  // a local extreme is the widest (sign 1) or narrowest (sign -1) of the tides within about 3.5 days
  const W = 7;
  const extremes = (sign: 1 | -1): TideTurn[] => {
    const found: { turn: TideTurn; range: number }[] = [];
    rows.forEach((r, i) => {
      for (let j = Math.max(0, i - W); j <= Math.min(rows.length - 1, i + W); j++) {
        if (j !== i && sign * (rows[j].range - r.range) > 0) return;
      }
      const last = found[found.length - 1];
      if (last && r.turn.ms - last.turn.ms < 4 * DAY_MS) {
        if (sign * (r.range - last.range) > 0) found[found.length - 1] = r;
      } else found.push(r);
    });
    return found.map((f) => f.turn);
  };
  return { springs: extremes(1), neaps: extremes(-1) };
}

/** The springs and neaps of a span: site.wasm's answer, or springsAndNeapsTs when the module is not in (or hands it back). */
export function springsAndNeaps(turns: readonly TideTurn[]): Extremes {
  const count = turns.length;
  const flat = new Float64Array(3 * count);
  for (let i = 0; i < count; i++) {
    flat[i] = turns[i]!.ms;
    flat[count + i] = turns[i]!.height;
    flat[2 * count + i] = turns[i]!.kind === "high" ? 0 : 1;
  }
  const out = fastKept(4301, flat);
  if (out === NO_WASM) return springsAndNeapsTs(turns);
  const f = out;
  let at = 0;
  const n = f[at++]!;
  const springs: TideTurn[] = [];
  for (let i = 0; i < n; i++) springs.push(turns[f[at++]!]!);
  const m = f[at++]!;
  const neaps: TideTurn[] = [];
  for (let i = 0; i < m; i++) neaps.push(turns[f[at++]!]!);
  return { springs, neaps };
}
