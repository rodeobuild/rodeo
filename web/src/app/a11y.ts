// Keyboard and screen reader helpers for the editor's chrome: unique ids for aria-labelledby and
// aria-controls, the controls a Tab press can reach, and roving focus for toolbars and tab lists (one
// stop in the Tab order, the arrow keys inside it).

let ids = 0;

/** A unique element id, for aria-labelledby, aria-describedby and aria-controls. */
export function uid(prefix: string): string {
  return `${prefix}-${++ids}`;
}

const TAB_STOPS = "a[href], button, input, select, textarea, iframe, [contenteditable=true], [tabindex]";

/** The controls a Tab press can reach inside `root`, in document order: enabled, shown, not taken out with tabindex -1. */
export function tabStops(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TAB_STOPS)].filter(
    (el) => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && el.getClientRects().length > 0,
  );
}

export type Axis = "x" | "y" | "both";

/**
 * The index an arrow, Home or End key moves to from item `i` of `n`, or null when the key does not move
 * focus along this axis. Arrows wrap when `wrap` is set, and stop at the ends otherwise.
 */
export function stepIndex(key: string, i: number, n: number, axis: Axis, wrap = false): number | null {
  if (n === 0) return null;
  const step = (by: number): number => {
    const to = i + by;
    if (wrap) return (to + n) % n;
    return Math.min(n - 1, Math.max(0, to));
  };
  const horizontal = axis !== "y";
  const vertical = axis !== "x";
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return n - 1;
    case "ArrowRight":
      return horizontal ? step(1) : null;
    case "ArrowLeft":
      return horizontal ? step(-1) : null;
    case "ArrowDown":
      return vertical ? step(1) : null;
    case "ArrowUp":
      return vertical ? step(-1) : null;
    default:
      return null;
  }
}

export interface RovingOptions {
  /** the arrow keys that move along it */
  readonly axis: Axis;
  /** arrows wrap round the ends (tab lists); a toolbar stops at them */
  readonly wrap?: boolean;
  /** the stop that Tab reaches when no item has the focus yet (default: the first item) */
  readonly current?: () => HTMLElement | null;
  /** runs after focus moves to an item by an arrow, Home or End (a tab selects itself here) */
  readonly moved?: (el: HTMLElement) => void;
}

/**
 * Roving tabindex over the items `items()` gives inside `container`: one item is the stop Tab
 * reaches (tabindex 0), the rest are -1, and the arrow keys (and Home and End) move focus between
 * them. An item that takes focus some other way (a click) becomes the stop. The items are read again
 * whenever the container's children or an item's `hidden` change, so a rebuilt list stays reachable.
 * Keys it handles stop there, so no window shortcut (a letter, an arrow that nudges) runs as well.
 */
export function roving(container: HTMLElement, items: () => HTMLElement[], opts: RovingOptions): { refresh(): void } {
  const visible = (): HTMLElement[] => items().filter((el) => !el.hidden && el.closest("[hidden]") === null);

  const refresh = (): void => {
    const list = visible();
    if (list.length === 0) return;
    const stop = list.find((el) => el.tabIndex === 0 && el.getAttribute("tabindex") === "0") ?? opts.current?.() ?? list[0];
    const at = list.includes(stop) ? stop : list[0];
    for (const el of list) el.tabIndex = el === at ? 0 : -1;
  };

  container.addEventListener("keydown", (e) => {
    const target = e.target instanceof HTMLElement ? e.target : null;
    const list = visible();
    const i = target ? list.indexOf(target) : -1;
    if (i < 0) return;
    const to = stepIndex(e.key, i, list.length, opts.axis, opts.wrap ?? false);
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    const el = list[to];
    el.focus();
    refresh();
    opts.moved?.(el);
  });

  container.addEventListener("focusin", (e) => {
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (!target || !visible().includes(target)) return;
    for (const el of visible()) el.tabIndex = el === target ? 0 : -1;
  });

  new MutationObserver(() => refresh()).observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  refresh();
  return { refresh };
}
