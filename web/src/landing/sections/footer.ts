// The footer's title block: the box in the corner of every drawing sheet, with the mark, the project,
// who drew it, the scale, the sheet, the date and the revision. Its cells are the page's own lines.
import { h, s } from "../lib.ts";
import { DESKTOP_VERSION } from "../links.ts";
import { localeNow, say } from "../i18n/say.ts";

/** The Rodeo mark, the same paths as the logo in the header. */
function mark(): SVGSVGElement {
  return s(
    "svg",
    { class: "ft-mark", viewBox: "0 0 512 512", "aria-hidden": "true" },
    s("ellipse", { cx: 300, cy: 212, rx: 158, ry: 122, transform: "rotate(-12 300 212)", fill: "none", stroke: "currentColor", "stroke-width": 34 }),
    s("rect", { x: 260, y: 172, width: 80, height: 80, rx: 11, fill: "currentColor" }),
    s("path", { d: "M147.2 197.8C87.2 267.8 170 360 104 400S36 440 40 472", fill: "none", stroke: "currentColor", "stroke-width": 34, "stroke-linecap": "round" }),
    s("circle", { cx: 147.2, cy: 197.8, r: 31, fill: "currentColor" }),
  );
}

/** The Rodeo wordmark, the same paths as the logo in the header. */
function word(): SVGSVGElement {
  return s(
    "svg",
    { class: "ft-word", viewBox: "232 28 588 178", "aria-hidden": "true", fill: "none", stroke: "currentColor", "stroke-width": 22, "stroke-linecap": "round", "stroke-linejoin": "round" },
    s("path", { d: "M243 194V150A44 44 0 0 1 287 106" }),
    s("circle", { cx: 368, cy: 150, r: 44 }),
    s("circle", { cx: 500, cy: 150, r: 44 }),
    s("path", { d: "M544 40V194" }),
    s("path", { d: "M588 150H676A44 44 0 1 0 665.7 178.3" }),
    s("circle", { cx: 764, cy: 150, r: 44 }),
  );
}

/** One cell of the block: a small label over its value. `span` sets how many columns it takes. */
function cell(label: string, value: string, span = 1): HTMLElement {
  return h(
    "div",
    { class: span === 3 ? "ft-cell ft-wide" : span === 2 ? "ft-cell ft-span-2" : "ft-cell" },
    h("span", { class: "ft-lab", text: say(label) }),
    h("span", { class: "ft-val", text: value }),
  );
}

/** Today's date as the visitor's clock has it, like 29 Nov 2026. */
function today(): string {
  return new Date().toLocaleDateString(localeNow(), { day: "numeric", month: "short", year: "numeric" });
}

export function mount(el: HTMLElement): void {
  const block = el.querySelector<HTMLElement>(".foot-block");
  if (block) {
    block.append(
      h("div", { class: "ft-top" }, mark(), word()),
      cell("Project", "Rodeo", 3),
      cell("Drawn by", say("You")),
      cell("Scale", "1:1"),
      cell("Sheet", "A-001"),
      cell("Date", today(), 2),
      cell("Rev", DESKTOP_VERSION),
    );
  }
  el.append(h("p", { class: "ft-legal", text: `© ${new Date().getFullYear()} Rodeo` }));
}
