// The CLI picture (the wide tile): a terminal types the README's convert command, shows it reading and
// writing a file with a progress bar, then runs a shorter conversion. The commands are the README's and
// the pair dwg to svg is one the converter lists (web/src/convert/pages.ts).
import { animate, clamp, easeInOut, easeOut, h, ramp, s, shifted } from "../../lib.ts";

const LOOP = 10;
const CPS = 26; // characters typed a second
const FIRST = "rodeo convert model.rvt model.ifc";
const SECOND = "rodeo convert site.dwg site.svg";

/** A tick mark for a finished step, drawn in the success colour from the CSS. */
function tick(): SVGSVGElement {
  return s(
    "svg",
    { class: "tl-cli-tick", viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", { d: "M3.5 8.5l3 3 6-7", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" }),
  );
}

export function mount(el: HTMLElement): void {
  const art = el.querySelector<HTMLElement>(".tile-art");
  if (!art) return;

  const prompt = (): HTMLSpanElement => h("span", { class: "tl-cli-p", text: "$ " });
  const typedA = h("span", { text: "" });
  const typedB = h("span", { text: "" });
  const cmdA = h("div", { class: "tl-cli-row" }, prompt(), typedA);
  const reading = h("div", { class: "tl-cli-row tl-cli-dim", text: "Reading model.rvt" });
  const fill = h("span", { class: "tl-cli-fill" });
  const pct = h("span", { class: "tl-cli-pct", text: "0%" });
  const progress = h("div", { class: "tl-cli-row tl-cli-prog" }, h("span", { class: "tl-cli-track" }, fill), pct);
  const doneA = h("div", { class: "tl-cli-row" }, tick(), h("span", { text: "model.ifc" }), h("span", { class: "tl-cli-dim tl-cli-gap", text: "14.2 MB" }));
  const cmdB = h("div", { class: "tl-cli-row tl-cli-next" }, prompt(), typedB);
  const doneB = h("div", { class: "tl-cli-row" }, tick(), h("span", { text: "site.svg" }), h("span", { class: "tl-cli-dim tl-cli-gap", text: "212 KB" }));
  const idle = h("div", { class: "tl-cli-row tl-cli-next" }, prompt());
  const rows = [cmdA, reading, progress, doneA, cmdB, doneB, idle];

  const caret = h("span", { class: "tl-cli-caret" });
  const body = h("div", { class: "tl-cli-body" }, ...rows);
  const win = h(
    "div",
    { class: "win tl-cli-win", "aria-hidden": "true" },
    h(
      "div",
      { class: "win-bar" },
      h("span", { class: "win-dot" }),
      h("span", { class: "win-dot" }),
      h("span", { class: "win-dot" }),
      h("span", { class: "win-title", text: "zsh" }),
    ),
    body,
  );
  art.append(win);

  // Types text into a span from t0: the part of it shown at time t.
  const typeInto = (node: HTMLElement, text: string, t: number, t0: number): void => {
    const shown = text.slice(0, clamp(Math.floor((t - t0) * CPS), 0, text.length));
    if (node.textContent !== shown) node.textContent = shown;
  };
  // Shows a row from t0 by fading it in over 0.4 s.
  const show = (row: HTMLElement, t: number, t0: number): void => {
    row.style.opacity = easeOut(ramp(t, t0, t0 + 0.4)).toFixed(3);
  };

  animate(art, (time) => {
    const t = shifted(time, 6.3) % LOOP;
    // the screen clears softly at the end of the loop
    body.style.opacity = (1 - easeInOut(ramp(t, 9.0, 9.7))).toFixed(3);

    const endA = 0.6 + FIRST.length / CPS;
    const endB = 6.4 + SECOND.length / CPS;
    typeInto(typedA, FIRST, t, 0.6);
    typeInto(typedB, SECOND, t, 6.4);

    show(cmdA, t, 0.4);
    show(reading, t, 2.2);
    show(progress, t, 2.5);
    const p = easeInOut(ramp(t, 2.8, 4.8));
    fill.style.transform = `scaleX(${p.toFixed(3)})`;
    pct.textContent = `${Math.round(p * 100)}%`;
    show(doneA, t, 5.0);
    show(cmdB, t, 6.2);
    show(doneB, t, 7.9);
    show(idle, t, 8.3);

    // the caret sits at the end of the line being typed, and after the last command it stays and blinks
    let at: HTMLElement | null = null;
    if (t >= 0.6 && t < endA + 0.3) at = cmdA;
    else if (t >= 6.4 && t < endB + 0.3) at = cmdB;
    else if (t >= 8.3) at = idle;
    if (at) {
      if (caret.parentNode !== at) at.append(caret);
      caret.style.opacity = (0.25 + 0.75 * (0.5 + 0.5 * Math.cos(2 * Math.PI * t))).toFixed(3);
    } else {
      caret.style.opacity = "0";
    }
  }, 8.8);
}
