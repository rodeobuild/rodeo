// The open-source picture: a terminal where the commands from the README type themselves in turn, each
// with its one line of output, and the links to the code and its documents beside it on GitHub.
import { animate, clamp, easeInOut, easeOut, h, ramp, s } from "../lib.ts";
import { GITHUB } from "../links.ts";
import { say } from "../i18n/say.ts";

const LOOP = 13; // seconds for one loop
const STILL = 9.6; // Reduce Motion: every line typed, the caret at rest
const CPS = 30; // characters typed a second
const FADE = 11.6; // from here the screen clears, over 0.8 s, and the loop starts again

/** A file in the repository, on GitHub's page for it. */
const file = (path: string): string => `${GITHUB}/blob/main/${path}`;

// the commands, in order: when each starts typing, and the one line it prints once it is done
const COMMANDS: readonly { cmd: string; at: number; outAt: number; out: string }[] = [
  { cmd: "git clone https://github.com/rodeobuild/rodeo", at: 0.6, outAt: 2.5, out: "Cloning into 'rodeo'..." },
  { cmd: "cd rodeo/web && npm install", at: 3.6, outAt: 5.2, out: "up to date, audited in 2s" },
  { cmd: "npm run dev", at: 6.6, outAt: 7.8, out: "Local: http://localhost:5173/" },
];
const PROMPT_AT = 8.6; // the new prompt, where the caret waits

const LINKS: readonly { title: string; text: string; href: string }[] = [
  { title: "The code", text: "Editor, server, desktop app and CLI.", href: GITHUB },
  { title: "The file format", text: "What is known of .vwx, written down.", href: file("FORMAT.md") },
  { title: "The parity list", text: "Every Vectorworks feature, and where Rodeo stands.", href: file("PARITY.md") },
  { title: "Run your own", text: "Your server, your accounts, your files.", href: file("docs/SETUP.md") },
  { title: "Send a fix", text: "How to contribute.", href: file("CONTRIBUTING.md") },
];

/** A five-point star outline, for the button. */
function star(): SVGSVGElement {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 6.8 : 2.9;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push(`${(8 + r * Math.cos(a)).toFixed(2)} ${(8 + r * Math.sin(a)).toFixed(2)}`);
  }
  return s("svg", { class: "op-star", viewBox: "0 0 16 16", "aria-hidden": "true" }, s("path", { d: `M${pts.join("L")}Z`, fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linejoin": "round" }));
}

/** The arrow at the end of a link row. */
function arrow(): SVGSVGElement {
  return s(
    "svg",
    { class: "op-arrow", viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", { d: "M3 8h9.5M8.5 3.5 13 8l-4.5 4.5", fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round" }),
  );
}

export function mount(el: HTMLElement): void {
  // ---- the terminal: each command types in, then its output fades in beneath it
  const prompt = (): HTMLSpanElement => h("span", { class: "op-p", text: "$ " });
  const caret = h("span", { class: "op-caret" });
  const entries = COMMANDS.map((c) => {
    const typed = h("span", { text: "" });
    const line = h("div", { class: "op-line" }, prompt(), typed);
    const out = h("div", { class: "op-out", text: c.out });
    return { ...c, typed, line, out };
  });
  const idle = h("div", { class: "op-line" }, prompt());
  const body = h(
    "div",
    { class: "op-body" },
    ...entries.flatMap((e) => [e.line, e.out]),
    idle,
  );
  const term = h(
    "div",
    { class: "win op-term", "aria-hidden": "true" },
    h("div", { class: "win-bar" }, h("span", { class: "win-dot" }), h("span", { class: "win-dot" }), h("span", { class: "win-dot" }), h("span", { class: "win-title", text: "zsh" })),
    body,
  );

  // ---- the links: a list of real links to GitHub, and the two buttons above it
  const actions = h(
    "div",
    { class: "op-actions" },
    h("a", { class: "btn quiet big", href: GITHUB }, star(), h("span", { text: say("Star on GitHub") })),
    h("a", { class: "op-licence", href: file("LICENSE"), text: say("AGPL-3.0 licence") }),
  );
  const list = h(
    "ul",
    { class: "op-list" },
    ...LINKS.map((l) => h("li", {}, h("a", { class: "op-link", href: l.href }, h("span", { class: "op-words" }, h("span", { class: "op-title", text: say(l.title) }), h("span", { class: "op-text", text: say(l.text) })), arrow()))),
  );
  const side = h("div", { class: "op-side" }, actions, list);

  el.append(h("div", { class: "op-grid" }, term, side));

  // ---- one frame: the commands type in turn, the caret waits at the end of the line being typed
  const frame = (time: number): void => {
    const t = time % LOOP;
    body.style.opacity = (1 - easeInOut(ramp(t, FADE, FADE + 0.8))).toFixed(3);

    let at: HTMLElement | null = null;
    for (const e of entries) {
      const shown = e.cmd.slice(0, clamp(Math.floor((t - e.at) * CPS), 0, e.cmd.length));
      if (e.typed.textContent !== shown) e.typed.textContent = shown;
      e.out.style.opacity = easeOut(ramp(t, e.outAt, e.outAt + 0.4)).toFixed(3);
      if (t >= e.at && t < e.at + e.cmd.length / CPS + 0.3) at = e.line;
    }
    idle.style.opacity = easeOut(ramp(t, PROMPT_AT, PROMPT_AT + 0.4)).toFixed(3);
    if (t >= PROMPT_AT) at = idle;

    if (at) {
      if (caret.parentNode !== at) at.append(caret);
      caret.style.opacity = (0.25 + 0.75 * (0.5 + 0.5 * Math.cos(2 * Math.PI * t))).toFixed(3);
    } else {
      caret.style.opacity = "0";
    }
  };

  frame(0);
  animate(term, frame, STILL);
}
