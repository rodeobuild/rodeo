// Which rows of a list are picked, as a click on one with or without Cmd/Ctrl (toggle) or Shift
// (range from the anchor, the row last picked by a plain or toggling click) changes them. Pure, so
// rowSelection.check.ts can run it in Node; the lists in the Navigation panel and the Organization
// dialog keep the state and draw the picked rows.

export interface Picks<K> {
  readonly picked: ReadonlySet<K>;
  /** the row last clicked by a plain or Cmd/Ctrl click: the start of a Shift range, and the one Edit… and the like act on */
  readonly anchor: K | null;
}

export interface Click {
  readonly toggle: boolean;
  readonly range: boolean;
}

/** The picks after `clicked` is clicked; `order` is the rows as the list shows them. */
export function clickPicks<K>(order: readonly K[], state: Picks<K>, clicked: K, click: Click): Picks<K> {
  if (click.range && state.anchor !== null) {
    const a = order.indexOf(state.anchor);
    const b = order.indexOf(clicked);
    if (a >= 0 && b >= 0) {
      const [from, to] = a < b ? [a, b] : [b, a];
      return { picked: new Set(order.slice(from, to + 1)), anchor: state.anchor };
    }
  }
  if (click.toggle) {
    const picked = new Set(state.picked);
    if (picked.has(clicked)) picked.delete(clicked);
    else picked.add(clicked);
    return { picked, anchor: clicked };
  }
  return { picked: new Set([clicked]), anchor: clicked };
}

/** Whether two states pick the same rows from the same anchor: a click that changes nothing needs no redraw. */
export function samePicks<K>(a: Picks<K>, b: Picks<K>): boolean {
  return a.anchor === b.anchor && a.picked.size === b.picked.size && [...a.picked].every((k) => b.picked.has(k));
}

/** The rows a control on `clicked`'s row acts on (its eye): every picked row when it is one of several, else it alone. */
export function rowsActedOn<K>(state: Pick<Picks<K>, "picked">, clicked: K): K[] {
  return state.picked.size > 1 && state.picked.has(clicked) ? [...state.picked] : [clicked];
}

/** The picks after a right-click on `clicked`: a row already picked keeps the others picked; any other row is picked alone. */
export function contextPicks<K>(state: Picks<K>, clicked: K): Picks<K> {
  if (state.picked.has(clicked)) return { picked: state.picked, anchor: clicked };
  return { picked: new Set([clicked]), anchor: clicked };
}
