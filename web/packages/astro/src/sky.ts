// The render's sky, as pixels: the physical sky (Sky.js's Preetham model, as three.js's examples evaluate it, per texel and
// without its sun disc), a gradient, one colour, or a studio's soft boxes, with the ground below the horizon; and the sun
// laid into such a sky for a path tracer. Each texel is an RGBA float (linear, y up, equirectangular, row 0 at the bottom),
// so the editor wraps the result in a texture and nothing here touches three.js or the DOM.
//
// The module (../rust/src/sky.rs) runs both functions whole: skyPixels is op 501, skyWithSunPixels is op 502, and each keeps
// its TypeScript body as skyPixelsTs and skyWithSunPixelsTs, which runs until the module is in use or if it ever traps.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

type Rgb = readonly [number, number, number];
type Vec3 = readonly [number, number, number];

export type SkyKind = "physical" | "gradient" | "color" | "studio";

/** What a sky is painted from: the environment's kind and colours, and the sun's direction, height and light. */
export interface SkyParams {
  /** columns; rows are half as many (at least one) */
  readonly width: number;
  /** anything but the four kinds is the physical sky */
  readonly kind: SkyKind;
  /** the environment's intensity, multiplied into every texel */
  readonly intensity: number;
  /** haze of the physical sky, 2 clear to 10 hazy */
  readonly turbidity: number;
  /** toward the sun, render space, unit length */
  readonly sunDir: Vec3;
  /** degrees above the horizon */
  readonly sunAltitude: number;
  readonly sunUp: boolean;
  /** the sun's light colour (linear) */
  readonly sunColour: Rgb;
  /** the sun's light on a face square to it, for the ground under a physical sky; 0 while it is off */
  readonly sunLight: number;
  readonly zenith: Rgb;
  readonly horizon: Rgb;
  readonly ground: Rgb;
}

/** A sky with the sun laid into it: the sky's texels (rows of `width`), the sun's light and how strong it is. */
export interface SunLight {
  readonly sunDir: Vec3;
  readonly sunUp: boolean;
  readonly sunColour: Rgb;
  /** the light on a face square to the sun, in the sun's colour */
  readonly irradiance: number;
  /** the disc's radius, degrees (more than a texel and a half is used) */
  readonly radius: number;
}

const DEG = Math.PI / 180;
/** the sun sinks this many degrees below the horizon before the sky is all dusk */
const DUSK = 6;
/** how far the sky's blend into the ground runs below the horizon, degrees */
const BLEND = 3;
/**
 * scales the physical sky: a clear noon zenith of about 0.3 in linear luminance, so a level face in
 * the sun (sceneBuilder's SUN_LUX of 3) takes about four times the sky's light, as in daylight
 */
const PHYSICAL_SCALE = 0.28;
/** a physical sky's dusk and night: blue, about 5 % of a clear noon zenith, never black */
const TWILIGHT: Rgb = [0.012, 0.016, 0.028];

// Sky.js's constants (three/examples/jsm/objects/Sky.js), per channel where they are per channel
const TOTAL_RAYLEIGH: Rgb = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
const MIE_CONST: Rgb = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];
/** the earth-shadow cut-off (pi / 1.95) and its steepness, and the sun's strength */
const CUTOFF = 1.6110731556870734;
const STEEPNESS = 1.5;
const SUN_STRENGTH = 1000;
const MIE_COEFFICIENT = 0.005;
const MIE_G = 0.8;
/** the optical lengths of the air at the zenith, metres: molecules and haze */
const RAYLEIGH_LENGTH = 8400;
const MIE_LENGTH = 1250;
const NIGHT: Rgb = [0, 0.0003, 0.00075];

// the studio: grey all round, a darker floor, and three soft boxes seen from the default camera
// (looking along -z, so front is +z and left is -x)
const STUDIO_GREY = 0.6;
const STUDIO_FLOOR = 0.15;
const STUDIO_BOX = 7;
const BOX_INNER = Math.cos(12 * DEG);
const BOX_OUTER = Math.cos(18 * DEG);
const SOFT_BOXES = [directionAt(135, 55), directionAt(0, 50), directionAt(0, 90)];

/** The kind's number in the module's input (0 physical, 1 gradient, 2 colour, 3 studio). */
export function skyKindCode(kind: string): number {
  return kind === "gradient" ? 1 : kind === "color" ? 2 : kind === "studio" ? 3 : 0;
}

