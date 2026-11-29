// The embed picture: a web page with a Rodeo viewer on it, a small house turning in the viewer, an
// orbit hint in its corner, and the one-line <rodeo-viewer> snippet from the Share dialog under the page.
// The house is a real 3D box with a gable roof, projected in code and drawn back to front.
import { animate, h, s, shifted } from "../../lib.ts";

const LOOP = 10;
const K = 1.25; // the projection's scale
type V = [number, number, number];

// the house in metres-ish units: half its length, half its depth, the wall height and the ridge height
const W = 30;
const D = 20;
const WH = 30;
const R = 48;

interface Face {
  pts: V[];
  n: V; // the outward normal
  cls: string;
}

const FACES: Face[] = [
  { pts: [[-W, -D, 0], [W, -D, 0], [W, D, 0], [-W, D, 0]], n: [0, 0, 1], cls: "ground" },
  { pts: [[W, -D, 0], [W, D, 0], [W, D, WH], [W, -D, WH]], n: [1, 0, 0], cls: "wall" },
  { pts: [[W, -D, WH], [W, D, WH], [W, 0, R]], n: [1, 0, 0], cls: "wall" },
  { pts: [[W, D, 0], [-W, D, 0], [-W, D, WH], [W, D, WH]], n: [0, 1, 0], cls: "side" },
  { pts: [[W, D, WH], [-W, D, WH], [-W, 0, R], [W, 0, R]], n: [0, 18, 20], cls: "roof" },
  { pts: [[W, -D, WH], [-W, -D, WH], [-W, 0, R], [W, 0, R]], n: [0, -18, 20], cls: "roof" },
  { pts: [[-W, -D, 0], [-W, D, 0], [-W, D, WH], [-W, -D, WH]], n: [-1, 0, 0], cls: "wall" },
  { pts: [[-W, -D, WH], [-W, D, WH], [-W, 0, R]], n: [-1, 0, 0], cls: "wall" },
  { pts: [[-W, -D, 0], [W, -D, 0], [W, -D, WH], [-W, -D, WH]], n: [0, -1, 0], cls: "side" },
];

/** Projects a point to the picture: an isometric view, with the viewer looking from above and in front. */
function project(p: V): [number, number] {
  return [100 + (p[0] - p[1]) * 0.866 * K, 90 + ((p[0] + p[1]) * 0.5 - p[2]) * K];
}

/** The depth of a point along the viewing direction (1, 1, 1): larger is nearer the viewer. */
const near = (p: V): number => p[0] + p[1] + p[2];

export function mount(el: HTMLElement): void {
  const art = el.querySelector<HTMLElement>(".tile-art");
  if (!art) return;

  const paths = FACES.map((f) => s("path", { class: `tl-em-${f.cls}` }));
  const house = s("svg", { class: "tl-em-house", viewBox: "0 0 200 140", "aria-hidden": "true" }, ...paths);
  const orbit = s(
    "svg",
    { class: "tl-em-orbit", viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", { d: "M3 9.5a5.5 5.5 0 1 0 1.6-3.9", fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round" }),
    s("path", { d: "M3 2.6v3.2h3.2", fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" }),
  );
  const view = h("div", { class: "tl-em-view" }, house, orbit);
  const page = h(
    "div",
    { class: "tl-em-page" },
    h("span", { class: "tl-em-line", style: "width: 40%" }),
    h("span", { class: "tl-em-line", style: "width: 84%" }),
    h("span", { class: "tl-em-line", style: "width: 62%" }),
    view,
  );
  const snippet = h(
    "div",
    { class: "tl-em-snippet" },
    h("code", { class: "tl-em-code" }, h("span", { class: "tl-em-tag", text: "<rodeo-viewer" }), ' share="…" rotate>'),
  );
  const box = h("div", { class: "tl-em", "aria-hidden": "true" }, page, snippet);
  art.append(box);

  animate(
    art,
    (time) => {
      const t = shifted(time, 1.3) % LOOP;
      // the house turns a little one way, then back, so the loop is seamless
      const a = 0.45 * Math.sin((2 * Math.PI * t) / LOOP);
      const c = Math.cos(a);
      const sn = Math.sin(a);
      const turn = (p: V): V => [p[0] * c - p[1] * sn, p[0] * sn + p[1] * c, p[2]];

      const shown = FACES.map((f, i) => {
        const pts = f.pts.map(turn);
        const facing = f.cls === "ground" || near(turn(f.n)) > 0;
        const depth = pts.reduce((sum, p) => sum + near(p), 0) / pts.length;
        const d = facing ? `M${pts.map((p) => project(p).join(" ")).join("L")}Z` : "";
        return { i, d, depth };
      });
      // draw the faces that face us, the farthest first, so the nearer ones cover them
      shown.sort((x, y) => x.depth - y.depth);
      for (const face of shown) {
        const path = paths[face.i];
        if (path) {
          path.setAttribute("d", face.d);
          house.append(path);
        }
      }
    },
    2.5,
  );
}
