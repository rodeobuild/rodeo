// View › Work Like, as a picture: one switch re-lays-out the window the way another CAD app is laid
// out. Each look is a schematic of that app's window (where its menu, tool bars, palettes, ribbon and
// command line sit, as in app/looks/thumbs.ts, drawn again here as boxes). The parts slide into place.
// Sizes are written for a 1080 px window and scaled with the window in container units (cqw).

import { animate, h, reducedMotion, s } from "../lib.ts";
import { say } from "../i18n/say.ts";

/** The parts of the window. Every look uses the same ids, so a part slides from its place to the next look's. */
type PartId = "menu" | "bar" | "left" | "left2" | "right" | "right2" | "bottom" | "canvas";
type Slot = Exclude<PartId, "canvas">;
const SLOTS: readonly Slot[] = ["menu", "bar", "left", "left2", "right", "right2", "bottom"];

/** Where a part sits: x, y, width, height in the 160 by 100 diagram of a look's window. */
type Box = readonly [number, number, number, number];

/** A row of a part's detail. Widths and sizes are pixels at a 1080 px window; they scale with it. */
type Row =
  | { k: "words"; w: readonly number[]; tint?: boolean }
  | { k: "icons"; n: number; size?: number; gap?: number; cols?: number; sel?: number }
  | { k: "groups"; g: readonly number[]; size?: number }
  | { k: "tabs"; w: readonly number[]; on: number; mode: "line" | "fill" }
  | { k: "list"; n: number; kind: "swatch" | "value" | "eye" | "alt"; sel?: number; tint?: boolean }
  | { k: "title"; w: number; tint?: boolean }
  | { k: "prompt" }
  | { k: "sep" }
  | { k: "field"; w: number; tint?: boolean }
  | { k: "slider"; at: number; tint?: boolean }
  | { k: "pill"; w: readonly number[]; tint?: boolean }
  | { k: "btn" }
  | { k: "gap" };

/** A part's detail: its rows run across it (row) or down it (col). A float sits over the drawing with no card. */
interface Spec {
  dir: "row" | "col";
  rows: readonly Row[];
  float?: boolean;
}

interface Placed {
  box: Box;
  spec: Spec;
}

interface Look {
  name: string;
  /** The look's one signature colour, from app/looks/thumbs.ts; used for one thin detail. */
  tint: string;
  canvas: Box;
  parts: Partial<Record<Slot, Placed>>;
}

