// Motion for Rodeo's own layout (docs/DESIGN.md, Motion): what closes fades where it was, what
// changes place slides there, what unfolds grows. Entrances are CSS (rd-pop, rd-rise, rd-fade in
// styles.css) and a tab strip's highlight is CSS too (motion.css); this is what CSS can't do alone.
//
// Nothing here changes when a thing happens: a closed dialog is out of the page at once, and what
// fades is a picture of it (`leave`), inert and named by data-leaving. A Work Like layout, a hidden
// page and Reduce Motion get none of it.

/** the token durations (tokens.css), ms */
export const QUICK = 90;
export const SHORT = 160;
export const LONG = 260;
export const EASE_OUT = "cubic-bezier(0.16, 1, 0.3, 1)";
const EASE_IN = "cubic-bezier(0.4, 0, 1, 1)";

const reduce = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

/** True where nothing should move: Reduce Motion, a page out of sight, a Work Like layout. */
export function still(): boolean {
  return (reduce?.matches ?? true) || document.hidden || document.documentElement.dataset.look !== undefined || typeof Element.prototype.animate !== "function";
}

/** an element with more in it than this goes at once: its picture would cost more than it is worth */
const MOST = 2500;

/** A picture of `el` as it looks now, beside it in the page; null when it shows nothing or holds too much. */
function pictureOf(el: HTMLElement): HTMLElement | null {
  if (!el.isConnected || !el.parentNode || el.offsetWidth === 0 || el.getElementsByTagName("*").length > MOST) return null;
  const copy = el.cloneNode(true) as HTMLElement;
  // what a clone leaves behind: what was typed, ticked and drawn, and how far lists were scrolled
  const from = [el, ...el.querySelectorAll<HTMLElement>("*")];
  const to = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
  const scrolled: [HTMLElement, number, number][] = [];
  from.forEach((a, i) => {
    const b = to[i];
    b.removeAttribute("id");
    b.removeAttribute("autofocus");
    // a radio button in the picture would take the tick from the one it pictures
    if (b instanceof HTMLInputElement) b.removeAttribute("name");
    if (a.scrollTop || a.scrollLeft) scrolled.push([b, a.scrollLeft, a.scrollTop]);
    if (a instanceof HTMLInputElement) {
      const c = b as HTMLInputElement;
      if (a.type === "file") return;
      c.value = a.value;
      c.checked = a.checked;
    } else if (a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement) {
      (b as HTMLTextAreaElement | HTMLSelectElement).value = a.value;
    } else if (a instanceof HTMLCanvasElement && a.width > 0 && a.height > 0) {
      try {
        (b as HTMLCanvasElement).getContext("2d")?.drawImage(a, 0, 0);
      } catch {
        // a canvas that can't be read leaves its box empty for the moment it takes to fade
      }
    }
  });
  copy.dataset.leaving = "";
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  copy.removeAttribute("role");
  el.after(copy);
  for (const [b, x, y] of scrolled) b.scrollTo({ left: x, top: y, behavior: "instant" });
  return copy;
}

/** How a thing goes: back up into the button it dropped from, down as a dialog sinks, or where it stands. */
export type Going = "up" | "down" | "left" | "right" | "still";

const AWAY: Record<Going, string> = {
  up: "translateY(-4px) scale(0.98)",
  down: "translateY(6px) scale(0.985)",
  left: "translateX(-10px)",
  right: "translateX(10px)",
  still: "none",
};

/**
 * Leaves a fading picture of `el` where it is; the caller takes the element itself away at once.
 * `inner` picks a part of it that moves while the whole only fades: a dialog in its backdrop.
 */
export function leave(el: HTMLElement, going: Going = "up", inner?: string): void {
  if (still()) return;
  const copy = pictureOf(el);
  if (!copy) return;
  const mover = inner ? copy.querySelector<HTMLElement>(inner) : copy;
  // a thing placed by a transform of its own keeps it, and only fades
  const placed = mover !== null && getComputedStyle(mover).transform !== "none";
  const timing: KeyframeAnimationOptions = { duration: 120, easing: EASE_IN, fill: "forwards" };
  const fade = copy.animate([{ opacity: getComputedStyle(copy).opacity }, { opacity: 0 }], timing);
  if (mover && !placed && going !== "still") mover.animate([{ transform: "none" }, { transform: AWAY[going] }], timing);
  const gone = (): void => copy.remove();
  fade.finished.then(gone, gone);
  // a page put away part-way never finishes an animation
  window.setTimeout(gone, 400);
}

/** Takes `el` out of the page, a picture of it fading where it was. */
export function dismiss(el: HTMLElement, going: Going = "up", inner?: string): void {
  leave(el, going, inner);
  el.remove();
}

/** Takes a dialog's backdrop out of the page: the dim fades and the box in it sinks. */
export function dismissDialog(backdrop: HTMLElement): void {
  dismiss(backdrop, "down", ":scope > *");
}

/** Brings in what has just been put in the page or shown: it fades in from (x, y) px away. */
export function arrive(el: HTMLElement, x = 0, y = 0, ms = SHORT): void {
  if (still()) return;
  el.animate([{ opacity: 0, transform: x || y ? `translate(${x}px, ${y}px)` : "none" }, { opacity: 1, transform: "none" }], { duration: ms, easing: EASE_OUT });
}

/** A row's key in a list that is built again: its data-id, or whatever `keyOf` says. */
type KeyOf = (row: HTMLElement) => string | undefined;