/** The sky's texels, RGBA float32 in rows of `width`: width × max(1, round(width / 2)) × 4 numbers. */
/** The module's input for skyPixels: its numbers in order (the kind as skyKindCode gives it). */
export function skyPixelsArgs(p: SkyParams): number[] {
  return [
    p.width,
    skyKindCode(p.kind),
    p.intensity,
    p.turbidity,
    p.sunDir[0],
    p.sunDir[1],
    p.sunDir[2],
    p.sunAltitude,
    p.sunUp ? 1 : 0,
    p.sunColour[0],
    p.sunColour[1],
    p.sunColour[2],
    p.sunLight,
    p.zenith[0],
    p.zenith[1],
    p.zenith[2],
    p.horizon[0],
    p.horizon[1],
    p.horizon[2],
    p.ground[0],
    p.ground[1],
    p.ground[2],
  ];
}

export function skyPixels(p: SkyParams): Float32Array {
  const out = wasm.call(501, skyPixelsArgs(p));
  return out !== NO_WASM ? (out as Float32Array) : skyPixelsTs(p);
}

export function skyPixelsTs(p: SkyParams): Float32Array {
  const width = p.width;
  const height = Math.max(1, Math.round(width / 2));
  const painter = painterFor(p);
  const data = new Float32Array(width * height * 4);

  // per column: the sky at the horizon, and what lies below it, which the rows under it blend from
  const cosPhi = new Float64Array(width);
  const sinPhi = new Float64Array(width);
  const edge = new Float64Array(width * 3);
  const floor = new Float64Array(width * 3);
  const rgb = new Float64Array(3);
  const below = new Float64Array(3);
  for (let i = 0; i < width; i++) {
    const phi = ((i + 0.5) / width - 0.5) * 2 * Math.PI;
    cosPhi[i] = Math.cos(phi);
    sinPhi[i] = Math.sin(phi);
    painter.above(cosPhi[i], 0, sinPhi[i], rgb);
    edge.set(rgb, i * 3);
    painter.below(rgb, below);
    floor.set(below, i * 3);
  }

  for (let j = 0; j < height; j++) {
    const theta = ((j + 0.5) / height - 0.5) * Math.PI;
    const cosTheta = Math.cos(theta);
    const sinTheta = Math.sin(theta);
    const drop = theta < 0 ? smoothstep(-theta / (BLEND * DEG)) : 0;
    for (let i = 0; i < width; i++) {
      if (theta >= 0) painter.above(cosTheta * cosPhi[i], sinTheta, cosTheta * sinPhi[i], rgb);
      else for (let c = 0; c < 3; c++) rgb[c] = edge[i * 3 + c] + (floor[i * 3 + c] - edge[i * 3 + c]) * drop;
      const k = (j * width + i) * 4;
      for (let c = 0; c < 3; c++) {
        const v = rgb[c] * p.intensity;
        data[k + c] = v > 0 ? v : 0;
      }
      data[k + 3] = 1;
    }
  }
  return data;
}

/** `sky` (the sky's texels, `width` × `height` RGBA) with the sun in it, a new array. */
/** The module's input for skyWithSunPixels. */
export function skyWithSunArgs(sky: Float32Array, width: number, height: number, sun: SunLight): unknown[] {
  return [
    sky,
    width,
    height,
    sun.sunDir[0],
    sun.sunDir[1],
    sun.sunDir[2],
    sun.sunUp ? 1 : 0,
    sun.sunColour[0],
    sun.sunColour[1],
    sun.sunColour[2],
    sun.irradiance,
    sun.radius,
  ];
}

export function skyWithSunPixels(sky: Float32Array, width: number, height: number, sun: SunLight): Float32Array {
  const out = wasm.call(502, skyWithSunArgs(sky, width, height, sun));
  return out !== NO_WASM ? (out as Float32Array) : skyWithSunPixelsTs(sky, width, height, sun);
}