// The looks, in the order of the chips. Edges are shared between parts, so the 3 px inset in place()
// leaves the same 6 px gap everywhere. Heights follow the brief: menu 5%, tool bar 7%, ribbon 15%,
// command line 9% of the window.
const LOOKS: readonly Look[] = [
  {
    name: "Rodeo",
    tint: "#8eb2f2",
    canvas: [11, 9, 107, 91],
    parts: {
      bar: {
        box: [0, 0, 160, 9],
        spec: { dir: "row", rows: [{ k: "words", w: [64] }, { k: "gap" }, { k: "icons", n: 12, size: 20, gap: 8 }, { k: "gap" }, { k: "btn" }] },
      },
      left: {
        box: [0, 9, 11, 91],
        spec: {
          dir: "col",
          rows: [
            { k: "icons", n: 6, cols: 1, size: 20, gap: 8, sel: 0 },
            { k: "sep" },
            { k: "icons", n: 8, cols: 1, size: 20, gap: 8 },
            { k: "sep" },
            { k: "icons", n: 12, cols: 1, size: 20, gap: 8 },
          ],
        },
      },
      right: { box: [118, 9, 42, 45], spec: { dir: "col", rows: [{ k: "title", w: 64 }, { k: "list", n: 8, kind: "swatch" }] } },
      right2: { box: [118, 54, 42, 46], spec: { dir: "col", rows: [{ k: "title", w: 52 }, { k: "list", n: 9, kind: "value" }] } },
      bottom: { box: [45, 88, 60, 8], spec: { dir: "row", float: true, rows: [{ k: "pill", w: [30, 22, 26, 40], tint: true }] } },
    },
  },
  {
    name: "Vectorworks",
    tint: "#3d7fe0",
    canvas: [34, 13, 88, 80],
    parts: {
      menu: { box: [0, 0, 160, 5], spec: { dir: "row", rows: [{ k: "words", w: [44, 40, 48, 60, 52, 48, 58, 40, 46, 46, 40] }] } },
      bar: {
        box: [0, 5, 160, 7],
        spec: { dir: "row", rows: [{ k: "icons", n: 22, size: 18, gap: 6 }, { k: "gap" }, { k: "words", w: [56, 40] }] },
      },
      left: {
        box: [0, 13, 34, 80],
        spec: {
          dir: "col",
          rows: [
            { k: "title", w: 60 },
            { k: "icons", n: 14, cols: 2, size: 20, gap: 8, sel: 0 },
            { k: "sep" },
            { k: "title", w: 52 },
            { k: "icons", n: 20, cols: 2, size: 20, gap: 8 },
          ],
        },
      },
      right: { box: [122, 13, 38, 40], spec: { dir: "col", rows: [{ k: "title", w: 60, tint: true }, { k: "list", n: 8, kind: "value" }] } },
      right2: { box: [122, 53, 38, 40], spec: { dir: "col", rows: [{ k: "title", w: 56 }, { k: "list", n: 9, kind: "swatch" }] } },
      bottom: { box: [0, 93, 160, 7], spec: { dir: "row", rows: [{ k: "words", w: [60, 40] }, { k: "gap" }, { k: "icons", n: 4, size: 12, gap: 6 }] } },
    },
  },
  {
    name: "AutoCAD",
    tint: "#6fb1f5",
    canvas: [0, 20, 160, 71],
    parts: {
      menu: {
        box: [0, 0, 160, 5],
        spec: { dir: "row", rows: [{ k: "icons", n: 2, size: 12, gap: 6 }, { k: "words", w: [70] }, { k: "gap" }, { k: "words", w: [40, 30] }] },
      },
      bar: {
        box: [0, 5, 160, 15],
        spec: {
          dir: "col",
          rows: [
            { k: "tabs", w: [6, 9, 6, 7, 8, 7, 6, 8], on: 0, mode: "line" },
            { k: "groups", g: [3, 3, 3, 3, 3, 3, 3], size: 24 },
          ],
        },
      },
      bottom: { box: [0, 91, 160, 9], spec: { dir: "col", rows: [{ k: "words", w: [150] }, { k: "words", w: [100] }, { k: "prompt" }] } },
    },
  },
  {
    name: "Revit",
    tint: "#1f6fd1",
    canvas: [40, 20, 120, 71],
    parts: {
      menu: {
        box: [0, 0, 160, 5],
        spec: { dir: "row", rows: [{ k: "icons", n: 5, size: 12, gap: 6 }, { k: "gap" }, { k: "words", w: [60] }, { k: "gap" }, { k: "words", w: [40] }] },
      },
      bar: {
        box: [0, 5, 160, 15],
        spec: {
          dir: "col",
          rows: [
            { k: "tabs", w: [6, 8, 6, 6, 8, 6, 6, 8, 6], on: 0, mode: "fill" },
            { k: "groups", g: [2, 3, 3, 2, 3, 2, 2, 3], size: 24 },
          ],
        },
      },
      left: { box: [0, 20, 40, 31], spec: { dir: "col", rows: [{ k: "title", w: 50 }, { k: "list", n: 7, kind: "value" }] } },
      left2: { box: [0, 51, 40, 40], spec: { dir: "col", rows: [{ k: "title", w: 60 }, { k: "list", n: 10, kind: "alt" }] } },
      bottom: {
        box: [0, 91, 160, 9],
        spec: { dir: "row", rows: [{ k: "icons", n: 4, size: 12, gap: 6 }, { k: "gap" }, { k: "words", w: [50] }, { k: "gap" }, { k: "words", w: [90] }] },
      },
    },
  },
  {
    name: "Rhino",
    tint: "#3a78d8",
    canvas: [18, 22, 104, 71],
    parts: {
      menu: {
        box: [0, 0, 160, 5],
        spec: { dir: "row", rows: [{ k: "words", w: [24, 20, 28, 32, 24, 32, 28, 28, 36, 24, 32, 28, 32] }] },
      },
      bar: {
        box: [0, 5, 160, 17],
        spec: {
          dir: "col",
          rows: [
            { k: "words", w: [220] },
            { k: "prompt" },
            { k: "tabs", w: [5, 7, 7, 5, 6, 8, 4, 6], on: 0, mode: "line" },
            { k: "icons", n: 20, size: 18, gap: 6, sel: 2 },
          ],
        },
      },
      left: { box: [0, 22, 18, 71], spec: { dir: "col", rows: [{ k: "icons", n: 34, cols: 2, size: 18, gap: 6, sel: 1 }] } },
      right: { box: [122, 22, 38, 36], spec: { dir: "col", rows: [{ k: "title", w: 50 }, { k: "list", n: 4, kind: "value" }] } },
      right2: { box: [122, 58, 38, 35], spec: { dir: "col", rows: [{ k: "title", w: 46 }, { k: "list", n: 5, kind: "swatch" }] } },
      bottom: { box: [0, 93, 160, 7], spec: { dir: "row", rows: [{ k: "words", w: [70, 40] }, { k: "gap" }, { k: "icons", n: 5, size: 10, gap: 6 }] } },
    },
  },
  {
    name: "SketchUp",
    tint: "#1a7fe0",
    canvas: [11, 12, 107, 81],
    parts: {
      menu: { box: [0, 0, 160, 5], spec: { dir: "row", rows: [{ k: "words", w: [24, 24, 28, 36, 28, 32, 36, 48, 28] }] } },
      bar: {
        box: [0, 5, 160, 7],
        spec: { dir: "row", rows: [{ k: "icons", n: 24, size: 16, gap: 8, sel: 0 }, { k: "gap" }, { k: "icons", n: 3, size: 16, gap: 6 }] },
      },
      left: { box: [0, 12, 11, 81], spec: { dir: "col", rows: [{ k: "icons", n: 36, cols: 2, size: 16, gap: 8, sel: 0 }] } },
      right: {
        box: [118, 12, 42, 81],
        spec: {
          dir: "col",
          rows: [
            { k: "title", w: 60 },
            { k: "list", n: 6, kind: "value" },
            { k: "title", w: 48 },
            { k: "list", n: 8, kind: "swatch" },
            { k: "sep" },
            { k: "title", w: 48 },
            { k: "field", w: 90 },
          ],
        },
      },
      bottom: { box: [0, 93, 160, 7], spec: { dir: "row", rows: [{ k: "words", w: [60] }, { k: "gap" }, { k: "field", w: 60, tint: true }] } },
    },
  },
  {
    name: "Archicad",
    tint: "#1f6fd1",
    canvas: [24, 19, 98, 74],
    parts: {
      menu: { box: [0, 0, 160, 5], spec: { dir: "row", rows: [{ k: "words", w: [24, 24, 28, 36, 40, 32, 40, 32, 24] }] } },
      bar: {
        box: [0, 5, 160, 14],
        spec: {
          dir: "col",
          rows: [
            { k: "icons", n: 28, size: 16, gap: 6, sel: 2 },
            { k: "words", w: [48, 96] },
            { k: "field", w: 120 },
          ],
        },
      },
      left: {
        box: [0, 19, 24, 74],
        spec: {
          dir: "col",
          rows: [
            { k: "title", w: 50 },
            { k: "list", n: 14, kind: "swatch", sel: 2, tint: true },
            { k: "sep" },
            { k: "title", w: 40 },
            { k: "list", n: 8, kind: "swatch" },
          ],
        },
      },
      right: { box: [122, 19, 38, 40], spec: { dir: "col", rows: [{ k: "title", w: 50 }, { k: "list", n: 8, kind: "alt" }] } },
      right2: {
        box: [122, 59, 38, 34],
        spec: { dir: "col", rows: [{ k: "title", w: 50 }, { k: "list", n: 5, kind: "value" }, { k: "field", w: 90 }] },
      },
      bottom: {
        box: [0, 93, 160, 7],
        spec: { dir: "row", rows: [{ k: "words", w: [44, 60] }, { k: "field", w: 80 }, { k: "gap" }, { k: "icons", n: 4, size: 10, gap: 6 }] },
      },
    },
  },
  {
    name: "Illustrator",
    tint: "#4a9cf5",
    canvas: [8, 11, 112, 82],
    parts: {
      menu: { box: [0, 0, 160, 5], spec: { dir: "row", rows: [{ k: "words", w: [24, 24, 36, 28, 36, 36, 28, 40, 28] }] } },
      bar: {
        box: [0, 5, 160, 6],
        spec: {
          dir: "row",
          rows: [{ k: "icons", n: 1, size: 12 }, { k: "words", w: [40, 60] }, { k: "field", w: 60 }, { k: "gap" }, { k: "words", w: [120] }],
        },
      },
      left: { box: [0, 11, 8, 82], spec: { dir: "col", rows: [{ k: "icons", n: 26, cols: 1, size: 14, gap: 10, sel: 0 }] } },
      right: {
        box: [120, 11, 40, 30],
        spec: { dir: "col", rows: [{ k: "title", w: 60 }, { k: "list", n: 3, kind: "value" }, { k: "slider", at: 0.6, tint: true }] },
      },
      right2: { box: [120, 41, 40, 52], spec: { dir: "col", rows: [{ k: "title", w: 50 }, { k: "list", n: 10, kind: "eye", sel: 1 }] } },
      bottom: { box: [0, 93, 160, 7], spec: { dir: "row", rows: [{ k: "words", w: [60, 40] }, { k: "gap" }, { k: "words", w: [40] }] } },
    },
  },
];

