// The desktop picture: an app window floating in 3D, leaning a little toward the pointer, with three
// file tiles at different depths drifting in front of and behind it. Its title bar says it works with
// the network off. The download rows come from links.ts; no address is written here.
import { animate, clamp, damp, h, reducedMotion, s } from "../lib.ts";
import { DESKTOP_VERSION, DOWNLOADS, LINUX_DEB, RELEASES, platform, type Download } from "../links.ts";
import { say } from "../i18n/say.ts";

const REST_Y = -14; // degrees the window turns at rest
const REST_X = 6; // degrees it tilts at rest
const LEAN = 6; // degrees it leans toward the pointer, either way
const BOB = 8; // seconds for one slow rise and fall of the file tiles
const SWAY = 5; // pixels the file tiles rise and fall

type Platform = Download["platform"];

const TILES: readonly { ext: string; cls: string; z: number; phase: number }[] = [
  { ext: ".vwx", cls: "dk-tile-a", z: 96, phase: 0 }, // in front, top left
  { ext: ".rvt", cls: "dk-tile-b", z: 44, phase: 2.1 }, // in front, lower right
  { ext: ".dwg", cls: "dk-tile-c", z: -96, phase: 4.2 }, // behind, top right
];

/** A plain picture of each kind of computer, not a logo: a laptop, a monitor on a stand, a terminal. */
function glyph(p: Platform): SVGSVGElement {
  const line = { viewBox: "0 0 24 24", "aria-hidden": "true", fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" };
  if (p === "mac") return s("svg", line, s("rect", { x: 5, y: 4.5, width: 14, height: 10, rx: 1.5 }), s("path", { d: "M2.5 18.5h19" }));
  if (p === "windows") return s("svg", line, s("rect", { x: 3, y: 4, width: 18, height: 12, rx: 1.5 }), s("path", { d: "M12 16v3.5M8.5 20h7" }));
  return s("svg", line, s("rect", { x: 3, y: 4.5, width: 18, height: 15, rx: 2 }), s("path", { d: "M7 9.5l3 2.5-3 2.5M12.5 15H17" }));
}

/** The download arrow, the same as the hero's button. */
function arrow(): SVGSVGElement {
  return s(
    "svg",
    { class: "dk-arrow", viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", { d: "M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" }),
  );
}

/** One download: a wide row-button with the computer's picture, its name and its kind. */
function row(d: Download, primary: boolean): HTMLAnchorElement {
  return h(
    "a",
    { class: primary ? "dk-row dk-row-primary" : "dk-row", href: d.url, download: true },
    h("span", { class: "dk-glyph" }, glyph(d.platform)),
    h("span", { class: "dk-words" }, h("span", { class: "dk-name", text: primary ? say("Download for {0}", d.name) : d.name }), h("span", { class: "dk-kind", text: say(d.kind) })),
    arrow(),
  );
}

/** A small icon in the window's bars and rail, drawn from the given paths. */
function ico(...paths: string[]): SVGSVGElement {
  return s(
    "svg",
    { class: "dk-ico", viewBox: "0 0 16 16", "aria-hidden": "true", fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" },
    ...paths.map((d) => s("path", { d })),
  );
}

/** The "no network" glyph: a wifi fan with a slash through it. */
function offlineIcon(): SVGSVGElement {
  return s(
    "svg",
    { class: "dk-off", viewBox: "0 0 16 16", "aria-hidden": "true", fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round" },
    s("path", { d: "M1.8 6.2a9 9 0 0 1 12.4 0" }),
    s("path", { d: "M4.4 8.9a5.2 5.2 0 0 1 7.2 0" }),
    s("circle", { cx: 8, cy: 12, r: 1, fill: "currentColor", stroke: "none" }),
    s("path", { d: "M2.2 2.2l11.6 11.6" }),
  );
}

/** The schematic of Rodeo's own window: a plan in thin strokes on a dotted canvas, a rail and a palette. */
function app(): HTMLElement {
  const top = h(
    "div",
    { class: "dk-top" },
    h("span", { class: "dk-sq" }, ico("M2.5 4.5h11M2.5 8h11M2.5 11.5h7")),
    h("span", { class: "dk-sq" }, ico("M3 3.5h10v9H3z")),
    h("span", { class: "dk-sq" }, ico("M8 2.5v11M2.5 8h11")),
    h("span", { class: "dk-sq" }, ico("M4.5 2.5h7l2 2v9h-9z")),
    h("span", { class: "dk-spacer" }),
    h("span", { class: "dk-save", text: say("Save") }),
  );
  const rail = h(
    "div",
    { class: "dk-rail" },
    h("span", { class: "dk-sq on" }, ico("M3 13L13 3")),
    h("span", { class: "dk-sq" }, ico("M3.5 3.5h9v9h-9z")),
    h("span", { class: "dk-sq" }, ico("M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 1 0 0-11")),
    h("span", { class: "dk-sq" }, ico("M3 12.5V4h9")),
    h("span", { class: "dk-sq" }, ico("M5 3.5L13 8l-3 1-1.5 3z")),
  );
  const plan = s(
    "svg",
    { class: "dk-plan", viewBox: "0 0 300 200", preserveAspectRatio: "xMidYMid meet", "aria-hidden": "true" },
    s("path", { class: "dk-wall", d: "M60 40H240V160H60Z" }),
    s("path", { class: "dk-wall", d: "M130 40V112H240M60 124H104M116 124H130" }),
    s("path", { class: "dk-wall", d: "M104 124A12 12 0 0 1 116 112" }),
    s("path", { class: "dk-sel", d: "M240 40V160" }),
    s("path", { class: "dk-dim", d: "M60 178H240M60 174v8M240 174v8" }),
  );
  const canvas = h("div", { class: "dk-canvas" }, plan);
  const rowsOf = [
    [62, true],
    [48, false],
    [70, false],
    [54, false],
    [40, false],
    [66, false],
  ] as const;
  const palette = h(
    "div",
    { class: "dk-pal" },
    h("span", { class: "dk-pal-head" }),
    ...rowsOf.map(([w, on]) => h("span", { class: on ? "dk-prow on" : "dk-prow" }, h("span", { class: "dk-sw" }), h("span", { class: "dk-bar", style: `width: ${w}%` }))),
  );
  return h("div", { class: "dk-app" }, top, rail, canvas, palette);
}

export function mount(el: HTMLElement): void {
  // ---- the links, the visitor's own system first and in the page's main style
  const here = platform();
  const mine = DOWNLOADS.find((d) => d.platform === here);
  const rows = mine ? [row(mine, true), ...DOWNLOADS.filter((d) => d !== mine).map((d) => row(d, false))] : DOWNLOADS.map((d) => row(d, false));
  const sep = (): HTMLElement => h("span", { class: "dk-sep", "aria-hidden": "true", text: "·" });
  const meta = h(
    "p",
    { class: "dk-meta" },
    h("span", {}, say("Version"), " ", h("span", { class: "dk-ver", text: DESKTOP_VERSION })),
    sep(),
    h("a", { href: LINUX_DEB, download: true, text: say(".deb package") }),
    sep(),
    h("a", { href: RELEASES, text: say("All releases") }),
  );
  const note = h("p", { class: "dk-note", text: say("Early builds, not yet signed: your system will ask before it opens them.") });
  const side = h("div", { class: "dk-side" }, ...rows, meta, note);

  // ---- the picture: the window in a scene that is turned, the tiles set in its depth
  const bar = h(
    "div",
    { class: "win-bar" },
    h("span", { class: "win-dot" }),
    h("span", { class: "win-dot" }),
    h("span", { class: "win-dot" }),
    h("span", { class: "win-title", text: "house.vwx" }),
    h("span", { class: "dk-status" }, offlineIcon(), h("span", { text: say("Offline") })),
  );
  const win = h("div", { class: "win dk-win", "aria-hidden": "true" }, bar, app());
  const tiles = TILES.map((t) => ({ ...t, node: h("div", { class: `dk-tile ${t.cls}`, text: t.ext }) }));
  const scene = h("div", { class: "dk-scene" }, win, ...tiles.map((t) => t.node));
  const pic = h("div", { class: "dk-pic" }, scene);

  el.append(h("div", { class: "dk-grid" }, side, pic));

  // ---- the lean: the window turns a few degrees toward the pointer over the section, and rests otherwise
  let rotY = REST_Y;
  let rotX = REST_X;
  let targetY = REST_Y;
  let targetX = REST_X;
  const section: HTMLElement = el.closest<HTMLElement>("section") ?? el;
  if (!reducedMotion && matchMedia("(pointer: fine)").matches) {
    section.addEventListener("pointermove", (e: PointerEvent) => {
      const r = section.getBoundingClientRect();
      const nx = clamp((e.clientX - (r.left + r.width / 2)) / (r.width / 2), -1, 1);
      const ny = clamp((e.clientY - (r.top + r.height / 2)) / (r.height / 2), -1, 1);
      targetY = REST_Y + LEAN * nx;
      targetX = REST_X - LEAN * ny;
    });
    section.addEventListener("pointerleave", () => {
      targetY = REST_Y;
      targetX = REST_X;
    });
  }

  // ---- one frame: the scene eases toward its target, and the tiles rise and fall on an 8 s loop
  const frame = (time: number, dt: number): void => {
    rotY = damp(rotY, targetY, 6, dt);
    rotX = damp(rotX, targetX, 6, dt);
    scene.style.transform = `rotateY(${rotY.toFixed(2)}deg) rotateX(${rotX.toFixed(2)}deg)`;
    for (const t of tiles) {
      const y = Math.sin((2 * Math.PI * time) / BOB + t.phase) * SWAY;
      t.node.style.transform = `translate3d(0, ${y.toFixed(2)}px, ${t.z}px)`;
    }
  };
  frame(0, 0);
  animate(pic, frame, 0);
}
