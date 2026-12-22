// Checks cloudObject.ts's plan sampling (planPoints) and colours (cloudColours, its stride form), to the bit, in node:
//
//   cd web && perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/vwx/src/cloudObjectWasm.check.ts </dev/null
//
// planPoints now colours only the points it keeps (cloudColours with a stride) instead of the whole cloud and then
// the kept part. Part (1): for made-up clouds of 0, 1, 5, 1,000 and 20,000 points, each way of colouring (Scan with
// and without the scan's colour, Intensity with and without it, Height, Class with and without classes, the
// classes past the table's end), every stride from 1 to 9 is compared with the whole cloud's colours taken every
// stride-th point (cloudColours with stride 1, then sampled), byte for byte. Part (2): planPoints with a cap (so a
// stride applies) against the same sampling of the whole cloud's xy and colours, to the bit. Part (3): the record
// packed by cloudBody and read back by readCloud gives the same count, box, colours and points. Prints counts only.

import { cloudBody, cloudColours, planPoints, readCloud } from "./cloudObject.ts";
import type { CloudColour, PackedCloud } from "./cloudObject.ts";

let seed = 0xc10d5;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};

/** A made-up cloud of n points, with or without each channel (rgb, intensity, classification), coordinates in ±500 mm. */
function cloud(n: number, rgb: boolean, intensity: boolean, cls: boolean): PackedCloud {
  const xyz = new Float32Array(n * 3);
  for (let i = 0; i < xyz.length; i++) xyz[i] = (rnd() * 2 - 1) * 500;
  const box: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  for (let a = 0; a < 3; a++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < n; i++) {
      lo = Math.min(lo, xyz[i * 3 + a]);
      hi = Math.max(hi, xyz[i * 3 + a]);
    }
    if (n) {
      box[a] = lo;
      box[a + 3] = hi;
    }
  }
  const c: { -readonly [K in keyof PackedCloud]: PackedCloud[K] } = { count: n, xyz, box };
  if (rgb) {
    const r = new Uint8Array(n * 3);
    for (let i = 0; i < r.length; i++) r[i] = Math.floor(rnd() * 256);
    c.rgb = r;
  }
  if (intensity) {
    const v = new Uint16Array(n);
    for (let i = 0; i < n; i++) v[i] = Math.floor(rnd() * 65536);
    c.intensity = v;
  }
  if (cls) {
    const v = new Uint8Array(n);
    for (let i = 0; i < n; i++) v[i] = Math.floor(rnd() * 40); // past the table's end too
    c.classification = v;
  }
  return c;
}

const HOWS: readonly CloudColour[] = ["Scan", "Intensity", "Height", "Class"];
let colourCases = 0;
let colourDiffs = 0;
for (const n of [0, 1, 5, 1000, 20000]) {
  for (const [rgb, intensity, cls] of [
    [true, true, true],
    [false, false, false],
    [false, true, false],
    [false, false, true],
  ] as const) {
    const c = cloud(n, rgb, intensity, cls);
    for (const how of HOWS) {
      const whole = cloudColours(c, how);
      for (let stride = 1; stride <= 9; stride++) {
        const got = cloudColours(c, how, undefined, stride);
        const want = new Uint8Array(Math.ceil(n / stride) * 3);
        for (let j = 0; j < want.length / 3; j++) want.set(whole.subarray(j * stride * 3, j * stride * 3 + 3), j * 3);
        colourCases++;
        let same = got.length === want.length;
        for (let i = 0; same && i < want.length; i++) if (got[i] !== want[i]) same = false;
        if (!same) colourDiffs++;
      }
    }
  }
}
console.log(`(1) cloudColours with a stride: ${colourCases} cases, ${colourDiffs} differences`);

let planCases = 0;
let planDiffs = 0;
for (const n of [0, 1, 5, 1000, 20000]) {
  for (const how of HOWS) {
    const c = cloud(n, true, true, true);
    const whole = cloudColours(c, how);
    for (const max of [1, 2, 3, 7, 100, 1000000]) {
      const got = planPoints(c, how, max);
      const stride = Math.max(1, Math.ceil(n / max));
      const kept = Math.ceil(n / stride);
      let same = got.xy.length === kept * 2 && got.rgb.length === kept * 3;
      for (let k = 0; same && k < kept; k++) {
        const i = k * stride;
        if (got.xy[k * 2] !== c.xyz[i * 3] || got.xy[k * 2 + 1] !== c.xyz[i * 3 + 1]) same = false;
        for (let a = 0; same && a < 3; a++) if (got.rgb[k * 3 + a] !== whole[i * 3 + a]) same = false;
      }
      planCases++;
      if (!same) planDiffs++;
    }
  }
}
console.log(`(2) planPoints against the whole cloud sampled: ${planCases} cases, ${planDiffs} differences`);

let packCases = 0;
let packDiffs = 0;
for (const n of [0, 1, 37, 5000]) {
  const c = cloud(n, true, true, true);
  const bytes = cloudBody({ count: n, xyz: c.xyz, rgb: c.rgb, intensity: c.intensity, classification: c.classification, box: c.box }, 0x50);
  // with a lead of 0x50 cloudBody returns the whole record (its header written too), so it reads as it is
  const back = readCloud(bytes);
  packCases++;
  let same = back !== null && back.count === n && back.box.every((v, k) => Object.is(v, c.box[k]));
  for (let i = 0; same && i < n * 3; i++) if (!Object.is(back!.xyz[i], c.xyz[i])) same = false;
  if (!same) packDiffs++;
}
console.log(`(3) cloudBody and readCloud round trip: ${packCases} records, ${packDiffs} differences`);

if (colourDiffs || planDiffs || packDiffs) throw new Error(`cloudObject differs: ${colourDiffs} colour, ${planDiffs} plan, ${packDiffs} pack`);
console.log("cloudObjectWasm: ok");