export function skyWithSunPixelsTs(sky: Float32Array, width: number, height: number, sun: SunLight): Float32Array {
  const out = new Float32Array(sky);
  if (sun.sunUp && sun.irradiance > 0) {
    const r = Math.max(sun.radius * DEG, (1.5 * Math.PI) / height);
    const cosR = Math.cos(r);
    const texel = ((2 * Math.PI) / width) * (Math.PI / height);
    const { 0: sx, 1: sy, 2: sz } = sun.sunDir;
    const at: number[] = [];
    const weights: number[] = [];
    let total = 0;
    for (let j = 0; j < height; j++) {
      const theta = ((j + 0.5) / height - 0.5) * Math.PI;
      const cosTheta = Math.cos(theta);
      const sinTheta = Math.sin(theta);
      for (let i = 0; i < width; i++) {
        const phi = ((i + 0.5) / width - 0.5) * 2 * Math.PI;
        const d = cosTheta * Math.cos(phi) * sx + sinTheta * sy + cosTheta * Math.sin(phi) * sz;
        if (d <= cosR) continue;
        // brightest at its centre, fading to nothing at its edge
        const a = Math.acos(Math.min(1, d)) / r;
        const w = 1 - a * a;
        at.push(j * width + i);
        weights.push(w);
        total += w * texel * cosTheta;
      }
    }
    const rgb = sun.sunColour;
    for (let n = 0; n < at.length && total > 0; n++) {
      const L = (sun.irradiance * weights[n]) / total;
      for (let c = 0; c < 3; c++) out[at[n] * 4 + c] += L * rgb[c];
    }
  }
  return out;
}

/** What one kind paints: the sky above the horizon, and the ground below it. Colours are linear, unscaled. */
interface Painter {
  /** the sky in direction (x, y, z), y ≥ 0, into `out` */
  above(x: number, y: number, z: number, out: Float64Array): void;
  /** what lies below the horizon, into `out`, given the sky at the horizon in that direction (`edge`) */
  below(edge: Float64Array, out: Float64Array): void;
}

function painterFor(p: SkyParams): Painter {
  const { zenith, horizon, ground } = p;
  if (p.kind === "color") {
    return { above: (_x, _y, _z, out) => fill3(out, zenith), below: (_edge, out) => fill3(out, zenith) };
  }
  if (p.kind === "gradient") {
    return {
      above: (_x, y, _z, out) => {
        const k = Math.sqrt(Math.max(0, y));
        for (let c = 0; c < 3; c++) out[c] = horizon[c] + (zenith[c] - horizon[c]) * k;
      },
      below: (_edge, out) => fill3(out, ground),
    };
  }
  if (p.kind === "studio") {
    return {
      above: (x, y, z, out) => {
        let grey = STUDIO_GREY;
        for (const box of SOFT_BOXES) grey += STUDIO_BOX * softBox(x * box[0] + y * box[1] + z * box[2]);
        out.fill(grey);
      },
      below: (_edge, out) => out.fill(STUDIO_FLOOR),
    };
  }
  return physical(p);
}

function physical(p: SkyParams): Painter {
  const sunDir = p.sunDir;
  const model = preetham(p.turbidity, sunDir);
  // all the sky while the sun is up, then the dusk's blue over DUSK degrees as it sinks
  const day = clamp((p.sunAltitude + DUSK) / DUSK, 0, 1);
  const above = (x: number, y: number, z: number, out: Float64Array): void => {
    if (day > 0) radiance(model, x, y, z, out);
    else out.fill(0);
    for (let c = 0; c < 3; c++) out[c] = day * PHYSICAL_SCALE * out[c] + (1 - day) * TWILIGHT[c];
  };
  // level ground gives back its colour times the light on it over pi: the sun's at its height, and
  // the sky's, pi times its mean, taken as halfway between the zenith and the horizon below
  const zenith = new Float64Array(3);
  above(0, 1, 0, zenith);
  const sunOnGround = p.sunUp ? (p.sunLight * Math.sin(p.sunAltitude * DEG)) / Math.PI : 0;
  const sunRgb = p.sunColour;
  const ground = p.ground;
  return {
    above,
    below: (edge, out) => {
      for (let c = 0; c < 3; c++) out[c] = ground[c] * ((zenith[c] + edge[c]) / 2 + sunOnGround * sunRgb[c]);
    },
  };
}

/** Sky.js's constants for one sun and haze, worked out once for the whole texture. */
interface Preetham {
  readonly sun: Vec3;
  /** the sun's strength at its height (Sky.js's sunIntensity) */
  readonly sunE: number;
  /** extinction by air and by haze, per channel (vBetaR and vBetaM) */
  readonly betaR: Rgb;
  readonly betaM: Rgb;
  /** the weight of Sky.js's low-sun term: 1 with the sun on the horizon, 0 overhead */
  readonly lowSun: number;
  /** the exponent of Sky.js's tone curve, which lifts the sky as the sun sinks */
  readonly curve: number;
}