/** Where a part goes when a look has none of it: its corner, at zero size, so it slides out there. */
const HOME: Record<PartId, readonly [number, number]> = {
  menu: [0, 0],
  bar: [0, 0],
  left: [0, 13],
  left2: [0, 62],
  right: [160, 13],
  right2: [160, 62],
  bottom: [0, 100],
  canvas: [0, 12],
};

const SHOW_FOR = 3.2; // seconds each look stays on screen in the cycle
const PAUSE_FOR = 12; // seconds the cycle waits after a chip is chosen

/** A length in pixels at a 1080 px window, as container units: it scales with the window. */
const c = (px: number): string => `${(px / 10.8).toFixed(3)}cqw`;

/** A part's place as CSS: the box's edges are percentages of the window body. */
function place(part: HTMLElement, box: Box | undefined, home: readonly [number, number]): void {
  const st = part.style;
  if (!box) {
    st.left = `${(home[0] / 160) * 100}%`;
    st.top = `${home[1]}%`;
    st.width = "0px";
    st.height = "0px";
    part.classList.add("is-off");
    return;
  }
  const [x, y, w, hh] = box;
  st.left = `calc(${(x / 160) * 100}% + 3px)`;
  st.top = `calc(${y}% + 3px)`;
  st.width = `calc(${(w / 160) * 100}% - 6px)`;
  st.height = `calc(${hh}% - 6px)`;
  part.classList.remove("is-off");
}

