// The last call's picture: Rodeo's mark come alive. A rope loop spins around the headline and its
// buttons the way the logo's lasso circles its block, with the knot travelling round it and the
// tail running off to the hand that throws it. Drawn on a 2D canvas as a loop in space, seen from
// a little above, so the near side of the rope is thicker than the far side.

import { animate, clamp, damp, easeOut, onTheme, reducedMotion, token } from "../lib.ts";

const SPIN = 0.55; // turns of the wobble per second, in radians
const STEPS = 140;

export function mount(el: HTMLElement): void {
  const canvas = document.createElement("canvas");
  canvas.className = "ls-canvas";
  el.append(canvas);
  const ctx = canvas.getContext("2d");
  const finale = el.closest<HTMLElement>(".finale");
  if (!ctx || !finale) return;

  let rope = "#ff6f31";
  onTheme(() => {
    rope = token("--brand") || rope;
  });

  let width = 0;
  let height = 0;
  let dpr = 1;
  // the loop's centre and half-sizes on the page, found from what it circles
  let cx = 0;
  let cy = 0;
  let rx = 0;
  let ry = 0;
  const measure = (): void => {
    const box = finale.getBoundingClientRect();
    width = box.width;
    height = box.height;
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const child of finale.children) {
      if (child === el) continue;
      const r = child.getBoundingClientRect();
      left = Math.min(left, r.left - box.left);
      right = Math.max(right, r.right - box.left);
      top = Math.min(top, r.top - box.top);
      bottom = Math.max(bottom, r.bottom - box.top);
    }
    if (!Number.isFinite(left)) return;
    cx = (left + right) / 2;
    cy = (top + bottom) / 2 + 6;
    ry = (bottom - top) / 2 + clamp(width * 0.05, 44, 84);
    rx = Math.min(Math.max((right - left) / 2 + 96, ry * 1.9), width / 2 - 14);
  };
  measure();
  new ResizeObserver(measure).observe(finale);

  // the loop tightens a little while the pointer is on a button
  let grip = 0;
  let gripGoal = 0;
  finale.addEventListener("pointerover", (e) => {
    gripGoal = (e.target as Element).closest(".btn") ? 1 : 0;
  });
  finale.addEventListener("pointerleave", () => {
    gripGoal = 0;
  });

  let thrown = 0;
  const px = new Float32Array(STEPS + 1);
  const py = new Float32Array(STEPS + 1);
  const depth = new Float32Array(STEPS + 1);

  animate(
    el,
    (time, dt) => {
      thrown = reducedMotion ? 1 : Math.min(1, thrown + dt / 1.5);
      grip = damp(grip, gripGoal, 6, dt);
      const open = easeOut(thrown);
      const scale = (0.35 + 0.65 * open) * (1 - 0.07 * grip);
      const phase = time * SPIN;
      const thick = clamp(width / 150, 4.5, 9);

      // the loop: an ellipse whose plane rocks as it spins, with a slow ripple running round it
      for (let i = 0; i <= STEPS; i++) {
        const a = (i / STEPS) * Math.PI * 2;
        const ripple = 1 + 0.035 * Math.sin(3 * a - phase * 2.4) + 0.018 * Math.sin(5 * a + phase * 1.7);
        const lift = Math.sin(a - phase) * 0.2;
        px[i] = cx + Math.cos(a) * rx * scale * ripple;
        py[i] = cy + Math.sin(a) * ry * scale * ripple - lift * ry * 0.55 * scale;
        depth[i] = Math.sin(a); // 1 nearest the viewer (the bottom of the ellipse), -1 farthest
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = rope;
      ctx.fillStyle = rope;

      // the tail: from the knot on the loop out to the hand, low on the left, swaying as it goes
      const knot = Math.round((((Math.PI * 0.86 + Math.sin(phase * 0.5) * 0.12) / (Math.PI * 2)) % 1) * STEPS);
      const kx = px[knot] ?? cx;
      const ky = py[knot] ?? cy;
      const hx = Math.max(-40, cx - rx * 1.25);
      const hy = Math.min(height + 60, cy + ry * 2.3);
      const sway = Math.sin(phase * 1.3) * 26;
      ctx.globalAlpha = open;
      ctx.lineWidth = thick * 1.02;
      ctx.beginPath();
      ctx.moveTo(kx, ky);
      ctx.bezierCurveTo(kx - rx * 0.22 + sway, ky + (hy - ky) * 0.38, hx + rx * 0.32 - sway, ky + (hy - ky) * 0.55, hx, hy);
      ctx.stroke();

      // the rope, a piece at a time, thicker where it is nearer
      for (let i = 0; i < STEPS; i++) {
        const near = ((depth[i] ?? 0) + 1) / 2;
        ctx.lineWidth = thick * (0.6 + 0.52 * near);
        ctx.beginPath();
        ctx.moveTo(px[i] ?? 0, py[i] ?? 0);
        ctx.lineTo(px[i + 1] ?? 0, py[i + 1] ?? 0);
        ctx.stroke();
      }

      // the knot
      ctx.globalAlpha = open;
      ctx.beginPath();
      ctx.arc(kx, ky, thick * 1.5, 0, Math.PI * 2);
      ctx.fill();
      // the far side of the loop sits back: everything drawn fades towards the top of the loop
      const far = ctx.createLinearGradient(0, cy - ry * scale, 0, cy + ry * scale);
      far.addColorStop(0, "rgba(0, 0, 0, 0.42)");
      far.addColorStop(0.75, "#000");
      ctx.globalCompositeOperation = "destination-in";
      ctx.globalAlpha = 1;
      ctx.fillStyle = far;
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = "source-over";
    },
    2.4,
  );
}