function preetham(turbidity: number, sun: Vec3): Preetham {
  const haze = clamp((turbidity - 2) / 8, 0, 1);
  // Sky.js's Rayleigh coefficient is 1 to 2, and haze takes some of it away
  const rayleigh = 1.5 - 0.5 * haze;
  // Sky.js fades the Rayleigh term as the sun sinks: its sunfade reads a sun 450000 units out, so exp(sin altitude)
  const fade = 1 - clamp(1 - Math.exp(sun[1]), 0, 1);
  const rayleighNow = rayleigh - (1 - fade);
  const mie = 0.434 * 0.2 * turbidity * 1e-17 * MIE_COEFFICIENT;
  return {
    sun,
    sunE: sunIntensity(sun[1]),
    betaR: [TOTAL_RAYLEIGH[0] * rayleighNow, TOTAL_RAYLEIGH[1] * rayleighNow, TOTAL_RAYLEIGH[2] * rayleighNow],
    betaM: [MIE_CONST[0] * mie, MIE_CONST[1] * mie, MIE_CONST[2] * mie],
    lowSun: clamp(Math.pow(1 - sun[1], 5), 0, 1),
    curve: 1 / (1.2 + 1.2 * fade),
  };
}

/** Sky.js's sky (linear RGB, without the sun disc) in direction (x, y, z), y ≥ 0, into `out`. */
function radiance(m: Preetham, x: number, y: number, z: number, out: Float64Array): void {
  const cosZenith = Math.max(0, y);
  // the air the ray crosses, bent at the horizon so it stays finite there
  const air = 1 / (cosZenith + 0.15 * Math.pow(93.885 - Math.acos(cosZenith) / DEG, -1.253));
  const cosSun = x * m.sun[0] + y * m.sun[1] + z * m.sun[2];
  const rayleighPhase = (3 / (16 * Math.PI)) * (1 + (0.5 * cosSun + 0.5) ** 2);
  const g2 = MIE_G * MIE_G;
  const miePhase = (1 - g2) / (4 * Math.PI * Math.pow(1 - 2 * MIE_G * cosSun + g2, 1.5));
  for (let c = 0; c < 3; c++) {
    const betaR = m.betaR[c];
    const betaM = m.betaM[c];
    const fex = Math.exp(-(betaR * RAYLEIGH_LENGTH + betaM * MIE_LENGTH) * air);
    const s = (m.sunE * (betaR * rayleighPhase + betaM * miePhase)) / (betaR + betaM);
    const inscatter = Math.pow(Math.max(0, s * (1 - fex)), 1.5) * (1 - m.lowSun + m.lowSun * Math.pow(Math.max(0, s * fex), 0.5));
    out[c] = Math.pow((inscatter + 0.1 * fex) * 0.04 + NIGHT[c], m.curve);
  }
}

/** Sky.js's sunIntensity: the sun's strength at the cosine of its zenith angle, with the earth's shadow below the horizon. */
function sunIntensity(cosZenith: number): number {
  const angle = Math.acos(clamp(cosZenith, -1, 1));
  return SUN_STRENGTH * Math.max(0, 1 - Math.exp(-((CUTOFF - angle) / STEEPNESS)));
}

/** A soft box's brightness at the cosine of its angle from the box's centre: full inside 12°, none beyond 18°. */
function softBox(cosAngle: number): number {
  const t = clamp((cosAngle - BOX_OUTER) / (BOX_INNER - BOX_OUTER), 0, 1);
  return t * t * (3 - 2 * t);
}

/** The unit direction at an azimuth (from +x toward +z, as the texture's columns run) and an elevation, degrees. */
function directionAt(azimuth: number, elevation: number): Vec3 {
  const phi = azimuth * DEG;
  const theta = elevation * DEG;
  return [Math.cos(theta) * Math.cos(phi), Math.sin(theta), Math.cos(theta) * Math.sin(phi)];
}

/** Eases a blend's progress across the horizon, from 0 at the horizon to 1 at BLEND degrees below it. */
function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function fill3(out: Float64Array, c: Rgb): void {
  out[0] = c[0];
  out[1] = c[1];
  out[2] = c[2];
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}
