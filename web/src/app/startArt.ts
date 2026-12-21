// The Start page's art (welcome.css places it): a twelve-second loop of the work Rodeo does. A
// plan draws itself line by line, the view tilts up as its walls rise into a model and the roof
// lands, then the model turns into a render in evening light; then again. Drawn with CSS 3D
// (startArt.css has the timing), so it costs the page no script once built. Two copies of one
// small house: the drawing (plan lines on the floor, faces in the paper's colour with ink edges)
// and the render (the materials, the shadows, the sky), faded one into the other. The geometry
// below is in the floor's pixels: x to the east, y to the south, z up.

import { h } from "./dom.ts";
import "./startArt.css";

type Material = "plinth" | "tower" | "wall" | "glass" | "post" | "roof";
/** a face of a box: its top, the side to the south, the side to the west (the camera sees no others) */
type Side = "t" | "s" | "w";

interface Box {
  k: Material;
  x: number;
  y: number;
  w: number;
  d: number;
  z: number;
  h: number;
  /** sides lit from inside, seen through the glass in the render */
  glow?: Side[];
  /** sides left out: always hidden behind another box, and a hairline where they meet it */
  skip?: Side[];
  /** its place in the rise, which comes a little earlier for each */
  i?: number;
}

/** the floor: the plan's sheet, and the ground under the render */
const W = 440;
const D = 300;
/** the middle of what is drawn, put in the middle of the view */
const MID = { x: 238, y: 168 };

const BOXES: readonly Box[] = [
  { k: "plinth", x: 66, y: 58, w: 300, d: 186, z: 0, h: 5, i: 0 },
  { k: "tower", x: 80, y: 66, w: 72, d: 72, z: 5, h: 104, i: 1 },
  { k: "wall", x: 152, y: 66, w: 185, d: 8, z: 5, h: 62, glow: ["s"], i: 2 },
  { k: "wall", x: 80, y: 138, w: 8, d: 92, z: 5, h: 62, i: 2 },
  { k: "wall", x: 88, y: 222, w: 32, d: 8, z: 5, h: 62, i: 3 },
  { k: "wall", x: 146, y: 222, w: 24, d: 8, z: 5, h: 62, i: 3 },
  { k: "wall", x: 200, y: 74, w: 8, d: 92, z: 5, h: 62, glow: ["w"], i: 4 },
  { k: "glass", x: 170, y: 226, w: 165, d: 3, z: 5, h: 62, i: 4 },
  { k: "glass", x: 337, y: 74, w: 3, d: 150, z: 5, h: 62, i: 5 },
  { k: "post", x: 335, y: 224, w: 6, d: 6, z: 5, h: 62, i: 5 },
  { k: "roof", x: 152, y: 52, w: 214, d: 194, z: 67, h: 7, skip: ["w"] },
  // a hair lower, and under the other's edge, so the two read as one roof with no seam
  { k: "roof", x: 66, y: 138, w: 88, d: 108, z: 66.9, h: 7 },
];

/** the trees: where each stands and how wide its crown is */
const TREES: readonly { x: number; y: number; r: number }[] = [
  { x: 36, y: 176, r: 20 },
  { x: 412, y: 196, r: 17 },
  { x: 58, y: 270, r: 13 },
];

/** the pool beside the house, on the ground */
const POOL = { x: 250, y: 258, w: 160, d: 30 };

/** where the sun's shadow of a point falls, for each unit of its height: to the south-east */
const SUN = { x: 0.95, y: 0.62 };

const SVG = "http://www.w3.org/2000/svg";

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...kids: SVGElement[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...kids);
  return el;
}

/** The art, ready to place: it sizes itself to the box it is put in. */
export function startArt(): HTMLElement {
  const fit = (scene: HTMLElement): HTMLElement => h("div", { cls: "art-fit" }, scene);
  const drawing = h("div", { cls: "art-layer art-drawing" }, fit(camera("drawing")));
  const render = h("div", { cls: "art-layer art-render" }, fit(camera("render")));
  const art = h("div", { cls: "art", attrs: { "aria-hidden": "true" } }, h("div", { cls: "art-stage" }, h("div", { cls: "art-sky" }), drawing, render, grain()));
  // the scene is drawn for a box 560 by 300; it scales to show all of it in the box it has
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) art.style.setProperty("--art-s", String(Math.min(width / 560, height / 300)));
    }).observe(art);
  }
  return art;
}

