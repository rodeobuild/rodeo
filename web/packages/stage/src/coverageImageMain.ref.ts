// Check-only: main's paint and rampAt, frozen from web/src/features/theatre/beam/coverageMap.ts at 8a81afc33 (the heat
// map's pixels, written into a Uint8ClampedArray as the ImageData it filled). The check compares the module and
// coverageRgbaTs with it. Never imported by the app.

const RAMP: readonly { readonly at: number; readonly rgb: readonly [number, number, number] }[] = [
  { at: 0, rgb: [31, 59, 255] },
  { at: 0.35, rgb: [22, 179, 100] },
  { at: 0.7, rgb: [255, 214, 10] },
  { at: 1, rgb: [255, 59, 31] },
];
const FADE = 0.05;
const ALPHA = 0.7;

function rampAtMain(t: number): [number, number, number] {
  for (let i = 1; i < RAMP.length; i++) {
    const hi = RAMP[i];
    if (t <= hi.at) {
      const lo = RAMP[i - 1];
      const k = (t - lo.at) / (hi.at - lo.at);
      return [lo.rgb[0] + (hi.rgb[0] - lo.rgb[0]) * k, lo.rgb[1] + (hi.rgb[1] - lo.rgb[1]) * k, lo.rgb[2] + (hi.rgb[2] - lo.rgb[2]) * k];
    }
  }
  return [...RAMP[RAMP.length - 1].rgb];
}

export function paintMain(lux: Float32Array, top: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(lux.length * 4);
  for (let i = 0; i < lux.length; i++) {
    const t = top > 0 ? lux[i] / top : 0;
    const [r, g, b] = rampAtMain(t);
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = t > 0 ? Math.round(255 * ALPHA * Math.min(1, t / FADE)) : 0;
  }
  return data;
}