/** A text line, a word-like bar of the given width in pixels at 1080 px. */
function bar(px: number, cls = ""): HTMLElement {
  return h("span", { class: `wl-w${cls ? ` ${cls}` : ""}`, style: `width:${c(px)}` });
}

/** The varying line lengths of a list, as shares of its width, so it does not read as a barcode. */
const SHARE = [62, 44, 78, 52, 36, 70, 58, 86, 40, 66];

/** One row of a part's detail, built from small shapes in neutral tokens. */
function row(r: Row): HTMLElement {
  switch (r.k) {
    case "words":
      return h("span", { class: "wl-words" }, ...r.w.map((w, i) => bar(w, r.tint && i === 0 ? "is-tint" : "")));
    case "icons": {
      const style = `--s:${c(r.size ?? 20)};--g:${c(r.gap ?? 8)}${r.cols ? `;--cols:${r.cols}` : ""}`;
      const icons = Array.from({ length: r.n }, (_, i) => h("span", { class: `wl-ic${i === r.sel ? " is-sel" : ""}` }));
      return h("span", { class: `wl-icons${r.cols ? " is-grid" : ""}`, style }, ...icons);
    }
    case "groups": {
      const style = `--s:${c(r.size ?? 24)};--g:${c(6)}`;
      return h(
        "span",
        { class: "wl-groups", style },
        ...r.g.map((n) =>
          h(
            "span",
            { class: "wl-group" },
            h("span", { class: "wl-gsq" }, ...Array.from({ length: n }, () => h("span", { class: "wl-ic" }))),
            h("span", { class: "wl-glabel" }),
          ),
        ),
      );
    }
    case "tabs":
      return h(
        "span",
        { class: "wl-tabs" },
        ...r.w.map((w, i) =>
          h(
            "span",
            { class: `wl-tab${i === r.on ? ` is-on is-${r.mode}` : ""}`, style: `flex-grow:${w}` },
            h("span", { class: "wl-w wl-w-tab" }),
          ),
        ),
      );
    case "list": {
      const rows = Array.from({ length: r.n }, (_, i) => {
        const share = `${SHARE[i % SHARE.length]}%`;
        const sel = i === r.sel;
        const cls = `wl-row is-${r.kind}${sel ? " is-sel" : ""}${sel && r.tint ? " is-tint" : ""}`;
        const line = h("span", { class: "wl-w wl-line", style: `width:${share}` });
        if (r.kind === "value") return h("span", { class: cls }, line, h("span", { class: "wl-val" }));
        if (r.kind === "eye") return h("span", { class: cls }, h("span", { class: "wl-eye" }), line);
        if (r.kind === "alt") return h("span", { class: cls }, h("span", { class: "wl-ic is-small" }), line);
        return h("span", { class: cls }, h("span", { class: "wl-sw" }), line);
      });
      return h("span", { class: "wl-list" }, ...rows);
    }
    case "title":
      return h("span", { class: `wl-title${r.tint ? " is-tint" : ""}` }, bar(r.w, "is-title"), h("span", { class: "wl-ic is-end" }));
    case "prompt":
      return h("span", { class: "wl-prompt" }, `${say("Command")}: `, h("span", { class: "wl-caret" }));
    case "sep":
      return h("span", { class: "wl-sep" });
    case "field":
      return h("span", { class: `wl-field${r.tint ? " is-tint" : ""}`, style: `width:${c(r.w)}` });
    case "slider":
      return h("span", { class: "wl-slider", style: `--at:${r.at * 100}%` }, h("i", { class: r.tint ? "is-tint" : undefined }), h("b"));
    case "pill":
      return h("span", { class: `wl-pill${r.tint ? " is-tint" : ""}` }, ...r.w.map((w) => bar(w)));
    case "btn":
      return h("span", { class: "wl-btn" });
    case "gap":
      return h("span", { class: "wl-gap" });
  }
}