/** One copy of the scene, on a camera that starts looking straight down at the plan. */
function camera(kind: "drawing" | "render"): HTMLElement {
  const cam = h("div", { cls: "art-cam" });
  const floor = h("div", { cls: "art-floor" });
  place(floor, 0, 0, 0, W, D);
  floor.append(kind === "drawing" ? plan() : ground());
  if (kind === "drawing") floor.append(h("div", { cls: "art-cursor" }));
  cam.append(floor);
  for (const box of BOXES) cam.append(solid(box, kind));
  if (kind === "render") for (const t of TREES) cam.append(tree(t));
  return cam;
}

/** puts an element on the floor at (x, y), z up, in the floor's pixels, measured from the middle of the view */
function place(el: HTMLElement, x: number, y: number, z: number, w?: number, d?: number): void {
  el.style.transform = `translate3d(${x - MID.x}px, ${y - MID.y}px, ${z}px)`;
  if (w !== undefined) el.style.width = `${w}px`;
  if (d !== undefined) el.style.height = `${d}px`;
}

/** A box: its top and the two sides the camera sees. In the drawing it rises from the plan (startArt.css). */
function solid(b: Box, kind: "drawing" | "render"): HTMLElement {
  const box = h("div", { cls: `art-box art-${b.k}` });
  place(box, b.x, b.y, b.z);
  const rise = h("div", { cls: b.k === "roof" ? "art-drop" : "art-rise" });
  if (b.i !== undefined) rise.style.setProperty("--i", String(b.i));
  const face = (side: Side, w: number, d: number, transform: string): HTMLElement => {
    const f = h("div", { cls: `art-face art-${side}${kind === "render" && b.glow?.includes(side) ? " art-glow" : ""}` });
    f.style.width = `${w}px`;
    f.style.height = `${d}px`;
    f.style.transform = transform;
    if (kind === "render" && side === "t") f.append(shadeOnTop(b));
    return f;
  };
  const sides: [Side, number, number, string][] = [
    ["t", b.w, b.d, `translateZ(${b.h}px)`],
    ["s", b.w, b.h, `translateY(${b.d}px) rotateX(90deg)`],
    ["w", b.d, b.h, "rotateZ(90deg) rotateX(90deg)"],
  ];
  for (const [side, w, d, transform] of sides) if (!b.skip?.includes(side)) rise.append(face(side, w, d, transform));
  box.append(rise);
  return box;
}

/** The shadow on the ground, in plan, of what stands from z0 to z1 over a rectangle: its outline swept along the sun. */
function shadow(x: number, y: number, w: number, d: number, z0: number, z1: number): string {
  const corners = [
    [x, y],
    [x + w, y],
    [x + w, y + d],
    [x, y + d],
  ];
  const at = (z: number): number[][] => corners.map(([cx, cy]) => [cx + SUN.x * z, cy + SUN.y * z]);
  return hull([...at(z0), ...at(z1)]);
}

/** the convex hull of some points, as an SVG path */
function hull(pts: number[][]): string {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: number[][]): number[][] => {
    const out: number[][] = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  const ring = [...half(p), ...half([...p].reverse())];
  return `M${ring.map(([a, b]) => `${a.toFixed(1)} ${b.toFixed(1)}`).join("L")}Z`;
}

/** what the taller boxes shade on a box's top, drawn in the top's own pixels (a box hardly taller, such
    as the roof's other half, casts none) */
function shadeOnTop(b: Box): SVGElement {
  const top = b.z + b.h;
  const paths = BOXES.filter((o) => o !== b && o.z + o.h > top + 1 && o.k !== "glass").map((o) => shadow(o.x, o.y, o.w, o.d, Math.max(0, o.z - top), o.z + o.h - top));
  const g = svg("g", { class: "art-shade", transform: `translate(${-b.x} ${-b.y})` }, ...paths.map((d) => svg("path", { d })));
  return svg("svg", { class: "art-top-shade", width: b.w, height: b.d, viewBox: `0 0 ${b.w} ${b.d}` }, g);
}

