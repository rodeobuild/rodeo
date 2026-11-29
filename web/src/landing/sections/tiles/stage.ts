// The stage picture (the "Light a show" tile): a truss over a dark floor, five fixtures hung from it,
// and their beams in haze. Each beam sways slowly about its fixture and breathes a little.
import { animate, s } from "../../lib.ts";

const LOOP = 10;
const SWAY_DEG = 12;
// where the fixtures hang, as fractions of the picture's width
const FIX_AT = [0.14, 0.32, 0.5, 0.68, 0.86];
// the beam colour of each fixture, left to right (the CSS classes name the token)
const COLOUR = ["brand", "accent", "warn", "accent", "brand"];
// each beam's sway: its period (a divisor of the loop, so it joins up) and its phase
const SWAY = [
  { period: 10, phase: 0 },
  { period: 5, phase: 1.3 },
  { period: 10 / 3, phase: 2.6 },
  { period: 5, phase: 4.1 },
  { period: 10, phase: 5.2 },
];
const FLOOR_HALF = 0.13; // half a beam's width where it meets the floor, as a fraction of the picture's width
const CHORD_GAP = 14; // distance between the two chords of the truss
const BEAM_START = 30; // from the top chord to where a beam leaves its fixture

interface Beam {
  x: number;
  y0: number;
  depth: number;
  period: number;
  phase: number;
  group: SVGGElement;
  pool: SVGEllipseElement;
}

export function mount(el: HTMLElement): void {
  const art = el.querySelector<HTMLElement>(".tile-art");
  if (!art) return;
  art.classList.add("tl-st-art");

  const svg = s("svg", { class: "tl-st-svg", "aria-hidden": "true" });
  art.append(svg);

  let W = 0;
  let H = 0;
  let beams: Beam[] = [];

  // Draws the whole stage again for a picture w by hgt pixels.
  const build = (w: number, hgt: number): void => {
    W = w;
    H = hgt;
    beams = [];
    const top = Math.round(H * 0.1);
    const bottom = top + CHORD_GAP;
    const floorY = Math.round(H * 0.86);
    const x0 = 0.06 * W;
    const x1 = 0.94 * W;
    const bays = 10;

    // the truss: two chords and a zig-zag of lacing between them
    let truss = `M${x0} ${top}H${x1}M${x0} ${bottom}H${x1}`;
    for (let k = 0; k < bays; k++) {
      const a = x0 + ((x1 - x0) * k) / bays;
      const b = x0 + ((x1 - x0) * (k + 1)) / bays;
      truss += k % 2 === 0 ? `M${a} ${top}L${b} ${bottom}` : `M${a} ${bottom}L${b} ${top}`;
    }

    const defs = s("defs", {});
    const pools = s("g", {});
    const beamsG = s("g", { "clip-path": "url(#tl-st-clip)" });
    const fixtures = s("g", {});

    const beamHalfAtFloor = FLOOR_HALF * W;
    FIX_AT.forEach((f, i) => {
      const x = f * W;
      const colour = COLOUR[i] ?? "accent";
      const sway = SWAY[i] ?? SWAY[0];
      if (!sway) return;
      const y0 = top + BEAM_START;
      const depth = floorY - y0;
      // the beam is a little longer than the drop so the floor clip cuts it cleanly
      const len = depth * 1.2;
      const bottomHalf = 2 + ((beamHalfAtFloor - 2) / depth) * len;
      // the fade reaches transparent at the floor, which is this far along the beam
      const endAt = Math.min(1, depth / Math.cos((SWAY_DEG * Math.PI) / 180) / len);

      const stop = s("stop", { offset: 0, class: `tl-st-stop-${colour}` });
      const stopEnd = s("stop", { offset: endAt.toFixed(3), class: "tl-st-stop-end" });
      const gradient = s("linearGradient", { id: `tl-st-g${i}`, x1: 0, y1: 0, x2: 0, y2: 1 }, stop, stopEnd);
      defs.append(gradient);

      const shape = s("polygon", { points: `-2,0 2,0 ${bottomHalf.toFixed(2)},${len.toFixed(2)} ${(-bottomHalf).toFixed(2)},${len.toFixed(2)}`, fill: `url(#tl-st-g${i})` });
      const group = s("g", { class: "tl-st-beam" }, shape);
      beamsG.append(group);

      const pool = s("ellipse", { class: `tl-st-pool tl-st-pool-${colour}`, cx: x, cy: floorY, rx: (beamHalfAtFloor * 0.95).toFixed(2), ry: 6 });
      pools.append(pool);

      // the fixture: a pin, a yoke, the can and its lit lens
      const can = s("rect", { class: "tl-st-can", x: (x - 6).toFixed(2), y: (bottom + 16).toFixed(2), width: 12, height: 14, rx: 3 });
      const yoke = s("path", { class: "tl-st-fix", d: `M${x - 9} ${bottom + 22}V${bottom + 9}H${x + 9}V${bottom + 22}` });
      const pin = s("path", { class: "tl-st-fix", d: `M${x} ${bottom}V${bottom + 9}` });
      const lens = s("ellipse", { class: `tl-st-lens tl-st-lens-${colour}`, cx: x, cy: bottom + 30, rx: 5, ry: 1.6 });
      fixtures.append(pin, yoke, can, lens);

      beams.push({ x, y0, depth, period: sway.period, phase: sway.phase, group, pool });
    });

    const floor = s("line", { class: "tl-st-floor", x1: 0, y1: floorY, x2: W, y2: floorY });
    const clip = s("clipPath", { id: "tl-st-clip" }, s("rect", { x: 0, y: 0, width: W, height: floorY }));
    defs.append(clip);
    const trussPath = s("path", { class: "tl-st-truss", d: truss });

    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.replaceChildren(defs, pools, beamsG, floor, trussPath, fixtures);
  };

  animate(
    art,
    (time) => {
      if (art.clientWidth !== W || art.clientHeight !== H) build(art.clientWidth, art.clientHeight);
      if (beams.length === 0) return;
      const t = time % LOOP;
      for (const b of beams) {
        const angle = SWAY_DEG * Math.sin((2 * Math.PI * t) / b.period + b.phase);
        const rad = (angle * Math.PI) / 180;
        // the brightness breathes a little, between 80 and 100 per cent
        const breath = 0.9 + 0.1 * Math.sin((2 * Math.PI * t) / LOOP + b.phase);
        b.group.setAttribute("transform", `translate(${b.x} ${b.y0}) rotate(${angle.toFixed(2)})`);
        b.group.style.opacity = breath.toFixed(3);
        // the pool sits where the beam's centre line meets the floor
        b.pool.setAttribute("cx", (b.x - b.depth * Math.tan(rad)).toFixed(2));
        b.pool.style.opacity = breath.toFixed(3);
      }
    },
    3,
  );
}