/** A part's detail as one layer of rows. */
function content(spec: Spec): HTMLElement {
  return h("div", { class: `wl-in ${spec.dir === "row" ? "is-row" : "is-col"}` }, ...spec.rows.map(row));
}

/** The dot grid behind the drawing: it fills the canvas part, whatever its size. */
function grid(): SVGSVGElement {
  return s(
    "svg",
    { class: "wl-grid", "aria-hidden": "true" },
    s("defs", {}, s("pattern", { id: "wl-dots", width: 12, height: 12, patternUnits: "userSpaceOnUse" }, s("circle", { cx: 6, cy: 6, r: 0.9, class: "wl-dot" }))),
    s("rect", { width: "100%", height: "100%", fill: "url(#wl-dots)" }),
  );
}

/** The same small plan in every look: walls, a door's swing, windows, and one wall selected with its handles. */
function plan(): SVGSVGElement {
  return s(
    "svg",
    { class: "wl-plan", viewBox: "52 42 256 186", preserveAspectRatio: "xMidYMid meet", "aria-hidden": "true" },
    s("path", { class: "wl-wall", d: "M60 50H300V150H200V220H60Z" }),
    s("path", { class: "wl-wall", d: "M70 60H290V140H190V210H70Z" }),
    s("path", { class: "wl-wall", d: "M166 60V210M174 60V210" }),
    s("path", { class: "wl-wall", d: "M70 106H116M70 114H116M136 106H166M136 114H166" }),
    s("path", { class: "wl-thin", d: "M116 106V86M116 86A20 20 0 0 1 136 106" }),
    s("path", { class: "wl-thin", d: "M200 50V60M240 50V60M200 55H240" }),
    s("path", { class: "wl-thin", d: "M290 85H300M290 115H300M295 85V115" }),
    s("path", { class: "wl-sel", d: "M60 50V220" }),
    s("rect", { class: "wl-handle", x: 57.5, y: 47.5, width: 5, height: 5 }),
    s("rect", { class: "wl-handle", x: 57.5, y: 217.5, width: 5, height: 5 }),
  );
}

