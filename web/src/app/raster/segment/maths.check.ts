// Node check of segment/maths.ts: the cut-out's pure maths. Run from web/ with
// `npx tsx src/app/raster/segment/maths.check.ts`; prints ok or FAIL per check and exits 1 on a failure.

import { bilinear, firm, modelSize, sumClasses, toMask } from "./maths.ts";

let failures = 0;

function check(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL ${name}: ${(e as Error).message}`);
  }
}

function near(a: number, b: number, eps = 1e-4, what = ""): void {
  if (Math.abs(a - b) > eps) throw new Error(`${what} expected ${b}, got ${a}`);
}

check("modelSize keeps small pictures and the aspect of big ones", () => {
  const s = modelSize(1280, 1707);
  if (s.w !== 1280 || s.h !== 1707) throw new Error(`small changed to ${s.w}x${s.h}`);
  const b = modelSize(4000, 2000);
  if (b.w !== 2048 || b.h !== 1024) throw new Error(`big gave ${b.w}x${b.h}`);
  const t = modelSize(1, 5000);
  if (t.w !== 1 || t.h !== 2048) throw new Error(`thin gave ${t.w}x${t.h}`);
});

check("bilinear of a constant is the constant at any size", () => {
  const v = new Float32Array(16).fill(0.25);
  const out = bilinear(v, 4, 4, 9, 7);
  for (const x of out) near(x, 0.25);
});

check("bilinear upsampling a ramp stays between its ends", () => {
  // a 2 × 1 ramp, 0 then 1, stretched to 4 × 1: the middle pixels ease from 0 to 1
  const out = bilinear([0, 1], 2, 1, 4, 1);
  near(out[0], 0, 1e-4, "left");
  near(out[3], 1, 1e-4, "right");
  if (!(out[1] > 0 && out[1] < out[2] && out[2] < 1)) throw new Error(`not monotone: ${Array.from(out)}`);
});

check("bilinear keeps rows apart (top row stays top)", () => {
  // 1 × 2: top 0, bottom 1, to 1 × 4
  const out = bilinear([0, 1], 1, 2, 1, 4);
  if (!(out[0] < out[1] && out[1] < out[2] && out[2] < out[3])) throw new Error(`rows mixed: ${Array.from(out)}`);
});

check("firm: 0 below 0.35, 1 above 0.65, half at 0.5", () => {
  near(firm(0.2), 0);
  near(firm(0.35), 0);
  near(firm(0.5), 0.5);
  near(firm(0.65), 1);
  near(firm(0.9), 1);
});

check("toMask: clear pixels stay 0 and the rest scale by alpha", () => {
  const v = new Float32Array([1, 1, 1, 1]);
  const alpha = new Uint8ClampedArray([0, 255, 128, 255]);
  const m = toMask(v, 2, 2, alpha);
  if (m.data[0] !== 0) throw new Error(`clear pixel got ${m.data[0]}`);
  if (m.data[1] !== 255) throw new Error(`opaque pixel got ${m.data[1]}`);
  if (Math.abs(m.data[2] - 128) > 1) throw new Error(`half-alpha pixel got ${m.data[2]}`);
});

check("toMask with no alpha: a firm 0-255 mask of the picture's size", () => {
  const m = toMask(new Float32Array([0, 0.5, 1, 0.1]), 2, 2, null);
  if (m.width !== 2 || m.height !== 2 || m.data.length !== 4) throw new Error("size");
  if (m.data[0] !== 0 || m.data[2] !== 255) throw new Error(`ends ${Array.from(m.data)}`);
  if (Math.abs(m.data[1] - 128) > 1) throw new Error(`middle ${m.data[1]}`);
});

check("sumClasses adds the chosen classes and clamps to 1", () => {
  const classes = [new Float32Array([0.9, 0.1]), new Float32Array([0.6, 0]), new Float32Array([0.5, 0.2])];
  const s = sumClasses(classes, [1, 2]);
  near(s[0], 1, 1e-6, "clamped");
  near(s[1], 0.2, 1e-6, "plain sum");
});

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