/** a list longer than this settles at once */
const MOST_ROWS = 400;
/** more rows than this going at once go at once */
const MOST_GONE = 24;

/** A row that has left a list, put back where it was to fade: out of the flow, inert, `down` px from its old place (what scrolled or moved under it). */
function fadeOut(list: HTMLElement, row: HTMLElement, box: { left: number; top: number; width: number; height: number }, down: number): void {
  Object.assign(row.style, { position: "absolute", left: `${box.left}px`, top: `${box.top + down}px`, width: `${box.width}px`, height: `${box.height}px`, margin: "0", boxSizing: "border-box" });
  row.dataset.leaving = "";
  row.inert = true;
  row.setAttribute("aria-hidden", "true");
  row.removeAttribute("role");
  row.removeAttribute("id");
  for (const input of row.querySelectorAll("input")) input.removeAttribute("name");
  list.append(row);
  const gone = (): void => row.remove();
  row.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: EASE_IN, fill: "forwards" }).finished.then(gone, gone);
  window.setTimeout(gone, 400);
}

/**
 * Runs `change`, which builds `list`'s rows again or moves them, then slides each row from where it
 * was to where it is, fades new ones in and the ones that went out where they stood. Rows are matched
 * by key, since a list is often built afresh.
 */
export function settle(list: HTMLElement, change: () => void, keyOf: KeyOf = (row) => row.dataset.id): void {
  const rows = (): HTMLElement[] => [...list.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.dataset.leaving === undefined);
  if (still() || !list.isConnected || list.childElementCount > MOST_ROWS) {
    change();
    return;
  }
  /** what a row's offset is measured from, down the window: it moves when a stack grows upwards or a list scrolls */
  const from = (row: HTMLElement | undefined): number => (row?.offsetParent ?? list).getBoundingClientRect().top - list.scrollTop;
  const before = rows();
  const zero = from(before[0]);
  const was = new Map<string, { row: HTMLElement; left: number; top: number; width: number; height: number }>();
  for (const row of before) {
    const key = keyOf(row);
    if (key !== undefined && !was.has(key)) was.set(key, { row, left: row.offsetLeft, top: row.offsetTop, width: row.offsetWidth, height: row.offsetHeight });
  }
  change();
  if (was.size === 0 || list.childElementCount > MOST_ROWS) return;
  const now = rows().map((row) => ({ row, key: keyOf(row) }));
  const kept = new Set(now.map(({ key }) => key));
  const gone = [...was].filter(([key, { row }]) => !kept.has(key) && !row.isConnected);
  // a list with nothing in common is another list; the last row leaving is not
  if (gone.length === was.size && now.length > 0) return;
  const shift = zero - from(now[0]?.row);
  // a row with no key can't be told from a new one, so it is left as it is
  const moves = now.flatMap(({ row, key }) => (key === undefined ? [] : [{ row, was: was.get(key)?.top, at: row.offsetTop }]));
  if (gone.length > 0 && gone.length <= MOST_GONE) {
    // in a list that scrolls and isn't what its rows are placed by, a placed row doesn't scroll with the rest
    const adrift = getComputedStyle(list).position === "static" ? list.scrollTop : 0;
    for (const [, box] of gone) fadeOut(list, box.row, box, shift - adrift);
  }
  for (const { row, was: top, at } of moves) {
    if (top === undefined) {
      row.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], { duration: SHORT, easing: EASE_OUT });
    } else if (Math.abs(top - at + shift) > 0.5) {
      row.animate([{ transform: `translateY(${top - at + shift}px)` }, { transform: "none" }], { duration: LONG, easing: EASE_OUT });
    }
  }
}

/**
 * Unfolds or folds `el`, a part under a heading: it grows from nothing to its height, or shrinks to
 * nothing and is hidden. `hidden` is set at once for the caller to read when it folds, a picture
 * doing the shrinking.
 */
export function unfold(el: HTMLElement, open: boolean): void {
  if (el.hidden === !open) return;
  if (still()) {
    el.hidden = !open;
    return;
  }
  const grow = (part: HTMLElement, out: boolean): Animation => {
    const h = part.offsetHeight;
    const s = getComputedStyle(part);
    const shut: Keyframe = { height: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "0px", marginBottom: "0px", opacity: 0, overflow: "clip" };
    const wide: Keyframe = { height: `${h}px`, paddingTop: s.paddingTop, paddingBottom: s.paddingBottom, marginTop: s.marginTop, marginBottom: s.marginBottom, opacity: 1, overflow: "clip" };
    return part.animate(out ? [wide, shut] : [shut, wide], { duration: 200, easing: EASE_OUT });
  };
  if (open) {
    el.hidden = false;
    grow(el, false);
    return;
  }
  const copy = pictureOf(el);
  el.hidden = true;
  if (!copy) return;
  const gone = (): void => copy.remove();
  grow(copy, true).finished.then(gone, gone);
  window.setTimeout(gone, 400);
}

/** Answers a press that did something: `el` gives a small springing pulse. */
export function nod(el: Element): void {
  if (still()) return;
  el.animate([{ transform: "scale(1)" }, { transform: "scale(1.12)", offset: 0.35 }, { transform: "scale(1)" }], { duration: LONG, easing: "cubic-bezier(0.34, 1.4, 0.64, 1)" });
}

/** Says no: `el` shakes from side to side once (a field that can't take what was typed). */
export function shake(el: Element): void {
  if (still()) return;
  el.animate([0, -5, 4, -3, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 280, easing: "ease-out" });
}