export function mount(el: HTMLElement): void {
  let current = 0;
  let next = SHOW_FOR;
  let now = 0;
  const inners: Partial<Record<Slot, HTMLElement>> = {};

  const els: Record<PartId, HTMLElement> = {
    canvas: h("div", { class: "wl-part wl-canvas" }, grid(), plan()),
    menu: h("div", { class: "wl-part wl-menu" }),
    bar: h("div", { class: "wl-part wl-bar" }),
    left: h("div", { class: "wl-part wl-left" }),
    left2: h("div", { class: "wl-part wl-left2" }),
    right: h("div", { class: "wl-part wl-right" }),
    right2: h("div", { class: "wl-part wl-right2" }),
    bottom: h("div", { class: "wl-part wl-bottom" }),
  };

  // a part's old detail fades out and the new one fades in, while the box slides
  const swap = (id: Slot, spec: Spec | undefined): void => {
    const old = inners[id];
    if (old) {
      if (reducedMotion) old.remove();
      else {
        old.classList.add("is-leaving");
        setTimeout(() => old.remove(), 340); // the fade-out is 300 ms
      }
    }
    delete inners[id];
    if (!spec) return;
    const fresh = content(spec);
    if (!reducedMotion) fresh.classList.add("is-new");
    els[id].append(fresh);
    inners[id] = fresh;
  };

  // the window's name: the old one fades out and the new one fades in, in the same place
  const title = h("span", { class: "win-title wl-title-wrap" });
  const setTitle = (text: string): void => {
    const old = title.querySelector(".wl-name:not(.is-leaving)");
    if (old) {
      old.classList.add("is-leaving");
      setTimeout(() => old.remove(), 340);
    }
    const fresh = h("span", { class: `wl-name${reducedMotion ? "" : " is-new"}` }, text);
    title.append(fresh);
  };

  const win = h(
    "div",
    { class: "win wl-win", "aria-hidden": "true" },
    h("div", { class: "win-bar" }, h("span", { class: "win-dot" }), h("span", { class: "win-dot" }), h("span", { class: "win-dot" }), title),
    h("div", { class: "wl-body" }, ...(["canvas", ...SLOTS] as const).map((id) => els[id])),
  );

  const chips = LOOKS.map((look) => h("button", { type: "button", class: "chip", "aria-pressed": "false" }, look.name));

  const show = (i: number): void => {
    const look = LOOKS[i];
    chips.forEach((chip, j) => chip.setAttribute("aria-pressed", String(j === i)));
    win.style.setProperty("--wl-tint", look.tint);
    setTitle(say("View › Work Like › {0}", look.name));
    place(els.canvas, look.canvas, HOME.canvas);
    for (const id of SLOTS) {
      const placed = look.parts[id];
      place(els[id], placed?.box, HOME[id]);
      els[id].classList.toggle("is-float", placed?.spec.float === true);
      swap(id, placed?.spec);
    }
  };

  chips.forEach((chip, i) =>
    chip.addEventListener("click", () => {
      current = i;
      show(i);
      next = now + PAUSE_FOR;
    }),
  );
  el.append(h("div", { class: "wl-chips", role: "group", "aria-label": say("Work Like look") }, ...chips), win);

  show(0);
  // the cycle runs only while the picture is on screen; under Reduce Motion this is called once and Rodeo stays
  animate(
    el,
    (time) => {
      now = time;
      if (time < next) return;
      current = (current + 1) % LOOKS.length;
      show(current);
      next = time + SHOW_FOR;
    },
    0,
  );
}
