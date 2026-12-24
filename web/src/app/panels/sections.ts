// Palette sections that fold, as Vectorworks' Object Info groups do: a click on a section's heading
// (or Enter or Space on it) folds it to the heading alone or opens it again, Option with it folds or
// opens every section of the palette alike. Which are folded is kept by palette and title in this
// browser, so a section stays folded as the selection changes and the palette is drawn again.

import "./sections.css";
import { h } from "../dom.ts";
import { EASE_OUT, still } from "../motion.ts";

const STORAGE_KEY = "openvwx.sectionFolds";

const folded = load();

function load(): Set<string> {
  try {
    const kept = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(kept) ? kept.filter((k): k is string => typeof k === "string") : []);
  } catch {
    // no storage, or nothing kept: every section open
    return new Set();
  }
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...folded]));
  } catch {
    // kept for this visit only
  }
}

/** the sections folding or opening now, and which */
const turns = new WeakMap<HTMLElement, { fold: boolean; anims: Animation[] }>();

/**
 * Folds or opens `section`, its heading saying which. With `animate` its parts grow or shrink as they
 * open or fold (the way motion.ts's unfold does a section of a page) and the folding class, which
 * hides them, is set when they have shrunk. The parts keep their own `hidden` flags: the code that
 * shows a note or a field sets those, so they are not touched here.
 */
function show(section: HTMLElement, fold: boolean, animate = false): void {
  const key = section.dataset.foldKey;
  section.querySelector(":scope > h3")?.setAttribute("aria-expanded", String(!fold));
  if (key) {
    if (fold) folded.add(key);
    else folded.delete(key);
  }
  const going = turns.get(section);
  if (going) {
    if (animate && !still()) {
      // clicked again part-way: it goes back the way it came
      if (going.fold !== fold) for (const a of going.anims) a.reverse();
      going.fold = fold;
      return;
    }
    turns.delete(section);
    for (const a of going.anims) a.cancel();
  }
  const isFolded = section.classList.contains("folded");
  if (!animate || still() || isFolded === fold) {
    section.classList.toggle("folded", fold);
    return;
  }
  const parts = [...section.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.tagName !== "H3" && !c.hidden);
  if (!fold) section.classList.remove("folded");
  const timing: KeyframeAnimationOptions = { duration: 200, easing: EASE_OUT, fill: "forwards" };
  const anims = parts.map((part) => {
    const height = part.offsetHeight;
    const wide: Keyframe = { height: `${height}px`, opacity: 1, overflow: "clip" };
    const shut: Keyframe = { height: "0px", opacity: 0, overflow: "clip", paddingTop: "0px", paddingBottom: "0px" };
    return part.animate(fold ? [wide, shut] : [shut, wide], timing);
  });
  const turn = { fold, anims };
  turns.set(section, turn);
  const done = (): void => {
    if (turns.get(section) !== turn) return;
    turns.delete(section);
    section.classList.toggle("folded", turn.fold);
    for (const a of anims) a.cancel();
  };
  Promise.all(anims.map((a) => a.finished)).then(done, done);
}

/** A section of `palette` under the heading `title`, folded as it was last left. */
export function foldingSection(palette: string, title: string, ...children: Node[]): HTMLElement {
  const head = h("h3", { text: title, attrs: { role: "button", tabindex: "0", title: "Fold or open (Option: every section)" } });
  const section = h("section", { cls: "info-section foldable" }, head, ...children);
  section.dataset.foldKey = `${palette}:${title}`;
  show(section, folded.has(section.dataset.foldKey));
  const toggle = (all: boolean): void => {
    const fold = head.getAttribute("aria-expanded") !== "false";
    const root = all ? section.closest(".pal-body") : null;
    const sections = root ? [...root.querySelectorAll<HTMLElement>(".info-section.foldable")] : [section];
    for (const s of sections) show(s, fold, true);
    persist();
  };
  head.addEventListener("click", (e) => toggle(e.altKey));
  head.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    toggle(e.altKey);
  });
  return section;
}

/** Folds (or opens) every section of the palette `from` is in, as Option-clicking a heading does. */
export function foldAll(from: HTMLElement, fold: boolean): void {
  const root = from.closest(".pal-body");
  if (!root) return;
  for (const s of root.querySelectorAll<HTMLElement>(".info-section.foldable")) show(s, fold, true);
  persist();
}