/** The render's ground: the shadows of the house and the trees, and the pool in them. */
function ground(): SVGElement {
  const shade = svg("g", { class: "art-shade" });
  for (const b of BOXES) if (b.k !== "glass") shade.append(svg("path", { d: shadow(b.x, b.y, b.w, b.d, b.z, b.z + b.h) }));
  for (const t of TREES) shade.append(svg("ellipse", { cx: t.x + SUN.x * t.r * 2.6, cy: t.y + SUN.y * t.r * 2.6, rx: t.r * 1.15, ry: t.r * 0.95 }));
  const blur = svg("filter", { id: "art-soft", x: "-20%", y: "-20%", width: "140%", height: "140%" }, svg("feGaussianBlur", { stdDeviation: 2.2 }));
  const water = svg(
    "linearGradient",
    { id: "art-water", x1: 0, y1: 0, x2: 1, y2: 1 },
    svg("stop", { offset: 0, "stop-color": "#8fd3df" }),
    svg("stop", { offset: 1, "stop-color": "#2b7d98" }),
  );
  shade.setAttribute("filter", "url(#art-soft)");
  return svg(
    "svg",
    { class: "art-ground", width: W, height: D, viewBox: `0 0 ${W} ${D}` },
    svg("defs", {}, blur, water),
    shade,
    // the pool over the shade, so its water still shows its colour where the shadow falls on it
    svg("rect", { class: "art-pool-edge", x: POOL.x - 4, y: POOL.y - 4, width: POOL.w + 8, height: POOL.d + 8, rx: 2 }),
    svg("rect", { class: "art-pool", x: POOL.x, y: POOL.y, width: POOL.w, height: POOL.d, fill: "url(#art-water)" }),
  );
}

/** A tree: a crown and a trunk that always face the camera (they turn against it, startArt.css). */
function tree(t: { x: number; y: number; r: number }): HTMLElement {
  const el = h("div", { cls: "art-tree" }, h("span", { cls: "art-trunk" }), h("span", { cls: "art-crown" }));
  el.style.setProperty("--r", `${t.r}px`);
  el.style.left = `${t.x - MID.x}px`;
  el.style.top = `${t.y - MID.y}px`;
  return el;
}

/** The plan: the walls' outline (drawn after the cursor), their fill, then the doors, glass, stair, dimension and planting. */
function plan(): SVGElement {
  const solidRect = (b: Box): string => `M${b.x} ${b.y}h${b.w}v${b.d}h${-b.w}Z`;
  const walls = BOXES.filter((b) => b.k === "wall" || b.k === "tower" || b.k === "post");
  const outline = `M66 58H366V244H66Z`;
  const lines = svg("g", { class: "art-ink" });
  const draw = (d: string, step: 1 | 2 | 3, extra: Record<string, string | number> = {}): void => {
    lines.append(svg("path", { d, pathLength: 1, class: `art-draw art-d${step}`, ...extra }));
  };
  draw(outline, 1);
  // the walls' own edges, then the stair in the tower, the door and its swing, the glass, the planting
  for (const b of walls) draw(b.k === "tower" ? `M${b.x} ${b.y}h${b.w}v${b.d}h${-b.w}Z` : solidRect(b), 2);
  draw("M90 76h54M90 86h54M90 96h54M90 106h54M90 116h54M90 126h54M117 76v52", 3, { class: "art-draw art-d3 art-fine" });
  draw("M120 222V196A26 26 0 0 1 146 222", 3, { class: "art-draw art-d3 art-fine" });
  draw("M170 226.5H335M170 228.5H335M337.5 74V224M339.5 74V224", 3, { class: "art-draw art-d3 art-fine" });
  draw(`M${POOL.x} ${POOL.y}h${POOL.w}v${POOL.d}h${-POOL.w}Z`, 3);
  for (const t of TREES) draw(`M${t.x - t.r} ${t.y}a${t.r} ${t.r} 0 1 0 ${t.r * 2} 0a${t.r} ${t.r} 0 1 0 ${-t.r * 2} 0`, 3, { class: "art-draw art-d3 art-fine" });
  // the dimension along the north side, its ticks and its figure
  const dim = svg("g", { class: "art-dim" });
  dim.append(
    svg("path", { d: "M66 34H366M66 28V40M366 28V40M62 38l8-8M362 38l8-8", pathLength: 1, class: "art-draw art-d3" }),
    svg("text", { x: 216, y: 28, "text-anchor": "middle" }),
  );
  dim.lastElementChild!.textContent = "12 600";
  return svg(
    "svg",
    { class: "art-plan", width: W, height: D, viewBox: `0 0 ${W} ${D}` },
    svg("g", { class: "art-poche" }, ...walls.map((b) => svg("path", { d: solidRect(b) }))),
    lines,
    dim,
  );
}

/** the grain a path-traced render starts with, which clears as it settles */
function grain(): SVGElement {
  return svg(
    "svg",
    { class: "art-grain", width: "100%", height: "100%" },
    svg("filter", { id: "art-noise" }, svg("feTurbulence", { type: "fractalNoise", baseFrequency: 0.9, numOctaves: 2, stitchTiles: "stitch" }), svg("feColorMatrix", { type: "saturate", values: 0 })),
    svg("rect", { width: "100%", height: "100%", filter: "url(#art-noise)" }),
  );
}
