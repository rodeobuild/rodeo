// The sun picture (the "Follow the sun" tile): a small site seen from above at an angle, two buildings
// casting shadows that grow and turn as the sun crosses the sky from 06:00 to 20:00, with a time scrubber.
import { animate, clamp, easeInOut, easeOut, ramp, s, shifted } from "../../lib.ts";
import { say } from "../../i18n/say.ts";

const LOOP = 10;
const SUN_START = 0.6; // loop seconds at 06:00
const SUN_END = 8.4; // loop seconds at 20:00
// the two buildings, in site units (the site is the square from -1 to 1): footprint and height
const BUILDINGS = [
  { x0: -0.8, x1: -0.25, y0: -0.7, y1: -0.1, h: 1.9 },
  { x0: 0.1, x1: 0.6, y0: 0.0, y1: 0.55, h: 1.0 },
];

type Pt = [number, number];

/** The convex hull of some points, counter-clockwise: the shape a shadow covers. */
function hull(points: Pt[]): Pt[] {
  const pts = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o: Pt, a: Pt, b: Pt): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2] as Pt, lower[lower.length - 1] as Pt, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i] as Pt;
    while (upper.length >= 2 && cross(upper[upper.length - 2] as Pt, upper[upper.length - 1] as Pt, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

export function mount(el: HTMLElement): void {
  const art = el.querySelector<HTMLElement>(".tile-art");
  if (!art) return;
  art.classList.add("tl-su-art");

  const svg = s("svg", { class: "tl-su-svg", "aria-hidden": "true" });
  art.append(svg);

  let W = 0;
  let H = 0;
  let content: SVGGElement | null = null;
  let sunG: SVGGElement | null = null;
  let thumb: SVGCircleElement | null = null;
  let timeText: SVGTextElement | null = null;
  let shadows: { el: SVGPolygonElement; box: (typeof BUILDINGS)[number] }[] = [];
  let cx = 0;
  let gy = 0;
  let arcBase = 0;
  let Rx = 0;
  let Ry = 0;
  let trackY = 0;
  let trackX0 = 0;
  let trackX1 = 0;
  let A = 0;
  let B = 0;
  let C = 0;

  // The site's point (x, y, z) on the picture, in pixels: an isometric view from the south.
  const iso = (x: number, y: number, z: number): Pt => [cx + (x - y) * A, gy + (x + y) * B - z * C];

  // Draws the site, the sun's arc and the scrubber for a picture w by hgt pixels.
  const build = (w: number, hgt: number): void => {
    W = w;
    H = hgt;
    cx = W / 2;
    A = Math.min(0.16 * W, 0.2 * H);
    B = 0.52 * A;
    C = 0.7 * A;
    gy = H - 104;
    arcBase = gy - 2 * B - 6;
    Rx = 0.42 * W;
    Ry = arcBase - 14;
    trackY = H - 36;
    trackX0 = 24;
    trackX1 = W - 24;

    const ground = [iso(-1, -1, 0), iso(1, -1, 0), iso(1, 1, 0), iso(-1, 1, 0)];
    const grid: string[] = [];
    for (let i = -1; i <= 1; i += 0.25) {
      const a = iso(i, -1, 0);
      const b = iso(i, 1, 0);
      const c = iso(-1, i, 0);
      const d = iso(1, i, 0);
      grid.push(`M${a[0]} ${a[1]}L${b[0]} ${b[1]}M${c[0]} ${c[1]}L${d[0]} ${d[1]}`);
    }

    // the sun's dashed path, from the horizon on the left, over the top, to the horizon on the right
    const arc = s("path", { class: "tl-su-arc", d: `M${cx - Rx} ${arcBase}A${Rx} ${Ry} 0 0 1 ${cx + Rx} ${arcBase}` });
    const groundShape = s("polygon", { class: "tl-su-ground", points: ground.map((p) => p.join(" ")).join(" ") });
    const gridPath = s("path", { class: "tl-su-grid", d: grid.join("") });

    shadows = [];
    const buildingParts: SVGElement[] = [];
    for (const box of BUILDINGS) {
      const { x0, x1, y0, y1, h } = box;
      const shadow = s("polygon", { class: "tl-su-shadow" });
      shadows.push({ el: shadow, box });
      const top = [iso(x0, y0, h), iso(x1, y0, h), iso(x1, y1, h), iso(x0, y1, h)];
      // the two faces that turn to the viewer: the one facing +x (right) and the one facing +y (left)
      const right = [iso(x1, y0, 0), iso(x1, y1, 0), iso(x1, y1, h), iso(x1, y0, h)];
      const left = [iso(x0, y1, 0), iso(x1, y1, 0), iso(x1, y1, h), iso(x0, y1, h)];
      const poly = (c: Pt[], cls: string): SVGPolygonElement => s("polygon", { class: `tl-su-face ${cls}`, points: c.map((p) => p.join(" ")).join(" ") });
      buildingParts.push(poly(left, "tl-su-left"), poly(right, "tl-su-right"), poly(top, "tl-su-top"));
    }
    // back to front: the building nearer the viewer is drawn last
    const sunDisc = s("circle", { class: "tl-su-disc", r: 6.5 });
    const sunGlow = s("circle", { class: "tl-su-glow", r: 17 });
    sunG = s("g", { class: "tl-su-sun" }, sunGlow, sunDisc);

    const track = s("line", { class: "tl-su-track", x1: trackX0, y1: trackY, x2: trackX1, y2: trackY });
    thumb = s("circle", { class: "tl-su-thumb", r: 4, cx: trackX0, cy: trackY });
    timeText = s("text", { class: "tl-su-time", x: trackX0, y: H - 12, text: "06:00" });
    const dateText = s("text", { class: "tl-su-date", x: trackX1, y: H - 12, "text-anchor": "end", text: say("21 Jun") });

    content = s(
      "g",
      {},
      arc,
      groundShape,
      gridPath,
      ...shadows.map((sh) => sh.el),
      ...buildingParts,
      sunG,
      track,
      thumb,
      timeText,
      dateText,
    );
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.replaceChildren(content);
  };

  animate(
    art,
    (time) => {
      if (art.clientWidth !== W || art.clientHeight !== H) build(art.clientWidth, art.clientHeight);
      if (!content || !sunG || !thumb || !timeText) return;
      const t = shifted(time, 8.2) % LOOP;
      // the picture fades in from nothing at the start of the loop and out again before it restarts
      content.style.opacity = (easeOut(ramp(t, 0, 0.6)) * (1 - easeInOut(ramp(t, 9.0, 9.8)))).toFixed(3);

      // u runs 0 at 06:00 to 1 at 20:00; the sun's altitude rises and falls over the day
      const u = clamp((t - SUN_START) / (SUN_END - SUN_START));
      const phi = Math.PI * (1 - u);
      const sunX = cx + Rx * Math.cos(phi);
      const sunY = arcBase - Ry * Math.sin(phi);
      const alt = 0.1 + 1.05 * Math.sin(Math.PI * u);
      sunG.setAttribute("transform", `translate(${sunX.toFixed(2)} ${sunY.toFixed(2)})`);
      // the sun sets: it fades on the horizon at 20:00
      sunG.style.opacity = (easeOut(ramp(t, SUN_START - 0.2, SUN_START + 0.6)) * (1 - easeInOut(ramp(t, SUN_END + 0.1, SUN_END + 0.7)))).toFixed(3);

      // morning shadows point right, evening ones left, and noon's are short
      const turn = 1 - 2 * u;
      for (const sh of shadows) {
        // the shadow in screen pixels: long and level at dawn and dusk, short and falling towards the viewer at noon
        const reach = Math.min(1, 1 / Math.tan(alt)) * sh.box.h;
        const sx = reach * 0.8 * A * turn;
        const sy = reach * 0.3 * A * (1 - turn * turn);
        // and back to site units
        const dx = (sx / A + sy / B) / 2;
        const dy = (sy / B - sx / A) / 2;
        const { x0, x1, y0, y1 } = sh.box;
        const corners: Pt[] = [];
        for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const) {
          corners.push(iso(x, y, 0), iso(x + dx, y + dy, 0));
        }
        sh.el.setAttribute("points", hull(corners).map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(" "));
      }

      const x = trackX0 + u * (trackX1 - trackX0);
      thumb.setAttribute("cx", x.toFixed(2));
      const hour = 6 + 14 * u;
      const hh = Math.floor(hour);
      const mm = Math.floor((hour - hh) * 60);
      timeText.textContent = `${pad2(hh)}:${pad2(mm)}`;
    },
    7.4,
  );
}
